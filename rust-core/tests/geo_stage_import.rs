#![cfg(feature = "pg-stand")]
use postgres::{Client, Config, NoTls};
use qwiz_core::{
    geo_pg_stand::{Error, Projector},
    geo_phase_pg::{Driver, Trigger},
    geo_phase_worker::set_paused,
    geo_stage_import::{import, read_admission, set_admission, validate_target},
};
use serde_json::{json, Value};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

fn id(stamp: u64, i: usize) -> String {
    format!("{i:08x}-beef-4000-8000-{:012x}", stamp & 0xffff_ffff_ffff)
}

fn data(stamp: u64, n: usize, playing: bool) -> Value {
    let task = json!({"mode":"locate","region":"r_a","answer":"r_a","name":"Synthetic map",
        "capital":"A","district":"North","region_type":"region","flag":null,
        "options":[{"id":"r_a","text":"Synthetic map"}]});
    let end = if playing { "playing" } else { "intro" };
    json!({
      "format":"qwiz-geography-synthetic-v1","room_id":id(stamp,0),"build_id":id(stamp,1),
      "code":format!("{:08X}",stamp&0xffff_ffff),"host":{"user_id":id(stamp,2),"session_id":id(stamp,3),"ttl_seconds":300},
      "generation_state":{"card":0,"question_index":0,"phase":end,"paused":playing,
         "remaining_us":if playing{27_500_000}else{9_000_000}},
      "timeline":[{"type":"round","title":"Map","settings":{"arcade_mode":"russia_map","geo_modes":["locate"],
          "geo_count":2,"seconds":15,"answer_seconds":8},"custom_field":"keep exactly"},
          {"type":"finale","title":"Finish","settings":{"sound":"fanfare"}}],
      "teams":[{"id":1,"score":70}],
      "players":(0..n).map(|i|json!({"player_id":id(stamp,100+i),"team":1,"eligible":true,
         "owner":{"user_id":id(stamp,300+i),"session_id":id(stamp,500+i),"ttl_seconds":300},"devices":[]}))
         .collect::<Vec<_>>(),
      "decks":(0..n).map(|i| json!({"player_id":id(stamp,100+i),"card":0,"tasks":[task,task],
          "checkpoint":if playing {json!({"index":1,"correct":1,"score":10,"question_age_us":3_000_000})}else{Value::Null}}))
          .collect::<Vec<_>>()
    })
}

fn conn() -> Client {
    let cfg: Config = std::env::var("QWIZ_GEO_STAND_URL")
        .unwrap()
        .parse()
        .unwrap();
    validate_target(&cfg).unwrap();
    cfg.connect(NoTls).unwrap()
}

#[test]
fn importer_rejects_external_or_nonstand_addresses_without_connecting() {
    for s in [
        "host=example.invalid dbname=qwiz_geo_stand",
        "host=127.0.0.1 dbname=postgres",
        "host=127.0.0.1,127.0.0.2 dbname=qwiz_geo_stand",
    ] {
        assert_eq!(
            validate_target(&s.parse().unwrap()),
            Err(Error::WrongDatabase)
        );
    }
}

