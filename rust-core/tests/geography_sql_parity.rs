#![cfg(feature = "pg-stand")]
use postgres::{Client, Config, NoTls};
use qwiz_core::geo_pg_stand::{Adapter, Error, Projector, Submission};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Barrier},
    thread,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

const PLAY: &str = "SELECT geo_sql_oracle.qwiz_geo_play($1::text::uuid,$2)";
const ORACLES: [(&str, &str, &str); 5] = [
    (
        "qwiz_geo_player_eligible",
        include_str!("../../next/migrations/20261208_atomic_early_completion.sql"),
        "71a53eb84a2699d4345ec50118893e31",
    ),
    (
        "qwiz_geo_question_seconds",
        include_str!("../../next/migrations/20261027_arcade_metrics_not_points_geo_timer.sql"),
        "ea924a622f426ece4081bd3cf4221a39",
    ),
    (
        "qwiz_geo_total_seconds",
        include_str!("../../next/migrations/20261207_minigame_open_duration.sql"),
        "4e993c9e989afcaf977850e758520749",
    ),
    (
        "qwiz_geo_play",
        include_str!("../../next/migrations/20261208_map_no_repeat_counters.sql"),
        "cbbecba012b343e05509c3eb85b638ef",
    ),
    (
        "qwiz_geo_projection",
        include_str!("../../next/migrations/20261027_geo_per_question_timing.sql"),
        "2fbd29fa4704d2616feb4dac1947c173",
    ),
];
fn conn() -> Client {
    let mut c: Config = std::env::var("QWIZ_GEO_STAND_URL")
        .expect("explicit disposable stand")
        .parse()
        .unwrap();
    assert_eq!(c.get_dbname(), Some("qwiz_geo_stand"));
    assert!(matches!(c.get_hosts(), [postgres::config::Host::Tcp(s)] if s=="127.0.0.1"));
    c.options("-c statement_timeout=15000 -c lock_timeout=12000")
        .connect(NoTls)
        .unwrap()
}
fn load(db: &mut Client) {
    assert_eq!(
        db.query_one(
            "SELECT count(*) FROM qwiz_geo_stand.marker WHERE version='geo-stand-v1'",
            &[]
        )
        .unwrap()
        .get::<_, i64>(0),
        1
    );
    db.batch_execute(include_str!("fixtures/geography_pg_snapshot.sql"))
        .unwrap();
    db.batch_execute(include_str!("fixtures/geography_pg_finish.sql"))
        .unwrap();
    db.batch_execute(include_str!("fixtures/geography_pg_stage.sql"))
        .unwrap();
    Adapter::attach(db).expect("use initialized disposable stand");
    let mut tx = db.transaction().unwrap();
    tx.batch_execute(include_str!("fixtures/geography_sql_oracle.sql"))
        .unwrap();
    for (name, src, fingerprint) in ORACLES {
        let prefix = format!("CREATE OR REPLACE FUNCTION public.{name}(");
        let pos = src.find(&prefix).expect("deployed oracle not found");
        let decl = &src[pos..];
        let tag_start = decl.find("AS $").unwrap() + 3;
        let tag_end = tag_start + decl[tag_start + 1..].find('$').unwrap() + 1;
        let tag = &decl[tag_start..=tag_end];
        let (header, rest) = decl.split_once(tag).unwrap();
        let (body, _) = rest.split_once(tag).unwrap();
        let body = body.replace("\r\n", "\n");
        assert_eq!(
            format!("{:x}", md5::compute(body.trim())),
            fingerprint,
            "drift: {name}"
        );
        let def = format!("{header}$function${body}$function$;")
            .replace("public.", "geo_sql_oracle.")
            .replace("auth.uid()", "geo_sql_oracle.uid()");
        tx.batch_execute(&def).unwrap();
    }
    // The room-question branch differs in production; the prior catalog diff
    // showed the geography branch is byte-identical. Exercise just that branch.
    let source = include_str!("../../next/perf/postgres-20261209/read-write-locks.sql")
        .replace("\r\n", "\n");
    let body = source
        .split_once("CREATE OR REPLACE FUNCTION public.qwiz_stage_everyone_done(")
        .unwrap()
        .1
        .split_once(" IF a.settings->>'arcade_mode'='russia_map' THEN\n")
        .unwrap()
        .1
        .split_once("\n END IF;\n SELECT * INTO ar")
        .unwrap()
        .0;
    assert_eq!(
        format!("{:x}", md5::compute(body.trim())),
        "38cb82c21dc6141d98c3e629e154691e"
    );
    let stage = format!(
        r#"CREATE OR REPLACE FUNCTION geo_sql_oracle.qwiz_stage_everyone_done(r uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path TO '' AS $stage$
DECLARE p_room ALIAS FOR $1; a geo_sql_oracle.qwiz_room_activity%rowtype; eligible int;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM geo_sql_oracle.org_next_rooms WHERE id=p_room AND phase='intermission')
  OR geo_sql_oracle.qwiz_party_paused(p_room) THEN RETURN false; END IF;
 SELECT * INTO a FROM geo_sql_oracle.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.kind IN ('card_intro','round_stats') OR a.settings->>'arcade_mode' IS DISTINCT FROM 'russia_map'
 THEN RETURN false; END IF;
 {}
END $stage$;"#,
        body.replace("public.", "geo_sql_oracle.")
    );
    tx.batch_execute(&stage).unwrap();
    tx.commit().unwrap();
}
fn uuid(room: i64, kind: u16, slot: usize) -> String {
    format!(
        "{:08x}-{:04x}-4{:03x}-8{kind:03x}-{slot:012x}",
        (room >> 24) as u32,
        (room >> 8) as u16,
        (room & 255)
    )
}
fn code(room: i64) -> String {
    format!("{:08X}", room as u32)
}
fn token(room: i64, member: usize) -> [u8; 32] {
    let mut t = [0; 32];
    t[..8].copy_from_slice(&room.to_be_bytes());
    t[8..16].copy_from_slice(&(member as u64).to_be_bytes());
    t
}
#[derive(Clone, Copy)]
struct Case {
    age_us: i64,
    index: i32,
    paused: bool,
    closed: bool,
    eligible: bool,
}
const NORMAL: Case = Case {
    age_us: 200_000,
    index: 0,
    paused: false,
    closed: false,
    eligible: true,
};

