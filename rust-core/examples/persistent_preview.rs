//! Opt-in local runtime on a previously enrolled, separately bootstrapped database.
//! This entrypoint does not initialize PostgreSQL, create users, mint tokens, or expose a public bind.
#[cfg(feature = "http-stand")]
mod preview {
    use postgres::{
        config::{Host, SslMode},
        Config, NoTls,
    };
    use qwiz_core::geo_http_stand::{public_answer_http, KeyCache};
    #[cfg(feature = "render-storage")]
    use qwiz_core::geo_http_stand::{read_private_classroom_bootstrap, RenderPostgres, RenderStoreRole};
    use std::{
        io::{Read, Write},
        path::Path,
        sync::Arc,
        time::Duration,
    };

    const ISSUER: &str = "https://qwiz-persistent-preview.invalid/auth/v1";
    const DB: &str = "qwiz_geo_stand";
    const RUNTIME: &str = "qwiz_fixture_answer_runtime";
    const KEY_TTL: Duration = Duration::from_secs(900);

    fn opaque(value: &[u8]) -> bool {
        value.len() == 43
            && value
                .iter()
                .all(|v| v.is_ascii_alphanumeric() || matches!(v, b'_' | b'-'))
    }

    fn runtime_config(input: &str) -> Option<Config> {
        let dsn = input.parse::<Config>().ok()?;
        if dsn.get_user() != Some(RUNTIME)
            || dsn.get_dbname() != Some(DB)
            || !matches!(dsn.get_hosts(), [Host::Tcp(addr)] if addr == "127.0.0.1")
            || !dsn.get_hostaddrs().is_empty()
            || !matches!(dsn.get_ports(), [port] if *port >= 1024)
        {
            return None;
        }
        let password = dsn.get_password().filter(|value| opaque(value))?;
        // Never forward options or routing policy from a raw DSN.
        let mut cfg = Config::new();
        cfg.host("127.0.0.1")
            .port(dsn.get_ports()[0])
            .user(RUNTIME)
            .dbname(DB)
            .password(password)
            .ssl_mode(SslMode::Disable)
            .connect_timeout(Duration::from_secs(3))
            .application_name("qwiz-ci-answer-worker");
        Some(cfg)
    }

