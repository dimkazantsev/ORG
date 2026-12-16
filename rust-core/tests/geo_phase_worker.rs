#![cfg(feature = "pg-stand")]
use postgres::{Client, Config, NoTls};
use qwiz_core::geo_phase_worker::{set_paused, Step, Worker};
use serde_json::json;
use std::{
    thread,
    time::{Duration, Instant},
};

const LIVE: i64 = 8401;
const RECOVER: i64 = 8402;
const EXPIRED: i64 = 8403;
const PARKED: i64 = 8404;

fn db() -> Client {
    let mut config: Config = std::env::var("QWIZ_GEO_STAND_URL")
        .unwrap()
        .parse()
        .unwrap();
    assert_eq!(config.get_dbname(), Some("qwiz_geo_stand"));
    assert!(matches!(config.get_hosts(),[postgres::config::Host::Tcp(s)] if s=="127.0.0.1"));
    config
        .options("-c statement_timeout=5000 -c lock_timeout=500")
        .connect(NoTls)
        .unwrap()
}

fn seed(c: &mut Client, id: i64, after_us: i64) {
    let settings = json!({"arcade_mode":"russia_map","stats_seconds":6});
    let phase = json!({"Intermission":{"card":0,"kind":"round","title":"Map","settings":settings}});
    let timeline = json!([{"type":"round","title":"Map","settings":settings},{"type":"finale","title":"Finish","settings":{}}]);
    let mut tx = c.transaction().unwrap();
    tx.execute(
        "DELETE FROM qwiz_geo_stand.runtime_rooms WHERE id=$1",
        &[&id],
    )
    .unwrap();
    tx.execute(
        "DELETE FROM qwiz_geo_stand.finish_gate WHERE room=$1",
        &[&id],
    )
    .unwrap();
    tx.execute(
        "DELETE FROM qwiz_geo_stand.saved_geo_decks WHERE room=$1",
        &[&id],
    )
    .unwrap();
    tx.execute("DELETE FROM qwiz_geo_stand.runs WHERE room=$1", &[&id])
        .unwrap();
    tx.execute(
        "DELETE FROM qwiz_geo_stand.memberships WHERE room=$1",
        &[&id],
    )
    .unwrap();
    tx.execute("DELETE FROM qwiz_geo_stand.teams WHERE room=$1", &[&id])
        .unwrap();
    tx.execute("DELETE FROM qwiz_geo_stand.rooms WHERE id=$1", &[&id])
        .unwrap();
    tx.execute("INSERT INTO qwiz_geo_stand.rooms(id,card,generation,deadline_us,question_seconds,answer_seconds,modes)
          VALUES($1,0,10,(extract(epoch FROM clock_timestamp())*1000000)::bigint+$2,11,7,ARRAY['locate'])",
          &[&id,&after_us]).unwrap();
    tx.execute("INSERT INTO qwiz_geo_stand.runtime_rooms(id,generation,phase,timeline,question_index,entered_us,deadline_us,bound)
          SELECT id,generation,$2,$3,0,1,deadline_us,true FROM qwiz_geo_stand.rooms WHERE id=$1",
          &[&id,&phase,&timeline]).unwrap();
    tx.execute(
        "INSERT INTO qwiz_geo_stand.teams(room,id) VALUES($1,1)",
        &[&id],
    )
    .unwrap();
    tx.execute(
        "INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team) VALUES($1,$1,1,1)",
        &[&id],
    )
    .unwrap();
    tx.execute(
        "INSERT INTO qwiz_geo_stand.runs(room,card,generation,player,deck,updated_us)
          VALUES($1,0,10,1,'[{}]'::jsonb,123)",
        &[&id],
    )
    .unwrap();
    tx.commit().unwrap();
}

fn revision(c: &mut Client, id: i64) -> i64 {
    c.query_one(
        "SELECT generation FROM qwiz_geo_stand.runtime_rooms WHERE id=$1",
        &[&id],
    )
    .unwrap()
    .get(0)
}

fn reason(c: &mut Client, id: i64) -> String {
    let rows = c
        .query(
            "SELECT reason FROM qwiz_geo_stand.runtime_phase_events WHERE room=$1",
            &[&id],
        )
        .unwrap();
    assert_eq!(rows.len(), 1);
    rows[0].get(0)
}

fn wait_for(w: &mut Worker<'_>, mut done: impl FnMut(Step) -> bool) {
    let stop = Instant::now() + Duration::from_secs(4);
    while Instant::now() < stop {
        if done(w.step(Duration::from_millis(40)).unwrap()) {
            return;
        }
    }
    panic!("worker did not reach expected result");
}

