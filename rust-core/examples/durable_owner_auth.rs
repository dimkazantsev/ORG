//! Opt-in local owner authority for the enrolled PostgreSQL preview only.
#[cfg(feature = "http-stand")]
mod local {
    use axum::{
        body::to_bytes,
        extract::{Request, State},
        http::{header, StatusCode},
        response::{IntoResponse, Response},
        routing::post,
        Json, Router,
    };
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
    use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
    use postgres::{config::Host, Config, NoTls};
    use qwiz_core::geo_http_stand::KeyCache;
    #[cfg(feature = "render-storage")]
    use qwiz_core::geo_http_stand::{read_private_classroom_bootstrap, RenderGroup, RenderPostgres, RenderStoreRole};
    use ring::{digest, hmac, pbkdf2};
    use serde::Deserialize;
    use serde_json::{json, Value};
    use std::{
        io::Read,
        net::Ipv4Addr,
        num::NonZeroU32,
        sync::{Arc, Mutex},
        time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    };
    use tokio::{net::TcpListener, sync::Semaphore};
    const ISSUER: &str = "https://qwiz-persistent-preview.invalid/auth/v1";
    const WORK: NonZeroU32 = NonZeroU32::new(600_000).unwrap();
    const SESSION_SECS: i64 = 600;
    const JWT_SECS: i64 = 180;
    type Status = StatusCode;
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Settings {
        email: String,
        owner: String,
        salt_b64: String,
        pbkdf2_sha256_b64: String,
        private_key_b64: String,
        edge_secret_b64: String,
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Login {
        email: String,
        password: String,
        prior: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Cookie {
        cookie: String,
    }
    #[derive(Clone)]
    enum AuthorityStore {
        Local(Config),
        #[cfg(feature = "render-storage")]
        Render(RenderPostgres, Option<RenderGroup>),
    }
    impl AuthorityStore {
        fn guest_enabled(&self, play: bool) -> bool {
            match self {
                Self::Local(_) => play,
                #[cfg(feature = "render-storage")]
                Self::Render(_, group) => group.is_some(),
            }
        }
        fn classroom(&self) -> bool {
            match self {
                Self::Local(_) => false,
                #[cfg(feature = "render-storage")]
                Self::Render(_, group) => group.as_ref().is_some_and(RenderGroup::is_classroom),
            }
        }
        fn connect(&self) -> Option<postgres::Client> {
            match self {
                Self::Local(cfg) => cfg.connect(NoTls).ok(),
                #[cfg(feature = "render-storage")]
                Self::Render(store, _) => store.connect().ok(),
            }
        }
    }
    struct ClassroomWork {
        pending: Arc<Semaphore>,
        workers: Arc<Semaphore>,
        idle: Mutex<Vec<postgres::Client>>,
    }
    impl ClassroomWork {
        fn new() -> Self {
            Self {
                pending: Arc::new(Semaphore::new(112)),
                workers: Arc::new(Semaphore::new(8)),
                idle: Mutex::new(Vec::new()),
            }
        }
    }
    struct Authority {
        cfg: AuthorityStore,
        email: String,
        owner: String,
        salt: [u8; 32],
        password_hash: [u8; 32],
        edge_tag: hmac::Tag,
        signer: EncodingKey,
        verifier: Arc<KeyCache>,
        work: Arc<Semaphore>,
        classroom_work: Option<Arc<ClassroomWork>>,
        login_start: Mutex<Option<Instant>>,
        site_login_start: Mutex<Option<Instant>>,
        site_login_work: Arc<Semaphore>,
    }
    type App = Arc<Authority>;
    fn fixed32(raw: &str) -> Result<[u8; 32], Status> {
        let decoded: [u8; 32] = B64
            .decode(raw)
            .ok()
            .and_then(|b| b.try_into().ok())
            .ok_or(Status::BAD_REQUEST)?;
        if B64.encode(decoded) != raw {
            return Err(Status::BAD_REQUEST);
        }
        Ok(decoded)
    }
    fn uuid(s: &str) -> bool {
        s.len() == 36
            && s.bytes().enumerate().all(|(i, b)| {
                if matches!(i, 8 | 13 | 18 | 23) {
                    b == b'-'
                } else {
                    matches!(b,b'0'..=b'9'|b'a'..=b'f')
                }
            })
    }
    fn email(s: &str) -> bool {
        (3..=254).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._+-@".contains(&b))
            && s.split_once('@')
                .is_some_and(|(l, r)| !l.is_empty() && r.contains('.') && !r.contains('@'))
    }
    fn now() -> Result<i64, Status> {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .and_then(|d| d.as_secs().try_into().ok())
            .ok_or(Status::SERVICE_UNAVAILABLE)
    }
    fn bounded_file(var: &str, cap: u64) -> Result<String, &'static str> {
        let path = std::env::var_os(var).ok_or("missing local owner configuration")?;
        let file =
            std::fs::File::open(path).map_err(|_| "cannot read local owner configuration")?;
        let mut data = String::new();
        file.take(cap + 1)
            .read_to_string(&mut data)
            .map_err(|_| "cannot read local owner configuration")?;
        if data.len() as u64 > cap {
            return Err("oversized local owner configuration");
        }
        Ok(data)
    }
    async fn parse<T: serde::de::DeserializeOwned>(
        req: Request,
        app: &Authority,
    ) -> Result<T, Status> {
        if req.uri().query().is_some() {
            return Err(Status::BAD_REQUEST);
        }
        let mut tokens = req.headers().get_all("x-qwiz-owner-edge").iter();
        let token = tokens
            .next()
            .and_then(|h| h.to_str().ok())
            .and_then(|s| fixed32(s).ok())
            .ok_or(Status::FORBIDDEN)?;
        if tokens.next().is_some()
            || hmac::verify(
                &hmac::Key::new(hmac::HMAC_SHA256, &token),
                b"qwiz-owner-local-edge-v1",
                app.edge_tag.as_ref(),
            )
            .is_err()
        {
            return Err(Status::FORBIDDEN);
        }
        let mut media = req.headers().get_all(header::CONTENT_TYPE).iter();
        if media.next().and_then(|s| s.to_str().ok()) != Some("application/json")
            || media.next().is_some()
        {
            return Err(Status::UNSUPPORTED_MEDIA_TYPE);
        }
        let raw = to_bytes(req.into_body(), 1536)
            .await
            .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
        serde_json::from_slice(&raw).map_err(|_| Status::BAD_REQUEST)
    }
    fn response(result: Result<Option<Value>, Status>) -> Response {
        let mut res = match result {
            Ok(Some(body)) => Json(body).into_response(),
            Ok(None) => Status::NO_CONTENT.into_response(),
            Err(status) => {
                (status, Json(json!({"error":"owner_access_unavailable"}))).into_response()
            }
        };
        res.headers_mut().insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        );
        res
    }
    #[cfg(feature = "render-storage")]
    async fn classroom_lease(State(app): State<App>, req: Request) -> Response {
        let empty = match parse::<Value>(req, &app).await {
            Ok(value) => value,
            Err(status) => return response(Err(status)),
        };
        if empty != json!({}) {
            return response(Err(Status::BAD_REQUEST));
        }
        response(with_worker(app, |app| {
            let AuthorityStore::Render(store, _) = &app.cfg else {
                return Err(Status::NOT_FOUND);
            };
            // Caller cannot provide an owner, room, role or generation. Use
            // only the already verified owner provision pinned at worker boot.
            let Some(lease) = store.current_classroom_lease(&app.owner)
                .map_err(|_| Status::SERVICE_UNAVAILABLE)? else {return Ok(None);};
            let admit = lease.group.admit_until().ok_or(Status::SERVICE_UNAVAILABLE)?;
            Ok(Some(json!({"generation":lease.generation,"room":lease.group.room(),
                "code":lease.group.code(),"capacity":lease.group.cap(),"admitUntil":admit,
                "expiresAt":lease.group.end(),"mixedEditor":lease.mixed_editor})))
        }).await)
    }
    async fn with_worker<F>(app: App, f: F) -> Result<Option<Value>, Status>
    where
        F: FnOnce(&Authority) -> Result<Option<Value>, Status> + Send + 'static,
    {
        let permit = app
            .work
            .clone()
            .try_acquire_owned()
            .map_err(|_| Status::TOO_MANY_REQUESTS)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            f(&app)
        })
        .await
        .map_err(|_| Status::SERVICE_UNAVAILABLE)?
    }
    async fn with_guest_db<F>(app: App, f: F) -> Result<Option<Value>, Status>
    where
        F: FnOnce(&Authority, &mut postgres::Client) -> Result<Option<Value>, Status> + Send + 'static,
    {
        let Some(pool) = app.classroom_work.clone() else {
            return with_worker(app, move |app| f(app, &mut db(app)?)).await;
        };
        // Bounded logical burst and actual Neon connections. Keep owner
        // password verification outside this queue and never retry writes.
        let pending = pool.pending.clone().try_acquire_owned()
            .map_err(|_| Status::TOO_MANY_REQUESTS)?;
        let worker = tokio::time::timeout(Duration::from_secs(5), pool.workers.clone().acquire_owned())
            .await.map_err(|_| Status::TOO_MANY_REQUESTS)?
            .map_err(|_| Status::SERVICE_UNAVAILABLE)?;
        tokio::task::spawn_blocking(move || {
            let (_pending, _worker) = (pending, worker);
            let reuse = pool.idle.lock().map_err(|_| Status::SERVICE_UNAVAILABLE)?.pop();
            let mut connection = match reuse {
                Some(c) if !c.is_closed() => c,
                _ => db(&app)?,
            };
            let result = f(&app, &mut connection);
            if !connection.is_closed() {
                pool.idle.lock().map_err(|_| Status::SERVICE_UNAVAILABLE)?.push(connection);
            }
            result
        }).await.map_err(|_| Status::SERVICE_UNAVAILABLE)?
    }
    fn unavailable(stage: &str) -> Status {
        eprintln!("LOCAL_OWNER_STAGE {stage}");
        Status::SERVICE_UNAVAILABLE
    }
    fn db(app: &Authority) -> Result<postgres::Client, Status> {
        app.cfg.connect().ok_or_else(|| unavailable("db_connect"))
    }
    fn mint(app: &Authority, user: &str, session: &str, until: i64) -> Result<String, Status> {
        mint_scoped(app, user, session, until, None)
    }
    fn mint_scoped(
        app: &Authority,
        user: &str,
        session: &str,
        until: i64,
        guest: Option<(&str, &str)>,
    ) -> Result<String, Status> {
        let now = now()?;
        let expires = until.min(now + JWT_SECS);
        if expires <= now || !uuid(user) || !uuid(session) {
            return Err(Status::UNAUTHORIZED);
        }
        let mut h = Header::new(Algorithm::ES256);
        h.kid = Some("preview-owner".into());
        let mut claims = json!({"iss":ISSUER,"aud":"authenticated","role":"authenticated",
            "sub":user,"session_id":session,"iat":now,"exp":expires});
        if let Some((room, code)) = guest {
            claims["guest"] = json!({"room":room,"code":code});
        }
        let jwt = encode(&h, &claims, &app.signer).map_err(|_| Status::SERVICE_UNAVAILABLE)?;
        // Expired/mismatched trusted snapshot never enables this authority.
        app.verifier
            .verify(&jwt)
            .map_err(|_| Status::SERVICE_UNAVAILABLE)?;
        Ok(jwt)
    }
    fn cookie_hash(value: &str) -> Result<digest::Digest, Status> {
        Ok(digest::digest(&digest::SHA256, &fixed32(value)?))
    }
    fn session_expiry(_app: &Authority, _guest:bool) -> Result<i64, Status> {
        let now=now()?;
        #[cfg(feature = "render-storage")]
        if let AuthorityStore::Render(_, Some(group)) = &_app.cfg {
            if group.admit_until().is_some() {
                let end=if group.admit_until().is_some_and(|a|group.end().saturating_sub(a)>=2160){
                    group.end().min(now+if _guest {900} else {SESSION_SECS})
                }else{group.end()};
                return (now<end).then_some(end).ok_or(Status::UNAUTHORIZED);
            }
        }
        Ok(now+SESSION_SECS)
    }
    async fn login(State(app): State<App>, req: Request) -> Response {
        perform_login(app, req, false).await
    }
    async fn site_login(State(app): State<App>, req: Request) -> Response {
        perform_login(app, req, true).await
    }
    async fn perform_login(app: App, req: Request, website: bool) -> Response {
        let request = match parse::<Login>(req, &app).await {
            Ok(v) => v,
            Err(e) => return response(Err(e)),
        };
        if !email(&request.email)
            || !(1..=256).contains(&request.password.len())
            || request.prior.as_ref().is_some_and(|v| fixed32(v).is_err())
        {
            return response(Err(Status::BAD_REQUEST));
        }
        // Public login gets one in-flight slot and an independent monotonic
        // limit; it cannot consume a second worker or extend an account lock.
        let site_permit = if website {
            match app.site_login_work.clone().try_acquire_owned() {
                Ok(v) => Some(v),
                Err(_) => return response(Err(Status::TOO_MANY_REQUESTS)),
            }
        } else { None };
        {
            let at = Instant::now();
            let start = if website { &app.site_login_start } else { &app.login_start };
            let Ok(mut last) = start.lock() else {
                return response(Err(Status::SERVICE_UNAVAILABLE));
            };
            if last.is_some_and(|t| at.duration_since(t) < Duration::from_secs(if website { 8 } else { 1 })) {
                return response(Err(Status::TOO_MANY_REQUESTS));
            }
            *last = Some(at);
        }
        response(with_worker(app,move|app|{
            let _site_permit = site_permit;
            // Verify one fixed-cost established KDF even for an unknown email.
            let password_ok=pbkdf2::verify(pbkdf2::PBKDF2_HMAC_SHA256,WORK,&app.salt,request.password.as_bytes(),&app.password_hash).is_ok();
            if !password_ok||!request.email.eq_ignore_ascii_case(&app.email){return Err(Status::UNAUTHORIZED);}
            let mut rng=[0;32];
            getrandom::fill(&mut rng).map_err(|_|Status::SERVICE_UNAVAILABLE)?;
            let cookie=B64.encode(rng);
            let d=cookie_hash(&cookie)?;
            let expiry=session_expiry(app,false)?;
            let expiry=if website { expiry.min(now()?+SESSION_SECS) } else { expiry };
            let mut conn=db(app)?;
            let mut tx=conn.transaction().map_err(|_|unavailable("tx_open"))?;
            let sid:String=tx.query_one("SELECT gen_random_uuid()::text",&[]).map_err(|_|unavailable("session_id"))?.get(0);
            let token=mint(app,&app.owner,&sid,expiry).map_err(|e|if e==Status::SERVICE_UNAVAILABLE{unavailable("jwt")}else{e})?;
            let opened:bool=tx.query_one("SELECT auth.qwiz_preview_open_owner($1::text::uuid,$2::text::uuid,to_timestamp($3::bigint::float8),$4::bytea)",
                &[&app.owner,&sid,&expiry,&d.as_ref()]).map_err(|_|unavailable("session_open"))?.get(0);
            if !opened{return Err(Status::UNAUTHORIZED);}
            if let Some(prior)=request.prior{
                let d=cookie_hash(&prior)?;
                tx.query_one("SELECT auth.qwiz_preview_close_owner($1::bytea)",&[&d.as_ref()]).map_err(|_|Status::SERVICE_UNAVAILABLE)?;
            }
            tx.commit().map_err(|_|unavailable("commit"))?;
            let mut opened=json!({"cookie":cookie,"user":app.owner,"token":token});
            // Only the trusted edge needs the verified native expiry; never
            // include it as a new browser credential or change JWT claims.
            if website { opened["not_after"]=json!(expiry); }
            Ok(Some(opened))
        }).await)
    }
    async fn session(State(app): State<App>, req: Request) -> Response {
        let value = match parse::<Cookie>(req, &app).await {
            Ok(v) => v.cookie,
            Err(e) => return response(Err(e)),
        };
        let d = match cookie_hash(&value) {
            Ok(v) => v,
            Err(_) => return response(Err(Status::UNAUTHORIZED)),
        };
        response(with_worker(app,move|app|{
            let row=db(app)?.query_opt("SELECT user_id::text,session_id::text,extract(epoch from not_after)::bigint FROM auth.qwiz_preview_get_owner($1::bytea)",&[&d.as_ref()])
                .map_err(|_|Status::SERVICE_UNAVAILABLE)?.ok_or(Status::UNAUTHORIZED)?;
            let user:String=row.get(0);let sid:String=row.get(1);let expiry:i64=row.get(2);
            if user!=app.owner{return Err(Status::UNAUTHORIZED);}
            let token=mint(app,&user,&sid,expiry)?;
            Ok(Some(json!({"user":user,"token":token})))
        }).await)
    }
    async fn logout(State(app): State<App>, req: Request) -> Response {
        let value = match parse::<Cookie>(req, &app).await {
            Ok(v) => v.cookie,
            Err(e) => return response(Err(e)),
        };
        let d = match cookie_hash(&value) {
            Ok(v) => v,
            Err(_) => return response(Err(Status::UNAUTHORIZED)),
        };
        response(
            with_worker(app, move |app| {
                db(app)?
                    .query_one(
                        "SELECT auth.qwiz_preview_close_owner($1::bytea)",
                        &[&d.as_ref()],
                    )
                    .map_err(|_| Status::SERVICE_UNAVAILABLE)?;
                Ok(None)
            })
            .await,
        )
    }
    include!("durable_guest/authority.inc.rs");
    async fn verify_local(play: bool) -> Result<AuthorityStore, &'static str> {
        let mut cfg: Config = std::env::var("QWIZ_PREVIEW_AUTH_DSN")
            .ok()
            .and_then(|raw| raw.parse().ok())
            .ok_or("invalid local auth DSN")?;
        if cfg.get_dbname() != Some("qwiz_geo_stand")
            || cfg.get_user() != Some("qwiz_preview_authenticator")
            || !matches!(cfg.get_hosts(),[Host::Tcp(addr)] if addr=="127.0.0.1")
            || !cfg.get_hostaddrs().is_empty()
            || !matches!(cfg.get_ports(),[port] if *port>=1024)
        {
            return Err("local persistent preview PostgreSQL required");
        }
        cfg.connect_timeout(Duration::from_secs(2))
            .options("-c statement_timeout=3000 -c lock_timeout=1500")
            .application_name("qwiz-ci-owner-authority");
        let proof =
            std::env::var("QWIZ_PREVIEW_DB_PROOF").map_err(|_| "missing local enrollment proof")?;
        let _ = fixed32(&proof).map_err(|_| "invalid local enrollment proof")?;
        let check = cfg.clone();
        let ok=tokio::task::spawn_blocking(move|| check.connect(NoTls).ok().and_then(|mut db|{
            db.query_one("SELECT qwiz_preview.guard($1::text) AND (NOT $2::bool OR to_regprocedure('auth.qwiz_preview_guest_get(uuid,bytea)') IS NOT NULL)", &[&proof,&play]).ok()
        }).is_some_and(|r|r.get::<_,bool>(0))).await.map_err(|_|"local owner preflight failed")?;
        if !ok {
            return Err("local owner preflight failed");
        }
        Ok(AuthorityStore::Local(cfg))
    }

    pub async fn run() -> Result<(), &'static str> {
        #[cfg(not(feature = "render-storage"))]
        if std::env::var_os("RENDER").is_some()
            || std::env::var_os("QWIZ_RENDER_DB_PROFILE").is_some()
            || std::env::var_os("QWIZ_RENDER_PRIVATE_LEASE_PIPE").is_some()
        {
            return Err("render storage feature required");
        }
        let settings: Settings =
            serde_json::from_str(&bounded_file("QWIZ_PREVIEW_OWNER_PROVISION_FILE", 8192)?)
                .map_err(|_| "invalid local owner provision")?;
        if !email(&settings.email) || !uuid(&settings.owner) {
            return Err("invalid local owner provision");
        }
        let salt = fixed32(&settings.salt_b64).map_err(|_| "invalid local owner salt")?;
        let password_hash =
            fixed32(&settings.pbkdf2_sha256_b64).map_err(|_| "invalid local owner verifier")?;
        let edge = hmac::Key::new(
            hmac::HMAC_SHA256,
            &fixed32(&settings.edge_secret_b64).map_err(|_| "invalid local edge token")?,
        );
        let edge_tag = hmac::sign(&edge, b"qwiz-owner-local-edge-v1");
        let der = B64
            .decode(&settings.private_key_b64)
            .map_err(|_| "invalid local owner signing key")?;
        let play = std::env::var("QWIZ_PREVIEW_ENABLE_PLAY").as_deref() == Ok("1");
        #[cfg(feature = "render-storage")]
        let inherited = read_private_classroom_bootstrap()?;
        #[cfg(feature = "render-storage")]
        let cfg = if let Some(store) = RenderPostgres::from_env(RenderStoreRole::Authority)? {
            let mut group = RenderGroup::from_env()?;
            if let Some(lease) = inherited.as_ref() {
                if group.is_some() { return Err("private classroom bootstrap refused"); }
                group = Some(lease.group.clone());
            }
            let check = store.clone();
            let group_check = group.clone();
            let inherited_check = inherited.clone();
            let owner = settings.owner.clone();
            let ok = tokio::task::spawn_blocking(move || {
                if let Some(lease) = inherited_check {
                    return check.current_classroom_lease(&owner).is_ok_and(|active| active.as_ref() == Some(&lease));
                }
                check.connect().is_ok_and(|mut db| {
                    group_check
                        .as_ref()
                        .is_none_or(|policy| policy.verify(&mut db, &owner))
                })
            })
            .await
            .map_err(|_| "isolated authority preflight refused")?;
            if !ok {
                return Err("isolated authority preflight refused");
            }
            AuthorityStore::Render(store, group)
        } else {
            if inherited.is_some() { return Err("private classroom bootstrap refused"); }
            verify_local(play).await?
        };
        #[cfg(not(feature = "render-storage"))]
        let cfg = verify_local(play).await?;
        let website_teacher = std::env::var_os("QWIZ_RENDER_WEBSITE_TEACHER").is_some();
        if website_teacher {
            #[cfg(not(feature = "render-storage"))]
            return Err("website teacher requires isolated dynamic release");
            #[cfg(feature = "render-storage")]
            if std::env::var("QWIZ_RENDER_WEBSITE_TEACHER").as_deref()!=Ok("1") || !play
                || !matches!(&cfg, AuthorityStore::Render(_, _))
                || std::env::var("QWIZ_RENDER_RELEASE_PROFILE").as_deref()!=Ok("classroom-dynamic-v1")
            { return Err("website teacher requires isolated dynamic release"); }
        }
        let snapshot = bounded_file("QWIZ_PREVIEW_JWKS_SNAPSHOT_FILE", 66560)?;
        let verifier = Arc::new(
            KeyCache::new(ISSUER, &snapshot, Duration::from_secs(900))
                .map_err(|_| "invalid local owner key snapshot")?,
        );
        let guests = cfg.guest_enabled(play);
        let classroom_work = cfg.classroom().then(|| Arc::new(ClassroomWork::new()));
        let auth = Arc::new(Authority {
            cfg,
            email: settings.email,
            owner: settings.owner,
            salt,
            password_hash,
            edge_tag,
            signer: EncodingKey::from_ec_der(&der),
            verifier: verifier.clone(),
            work: Arc::new(Semaphore::new(2)),
            classroom_work,
            login_start: Mutex::new(None),
            site_login_start: Mutex::new(None),
            site_login_work: Arc::new(Semaphore::new(1)),
        });
        mint(
            &auth,
            &auth.owner,
            "00000000-0000-4000-8000-000000000001",
            now().map_err(|_| "local owner clock unavailable")? + SESSION_SECS,
        )
        .map_err(|_| "local owner signing self-check failed")?;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "local owner listener unavailable")?;
        let mut routes = Router::new()
            .route("/__owner/login", post(login))
            .route("/__owner/session", post(session))
            .route("/__owner/logout", post(logout));
        if website_teacher {
            // Loopback only and still checked by the existing edge credential.
            routes = routes.route("/__owner/site-login", post(site_login));
        }
        if guests {
            routes = routes
                .route("/__owner/guest", post(guest_claim))
                .route("/__owner/guest-session", post(guest_session));
        }
        #[cfg(feature = "render-storage")]
        if play && matches!(&auth.cfg, AuthorityStore::Render(_, _))
            && std::env::var("QWIZ_RENDER_RELEASE_PROFILE").as_deref() == Ok("classroom-dynamic-v1")
        {
            // This route is bound with the authority's IPv4 loopback listener.
            // It is intentionally not present in the browser SDK, HTTP edge or
            // any other mode. The same private HMAC gate protects its body.
            routes = routes.route("/__owner/classroom-lease", post(classroom_lease));
        }
        let routes = routes.with_state(auth);
        let port=listener.local_addr().map_err(|_|"local owner listener unavailable")?.port();
        let mut frame=json!({"authPort":port});
        #[cfg(feature = "render-storage")]
        if let Some(lease) = inherited { frame["generation"]=json!(lease.generation); }
        println!("{frame}");
        // Like the earlier geography stand, refresh only the locally provisioned
        // trust file. Unchanged/missing/invalid snapshots never extend validity.
        let watcher = tokio::spawn(async move {
            let mut last = snapshot;
            loop {
                tokio::time::sleep(Duration::from_secs(5)).await;
                if let Ok(Ok(new)) = tokio::task::spawn_blocking(|| {
                    bounded_file("QWIZ_PREVIEW_JWKS_SNAPSHOT_FILE", 66560)
                })
                .await
                {
                    if new != last {
                        let _ = verifier.refresh(&new);
                        last = new;
                    }
                }
            }
        });
        let result = axum::serve(listener, routes)
            .await
            .map_err(|_| "local owner listener failed");
        watcher.abort();
        result
    }

    #[cfg(all(test, feature = "render-storage"))]
    #[tokio::test(flavor = "current_thread")]
    async fn private_classroom_lease_rejects_bad_edge_and_unapproved_local_store() {
        use axum::body::Body;
        use ring::{rand::SystemRandom, signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING}};
        let rng=SystemRandom::new();
        let der=EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING,&rng).unwrap();
        let signing=EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING,der.as_ref(),&rng).unwrap();
        let key=signing.public_key().as_ref();
        let snapshot=json!({"issuer":ISSUER,"fetched_at":now().unwrap(),"jwks":{"keys":[
            {"kty":"EC","alg":"ES256","crv":"P-256","kid":"preview-owner","use":"sig",
                "x":B64.encode(&key[1..33]),"y":B64.encode(&key[33..65])}]} });
        let transport=[7u8;32];
        let auth=Arc::new(Authority{
            cfg:AuthorityStore::Local(Config::new()),
            email:"fixture@owner.invalid".into(),owner:"00000000-0000-4000-8000-000000000001".into(),
            salt:[0;32],password_hash:[0;32],
            edge_tag:hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256,&transport),b"qwiz-owner-local-edge-v1"),
            signer:EncodingKey::from_ec_der(der.as_ref()),
            verifier:Arc::new(KeyCache::new(ISSUER,&snapshot.to_string(),Duration::from_secs(60)).unwrap()),
            work:Arc::new(Semaphore::new(2)),classroom_work:None,login_start:Mutex::new(None),
            site_login_start:Mutex::new(None),site_login_work:Arc::new(Semaphore::new(1)),
        });
        let uri="/__owner/classroom-lease";
        let valid=B64.encode(transport);
        for (target,body,headers,expect) in [
            (uri,"{}",vec![],Status::FORBIDDEN),
            (uri,"{}",vec![B64.encode([8u8;32])],Status::FORBIDDEN),
            (uri,"{}",vec![valid.clone(),valid.clone()],Status::FORBIDDEN),
            (uri,"[]",vec![valid.clone()],Status::BAD_REQUEST),
            (uri,"{\"owner\":\"not-caller-input\"}",vec![valid.clone()],Status::BAD_REQUEST),
            ("/__owner/classroom-lease?room=ABCD1234","{}",vec![valid.clone()],Status::BAD_REQUEST),
            (uri,"{}",vec![valid],Status::NOT_FOUND),
        ] {
            let mut request=Request::builder().method("POST").uri(target)
                .header(header::CONTENT_TYPE,"application/json").body(Body::from(body)).unwrap();
            for token in headers {request.headers_mut().append("x-qwiz-owner-edge",token.parse().unwrap());}
            let output=classroom_lease(State(auth.clone()),request).await;
            assert_eq!(output.status(),expect);
            assert_eq!(output.headers()[header::CACHE_CONTROL],"no-store");
        }
    }
}
#[cfg(feature = "http-stand")]
#[tokio::main(flavor = "current_thread")]
async fn main() -> std::process::ExitCode {
    match local::run().await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            std::process::ExitCode::FAILURE
        }
    }
}
#[cfg(not(feature = "http-stand"))]
fn main() {
    eprintln!("Enable the native http-stand feature.");
    std::process::exit(1);
}

#[cfg(all(test,feature="render-storage"))]
#[test]
#[ignore="only the isolated two-process TLS/PostgreSQL classroom fixture"]
fn classroom_native_auth_process(){
    assert_eq!(std::env::var("QWIZ_RENDER_TLS_DRIVER_FIXTURE").as_deref(),Ok("1"));
    assert_eq!(main(),std::process::ExitCode::SUCCESS);
}
