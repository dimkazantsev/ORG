#[cfg(feature = "pg-stand")]
fn main() -> Result<(), &'static str> {
    use postgres::{config::Host, Config, NoTls};
    use qwiz_core::{
        geo_pg_stand::Error,
        geo_phase_worker::{Step, Worker},
    };
    use std::{thread, time::Duration};

    let raw =
        std::env::var("QWIZ_GEO_STAND_URL").map_err(|_| "explicit disposable DSN required")?;
    let mut cfg: Config = raw.parse().map_err(|_| "invalid disposable DSN")?;
    if cfg.get_dbname() != Some("qwiz_geo_stand")
        || !matches!(cfg.get_hosts(),[Host::Tcp(h)] if h=="127.0.0.1")
    {
        return Err("only the disposable loopback database is accepted");
    }
    cfg.connect_timeout(Duration::from_secs(3))
        .options("-c statement_timeout=5000 -c lock_timeout=1000");
    let mut backoff = Duration::from_millis(250);
    loop {
        if let (Ok(mut a), Ok(mut b)) = (cfg.connect(NoTls), cfg.connect(NoTls)) {
            match Worker::attach(&mut a, &mut b) {
                Ok(mut worker) => {
                    backoff = Duration::from_millis(250);
                    loop {
                        match worker.step(Duration::from_secs(30)) {
                            Ok(Step::Parked) => eprintln!("A stand room is parked; it will re-arm on the next relevant change."),
                            Ok(_) => {}
                            Err(_) => break,
                        }
                    }
                }
                Err(Error::WrongDatabase) => return Err("stand marker not present"),
                Err(_) => {}
            }
        }
        thread::sleep(backoff);
        backoff = (backoff * 2).min(Duration::from_secs(5));
    }
}

#[cfg(not(feature = "pg-stand"))]
fn main() {
    eprintln!("Enable the pg-stand Cargo feature to run the disposable worker.");
}