#[test]
#[ignore = "requires initialized disposable PostgreSQL"]
fn deadline_worker_on_live_notifications() {
    let mut setup = db();
    setup
        .batch_execute(include_str!("fixtures/geo_phase_worker.sql"))
        .unwrap();
    let mut wake = db();
    let mut drive = db();
    let mut w = Worker::attach(&mut wake, &mut drive).unwrap();

    seed(&mut setup, LIVE, 450_000);
    assert!(set_paused(&mut setup, LIVE, 10, true).unwrap());
    assert!(!set_paused(&mut setup, LIVE, 10, true).unwrap());
    // Let the old alarm expire while paused, including any already-queued hint.
    let hold_until = Instant::now() + Duration::from_millis(550);
    while Instant::now() < hold_until {
        w.step(Duration::from_millis(25)).unwrap();
    }
    assert_eq!(revision(&mut setup, LIVE), 10);
    assert!(!set_paused(&mut setup, LIVE, 9, false).unwrap());
    let before = setup
        .query_one(
            "SELECT deadline_us,paused_at_us FROM qwiz_geo_stand.runtime_rooms WHERE id=$1",
            &[&LIVE],
        )
        .unwrap();
    let old_deadline = before.get::<_, i64>(0);
    assert!(set_paused(&mut setup, LIVE, 10, false).unwrap());
    let after=setup.query_one("SELECT a.deadline_us,r.deadline_us,n.updated_us FROM qwiz_geo_stand.runtime_rooms a
        JOIN qwiz_geo_stand.rooms r ON a.id=r.id JOIN qwiz_geo_stand.runs n ON n.room=a.id WHERE a.id=$1",&[&LIVE]).unwrap();
    let deadline = after.get::<_, i64>(0);
    assert!(deadline - old_deadline >= 500_000);
    assert_eq!(deadline, after.get::<_, i64>(1));
    assert_eq!(deadline - old_deadline, after.get::<_, i64>(2) - 123);

    // Hold the answer room across the newly armed deadline. The worker yields
    // without losing the durable deadline, then retries only this room.
    let mut lock = db();
    let mut held = lock.transaction().unwrap();
    held.query_one(
        "SELECT id FROM qwiz_geo_stand.rooms WHERE id=$1 FOR SHARE",
        &[&LIVE],
    )
    .unwrap();
    wait_for(&mut w, |s| s == Step::Retry);
    assert_eq!(revision(&mut setup, LIVE), 10);
    held.commit().unwrap();
    wait_for(&mut w, |_| revision(&mut setup, LIVE) == 11);
    for _ in 0..3 {
        setup
            .execute(
                "SELECT pg_notify('qwiz_geo_phase_v1',$1)",
                &[&LIVE.to_string()],
            )
            .unwrap();
        w.step(Duration::from_millis(5)).unwrap();
    }
    assert_eq!(reason(&mut setup, LIVE), "deadline");
    assert!(!set_paused(&mut setup, LIVE, 10, true).unwrap());

    // When a deck is unavailable, retry a bounded number of times and
    // park the room; adding that generation's deck wakes just the room.
    seed(&mut setup, PARKED, 0);
    let intro = json!({"Intermission":{"card":0,"kind":"card_intro","title":"Map",
        "settings":{"queued_kind":"round","queued_settings":{"arcade_mode":"russia_map","geo_modes":["locate"]}}}});
    let mut prep = setup.transaction().unwrap();
    prep.execute(
        "UPDATE qwiz_geo_stand.runtime_rooms SET phase=$2 WHERE id=$1",
        &[&PARKED, &intro],
    )
    .unwrap();
    prep.execute(
        "UPDATE qwiz_geo_stand.rooms SET accepting=false WHERE id=$1",
        &[&PARKED],
    )
    .unwrap();
    prep.commit().unwrap();
    wait_for(&mut w, |s| s == Step::Parked);
    assert_eq!(revision(&mut setup, PARKED), 10);
    assert_eq!(w.step(Duration::from_millis(10)).unwrap(), Step::Idle);
    let tasks = json!([{"mode":"locate","region":"r_a","answer":"r_a","name":"Stored name","capital":"A",
      "district":"North","region_type":"region","flag":null,"options":[{"id":"r_a","text":"Stored name"}]}]);
    setup
        .execute(
            "INSERT INTO qwiz_geo_stand.saved_geo_decks VALUES($1,0,1,$2)
         ON CONFLICT (room,card,player) DO UPDATE SET tasks=excluded.tasks",
            &[&PARKED, &tasks],
        )
        .unwrap();
    wait_for(&mut w, |_| revision(&mut setup, PARKED) == 11);
    assert_eq!(reason(&mut setup, PARKED), "deadline");

    // Prepare work with no listener. The trigger notification is not durable.
    drop(w);
    drop(wake);
    drop(drive);
    seed(&mut setup, RECOVER, 60_000_000);
    setup
        .execute(
            "INSERT INTO qwiz_geo_stand.finish_gate(room,card,generation,advanced_us)
        VALUES($1,0,10,1)",
            &[&RECOVER],
        )
        .unwrap();
    seed(&mut setup, EXPIRED, 120_000);
    thread::sleep(Duration::from_millis(150));
    assert_eq!(revision(&mut setup, RECOVER), 10);
    assert_eq!(revision(&mut setup, EXPIRED), 10);
}

#[test]
#[ignore = "run after deadline_worker_on_live_notifications and a disposable server restart"]
fn recovers_missed_work_after_postgres_restart() {
    let mut check = db();
    let mut wake = db();
    let mut drive = db();
    let mut w = Worker::attach(&mut wake, &mut drive).unwrap();
    wait_for(&mut w, |_| {
        revision(&mut check, RECOVER) == 11 && revision(&mut check, EXPIRED) == 11
    });
    assert_eq!(reason(&mut check, RECOVER), "complete");
    assert_eq!(reason(&mut check, EXPIRED), "deadline");
}
