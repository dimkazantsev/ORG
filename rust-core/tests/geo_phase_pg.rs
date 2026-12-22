#![cfg(feature = "pg-stand")]
use postgres::{Client, NoTls};
use qwiz_core::{
    geo_phase::{next, Activity, Card, Phase},
    geo_phase_pg::{Driver, Trigger},
};
use serde_json::{json, Value};

fn connect() -> Client {
    let cfg: postgres::Config = std::env::var("QWIZ_GEO_STAND_URL")
        .unwrap()
        .parse()
        .unwrap();
    assert_eq!(cfg.get_dbname(), Some("qwiz_geo_stand"));
    assert!(matches!(cfg.get_hosts(), [postgres::config::Host::Tcp(s)] if s=="127.0.0.1"));
    cfg.connect(NoTls).unwrap()
}

const TICK: &str = include_str!("../../next/migrations/qwiz_tick_nonblocking_perf.sql");
const ADVANCE: &str = include_str!("../../next/migrations/20261207_uniform_minigame_rules.sql");
const TIMER: &str = include_str!("../../next/migrations/20261207_minigame_open_duration.sql");
const QUESTION: &str =
    include_str!("../../next/migrations/20261027_arcade_metrics_not_points_geo_timer.sql");

fn exact(src: &str, name: &str, hash: &str) -> String {
    let (_, f) = src
        .split_once(&format!("CREATE OR REPLACE FUNCTION public.{name}("))
        .unwrap();
    let (header, f) = f.split_once("$function$").unwrap();
    let (body, _) = f.split_once("$function$").unwrap();
    let mut body = body.replace("\r\n", "\n");
    if name == "qwiz_advance_room" {
        let old = "('rocket','tug','captain','russia_map')";
        assert_eq!(body.matches(old).count(), 2);
        body = body.replace(
            old,
            "('rocket','tug','captain','russia_map','sequence_memory')",
        );
    }
    assert_eq!(format!("{:x}", md5::compute(body.trim())), hash);
    format!("CREATE OR REPLACE FUNCTION public.{name}({header}$function${body}$function$;")
        .replace("public.", "geo_phase_oracle.")
}

