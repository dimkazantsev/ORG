use super::*;
use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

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

fn prepare_mixed(
    db: &mut postgres::Client,
    address: std::net::SocketAddr,
    host: &Actor,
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
        {"kind":"single","text":"Pick an option again","options":["A","B"],"correct":0,"round_index":3,"duration":30,"answer_duration":10}
    ]);
    let timeline = json!([
        {"type":"round","first_question":0,"title":"Первый раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
        {"type":"bonus","first_question":1,"title":"Русская рулетка","settings":{"arcade_mode":"blitz","arcade_seconds":25}},
        {"type":"bonus","first_question":1,"title":"Тап-баттл","settings":{"arcade_mode":"tug","arcade_seconds":20,
          "arcade_score_points":5,"bonus_percent":60,"bonus_min_points":1,"bonus_lead":0,"adaptive_team_size":true}},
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
    let prepared = http_post(
        address,
        Some(&host.token),
        "qwiz_prepare_room",
        &json!({"p_build":build,"p_teams":1,"p_title":null}),
    );
    assert_eq!(
        prepared.0, 200,
        "prepared Roulette→Tug fixture: {}",
        prepared.1
    );
    assert_eq!(prepared.1["total_questions"], 2);
    assert_eq!(prepared.1["issues"], json!([]));
    (build, prepared.1, timeline)
}

fn run_mixed(db: &mut postgres::Client, address: std::net::SocketAddr, key: &EcdsaKeyPair) {
    let (host, p1, p2, p3, outsider) = (
        actor(db, key),
        actor(db, key),
        actor(db, key),
        actor(db, key),
        actor(db, key),
    );
    let (build, prepared, timeline) = prepare_mixed(db, address, &host);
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
      "third_player":p3.token,"third_user":p3.id,"build":build,"projector":ticket.1,"outsider":outsider.token,
      "rouletteTug":true,"timeline":timeline});
    let harness =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/full-role-pages-e2e.mjs");
    let mut child = Command::new("node")
        .arg(harness)
        .env("QWIZ_FULL_BROWSER_FIXTURE", fixture.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take();
    let mut step = 0;
    let mut browser_ok = false;
    for row in BufReader::new(child.stdout.take().unwrap()).lines() {
        let row = row.unwrap();
        match row.as_str() {
            "QWIZ_TEST_MIXED_ROULETTE" => {
                assert_eq!(step, 0);
                let blocked: Vec<i32> = db
                    .query_one(
                        "SELECT blocked_slots::integer[] FROM public.qwiz_roulette_rounds
              WHERE room_id=$1::text::uuid AND card_position=1",
                        &[&room],
                    )
                    .unwrap()
                    .get(0);
                let safe = (1..=8).find(|slot| !blocked.contains(slot)).unwrap();
                writeln!(
                    input.as_mut().unwrap(),
                    "{}",
                    json!([blocked[0], safe, safe])
                )
                .unwrap();
                step = 1;
            }
            "QWIZ_TEST_MIXED_SKIPPED_TAP" => {
                assert_eq!(step, 1);
                let eligibility=db.query_one("SELECT q.skip_card FROM public.qwiz_roulette_picks q JOIN public.org_next_players p ON p.id=q.player_id
             WHERE q.room_id=$1::text::uuid AND q.card_position=1 AND p.user_id=$2::text::uuid",&[&room,&p1.id]).unwrap().get::<_,i32>(0);
                assert_eq!(eligibility, 2);
                let denied = http_post(
                    address,
                    Some(&p1.token),
                    "qwiz_arcade_tap_once",
                    &json!({"p_room":room,
              "p_batch":"3e000000-0000-4000-8000-000000000001","p_count":2}),
                );
                assert!(denied.0 == 403, "skipped player's write: {}", denied.1);
                assert_eq!(db.query_one("SELECT count(*) FROM public.qwiz_arcade_tap_batches WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",&[&room,&p1.id]).unwrap().get::<_,i64>(0),0);
                writeln!(input.as_mut().unwrap(), "true").unwrap();
                step = 2;
            }
            "QWIZ_TEST_MIXED_SKIPPED_VOTE" => {
                assert_eq!(step, 2);
                let denied = http_post(
                    address,
                    Some(&p1.token),
                    "qwiz_vote_boost",
                    &json!({"p_room":room,"p_choice":"support"}),
                );
                assert_eq!(
                    denied.0, 403,
                    "skipped member's active ballot write: {}",
                    denied.1
                );
                writeln!(input.as_mut().unwrap(), "true").unwrap();
                step = 3;
            }
            "QWIZ_TEST_MIXED_OPTIONS" => {
                assert_eq!(step, 3);
                for participant in [&p2, &p3] {
                    let view = http_post(
                        address,
                        Some(&participant.token),
                        "qwiz_party_arcade_read",
                        &json!({"p_code":prepared["code"]}),
                    );
                    assert_eq!(view.0, 200);
                    assert_eq!(
                        view.1["vote"]["stage"], "option",
                        "mixed ballot view: {}",
                        view.1["vote"]
                    );
                    assert_eq!(view.1["vote"]["strategy"], "support");
                    assert_eq!(view.1["vote"]["can_vote"], true);
                }
                let strat=db.query_one("SELECT count(*) FROM public.qwiz_fixture_captain_ballots WHERE room_id=$1::text::uuid AND card_position=2 AND stage='strategy' AND choice='support'",&[&room]).unwrap().get::<_,i64>(0);
                assert_eq!(strat, 2);
                writeln!(input.take().unwrap(), "true").unwrap();
                step = 4;
            }
            _ => {
                browser_ok |= row.starts_with("PUBLIC_ANSWER_BROWSER_ROULETTE_TUG ")
                    && row.contains("final_team_score=77");
                println!("{row}");
            }
        }
    }
    assert!(
        child.wait().unwrap().success(),
        "original mixed browser scenario failed"
    );
    assert_eq!(step, 4);
    assert!(browser_ok);
    let out=db.query_one("SELECT
      (SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_roulette_picks WHERE room_id=$1::text::uuid AND card_position=1),
      (SELECT count(*) FROM public.qwiz_roulette_picks WHERE room_id=$1::text::uuid AND skip_card=2),
      (SELECT count(*) FROM public.qwiz_arcade_tap_batches WHERE room_id=$1::text::uuid),
      (SELECT coalesce(sum(clicks),0)::bigint FROM public.qwiz_arcade_clicks WHERE room_id=$1::text::uuid AND card_position=2),
      (SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid AND card_position=2 AND round_index=3
        AND choice='headstart' AND points_awarded=12 AND applied_at IS NOT NULL),
      (SELECT ranking FROM public.qwiz_fixture_captain_outcomes WHERE room_id=$1::text::uuid AND card_position=2),
      (SELECT array_agg(score ORDER BY position) FROM public.org_next_teams WHERE room_id=$1::text::uuid)",&[&room]).unwrap();
    assert_eq!(
        (0..6).map(|i| out.get::<_, i64>(i)).collect::<Vec<_>>(),
        [6, 3, 1, 2, 8, 1]
    );
    let ranking: Value = out.get(6);
    assert_eq!(ranking[0]["points"].as_f64(), Some(2.7));
    assert_eq!(ranking[0]["members"], 3);
    assert_eq!(ranking[0]["active"], 2);
    assert_eq!(out.get::<_, Vec<i32>>(7), [77]);
    assert_eq!(public_state(db, room)["phase"], "finished");
}

// Separate synthetic clock lanes for the otherwise reachable all-skipped edge.
// This does not bypass the production controls or seed a skip/effect outcome.
fn all_skipped(db: &mut postgres::Client, address: std::net::SocketAddr, key: &EcdsaKeyPair) {
    let (host, p1) = (actor(db, key), actor(db, key));
    let (_, prepared, _) = prepare_mixed(db, address, &host);
    let room = prepared["room_id"].as_str().unwrap();
    let code = &prepared["code"];
    assert_eq!(
        http_post(
            address,
            Some(&p1.token),
            "org_next_join",
            &json!({"p_code":code,"p_name":"Один участник"})
        )
        .0,
        200
    );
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
    let host_view = || {
        http_post(
            address,
            Some(&host.token),
            "qwiz_party_state_read",
            &json!({"p_code":code}),
        )
    };
    let next = || {
        let before = host_view();
        assert_eq!(before.0, 200, "host view: {}", before.1);
        let result = http_post(
            address,
            Some(&host.token),
            "qwiz_party_control_checked",
            &json!({"p_room":room,"p_action":"next","p_revision":before.1["control_revision"]}),
        );
        assert_eq!(result.0, 200, "checked advance: {}", result.1);
        result.1
    };
    assert_eq!(next()["phase"], "intermission");
    let blocked=db.query_one("UPDATE public.qwiz_roulette_rounds SET started_at=clock_timestamp()-interval '11 seconds'
      WHERE room_id=$1::text::uuid AND card_position=1 RETURNING blocked_slots[1]::integer",&[&room]).unwrap().get::<_,i32>(0);
    assert_eq!(
        http_post(
            address,
            Some(&p1.token),
            "qwiz_roulette_pick",
            &json!({"p_room":room,"p_card":1,"p_slot":blocked})
        )
        .0,
        200
    );
    db.execute("UPDATE public.qwiz_roulette_rounds SET result_ends_at=clock_timestamp()-interval '1 second'
      WHERE room_id=$1::text::uuid AND card_position=1",&[&room]).unwrap();
    let roulette_stats = host_view();
    assert_eq!(roulette_stats.0, 200);
    assert_eq!(roulette_stats.1["activity"]["type"], "round_stats");
    assert_eq!(next()["phase"], "intermission");
    let intro = host_view();
    assert_eq!(
        intro.1["activity"]["settings"]["queued_settings"]["arcade_mode"],
        "tug"
    );
    assert_eq!(next()["phase"], "intermission");
    let skip=db.query_one("SELECT skip_card FROM public.qwiz_roulette_picks WHERE room_id=$1::text::uuid AND card_position=1",&[&room]).unwrap().get::<_,i32>(0);
    assert_eq!(skip, 2);
    let view = http_post(
        address,
        Some(&p1.token),
        "qwiz_party_state_read",
        &json!({"p_code":code}),
    );
    assert_eq!(view.0, 200);
    assert_eq!(view.1["roulette_skip"], true);
    assert_eq!(view.1["activity"]["settings"]["arcade_mode"], "tug");
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",&[&room]).unwrap();
    let empty = host_view();
    assert_eq!(empty.0, 200);
    assert_eq!(empty.1["activity"]["type"], "round_stats");
    assert_eq!(empty.1["round_results"]["mode"], "tug");
    assert_eq!(empty.1["round_results"]["teams"][0]["score"], 0);
    let out=db.query_one("SELECT
      (SELECT count(*) FROM public.qwiz_arcade_tap_batches WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_arcade_runs WHERE room_id=$1::text::uuid AND mode='tug' AND awarded_at IS NOT NULL AND winner_team IS NULL)",&[&room]).unwrap();
    assert_eq!(
        (0..4).map(|i| out.get::<_, i64>(i)).collect::<Vec<_>>(),
        [0, 0, 0, 1]
    );
    assert_eq!(next()["phase"], "countdown");
    let returned = http_post(
        address,
        Some(&p1.token),
        "qwiz_party_state_read",
        &json!({"p_code":code}),
    );
    assert_eq!(returned.0, 200);
    assert_eq!(returned.1["index"], 1);
    assert_ne!(returned.1["roulette_skip"], true);
    println!("PUBLIC_ANSWER_HTTP_ROULETTE_TUG_ALL_SKIP settled=1 no_winner=1 no_taps=1 no_awards=1 no_boost=1 restored=1");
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
        .application_name("qwiz-ci-editor-roulette-tug");
    let (address, stop, server, _) = start_answer_http_mode(cfg, cache, false, 4, true);
    run_mixed(db, address, &key);
    all_skipped(db, address, &key);
    let _ = stop.send(());
    server.join().unwrap();
}