    fn public_snapshot(path: &Path) -> Result<String, &'static str> {
        const LIMIT: u64 = 66_560;
        let file = std::fs::File::open(path).map_err(|_| "preview key snapshot unavailable")?;
        if !file
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= LIMIT)
        {
            return Err("preview key snapshot invalid");
        }
        let mut text = String::new();
        file.take(LIMIT + 1)
            .read_to_string(&mut text)
            .map_err(|_| "preview key snapshot invalid")?;
        if text.len() as u64 > LIMIT {
            return Err("preview key snapshot invalid");
        }
        Ok(text)
    }

    async fn local_config(play: bool) -> Result<Config, &'static str> {
        let input = std::env::var("QWIZ_PREVIEW_RUNTIME_DSN")
            .map_err(|_| "missing preview runtime PostgreSQL settings")?;
        let cfg =
            runtime_config(&input).ok_or("invalid local preview runtime PostgreSQL settings")?;
        let proof = std::env::var("QWIZ_PREVIEW_DB_PROOF")
            .map_err(|_| "missing preview PostgreSQL enrollment proof")?;
        if !opaque(proof.as_bytes()) {
            return Err("invalid preview PostgreSQL enrollment proof");
        }

        let db_config = cfg.clone();
        let enrolled = tokio::task::spawn_blocking(move || {
            db_config
                .connect(NoTls)
                .ok()
                .and_then(|mut db| {
                    db.query_one(
                "SELECT qwiz_preview.guard($1) AND current_user='qwiz_fixture_answer_runtime'
                 AND to_regclass('public.qwiz_rust_public_answer_fixture') IS NOT NULL
                 AND (NOT $2::bool OR to_regprocedure('qwiz_preview.projector_read(text,bytea)') IS NOT NULL)
                 AND NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=current_user AND
                 (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
                 AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members m
                 JOIN pg_catalog.pg_roles r ON r.oid=m.member WHERE r.rolname=current_user)",
                &[&proof,&play]).ok()
                })
                .and_then(|r| r.try_get::<_, bool>(0).ok())
                .unwrap_or(false)
        })
        .await
        .map_err(|_| "preview PostgreSQL enrollment refused")?;
        if !enrolled {
            return Err("preview PostgreSQL enrollment refused");
        }
        Ok(cfg)
    }

    async fn bind_local_preview(
        verifier: Arc<KeyCache>,
        play: bool,
    ) -> Result<
        Result<public_answer_http::Bound, qwiz_core::geo_http_stand::StartError>,
        &'static str,
    > {
        let cfg = local_config(play).await?;
        Ok(if play {
            public_answer_http::bind_persistent_play(verifier, cfg, 0, 2).await
        } else {
            public_answer_http::bind_realtime(verifier, cfg, 0, 2).await
        })
    }

    pub async fn run() -> Result<(), &'static str> {
        #[cfg(not(feature = "render-storage"))]
        if std::env::var_os("RENDER").is_some()
            || std::env::var_os("QWIZ_RENDER_DB_PROFILE").is_some()
            || std::env::var_os("QWIZ_RENDER_PRIVATE_LEASE_PIPE").is_some()
        {
            return Err("render storage feature required");
        }
        #[cfg(feature = "render-storage")]
        let mut render = RenderPostgres::from_env(RenderStoreRole::Game)?;
        #[cfg(feature = "render-storage")]
        let inherited = read_private_classroom_bootstrap()?;
        #[cfg(feature = "render-storage")]
        if let Some(lease) = inherited.as_ref() {
            render.as_mut().ok_or("private classroom bootstrap refused")?.bind_private_classroom_game(lease)?;
        }
        let path = std::path::PathBuf::from(
            std::env::var_os("QWIZ_PREVIEW_JWKS_SNAPSHOT_FILE")
                .ok_or("missing preview key snapshot path")?,
        );
        if !path.is_absolute() {
            return Err("preview key snapshot requires an absolute path");
        }
        let initial = public_snapshot(&path)?;
        let verifier = Arc::new(
            KeyCache::new(ISSUER, &initial, KEY_TTL).map_err(|_| "preview key snapshot refused")?,
        );
        let play = std::env::var("QWIZ_PREVIEW_ENABLE_PLAY").as_deref() == Ok("1");
        #[cfg(feature = "render-storage")]
        let server = if let Some(store) = render {
            public_answer_http::bind_render_play(verifier.clone(), store, 0, 2).await
        } else {
            bind_local_preview(verifier.clone(), play).await?
        };
        #[cfg(not(feature = "render-storage"))]
        let server = bind_local_preview(verifier.clone(), play).await?;
        let server = server.map_err(|_| "guarded preview runtime refused")?;
        let port = server
            .address()
            .map_err(|_| "preview runtime address unavailable")?
            .port();

        {
            let mut out = std::io::stdout().lock();
            let mut frame=serde_json::json!({"upstreamPort":port});
            #[cfg(feature = "render-storage")]
            if let Some(lease) = inherited { frame["generation"]=serde_json::json!(lease.generation); }
            writeln!(out, "{frame}")
                .and_then(|_| out.flush())
                .map_err(|_| "preview runtime readiness pipe unavailable")?;
        }
        // Existing KeyCache expiry and issuer pinning remain intact. A trusted
        // local supervisor may atomically replace this public-key snapshot; no
        // network fetches, external IdP, or browser traffic are introduced.
        let watcher = tokio::spawn(async move {
            let mut last = initial;
            loop {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let path = path.clone();
                if let Ok(Ok(update)) =
                    tokio::task::spawn_blocking(move || public_snapshot(&path)).await
                {
                    if update != last {
                        let _ = verifier.refresh(&update);
                        last = update;
                    }
                }
            }
        });
        let (stop, closed) = tokio::sync::oneshot::channel();
        std::thread::spawn(move || {
            let mut input = std::io::stdin().lock();
            let _ = input.read(&mut [0u8; 1]);
            let _ = stop.send(());
        });
        let result = server
            .serve(async move {
                let _ = closed.await;
            })
            .await
            .map_err(|_| "preview runtime listener failed");
        watcher.abort();
        result
    }
}

#[cfg(feature = "http-stand")]
#[tokio::main(flavor = "current_thread")]
async fn main() -> std::process::ExitCode {
    match preview::run().await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(not(feature = "http-stand"))]
fn main() -> std::process::ExitCode {
    eprintln!("Enable the native http-stand feature.");
    std::process::ExitCode::FAILURE
}

#[cfg(all(test,feature="render-storage"))]
#[test]
#[ignore="only the isolated two-process TLS/PostgreSQL classroom fixture"]
fn classroom_native_game_process(){
    assert_eq!(std::env::var("QWIZ_RENDER_TLS_DRIVER_FIXTURE").as_deref(),Ok("1"));
    assert_eq!(main(),std::process::ExitCode::SUCCESS);
}
