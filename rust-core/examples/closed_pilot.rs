//! Supervised, loopback-only Rust process for the disposable closed pilot.
#[cfg(feature = "http-stand")]
mod pilot {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
    use postgres::{config::Host, Client, Config, NoTls};
    use qwiz_core::geo_http_stand::{public_answer_http, KeyCache};
    use ring::{
        rand::SystemRandom,
        signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
    };
    use serde_json::{json, Value};
    use std::{
        io::Write,
        sync::Arc,
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    const ISSUER: &str = "https://qwiz-closed-pilot.invalid/auth/v1";
    const LIFETIME: u64 = 600;
    const DB: &str = "qwiz_geo_stand";
    const ADMIN: &str = "qwiz_pilot_setup";
    const RUNTIME: &str = "qwiz_fixture_answer_runtime";
    const SCHEMA: &str = include_str!("../tests/fixtures/public_answer_schema.sql");
    const SECRET_STORAGE: &str = include_str!("../tests/fixtures/public_secret_storage.sql");

    fn token(
        key: &EcdsaKeyPair,
        user: &str,
        session: &str,
        now: u64,
    ) -> Result<String, &'static str> {
        let header = B64.encode(br#"{"alg":"ES256","typ":"JWT","kid":"pilot"}"#);
        let claims = json!({"iss":ISSUER,"aud":"authenticated","role":"authenticated",
            "sub":user,"session_id":session,"iat":now,"exp":now+LIFETIME});
        let input = format!("{header}.{}", B64.encode(claims.to_string()));
        let signed = key
            .sign(&SystemRandom::new(), input.as_bytes())
            .map_err(|_| "pilot key unavailable")?;
        Ok(format!("{input}.{}", B64.encode(signed.as_ref())))
    }

    fn passwd() -> Result<String, &'static str> {
        let mut bytes = [0; 32];
        getrandom::fill(&mut bytes).map_err(|_| "pilot randomness unavailable")?;
        Ok(B64.encode(bytes))
    }

