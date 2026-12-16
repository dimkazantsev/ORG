#[cfg(feature = "pg-stand")]
fn main() -> Result<(), &'static str> {
    use postgres::{Config, NoTls};
    use qwiz_core::geo_stage_import::{import, validate_target, MAX_BYTES};
    use std::{io::Read, time::Duration};

    let mut cfg: Config = std::env::var("QWIZ_GEO_STAND_URL")
        .map_err(|_| "missing stand DSN")?
        .parse()
        .map_err(|_| "invalid stand DSN")?;
    validate_target(&cfg).map_err(|_| "only the disposable loopback database is accepted")?;
    cfg.connect_timeout(Duration::from_secs(3))
        .options("-c statement_timeout=5000 -c lock_timeout=1000");
    let mut bytes = Vec::new();
    std::io::stdin()
        .lock()
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "could not read synthetic snapshot")?;
    let mut db = cfg.connect(NoTls).map_err(|_| "stand connection failed")?;
    let imported = import(&mut db, &bytes)
        .map_err(|_| "snapshot rejected or target already contains its identifiers")?;
    println!(
        "Synthetic room imported: {} players, {} saved decks.",
        imported.players, imported.decks
    );
    Ok(())
}

#[cfg(not(feature = "pg-stand"))]
fn main() {
    eprintln!("Enable the pg-stand feature for the disposable importer.");
}