fn seed(db: &mut Client, room: i64, players: usize, teams: usize, case: Case) {
    seed_questions(db, room, players, teams, case, 2);
}
fn seed_questions(
    db: &mut Client,
    room: i64,
    players: usize,
    teams: usize,
    case: Case,
    count: i32,
) {
    let r = uuid(room, 1, 0);
    let task = json!({"mode":"locate","region":"p_a","answer":"p_a","name":"Stored label","capital":"A",
        "district":"North","region_type":"region","flag":null,"options":[{"id":"p_a","text":"Stored label"}]});
    let deck = json!(vec![task; count as usize]);
    let start: f64 = db
        .query_one(
            "SELECT extract(epoch FROM clock_timestamp())::double precision",
            &[],
        )
        .unwrap()
        .get(0);
    let deadline = start + if case.closed { -5.0 } else { 120.0 };
    let deadline_us = (deadline * 1_000_000.0) as i64;
    let question_start = start - (case.age_us as f64 / 1_000_000.0);
    let question_start_us = (question_start * 1_000_000.0) as i64;
    let entered = deadline - 120.0;
    let joined = entered + if case.eligible { -5.0 } else { 1.0 };
    let mut t = db.transaction().unwrap();
    t.execute(
        "INSERT INTO geo_sql_oracle.org_next_rooms VALUES ($1::text::uuid,$2,'intermission')",
        &[&r, &code(room)],
    )
    .unwrap();
    t.execute("INSERT INTO geo_sql_oracle.qwiz_room_activity VALUES($1::text::uuid,'{\"arcade_mode\":\"russia_map\",\"geo_count\":2,\"arcade_seconds\":120,\"seconds\":30,\"answer_seconds\":8,\"geo_modes\":[\"locate\"]}',to_timestamp($2),6,'Map')",&[&r,&entered]).unwrap();
    if case.paused {
        t.execute(
            "INSERT INTO geo_sql_oracle.qwiz_room_pauses VALUES($1::text::uuid,25000)",
            &[&r],
        )
        .unwrap();
    }
    t.execute("INSERT INTO qwiz_geo_stand.rooms(id,card,deadline_us,question_seconds,answer_seconds,modes,paused,pause_remaining_ms) VALUES($1,6,$2,30,8,ARRAY['locate'],$3,$4)",&[&room,&deadline_us,&case.paused,&case.paused.then_some(25_000i64)]).unwrap();
    t.execute("INSERT INTO qwiz_geo_stand.projection_meta(code,room,phase,mode,title,configured_count) VALUES($1,$2,'intermission','russia_map','Map',2)",&[&code(room),&room]).unwrap();
    for g in 1..=teams {
        t.execute(
            "INSERT INTO geo_sql_oracle.org_next_teams(id,room_id,score,position) VALUES($1::text::uuid,$2::text::uuid,100,$3)",
            &[&uuid(room, 2, g), &r, &(g as i32)],
        )
        .unwrap();
        t.execute(
            "INSERT INTO qwiz_geo_stand.teams(room,id,score) VALUES($1,$2,100)",
            &[&room, &(g as i64)],
        )
        .unwrap();
    }
    for i in 1..=players {
        let p = uuid(room, 3, i);
        let u = uuid(room, 4, i);
        let g = 1 + (i - 1) % teams;
        let player = i as i64;
        // Per-room subject derived from the fixture; the opaque token is stand-only.
        let subject = room + (i as i64) * 1024;
        t.execute("INSERT INTO geo_sql_oracle.org_next_players VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::text::uuid,to_timestamp($5))",&[&p,&r,&uuid(room,2,g),&u,&joined]).unwrap();
        t.execute("INSERT INTO geo_sql_oracle.qwiz_geo_runs(room_id,player_id,card_position,tasks,current_index,updated_at) VALUES($1::text::uuid,$2::text::uuid,6,$3,$4,to_timestamp($5))",&[&r,&p,&deck,&case.index,&question_start]).unwrap();
        t.execute("INSERT INTO qwiz_geo_stand.sessions VALUES(sha256($1::bytea),$2,clock_timestamp()+interval '20 min')",&[&&token(room,i)[..],&subject]).unwrap();
        t.execute("INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team,eligible) VALUES($1,$2,$3,$4,$5)",&[&room,&subject,&player,&(g as i64),&case.eligible]).unwrap();
        t.execute("INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us,current_index) VALUES($1,6,$2,$3,$4,$5)",&[&room,&player,&deck,&question_start_us,&case.index]).unwrap();
    }
    if count != 2 {
        t.execute("UPDATE geo_sql_oracle.qwiz_room_activity SET settings=jsonb_set(settings,'{geo_count}',to_jsonb($2::integer)) WHERE room_id=$1::text::uuid",&[&r,&count]).unwrap();
        t.execute(
            "UPDATE qwiz_geo_stand.projection_meta SET configured_count=$2 WHERE room=$1",
            &[&room, &count],
        )
        .unwrap();
    }
    t.commit().unwrap();
}

