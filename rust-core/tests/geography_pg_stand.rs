#![cfg(feature = "pg-stand")]
use postgres::{Client, Config, NoTls};
use qwiz_core::geo_pg_stand::{Adapter, Committed, Error, Projector, StageDriver, Submission};
use qwiz_core::geo_phase_pg::{Driver, Trigger};
use serde_json::json;
use std::{
    sync::{Arc, Barrier},
    thread,
    time::Instant,
};
const URL: &str = "QWIZ_GEO_STAND_URL";

fn config() -> Config {
    let s = std::env::var(URL).expect("explicit disposable PostgreSQL DSN");
    let mut cfg: Config = s.parse().unwrap();
    assert_eq!(cfg.get_dbname(), Some("qwiz_geo_stand"));
    assert_eq!(cfg.get_hosts().len(), 1);
    assert!(matches!(&cfg.get_hosts()[0],postgres::config::Host::Tcp(s) if s=="127.0.0.1"));
    cfg.options("-c statement_timeout=10000 -c lock_timeout=8000");
    cfg
}
fn conn() -> Client {
    config().connect(NoTls).unwrap()
}
fn bootstrap() -> Client {
    let mut cfg = config();
    cfg.dbname("postgres");
    let mut admin = cfg.connect(NoTls).unwrap();
    if admin
        .query_opt(
            "SELECT 1 FROM pg_database WHERE datname='qwiz_geo_stand'",
            &[],
        )
        .unwrap()
        .is_none()
    {
        admin
            .batch_execute("CREATE DATABASE qwiz_geo_stand")
            .unwrap();
    }
    assert!(matches!(
        Adapter::attach(&mut admin),
        Err(Error::WrongDatabase)
    ));
    let mut db = conn();
    if db
        .query_one("SELECT to_regnamespace('qwiz_geo_stand') IS NULL", &[])
        .unwrap()
        .get::<_, bool>(0)
    {
        db.batch_execute(include_str!("fixtures/geography_pg_stand.sql"))
            .unwrap();
    }
    db.batch_execute(include_str!("fixtures/geography_pg_auth.sql"))
        .unwrap();
    db.batch_execute(include_str!("fixtures/geography_pg_snapshot.sql"))
        .unwrap();
    db.batch_execute(include_str!("fixtures/geography_pg_finish.sql"))
        .unwrap();
    db.batch_execute(include_str!("fixtures/geography_pg_stage.sql"))
        .unwrap();
    db.batch_execute(include_str!("fixtures/geo_phase_pg.sql"))
        .unwrap();
    db.batch_execute(include_str!("fixtures/round_pg_stand.sql"))
        .unwrap();
    Adapter::attach(&mut db).unwrap();
    db.batch_execute(
        "TRUNCATE qwiz_geo_stand.import_player_alias,qwiz_geo_stand.room_build_snapshot,qwiz_geo_stand.saved_geo_decks,qwiz_geo_stand.host_owners,qwiz_geo_stand.host_admins,qwiz_geo_stand.room_alias,qwiz_geo_stand.runtime_phase_events,qwiz_geo_stand.runtime_rooms,qwiz_geo_stand.stage_links,qwiz_geo_stand.stage_transitions,qwiz_geo_stand.projection_meta,qwiz_geo_stand.finish_gate,qwiz_geo_stand.player_access,qwiz_geo_stand.auth_sessions,qwiz_geo_stand.receipts,qwiz_geo_stand.runs,qwiz_geo_stand.memberships,\
        qwiz_geo_stand.teams,qwiz_geo_stand.rooms,qwiz_geo_stand.sessions,qwiz_geo_stand.catalog;\
        INSERT INTO qwiz_geo_stand.catalog VALUES('r_a','Current catalog label')",
    )
    .unwrap();
    db
}
fn session(room: i64, member: usize) -> [u8; 32] {
    let mut s = [0; 32];
    s[..8].copy_from_slice(&room.to_be_bytes());
    s[8..16].copy_from_slice(&(member as u64).to_be_bytes());
    s
}
fn seed(db: &mut Client, room: i64, n: usize, age_us: i64, team_points: i32) {
    let task = json!({"mode":"locate","region":"r_a","answer":"r_a","name":"Stored label","capital":"A",
        "district":"North","region_type":"region","flag":null,"options":[{"id":"r_a","text":"Stored label"}]});
    let deck = json!([task.clone(), task]);
    let mut tx = db.transaction().unwrap();
    tx.execute("INSERT INTO qwiz_geo_stand.rooms(id,card,deadline_us,question_seconds,answer_seconds,modes)
        VALUES($1,6,(extract(epoch FROM clock_timestamp())*1000000)::bigint+120000000,30,8,ARRAY['locate'])",&[&room]).unwrap();
    tx.execute(
        "INSERT INTO qwiz_geo_stand.teams(room,id,score) VALUES($1,1,$2)",
        &[&room, &team_points],
    )
    .unwrap();
    for i in 0..n {
        let subject = room * 1000 + i as i64;
        let player = i as i64 + 1;
        let token = session(room, i);
        tx.execute("INSERT INTO qwiz_geo_stand.sessions VALUES(sha256($1::bytea),$2,clock_timestamp()+interval '20 min')",
            &[&&token[..],&subject]).unwrap();
        tx.execute(
            "INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team) VALUES($1,$2,$3,1)",
            &[&room, &subject, &player],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us)
            VALUES($1,6,$2,$3,(extract(epoch FROM clock_timestamp())*1000000)::bigint-$4)",
            &[&room, &player, &deck, &age_us],
        )
        .unwrap();
    }
    tx.commit().unwrap();
}
fn cmd(room: i64, id: u8, expected_index: i32) -> Submission<'static> {
    Submission {
        room,
        card: 6,
        expected_index,
        request_id: [id; 16],
        answer: "r_a",
    }
}
fn submit(db: &mut Client, session: [u8; 32], q: Submission<'_>) -> Result<Committed, Error> {
    Adapter::attach(db).unwrap().submit(&session, q)
}
fn scoreboard(db: &mut Client, room: i64) -> (i32, i64, i64) {
    let row=db.query_one("SELECT t.score,(SELECT coalesce(sum(r.score),0) FROM qwiz_geo_stand.runs r WHERE r.room=t.room),
        (SELECT count(*) FROM qwiz_geo_stand.receipts p WHERE p.room=t.room)
        FROM qwiz_geo_stand.teams t WHERE t.room=$1 AND t.id=1",&[&room]).unwrap();
    (row.get(0), row.get(1), row.get(2))
}
fn burst(room: i64, requests: &[(usize, u8)]) -> Vec<(Result<Committed, Error>, f64)> {
    let gate = Arc::new(Barrier::new(requests.len()));
    let handles: Vec<_> = requests
        .iter()
        .map(|&(member, id)| {
            let gate = gate.clone();
            let mut db = conn();
            thread::spawn(move || {
                let attached = Adapter::attach(&mut db);
                gate.wait();
                let mut api = attached.unwrap();
                let start = Instant::now();
                let r = api.submit(&session(room, member), cmd(room, id, 0));
                (r, start.elapsed().as_secs_f64() * 1000.0)
            })
        })
        .collect();
    handles.into_iter().map(|t| t.join().unwrap()).collect()
}

#[test]
#[ignore = "requires a disposable loopback PostgreSQL database"]
fn real_postgres_authorization_retries_atomicity_and_concurrency() {
    let mut db = bootstrap();
    let v: String = db.query_one("SHOW server_version", &[]).unwrap().get(0);
    println!("native PostgreSQL {v}");
    for r in 100..=108 {
        seed(
            &mut db,
            r,
            1,
            if r == 105 { 40_000_000 } else { 0 },
            if r == 104 { i32::MAX } else { 0 },
        );
    }

    assert!(matches!(
        submit(&mut db, [9; 32], cmd(100, 1, 0)),
        Err(Error::Denied)
    ));
    assert!(matches!(
        submit(&mut db, session(100, 0), cmd(101, 1, 0)),
        Err(Error::Denied)
    ));
    let wrong_card = Submission {
        card: 7,
        ..cmd(100, 1, 0)
    };
    assert!(matches!(
        submit(&mut db, session(100, 0), wrong_card),
        Err(Error::Denied)
    ));
    db.execute(
        "UPDATE qwiz_geo_stand.sessions SET expires_at=clock_timestamp()-interval '1s'
        WHERE subject=108000",
        &[],
    )
    .unwrap();
    assert!(matches!(
        submit(&mut db, session(108, 0), cmd(108, 1, 0)),
        Err(Error::Denied)
    ));
    assert_eq!(scoreboard(&mut db, 100), (0, 0, 0));

    let first = submit(&mut db, session(100, 0), cmd(100, 1, 0)).unwrap();
    assert_eq!(first.response["last_award"], 10);
    assert_eq!(
        first.response["last_answer"]["correct_text"],
        "Current catalog label"
    );
    assert_eq!(
        first.response["question"],
        json!({"mode":"locate","name":"Stored label"})
    );
    let replay = submit(&mut conn(), session(100, 0), cmd(100, 1, 0)).unwrap();
    assert!(replay.replayed);
    assert_eq!(first.response, replay.response);
    assert!(matches!(
        submit(
            &mut db,
            session(100, 0),
            Submission {
                answer: "wrong",
                ..cmd(100, 1, 0)
            }
        ),
        Err(Error::Conflict)
    ));
    assert!(matches!(
        submit(&mut db, session(100, 0), cmd(100, 2, 0)),
        Err(Error::Stale)
    ));
    assert_eq!(scoreboard(&mut db, 100), (10, 10, 1));

    let same = burst(102, &[(0, 1), (0, 1)]);
    assert_eq!(
        same.iter()
            .filter(|r| r.0.as_ref().is_ok_and(|x| !x.replayed))
            .count(),
        1
    );
    assert_eq!(
        same.iter()
            .filter(|r| r.0.as_ref().is_ok_and(|x| x.replayed))
            .count(),
        1
    );
    assert_eq!(scoreboard(&mut db, 102), (10, 10, 1));
    let race = burst(103, &[(0, 1), (0, 2)]);
    assert_eq!(race.iter().filter(|r| r.0.is_ok()).count(), 1);
    assert_eq!(
        race.iter()
            .filter(|r| matches!(r.0, Err(Error::Stale)))
            .count(),
        1
    );
    assert_eq!(scoreboard(&mut db, 103), (10, 10, 1));

    assert!(matches!(
        submit(&mut db, session(104, 0), cmd(104, 1, 0)),
        Err(Error::Database)
    ));
    assert_eq!(scoreboard(&mut db, 104), (i32::MAX, 0, 0));
    db.execute(
        "UPDATE qwiz_geo_stand.teams SET score=0 WHERE room=104",
        &[],
    )
    .unwrap();
    assert_eq!(
        submit(&mut db, session(104, 0), cmd(104, 1, 0))
            .unwrap()
            .response["last_award"],
        10
    );
    assert_eq!(scoreboard(&mut db, 104), (10, 10, 1));

    let late = submit(&mut db, session(105, 0), cmd(105, 1, 0)).unwrap();
    assert_eq!(late.response["timed_out"], true);
    assert_eq!(late.response["index"], 1);
    assert_eq!(scoreboard(&mut db, 105), (0, 0, 1));
    assert!(
        submit(&mut conn(), session(105, 0), cmd(105, 1, 0))
            .unwrap()
            .replayed
    );

    db.execute(
        "UPDATE qwiz_geo_stand.rooms SET paused=true WHERE id=106",
        &[],
    )
    .unwrap();
    let paused = submit(&mut db, session(106, 0), cmd(106, 1, 0)).unwrap();
    assert_eq!(paused.response["paused"], true);
    assert_eq!(paused.response["index"], 0);
    assert!(!paused.replayed);
    db.execute(
        "UPDATE qwiz_geo_stand.runs SET deck='[]' WHERE room=107",
        &[],
    )
    .unwrap();
    assert!(matches!(
        submit(&mut db, session(107, 0), cmd(107, 1, 0)),
        Err(Error::LegacyDeck)
    ));
    assert_eq!(scoreboard(&mut db, 106), (0, 0, 0));
    assert_eq!(scoreboard(&mut db, 107), (0, 0, 0));

    // Different teams avoid serializing the writes on a shared score row.
    // One eligible player has no run; an ineligible player must not block.
    let room = 310;
    seed(&mut db, room, 4, 0, 0);
    db.batch_execute(
        "
        INSERT INTO qwiz_geo_stand.teams(room,id) VALUES(310,2);
        UPDATE qwiz_geo_stand.memberships SET team=2 WHERE room=310 AND player=2;
        UPDATE qwiz_geo_stand.memberships SET eligible=false WHERE room=310 AND player=4;
        DELETE FROM qwiz_geo_stand.runs WHERE room=310 AND player=3;
        UPDATE qwiz_geo_stand.runs SET current_index=1 WHERE room=310;
    ",
    )
    .unwrap();
    for i in [0, 1] {
        let ans = submit(&mut db, session(room, i), cmd(room, 2, 1)).unwrap();
        assert_eq!(ans.response["finished"], true);
    }
    let read_mark = |db: &mut Client| -> Option<i64> {
        db.query_opt(
            "SELECT advanced_us FROM qwiz_geo_stand.finish_gate WHERE room=$1 AND card=6",
            &[&room],
        )
        .unwrap()
        .and_then(|r| r.get(0))
    };
    assert_eq!(
        read_mark(&mut db),
        None,
        "missing eligible run blocks early advance"
    );
    db.batch_execute(
        "
        INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,current_index,updated_us)
        SELECT room,card,3,deck,1,(extract(epoch FROM clock_timestamp())*1000000)::bigint
        FROM qwiz_geo_stand.runs WHERE room=310 AND player=1;
    ",
    )
    .unwrap();
    assert!(
        submit(&mut db, session(room, 2), cmd(room, 2, 1))
            .unwrap()
            .response["finished"]
            == true
    );
    let marked = read_mark(&mut db).expect("last eligible answer must close the stage");
    let retry = submit(&mut conn(), session(room, 2), cmd(room, 2, 1)).unwrap();
    assert!(retry.replayed);
    assert_eq!(read_mark(&mut db), Some(marked));

    // Two simultaneous finishers on different teams, plus a retry.
    let room = 311;
    seed(&mut db, room, 2, 0, 0);
    db.batch_execute(
        "
        INSERT INTO qwiz_geo_stand.teams(room,id) VALUES(311,2);
        UPDATE qwiz_geo_stand.memberships SET team=2 WHERE room=311 AND player=2;
        UPDATE qwiz_geo_stand.runs SET current_index=1 WHERE room=311;
    ",
    )
    .unwrap();
    let start = Arc::new(Barrier::new(3));
    let result: Vec<_> = std::thread::scope(|s| {
        let workers: Vec<_> = [0, 1, 0]
            .into_iter()
            .map(|i| {
                let start = start.clone();
                let mut db = conn();
                s.spawn(move || {
                    let mut a = Adapter::attach(&mut db).unwrap();
                    start.wait();
                    a.submit(&session(room, i), cmd(room, 2, 1)).unwrap()
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().unwrap()).collect()
    });
    assert!(result.iter().all(|r| r.response["finished"] == true));
    assert_eq!(result.iter().filter(|r| r.replayed).count(), 1);
    let row=db.query_one("SELECT count(*),count(advanced_us),(SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1) FROM qwiz_geo_stand.finish_gate WHERE room=$1 AND card=6",&[&room]).unwrap();
    assert_eq!(
        (
            row.get::<_, i64>(0),
            row.get::<_, i64>(1),
            row.get::<_, i64>(2)
        ),
        (1, 1, 2)
    );
    println!("one geography stage closure after concurrent cross-team finishers and a replay");

    for (room, paused, age) in [(312, true, 0), (313, false, 40_000_000)] {
        seed(&mut db, room, 1, age, 0);
        db.execute(
            "UPDATE qwiz_geo_stand.runs SET current_index=1 WHERE room=$1",
            &[&room],
        )
        .unwrap();
        db.execute(
            "UPDATE qwiz_geo_stand.rooms SET paused=$2 WHERE id=$1",
            &[&room, &paused],
        )
        .unwrap();
        let r = submit(&mut db, session(room, 0), cmd(room, 2, 1)).unwrap();
        assert_eq!(r.response["last_award"], 0);
        assert_eq!(r.response["paused"], paused);
        assert_eq!(r.response["timed_out"], !paused);
        let n: i64 = db
            .query_one(
                "SELECT count(*) FROM qwiz_geo_stand.finish_gate WHERE room=$1",
                &[&room],
            )
            .unwrap()
            .get(0);
        assert_eq!(
            n, 0,
            "paused or timed-out submission cannot signal early completion"
        );
    }

    let room = 320;
    seed(&mut db, room, 1, 0, 0);
    db.batch_execute("
        UPDATE qwiz_geo_stand.runs SET current_index=1 WHERE room=320;
        INSERT INTO qwiz_geo_stand.stage_links VALUES(320,6,7,90,'Next map',2);
        INSERT INTO qwiz_geo_stand.projection_meta VALUES('00000320',320,'intermission','russia_map','First map',2);
        INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us)
        SELECT room,7,player,deck,0 FROM qwiz_geo_stand.runs WHERE room=320;
    ").unwrap();
    assert_eq!(
        StageDriver::attach(&mut db)
            .unwrap()
            .advance(room, 6)
            .unwrap(),
        None
    );
    let finished = submit(&mut db, session(room, 0), cmd(room, 2, 1)).unwrap();
    assert_eq!(finished.response["finished"], true);
    assert_eq!(
        db.query_one("SELECT card FROM qwiz_geo_stand.rooms WHERE id=320", &[])
            .unwrap()
            .get::<_, i32>(0),
        7
    );
    assert_eq!(
        Projector::attach(&mut db)
            .unwrap()
            .read("00000320")
            .unwrap()["title"],
        "Next map"
    );
    let next_clock:bool=db.query_one("SELECT r.updated_us=t.opened_us AND g.deadline_us=t.opened_us+90000000 FROM qwiz_geo_stand.stage_transitions t JOIN qwiz_geo_stand.rooms g ON g.id=t.room JOIN qwiz_geo_stand.runs r ON (r.room,r.card)=(t.room,t.next_card) WHERE t.room=320",&[]).unwrap().get(0);
    assert!(
        next_clock,
        "opening resets the deadline and next player's question clock"
    );
    assert!(matches!(
        submit(&mut db, session(room, 0), cmd(room, 9, 1)),
        Err(Error::Denied)
    ));
    let replay = submit(&mut db, session(room, 0), cmd(room, 2, 1)).unwrap();
    assert!(replay.replayed);
    assert_eq!(replay.response, finished.response);
    let fresh = Submission {
        card: 7,
        ..cmd(room, 2, 0)
    };
    assert_eq!(
        submit(&mut db, session(room, 0), fresh).unwrap().response["index"],
        1
    );
    assert_eq!(
        StageDriver::attach(&mut db)
            .unwrap()
            .advance(room, 6)
            .unwrap(),
        None
    );
    assert_eq!(
        db.query_one(
            "SELECT reason FROM qwiz_geo_stand.stage_transitions WHERE room=320 AND from_card=6",
            &[]
        )
        .unwrap()
        .get::<_, String>(0),
        "complete"
    );

    // Timer delivery is external to the browser. Two copies race after resume.
    let room = 321;
    seed(&mut db, room, 1, 0, 0);
    db.batch_execute(
        "
        UPDATE qwiz_geo_stand.rooms SET paused=true,deadline_us=1 WHERE id=321;
        INSERT INTO qwiz_geo_stand.stage_links VALUES(321,6,7,90,'After deadline',2);
        INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us)
        SELECT room,7,player,deck,updated_us FROM qwiz_geo_stand.runs WHERE room=321;
    ",
    )
    .unwrap();
    assert_eq!(
        StageDriver::attach(&mut db)
            .unwrap()
            .advance(room, 6)
            .unwrap(),
        None
    );
    db.execute("UPDATE qwiz_geo_stand.rooms SET paused=false,deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+10000000 WHERE id=321",&[]).unwrap();
    assert_eq!(
        StageDriver::attach(&mut db)
            .unwrap()
            .advance(room, 6)
            .unwrap(),
        None
    );
    db.execute(
        "UPDATE qwiz_geo_stand.rooms SET deadline_us=1 WHERE id=321",
        &[],
    )
    .unwrap();
    let mut locked = conn();
    let mut hold = locked.transaction().unwrap();
    hold.query_one(
        "SELECT id FROM qwiz_geo_stand.rooms WHERE id=$1 FOR UPDATE",
        &[&room],
    )
    .unwrap();
    assert_eq!(
        StageDriver::attach(&mut db)
            .unwrap()
            .advance(room, 6)
            .unwrap(),
        None
    );
    hold.rollback().unwrap();
    let gate = Arc::new(Barrier::new(2));
    let moved: Vec<_> = std::thread::scope(|s| {
        let h: Vec<_> = (0..2)
            .map(|_| {
                let gate = gate.clone();
                let mut c = conn();
                s.spawn(move || {
                    let mut p = StageDriver::attach(&mut c).unwrap();
                    gate.wait();
                    p.advance(room, 6).unwrap()
                })
            })
            .collect();
        h.into_iter().filter_map(|h| h.join().unwrap()).collect()
    });
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0].next_card, 7);
    assert_eq!(
        db.query_one(
            "SELECT reason FROM qwiz_geo_stand.stage_transitions WHERE room=321 AND from_card=6",
            &[]
        )
        .unwrap()
        .get::<_, String>(0),
        "deadline"
    );
    assert_eq!(scoreboard(&mut db, room), (0, 0, 0));
    println!("opened one scheduled successor after an early finish and one after a duplicated deadline callback");

    // Bad stand setup must not advance the stage or create a journal entry.
    let room = 322;
    seed(&mut db, room, 1, 0, 0);
    db.batch_execute(
        "
        UPDATE qwiz_geo_stand.rooms SET deadline_us=1 WHERE id=322;
        INSERT INTO qwiz_geo_stand.stage_links VALUES(322,6,7,90,'Missing run',2);
    ",
    )
    .unwrap();
    assert_eq!(
        StageDriver::attach(&mut db)
            .unwrap()
            .advance(room, 6)
            .unwrap(),
        None
    );
    assert_eq!(
        db.query_one("SELECT card FROM qwiz_geo_stand.rooms WHERE id=322", &[])
            .unwrap()
            .get::<_, i32>(0),
        6
    );

    versioned_answer_to_phase(&mut db);

    for (r, n) in [(206, 6usize), (240, 40)] {
        seed(&mut db, r, n, 0, 0);
        let requests: Vec<_> = (0..n).map(|i| (i, 1)).collect();
        let data = burst(r, &requests);
        assert!(data.iter().all(|x| x
            .0
            .as_ref()
            .is_ok_and(|r| !r.replayed && r.response["last_award"] == 10)));
        assert_eq!(
            scoreboard(&mut db, r),
            ((10 * n) as i32, (10 * n) as i64, n as i64)
        );
        let mut ms: Vec<_> = data.iter().map(|x| x.1).collect();
        ms.sort_unstable_by(f64::total_cmp);
        println!("{} concurrent same-team players: {}/{} accepted; p50 {:.2} ms, p95 {:.2} ms (loopback, pre-opened connections)",
            n,n,n,ms[(n*50).div_ceil(100)-1],ms[(n*95).div_ceil(100)-1]);
    }
}

