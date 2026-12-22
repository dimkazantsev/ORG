use super::*;
use std::process::Command;

struct Actor {
    id: String,
    token: String,
}

fn actor(db: &mut postgres::Client, key: &EcdsaKeyPair) -> Actor {
    let id: String = db
        .query_one(
            "INSERT INTO auth.users(id) VALUES(gen_random_uuid()) RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    let session: String = db
        .query_one("INSERT INTO auth.sessions(id,user_id) VALUES(gen_random_uuid(),$1::text::uuid) RETURNING id::text", &[&id])
        .unwrap()
        .get(0);
    let mut scoped = claims();
    scoped["sub"] = json!(id);
    scoped["session_id"] = json!(session);
    Actor {
        id,
        token: sign(key, &scoped, "stand-1"),
    }
}

fn prepare(
    db: &mut postgres::Client,
    address: std::net::SocketAddr,
    host: &Actor,
    teams: i32,
    bonus_eligible: bool,
) -> (String, Value, Value) {
    let build: String = db
        .query_one(
            "INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    let deck = json!([
        {"kind":"single","text":"Pick an option","options":["A","B"],"correct":1,"round_index":0,"duration":30,"answer_duration":10},
        {"kind":"single","text":"Pick an option again","options":["A","B"],"correct":0,"round_index":2,"duration":30,"answer_duration":10}
    ]);
    let timeline = json!([
        {"type":"round","first_question":0,"title":"Первый раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
        {"type":"bonus","first_question":1,"title":"Тап-баттл","settings":{"arcade_mode":"tug","arcade_seconds":(if bonus_eligible {45} else {15}),
          "arcade_score_points":(if bonus_eligible {15} else {5}),"bonus_percent":(if bonus_eligible {70} else {100}),"bonus_min_points":(if bonus_eligible {1} else {200}),"bonus_lead":(if bonus_eligible {15} else {200}),"adaptive_team_size":false}},
        {"type":"round","first_question":1,"title":"Второй раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
        {"type":"finale","first_question":2,"title":"Финал","settings":{}}
    ]);
    db.execute(
        "INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",
        &[&host.id],
    )
    .unwrap();
    db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
                VALUES($1::text::uuid,$2::text::uuid,'Редакторский тест',$3,$4)",
        &[&build,&host.id,&deck,&timeline]).unwrap();
    let out = http_post(
        address,
        Some(&host.token),
        "qwiz_prepare_room",
        &json!({"p_build":build,"p_teams":teams,"p_title":null}),
    );
    assert_eq!(out.0, 200, "prepared Tug fixture: {}", out.1);
    assert_eq!(out.1["total_questions"], 2);
    assert_eq!(out.1["issues"], json!([]));
    (build, out.1, timeline)
}

fn browser(db: &mut postgres::Client, address: std::net::SocketAddr, k: &EcdsaKeyPair) {
    let (host, p1, p2, outsider) = (actor(db, k), actor(db, k), actor(db, k), actor(db, k));
    let (build, prepared, timeline) = prepare(db, address, &host, 1, false);
    if std::env::var("QWIZ_PLAYWRIGHT_MODULE").is_err() {
        return;
    }
    let room = prepared["room_id"].as_str().unwrap();
    db.execute(
        "INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",
        &[&room],
    )
    .unwrap();
    let ticket = http_post(
        address,
        Some(&host.token),
        "qwiz_room_projector_ticket",
        &json!({"p_room":room}),
    );
    assert_eq!(ticket.0, 200);
    let fixture = json!({"rust":format!("http://{address}"),"room":room,"code":prepared["code"],"host":host.token,
      "host_user":host.id,"player":p1.token,"player_user":p1.id,"second_player":p2.token,"second_user":p2.id,
      "build":build,"projector":ticket.1,"outsider":outsider.token,"tug":true,"timeline":timeline});
    let out = Command::new("node")
        .arg(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("browser/full-role-pages-e2e.mjs"),
        )
        .env("QWIZ_FULL_BROWSER_FIXTURE", fixture.to_string())
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "native prepared Tug failed: {} {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout
        .lines()
        .any(|row| row.starts_with("PUBLIC_ANSWER_BROWSER_TUG ")
            && row.contains("final_team_score=45")));
    println!("{stdout}");
    let db_state=db.query_one("SELECT
      (SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_arcade_tap_batches WHERE room_id=$1::text::uuid),
      (SELECT coalesce(sum(tap_count),0)::bigint FROM public.qwiz_arcade_tap_batches WHERE room_id=$1::text::uuid),
      (SELECT coalesce(sum(clicks),0)::bigint FROM public.qwiz_arcade_clicks WHERE room_id=$1::text::uuid AND card_position=1),
      (SELECT count(*) FROM public.qwiz_arcade_runs WHERE room_id=$1::text::uuid AND card_position=1 AND mode='tug' AND awarded_at IS NOT NULL),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid AND card_position=1 AND code='tug_win' AND credits=15),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid AND card_position=1 AND code='participant' AND credits=5),
      (SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid),
      (SELECT array_agg(score ORDER BY position) FROM public.org_next_teams WHERE room_id=$1::text::uuid)",&[&room]).unwrap();
    assert_eq!(
        (0..8)
            .map(|i| db_state.get::<_, i64>(i))
            .collect::<Vec<_>>(),
        [4, 2, 5, 5, 1, 1, 1, 0]
    );
    assert_eq!(db_state.get::<_, Vec<i32>>(8), vec![45]);
    assert_eq!(public_state(db, room)["phase"], "finished");
}

