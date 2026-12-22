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

// A status-only probe lets the Red fixture verify the missing route on the
// exact baseline without relying on headers/JSON from an unimplemented path.
fn studio_overview_status(address: std::net::SocketAddr, host: &Actor) -> u16 {
    use std::{io::Read, net::TcpStream, time::Duration};
    let mut socket = TcpStream::connect_timeout(&address, Duration::from_secs(8)).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(8)))
        .unwrap();
    let body = "{\"p_action\":\"overview\",\"p_input\":{}}";
    write!(socket,"POST /rest/v1/rpc/qwiz_studio HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",host.token,body.len(),body).unwrap();
    let mut raw = String::new();
    socket.read_to_string(&mut raw).unwrap();
    raw.lines()
        .next()
        .unwrap()
        .split_ascii_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap()
}

fn assert_compiled(
    db: &mut postgres::Client,
    room: &str,
    build: &str,
    host: &Actor,
    topics: &Value,
) {
    let source = db
        .query_one(
            "SELECT owner_id::text,title FROM public.qwiz_builds WHERE id=$1::text::uuid",
            &[&build],
        )
        .unwrap();
    assert_eq!(source.get::<_, String>(0), host.id);
    assert_eq!(source.get::<_, String>(1), "Проверка редактора Rust");
    // Regression gate: this particular build has neither a seeded compiler
    // response nor a loaded fallback entry. Its room came from editor records.
    assert_eq!(db.query_one("SELECT count(*) FROM public.qwiz_fixture_compiled_builds WHERE build_id=$1::text::uuid",&[&build]).unwrap().get::<_,i64>(0),0);
    let fresh = db
        .query_one(
            "SELECT b.build_id::text,b.timeline,q.questions
        FROM public.qwiz_room_builds b JOIN public.org_next_rooms r ON r.id=b.room_id
        JOIN public.org_next_quizzes q ON q.id=r.quiz_id WHERE b.room_id=$1::text::uuid",
            &[&room],
        )
        .unwrap();
    assert_eq!(fresh.get::<_, String>(0), build);
    let timeline: Value = fresh.get(1);
    let questions: Value = fresh.get(2);
    assert_eq!(
        timeline
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x["type"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["intro", "round", "bonus", "bonus", "round", "finale"]
    );
    assert_eq!(timeline[0]["title"], "Вступление");
    assert_eq!(timeline[2]["settings"]["arcade_mode"], "blitz");
    assert_eq!(timeline[3]["settings"]["arcade_mode"], "tug");
    assert_eq!(questions.as_array().unwrap().len(), 2);
    for (index, round) in [(0, 1), (1, 4)] {
        let q = &questions[index];
        assert_eq!(q["kind"], "single");
        assert_eq!(q["round_index"], round);
        assert_eq!(q["prompt"], topics[index]["prompt"]);
        assert_eq!(q["topic"], topics[index]["label"]);
        assert_eq!(q["duration"], 30);
        assert_eq!(q["answer_duration"], 10);
        let right = q["correct"].as_u64().unwrap() as usize;
        assert_eq!(q["options"][right], topics[index]["correct"]);
        assert_eq!(q["solution"]["correct"], q["correct"]);
        assert_eq!(q["media_url"], "");
        assert!(q["flag_memory"].is_null());
        assert!(q["round_sound"].is_string());
    }
    let saved=db.query_one("SELECT array_agg(card_type ORDER BY position),count(*) FROM public.qwiz_build_cards WHERE build_id=$1::text::uuid",&[&build]).unwrap();
    assert_eq!(saved.get::<_, i64>(1), 6);
    assert_eq!(
        saved.get::<_, Vec<String>>(0),
        ["intro", "round", "bonus", "bonus", "round", "finale"]
    );
}

fn saved_build_snapshot(db: &mut postgres::Client, build: &str) -> Value {
    db.query_one(
        "SELECT jsonb_build_object('build',to_jsonb(b),'cards',(
        SELECT jsonb_agg(to_jsonb(c) ORDER BY c.position)
        FROM public.qwiz_build_cards c WHERE c.build_id = b.id))
        FROM public.qwiz_builds b WHERE b.id=$1::text::uuid",
        &[&build],
    )
    .unwrap()
    .get(0)
}

