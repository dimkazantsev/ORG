// Guest session routes for the opt-in local durable preview. Uses the same
// authority admission semaphore, trusted edge and signer, never a new account
// provider. The original Join action creates the player later.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GuestClaim {
    code: String,
    name: String,
    prior: Option<String>,
}

struct GuestSeat {
    user: String,
    session: String,
    room: String,
    code: String,
    expiry: i64,
}

fn guest_row(row: postgres::Row) -> GuestSeat {
    GuestSeat {
        user: row.get(0),
        session: row.get(1),
        room: row.get(2),
        code: row.get(3),
        expiry: row.get(4),
    }
}

fn guest_lookup(
    db: &mut postgres::Client,
    app: &Authority,
    cookie: &str,
) -> Result<Option<GuestSeat>, Status> {
    let digest = cookie_hash(cookie)?;
    #[cfg(feature = "render-storage")]
    if let AuthorityStore::Render(_, policy) = &app.cfg {
        let group = policy.as_ref().ok_or(Status::UNAUTHORIZED)?;
        return if group.is_classroom(){
            db.query_opt(group.guest_get_sql(),&[&app.owner,&group.room(),&group.code(),&group.cap(),&group.end(),&digest.as_ref(),&group.admit_until()])
        }else{
            db.query_opt(group.guest_get_sql(),&[&app.owner,&group.room(),&group.code(),&group.cap(),&group.end(),&digest.as_ref()])
        }
            .map(|r|r.map(guest_row)).map_err(|_|Status::SERVICE_UNAVAILABLE);
    }
    db.query_opt(
        "SELECT user_id::text,session_id::text,room_id::text,code,extract(epoch from not_after)::bigint FROM auth.qwiz_preview_guest_get($1::text::uuid,$2)",
        &[&app.owner,&digest.as_ref()],
    ).map(|r| r.map(guest_row)).map_err(|_|Status::SERVICE_UNAVAILABLE)
}

fn guest_reply(
    app: &Authority,
    seat: GuestSeat,
    cookie: Option<&str>,
) -> Result<Option<Value>, Status> {
    let jwt = mint_scoped(
        app,
        &seat.user,
        &seat.session,
        seat.expiry,
        Some((&seat.room, &seat.code)),
    )?;
    let mut payload = json!({"user":seat.user,"token":jwt,"room":seat.room,"code":seat.code});
    if let Some(cookie) = cookie {
        payload["cookie"] = json!(cookie);
    }
    Ok(Some(payload))
}

fn guest_open(
    tx: &mut postgres::Transaction<'_>,
    app: &Authority,
    code: &str,
    expiry: i64,
    digest: &[u8],
) -> Result<GuestSeat, Status> {
    #[cfg(feature = "render-storage")]
    if let AuthorityStore::Render(_, policy) = &app.cfg {
        let group = policy
            .as_ref()
            .filter(|pin| pin.code() == code)
            .ok_or(Status::UNAUTHORIZED)?;
        return if group.is_classroom(){
            tx.query_opt(group.guest_open_sql(),&[&app.owner,&group.room(),&code,&group.cap(),&group.end(),&expiry,&digest,&group.admit_until()])
        }else{
            tx.query_opt(group.guest_open_sql(),&[&app.owner,&group.room(),&code,&group.cap(),&group.end(),&expiry,&digest])
        }
            .map_err(|_|Status::SERVICE_UNAVAILABLE)?.map(guest_row).ok_or(Status::UNAUTHORIZED);
    }
    tx.query_opt("SELECT user_id::text,session_id::text,room_id::text,code,extract(epoch from not_after)::bigint FROM auth.qwiz_preview_guest_open($1::text::uuid,$2,to_timestamp($3::bigint::float8),$4)",
        &[&app.owner,&code,&expiry,&digest],
    ).map_err(|_|Status::SERVICE_UNAVAILABLE)?.map(guest_row).ok_or(Status::UNAUTHORIZED)
}

async fn guest_claim(State(app): State<App>, req: Request) -> Response {
    let request = match parse::<GuestClaim>(req, &app).await {
        Ok(v) => v,
        Err(e) => return response(Err(e)),
    };
    if request.code.len() != 8
        || !request
            .code
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
        || !(2..=100).contains(&request.name.trim().chars().count())
        || request.name.chars().any(char::is_control)
        || request.prior.as_ref().is_some_and(|p| fixed32(p).is_err())
    {
        return response(Err(Status::BAD_REQUEST));
    }
    response(
        with_guest_db(app, move |app, conn| {
            if let Some(prior) = request.prior.as_deref() {
                if let Some(seat) = guest_lookup(conn, app, prior)? {
                    if seat.code != request.code {
                        return Err(Status::UNAUTHORIZED);
                    }
                    return guest_reply(app, seat, Some(prior));
                }
            }
            let mut raw = [0; 32];
            getrandom::fill(&mut raw).map_err(|_| Status::SERVICE_UNAVAILABLE)?;
            let cookie = B64.encode(raw);
            let digest = cookie_hash(&cookie)?;
            let expiry = session_expiry(app,true)?;
            let mut tx = conn
                .transaction()
                .map_err(|_| Status::SERVICE_UNAVAILABLE)?;
            let seat = guest_open(&mut tx, app, &request.code, expiry, digest.as_ref())?;
            let reply = guest_reply(app, seat, Some(&cookie))?;
            tx.commit().map_err(|_| Status::SERVICE_UNAVAILABLE)?;
            Ok(reply)
        })
        .await,
    )
}

async fn guest_session(State(app): State<App>, req: Request) -> Response {
    let cookie = match parse::<Cookie>(req, &app).await {
        Ok(v) => v.cookie,
        Err(e) => return response(Err(e)),
    };
    if fixed32(&cookie).is_err() {
        return response(Err(Status::UNAUTHORIZED));
    }
    response(
        with_guest_db(app, move |app, conn| {
            let seat = guest_lookup(conn, app, &cookie)?.ok_or(Status::UNAUTHORIZED)?;
            guest_reply(app, seat, None)
        })
        .await,
    )
}
