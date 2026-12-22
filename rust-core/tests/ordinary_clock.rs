#![cfg(feature = "pg-stand")]
use postgres::{Client, Config, NoTls};
use qwiz_core::ordinary_clock::{Step, Worker};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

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

fn next(c: &mut Client, room: &str, target: &Value) {
    c.execute(
        "INSERT INTO qwiz_round_stand.clock_next VALUES($1::text::uuid,'first',0,'second',$2)",
        &[&room, target],
    )
    .unwrap();
}

fn state(c: &mut Client, room: &str) -> (String, String, i64, i64, i64, i32) {
    let s = c
        .query_one(
            "SELECT phase,generation,deadline_us,
       (SELECT count(*) FROM qwiz_round_stand.phase_events WHERE room=r.id),
       (SELECT count(*) FROM qwiz_round_stand.answers WHERE room=r.id),
       (SELECT score FROM qwiz_round_stand.teams WHERE room=r.id)
       FROM qwiz_round_stand.rooms r WHERE id=$1::text::uuid",
            &[&room],
        )
        .unwrap();
    (s.get(0), s.get(1), s.get(2), s.get(3), s.get(4), s.get(5))
}

fn wait_for(w: &mut Worker<'_>, step: Step) {
    let start = Instant::now();
    loop {
        assert!(
            start.elapsed() < Duration::from_secs(3),
            "missing step {step:?}"
        );
        if w.step(Duration::from_millis(100)).unwrap() == step {
            return;
        }
    }
}

#[test]
#[ignore = "disposable loopback PostgreSQL (apply round_pg_stand fixture)"]
fn ordinary_clock_restarts_handles_lock_and_advances_exactly_one_question() {
    let mut setup = db();
    let room: String = setup
        .query_one("SELECT gen_random_uuid()::text", &[])
        .unwrap()
        .get(0);
    let q = json!({"kind":"single","options":["A","B"],"correct":0,"answer_duration":2});
    let target = json!({"kind":"single","options":["C","D"],"correct":1,"duration":" 9 "});
    let mut w1 = db();
    let mut c1 = db();
    let mut worker = Worker::attach(&mut w1, &mut c1).unwrap();
    setup.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
      VALUES($1::text::uuid,'question','first',0,
      (extract(epoch FROM clock_timestamp())*1000000)::bigint-1000000,$2)", &[&room,&q]).unwrap();
    setup
        .execute(
            "INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id)
      VALUES($1::text::uuid,$1,'clock fixture',2,'owner')",
            &[&room],
        )
        .unwrap();
    setup
        .execute(
            "INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,1,10)",
            &[&room],
        )
        .unwrap();
    setup.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,1,1,true)",&[&room]).unwrap();
    setup.execute("INSERT INTO qwiz_round_stand.answers VALUES($1::text::uuid,1,0,'first',0,true,10,'{}')",&[&room]).unwrap();
    assert_eq!(state(&mut setup, &room).0, "question");
    let mut locking = setup.transaction().unwrap();
    locking
        .execute(
            "INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",
            &[&room],
        )
        .unwrap();
    locking.commit().unwrap();
    let mut hold = db();
    let mut locked = hold.transaction().unwrap();
    locked
        .query_one(
            "SELECT 1 FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid FOR UPDATE",
            &[&room],
        )
        .unwrap();
    wait_for(&mut worker, Step::Retry);
    assert_eq!(state(&mut setup, &room).3, 0);
    locked
        .execute(
            "UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",
            &[&room],
        )
        .unwrap();
    locked.commit().unwrap();
    wait_for(&mut worker, Step::Wake);
    assert_eq!(state(&mut setup, &room).0, "question");
    setup
        .execute(
            "UPDATE qwiz_round_stand.rooms SET paused=false WHERE id=$1::text::uuid",
            &[&room],
        )
        .unwrap();

    // Start a second process with its startup snapshot before either racer has moved.
    let mut w2 = db();
    let mut c2 = db();
    let mut competitor = Worker::attach(&mut w2, &mut c2).unwrap();
    wait_for(&mut worker, Step::Revealed);
    assert_ne!(competitor.step(Duration::ZERO).unwrap(), Step::Revealed);
    let (phase, generation, deadline, events, answers, points) = state(&mut setup, &room);
    assert_eq!(
        (phase.as_str(), generation.as_str(), events, answers, points),
        ("result", "first", 1, 1, 10)
    );
    let entered: i64 = setup
        .query_one(
            "SELECT entered_us FROM qwiz_round_stand.phase_events WHERE room=$1::text::uuid",
            &[&room],
        )
        .unwrap()
        .get(0);
    assert_eq!(deadline - entered, 5_000_000);
    drop(worker);
    drop(competitor);
    setup
        .execute(
            "UPDATE qwiz_round_stand.rooms
      SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1
      WHERE id=$1::text::uuid",
            &[&room],
        )
        .unwrap();
    let mut w3 = db();
    let mut c3 = db();
    let mut restart = Worker::attach(&mut w3, &mut c3).unwrap();
    wait_for(&mut restart, Step::Parked);
    assert_eq!(state(&mut setup, &room).0, "result");
    next(&mut setup, &room, &target);
    let lower: i64 = setup
        .query_one(
            "SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint",
            &[],
        )
        .unwrap()
        .get(0);
    wait_for(&mut restart, Step::NextQuestion);
    let (phase, generation, deadline, events, answers, points) = state(&mut setup, &room);
    assert_eq!(
        (phase.as_str(), generation.as_str(), events, answers, points),
        ("question", "second", 1, 1, 10)
    );
    let row = setup
        .query_one(
            "SELECT question_index,question,(extract(epoch FROM clock_timestamp())*1000000)::bigint
      FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",
            &[&room],
        )
        .unwrap();
    assert_eq!(row.get::<_, i32>(0), 1);
    assert_eq!(row.get::<_, Value>(1), target);
    assert!((lower..=row.get(2)).contains(&(deadline - 10_000_000)));
    setup
        .execute(
            "DELETE FROM qwiz_round_stand.clock_next WHERE room=$1::text::uuid",
            &[&room],
        )
        .unwrap();
    setup
        .execute(
            "DELETE FROM qwiz_round_stand.clock_rooms WHERE room=$1::text::uuid",
            &[&room],
        )
        .unwrap();
}