    fn seed(db: &mut Client, now: u64, key: &EcdsaKeyPair) -> Result<Value, &'static str> {
        let mut tx = db.transaction().map_err(|_| "pilot fixture seed failed")?;
        let mut roles = Vec::new();
        for role in ["host", "player"] {
            let ids = tx
                .query_one(
                    "SELECT gen_random_uuid()::text, gen_random_uuid()::text",
                    &[],
                )
                .map_err(|_| "pilot identity seed failed")?;
            let user: String = ids.get(0);
            let session: String = ids.get(1);
            let expiry = (now + LIFETIME) as i64;
            tx.execute("INSERT INTO auth.users VALUES ($1::text::uuid)", &[&user])
                .map_err(|_| "pilot identity seed failed")?;
            tx.execute("INSERT INTO auth.sessions VALUES ($1::text::uuid,$2::text::uuid,to_timestamp($3::bigint::float8))", &[&session, &user, &expiry])
                .map_err(|_| "pilot session seed failed")?;
            if role == "host" {
                tx.execute(
                    "INSERT INTO public.qwiz_fixture_host_acl VALUES ($1::text::uuid)",
                    &[&user],
                )
                .map_err(|_| "pilot host ACL seed failed")?;
            }
            roles.push(json!({"role":role,"user":user,"token":token(key,&user,&session,now)?,"catalog":null}));
        }
        let host = roles[0]["user"]
            .as_str()
            .ok_or("pilot host identity missing")?;
        let timeline = json!([
            {"type":"round","first_question":0,"title":"Первый раунд","settings":{}},
            {"type":"round","first_question":1,"title":"Второй раунд","settings":{}}
        ]);
        let questions = json!([
            {"kind":"single","text":"Pick an option","options":["A","B"],"correct":1,"round_index":0},
            {"kind":"single","text":"Pick an option again","options":["A","B"],"correct":0,"round_index":1}
        ]);
        let build: String = tx
            .query_one(
                "INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",
                &[],
            )
            .map_err(|_| "pilot catalog seed failed")?
            .get(0);
        tx.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
                    VALUES ($1::text::uuid,$2::text::uuid,'Закрытый тест',$3,$4)", &[&build,&host,&questions,&timeline])
            .map_err(|_| "pilot catalog seed failed")?;
        // No journal opt-ins for unrelated roles; all roles and data are created
        // in this fresh cluster. No prepared question or phase is ever injected.
        tx.batch_execute(include_str!("../pilot/event-enrollment.sql"))
            .map_err(|_| "pilot journal seed failed")?;
        tx.commit().map_err(|_| "pilot fixture seed failed")?;
        roles[0]["catalog"] =
            json!({"build":build,"topics":[],"timeline":timeline,"questions":questions});
        roles.push(json!({"role":"projector","user":null,"token":null,"catalog":null}));
        Ok(json!(roles))
    }

    pub async fn run() -> Result<(), &'static str> {
        let mut cfg: Config = std::env::var("QWIZ_PILOT_PG_SETUP")
            .map_err(|_| "missing pilot PostgreSQL settings")?
            .parse()
            .map_err(|_| "invalid pilot PostgreSQL settings")?;
        if cfg.get_dbname() != Some(DB)
            || cfg.get_user() != Some(ADMIN)
            || !matches!(cfg.get_hosts(),[Host::Tcp(addr)] if addr=="127.0.0.1")
            || !cfg.get_hostaddrs().is_empty()
            || cfg.get_ports().len() != 1
            || cfg.get_ports()[0] < 1024
        {
            return Err("pilot requires a dedicated local PostgreSQL database");
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "pilot clock unavailable")?
            .as_secs();
        let rng = SystemRandom::new();
        let kp = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng)
            .map_err(|_| "pilot key unavailable")?;
        let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, kp.as_ref(), &rng)
            .map_err(|_| "pilot key unavailable")?;
        let public = key.public_key().as_ref();
        let jwks = json!({"issuer":ISSUER,"fetched_at":now,"jwks":{"keys":[
            {"kty":"EC","crv":"P-256","alg":"ES256","kid":"pilot","use":"sig","x":B64.encode(&public[1..33]),"y":B64.encode(&public[33..65])}
        ]}});
        let cache = Arc::new(
            KeyCache::new(ISSUER, &jwks.to_string(), Duration::from_secs(LIFETIME))
                .map_err(|_| "pilot key snapshot rejected")?,
        );
        let runtime = passwd()?;
        let proof =
            std::env::var("QWIZ_PILOT_DB_PROOF").map_err(|_| "missing pilot database proof")?;
        if proof.len() != 43
            || !proof
                .bytes()
                .all(|v| v.is_ascii_alphanumeric() || v == b'_' || v == b'-')
        {
            return Err("invalid pilot database proof");
        }
        let (roles, cfg) = tokio::task::spawn_blocking(move || {
            let mut db=cfg.connect(NoTls).map_err(|_| "pilot PostgreSQL unavailable")?;
            let opt_in:bool=db.query_one(
                "SELECT marker=$1 AND current_database()='qwiz_geo_stand' AND current_user='qwiz_pilot_setup' AND inet_server_addr()='127.0.0.1'::inet
                  AND to_regclass('public.qwiz_rust_public_answer_fixture') IS NULL
                  AND NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname<>'qwiz_pilot_fresh_cluster')
                  AND NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='auth')
                 FROM public.qwiz_pilot_fresh_cluster", &[&proof])
                .map_err(|_| "pilot requires a fresh dedicated database")?.get(0);
            if !opt_in {return Err("pilot requires a fresh dedicated database");}
            db.batch_execute(SCHEMA).map_err(|_| "pilot base fixture rejected")?;
            db.batch_execute(SECRET_STORAGE).map_err(|_| "pilot schema prerequisites rejected")?;
            let roles=seed(&mut db,now,&key)?;
            db.batch_execute(&format!("ALTER ROLE {RUNTIME} PASSWORD '{runtime}'; ALTER ROLE qwiz_fixture_answer_oracle NOLOGIN PASSWORD NULL; REVOKE CONNECT ON DATABASE {DB} FROM PUBLIC;
                GRANT CONNECT ON DATABASE {DB} TO {RUNTIME}; DROP TABLE public.qwiz_pilot_fresh_cluster"))
                .map_err(|_| "pilot runtime restriction failed")?;
            cfg.user(RUNTIME).password(runtime).application_name("qwiz-ci-answer-worker");
            Ok((roles,cfg))
        }).await.map_err(|_| "pilot setup failed")??;
        let server = public_answer_http::bind_realtime(cache, cfg, 0, 2)
            .await
            .map_err(|_| "guarded Rust pilot rejected")?;
        let port = server
            .address()
            .map_err(|_| "pilot address unavailable")?
            .port();
        // One private parent pipe. Do not pipe this line to logs or browser console.
        writeln!(
            std::io::stdout().lock(),
            "{}",
            json!({"upstreamPort":port,"roles":roles,"expiresAt":now+LIFETIME})
        )
        .map_err(|_| "pilot supervisor pipe unavailable")?;
        let (stop, closed) = tokio::sync::oneshot::channel();
        std::thread::spawn(move || {
            use std::io::Read;
            let _ = std::io::stdin().read(&mut [0]);
            let _ = stop.send(());
        });
        server
            .serve(async move {
                let _ = tokio::time::timeout(Duration::from_secs(LIFETIME), closed).await;
            })
            .await
            .map_err(|_| "Rust pilot stopped unexpectedly")
    }
}

#[cfg(feature = "http-stand")]
#[tokio::main(flavor = "current_thread")]
async fn main() -> std::process::ExitCode {
    if let Err(message) = pilot::run().await {
        eprintln!("{message}");
        std::process::ExitCode::FAILURE
    } else {
        std::process::ExitCode::SUCCESS
    }
}
#[cfg(not(feature = "http-stand"))]
fn main() -> std::process::ExitCode {
    eprintln!("Enable the native http-stand feature.");
    std::process::ExitCode::FAILURE
}