fn user(db: &mut Client, u: &str) {
    db.query_one("SELECT set_config('geo_oracle.uid',$1,false)", &[&u])
        .unwrap();
}
fn sql(db: &mut Client, room: i64, member: usize, answer: &str) -> Value {
    user(db, &uuid(room, 4, member));
    db.query_one(PLAY, &[&uuid(room, 1, 0), &answer])
        .unwrap()
        .get(0)
}
fn command(room: i64, index: i32, answer: &str) -> Submission<'_> {
    Submission {
        room,
        card: 6,
        expected_index: index,
        request_id: [(index + 1) as u8; 16],
        answer,
    }
}
fn rust(
    db: &mut Client,
    room: i64,
    member: usize,
    index: i32,
    answer: &str,
) -> Result<Value, Error> {
    Adapter::attach(db)
        .unwrap()
        .submit(&token(room, member), command(room, index, answer))
        .map(|c| c.response)
}
fn points(db: &mut Client, room: i64, teams: usize) -> (Vec<i32>, Vec<i32>) {
    let sql=db.query("SELECT score FROM geo_sql_oracle.org_next_teams WHERE room_id=$1::text::uuid ORDER BY id",&[&uuid(room,1,0)]).unwrap();
    let rust = db
        .query(
            "SELECT score FROM qwiz_geo_stand.teams WHERE room=$1 ORDER BY id",
            &[&room],
        )
        .unwrap();
    assert_eq!(sql.len(), teams);
    assert_eq!(rust.len(), teams);
    (
        sql.iter().map(|row| row.get(0)).collect(),
        rust.iter().map(|row| row.get(0)).collect(),
    )
}
fn projection(db: &mut Client, room: i64) -> Value {
    db.query_one(
        "SELECT geo_sql_oracle.qwiz_geo_projection($1)",
        &[&code(room)],
    )
    .unwrap()
    .get(0)
}
fn rust_project(db: &mut Client, room: i64) -> Value {
    Projector::attach(db).unwrap().read(&code(room)).unwrap()
}
fn compare_projection(db: &mut Client, room: i64) {
    let a = projection(db, room);
    let b = rust_project(db, room);
    for k in [
        "active", "title", "count", "paused", "players", "answered", "correct",
    ] {
        assert_eq!(a[k], b[k], "projector: {k}");
    }
    if b["active"] == true {
        assert_eq!(b.as_object().unwrap().len(), 8);
    }
    if let (Some(a), Some(b)) = (a["remaining"].as_i64(), b["remaining"].as_i64()) {
        // The two read-only calls have independent, sequential clocks.
        assert!((0..=1).contains(&(a - b)));
    } else {
        assert_eq!(a, b);
    }
}

