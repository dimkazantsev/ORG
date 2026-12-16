#![cfg(feature = "pg-stand")]
use postgres::NoTls;
use qwiz_core::geo_pg_stand::{Adapter, Submission};

#[test]
#[ignore = "run after the main stand test and a restart of its disposable PostgreSQL process"]
fn committed_receipt_and_stage_closure_survive_database_process_restart() {
    let ds = std::env::var("QWIZ_GEO_STAND_URL").expect("explicit disposable stand DSN");
    let cfg: postgres::Config = ds.parse().unwrap();
    assert_eq!(cfg.get_dbname(), Some("qwiz_geo_stand"));
    assert!(matches!(cfg.get_hosts(),[postgres::config::Host::Tcp(s)] if s=="127.0.0.1"));
    let mut client = cfg.connect(NoTls).unwrap();
    let token = {
        let mut t = [0u8; 32];
        t[..8].copy_from_slice(&100i64.to_be_bytes());
        t
    };
    let r = Adapter::attach(&mut client)
        .unwrap()
        .submit(
            &token,
            Submission {
                room: 100,
                card: 6,
                expected_index: 0,
                request_id: [1; 16],
                answer: "r_a",
            },
        )
        .unwrap();
    assert!(r.replayed);
    assert_eq!(r.response["last_award"], 10);
    let row = client
        .query_one(
            "SELECT score,(SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=100)
        FROM qwiz_geo_stand.teams WHERE room=100 AND id=1",
            &[],
        )
        .unwrap();
    assert_eq!((row.get::<_, i32>(0), row.get::<_, i64>(1)), (10, 1));
    let stamp: i64 = client
        .query_one(
            "SELECT advanced_us FROM qwiz_geo_stand.finish_gate WHERE room=311 AND card=6",
            &[],
        )
        .unwrap()
        .get(0);
    let mut token = [0; 32];
    token[..8].copy_from_slice(&311i64.to_be_bytes());
    let again = Adapter::attach(&mut client)
        .unwrap()
        .submit(
            &token,
            Submission {
                room: 311,
                card: 6,
                expected_index: 1,
                request_id: [2; 16],
                answer: "r_a",
            },
        )
        .unwrap();
    assert!(again.replayed);
    assert_eq!(again.response["finished"], true);
    let after: i64 = client
        .query_one(
            "SELECT advanced_us FROM qwiz_geo_stand.finish_gate WHERE room=311 AND card=6",
            &[],
        )
        .unwrap()
        .get(0);
    assert_eq!(stamp, after);
    let current: i32 = client
        .query_one("SELECT card FROM qwiz_geo_stand.rooms WHERE id=320", &[])
        .unwrap()
        .get(0);
    assert_eq!(current, 7);
    let mut token = [0; 32];
    token[..8].copy_from_slice(&320i64.to_be_bytes());
    let migrated = Adapter::attach(&mut client)
        .unwrap()
        .submit(
            &token,
            Submission {
                room: 320,
                card: 6,
                expected_index: 1,
                request_id: [2; 16],
                answer: "r_a",
            },
        )
        .unwrap();
    assert!(migrated.replayed);
    assert_eq!(migrated.response["finished"], true);
    let repeats: i64 = client
        .query_one(
            "SELECT count(*) FROM qwiz_geo_stand.stage_transitions WHERE room=320",
            &[],
        )
        .unwrap()
        .get(0);
    assert_eq!(repeats, 1);
}
