//! Public UUID Noise contract on the existing isolated authenticated HTTP listener.
use super::*;

struct Actor {id:String,jwt:String}
fn actor(db:&mut postgres::Client,k:&EcdsaKeyPair)->Actor {
    let row=db.query_one("INSERT INTO auth.users(id) VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap();
    let id:String=row.get(0);
    let sid:String=db.query_one("INSERT INTO auth.sessions(id,user_id) VALUES(gen_random_uuid(),$1::text::uuid) RETURNING id::text",&[&id]).unwrap().get(0);
    let mut c=claims();c["sub"]=json!(&id);c["session_id"]=json!(sid);
    Actor{id,jwt:sign(k,&c,"stand-1")}
}
fn plan(mode:&str)->(Value,Value) {
    let deck=json!([
      {"kind":"single","text":"Pick an option","options":["A","B"],"correct":1,"round_index":0,"duration":30,"answer_duration":10},
      {"kind":"single","text":"Pick an option again","options":["A","B"],"correct":0,"round_index":2,"duration":30,"answer_duration":10}
    ]);
    let plan=json!([
      {"type":"round","first_question":0,"title":"Первый раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
      {"type":"bonus","first_question":1,"title":"Шум и гам","settings":{"arcade_mode":"noise","noise_mode":mode,"arcade_seconds":5}},
      {"type":"round","first_question":1,"title":"Второй раунд","settings":{"lead_seconds":5,"stats_seconds":7}},
      {"type":"finale","first_question":2,"title":"Финал","settings":{}}
    ]);
    (plan,deck)
}
fn prepare(db:&mut postgres::Client,address:std::net::SocketAddr,host:&Actor,mode:&str,teams:i32)->(String,Value,Value) {
    let (plan,deck)=plan(mode);
    let build:String=db.query_one("INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap().get(0);
    db.execute("INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",&[&host.id]).unwrap();
    db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
          VALUES($1::text::uuid,$2::text::uuid,'Шум и гам',$3,$4)",&[&build,&host.id,&deck,&plan]).unwrap();
    let response=http_post(address,Some(&host.jwt),"qwiz_prepare_room",&json!({"p_build":build,"p_teams":teams,"p_title":null}));
    assert_eq!(response.0,200,"prepared {mode}: {}",response.1);
    assert_eq!(response.1["total_questions"],2);
    assert_eq!(response.1["issues"],json!([]));
    (build,response.1,plan)
}
fn view(address:std::net::SocketAddr,host:&Actor,code:&Value)->Value {
    let v=http_post(address,Some(&host.jwt),"qwiz_party_state_read",&json!({"p_code":code}));
    assert_eq!(v.0,200,"state: {}",v.1);
    v.1
}
fn move_next(address:std::net::SocketAddr,host:&Actor,room:&Value,code:&Value,phase:&str) {
    let before=view(address,host,code);
    let moved=http_post(address,Some(&host.jwt),"qwiz_party_control_checked",
      &json!({"p_room":room,"p_action":"next","p_revision":before["control_revision"]}));
    assert_eq!(moved.0,200,"Next from {}: {}",before["phase"],moved.1);
    assert_eq!(moved.1["phase"],phase);
}
// Dedicated fixture timestamps only for the focused HTTP boundary assertions.
// The full original browser run below never changes a clock.
fn age(db:&mut postgres::Client,room:&str,seconds:i32) {
    let mut t=db.transaction().unwrap();
    t.batch_execute("SET LOCAL session_replication_role=replica").unwrap();
    assert_eq!(t.execute("UPDATE public.qwiz_room_activity SET entered_at=clock_timestamp()-make_interval(secs=>$2::int)
        WHERE room_id=$1::text::uuid AND kind='bonus' AND settings->>'arcade_mode'='noise'",&[&room,&seconds]).unwrap(),1);
    t.commit().unwrap();
}
// Run the checked-in production snapshot SQL on the same frozen attempt and
// receipts. A private, temporary reference function cannot be called by the
// Rust HTTP adapter. The clock field alone differs between the two reads.
fn assert_reference_snapshot(db: &mut postgres::Client, code: &Value, native: &Value) {
    const LEGACY: &str = include_str!("../../../next/migrations/20261210_noise_results_reliability.sql");
    const FN: &str = "CREATE OR REPLACE FUNCTION public.qwiz_noise_snapshot";
    let body = LEGACY.split_once(FN).unwrap().1.split_once("END $$;").unwrap().0;
    let mut tx = db.transaction().unwrap();
    tx.batch_execute(&format!("CREATE OR REPLACE FUNCTION pg_temp.qwiz_noise_reference_snapshot{body}END $$;")).unwrap();
    let legacy: Value = tx.query_one("SELECT pg_temp.qwiz_noise_reference_snapshot($1) - 'now'", &[&code.as_str().unwrap()]).unwrap().get(0);
    let mut public = native.clone();
    assert!(public.as_object_mut().unwrap().remove("now").is_some());
    assert_eq!(public, legacy, "original SQL and Rust snapshot differ");
    tx.rollback().unwrap();
}
fn http_contract(db:&mut postgres::Client,k:&EcdsaKeyPair,address:std::net::SocketAddr,mode:&str) {
    let (host,p1,p2,outsider)=(actor(db,k),actor(db,k),actor(db,k),actor(db,k));
    let teams=if mode=="hall"{2}else{1};
    let (_,prepared,_)=prepare(db,address,&host,mode,teams);
    let room=&prepared["room_id"];let code=&prepared["code"];let rid=room.as_str().unwrap();
    for (i,p) in [&p1,&p2].into_iter().enumerate(){
        let joined=http_post(address,Some(&p.jwt),"org_next_join",&json!({"p_code":code,"p_name":format!("Noise test player {}",i+1)}));
        assert_eq!(joined.0,200,"join: {}",joined.1);
    }
    assert_eq!(http_post(address,Some(&host.jwt),"qwiz_lobby_action",
        &json!({"p_room":room,"p_action":"confirm"})).0,200);
    db.execute("UPDATE public.org_next_rooms SET phase='intermission',question_index=0 WHERE id=$1::text::uuid",&[&rid]).unwrap();
    db.execute("INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings)
        VALUES($1::text::uuid,0,'Обычные итоги','round_stats','{\"stats_seconds\":7}')",&[&rid]).unwrap();
    move_next(address,&host,room,code,"intermission");
    let snap_args=json!({"p_code":code});
    let snapshot=|auth:Option<&str>|http_post(address,auth,"qwiz_noise_snapshot",&snap_args);
    let first=snapshot(None);
    assert_eq!(first.0,200);assert_eq!(first.1["mode"],mode);
    assert_eq!(first.1["settle_ms"],5000);assert!(first.1["rating"].is_null());
    for name in ["hall_source","roster","audio","room","members","subject"] {
        assert!(first.1.get(name).is_none());
    }
    assert_eq!(snapshot(Some(&outsider.jwt)),(200,Value::Null));
    assert_reference_snapshot(db,code,&first.1);
    let attempt=first.1["attempt"].clone();
    let instance=json!("1e000000-0000-4000-8000-000000000001");
    let other_instance=json!("1e000000-0000-4000-8000-000000000002");
    let claim=|p:&Actor,i:&Value|http_post(address,Some(&p.jwt),"qwiz_noise_claim",
        &json!({"p_attempt":attempt,"p_instance":i}));
    let submit=|p:&Actor,slot:i32,quiet:i32,observed:i32,i:&Value|http_post(address,Some(&p.jwt),"qwiz_noise_submit",
        &json!({"p_attempt":attempt,"p_slot":slot,"p_quiet":quiet,"p_observed":observed,"p_instance":i}));
    assert_eq!(claim(&p1,&instance),(200,json!(false)));
    assert_eq!(claim(&host,&instance),(200,json!(mode=="hall")));
    if mode=="hall" {
        assert_eq!(claim(&host,&instance),(200,json!(true)));
        assert_eq!(claim(&host,&other_instance),(200,json!(false)));
    }
    let scorer=if mode=="hall"{&host}else{&p1};
    assert_eq!(submit(scorer,0,20,25,&instance),(200,json!(false)));
    assert_eq!(http_post(address,None,"qwiz_noise_submit",&json!({"p_attempt":attempt,"p_slot":0,
        "p_quiet":20,"p_observed":25,"p_instance":instance})).0,401);
    assert_eq!(http_post(address,Some(&scorer.jwt),"qwiz_noise_submit",&json!({"p_attempt":"bad","p_slot":0,
        "p_quiet":20,"p_observed":25,"p_instance":instance})).0,400);
    // Outsider gets a late seat only after freeze; it still cannot submit.
    db.execute("INSERT INTO public.org_next_players(room_id,user_id,team_id,name)
        SELECT $1::text::uuid,$2::text::uuid,t.id,'Late fixture' FROM public.org_next_teams t
        WHERE t.room_id=$1::text::uuid ORDER BY t.position LIMIT 1",&[&rid,&outsider.id]).unwrap();
    age(db,rid,26);
    assert_eq!(submit(&outsider,0,20,25,&instance),(200,json!(false)));
    assert_eq!(submit(scorer,0,20,22,&instance),(200,json!(false)));
    assert_eq!(submit(scorer,0,26,25,&instance),(200,json!(false)));
    assert_eq!(submit(scorer,-1,20,25,&instance),(200,json!(false)));
    if mode=="hall" {
        assert_eq!(submit(&host,0,23,25,&other_instance),(200,json!(false)));
        assert_eq!(submit(&host,1,20,25,&instance),(200,json!(false)));
        assert_eq!(submit(&host,0,23,25,&instance),(200,json!(true)));
        assert_eq!(submit(&host,0,23,25,&instance),(200,json!(true)));
        assert_eq!(submit(&host,0,22,25,&instance),(200,json!(false)));
        age(db,rid,33);
        assert_eq!(submit(&host,0,23,25,&instance),(200,json!(false)));
        assert_eq!(submit(&host,1,20,25,&instance),(200,json!(true)));
    }else{
        assert_eq!(submit(&host,0,20,25,&instance),(200,json!(false)));
        assert_eq!(submit(&p1,1,20,25,&instance),(200,json!(false)));
        std::thread::scope(|scope|{
            let a=scope.spawn(||submit(&p1,0,25,25,&instance));
            let b=scope.spawn(||submit(&p2,0,20,25,&other_instance));
            assert_eq!(a.join().unwrap(),(200,json!(true)));
            assert_eq!(b.join().unwrap(),(200,json!(true)));
        });
        assert_eq!(submit(&p1,0,25,25,&instance),(200,json!(true)));
        assert_eq!(submit(&p1,0,24,25,&instance),(200,json!(false)));
    }
    assert!(snapshot(None).1["rating"].is_null());
    age(db,rid,if mode=="hall"{38}else{31});
    let settled=snapshot(None).1;
    assert_reference_snapshot(db,code,&settled);
    let rank=settled["rating"].clone();
    assert_eq!(rank.as_array().unwrap().iter().map(|r|r["score"].as_f64().unwrap() as i32).collect::<Vec<_>>(),
        if mode=="hall"{vec![92,80]}else{vec![90]});
    assert_eq!(rank.as_array().unwrap().iter().map(|r|r["total"].as_i64().unwrap()).collect::<Vec<_>>(),
        if mode=="hall"{vec![1,1]}else{vec![2]});
    assert_eq!(submit(scorer,0,20,25,&instance),(200,json!(false)));
    age(db,rid,if mode=="hall"{46}else{39});
    assert_eq!(view(address,&host,code)["phase"],"countdown");
    assert_eq!(snapshot(None),(200,Value::Null));
    let totals=db.query_one("SELECT (SELECT count(*) FROM public.qwiz_noise_result WHERE attempt=$2::text::uuid),
        (SELECT coalesce(sum(score),0)::bigint FROM public.org_next_teams WHERE room_id=$1::text::uuid),
        (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid)",&[&rid,&attempt.as_str().unwrap()]).unwrap();
    assert_eq!((totals.get::<_,i64>(0),totals.get::<_,i64>(1),totals.get::<_,i64>(2)),(2,0,0));
    println!("PUBLIC_ANSWER_HTTP_NOISE {mode} native=1 early_denied=1 valid_receipts=2 exact_replay=1 different_replay=0 late_denied=1 late_join_denied=1 auto_next=1 global_score_delta=0");
}
fn cancel_contract(db:&mut postgres::Client,k:&EcdsaKeyPair,address:std::net::SocketAddr) {
    let (host,player)=(actor(db,k),actor(db,k));
    let (_,prepared,_)=prepare(db,address,&host,"devices",1);
    let room=&prepared["room_id"];let code=&prepared["code"];let rid=room.as_str().unwrap();
    assert_eq!(http_post(address,Some(&player.jwt),"org_next_join",
      &json!({"p_code":code,"p_name":"Noise pause test"})).0,200);
    assert_eq!(http_post(address,Some(&host.jwt),"qwiz_lobby_action",
        &json!({"p_room":room,"p_action":"confirm"})).0,200);
    db.execute("UPDATE public.org_next_rooms SET phase='intermission',question_index=0 WHERE id=$1::text::uuid",&[&rid]).unwrap();
    db.execute("INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings)
        VALUES($1::text::uuid,0,'Обычные итоги','round_stats','{\"stats_seconds\":7}')",&[&rid]).unwrap();
    move_next(address,&host,room,code,"intermission");
    let snapshot=||http_post(address,None,"qwiz_noise_snapshot",&json!({"p_code":code}));
    let activation=snapshot().1;
    let attempt=&activation["attempt"];
    assert_eq!(activation["paused"],false);assert_eq!(activation["cancelled"],false);
    // Valid settle window before the production group's automatic deadline.
    age(db,rid,26);
    let control=|action:&str|{
        let state=view(address,&host,code);
        let reply=http_post(address,Some(&host.jwt),"qwiz_party_control_checked",
          &json!({"p_room":room,"p_action":action,"p_revision":state["control_revision"]}));
        assert_eq!(reply.0,200,"noise {action}: {}",reply.1);reply.1
    };
    let submit=||http_post(address,Some(&player.jwt),"qwiz_noise_submit",
      &json!({"p_attempt":attempt,"p_slot":0,"p_quiet":20,"p_observed":25}));
    assert_eq!(control("pause")["phase"],"intermission");
    assert_eq!(snapshot().1["paused"],true);
    assert_eq!(submit(),(200,json!(false)));
    assert_eq!(control("resume")["phase"],"intermission");
    let resumed=snapshot().1;
    assert_eq!(resumed["attempt"],*attempt);
    assert_eq!(resumed["paused"],false);
    assert_eq!(resumed["cancelled"],true);
    assert_eq!(submit(),(200,json!(false)));
    assert_eq!(control("next")["phase"],"countdown");
    assert_eq!(snapshot(),(200,Value::Null));
    let result=db.query_one("SELECT
      (SELECT count(*) FROM public.qwiz_noise_attempt WHERE room_id=$1::text::uuid AND cancel),
      (SELECT count(*) FROM public.qwiz_noise_result WHERE attempt=$2::text::uuid),
      (SELECT coalesce(sum(score),0)::bigint FROM public.org_next_teams WHERE room_id=$1::text::uuid)",
      &[&rid,&attempt.as_str().unwrap()]).unwrap();
    assert_eq!((result.get::<_,i64>(0),result.get::<_,i64>(1),result.get::<_,i64>(2)),(1,0,0));
    println!("PUBLIC_ANSWER_HTTP_NOISE_CANCEL paused_denied=1 resume_same_attempt=1 cancelled_denied=1 forced_next_early=1 receipts=0 global_score_delta=0");
}
fn browser_contract(db:&mut postgres::Client,k:&EcdsaKeyPair,address:std::net::SocketAddr,mode:&str) {
    let (host,p1,p2,outsider)=(actor(db,k),actor(db,k),actor(db,k),actor(db,k));
    // The unchanged editor Launch requests one team. Show both real players
    // in that room; the native Hall HTTP case covers two ordered team slots.
    let (build,prepared,timeline)=prepare(db,address,&host,mode,1);
    let rid=prepared["room_id"].as_str().unwrap();
    db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&rid]).unwrap();
    let ticket=http_post(address,Some(&host.jwt),"qwiz_room_projector_ticket",&json!({"p_room":rid}));
    assert_eq!(ticket.0,200);
    let fixture=json!({"rust":format!("http://{address}"),"room":rid,"code":prepared["code"],"host":host.jwt,
      "host_user":host.id,"player":p1.jwt,"player_user":p1.id,"second_player":p2.jwt,"second_user":p2.id,
      "build":build,"projector":ticket.1,"outsider":outsider.jwt,"noiseMode":mode,"timeline":timeline});
    let out=std::process::Command::new("node").arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
      .join("browser/full-role-pages-e2e.mjs")).env("QWIZ_FULL_BROWSER_FIXTURE",fixture.to_string())
      .output().unwrap();
    assert!(out.status.success(),"original Noise browser {mode}: {}",String::from_utf8_lossy(&out.stderr));
    let stdout=String::from_utf8_lossy(&out.stdout);
    assert!(stdout.lines().any(|line|line.starts_with(&format!("PUBLIC_ANSWER_BROWSER_NOISE {mode} "))&&line.contains("final_team_score=40")));
    print!("{stdout}");
    assert_eq!(public_state(db,rid)["phase"],"finished");
    let row=db.query_one("SELECT
      (SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_noise_attempt WHERE room_id=$1::text::uuid AND card_position=1 AND mode=$2 AND NOT cancel),
      (SELECT count(*) FROM public.qwiz_noise_result z JOIN public.qwiz_noise_attempt n ON n.id=z.attempt WHERE n.room_id=$1::text::uuid),
      (SELECT array_agg(score ORDER BY position) FROM public.org_next_teams WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid)",&[&rid,&mode]).unwrap();
    assert_eq!((row.get::<_,i64>(0),row.get::<_,i64>(1),row.get::<_,i64>(2)),(4,1,if mode=="hall"{1}else{2}));
    assert_eq!(row.get::<_,Vec<i32>>(3),vec![40]);
    assert_eq!((row.get::<_,i64>(4),row.get::<_,i64>(5)),(0,0));
}
pub(super) fn run(db:&mut postgres::Client) {
    let k=key();
    let snapshot=json!({"issuer":ISS,"fetched_at":now(),"jwks":serde_json::from_str::<Value>(&keys(&k)).unwrap()});
    let cache=std::sync::Arc::new(qwiz_core::geo_http_stand::KeyCache::new(ISS,&snapshot.to_string(),
      std::time::Duration::from_secs(600)).unwrap());
    let mut cfg=config();
    cfg.user("qwiz_fixture_answer_runtime").password("rust-answer-fixture-only").application_name("qwiz-ci-editor-noise");
    let (address,stop,server,_)=start_answer_http_mode(cfg,cache,false,4,true);
    for mode in ["devices","hall"]{http_contract(db,&k,address,mode);}
    cancel_contract(db,&k,address);
    if std::env::var("QWIZ_PLAYWRIGHT_MODULE").is_ok() {
        for mode in ["devices","hall"]{browser_contract(db,&k,address,mode);}
    }
    let _=stop.send(());server.join().unwrap();
}