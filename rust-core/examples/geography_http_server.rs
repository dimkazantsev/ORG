//! Local operator entrypoint. This process never binds an external address.
#[cfg(feature = "http-stand")]
use qwiz_core::geo_http_stand::{bind, JwtVerifier, Links};

#[cfg(feature = "http-stand")]
fn bounded_file(var: &str, cap: u64) -> Result<String, &'static str> {
    use std::io::Read;
    let path = std::env::var(var).map_err(|_| "configuration file not set")?;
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
    let jwks = bounded_file("QWIZ_STAND_JWKS_FILE", 65536)?;
    let links = bounded_file("QWIZ_STAND_LINKS_FILE", 1_048_576)?;
    let port = std::env::var("QWIZ_STAND_HTTP_PORT")
        .unwrap_or("0".into())
        .parse()
        .map_err(|_| "port invalid")?;
    let server = bind(
        JwtVerifier::new(&iss, &jwks).map_err(|_| "JWKS or issuer invalid")?,
        Links::from_json(&links).map_err(|_| "local session bindings invalid")?,
        pg,
        port,
        4,
    )
    .await
    .map_err(|_| "cannot start guarded local HTTP stand")?;
    println!(
        "Standalone test route on http://{}/stand/geography/answer",
        server.address().map_err(|_| "cannot read local address")?
    );
    server
        .serve(std::future::pending())
        .await
        .map_err(|_| "local HTTP listener failed")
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