#[derive(Clone, Copy)]
enum Engine {
    Sql,
    Rust,
}
fn burst(room: i64, n: usize, engine: Engine) -> (Vec<Value>, f64) {
    let ready = Arc::new(Barrier::new(n));
    let pending = (1..=n)
        .map(|i| {
            let gate = ready.clone();
            let mut db = conn();
            let rq = uuid(room, 1, 0);
            let stmt = match engine {
                Engine::Sql => {
                    user(&mut db, &uuid(room, 4, i));
                    Some(db.prepare(PLAY).unwrap())
                }
                Engine::Rust => None,
            };
            (i, gate, db, rq, stmt)
        })
        .collect::<Vec<_>>();
    let workers: Vec<_> = pending
        .into_iter()
        .map(|(i, gate, mut db, rq, stmt)| {
            thread::spawn(move || {
                let mut adapter = if stmt.is_none() {
                    Some(Adapter::attach(&mut db).unwrap())
                } else {
                    None
                };
                gate.wait();
                let start = Instant::now();
                let data: Value = if let Some(ref mut a) = adapter {
                    a.submit(&token(room, i), command(room, 0, "p_a"))
                        .unwrap()
                        .response
                } else {
                    db.query_one(stmt.as_ref().unwrap(), &[&rq, &"p_a"])
                        .unwrap()
                        .get(0)
                };
                (data, start.elapsed().as_secs_f64() * 1000.0)
            })
        })
        .collect();
    let (responses, mut samples): (Vec<_>, Vec<_>) =
        workers.into_iter().map(|w| w.join().unwrap()).unzip();
    samples.sort_unstable_by(f64::total_cmp);
    (responses, samples[(95 * n).div_ceil(100) - 1])
}