fn open_tug(
    db: &mut postgres::Client,
    address: std::net::SocketAddr,
    room: &str,
    code: &Value,
    host: &Actor,
    p1: &Actor,
    p2: &Actor,
) {
    for (i, p) in [p1, p2].iter().enumerate() {
        assert_eq!(
            http_post(
                address,
                Some(&p.token),
                "org_next_join",
                &json!({"p_code":code,"p_name":format!("Tap player {}",i+1)})
            )
            .0,
            200
        );
    }
    assert_eq!(
        http_post(
            address,
            Some(&host.token),
            "qwiz_lobby_action",
            &json!({"p_room":room,"p_action":"confirm"})
        )
        .0,
        200
    );
    db.execute("UPDATE public.org_next_rooms SET phase='intermission',question_index=0 WHERE id=$1::text::uuid",&[&room]).unwrap();
    db.execute(
        "INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings)
      VALUES($1::text::uuid,0,'Итоги раунда','round_stats','{\"stats_seconds\":7}')",
        &[&room],
    )
    .unwrap();
    for _ in 0..2 {
        let activity: String = db
            .query_one(
                "SELECT kind FROM public.qwiz_room_activity WHERE room_id=$1::text::uuid",
                &[&room],
            )
            .unwrap()
            .get(0);
        if activity == "bonus" {
            break;
        }
        let state = http_post(
            address,
            Some(&host.token),
            "qwiz_party_state_read",
            &json!({"p_code":code}),
        );
        assert_eq!(state.0, 200, "host view: {}", state.1);
        let next = http_post(
            address,
            Some(&host.token),
            "qwiz_party_control_checked",
            &json!({"p_room":room,"p_action":"next","p_revision":state.1["control_revision"]}),
        );
        assert_eq!(next.0, 200, "checked advance: {}", next.1);
    }
}

