#[cfg(feature = "pg-stand")]
fn main() -> Result<(), &'static str> {
    use postgres::{Config, NoTls};
    use qwiz_core::geo_stage_import::{
        import, read_admission, set_admission, validate_target, MAX_BYTES,
    };
    use std::{io::Read, time::Duration};

    let mut cfg: Config = std::env::var("QWIZ_GEO_STAND_URL")
        .map_err(|_| "missing stand DSN")?
        .parse()
        .map_err(|_| "invalid stand DSN")?;
    validate_target(&cfg).map_err(|_| "only the disposable loopback database is accepted")?;
    cfg.connect_timeout(Duration::from_secs(3))
        .options("-c statement_timeout=5000 -c lock_timeout=1000");
    let args: Vec<_> = std::env::args().skip(1).collect();
    let control =
        match args.as_slice() {
            [] => None,
            [mode] if mode == "--status" => Some(None),
            [mode, revision] if mode == "--drain" || mode == "--enable" => {
                let expected = revision
                    .parse::<i64>()
                    .map_err(|_| "revision must be an integer")?;
                Some(Some((expected, mode == "--enable")))
            }
            _ => return Err(
                "usage: no arguments to import, --status, --drain REVISION, or --enable REVISION",
            ),
        };
    if let Some(change) = control {
        let mut db = cfg.connect(NoTls).map_err(|_| "stand connection failed")?;
        let status = match change {
            Some((rev, allow)) => set_admission(&mut db, rev, allow),
            None => read_admission(&mut db),
        }
        .map_err(|_| "admission not changed or status unavailable; re-read the revision")?;
        println!(
            "New Rust rooms: {}; revision {}",
            if status.accepting {
                "enabled"
            } else {
                "draining"
            },
            status.revision
        );
        return Ok(());
    }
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