#[test]
#[ignore = "requires initialized disposable native PostgreSQL"]
fn deployed_sql_vs_rust_stored_answers_and_multiteam_bursts() {
    let mut db = conn();
    load(&mut db);
    let mut id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as i64;
    let mut next = || {
        id += 1;
        id
    };
    assert_eq!(
        Projector::attach(&mut db)
            .unwrap()
            .read("aa000000")
            .unwrap(),
        json!({"active":false})
    );
    let inactive = next();
    seed(&mut db, inactive, 1, 1, NORMAL);
    db.execute(
        "UPDATE geo_sql_oracle.org_next_rooms SET phase='results' WHERE id=$1::text::uuid",
        &[&uuid(inactive, 1, 0)],
    )
    .unwrap();
    db.execute(
        "UPDATE qwiz_geo_stand.projection_meta SET phase='results' WHERE room=$1",
        &[&inactive],
    )
    .unwrap();
    db.execute(
        "UPDATE qwiz_geo_stand.rooms SET accepting=false WHERE id=$1",
        &[&inactive],
    )
    .unwrap();
    assert_eq!(sql(&mut db, inactive, 1, "p_a"), json!({"active":false}));
    assert_eq!(
        rust(&mut db, inactive, 1, 0, "p_a").unwrap(),
        json!({"active":false})
    );
    assert_eq!(points(&mut db, inactive, 1), (vec![100], vec![100]));
    compare_projection(&mut db, inactive);
    let empty = next();
    seed(
        &mut db,
        empty,
        0,
        1,
        Case {
            paused: true,
            ..NORMAL
        },
    );
    db.execute("UPDATE geo_sql_oracle.qwiz_room_activity SET settings=jsonb_set(settings,'{geo_count}','123') WHERE room_id=$1::text::uuid",&[&uuid(empty,1,0)]).unwrap();
    db.execute(
        "UPDATE qwiz_geo_stand.projection_meta SET configured_count=123 WHERE room=$1",
        &[&empty],
    )
    .unwrap();
    compare_projection(&mut db, empty);
    assert_eq!(
        rust_project(&mut db, empty),
        json!({"active":true,"title":"Map","count":89,
        "paused":true,"remaining":25,"players":0,"answered":0,"correct":0})
    );
    let mut exact = 0;
    for (name, case, answer, award) in [
        ("correct", NORMAL, "p_a", 10),
        ("incorrect", NORMAL, "wrong", 0),
        ("finishes", Case { index: 1, ..NORMAL }, "p_a", 10),
        (
            "timeout",
            Case {
                age_us: 31_200_000,
                ..NORMAL
            },
            "p_a",
            0,
        ),
        (
            "all timed out",
            Case {
                age_us: 61_200_000,
                ..NORMAL
            },
            "p_a",
            0,
        ),
    ] {
        let room = next();
        seed(&mut db, room, 1, 1, case);
        let a = sql(&mut db, room, 1, answer);
        let b = rust(&mut db, room, 1, case.index, answer).unwrap();
        assert_eq!(a["last_award"], award, "{name}");
        assert_eq!(a["timed_out"], case.age_us >= 30_000_000, "{name}");
        if a == b {
            exact += 1;
        } else {
            // The two implementations sample the wall clock differently after
            // auto-expiry. Only an exact 29/30-style one-second delta is allowed.
            assert_eq!(a["timed_out"], true, "{name}: {a} != {b}");
            assert_eq!(
                a["remaining"].as_i64().unwrap(),
                b["remaining"].as_i64().unwrap() + 1,
                "{name}"
            );
            let mut adjusted = a.clone();
            adjusted["remaining"] = b["remaining"].clone();
            assert_eq!(adjusted, b, "{name}");
        }
        assert_eq!(
            points(&mut db, room, 1),
            (vec![100 + award], vec![100 + award]),
            "{name}"
        );
        compare_projection(&mut db, room);
        let p = projection(&mut db, room);
        let counts = rust_project(&mut db, room);
        for k in ["answered", "correct", "players"] {
            assert_eq!(p[k], counts[k], "{name}: {k}");
        }
        let ticks: i64 = db
            .query_one(
                "SELECT count(*) FROM geo_sql_oracle.ticks WHERE code=$1",
                &[&code(room)],
            )
            .unwrap()
            .get(0);
        let marked:i64=db.query_one("SELECT count(advanced_us) FROM qwiz_geo_stand.finish_gate WHERE room=$1 AND card=6",&[&room]).unwrap().get(0);
        assert_eq!(ticks, i64::from(name == "finishes"));
        assert_eq!(marked, ticks);
    }
    println!("5 stored-answer cases: {exact} strict JSON matches; any timeout-only clock drift <= 1 s; points and projection counters matched");

    for (name, case) in [
        (
            "pause",
            Case {
                paused: true,
                ..NORMAL
            },
        ),
        (
            "room deadline",
            Case {
                closed: true,
                ..NORMAL
            },
        ),
        (
            "late join",
            Case {
                eligible: false,
                ..NORMAL
            },
        ),
        ("already finished", Case { index: 2, ..NORMAL }),
    ] {
        let room = next();
        seed(&mut db, room, 1, 1, case);
        if !case.eligible {
            // A late joiner has a membership but no persisted geography run.
            db.execute("DELETE FROM qwiz_geo_stand.runs WHERE room=$1", &[&room])
                .unwrap();
            db.execute(
                "DELETE FROM geo_sql_oracle.qwiz_geo_runs WHERE room_id=$1::text::uuid",
                &[&uuid(room, 1, 0)],
            )
            .unwrap();
        }
        let expected = sql(&mut db, room, 1, "p_a");
        let observed = rust(&mut db, room, 1, case.index, "p_a").expect(name);
        assert_eq!(observed, expected, "{name}");
        assert_eq!(points(&mut db, room, 1), (vec![100], vec![100]), "{name}");
        compare_projection(&mut db, room);
        let receipts: i64 = db
            .query_one(
                "SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1",
                &[&room],
            )
            .unwrap()
            .get(0);
        assert_eq!(receipts, 0, "{name} must not consume a request ID");
        if case.paused {
            db.execute(
                "UPDATE qwiz_geo_stand.rooms SET paused=false WHERE id=$1",
                &[&room],
            )
            .unwrap();
            assert_eq!(
                rust(&mut db, room, 1, case.index, "p_a").unwrap()["last_award"],
                10
            );
            assert_eq!(points(&mut db, room, 1), (vec![100], vec![110]));
        }
    }
    let room = next();
    seed(&mut db, room, 1, 1, Case { index: 1, ..NORMAL });
    assert_eq!(rust(&mut db, room, 1, 0, "p_a").unwrap_err(), Error::Stale);
    assert_eq!(points(&mut db, room, 1), (vec![100], vec![100]));
    assert_eq!(sql(&mut db, room, 1, "p_a")["index"], 2); // old, unversioned RPC cannot reject old index

    let room = next();
    seed(&mut db, room, 1, 1, NORMAL);
    let device = uuid(room, 5, 1);
    db.execute("INSERT INTO geo_sql_oracle.qwiz_player_device_access VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid)",&[&uuid(room,1,0),&uuid(room,3,1),&device]).unwrap();
    user(&mut db, &device);
    let a: Value = db
        .query_one(PLAY, &[&uuid(room, 1, 0), &"p_a"])
        .unwrap()
        .get(0);
    assert_eq!(a, rust(&mut db, room, 1, 0, "p_a").unwrap());
    db.execute(
        "DELETE FROM geo_sql_oracle.qwiz_player_device_access WHERE room_id=$1::text::uuid",
        &[&uuid(room, 1, 0)],
    )
    .unwrap();
    let no_access = db
        .query_one(PLAY, &[&uuid(room, 1, 0), &"p_a"])
        .unwrap_err();
    assert_eq!(
        no_access.code(),
        Some(&postgres::error::SqlState::RAISE_EXCEPTION)
    );
    assert_eq!(points(&mut db, room, 1), (vec![110], vec![110]));
    println!("four no-write snapshots match SQL; stale generation still rejected; SQL device grant/revocation verified");

    // The SQL eligibility function is loaded verbatim. Stand membership
    // stores its normalized outcome, never caller-supplied eligibility.
    for exclusion in ["team_cap", "player_cap", "skip"] {
        let room = next();
        seed(&mut db, room, 2, 2, Case { index: 1, ..NORMAL });
        let rid = uuid(room, 1, 0);
        if exclusion == "skip" {
            db.execute(
                "INSERT INTO geo_sql_oracle.roulette_skips VALUES($1::text::uuid,$2::text::uuid,6)",
                &[&rid, &uuid(room, 3, 2)],
            )
            .unwrap();
        } else {
            db.execute("UPDATE geo_sql_oracle.qwiz_room_activity SET settings=jsonb_set(settings,ARRAY[$2::text],'1') WHERE room_id=$1::text::uuid",&[&rid,&exclusion]).unwrap();
        }
        db.execute(
            "UPDATE qwiz_geo_stand.memberships SET eligible=false WHERE room=$1 AND player=2",
            &[&room],
        )
        .unwrap();
        let rejected = sql(&mut db, room, 2, "p_a");
        assert_eq!(rejected, json!({"active":false,"eligible":false}));
        assert_eq!(rust(&mut db, room, 2, 1, "p_a").unwrap(), rejected);
        assert_eq!(
            sql(&mut db, room, 1, "p_a"),
            rust(&mut db, room, 1, 1, "p_a").unwrap()
        );
        let a: i64 = db
            .query_one(
                "SELECT count(*) FROM geo_sql_oracle.ticks WHERE code=$1",
                &[&code(room)],
            )
            .unwrap()
            .get(0);
        let b:i64=db.query_one("SELECT count(advanced_us) FROM qwiz_geo_stand.finish_gate WHERE room=$1 AND card=6",&[&room]).unwrap().get(0);
        assert_eq!((a, b), (1, 1), "{exclusion}");
    }
    println!("early completion agrees for team cap, player cap, and skipped player");

    for (n, teams) in [(8, 2), (32, 4)] {
        for wave in 0..3 {
            let room = next();
            seed(&mut db, room, n, teams, NORMAL);
            let (sql_side, rust_side) = if wave % 2 == 0 {
                (burst(room, n, Engine::Sql), burst(room, n, Engine::Rust))
            } else {
                let b = burst(room, n, Engine::Rust);
                (burst(room, n, Engine::Sql), b)
            };
            for (mut a, mut b) in sql_side.0.into_iter().zip(rust_side.0) {
                for x in [&mut a, &mut b] {
                    assert!((1..=30).contains(
                        &x.as_object_mut()
                            .unwrap()
                            .remove("remaining")
                            .unwrap()
                            .as_i64()
                            .unwrap()
                    ));
                    assert_eq!(x["index"], 1);
                    assert_eq!(x["last_award"], 10);
                }
                assert_eq!(a, b);
            }
            let expected = vec![100 + (n / teams) as i32 * 10; teams];
            assert_eq!(points(&mut db, room, teams), (expected.clone(), expected));
            compare_projection(&mut db, room);
            let p = projection(&mut db, room);
            let m = rust_project(&mut db, room);
            for k in ["players", "answered", "correct"] {
                assert_eq!(p[k], m[k]);
                assert_eq!(p[k], n);
            }
            println!(
                "loopback burst {wave}: {n} players / {teams} teams, p95 SQL {:.2}ms Rust {:.2}ms",
                sql_side.1, rust_side.1
            );
        }
    }
}