fn assert_editor_write_guards(
    db: &mut postgres::Client,
    address: std::net::SocketAddr,
    build: &str,
    host: &Actor,
    player: &Actor,
    outsider: &Actor,
) {
    // The other authenticated moderator is entitled to operate the editor,
    // but only on their own builds. The player has no editor entitlement.
    db.execute(
        "INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",
        &[&outsider.id],
    )
    .unwrap();
    let studio = |actor: &Actor, action: &str, input: Value| {
        http_post(
            address,
            Some(&actor.token),
            "qwiz_studio",
            &json!({"p_action":action,"p_input":input}),
        )
    };
    let before = saved_build_snapshot(db, build);
    assert_eq!(before["cards"].as_array().unwrap().len(), 6);
    let source = studio(host, "build_get", json!({"id":build}));
    assert_eq!(source.0, 200);
    for other in [player, outsider] {
        assert_eq!(studio(other, "build_get", json!({"id":build})).0, 403);
        // No topic ID needed here: for a moderator this must be the build
        // ownership guard itself, not denial to access someone else's topic.
        assert_eq!(
            studio(
                other,
                "build_save",
                json!({
                   "id":build,"title":"Несанкционированное изменение",
                   "cards":[{"type":"finale","title":"Финал игры","icon":"flag","settings":{}}]
                })
            )
            .0,
            403
        );
    }
    // Invalid settings pass the request shape check but are rejected by
    // the database effective-settings policy inside UPDATE/DELETE/INSERT.
    assert_eq!(
        studio(
            host,
            "build_save",
            json!({
                "id":build,"title":"Изменение не должно сохраниться","cards":source.1["cards"],
                "common_settings":{"general":{"seconds":999}}
            })
        )
        .0,
        400
    );
    assert_eq!(saved_build_snapshot(db,build),before,
        "rejected editor writes must preserve the build and every card, including IDs and timestamps");
}

fn verify(db: &mut postgres::Client, address: std::net::SocketAddr, key: &EcdsaKeyPair) {
    let host = actor(db, key);
    db.execute(
        "INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",
        &[&host.id],
    )
    .unwrap();
    assert_eq!(
        studio_overview_status(address, &host),
        200,
        "real editor overview route must be available"
    );
    if std::env::var("QWIZ_PLAYWRIGHT_MODULE").is_err() {
        return;
    }
    let (player, outsider) = (actor(db, key), actor(db, key));
    let topics=Value::Array([("Проверочная тема А","Сколько лучей обозначено в первом задании?","Пять"),
                            ("Проверочная тема Б","Какой цвет отмечен во втором задании?","Синий")]
      .into_iter().map(|(label,prompt,correct)|{
       let id:String=db.query_one("INSERT INTO public.qwiz_topics(id,name,category,owner_id)
         VALUES(gen_random_uuid(),$1,'Общие знания',$2::text::uuid) RETURNING id::text",&[&label,&host.id]).unwrap().get(0);
       db.execute("INSERT INTO public.qwiz_bank(id,owner_id,topic_id,kind,prompt,options,solution,explanation)
         VALUES(gen_random_uuid(),$1::text::uuid,$2::text::uuid,'single',$3,$4,'{\"correct\":1}','')",
         &[&host.id,&id,&prompt,&json!(["Другой ответ",correct,"Нет данных"])]).unwrap();
       json!({"id":id,"label":label,"prompt":prompt,"correct":correct})
    }).collect());
    assert_eq!(
        db.query_one(
            "SELECT count(*) FROM public.qwiz_builds WHERE owner_id=$1::text::uuid",
            &[&host.id]
        )
        .unwrap()
        .get::<_, i64>(0),
        0
    );
    let fixture = json!({"rust":format!("http://{address}"),"host":host.token,"host_user":host.id,
      "player":player.token,"player_user":player.id,"outsider":outsider.token,"realStudio":true,
      "studioTitle":"Проверка редактора Rust","topics":topics});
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
    let mut pipe = child.stdin.take();
    let mut room_key = None;
    let mut browser_ok = false;
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        let line = line.unwrap();
        if let Some(payload) = line.strip_prefix("QWIZ_TEST_STUDIO_ROOM ") {
            let fields: Value = serde_json::from_str(payload).unwrap();
            assert!(room_key.is_none());
            let room = fields["room"].as_str().unwrap();
            let build = fields["build"].as_str().unwrap();
            assert_compiled(db, room, build, &host, &topics);
            assert_editor_write_guards(db, address, build, &host, &player, &outsider);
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
            writeln!(pipe.take().unwrap(), "{}", json!({"projector":ticket.1})).unwrap();
            room_key = Some(room.to_owned());
        } else {
            browser_ok |= line.starts_with("PUBLIC_ANSWER_BROWSER_STUDIO ")
                && line.contains("next_roulette=1");
            println!("{line}");
        }
    }
    assert!(
        child.wait().unwrap().success(),
        "original saved editor scenario failed"
    );
    assert!(browser_ok);
    let room = room_key.expect("original browser did not create an actual room");
    let out=db.query_one("SELECT (SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid),
         (SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid AND correct AND question_index=0 AND points=10),
         (SELECT count(*) FROM public.qwiz_room_activity WHERE room_id=$1::text::uuid AND kind='bonus' AND card_position=2 AND settings->>'arcade_mode'='blitz'),
         (SELECT count(*) FROM public.qwiz_builds WHERE owner_id=$2::text::uuid)",&[&room,&host.id]).unwrap();
    assert_eq!(
        (0..4).map(|i| out.get::<_, i64>(i)).collect::<Vec<_>>(),
        [1, 1, 1, 1]
    );
    println!("PUBLIC_ANSWER_HTTP_STUDIO persisted_cards=6 bank_questions=2 compile_seed_rows=0 outsider_denied=1 invalid_update_rollback=1 correct_points=10");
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
        .application_name("qwiz-ci-editor-studio");
    let (address, stop, server, _) = start_answer_http_mode(cfg, cache, false, 4, true);
    verify(db, address, &key);
    let _ = stop.send(());
    server.join().unwrap();
}