fn versioned_answer_to_phase(db: &mut Client) {
    let room = 323_i64;
    seed(db, room, 2, 0, 0);
    let map = json!({"arcade_mode":"russia_map","seconds":11,"answer_seconds":7,
        "geo_count":2,"stats_seconds":6,"geo_modes":["locate"]});
    let cards = json!([{"type":"bonus","title":"Break","settings":{}},
        {"type":"bonus","title":"Break","settings":{}},{"type":"bonus","title":"Break","settings":{}},
        {"type":"bonus","title":"Break","settings":{}},{"type":"bonus","title":"Break","settings":{}},
        {"type":"bonus","title":"Break","settings":{}},{"type":"round","title":"Geo","settings":map},
        {"type":"bonus","title":"Code","settings":{"arcade_mode":"sequence_memory"}}]);
    let intro = json!({"Intermission":{"card":6,"kind":"card_intro","title":"Geo","settings":{
        "queued_kind":"round","queued_settings":map,"lead_seconds":10}}});
    db.execute(
        "UPDATE qwiz_geo_stand.rooms SET generation=10,accepting=false WHERE id=$1",
        &[&room],
    )
    .unwrap();
    db.execute("INSERT INTO qwiz_geo_stand.runtime_rooms(id,generation,phase,timeline,question_index,entered_us,deadline_us,bound)
        VALUES($1,10,$2,$3,0,0,0,true)", &[&room,&intro,&cards]).unwrap();
    db.execute("INSERT INTO qwiz_geo_stand.projection_meta VALUES('CF000323',$1,'intermission','',null,null)",
        &[&room]).unwrap();

    let visit = |db: &mut Client, g| {
        Driver::attach(db)
            .unwrap()
            .advance(room, g, Trigger::Deadline)
            .unwrap()
    };
    assert_eq!(visit(db, 10), None); // No decks: phase, journal, and clocks roll back.
    let seed_visit = |db: &mut Client, g: i64| {
        db.execute(
            "INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us,generation)
        SELECT room,card,player,deck,0,$2 FROM qwiz_geo_stand.runs WHERE room=$1 AND generation=0",
            &[&room, &g],
        )
        .unwrap()
    };
    assert_eq!(seed_visit(db, 11), 2);
    let first = visit(db, 10).unwrap();
    assert_eq!(first.generation, 11);
    let verify_open = |db: &mut Client, g: i64| {
        let row = db.query_one("SELECT r.accepting,r.deadline_us=a.deadline_us,a.deadline_us-a.entered_us,
           r.question_seconds,r.answer_seconds,count(n.*)
           FROM qwiz_geo_stand.rooms r JOIN qwiz_geo_stand.runtime_rooms a ON (r.id,r.generation)=(a.id,a.generation)
           JOIN qwiz_geo_stand.runs n ON (n.room,n.card,n.generation)=(r.id,r.card,r.generation) AND n.updated_us=a.entered_us
           WHERE r.id=$1 AND r.generation=$2 GROUP BY r.id,a.id", &[&room,&g]).unwrap();
        assert!(row.get::<_, bool>(0) && row.get::<_, bool>(1));
        assert_eq!(
            (
                row.get::<_, i64>(2),
                row.get::<_, i32>(3),
                row.get::<_, i32>(4),
                row.get::<_, i64>(5)
            ),
            (36_000_000, 11, 7, 2)
        );
        let value = Projector::attach(db).unwrap().read("CF000323").unwrap();
        assert_eq!(value["answered"], 0);
        assert_eq!(value["count"], 2);
    };
    verify_open(db, 11);
    assert_eq!(
        Driver::attach(db)
            .unwrap()
            .advance(room, 11, Trigger::GeographyComplete)
            .unwrap(),
        None
    );
    let req = |i, id| Submission {
        room,
        card: 6,
        expected_index: i,
        request_id: [id; 16],
        answer: "r_a",
    };
    let action = |c: &mut Client, player, request, g| {
        Adapter::attach(c)
            .unwrap()
            .submit_activation(&session(room, player), request, g)
    };
    assert!(matches!(
        submit(db, session(room, 0), req(0, 1)),
        Err(Error::Denied)
    ));
    for p in 0..2 {
        assert_eq!(action(db, p, req(0, 17), 11).unwrap().response["index"], 1);
    }
    let gate = Arc::new(Barrier::new(2));
    thread::scope(|s| {
        let gate = &gate;
        let action = &action;
        let jobs: Vec<_> = (0..2)
            .map(|p| {
                s.spawn(move || {
                    let mut c = conn();
                    gate.wait();
                    action(&mut c, p, req(1, 18), 11).unwrap()
                })
            })
            .collect();
        for j in jobs {
            assert_eq!(j.join().unwrap().response["finished"], true);
        }
    });
    let status = db.query_one("SELECT generation,phase#>>'{Intermission,kind}' FROM qwiz_geo_stand.runtime_rooms WHERE id=$1",&[&room]).unwrap();
    assert_eq!(status.get::<_, i64>(0), 12);
    assert_eq!(status.get::<_, String>(1), "round_stats");
    assert!(!db
        .query_one(
            "SELECT accepting FROM qwiz_geo_stand.rooms WHERE id=$1",
            &[&room]
        )
        .unwrap()
        .get::<_, bool>(0));
    assert!(action(db, 0, req(1, 18), 11).unwrap().replayed);
    assert_eq!(
        Projector::attach(db).unwrap().read("CF000323").unwrap()["active"],
        false
    );
    assert!(visit(db, 12).is_none()); // Results timer not yet due.
    db.execute(
        "UPDATE qwiz_geo_stand.runtime_rooms SET deadline_us=0 WHERE id=$1",
        &[&room],
    )
    .unwrap();
    assert_eq!(visit(db, 12).unwrap().generation, 13);

    // Seed the moderator-driven revisit on the stand, using new deck rows
    // for the identical logical card. The adapter cannot infer a visit from card alone.
    {
        let mut tx = db.transaction().unwrap();
        tx.execute("UPDATE qwiz_geo_stand.runtime_rooms SET generation=20,phase=$2,deadline_us=0 WHERE id=$1",
            &[&room,&intro]).unwrap();
        tx.execute(
            "UPDATE qwiz_geo_stand.rooms SET generation=20,accepting=false WHERE id=$1",
            &[&room],
        )
        .unwrap();
        tx.commit().unwrap();
    }
    assert_eq!(seed_visit(db, 21), 2);
    assert_eq!(visit(db, 20).unwrap().generation, 21);
    verify_open(db, 21);
    assert!(matches!(action(db, 0, req(0, 99), 11), Err(Error::Denied)));
    assert!(action(db, 0, req(0, 17), 11).unwrap().replayed);
    // Same authorized request ID and index reused in a fresh activation is a new answer.
    assert!(!action(db, 0, req(0, 17), 21).unwrap().replayed);
    assert!(action(db, 0, req(0, 17), 21).unwrap().replayed);
    assert_eq!(action(db, 1, req(0, 17), 21).unwrap().response["index"], 1);
    // Answers can commit under the shared room lock. The post-commit
    // transition must yield to it and preserve the new activation's marker.
    let mut holder = conn();
    let mut held = holder.transaction().unwrap();
    held.query_one(
        "SELECT id FROM qwiz_geo_stand.rooms WHERE id=$1 FOR SHARE",
        &[&room],
    )
    .unwrap();
    for p in 0..2 {
        assert_eq!(
            action(db, p, req(1, 18), 21).unwrap().response["finished"],
            true
        );
    }
    assert!(Driver::attach(db)
        .unwrap()
        .advance(room, 21, Trigger::GeographyComplete)
        .unwrap()
        .is_none());
    held.commit().unwrap();
    assert_eq!(
        Driver::attach(db)
            .unwrap()
            .advance(room, 21, Trigger::GeographyComplete)
            .unwrap()
            .unwrap()
            .generation,
        22
    );
    assert!(Driver::attach(db)
        .unwrap()
        .advance(room, 21, Trigger::GeographyComplete)
        .unwrap()
        .is_none());
    let row=db.query_one("SELECT (SELECT score FROM qwiz_geo_stand.teams WHERE room=$1),
        (SELECT count(*) FROM qwiz_geo_stand.finish_gate WHERE room=$1 AND advanced_us IS NOT NULL),
        (SELECT count(*) FROM qwiz_geo_stand.runtime_phase_events WHERE room=$1 AND reason='complete')",&[&room]).unwrap();
    assert_eq!(
        (
            row.get::<_, i32>(0),
            row.get::<_, i64>(1),
            row.get::<_, i64>(2)
        ),
        (80, 2, 2)
    );
    println!(
        "versioned geography: same card can reopen with fresh clocks, receipt and finish scope"
    );
}