fn rounds_burst(room: i64, n: usize, engine: Engine, waves: i32) -> (Vec<Vec<Value>>, f64) {
    let gate = Arc::new(Barrier::new(n));
    let ready = Arc::new(Barrier::new(n + 1));
    let clocks = Arc::new(Barrier::new(n + 1));
    let prepared = (1..=n)
        .map(|participant| {
            let mut db = conn();
            let r = uuid(room, 1, 0);
            let stmt = if matches!(engine, Engine::Sql) {
                user(&mut db, &uuid(room, 4, participant));
                Some(db.prepare(PLAY).unwrap())
            } else {
                None
            };
            (participant, db, r, stmt)
        })
        .collect::<Vec<_>>();
    let jobs: Vec<_> = prepared
        .into_iter()
        .map(|(participant, mut db, r, stmt)| {
            let gate = gate.clone();
            let ready = ready.clone();
            let clocks = clocks.clone();
            thread::spawn(move || {
                let mut frames = Vec::new();
                let mut ms = Vec::new();
                let mut play: Box<dyn FnMut(i32, &str) -> Option<Value>> = match stmt {
                    Some(stmt) => Box::new(move |_, answer| {
                        db.query_one(&stmt, &[&r, &answer]).ok().map(|x| x.get(0))
                    }),
                    None => {
                        // Connection is local to this thread; retain the prepared adapter.
                        let mut a = Adapter::attach(&mut db).expect("region stand");
                        ready.wait();
                        clocks.wait();
                        for index in 0..waves {
                            gate.wait();
                            let start = Instant::now();
                            let answer = if (index as usize + participant) % 5 == 0 {
                                "wrong"
                            } else {
                                "p_a"
                            };
                            let response = a
                                .submit(&token(room, participant), command(room, index, answer))
                                .ok()
                                .map(|x| x.response);
                            ms.push(start.elapsed().as_secs_f64() * 1000.0);
                            frames.push(response);
                        }
                        return (frames, ms);
                    }
                };
                ready.wait();
                clocks.wait();
                for index in 0..waves {
                    gate.wait();
                    let start = Instant::now();
                    let answer = if (index as usize + participant) % 5 == 0 {
                        "wrong"
                    } else {
                        "p_a"
                    };
                    let response = play(index, answer);
                    ms.push(start.elapsed().as_secs_f64() * 1000.0);
                    frames.push(response);
                }
                (frames, ms)
            })
        })
        .collect();
    ready.wait();
    // With 80 connections initialization alone may exceed a question clock.
    // Arm both stored clocks *after* all workers prepared and before measuring.
    let mut admin = conn();
    match engine {
        Engine::Sql => {
            let r = uuid(room, 1, 0);
            admin.execute("UPDATE geo_sql_oracle.qwiz_room_activity SET entered_at=clock_timestamp() WHERE room_id=$1::text::uuid",&[&r]).unwrap();
            admin.execute("UPDATE geo_sql_oracle.qwiz_geo_runs SET updated_at=clock_timestamp() WHERE room_id=$1::text::uuid",&[&r]).unwrap();
        }
        Engine::Rust => {
            admin.execute("UPDATE qwiz_geo_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+120000000 WHERE id=$1",&[&room]).unwrap();
            admin.execute("UPDATE qwiz_geo_stand.runs SET updated_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint WHERE room=$1",&[&room]).unwrap();
        }
    }
    clocks.wait();
    let mut all = Vec::new();
    let rows = jobs
        .into_iter()
        .map(|j| {
            let (frames, latency) = j.join().unwrap();
            all.extend(latency);
            frames
                .into_iter()
                .collect::<Option<Vec<_>>>()
                .expect("all answers committed")
        })
        .collect();
    all.sort_unstable_by(f64::total_cmp);
    let p95 = all[(all.len() * 95).div_ceil(100) - 1];
    (rows, p95)
}

