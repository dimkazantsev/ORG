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

fn editor_fixture(db: &mut postgres::Client, address: std::net::SocketAddr, key: &EcdsaKeyPair) {
    let (host, p1, p2, outsider) = (
        actor(db, key),
        actor(db, key),
        actor(db, key),
        actor(db, key),
    );
    let build: String = db
        .query_one(
            "INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    let names = [
        "Pick an option",
        "Pick an option again",
        "Pick an option after the skipped round",
    ];
    let questions: Vec<_> = names.iter().enumerate().map(|(i,name)| json!({
        "kind":"single","text":name,"options":["A","B"],"correct":1,"round_index":([0,2,3][i]),
        "duration":30,"answer_duration":10
    })).collect();
    let browser_questions: Vec<_> = names
        .iter()
        .map(|name| json!({"prompt":name,"choice":1}))
        .collect();
    let timeline = json!([
        {"type":"round","first_question":0,"title":"Первый раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
        {"type":"bonus","first_question":1,"title":"Русская рулетка","settings":{"arcade_mode":"blitz","arcade_seconds":30}},
        {"type":"round","first_question":1,"title":"Второй раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
        {"type":"round","first_question":2,"title":"Третий раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
        {"type":"finale","first_question":3,"title":"Финал","settings":{}}
    ]);
    db.execute(
        "INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",
        &[&host.id],
    )
    .unwrap();
    db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
                VALUES($1::text::uuid,$2::text::uuid,'Редакторский тест',$3,$4)",
        &[&build,&host.id,&json!(questions),&timeline]).unwrap();
    let prepared = http_post(
        address,
        Some(&host.token),
        "qwiz_prepare_room",
        &json!({"p_build":build,"p_teams":1,"p_title":null}),
    );
    assert_eq!(prepared.0, 200, "prepared editor fixture: {}", prepared.1);
    assert_eq!(prepared.1["total_questions"], 3);
    assert_eq!(prepared.1["issues"], json!([]));
    if std::env::var("QWIZ_PLAYWRIGHT_MODULE").is_err() {
        return;
    }
    let room = prepared.1["room_id"].as_str().unwrap();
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
    let fixture = json!({"rust":format!("http://{address}"),"room":room,"code":prepared.1["code"],"host":host.token,
        "host_user":host.id,"player":p1.token,"player_user":p1.id,"second_player":p2.token,"second_user":p2.id,
        "build":build,"projector":ticket.1,"outsider":outsider.token,"roulette":true,"timeline":timeline,
        "ordinaryQuestions":browser_questions});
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
    let mut writer = child.stdin.take();
    let mut checked = false;
    let mut skip_checked = false;
    let mut accepted = false;
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        let line = line.unwrap();
        if line == "QWIZ_TEST_ROULETTE_INPUTS" {
            assert!(!checked && !skip_checked);
            let pipe = writer.as_mut().expect("offline test input pipe");
            // Verify an ordinary participant can pick right now, before testing
            // the denied roles. None of these test-only requests goes through a page.
            let view = http_post(
                address,
                Some(&p1.token),
                "qwiz_party_arcade_read",
                &json!({"p_code":prepared.1["code"]}),
            );
            assert_eq!(view.0, 200);
            assert_eq!(view.1["roulette"]["stage"], "betting");
            assert_eq!(view.1["roulette"]["can_pick"], true);
            let selection = json!({"p_room":room,"p_card":1,"p_slot":1});
            for token in [&host.token, &outsider.token] {
                assert_eq!(
                    http_post(address, Some(token), "qwiz_roulette_pick", &selection),
                    (403, json!({"error":"forbidden"}))
                );
            }
            assert_eq!(
                http_post(address, None, "qwiz_roulette_pick", &selection),
                (401, json!({"error":"invalid_session"}))
            );
            let saved: i64 = db
                .query_one(
                    "SELECT count(*) FROM public.qwiz_roulette_picks WHERE room_id=$1::text::uuid",
                    &[&room],
                )
                .unwrap()
                .get(0);
            assert_eq!(saved, 0, "non-player requests must not save any choice");
            // Test-admin only. No test RPC, route, or input injection into page JS.
            let blocked: Vec<i32> = db
                .query_one(
                    "SELECT blocked_slots::integer[] FROM public.qwiz_roulette_rounds
                WHERE room_id=$1::text::uuid AND card_position=1",
                    &[&room],
                )
                .unwrap()
                .get(0);
            let continue_slot = (1..=8).find(|slot| !blocked.contains(slot)).unwrap();
            writeln!(pipe, "{}", json!([blocked[0], continue_slot])).unwrap();
            checked = true;
        } else if line == "QWIZ_TEST_ROULETTE_SKIPPED" {
            assert!(checked && !skip_checked);
            let mut pipe = writer.take().expect("one offline skipped-round test");
            let view = http_post(
                address,
                Some(&p2.token),
                "qwiz_party_state_read",
                &json!({"p_code":prepared.1["code"]}),
            );
            assert_eq!(view.0, 200);
            assert_eq!(view.1["phase"], "question");
            assert_eq!(view.1["index"], 1);
            assert!(view.1["question_generation"].is_string());
            let refused = http_post(
                address,
                Some(&p1.token),
                "qwiz_submit_answer",
                &json!({"p_room":room,"p_payload":{"index":1,"expected_question_index":1,
                    "expected_question_generation":view.1["question_generation"]}}),
            );
            assert_eq!(refused, (403, json!({"error":"forbidden"})));
            let answers:i64 = db.query_one("SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid AND question_index=1",&[&room]).unwrap().get(0);
            assert_eq!(
                answers, 0,
                "the skipped participant's denied answer must not be stored"
            );
            writeln!(pipe, "true").unwrap();
            skip_checked = true;
        } else {
            accepted |= line.starts_with("PUBLIC_ANSWER_BROWSER_ROULETTE ")
                && line.contains("final_team_score=50");
            println!("{line}");
        }
    }
    assert!(
        child.wait().unwrap().success(),
        "original roulette-browser lane failed"
    );
    assert!(checked && skip_checked && accepted);
    let late = http_post(
        address,
        Some(&p1.token),
        "qwiz_roulette_pick",
        &json!({"p_room":room,"p_card":1,"p_slot":1}),
    );
    assert!(
        late.0 != 200 || late.1["ok"] != true,
        "past visit accepted a stale choice"
    );
    let verdict = db.query_one("SELECT
      (SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_roulette_rounds WHERE room_id=$1::text::uuid AND card_position=1),
      (SELECT count(*) FROM public.qwiz_roulette_picks WHERE room_id=$1::text::uuid AND card_position=1),
      (SELECT count(*) FROM public.qwiz_roulette_picks WHERE room_id=$1::text::uuid AND skip_card=2),
      (SELECT array_agg(score ORDER BY position) FROM public.org_next_teams WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid
        AND card_position=-1 AND code='knowledge_3' AND credits=10)", &[&room]).unwrap();
    assert_eq!(
        (
            verdict.get::<_, i64>(0),
            verdict.get::<_, i64>(1),
            verdict.get::<_, i64>(2),
            verdict.get::<_, i64>(3)
        ),
        (5, 1, 2, 1)
    );
    assert_eq!(verdict.get::<_, Vec<i32>>(4), vec![50]);
    assert_eq!(
        (
            verdict.get::<_, i64>(5),
            verdict.get::<_, i64>(6),
            verdict.get::<_, i64>(7)
        ),
        (1, 0, 1) // Only the ordinary knowledge milestone after question 3.
    );
    assert_eq!(public_state(db, room)["phase"], "finished");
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
        .application_name("qwiz-ci-editor-roulette");
    let (address, stop, server, _) = start_answer_http_mode(cfg, cache, false, 4, true);
    editor_fixture(db, address, &key);
    let _ = stop.send(());
    server.join().unwrap();
}