// A separate synthetic room tests the token bucket and result contract without
// changing a browser clock or adding production RPCs. The narrow clock updates
// only set fixtures' recorded sample points for deliberate elapsed intervals.
fn taps_http(db: &mut postgres::Client, address: std::net::SocketAddr, k: &EcdsaKeyPair) {
    let (host, p1, p2, outsider) = (actor(db, k), actor(db, k), actor(db, k), actor(db, k));
    let (_, prepared, _) = prepare(db, address, &host, 1, false);
    let room = prepared["room_id"].as_str().unwrap();
    let code = &prepared["code"];
    open_tug(db, address, room, code, &host, &p1, &p2);
    let active = http_post(
        address,
        Some(&p1.token),
        "qwiz_party_arcade_read",
        &json!({"p_code":code}),
    );
    assert_eq!(active.0, 200);
    assert_eq!(active.1["mode"], "tug");
    assert_eq!(active.1["running"], true);
    let ballot = |token: Option<&str>, id: i32, count: i32| {
        let batch = format!("1e000000-0000-4000-8000-{id:012}");
        http_post(
            address,
            token,
            "qwiz_arcade_tap_once",
            &json!({"p_room":room,"p_batch":batch,"p_count":count}),
        )
    };
    for size in [0, 7] {
        let invalid = ballot(Some(&p1.token), 100, size);
        assert_eq!(invalid.0, 400);
        assert_eq!(invalid.1["message"], "Неверный пакет нажатий");
    }
    assert_eq!(ballot(None, 101, 1).0, 401);
    assert_eq!(ballot(Some(&outsider.token), 102, 1).0, 403);
    let six = ballot(Some(&p1.token), 1, 6);
    assert_eq!(six.0, 200, "first six taps: {}", six.1);
    assert_eq!(six.1["ok"], true);
    assert_eq!(six.1["count"], 6);
    assert_eq!(six.1["duplicate"], false);
    let other_six = ballot(Some(&p1.token), 2, 6);
    assert_eq!(other_six.0, 200);
    assert_eq!(other_six.1["count"], 6);
    let sample = |db: &mut postgres::Client, millis: i32| {
        db.execute("UPDATE public.qwiz_arcade_clicks c SET tokens=0,touched_at=clock_timestamp()-make_interval(secs=>$3::int::double precision/1000)
        FROM public.org_next_players p WHERE c.room_id=$1::text::uuid AND c.card_position=1 AND c.player_id=p.id AND p.user_id=$2::text::uuid",&[&room,&p1.id,&millis]).unwrap()
    };
    assert_eq!(sample(db, -500), 1);
    let capped = ballot(Some(&p1.token), 3, 6);
    assert!(
        capped.0 == 429 && capped.1["message"] == "Слишком быстрые нажатия: часть не засчитана",
        "zero tokens must reject fresh taps: {} {}",
        capped.0,
        capped.1
    );
    assert_eq!(sample(db, 800), 1);
    let refilled = ballot(Some(&p1.token), 3, 6);
    assert_eq!(
        refilled.0, 200,
        "six eligible after 800 ms at eight tokens/sec: {}",
        refilled.1
    );
    // Concurrent duplicate delivery must charge only the canonical receipt.
    let (first, second) = std::thread::scope(|ctx| {
        let one = ctx.spawn(|| ballot(Some(&p2.token), 4, 2));
        let two = ctx.spawn(|| ballot(Some(&p2.token), 4, 2));
        (one.join().unwrap(), two.join().unwrap())
    });
    assert_eq!((first.0, second.0), (200, 200));
    assert_ne!(first.1["duplicate"], second.1["duplicate"]);
    assert_eq!(first.1["count"], 2);
    assert_eq!(second.1["count"], 2);
    assert_ne!(ballot(Some(&p2.token), 4, 3).0, 200);
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",&[&room]).unwrap();
    db.execute(
        "UPDATE public.qwiz_arcade_runs SET started_at=clock_timestamp()-interval '16 seconds'
      WHERE room_id=$1::text::uuid AND card_position=1 AND mode='tug'",
        &[&room],
    )
    .unwrap();
    let late = ballot(Some(&p2.token), 5, 1);
    assert_eq!(late.0, 409, "new batch after the deadline: {}", late.1);
    assert_eq!(late.1["message"], "Время нажатий истекло");
    let replay = ballot(Some(&p1.token), 1, 6);
    assert_eq!(
        replay.0, 200,
        "already accepted data should still acknowledge lost reply: {}",
        replay.1
    );
    assert_eq!(replay.1["duplicate"], true);
    let check=db.query_one("SELECT (SELECT count(*) FROM public.qwiz_arcade_tap_batches WHERE room_id=$1::text::uuid),
      (SELECT coalesce(sum(tap_count),0)::bigint FROM public.qwiz_arcade_tap_batches WHERE room_id=$1::text::uuid),
      (SELECT coalesce(sum(clicks),0)::bigint FROM public.qwiz_arcade_clicks WHERE room_id=$1::text::uuid),
      (SELECT coalesce(sum(score),0)::bigint FROM public.org_next_teams WHERE room_id=$1::text::uuid)",&[&room]).unwrap();
    assert_eq!(
        (0..4).map(|i| check.get::<_, i64>(i)).collect::<Vec<_>>(),
        [4, 20, 20, 0]
    );
    // Reopen only this synthetic clock window to exercise the existing checked
    // moderator action before natural expiry, retaining its already received taps.
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()+interval '14 seconds' WHERE id=$1::text::uuid",&[&room]).unwrap();
    db.execute(
        "UPDATE public.qwiz_arcade_runs SET started_at=clock_timestamp()-interval '1 second'
      WHERE room_id=$1::text::uuid AND card_position=1 AND mode='tug'",
        &[&room],
    )
    .unwrap();
    let state = || {
        http_post(
            address,
            Some(&host.token),
            "qwiz_party_state_read",
            &json!({"p_code":code}),
        )
    };
    let controls = |action: &str, revision: &Value| {
        http_post(
            address,
            Some(&host.token),
            "qwiz_party_control_checked",
            &json!({"p_room":room,"p_action":action,"p_revision":revision}),
        )
    };
    let before = state();
    assert_eq!(before.0, 200);
    assert_eq!(before.1["phase"], "intermission");
    assert_eq!(before.1["activity"]["type"], "bonus");
    let pause = controls("pause", &before.1["control_revision"]);
    assert_eq!(
        pause.0, 409,
        "active Tug pause should not mutate the round: {}",
        pause.1
    );
    let unchanged = state();
    assert_eq!(unchanged.1["paused"], false);
    assert_eq!(
        unchanged.1["control_revision"],
        before.1["control_revision"]
    );
    let progressed = controls("next", &before.1["control_revision"]);
    assert_eq!(progressed.0, 200, "checked Tug Next: {}", progressed.1);
    assert_eq!(progressed.1["phase"], "intermission");
    let result = state();
    assert_eq!(result.0, 200);
    assert_eq!(result.1["activity"]["type"], "round_stats");
    assert_eq!(
        result.1["round_results"]["teams"][0]["metric"].as_f64(),
        Some(20.0)
    );
    assert_eq!(result.1["round_results"]["teams"][0]["score"], 5);
    assert_eq!(controls("next", &before.1["control_revision"]).0, 409);
    let once=db.query_one("SELECT (SELECT sum(score)::bigint FROM public.org_next_teams WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid AND card_position=1)",&[&room]).unwrap();
    assert_eq!((once.get::<_, i64>(0), once.get::<_, i64>(1)), (5, 2));
    println!("PUBLIC_ANSWER_HTTP_TUG invalid_size=2 anonymous=1 outsider=1 capped12=1 refill8=1 concurrent_duplicate=1 late_new_denied=1 late_replay=1 total_taps=20 manual_settlement=1 active_pause_denied=1 stale_next_denied=1");
}

fn bonus_http(db: &mut postgres::Client, address: std::net::SocketAddr, k: &EcdsaKeyPair) {
    let (host, p1, p2) = (actor(db, k), actor(db, k), actor(db, k));
    let (_, prepared, _) = prepare(db, address, &host, 2, true);
    let room = prepared["room_id"].as_str().unwrap();
    let code = &prepared["code"];
    open_tug(db, address, room, code, &host, &p1, &p2);
    let teams=db.query_one("SELECT count(DISTINCT team_id) FROM public.org_next_players WHERE room_id=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0);
    assert_eq!(teams, 2, "bonus fixture requires distinct teams");
    for number in 1..=3 {
        if number == 3 {
            std::thread::sleep(std::time::Duration::from_millis(800));
        }
        let id = format!("2e000000-0000-4000-8000-{number:012}");
        let batch = json!({"p_room":room,"p_batch":id,"p_count":6});
        let tap = http_post(address, Some(&p1.token), "qwiz_arcade_tap_once", &batch);
        assert_eq!(tap.0, 200, "winning taps: {}", tap.1);
    }
    let score = |db: &mut postgres::Client| {
        db.query_one("SELECT coalesce(sum(score),0)::bigint FROM public.org_next_teams WHERE room_id=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0)
    };
    assert_eq!(score(db), 0);
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",&[&room]).unwrap();
    let arcade = |p: &Actor| {
        http_post(
            address,
            Some(&p.token),
            "qwiz_party_arcade_read",
            &json!({"p_code":code}),
        )
    };
    let settled = arcade(&p1);
    assert_eq!(settled.0, 200);
    assert_eq!(settled.1["vote"]["stage"], "strategy");
    assert_eq!(settled.1["bonus_pending"], true);
    assert_eq!(score(db), 15);
    assert_eq!(arcade(&p1).1["awarded_at"], settled.1["awarded_at"]);
    let boost = |p: &Actor, choice: &str| {
        http_post(
            address,
            Some(&p.token),
            "qwiz_vote_boost",
            &json!({"p_room":room,"p_choice":choice}),
        )
    };
    assert_eq!(boost(&p2, "support").0, 403);
    assert_eq!(boost(&p1, "support").0, 200);
    assert_eq!(boost(&p1, "headstart").0, 200);
    assert_ne!(boost(&p1, "headstart").0, 200);
    let ledger = |db: &mut postgres::Client| {
        db.query_one(
            "SELECT choice,round_index,points_awarded,applied_at IS NOT NULL
      FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid AND card_position=1",
            &[&room],
        )
        .unwrap()
    };
    let queued = ledger(db);
    assert_eq!(queued.get::<_, String>(0), "headstart");
    assert_eq!(queued.get::<_, i32>(1), 2);
    assert!(!queued.get::<_, bool>(3));
    assert_eq!(score(db), 15);
    let state = || {
        http_post(
            address,
            Some(&host.token),
            "qwiz_party_state_read",
            &json!({"p_code":code}),
        )
    };
    let read = state();
    assert_eq!(read.0, 200);
    assert_eq!(read.1["activity"]["type"], "round_stats");
    let advance = |seen: &Value| {
        http_post(
            address,
            Some(&host.token),
            "qwiz_party_control_checked",
            &json!({"p_room":room,"p_action":"next","p_revision":seen["control_revision"]}),
        )
    };
    assert_eq!(advance(&read.1).1["phase"], "countdown");
    assert_eq!(advance(&read.1).0, 409);
    assert_eq!(score(db), 15);
    assert_eq!(advance(&state().1).1["phase"], "question");
    let applied = ledger(db);
    assert_eq!(applied.get::<_, i32>(2), 12);
    assert!(applied.get::<_, bool>(3));
    assert_eq!(score(db), 27);
    let _ = state();
    assert_eq!(score(db), 27);
    assert_eq!(
        db.query_one(
            "SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid",
            &[&room]
        )
        .unwrap()
        .get::<_, i64>(0),
        1
    );
    println!("PUBLIC_ANSWER_HTTP_TUG_BALLOT teams=2 winning_taps=18 editor_defaults=1 loser_denied=1 winner_rating=15 late_vote_denied=1 headstart=12 target_card=2 applied_once=1");
}
pub(super) fn run(db: &mut postgres::Client) {
    let key = key();
    let snapshot = json!({"issuer":ISS,"fetched_at":now(),"jwks":serde_json::from_str::<Value>(&keys(&key)).unwrap()});
    let cache = std::sync::Arc::new(
        qwiz_core::geo_http_stand::KeyCache::new(
            ISS,
            &snapshot.to_string(),
            std::time::Duration::from_secs(600),
        )
        .unwrap(),
    );
    let mut cfg = config();
    cfg.user("qwiz_fixture_answer_runtime")
        .password("rust-answer-fixture-only")
        .application_name("qwiz-ci-editor-tug");
    let (address, stop, server, _) = start_answer_http_mode(cfg, cache, false, 4, true);
    taps_http(db, address, &key);
    bonus_http(db, address, &key);
    browser(db, address, &key);
    let _ = stop.send(());
    server.join().unwrap();
}