#[test]
#[ignore = "requires the initialized disposable PostgreSQL stand"]
fn paired_five_question_rounds_at_6_40_80_preserve_scores() {
    let mut db = conn();
    load(&mut db);
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as i64;
    const WAVES: i32 = 5;
    for (case, n) in [6usize, 40, 80].into_iter().enumerate() {
        let room = stamp + case as i64;
        seed_questions(&mut db, room, n, 4, NORMAL, WAVES);
        let (sql, ms_sql) = rounds_burst(room, n, Engine::Sql, WAVES);
        let (rust, ms_rust) = rounds_burst(room, n, Engine::Rust, WAVES);
        for (a, b) in sql.iter().zip(&rust) {
            assert_eq!(a.len(), WAVES as usize);
            assert_eq!(a.iter().filter(|r| r["last_award"] == 10).count(), 4);
            for (index, (x, y)) in a.iter().zip(b).enumerate() {
                assert_eq!(x["index"], index + 1);
                for k in [
                    "active",
                    "open",
                    "index",
                    "last_award",
                    "last_answer",
                    "finished",
                    "score",
                    "correct",
                    "question",
                ] {
                    assert_eq!(x[k], y[k], "{n} participants, wave {index}, field {k}");
                }
            }
        }
        let (sx, rx) = points(&mut db, room, 4);
        assert_eq!(sx, rx);
        assert_eq!(rx.iter().sum::<i32>(), 400 + n as i32 * 40);
        let receipts: i64 = db
            .query_one(
                "SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1",
                &[&room],
            )
            .unwrap()
            .get(0);
        assert_eq!(receipts, n as i64 * i64::from(WAVES));
        let p = projection(&mut db, room);
        let q = rust_project(&mut db, room);
        for key in [
            "active", "count", "answered", "players", "correct", "paused", "title",
        ] {
            assert_eq!(p[key], q[key], "{n} players: {key}");
        }
        println!("{n} players, {WAVES} waves: {} identical answers, p95 SQL {ms_sql:.1} ms, Rust {ms_rust:.1} ms (loopback PostgreSQL; no browser or HTTP)",receipts);
    }
}