#[test]
#[ignore = "explicit disposable PostgreSQL stand"]
fn compare_actual_advance_sql_and_timers() {
    let mut db = connect();
    assert_eq!(
        db.query_one("SELECT version FROM qwiz_geo_stand.marker", &[])
            .unwrap()
            .get::<_, String>(0),
        "geo-stand-v1"
    );
    let mut tx = db.transaction().unwrap();
    tx.batch_execute(
        r#"
CREATE SCHEMA geo_phase_oracle;
CREATE TABLE geo_phase_oracle.org_next_rooms(id uuid PRIMARY KEY,quiz_id uuid,
  phase text,question_index integer,ends_at timestamptz);
CREATE TABLE geo_phase_oracle.org_next_quizzes(id uuid PRIMARY KEY,questions jsonb);
CREATE TABLE geo_phase_oracle.qwiz_room_builds(room_id uuid PRIMARY KEY,timeline jsonb);
CREATE TABLE geo_phase_oracle.qwiz_room_activity(room_id uuid PRIMARY KEY,
  card_position integer,title text,kind text,settings jsonb,entered_at timestamptz DEFAULT now());
INSERT INTO geo_phase_oracle.org_next_rooms(id,phase,question_index)
VALUES('00000000-0000-0000-0000-000000000001','intermission',7);
"#,
    )
    .unwrap();
    for (src, name, hash) in [
        (
            ADVANCE,
            "qwiz_advance_room",
            "4f3d103102a4ef44fcd921bafbdbd93c",
        ),
        (
            QUESTION,
            "qwiz_geo_question_seconds",
            "ea924a622f426ece4081bd3cf4221a39",
        ),
        (
            TIMER,
            "qwiz_geo_total_seconds",
            "4e993c9e989afcaf977850e758520749",
        ),
    ] {
        tx.batch_execute(&exact(src, name, hash)).unwrap();
    }
    let suffixes = [
        (
            json!({"type":"bonus","title":"Код","icon":"Puzzle","settings":{"arcade_mode":"sequence_memory"}}),
            3,
        ),
        (
            json!({"type":"round","title":"Снова карта","settings":{"arcade_mode":"russia_map","geo_count":2,"answer_seconds":4,"seconds":1}}),
            3,
        ),
        (
            json!({"type":"round","title":"Раунд","first_question":14,"settings":{"lead_seconds":88}}),
            2,
        ),
        (json!({"type":"round","title":"Раунд","settings":{}}), 2),
        (json!({"type":"finale","title":"Финал","settings":{}}), 2),
        (
            json!({"type":"bonus","title":"Рулетка","settings":{"arcade_mode":"blitz"}}),
            2,
        ),
        (json!({"type":"break","title":"Пауза","settings":{}}), 2),
        (Value::Null, 2),
    ];
    let id = "00000000-0000-0000-0000-000000000001";
    let tick_body = TICK
        .split("$function$")
        .nth(1)
        .unwrap()
        .replace("\r\n", "\n");
    assert_eq!(
        format!("{:x}", md5::compute(tick_body.trim())),
        "2379d14f36dfbb7750e944d1e485b9bd"
    );
    let timed: Vec<_> = tick_body
        .split("stage_seconds:=case ")
        .skip(1)
        .map(|s| s.split(';').next().unwrap())
        .collect();
    assert_eq!(timed.len(), 2);
    assert_eq!(timed[0], timed[1]);
    let timer_sql = format!(
        "SELECT a.card_position,a.title,a.kind,a.settings,
         CASE WHEN a.kind IN ('round_stats','card_intro') OR a.settings->>'arcade_mode'='russia_map' THEN case {} END
         FROM geo_phase_oracle.qwiz_room_activity a WHERE a.room_id=$1::text::uuid",
        timed[0].replace("public.", "geo_phase_oracle.")
    );
    let mut checked = 0;
    for (suffix, hops) in suffixes {
        let map = json!({"arcade_mode":"russia_map","stats_seconds":2});
        let first = json!({"type":"round","title":"Карта","settings":map});
        let wire = if suffix.is_null() {
            json!([first])
        } else {
            json!([first, suffix])
        };
        let timeline: Vec<Card> = serde_json::from_value(wire.clone()).unwrap();
        tx.execute(
            "INSERT INTO geo_phase_oracle.qwiz_room_builds VALUES($1::text::uuid,$2)
                    ON CONFLICT(room_id) DO UPDATE SET timeline=excluded.timeline",
            &[&id, &wire],
        )
        .unwrap();
        tx.execute("UPDATE geo_phase_oracle.org_next_rooms SET phase='intermission',question_index=7,ends_at=NULL WHERE id=$1::text::uuid",&[&id]).unwrap();
        tx.execute("INSERT INTO geo_phase_oracle.qwiz_room_activity(room_id,card_position,title,kind,settings)
            VALUES($1::text::uuid,0,'Карта','round',$2) ON CONFLICT(room_id)
            DO UPDATE SET card_position=0,title=excluded.title,kind=excluded.kind,settings=excluded.settings",&[&id,&map]).unwrap();
        let mut active = Activity {
            card: 0,
            title: "Карта".into(),
            kind: "round".into(),
            settings: map,
        };
        for _ in 0..hops {
            let got = next(&active, &timeline, 7).unwrap().unwrap();
            let phase: String = tx
                .query_one(
                    "SELECT geo_phase_oracle.qwiz_advance_room($1::text::uuid,'next')",
                    &[&id],
                )
                .unwrap()
                .get(0);
            match got.phase {
                Phase::Intermission(a) => {
                    assert_eq!(phase, "intermission");
                    let row = tx.query_one(&timer_sql, &[&id]).unwrap();
                    assert_eq!(row.get::<_, i32>(0) as usize, a.card);
                    assert_eq!(row.get::<_, String>(1), a.title);
                    assert_eq!(row.get::<_, String>(2), a.kind);
                    assert_eq!(row.get::<_, Value>(3), a.settings);
                    assert_eq!(row.get::<_, Option<i32>>(4), got.seconds);
                    active = a;
                }
                Phase::Countdown { question } => {
                    assert_eq!(phase, "countdown");
                    let row = tx
                        .query_one(
                            "SELECT question_index,extract(epoch FROM ends_at-now())::int
                      FROM geo_phase_oracle.org_next_rooms WHERE id=$1::text::uuid",
                            &[&id],
                        )
                        .unwrap();
                    assert_eq!(row.get::<_, i32>(0), question);
                    assert_eq!(row.get::<_, Option<i32>>(1), got.seconds);
                    assert!(tx.query_opt(&timer_sql, &[&id]).unwrap().is_none());
                }
                Phase::Finished => {
                    assert_eq!(phase, "finished");
                    assert!(tx.query_opt(&timer_sql, &[&id]).unwrap().is_none());
                }
            }
            checked += 1;
        }
    }
    assert_eq!(checked, 18);
    tx.rollback().unwrap();
}

#[test]
#[ignore = "explicit disposable PostgreSQL stand"]
fn generation_is_a_durable_fence_and_busy_delivery_never_waits() {
    let mut db = connect();
    assert_eq!(
        db.query_one("SELECT version FROM qwiz_geo_stand.marker", &[])
            .unwrap()
            .get::<_, String>(0),
        "geo-stand-v1"
    );
    db.batch_execute(include_str!("fixtures/geo_phase_pg.sql"))
        .unwrap();
    let room = 8276_i64;
    let map = json!({"arcade_mode":"russia_map","stats_seconds":6});
    let timeline = json!([{"type":"round","title":"Карта","settings":map},
                          {"type":"bonus","title":"Код","settings":{"arcade_mode":"sequence_memory"}}]);
    let active = serde_json::to_value(Phase::Intermission(Activity {
        card: 0,
        title: "Карта".into(),
        kind: "round".into(),
        settings: map,
    }))
    .unwrap();
    db.execute(
        "DELETE FROM qwiz_geo_stand.runtime_rooms WHERE id=$1",
        &[&room],
    )
    .unwrap();
    db.execute(
        "INSERT INTO qwiz_geo_stand.runtime_rooms VALUES($1,10,$2,$3,7,0,
               (extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,false)",
        &[&room, &active, &timeline],
    )
    .unwrap();
    let set = "UPDATE qwiz_geo_stand.runtime_rooms SET paused=$2 WHERE id=$1";
    assert!(Driver::attach(&mut db)
        .unwrap()
        .advance(room, 10, Trigger::Deadline)
        .unwrap()
        .is_none());
    db.execute(set, &[&room, &true]).unwrap();
    assert!(Driver::attach(&mut db)
        .unwrap()
        .advance(room, 10, Trigger::GeographyComplete)
        .unwrap()
        .is_none());
    db.execute(set, &[&room, &false]).unwrap();
    let mut blocker = db.transaction().unwrap();
    blocker
        .execute(
            "UPDATE qwiz_geo_stand.runtime_rooms SET paused=false WHERE id=$1",
            &[&room],
        )
        .unwrap();
    let mut other = connect();
    // A lock wait would raise a PostgreSQL timeout instead of returning None.
    other.batch_execute("SET lock_timeout='150ms'").unwrap();
    assert!(Driver::attach(&mut other)
        .unwrap()
        .advance(room, 10, Trigger::GeographyComplete)
        .unwrap()
        .is_none());
    blocker.commit().unwrap();
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|s| {
        let run = || {
            let mut c = connect();
            let mut driver = Driver::attach(&mut c).unwrap();
            barrier.wait();
            driver
                .advance(room, 10, Trigger::GeographyComplete)
                .unwrap()
        };
        let a = s.spawn(run);
        let b = s.spawn(run);
        let applied = [a.join().unwrap(), b.join().unwrap()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>();
        assert_eq!(applied.len(), 1);
        assert_eq!(applied[0].generation, 11);
        assert!(
            matches!(&applied[0].phase,Phase::Intermission(a) if a.kind=="round_stats" && a.card==0)
        );
    });
    drop(other);
    drop(db);
    let mut db = connect();
    let due = "UPDATE qwiz_geo_stand.runtime_rooms SET deadline_us=0 WHERE id=$1";
    assert!(Driver::attach(&mut db)
        .unwrap()
        .advance(room, 11, Trigger::GeographyComplete)
        .unwrap()
        .is_none());
    assert!(Driver::attach(&mut db)
        .unwrap()
        .advance(room, 11, Trigger::Deadline)
        .unwrap()
        .is_none());
    db.execute(due, &[&room]).unwrap();
    let intro = Driver::attach(&mut db)
        .unwrap()
        .advance(room, 11, Trigger::Deadline)
        .unwrap()
        .unwrap();
    assert_eq!(intro.generation, 12);
    assert!(matches!(intro.phase,Phase::Intermission(a) if a.kind=="card_intro" && a.card==1));
    db.execute(due, &[&room]).unwrap();
    let started = Driver::attach(&mut db)
        .unwrap()
        .advance(room, 12, Trigger::Deadline)
        .unwrap()
        .unwrap();
    assert_eq!(started.generation, 13);
    assert_eq!(started.deadline_us, None);
    assert!(matches!(started.phase,Phase::Intermission(a) if a.kind=="bonus" && a.card==1));
    let journal: Vec<(i64,String,Option<i64>)> = db.query(
        "SELECT generation,reason,deadline_us-entered_us FROM qwiz_geo_stand.runtime_phase_events WHERE room=$1 ORDER BY generation",&[&room]
    ).unwrap().iter().map(|r|(r.get(0),r.get(1),r.get(2))).collect();
    assert_eq!(
        journal,
        vec![
            (11, "complete".into(), Some(6_000_000)),
            (12, "deadline".into(), Some(10_000_000)),
            (13, "deadline".into(), None)
        ]
    );
    // The stand seeds a revisit explicitly. A prior card-number-only callback
    // would match; the old generation now fails even though the card is identical.
    db.execute(
        "UPDATE qwiz_geo_stand.runtime_rooms SET generation=14,phase=$2,deadline_us=0 WHERE id=$1",
        &[&room, &active],
    )
    .unwrap();
    assert!(Driver::attach(&mut db)
        .unwrap()
        .advance(room, 10, Trigger::Deadline)
        .unwrap()
        .is_none());
    let new_stats = Driver::attach(&mut db)
        .unwrap()
        .advance(room, 14, Trigger::Deadline)
        .unwrap()
        .unwrap();
    assert_eq!(new_stats.generation, 15);
}
