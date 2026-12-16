//! Local operator entrypoint. This process never binds an external address.
#[cfg(feature = "http-stand")]
use qwiz_core::geo_http_stand::{bind, KeyCache};

#[cfg(feature = "http-stand")]
fn bounded_file(path: &std::path::Path, cap: u64) -> Result<String, &'static str> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|_| "configuration file unavailable")?;
    let mut data = String::new();
    file.take(cap + 1)
        .read_to_string(&mut data)
        .map_err(|_| "configuration file unreadable")?;
    if data.len() as u64 > cap {
        return Err("configuration file too large");
    }
    Ok(data)
}
#[cfg(feature = "http-stand")]
async fn run() -> Result<(), &'static str> {
    let dsn = std::env::var("QWIZ_GEO_STAND_URL").map_err(|_| "stand DSN not set")?;
    let pg = dsn.parse().map_err(|_| "stand DSN invalid")?;
    let iss = std::env::var("QWIZ_STAND_JWT_ISSUER").map_err(|_| "JWT issuer not set")?;
    let path = std::path::PathBuf::from(
        std::env::var_os("QWIZ_STAND_KEY_SNAPSHOT_FILE").ok_or("key snapshot file not set")?,
    );
    let initial = bounded_file(&path, 66_560)?;
    let cache = std::sync::Arc::new(
        KeyCache::new(&iss, &initial, std::time::Duration::from_secs(900))
            .map_err(|_| "JWKS snapshot invalid or stale")?,
    );
    let port = std::env::var("QWIZ_STAND_HTTP_PORT")
        .unwrap_or("0".into())
        .parse()
        .map_err(|_| "port invalid")?;
    let server = bind(cache.clone(), pg, port, 4)
        .await
        .map_err(|_| "cannot start guarded local HTTP stand")?;
    println!(
        "Standalone test route on http://{}/stand/geography/answer",
        server.address().map_err(|_| "cannot read local address")?
    );
    let watcher = tokio::spawn(async move {
        let mut last = initial;
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            let path = path.clone();
            if let Ok(Ok(data)) =
                tokio::task::spawn_blocking(move || bounded_file(&path, 66_560)).await
            {
                if data != last {
                    if cache.refresh(&data).is_err() {
                        eprintln!("Key snapshot rejected; no validity extension.");
                    }
                    last = data;
                }
            }
        }
    });
    let result = server
        .serve(std::future::pending())
        .await
        .map_err(|_| "local HTTP listener failed");
    watcher.abort();
    result
}
#[cfg(feature = "http-stand")]
#[tokio::main(flavor = "current_thread")]
async fn main() -> std::process::ExitCode {
    match run().await {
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
}