#[test]
#[ignore = "requires the initialized disposable PostgreSQL fixture"]
fn imports_paused_scores_and_uuid_mapping_and_never_partially_overwrites() {
    let mut db = conn();
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as u64;
    let snap = data(stamp, 2, true);
    let mut invalid = snap.clone();
    invalid["decks"][1]["checkpoint"]["index"] = json!(3);
    assert_eq!(
        import(&mut db, invalid.to_string().as_bytes()),
        Err(Error::InvalidInput)
    );
    invalid = snap.clone();
    invalid["generation_state"]["remaining_us"] = json!(99_000_000);
    assert_eq!(
        import(&mut db, invalid.to_string().as_bytes()),
        Err(Error::InvalidInput)
    );
    invalid = snap.clone();
    invalid["players"][1]["owner"]["user_id"] = snap["players"][0]["owner"]["user_id"].clone();
    assert_eq!(
        import(&mut db, invalid.to_string().as_bytes()),
        Err(Error::InvalidInput)
    );
    invalid = snap.clone();
    invalid["format"] = json!("production-v1");
    assert_eq!(
        import(&mut db, invalid.to_string().as_bytes()),
        Err(Error::InvalidInput)
    );
    let imported = import(&mut db, snap.to_string().as_bytes()).unwrap();
    let room = imported.room;
    assert_eq!((imported.players, imported.decks), (2, 2));
    let project = Projector::attach(&mut db)
        .unwrap()
        .read(snap["code"].as_str().unwrap())
        .unwrap();
    assert_eq!(project["paused"], true);
    assert_eq!(project["remaining"], 28);
    assert_eq!(project["answered"], 2);
    assert_eq!(project["correct"], 2);
    assert!(Driver::attach(&mut db)
        .unwrap()
        .advance(room, 1, Trigger::Deadline)
        .unwrap()
        .is_none());

    let row = db
        .query_one(
            "SELECT r.deadline_us-a.paused_at_us,b.timeline,
           (SELECT count(*) FROM qwiz_geo_stand.import_player_alias WHERE room=a.id),
           (SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=a.id),
           (SELECT score FROM qwiz_geo_stand.teams WHERE room=a.id)
           FROM qwiz_geo_stand.rooms r JOIN qwiz_geo_stand.runtime_rooms a ON r.id=a.id
           JOIN qwiz_geo_stand.room_build_snapshot b ON b.room=a.id WHERE r.id=$1",
            &[&room],
        )
        .unwrap();
    assert_eq!(row.get::<_, Value>(1), snap["timeline"]);
    assert_eq!(
        (
            row.get::<_, i64>(0),
            row.get::<_, i64>(2),
            row.get::<_, i64>(3),
            row.get::<_, i32>(4)
        ),
        (27_500_000, 2, 0, 70)
    );
    assert!(set_paused(&mut db, room, 1, false).unwrap());
    let row = db
        .query_one(
            "SELECT a.paused,r.paused,a.deadline_us-n.updated_us
        FROM qwiz_geo_stand.rooms r JOIN qwiz_geo_stand.runtime_rooms a ON r.id=a.id
        JOIN qwiz_geo_stand.runs n ON n.room=r.id WHERE r.id=$1 AND n.player=1",
            &[&room],
        )
        .unwrap();
    assert!(!row.get::<_, bool>(0) && !row.get::<_, bool>(1));
    assert_eq!(row.get::<_, i64>(2), 30_500_000);
    assert_eq!(
        import(&mut db, snap.to_string().as_bytes()),
        Err(Error::Database)
    );
    let collision = data(stamp + 1, 2, false);
    let mut late = collision.clone();
    late["players"][1]["owner"]["session_id"] = snap["players"][0]["owner"]["session_id"].clone();
    assert_eq!(
        import(&mut db, late.to_string().as_bytes()),
        Err(Error::Database)
    );
    // A failing auth row rolled back the earlier room, alias and roster rows.
    let absent = db
        .query_opt(
            "SELECT room FROM qwiz_geo_stand.room_alias WHERE public_id=$1::text::uuid",
            &[&collision["room_id"].as_str().unwrap()],
        )
        .unwrap();
    assert!(absent.is_none());
    for (i, n) in [6, 40, 80].into_iter().enumerate() {
        let fixture = data(stamp + 10 + i as u64, n, false);
        let from = Instant::now();
        let ok = import(&mut db, fixture.to_string().as_bytes()).unwrap();
        assert_eq!((ok.players, ok.decks), (n, n));
        println!(
            "{n} synthetic players: import only {:.1} ms",
            from.elapsed().as_secs_f64() * 1000.0
        );
    }
    assert_eq!(
        import(&mut db, data(stamp + 20, 81, false).to_string().as_bytes()),
        Err(Error::InvalidInput)
    );

    let before = read_admission(&mut db).unwrap();
    assert!(before.accepting);
    let closed = set_admission(&mut db, before.revision, false).unwrap();
    assert_eq!(read_admission(&mut db).unwrap(), closed);
    assert_eq!(
        set_admission(&mut db, before.revision, true),
        Err(Error::StaleControl)
    );
    let next = data(stamp + 30, 2, false);
    assert_eq!(
        import(&mut db, next.to_string().as_bytes()),
        Err(Error::AdmissionClosed)
    );
    let old = Projector::attach(&mut db)
        .unwrap()
        .read(snap["code"].as_str().unwrap())
        .unwrap();
    assert_eq!(old["active"], true);
    assert_eq!(old["answered"], 2);
    let ready = set_admission(&mut db, closed.revision, true).unwrap();
    assert_eq!(ready.revision, closed.revision + 1);
    assert!(import(&mut db, next.to_string().as_bytes()).is_ok());
}
