#![cfg(feature = "http-stand")]
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use qwiz_core::geo_http_stand::JwtVerifier;
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use serde_json::{json, Value};
use std::{
    time::{SystemTime, UNIX_EPOCH},
};

const ISS: &str = "https://qwiz-fixture.invalid/auth/v1";
const SUB: &str = "a1111111-1111-4111-8111-111111111111";
const SID: &str = "b2222222-2222-4222-8222-222222222222";
const DEVICE: &str = "c3333333-3333-4333-8333-333333333333";
const URL: &str = "QWIZ_GEO_STAND_URL";
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}
fn key() -> EcdsaKeyPair {
    let rng = SystemRandom::new();
    let bytes = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
    EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, bytes.as_ref(), &rng).unwrap()
}
fn keys(k: &EcdsaKeyPair) -> String {
    let b = k.public_key().as_ref();
    json!({"keys":[{"kty":"EC","crv":"P-256","alg":"ES256","kid":"stand-1","use":"sig",
      "x":B64.encode(&b[1..33]),"y":B64.encode(&b[33..65])}]})
    .to_string()
}
fn claims() -> Value {
    let n = now();
    json!({"iss":ISS,"aud":"authenticated","role":"authenticated","sub":SUB,
        "session_id":SID,"iat":n,"exp":n+300})
}
fn sign(k: &EcdsaKeyPair, c: &Value, kid: &str) -> String {
    let h = B64.encode(json!({"typ":"JWT","alg":"ES256","kid":kid}).to_string());
    let p = B64.encode(c.to_string());
    let msg = format!("{h}.{p}");
    let sig = k.sign(&SystemRandom::new(), msg.as_bytes()).unwrap();
    format!("{msg}.{}", B64.encode(sig.as_ref()))
}
fn config() -> postgres::Config {
    let cfg: postgres::Config = std::env::var(URL).unwrap().parse().unwrap();
    assert_eq!(cfg.get_dbname(), Some("qwiz_geo_stand"));
    assert!(matches!(cfg.get_hosts(),[postgres::config::Host::Tcp(s)] if s=="127.0.0.1"));
    cfg
}
use qwiz_core::geo_http_stand::public_answer::{Error, PublicAnswer};

#[path = "public_answer/noise_lane.rs"]
mod noise_lane;
#[path = "public_answer/roulette_lane.rs"]
mod roulette_lane;
#[path = "public_answer/tug_lane.rs"]
mod tug_lane;
#[path = "public_answer/roulette_tug_lane.rs"]
mod roulette_tug_lane;
#[path = "public_answer/studio_lane.rs"]
mod studio_lane;

fn public_seed(db: &mut postgres::Client, question: &Value, users: &[&str]) -> (String,String) {
    let (room,generation)=public_seed_in_phase(db,question,users,"question");
    (room,generation.unwrap())
}

fn public_seed_in_phase(db:&mut postgres::Client, question:&Value, users:&[&str], phase:&str)
    ->(String,Option<String>) {
    public_seed_owned(db,question,users[0],users,phase)
}

fn public_seed_owned(db:&mut postgres::Client, question:&Value, owner:&str, users:&[&str], phase:&str)
    ->(String,Option<String>) {
    for user in std::iter::once(&owner).chain(users.iter()) {
        db.execute("INSERT INTO auth.users VALUES($1::text::uuid) ON CONFLICT DO NOTHING",&[user]).unwrap();
    }
    let row=db.query_one("WITH quiz AS (
      INSERT INTO public.org_next_quizzes(owner_id,title,questions)
      VALUES($1::text::uuid,'Fixture',jsonb_build_array($2::jsonb)) RETURNING id
    ) INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title,phase,question_index,ends_at,qwiz_question_generation)
      SELECT id,$1::text::uuid,upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),'Fixture',$3::text,
        CASE WHEN $3='lobby' THEN -1 ELSE 0 END,
        CASE WHEN $3<>'lobby' THEN clock_timestamp()+interval '60 seconds' END,
        CASE WHEN $3<>'lobby' THEN gen_random_uuid() END
      FROM quiz RETURNING id::text,qwiz_question_generation::text",&[&owner,question,&phase]).unwrap();
    let room: String=row.get(0);
    let generation: Option<String>=row.get(1);
    let team:String=db.query_one("INSERT INTO public.org_next_teams(room_id,position,name)
      VALUES($1::text::uuid,1,'Fixture') RETURNING id::text",&[&room]).unwrap().get(0);
    for user in users {
        db.execute("INSERT INTO public.org_next_players(room_id,user_id,team_id,name)
          VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,'Student')",&[&room,user,&team]).unwrap();
    }
    (room,generation)
}

fn fenced(mut p: Value,generation:&str)->Value {
    p["expected_question_generation"]=json!(generation);
    p["expected_question_index"]=json!(0);
    p
}
fn oracle_submit(db: &mut postgres::Client, room: &str, payload: &Value) -> Result<Value, postgres::Error> {
    let mut tx = db.transaction()?;
    tx.batch_execute("SET LOCAL ROLE authenticated")?;
    tx.query_one("SELECT set_config('request.jwt.claim.sub',$1,true)", &[&SUB])?;
    let result = tx.query_one("SELECT public.qwiz_submit_answer($1::text::uuid,$2)",
        &[&room, payload]).map(|row| row.get::<_, Value>(0));
    match result {
        Ok(value) => { tx.commit()?; Ok(value) }
        Err(error) => { tx.rollback()?; Err(error) }
    }
}

fn public_state(db:&mut postgres::Client,room:&str)->Value {
    db.query_one("SELECT jsonb_build_object('phase',r.phase,'score',t.score,'credits',coalesce((SELECT credits FROM public.qwiz_arcade_wallets WHERE (room_id,team_id)=(r.id,t.id)),0),
      'awards',(SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=r.id),
      'closed_runs',(SELECT count(*) FROM public.qwiz_question_runs WHERE room_id=r.id AND closed_at IS NOT NULL),
      'phase_events',(SELECT count(*) FROM public.qwiz_fixture_broadcasts WHERE topic='org-next-'||r.code AND event='phase'),
      'raw_receipts',(SELECT count(*) FROM public.org_next_answers WHERE room_id=r.id),
      'receipts',coalesce((SELECT jsonb_agg(jsonb_build_array(a.choice,a.correct,a.points,d.response) ORDER BY a.created_at,a.id)
        FROM public.org_next_answers a JOIN public.qwiz_answer_details d ON d.answer_id=a.id WHERE a.room_id=r.id),'[]'::jsonb))
      FROM public.org_next_rooms r JOIN public.org_next_teams t ON t.room_id=r.id
      WHERE r.id=$1::text::uuid",&[&room]).unwrap().get(0)
}

#[test]
#[ignore = "isolated loopback public schema fixture"]
fn public_uuid_answer_differential_and_atomic_rollback() {
    let mut db=config().connect(postgres::NoTls).unwrap();
    assert!(matches!(PublicAnswer::attach(&mut db),Err(Error::NotIsolated)));
    db.batch_execute(include_str!("fixtures/public_answer_schema.sql")).unwrap();
    db.batch_execute(include_str!("fixtures/public_secret_storage.sql")).unwrap();
    db.batch_execute(include_str!("fixtures/public_noise_storage.sql")).unwrap();
    db.batch_execute(include_str!("fixtures/public_roulette_storage.sql")).unwrap();
    db.batch_execute(include_str!("fixtures/public_tug_storage.sql")).unwrap();
    db.batch_execute(include_str!("fixtures/public_studio_storage.sql")).unwrap();
    if std::env::var("QWIZ_EDITOR_STUDIO_ONLY").as_deref()==Ok("1") {
        studio_lane::run(&mut db);
        return;
    }
    if std::env::var("QWIZ_EDITOR_ROULETTE_TUG_ONLY").as_deref()==Ok("1") {
        roulette_tug_lane::run(&mut db);
        return;
    }
    if std::env::var("QWIZ_EDITOR_TUG_ONLY").as_deref()==Ok("1") {
        tug_lane::run(&mut db);
        return;
    }
    if std::env::var("QWIZ_EDITOR_ROULETTE_ONLY").as_deref()==Ok("1") {
        roulette_lane::run(&mut db);
        return;
    }
    if std::env::var("QWIZ_EDITOR_NOISE_ONLY").as_deref()==Ok("1") {
        noise_lane::run(&mut db);
        return;
    }
    {
        let mut tx=db.transaction().unwrap();
        tx.batch_execute(include_str!("fixtures/public_secret_frame_contract.sql")).unwrap();
        tx.rollback().unwrap();
        println!("PUBLIC_SECRET_FRAME_CONTRACT active_player=1 shared_frame=1 private_score_hidden=1 frame_rank_queries=0 full_rank_queries=1");
    }
    let adapter=PublicAnswer::attach(&mut db).unwrap();
    let acl=db.query_one("SELECT has_function_privilege('anon','public.qwiz_submit_answer(uuid,jsonb)','EXECUTE'),has_function_privilege('authenticated','public.qwiz_submit_answer(uuid,jsonb)','EXECUTE'),has_table_privilege('authenticated','public.org_next_answers','INSERT')",&[]).unwrap();
    assert!(!acl.get::<_,bool>(0));assert!(acl.get::<_,bool>(1));assert!(!acl.get::<_,bool>(2));
    let k=key();
    let verifier=JwtVerifier::new(ISS,&keys(&k)).unwrap();
    let primary=verifier.verify(&sign(&k,&claims(),"stand-1")).unwrap();
    let mut c=claims();c["sub"]=json!(DEVICE);
    let linked=verifier.verify(&sign(&k,&c,"stand-1")).unwrap();
    let other="d4444444-4444-4444-8444-444444444444";
    let mut cases=Vec::new();
    for kind in ["single","boolean","flag","portrait","image","audio","video","map","poll"] {
        cases.push((json!({"kind":kind,"options":["A","B"],"correct":1}),json!({"index":1})));
    }
    cases.push((json!({"kind":"multi","options":["A","B","C"],"solution":{"correct_indices":[0,2]}}),json!({"indices":[2,0,2]})));
    for kind in ["order","sequence","match"] {
        cases.push((json!({"kind":kind,"options":["A","B"],"solution":{"order":["А","Б"],"matches":["А","Б"]}}),json!({"items":[" а ","Б"]})));
    }
    for kind in ["text","riddle","puzzle","blitz","date"] {
        cases.push((json!({"kind":kind,"solution":{"answer":"Ответ","alternatives":["Вариант"]}}),json!({"text":"  Вариант " })));
    }
    for kind in ["number","estimate"] {
        cases.push((json!({"kind":kind,"solution":{"answer":"1.25","tolerance":0.05}}),json!({"text":"1,30"})));
    }
    cases.push((json!({"kind":"hotspot","media_url":"https://example.invalid/image.png","solution":{"x":50,"y":50,"radius":2}}),json!({"x":52,"y":50})));
    for (q,p) in &cases {
        let (native,ng)=public_seed(&mut db,q,&[SUB]);
        let (legacy,lg)=public_seed(&mut db,q,&[SUB]);
        let ack=adapter.submit(&mut db,&primary,&native,&fenced(p.clone(),&ng)).unwrap();
        assert_eq!(ack,json!({"accepted":true}));
        let mut tx=db.transaction().unwrap();
        tx.batch_execute("SET LOCAL ROLE authenticated").unwrap();
        tx.query_one("SELECT set_config('request.jwt.claim.sub',$1,true)",&[&SUB]).unwrap();
        let reply:Value=tx.query_one("SELECT public.qwiz_submit_answer($1::text::uuid,$2)",&[&legacy,&fenced(p.clone(),&lg)]).unwrap().get(0);
        tx.commit().unwrap();
        assert_eq!(ack,reply);
        assert_eq!(public_state(&mut db,&native),public_state(&mut db,&legacy),"{}",q["kind"]);
    }


    // Historical number cards and clients used actual JSON numbers as well as
    // decimal strings. The original response JSON must remain unchanged.
    let numeric_cases = [
        (json!(41), json!(41), true, 10),
        (json!(1.25), json!("1,30"), false, 10),
        (json!("1,25"), json!(1.125), false, 0),
    ];
    for (target, submitted, legacy_unfenced, points) in numeric_cases {
        let q = json!({"kind":"number","solution":{"answer":target,"tolerance":0.05}});
        let (native, ng) = public_seed(&mut db, &q, &[SUB]);
        let (legacy, lg) = public_seed(&mut db, &q, &[SUB]);
        let payload = json!({"text":submitted});
        let np = if legacy_unfenced { payload.clone() } else { fenced(payload.clone(), &ng) };
        let lp = if legacy_unfenced { payload } else { fenced(payload, &lg) };
        let mut tx = db.transaction().unwrap();
        tx.batch_execute("SET LOCAL ROLE authenticated").unwrap();
        tx.query_one("SELECT set_config('request.jwt.claim.sub',$1,true)", &[&SUB]).unwrap();
        let reply: Value = tx.query_one("SELECT public.qwiz_submit_answer($1::text::uuid,$2)",
            &[&legacy, &lp]).unwrap().get(0);
        tx.commit().unwrap();
        assert_eq!(adapter.submit(&mut db, &primary, &native, &np), Ok(reply));
        let state = public_state(&mut db, &native);
        assert_eq!(state, public_state(&mut db, &legacy));
        assert_eq!(state["score"], points);
    }

    let q = json!({"kind":"estimate","solution":{"answer":"10"}});
    let (native, ng) = public_seed(&mut db, &q, &[SUB]);
    let (legacy, lg) = public_seed(&mut db, &q, &[SUB]);
    let baseline = public_state(&mut db, &native);
    for invalid in [json!({"text":"1e1"}), json!({"text":true}),
        json!({"text":null}), json!({"text":" 10 "}),
        json!({"text":"10","extra":"A".repeat(4600)})] {
        let mut tx = db.transaction().unwrap();
        tx.batch_execute("SET LOCAL ROLE authenticated").unwrap();
        tx.query_one("SELECT set_config('request.jwt.claim.sub',$1,true)", &[&SUB]).unwrap();
        assert!(tx.query_one("SELECT public.qwiz_submit_answer($1::text::uuid,$2)",
            &[&legacy, &fenced(invalid.clone(), &lg)]).is_err());
        tx.rollback().unwrap();
        assert_eq!(adapter.submit(&mut db, &primary, &native, &fenced(invalid, &ng)), Err(Error::Invalid));
        assert_eq!(public_state(&mut db, &native), baseline);
        assert_eq!(public_state(&mut db, &legacy), baseline);
    }
    println!("PUBLIC_ANSWER_NUMERIC_COMPAT accepted_shapes=3 rejected_shapes=5");

    let (mapped, mg) = public_seed(&mut db, &cases[0].0, &[SUB, other]);
    let mp = fenced(json!({"index":1}), &mg);
    db.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
        SELECT room_id,id,$2::text::uuid FROM public.org_next_players
        WHERE room_id=$1::text::uuid AND user_id=$3::text::uuid", &[&mapped,&SUB,&other]).unwrap();
    let unmapped = public_state(&mut db,&mapped);
    assert_eq!(adapter.submit(&mut db,&primary,&mapped,&mp),Err(Error::Denied));
    assert_eq!(public_state(&mut db,&mapped),unmapped);
    db.execute("UPDATE public.qwiz_player_device_access d SET player_id=p.id
        FROM public.org_next_players p WHERE d.room_id=$1::text::uuid
          AND p.room_id=d.room_id AND p.user_id=d.user_id", &[&mapped]).unwrap();
    assert_eq!(adapter.submit(&mut db,&primary,&mapped,&mp),Ok(json!({"accepted":true})));
    assert_eq!(public_state(&mut db,&mapped)["raw_receipts"],1);
    println!("PUBLIC_ANSWER_IDENTITY_INDEX overlap_deduplicated=1 ambiguous_rejected=1");


    // Exercise both sides of the real clock gates without wall-clock sleeps.
    // Once unlocked, ordinary/flag/fog reveals; cinema wait has no deadline
    // and may persist a receipt but must not advance the phase.
    for (mode, kind, rejected, phase) in [
        ("flag-memory", "flag", Error::FlagLocked, "result"),
        ("time-fog", "single", Error::TimeFog, "result"),
        ("cinema-wait", "video", Error::Closed, "question"),
    ] {
        let mut q = json!({"kind":kind,"options":["A","B"],"correct":1,"duration":60});
        if mode == "flag-memory" {
            q["flag_memory"] = json!({"seconds":20});
        }
        let (native, ng) = public_seed(&mut db, &q, &[SUB]);
        let (legacy, lg) = public_seed(&mut db, &q, &[SUB]);
        let np = fenced(json!({"index":1}), &ng);
        let lp = fenced(json!({"index":1}), &lg);
        let configure = |db: &mut postgres::Client, room: &str, allowed: bool| {
            let time = match (mode, allowed) {
                ("time-fog", false) => 10,
                ("time-fog", true) => 60,
                ("flag-memory", false) => 60,
                ("flag-memory", true) => 15,
                ("cinema-wait", false) => -20,
                ("cinema-wait", true) => 60,
                _ => unreachable!(),
            };
            if mode == "cinema-wait" {
                db.execute("UPDATE public.org_next_rooms SET ends_at=NULL,cinema_mode='waiting',
                    cinema_wait_until=clock_timestamp()+make_interval(secs=>$2::int)
                    WHERE id=$1::text::uuid", &[&room, &time]).unwrap();
            } else {
                db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()+make_interval(secs=>$2::int)
                    WHERE id=$1::text::uuid", &[&room, &time]).unwrap();
            }
        };
        for room in [&native, &legacy] {
            if mode == "time-fog" {
                db.execute("INSERT INTO public.qwiz_round_boosts(room_id,card_position,team_id,choice,
                    round_index,applied_at,first_question)
                    SELECT room_id,0,id,'time_fog',0,clock_timestamp(),0 FROM public.org_next_teams
                    WHERE room_id=$1::text::uuid", &[room]).unwrap();
            }
            configure(&mut db, room, false);
        }
        let baseline = public_state(&mut db, &native);
        assert!(oracle_submit(&mut db, &legacy, &lp).is_err(), "{mode}");
        assert_eq!(adapter.submit(&mut db, &primary, &native, &np), Err(rejected), "{mode}");
        assert_eq!(public_state(&mut db, &native), baseline, "{mode}");
        assert_eq!(public_state(&mut db, &legacy), baseline, "{mode}");
        for room in [&native, &legacy] {
            configure(&mut db, room, true);
        }
        let reply = oracle_submit(&mut db, &legacy, &lp).unwrap();
        assert_eq!(adapter.submit(&mut db, &primary, &native, &np), Ok(reply), "{mode}");
        let state = public_state(&mut db, &native);
        assert_eq!(state, public_state(&mut db, &legacy), "{mode}");
        assert_eq!(state["phase"], phase);
        assert_eq!(state["score"], 10);
        assert_eq!(state["raw_receipts"], 1);
    }
    println!("PUBLIC_ANSWER_CLOCK_COMPAT rejected_without_writes=3 accepted=3 cinema_wait_stays_open=1");

    let (room,g)=public_seed(&mut db,&cases[0].0,&[SUB,other]);
    let p=fenced(json!({"index":1}),&g);
    assert_eq!(adapter.submit(&mut db,&linked,&room,&p),Err(Error::Denied));
    db.execute("INSERT INTO auth.users VALUES($1::text::uuid) ON CONFLICT DO NOTHING",&[&DEVICE]).unwrap();
    db.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
       SELECT room_id,id,$2::text::uuid FROM public.org_next_players WHERE room_id=$1::text::uuid AND user_id=$3::text::uuid",&[&room,&DEVICE,&SUB]).unwrap();
    assert_eq!(adapter.submit(&mut db,&primary,&room,&fenced(json!({"index":1}),SID)),Err(Error::Stale));
    assert_eq!(adapter.submit(&mut db,&linked,&room,&p).unwrap(),json!({"accepted":true}));
    assert_eq!(adapter.submit(&mut db,&primary,&room,&p),Err(Error::Duplicate));
    let before=public_state(&mut db,&room);
    assert_eq!(before["phase"],"question");
    assert_eq!(before["score"],10);
    c["sub"]=json!(other);
    let last=verifier.verify(&sign(&k,&c,"stand-1")).unwrap();
    db.execute("UPDATE public.org_next_teams SET score=2147483647 WHERE room_id=$1::text::uuid",&[&room]).unwrap();
    let overflow=public_state(&mut db,&room);
    assert_eq!(adapter.submit(&mut db,&last,&room,&p),Err(Error::Database));
    assert_eq!(public_state(&mut db,&room),overflow);
    db.execute("UPDATE public.org_next_teams SET score=10 WHERE room_id=$1::text::uuid",&[&room]).unwrap();
    assert_eq!(adapter.submit(&mut db,&last,&room,&p).unwrap(),json!({"accepted":true}));
    let after=public_state(&mut db,&room);
    assert_eq!(after["phase"],"result");
    assert_eq!(after["score"],20);
    assert_eq!(after["receipts"].as_array().unwrap().len(),2);
    assert_eq!(after["raw_receipts"],2);
    // Verify eligibility gates against the actual helper rather than synthetic roster flags.
    let (gate,gg)=public_seed(&mut db,&cases[0].0,&[SUB,other]);
    let gp=fenced(json!({"index":1}),&gg);
    db.execute("UPDATE public.org_next_players SET entry_question=1 WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",&[&gate,&SUB]).unwrap();
    assert_eq!(adapter.submit(&mut db,&primary,&gate,&gp),Err(Error::Ineligible));
    db.execute("UPDATE public.org_next_players SET entry_question=0 WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",&[&gate,&SUB]).unwrap();
    db.execute("INSERT INTO public.qwiz_room_pauses(room_id) VALUES($1::text::uuid)",&[&gate]).unwrap();
    assert_eq!(adapter.submit(&mut db,&primary,&gate,&gp),Err(Error::Closed));
    db.execute("DELETE FROM public.qwiz_room_pauses WHERE room_id=$1::text::uuid",&[&gate]).unwrap();
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",&[&gate]).unwrap();
    assert_eq!(adapter.submit(&mut db,&primary,&gate,&gp),Err(Error::Closed));
    assert_eq!(public_state(&mut db,&gate)["raw_receipts"],0);
    let mut capped_q=cases[0].0.clone();capped_q["round_index"]=json!(0);
    let (cap,cg)=public_seed(&mut db,&capped_q,&[SUB,other]);
    let cp=fenced(json!({"index":1}),&cg);
    db.execute(r#"INSERT INTO public.qwiz_room_builds(room_id,timeline) VALUES($1::text::uuid,'[{"settings":{"team_cap":1,"player_cap":1}}]'::jsonb)"#,&[&cap]).unwrap();
    db.execute("UPDATE public.org_next_teams SET position=2 WHERE room_id=$1::text::uuid",&[&cap]).unwrap();
    assert_eq!(adapter.submit(&mut db,&primary,&cap,&cp),Err(Error::Ineligible));
    db.execute("UPDATE public.org_next_teams SET position=1 WHERE room_id=$1::text::uuid",&[&cap]).unwrap();
    db.execute("UPDATE public.org_next_players SET joined_at='2026-01-01' WHERE room_id=$1::text::uuid",&[&cap]).unwrap();
    let first:String=db.query_one("SELECT user_id::text FROM public.org_next_players WHERE room_id=$1::text::uuid ORDER BY joined_at,id LIMIT 1",&[&cap]).unwrap().get(0);
    let (eligible,excluded)=if first==SUB{(&primary,&last)}else{(&last,&primary)};
    assert_eq!(adapter.submit(&mut db,excluded,&cap,&cp),Err(Error::Ineligible));
    db.execute("INSERT INTO public.qwiz_roulette_rounds VALUES($1::text::uuid,0)",&[&cap]).unwrap();
    db.execute("INSERT INTO public.qwiz_roulette_picks(room_id,card_position,player_id,slot,skip_card)
      SELECT room_id,0,id,1,0 FROM public.org_next_players WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",&[&cap,&first]).unwrap();
    assert_eq!(adapter.submit(&mut db,eligible,&cap,&cp),Err(Error::Ineligible));
    db.execute("DELETE FROM public.qwiz_roulette_picks WHERE room_id=$1::text::uuid",&[&cap]).unwrap();
    assert_eq!(adapter.submit(&mut db,eligible,&cap,&cp).unwrap(),json!({"accepted":true}));
    assert_eq!(public_state(&mut db,&cap)["phase"],"result");
    // Actual AFTER INSERT milestone, wallet, run close and broadcast all roll
    // back if the third correct answer fails to apply its ordinary score.
    let (milestone,_)=public_seed(&mut db,&cases[0].0,&[SUB]);
    db.execute("UPDATE public.org_next_quizzes SET questions=jsonb_build_array($2::jsonb,$2::jsonb,$2::jsonb) WHERE id=(SELECT quiz_id FROM public.org_next_rooms WHERE id=$1::text::uuid)",&[&milestone,&cases[0].0]).unwrap();
    let mg:String=db.query_one("UPDATE public.org_next_rooms SET question_index=2 WHERE id=$1::text::uuid RETURNING qwiz_question_generation::text",&[&milestone]).unwrap().get(0);
    for prev in 0i32..2 {
        db.execute("WITH a AS (INSERT INTO public.org_next_answers(room_id,player_id,question_index,choice,correct,points)
          SELECT room_id,id,$2,1,true,10 FROM public.org_next_players WHERE room_id=$1::text::uuid RETURNING id)
          INSERT INTO public.qwiz_answer_details SELECT id,'{}'::jsonb FROM a",&[&milestone,&prev]).unwrap();
    }
    let mut mp=fenced(json!({"index":1}),&mg);mp["expected_question_index"]=json!(2);
    db.execute("UPDATE public.org_next_teams SET score=2147483647 WHERE room_id=$1::text::uuid",&[&milestone]).unwrap();
    let pre=public_state(&mut db,&milestone);
    assert_eq!(pre["credits"],0);
    assert_eq!(adapter.submit(&mut db,&primary,&milestone,&mp),Err(Error::Database));
    assert_eq!(public_state(&mut db,&milestone),pre);
    db.execute("UPDATE public.org_next_teams SET score=20 WHERE room_id=$1::text::uuid",&[&milestone]).unwrap();
    assert_eq!(adapter.submit(&mut db,&primary,&milestone,&mp).unwrap(),json!({"accepted":true}));
    let post=public_state(&mut db,&milestone);
    assert_eq!(post["score"],30);
    assert_eq!(post["credits"],10);
    assert_eq!(post["awards"],1);
    assert_eq!(post["closed_runs"],1);
    assert_eq!(post["phase_events"].as_i64().unwrap(),pre["phase_events"].as_i64().unwrap()+1);
    assert_eq!(post["raw_receipts"],3);
    // One simultaneous batch of 100 signed submissions through eight
    // independent PG connections. This measures the new adapter, not HTTP.
    let ids=(0..100).map(|i|format!("e0000000-0000-4000-8000-{:012x}",i+1)).collect::<Vec<_>>();
    let users=ids[..80].iter().map(String::as_str).collect::<Vec<_>>();
    let (burst,bg)=public_seed(&mut db,&cases[0].0,&users);
    let bp=fenced(json!({"index":1}),&bg);
    for i in 0..20 {
        db.execute("INSERT INTO auth.users VALUES($1::text::uuid)",&[&ids[80+i]]).unwrap();
        db.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
          SELECT room_id,id,$3::text::uuid FROM public.org_next_players WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",&[&burst,&ids[i],&ids[80+i]]).unwrap();
    }
    let tokens=ids.iter().map(|id|{let mut c=claims();c["sub"]=json!(id);sign(&k,&c,"stand-1")}).collect::<Vec<_>>();
    let jwks=keys(&k);
    let (jobs,recv)=std::sync::mpsc::channel();
    for token in tokens {jobs.send(token).unwrap();}
    drop(jobs);
    let recv=std::sync::Mutex::new(recv);
    let (done,results)=std::sync::mpsc::channel();
    let barrier=std::sync::Barrier::new(9);
    let mut workers=Vec::new();
    for _ in 0..8 {
        let mut connection=config().connect(postgres::NoTls).unwrap();
        let a=PublicAnswer::attach(&mut connection).unwrap();
        let v=JwtVerifier::new(ISS,&jwks).unwrap();
        workers.push((connection,a,v));
    }
    let started=std::sync::OnceLock::<std::time::Instant>::new();
    std::thread::scope(|scope|{
        for (mut connection,a,v) in workers {
            let tx=done.clone();let recv=&recv;let barrier=&barrier;
            let burst=&burst;let bp=&bp;let started=&started;
            scope.spawn(move||{
                // Initialize before taking tasks. No retries.
                barrier.wait();
                loop {
                    let token=match recv.lock().unwrap().recv(){Ok(t)=>t,Err(_)=>break};
                    let who=v.verify(&token).unwrap();
                    let result=a.submit(&mut connection,&who,burst,bp);
                    tx.send((result,started.get().unwrap().elapsed().as_micros())).unwrap();
                }
            });
        }
        started.set(std::time::Instant::now()).unwrap();
        barrier.wait();
    });
    drop(done);
    let mut times=Vec::new();let mut accepted=0;let mut duplicate=0;let mut closed=0;
    for (r,elapsed) in results {
        times.push(elapsed);
        match r {
            Ok(v)=>{assert_eq!(v,json!({"accepted":true}));accepted+=1;},
            Err(Error::Duplicate)=>duplicate+=1,
            Err(Error::Closed)=>closed+=1,
            Err(e)=>panic!("unexpected public answer burst error {e:?}"),
        }
    }
    times.sort_unstable();
    assert_eq!(times.len(),100);assert_eq!(accepted,80);assert_eq!(duplicate+closed,20);
    let bs=public_state(&mut db,&burst);
    assert_eq!(bs["score"],800);assert_eq!(bs["raw_receipts"],80);
    assert_eq!(bs["receipts"].as_array().unwrap().len(),80);
    assert_eq!(bs["phase"],"result");assert_eq!(bs["phase_events"],1);
    println!("PUBLIC_ANSWER_BATCH count=100 accepted={accepted} duplicate={duplicate} closed={closed} workers=8 p95_us={} max_us={}",times[94],times[99]);
    println!("PUBLIC_ANSWER_GATE parity_cases={} linked_duplicate=1 atomic_overflow=1 milestone_rollback=1 final_reveal=1",cases.len());
    test_http_public_answers(&mut db, &k, &ids);
    noise_lane::run(&mut db);
    roulette_lane::run(&mut db);
    tug_lane::run(&mut db);
    roulette_tug_lane::run(&mut db);
    studio_lane::run(&mut db);
}

fn http_rpc(address: std::net::SocketAddr, token: Option<&str>, room: &str, payload: &Value) -> (u16, Value) {
    http_post(address,token,"qwiz_submit_answer",&json!({"p_room":room,"p_payload":payload}))
}

fn http_post(address:std::net::SocketAddr,token:Option<&str>,method:&str,data:&Value)->(u16,Value) {
    let (status,value,_)=http_post_headers(address,token,method,data,&[]);
    (status,value)
}

fn http_post_headers(address:std::net::SocketAddr,token:Option<&str>,method:&str,data:&Value,extra:&[(&str,&str)])
    ->(u16,Value,String) {
    use std::{io::{Read, Write}, net::TcpStream, time::Duration};
    let body = data.to_string();
    let authorization = token.map(|token| format!("Authorization: Bearer {token}\r\n")).unwrap_or_default();
    let mut socket = TcpStream::connect_timeout(&address, Duration::from_secs(8)).unwrap();
    socket.set_read_timeout(Some(Duration::from_secs(12))).unwrap();
    write!(socket, "POST /rest/v1/rpc/{method} HTTP/1.1\r\nHost: {address}\r\n{authorization}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n", body.len()).unwrap();
    for (name,value) in extra {write!(socket,"{name}: {value}\r\n").unwrap();}
    write!(socket,"\r\n{body}").unwrap();
    let mut raw = String::new();
    socket.read_to_string(&mut raw).unwrap();
    let (headers, body) = raw.split_once("\r\n\r\n").unwrap();
    assert!(headers.lines().any(|line| line.eq_ignore_ascii_case("cache-control: no-store")));
    let status = headers.split_ascii_whitespace().nth(1).unwrap().parse().unwrap();
    (status, serde_json::from_str(body).unwrap(),headers.to_owned())
}

use qwiz_core::geo_http_stand::public_answer_http::{AnswerProfile, AnswerSample};

type TestServer = (std::net::SocketAddr, tokio::sync::oneshot::Sender<()>, std::thread::JoinHandle<()>, AnswerProfile);

fn start_answer_http(cfg: postgres::Config, key_cache: std::sync::Arc<qwiz_core::geo_http_stand::KeyCache>, oracle: bool, workers: usize) -> TestServer {
    start_answer_http_mode(cfg,key_cache,oracle,workers,false)
}
fn start_answer_http_mode(cfg: postgres::Config, key_cache: std::sync::Arc<qwiz_core::geo_http_stand::KeyCache>, oracle: bool, workers: usize,realtime:bool) -> TestServer {
    use qwiz_core::geo_http_stand::public_answer_http;
    use std::{sync::mpsc, thread, time::Duration};
    let profile=AnswerProfile::default();
    let samples=profile.clone();
    let (address_tx, address_rx) = mpsc::channel();
    let (stop, stop_rx) = tokio::sync::oneshot::channel::<()>();
    let service = thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
            let bound=if realtime{public_answer_http::bind_realtime(key_cache,cfg,0,workers).await}
                else{public_answer_http::bind_profiled(key_cache,cfg,0,workers,oracle,samples).await}.unwrap();
            address_tx.send(bound.address().unwrap()).unwrap();
            bound.serve(async { let _ = stop_rx.await; }).await.unwrap();
        });
    });
    let address = address_rx.recv_timeout(Duration::from_secs(15)).unwrap();
    assert!(address.ip().is_loopback());
    (address,stop,service,profile)
}

fn test_http_public_answers(db: &mut postgres::Client, k: &EcdsaKeyPair, users: &[String]) {
    use qwiz_core::geo_http_stand::KeyCache;
    use std::{sync::Arc, time::Duration};
    let mut cfg = config();
    cfg.user("qwiz_fixture_answer_runtime").password("rust-answer-fixture-only")
        .application_name("qwiz-ci-answer-worker");
    let mut restricted = cfg.connect(postgres::NoTls).unwrap();
    let role = restricted.query_one("SELECT current_user::text,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",&[]).unwrap();
    assert_eq!(role.get::<_,String>(0),"qwiz_fixture_answer_runtime");
    assert!(!role.get::<_,bool>(1) && !role.get::<_,bool>(2));
    // Check ACLs without performing any write, even if a future grant regresses.
    let rights = restricted.query_one("SELECT
        has_table_privilege(current_user,(SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='auth' AND c.relname='sessions'),'SELECT'),
        has_any_column_privilege(current_user,'public.org_next_rooms','UPDATE'),
        has_table_privilege(current_user,'public.org_next_answers','DELETE'),
        has_function_privilege(current_user,'public.qwiz_advance_room(uuid,text)','EXECUTE'),
        has_function_privilege('authenticated','public.qwiz_fixture_answer_session_valid(uuid,uuid,timestamptz)','EXECUTE'),
        has_function_privilege('anon','public.qwiz_fixture_answer_session_valid(uuid,uuid,timestamptz)','EXECUTE')", &[]).unwrap();
    for index in 0usize..6 { assert!(!rights.get::<_,bool>(index), "unexpected fixture privilege {index}"); }
    drop(restricted);
    let snapshot = json!({"issuer":ISS,"fetched_at":now(),"jwks":serde_json::from_str::<Value>(&keys(k)).unwrap()});
    let key_cache = Arc::new(KeyCache::new(ISS, &snapshot.to_string(), Duration::from_secs(300)).unwrap());
    let (address,stop,service,rust_profile) = start_answer_http(cfg.clone(), key_cache.clone(), false,4);
    let q = json!({"kind":"single","options":["A","B"],"correct":1});
    let last = users[0].as_str();
    let outsider = users[1].as_str();
    let (room, generation) = public_seed(db, &q, &[SUB,last]);
    let p = fenced(json!({"index":1}), &generation);
    let insert = |db: &mut postgres::Client, sid: &str, sub: &str| {
        db.execute("INSERT INTO auth.sessions(id,user_id,not_after)
            VALUES($1::text::uuid,$2::text::uuid,clock_timestamp()+interval '10 minutes')", &[&sid,&sub]).unwrap();
    };
    let token = |sid: &str, sub: &str, expires: Option<u64>| {
        let mut c = claims();
        c["session_id"] = json!(sid);
        c["sub"] = json!(sub);
        if let Some(exp) = expires { c["exp"] = json!(exp); }
        sign(k, &c, "stand-1")
    };
    let request = |auth: Option<&str>, payload: &Value| http_rpc(address, auth, &room, payload);
    let initial = public_state(db, &room);
    let first = token(SID,SUB,None);
    assert_eq!(request(None,&p), (401,json!({"error":"invalid_session"})));
    assert_eq!(request(Some(&first),&p), (401,json!({"error":"invalid_session"})));
    insert(db,SID,SUB);
    let expired = token(SID,SUB,Some(now()-120));
    assert_eq!(request(Some(&expired),&p), (401,json!({"error":"invalid_session"})));
    db.execute("UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 minute'
        WHERE id=$1::text::uuid", &[&SID]).unwrap();
    assert_eq!(request(Some(&first),&p), (401,json!({"error":"invalid_session"})));
    db.execute("UPDATE auth.sessions SET not_after=NULL WHERE id=$1::text::uuid", &[&SID]).unwrap();
    assert_eq!(request(Some(&token(SID,last,None)),&p), (401,json!({"error":"invalid_session"})));
    let outsider_sid = "75555555-5555-4555-8555-555555555555";
    insert(db,outsider_sid,outsider);
    assert_eq!(request(Some(&token(outsider_sid,outsider,None)),&p), (403,json!({"error":"forbidden"})));
    assert_eq!(public_state(db,&room), initial);

    // Block the Rust transaction on the room and publish a new generation
    // while it waits: an older statement snapshot must not accept the answer.
    let mut observer = config().connect(postgres::NoTls).unwrap();
    let mut control = db.transaction().unwrap();
    let fresh: String = control.query_one("UPDATE public.org_next_rooms
        SET qwiz_question_generation=gen_random_uuid() WHERE id=$1::text::uuid
        RETURNING qwiz_question_generation::text", &[&room]).unwrap().get(0);
    std::thread::scope(|scope| {
        let reply = scope.spawn(|| request(Some(&first),&p));
        let end = std::time::Instant::now() + Duration::from_secs(2);
        let mut blocked = false;
        while std::time::Instant::now()<end {
            blocked=observer.query_one("SELECT EXISTS(SELECT FROM pg_stat_activity
                WHERE application_name='qwiz-ci-answer-worker' AND wait_event_type='Lock'
                  AND query LIKE '%qwiz_fixture_answer_context%')", &[]).unwrap().get(0);
            if blocked { break; }
            std::thread::sleep(Duration::from_millis(10));
        }
        control.commit().unwrap();
        assert!(blocked,"request never reached PostgreSQL room lock");
        assert_eq!(reply.join().unwrap(),(409,json!({"error":"stale_question"})));
    });
    assert_eq!(public_state(db,&room),initial);
    println!("PUBLIC_ANSWER_HTTP_LOCK_FRESH observed_wait=1 stale_after_commit=1");
    let p=fenced(json!({"index":1}),&fresh);
    assert_eq!(request(Some(&first),&p), (200,json!({"accepted":true})));
    let accepted = public_state(db,&room);
    assert_eq!(accepted["raw_receipts"],1);
    assert_eq!(accepted["phase"],"question");
    db.execute("DELETE FROM auth.sessions WHERE id=$1::text::uuid", &[&SID]).unwrap();
    assert_eq!(request(Some(&first),&p), (401,json!({"error":"invalid_session"})));
    let renewed_sid = "76666666-6666-4666-8666-666666666666";
    insert(db,renewed_sid,SUB);
    assert_eq!(request(Some(&token(renewed_sid,SUB,None)),&p), (409,json!({"error":"answer_already_accepted"})));
    assert_eq!(public_state(db,&room), accepted);

    let last_sid = "77777777-7777-4777-8777-777777777777";
    insert(db,last_sid,last);
    let last_token = token(last_sid,last,None);
    db.execute("UPDATE public.org_next_teams SET score=2147483647 WHERE room_id=$1::text::uuid", &[&room]).unwrap();
    let overflow = public_state(db,&room);
    assert_eq!(request(Some(&last_token),&p), (503,json!({"error":"stand_unavailable"})));
    assert_eq!(public_state(db,&room), overflow);
    db.execute("UPDATE public.org_next_teams SET score=10 WHERE room_id=$1::text::uuid", &[&room]).unwrap();
    assert_eq!(request(Some(&last_token),&p), (200,json!({"accepted":true})));
    let final_state = public_state(db,&room);
    assert_eq!(final_state["phase"],"result");
    assert_eq!(final_state["raw_receipts"],2);
    assert_eq!(final_state["score"],20);
    assert_eq!(final_state["phase_events"],1);
    println!("PUBLIC_ANSWER_HTTP_SESSION restricted_login=1 forbidden_privileges=6 logout_delete=1 session_expiry=1 nullable_expiry=1 reauth_no_duplicate=1 wrong_subject=1 foreign_room=1 atomic_overflow=1 single_reveal=1");

    let roster = users[..80].iter().map(String::as_str).collect::<Vec<_>>();
    let (bulk_room, bulk_generation) = public_seed(db, &q, &roster);
    for i in 0..20 {
        db.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
            SELECT room_id,id,$3::text::uuid FROM public.org_next_players
            WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",
            &[&bulk_room,&users[i],&users[80+i]]).unwrap();
    }
    let tokens = users.iter().enumerate().map(|(i,sub)| {
        let sid = format!("90000000-0000-4000-8000-{:012x}", i+1);
        insert(db,&sid,sub);
        token(&sid,sub,None)
    }).collect::<Vec<_>>();
    let sent = fenced(json!({"index":1}),&bulk_generation);
    let (elapsed,accepted,already) = http_answer_burst(address,&bulk_room,&sent,&tokens);
    let state = public_state(db,&bulk_room);
    assert_eq!(state["raw_receipts"],80);
    assert_eq!(state["score"],800);
    assert_eq!(state["phase"],"result");
    assert_eq!(state["phase_events"],1);
    println!("PUBLIC_ANSWER_HTTP_BURST count=100 accepted={accepted} already={already} workers=4 p95_us={} max_us={}",elapsed[94],elapsed[99]);
    // Run paired, alternating waves across successive questions in two isolated
    // rooms. Same HTTP parsing, JWT verifier, queue, fixtures and worker count.
    let mut oracle_cfg = config();
    oracle_cfg.user("qwiz_fixture_answer_oracle").password("rust-oracle-fixture-only");
    rust_profile.drain();
    let (oracle_addr, oracle_stop, oracle_thread,sql_profile) = start_answer_http(oracle_cfg,key_cache.clone(),true,4);
    let (rust_two_addr,rust_two_stop,rust_two_thread,rust_two_profile)=start_answer_http(cfg.clone(),key_cache.clone(),false,2);
    let mut paired = Vec::new();
    for _ in 0..3 {
        let (r,_) = public_seed(db,&q,&roster);
        db.execute("UPDATE public.org_next_quizzes SET questions=jsonb_build_array($2::jsonb,$2::jsonb,$2::jsonb,$2::jsonb,$2::jsonb,$2::jsonb)
            WHERE id=(SELECT quiz_id FROM public.org_next_rooms WHERE id=$1::text::uuid)", &[&r,&q]).unwrap();
        for i in 0..20 {
            db.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
                SELECT room_id,id,$3::text::uuid FROM public.org_next_players
                WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",
                &[&r,&users[i],&users[80+i]]).unwrap();
        }
        paired.push(r);
    }
    let observer = "d4444444-4444-4444-8444-444444444444";
    let observer_sid = "78888888-8888-4888-8888-888888888888";
    // Distinct valid identities absent from both paired rosters. This does
    // not claim presenter or projector read coverage.
    insert(db,observer_sid,observer);
    let non_players = [token(renewed_sid,SUB,None),token(observer_sid,observer,None)];
    let engines = [address,rust_two_addr,oracle_addr];
    let labels=["rust4","rust2","sql4"];
    let mut timings = [Vec::new(),Vec::new(),Vec::new()];
    let mut previous = Vec::new();
    // Every engine appears equally often in each ordinal position so runner
    // warm-up or first-request scheduling is not credited to one pool.
    let orders=[[0,1,2],[1,2,0],[2,0,1],[0,2,1],[2,1,0],[1,0,2]];
    for (offset,order) in orders.into_iter().enumerate() {
        let question=offset as i32;
        let mut next = vec![Value::Null;3];
        for engine in order {
            let r = &paired[engine];
            let generation: String = db.query_one("UPDATE public.org_next_rooms SET phase='question',question_index=$2,
              ends_at=clock_timestamp()+interval '60 seconds',qwiz_question_generation=gen_random_uuid()
              WHERE id=$1::text::uuid RETURNING qwiz_question_generation::text", &[&r,&question]).unwrap().get(0);
            let mut answer = fenced(json!({"index":1}),&generation);
            answer["expected_question_index"] = json!(question);
            for spectator in &non_players {
                assert_eq!(http_rpc(engines[engine],Some(spectator),r,&answer),(403,json!({"error":"forbidden"})));
            }
            if question>0 {
                assert_eq!(http_rpc(engines[engine],Some(&tokens[0]),r,&previous[engine]),(409,json!({"error":"stale_question"})));
            }
            let (times,_,_) = http_answer_burst(engines[engine],r,&answer,&tokens);
            println!("PUBLIC_ANSWER_HTTP_POOL_WAVE question={question} engine={} p95_us={}",labels[engine],times[94]);
            timings[engine].extend(times);
            next[engine] = answer;
        }
        previous = next;
        let rust = public_state(db,&paired[0]);
        let rust_two = public_state(db,&paired[1]);
        let sql = public_state(db,&paired[2]);
        assert_eq!(rust,rust_two,"pool parity at question {question}");
        assert_eq!(rust,sql,"SQL parity at question {question}");
        assert_eq!(rust["raw_receipts"],(question+1)*80);
        assert_eq!(rust["score"],(question+1)*800);
    }
    for (label,samples) in labels.into_iter().zip(&mut timings) {
        samples.sort_unstable();
        assert_eq!(samples.len(),600);
        println!("PUBLIC_ANSWER_HTTP_POOL engine={label} requests=600 p50_us={} p95_us={} exact_states=6",
            samples[299],samples[569]);
    }
    report_answer_profile("rust4",&rust_profile.drain(),480);
    report_answer_profile("rust2",&rust_two_profile.drain(),480);
    report_answer_profile("sql4",&sql_profile.drain(),480);
    // Repeat with two rooms sharing the same worker queue. Adding a second
    // room must not starve it when the first consumes its write lock.
    let mut rooms = Vec::new();
    for _ in 0..3 {
        let mut per_pool = Vec::new();
        for group in 0..2 {
            let from=group*40;
            let (r,_)=public_seed(db,&q,&roster[from..from+40]);
            db.execute("UPDATE public.org_next_quizzes SET questions=jsonb_build_array($2::jsonb,$2::jsonb,$2::jsonb)
                 WHERE id=(SELECT quiz_id FROM public.org_next_rooms WHERE id=$1::text::uuid)", &[&r,&q]).unwrap();
            for linked in 0..10 {
                db.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
                    SELECT room_id,id,$3::text::uuid FROM public.org_next_players
                    WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",
                    &[&r,&users[from+linked],&users[80+group*10+linked]]).unwrap();
            }
            per_pool.push(r);
        }
        rooms.push(per_pool);
    }
    let tokens_per_room=(0..2).map(|group|tokens[group*40..group*40+40].iter()
        .chain(&tokens[80+group*10..90+group*10]).cloned().collect::<Vec<_>>()).collect::<Vec<_>>();
    let mut room_times=[[Vec::new(),Vec::new()],[Vec::new(),Vec::new()],[Vec::new(),Vec::new()]];
    for (offset, order) in [[0,1,2],[1,2,0],[2,0,1]].into_iter().enumerate() {
        let question=offset as i32;
        for engine in order {
            let mut payloads = Vec::new();
            for room in &rooms[engine] {
                let generation: String = db.query_one("UPDATE public.org_next_rooms SET phase='question',question_index=$2,
                    ends_at=clock_timestamp()+interval '60 seconds',qwiz_question_generation=gen_random_uuid()
                    WHERE id=$1::text::uuid RETURNING qwiz_question_generation::text", &[&room,&question]).unwrap().get(0);
                let mut payload=fenced(json!({"index":1}),&generation);
                payload["expected_question_index"]=json!(question);
                payloads.push(payload);
            }
            let batches=(0..2).map(|g|(rooms[engine][g].as_str(),&payloads[g],tokens_per_room[g].as_slice())).collect::<Vec<_>>();
            let replies = http_answer_batches(engines[engine],&batches);
            for (group, (times,accepted,already)) in replies.into_iter().enumerate() {
                assert_eq!((times.len(),accepted,already),(50,40,10));
                room_times[engine][group].extend(times);
            }
        }
        for group in 0..2 {
            let baseline=public_state(db,&rooms[2][group]);
            assert_eq!(baseline["raw_receipts"],(question+1)*40);
            assert_eq!(baseline["score"],(question+1)*400);
            for pair in rooms.iter().take(2) {
                assert_eq!(public_state(db,&pair[group]),baseline,"shared-pool room {group} question {question}");
            }
        }
    }
    for (label, times) in labels.into_iter().zip(&mut room_times) {
        times[0].sort_unstable();
        times[1].sort_unstable();
        let mut merged=times[0].iter().chain(&times[1]).copied().collect::<Vec<_>>();
        merged.sort_unstable();
        assert_eq!(merged.len(),300);
        println!("PUBLIC_ANSWER_HTTP_TWO_ROOMS engine={label} requests=300 exact_states=6 p50_us={} p95_us={} room_a_p95_us={} room_b_p95_us={}",
            merged[149],merged[284],times[0][142],times[1][142]);
    }
    report_answer_profile("rust4-two-rooms",&rust_profile.drain(),240);
    report_answer_profile("rust2-two-rooms",&rust_two_profile.drain(),240);
    report_answer_profile("sql4-two-rooms",&sql_profile.drain(),240);
    mixed_public_roles(db,k,rust_two_addr,cfg,key_cache);
    let _ = rust_two_stop.send(());
    rust_two_thread.join().unwrap();
    let _ = oracle_stop.send(());
    oracle_thread.join().unwrap();
    let _ = stop.send(());
    service.join().unwrap();
}

type BurstResult=(Vec<u128>,usize,usize);

fn http_answer_burst(address: std::net::SocketAddr, room: &str, sent: &Value, tokens: &[String]) -> BurstResult {
    let (elapsed,accepted,already)=http_answer_batches(address,&[(room,sent,tokens)]).pop().unwrap();
    assert_eq!((accepted,already,elapsed.len()),(80,20,100));
    (elapsed,accepted,already)
}

fn http_answer_batches(address: std::net::SocketAddr, batches: &[(&str,&Value,&[String])]) -> Vec<BurstResult> {
    use std::{sync::Barrier, thread, time::Instant};
    let barrier = Barrier::new(batches.iter().map(|(_,_,tokens)|tokens.len()).sum::<usize>()+1);
    let launch = std::sync::OnceLock::<Instant>::new();
    let mut groups=vec![(Vec::new(),0usize,0usize);batches.len()];
    thread::scope(|scope| {
        let mut jobs=Vec::new();
        for (group,&(room,sent,tokens)) in batches.iter().enumerate() {
            for token in tokens {
                let (barrier,launch)=(&barrier,&launch);
                jobs.push((group,scope.spawn(move || {
                    barrier.wait();
                    let reply=http_rpc(address,Some(token),room,sent);
                    (reply,launch.get().unwrap().elapsed().as_micros())
                })));
            }
        }
        launch.set(Instant::now()).unwrap();
        barrier.wait();
        for (group,job) in jobs {
            let ((status, body), time)=job.join().unwrap();
            let (times,accepted,already)=&mut groups[group];
            match status {
                200 => { assert_eq!(body,json!({"accepted":true})); *accepted+=1; }
                409 if matches!(body["error"].as_str(),Some("answer_already_accepted"|"round_closed")) => *already+=1,
                _ => panic!("unexpected public HTTP response: {status} {body}"),
            }
            times.push(time);
        }
    });
    for (elapsed,_,_) in &mut groups { elapsed.sort_unstable(); }
    groups
}

fn report_answer_profile(engine: &str, samples: &[AnswerSample], expected: usize) {
    assert_eq!(samples.len(),expected);
    let pct=|pick: fn(&AnswerSample)->u64| {
        let mut times=samples.iter().map(pick).collect::<Vec<_>>();
        times.sort_unstable();
        (times[expected/2-1],times[(expected*95).div_ceil(100)-1])
    };
    println!("PUBLIC_ANSWER_HTTP_PROFILE engine={engine} accepted={} queue_us={:?} execution_us={:?} begin_us={:?} context_us={:?} lock_us={:?} grade_us={:?} persist_us={:?} commit_us={:?}",
        samples.len(),pct(|s|s.queue_us),pct(|s|s.execution_us),pct(|s|s.begin_us),pct(|s|s.context_us),
        pct(|s|s.lock_us),pct(|s|s.grade_us),pct(|s|s.persist_us),pct(|s|s.commit_us));
}

fn mixed_public_roles(db:&mut postgres::Client,k:&EcdsaKeyPair,address:std::net::SocketAddr,
    cfg:postgres::Config,key_cache:std::sync::Arc<qwiz_core::geo_http_stand::KeyCache>) {
    let second="e0000000-0000-4000-8000-000000000001";
    let host="d4444444-4444-4444-8444-444444444444";
    let outsider="e0000000-0000-4000-8000-000000000002";
    let q=json!({"kind":"single","text":"Pick an option","options":["A","B"],"correct":1,
        "solution":{"private_fixture":"host-only"},"explanation":"hidden until reveal"});
    let (room,initial_generation)=public_seed_in_phase(db,&q,&[SUB,second],"lobby");
    assert!(initial_generation.is_none());
    let q2=json!({"kind":"single","text":"Pick an option again","options":["A","B"],"correct":0});
    db.execute("UPDATE public.org_next_quizzes SET questions=jsonb_build_array($2::jsonb,$3::jsonb)
        WHERE id=(SELECT quiz_id FROM public.org_next_rooms WHERE id=$1::text::uuid)", &[&room,&q,&q2]).unwrap();
    let code:String=db.query_one("UPDATE public.org_next_rooms SET owner_id=$2::text::uuid WHERE id=$1::text::uuid RETURNING code",
        &[&room,&host]).unwrap().get(0);
    db.execute("INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",&[&host]).unwrap();
    db.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
        SELECT room_id,id,$3::text::uuid FROM public.org_next_players WHERE room_id=$1::text::uuid
          AND user_id=$2::text::uuid", &[&room,&SUB,&DEVICE]).unwrap();
    let token=|db:&mut postgres::Client,n:u64,user:&str| {
        let sid=format!("8a000000-0000-4000-8000-{n:012x}");
        db.execute("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1::text::uuid,$2::text::uuid,NULL)",&[&sid,&user]).unwrap();
        let mut c=claims();
        c["session_id"]=json!(sid);
        c["sub"]=json!(user);
        // The multi-round browser fixture uses these three fresh synthetic identities.
        if (25..=27).contains(&n) {c["exp"]=json!(now()+300);}
        (sid,sign(k,&c,"stand-1"))
    };
    let (_,teacher)=token(db,1,host);
    let (player_session,player)=token(db,2,SUB);
    let (_,other)=token(db,3,second);
    let (_,linked)=token(db,4,DEVICE);
    let (_,stranger)=token(db,5,outsider);
    let arg=json!({"p_code":code});
    let view=|method,auth|http_post(address,auth,method,&arg);
    let read="qwiz_party_state_read";
    let screen="qwiz_party_projection_read";
    assert_eq!(view(read,None),(401,json!({"error":"invalid_session"})));
    assert_eq!(view(read,Some(&stranger)),(403,json!({"error":"forbidden"})));
    let lobby=view(read,Some(&teacher)).1;
    assert_eq!(lobby["phase"],"lobby");
    assert_eq!(view(read,Some(&player)).1["phase"],"lobby");
    assert_eq!(view(screen,None).1["phase"],"lobby");
    assert!(lobby["question"].is_null());
    let begin=json!({"p_room":room,"p_action":"start","p_revision":lobby["control_revision"]});
    let checked="qwiz_party_control_checked";
    assert_eq!(http_post(address,Some(&player),checked,&begin),(403,json!({"error":"forbidden"})));
    assert_eq!(http_post(address,Some(&teacher),checked,&begin),(200,json!({"phase":"question","paused":false})));
    assert_eq!(http_post(address,Some(&teacher),checked,&begin),(409,json!({"error":"stale_control_revision"})));
    let generation:String=db.query_one("SELECT qwiz_question_generation::text FROM public.org_next_rooms WHERE id=$1::text::uuid",
        &[&room]).unwrap().get(0);
    let (status,h)=view(read,Some(&teacher));
    assert_eq!(status,200);
    assert_eq!(h["host"],true);
    assert_eq!(h["question"]["solution"]["private_fixture"],"host-only");
    let (status,start)=view(read,Some(&player));
    assert_eq!(status,200);
    assert_eq!(start["host"],false);
    assert_eq!(start["phase"],"question");
    assert_eq!(start["question_generation"],generation);
    assert_eq!(start["has_answer"],false);
    assert!(start["question"].get("correct").is_none());
    assert!(start["question"].get("solution").is_none());
    let (status,projector)=view(screen,None);
    assert_eq!(status,200);
    assert_eq!(projector["player_count"],2);
    assert!(projector["question"].get("correct").is_none());
    assert!(projector["question"].get("solution").is_none());
    assert!(projector["question"].get("explanation").is_none());
    for key in ["room_id","me","players","host","question_generation","has_answer"] {
        assert!(projector.get(key).is_none(),"{key}");
    }
    assert!(projector["answer"].is_null());
    let p=fenced(json!({"index":1}),&generation);
    assert_eq!(http_rpc(address,Some(&player),&room,&p),(200,json!({"accepted":true})));
    assert_eq!(view(read,Some(&teacher)).1["answers_count"],1);
    let partial=view(screen,None).1;
    assert_eq!(partial["phase"],"question");
    assert!(partial["teams"][0]["score"].is_null());
    db.execute("DELETE FROM auth.sessions WHERE id=$1::text::uuid",&[&player_session]).unwrap();
    assert_eq!(view(read,Some(&player)),(401,json!({"error":"invalid_session"})));
    let (status,rejoined)=view(read,Some(&linked));
    assert_eq!(status,200);
    assert_eq!(rejoined["me"],start["me"]);
    assert_eq!(rejoined["has_answer"],true);
    assert_eq!(http_rpc(address,Some(&linked),&room,&p),(409,json!({"error":"answer_already_accepted"})));
    assert_eq!(http_rpc(address,Some(&other),&room,&p),(200,json!({"accepted":true})));
    for (method,identity) in [(read,Some(teacher.as_str())),(read,Some(linked.as_str())),(screen,None)] {
        let (status,revealed)=view(method,identity);
        assert_eq!(status,200);
        assert_eq!(revealed["phase"],"result");
        assert_eq!(revealed["answer"]["indices"],json!([1]));
        assert_eq!(revealed["answer"]["text"],"B");
        assert_eq!(revealed["teams"][0]["score"],20);
    }
    assert_eq!(view(screen,None).1["player_count"],2);
    assert_eq!(public_state(db,&room)["phase_events"],2);
    println!("PUBLIC_ANSWER_HTTP_ROLE_LANE presenter=1 authenticated_player=1 anonymous_projector=1 linked_reconnect=1 no_early_key=1 one_reveal=1");
    let stale=json!({"p_room":room,"p_action":"next","p_revision":h["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&stale),(409,json!({"error":"stale_control_revision"})));
    let host_result=view(read,Some(&teacher)).1;
    let next=json!({"p_room":room,"p_action":"next","p_revision":host_result["control_revision"]});
    assert_eq!(http_post(address,Some(&linked),checked,&next),(403,json!({"error":"forbidden"})));
    let responses=std::thread::scope(|scope|{
        let first=scope.spawn(||http_post(address,Some(&teacher),checked,&next));
        let second=scope.spawn(||http_post(address,Some(&teacher),checked,&next));
        [first.join().unwrap(),second.join().unwrap()]
    });
    assert!(responses.contains(&(200,json!({"phase":"question","paused":false}))));
    assert!(responses.contains(&(409,json!({"error":"stale_control_revision"}))));
    let next_player=view(read,Some(&linked)).1;
    let next_screen=view(screen,None).1;
    assert_eq!(next_player["index"],1);
    assert_eq!(next_screen["index"],1);
    assert_eq!(next_screen["phase"],"question");
    assert_ne!(next_player["question_generation"],generation);
    assert_eq!(next_player["has_answer"],false);
    assert_eq!(view(read,Some(&teacher)).1["teams"][0]["score"],20);
    assert_eq!(http_rpc(address,Some(&linked),&room,&p),(409,json!({"error":"stale_question"})));
    assert_eq!(public_state(db,&room)["raw_receipts"],2);
    println!("PUBLIC_ANSWER_HTTP_HOST_NEXT proposal=1 duplicate_stale=1 generation_rotated=1 stale_answer=1 score_retained=1");
    let phase2=view(read,Some(&teacher)).1;
    let freeze=json!({"p_room":room,"p_action":"pause","p_revision":phase2["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&freeze),(200,json!({"phase":"question","paused":true})));
    for (method,identity) in [(read,Some(teacher.as_str())),(read,Some(linked.as_str())),(screen,None)] {
        let v=view(method,identity).1;
        assert_eq!(v["paused"],true);
        assert!(v["ends_at"].is_string());
    }
    let paused=view(read,Some(&teacher)).1;
    assert_ne!(paused["control_revision"],phase2["control_revision"]);
    assert_eq!(http_post(address,Some(&teacher),checked,&freeze),(409,json!({"error":"stale_control_revision"})));
    let g2=next_player["question_generation"].as_str().unwrap();
    let mut second_payload=fenced(json!({"index":0}),g2);
    second_payload["expected_question_index"]=json!(1);
    assert_eq!(http_rpc(address,Some(&linked),&room,&second_payload),(409,json!({"error":"round_closed"})));
    let resume=json!({"p_room":room,"p_action":"resume","p_revision":paused["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&resume),(200,json!({"phase":"question","paused":false})));
    for (method,identity) in [(read,Some(teacher.as_str())),(read,Some(linked.as_str())),(screen,None)] {
        let v=view(method,identity).1;
        assert_eq!(v["paused"],false);
        assert!(v["ends_at"].is_string());
    }
    let resumed=view(read,Some(&linked)).1;
    assert_eq!(resumed["question_generation"],g2);
    assert_eq!(public_state(db,&room)["score"],20);
    assert_eq!(http_rpc(address,Some(&linked),&room,&second_payload),(200,json!({"accepted":true})));
    assert_eq!(public_state(db,&room)["score"],30);
    println!("PUBLIC_ANSWER_HTTP_HOST_PAUSE three_roles=1 frozen=1 denied_while_paused=1 valid_after_resume=1 generation_preserved=1");
    let host_state=view(read,Some(&teacher)).1;
    let reveal=json!({"p_room":room,"p_action":"reveal","p_revision":host_state["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&reveal),(200,json!({"phase":"result","paused":false})));
    let final_result=view(read,Some(&teacher)).1;
    let finish=json!({"p_room":room,"p_action":"next","p_revision":final_result["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&finish),(200,json!({"phase":"finished","paused":false})));
    assert_eq!(http_post(address,Some(&teacher),checked,&finish),(409,json!({"error":"legacy_path_required"})));
    assert_eq!(http_rpc(address,Some(&other),&room,&second_payload),(409,json!({"error":"round_closed"})));
    for (method,identity) in [(read,Some(teacher.as_str())),(read,Some(linked.as_str())),(screen,None)] {
        let v=view(method,identity).1;
        assert_eq!(v["phase"],"finished");
        assert_eq!(v["teams"][0]["score"],30);
        assert!(v["question"].is_null());
        assert_eq!(v["question_stats"][0]["answered"],2);
        assert_eq!(v["question_stats"][1]["answered"],1);
    }
    assert!(view(screen,None).1.get("players").is_none());
    println!("PUBLIC_ANSWER_HTTP_LIFECYCLE lobby=1 host_start=1 duplicate_start_rejected=1 auto_finale=1 final_score=30 late_write_denied=1");
    let (entry_room,_)=public_seed_owned(db,&q,host,&[],"lobby");
    let entry_code:String=db.query_one("SELECT code FROM public.org_next_rooms WHERE id=$1::text::uuid",&[&entry_room]).unwrap().get(0);
    db.execute("INSERT INTO public.org_next_teams(room_id,position,name)
      VALUES($1::text::uuid,2,'Second team')",&[&entry_room]).unwrap();
    let enroll=json!({"p_code":format!(" {} ",entry_code.to_lowercase()),"p_name":"  First player  ","p_group":"  G1  "});
    let join="org_next_join";
    assert_eq!(http_post(address,None,join,&enroll),(401,json!({"error":"invalid_session"})));
    assert_eq!(http_post(address,Some(&player),join,&enroll),(401,json!({"error":"invalid_session"})));
    let invalid=json!({"p_code":entry_code,"p_name":"a"});
    assert_eq!(http_post(address,Some(&linked),join,&invalid),(400,json!({"error":"invalid_request"})));
    assert_eq!(public_state(db,&room)["score"],30);
    let joined=std::thread::scope(|scope|{
        let first=scope.spawn(||http_post(address,Some(&linked),join,&enroll));
        let repeat=scope.spawn(||http_post(address,Some(&linked),join,&enroll));
        let first=first.join().unwrap();
        assert_eq!(first,repeat.join().unwrap());
        first
    });
    assert_eq!(joined.0,200);
    assert_eq!(joined.1["code"],entry_code);
    let second_args=json!({"p_code":entry_code,"p_name":"Second player"});
    let second_join=http_post(address,Some(&other),join,&second_args);
    assert_eq!(second_join.0,200);
    assert_ne!(joined.1["team_id"],second_join.1["team_id"]);
    assert_ne!(joined.1["player_id"],second_join.1["player_id"]);
    let seated=db.query_one("SELECT name,group_name,entry_question FROM public.org_next_players
       WHERE room_id=$1::text::uuid AND id=$2::text::uuid",&[&entry_room,&joined.1["player_id"].as_str().unwrap()]).unwrap();
    assert_eq!(seated.get::<_,String>(0),"First player");
    assert_eq!(seated.get::<_,String>(1),"G1");
    assert_eq!(seated.get::<_,i32>(2),0);
    // Capacity is authoritative under the room lock. Existing identities can
    // reconnect even at capacity, while a distinct signed-in user cannot join.
    db.execute("WITH u AS (INSERT INTO auth.users(id) SELECT gen_random_uuid() FROM generate_series(1,78) RETURNING id)
      INSERT INTO public.org_next_players(room_id,user_id,team_id,name)
      SELECT $1::text::uuid,u.id,$2::text::uuid,'Synthetic capacity' FROM u",
       &[&entry_room,&joined.1["team_id"].as_str().unwrap()]).unwrap();
    assert_eq!(http_post(address,Some(&linked),join,&enroll),joined);
    assert_eq!(http_post(address,Some(&stranger),join,&second_args),(409,json!({"error":"room_full"})));
    let count:i64=db.query_one("SELECT count(*) FROM public.org_next_players WHERE room_id=$1::text::uuid",&[&entry_room]).unwrap().get(0);
    assert_eq!(count,80);
    println!("PUBLIC_ANSWER_HTTP_JOIN code_normalized=1 authenticated=1 duplicate_id_stable=1 balanced=1 cap_preserved=80");
    // A genuinely new participant in an active room may watch the current
    // question but must not submit or hold up its reveal.
    let (active,first_generation)=public_seed_owned(db,&q,host,&[SUB,second],"question");
    db.execute("UPDATE public.org_next_quizzes SET questions=jsonb_build_array($2::jsonb,$3::jsonb)
        WHERE id=(SELECT quiz_id FROM public.org_next_rooms WHERE id=$1::text::uuid)", &[&active,&q,&q2]).unwrap();
    let active_code:String=db.query_one("SELECT code FROM public.org_next_rooms WHERE id=$1::text::uuid",&[&active]).unwrap().get(0);
    let arrive=json!({"p_code":active_code,"p_name":"Late player"});
    let args=json!({"p_code":active_code});
    let admitted=http_post(address,Some(&stranger),join,&arrive);
    assert_eq!(admitted.0,200);
    let entry:i32=db.query_one("SELECT entry_question FROM public.org_next_players WHERE id=$1::text::uuid",
        &[&admitted.1["player_id"].as_str().unwrap()]).unwrap().get(0);
    assert_eq!(entry,1);
    let too_soon=http_post(address,Some(&stranger),read,&args);
    assert_eq!(too_soon.0,200);
    assert_eq!(too_soon.1["eligible"],false);
    assert!(too_soon.1["question"].get("correct").is_none());
    let first=fenced(json!({"index":1}),first_generation.as_deref().unwrap());
    assert_eq!(http_rpc(address,Some(&stranger),&active,&first),(403,json!({"error":"forbidden"})));
    assert_eq!(http_rpc(address,Some(&linked),&active,&first).0,403); // link belongs to the previous room
    let (_,active_player)=token(db,9,SUB);
    assert_eq!(http_rpc(address,Some(&active_player),&active,&first).0,200);
    assert_eq!(http_rpc(address,Some(&other),&active,&first).0,200);
    let results=http_post(address,Some(&teacher),read,&args).1;
    assert_eq!(results["phase"],"result");
    assert_eq!(results["answers_count"],2);
    let proceed=json!({"p_room":active,"p_action":"next","p_revision":results["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&proceed).0,200);
    let ready=http_post(address,Some(&stranger),read,&args).1;
    assert_eq!(ready["eligible"],true);
    assert_eq!(ready["index"],1);
    assert_eq!(http_post(address,Some(&stranger),join,&arrive),admitted);
    let mut later=fenced(json!({"index":0}),ready["question_generation"].as_str().unwrap());
    later["expected_question_index"]=json!(1);
    assert_eq!(http_rpc(address,Some(&stranger),&active,&later),(200,json!({"accepted":true})));
    assert_eq!(public_state(db,&active)["score"],30);
    println!("PUBLIC_ANSWER_HTTP_LATE_JOIN staged_index=1 initial_blocked=1 prior_reveal_not_held=1 next_accepted=1 identity_stable=1");

    let (election_room,_)=public_seed_owned(db,&q,host,&[],"lobby");
    let election_code:String=db.query_one("SELECT code FROM public.org_next_rooms WHERE id=$1::text::uuid",
        &[&election_room]).unwrap().get(0);
    let lobby="qwiz_lobby_action";
    db.execute("INSERT INTO public.qwiz_lobby_config(room_id) VALUES($1::text::uuid)",&[&election_room]).unwrap();
    let settings=json!({"p_room":election_room,"p_action":"settings","p_input":{"mode":"election","count":1}});
    assert_eq!(http_post(address,Some(&stranger),"qwiz_team_admin",&settings).0,403);
    let resize=json!({"p_room":election_room,"p_action":"settings","p_input":{"mode":"election","count":2}});
    assert_eq!(http_post(address,Some(&teacher),"qwiz_team_admin",&resize).0,409);
    assert_eq!(http_post(address,Some(&teacher),"qwiz_team_admin",&settings),(200,json!({"ok":true})));
    assert_eq!(http_post(address,Some(&teacher),"qwiz_team_admin",&settings),(200,json!({"ok":true})));
    let confirm_election=json!({"p_room":election_room,"p_action":"confirm","p_input":{}});
    assert_eq!(http_post(address,Some(&teacher),lobby,&confirm_election).0,403);
    let enter_election=json!({"p_code":election_code,"p_name":"Election player"});
    let first_voter=http_post(address,Some(&stranger),join,&enter_election);
    let second_voter=http_post(address,Some(&other),join,&enter_election);
    assert_eq!(first_voter.0,200);
    assert_eq!(second_voter.0,200);
    assert_eq!(first_voter.1["team_id"],Value::Null);
    assert_eq!(http_post(address,Some(&stranger),lobby,&confirm_election).0,403);
    let election=http_post(address,Some(&teacher),lobby,&confirm_election);
    assert_eq!(election.0,200);
    assert_eq!(election.1["mode"],"election");
    assert_eq!(election.1["captains_ready"],false);
    assert_eq!(http_post(address,Some(&teacher),"qwiz_team_admin",&settings).0,403);
    assert_eq!(http_post(address,Some(&teacher),lobby,&confirm_election),election);
    let late=http_post(address,Some(&linked),join,&json!({"p_code":election_code,"p_name":"Late guest"}));
    assert_eq!(late.0,200);
    assert!(late.1["team_id"].is_string());
    let election_view=json!({"p_code":election_code});
    let late_view=http_post(address,Some(&linked),read,&election_view);
    assert_eq!(late_view.0,200);
    assert_eq!(late_view.1["team_lobby"]["can_vote"],false);
    assert_eq!(late_view.1["team_lobby"]["candidates"],json!([]));
    let view_before_vote=http_post(address,Some(&stranger),read,&election_view).1;
    assert_eq!(view_before_vote["team_lobby"]["can_vote"],true);
    assert_eq!(view_before_vote["team_lobby"]["candidates"].as_array().unwrap().len(),2);
    let projected=http_post(address,None,screen,&election_view).1;
    assert_eq!(projected["team_lobby"]["candidates"],json!([]));
    let host_view=http_post(address,Some(&teacher),read,&election_view).1;
    let election_start=json!({"p_room":election_room,"p_action":"start","p_revision":host_view["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&election_start).0,409);
    let vote=json!({"p_room":election_room,"p_action":"elect",
        "p_input":{"player_id":first_voter.1["player_id"]}});
    assert_eq!(http_post(address,Some(&teacher),lobby,&vote).0,403);
    assert_eq!(http_post(address,Some(&linked),lobby,&vote).0,403);
    let ballots:i64=db.query_one("SELECT count(*) FROM public.qwiz_captain_ballots WHERE room_id=$1::text::uuid",&[&election_room]).unwrap().get(0);
    assert_eq!(ballots,2);
    assert_eq!(http_post(address,Some(&stranger),lobby,&vote).1["my_vote"],first_voter.1["player_id"]);
    let restart=json!({"p_room":election_room,"p_action":"restart_election","p_input":{}});
    assert_eq!(http_post(address,Some(&stranger),lobby,&restart).0,403);
    assert_eq!(http_post(address,Some(&teacher),lobby,&restart).0,200);
    assert_eq!(http_post(address,Some(&stranger),read,&election_view).1["team_lobby"]["my_vote"],Value::Null);
    assert_eq!(http_post(address,Some(&other),lobby,&vote).1["captains_ready"],false);
    assert_eq!(http_post(address,Some(&stranger),lobby,&vote).1["captains_ready"],true);
    assert_eq!(http_post(address,Some(&teacher),lobby,&restart).1["captains_ready"],true);
    assert_eq!(http_post(address,Some(&stranger),join,&enter_election).1["player_id"],first_voter.1["player_id"]);
    assert_eq!(http_post(address,Some(&teacher),checked,&election_start).1["phase"],"question");
    println!("PUBLIC_ANSWER_HTTP_ELECTION frozen=2 strict_majority=1 projector_candidates=0 captain_survives_reset=1 late_guest_seated=1 late_guest_can_vote=0");

    // Start from actual empty team lobbies; fixtures create only the room/config/teams.
    let team_join="qwiz_join_team";
    let lobby_action="qwiz_lobby_action";
    let (random_room,_)=public_seed_owned(db,&q,host,&[],"lobby");
    let rand=db.query_one("SELECT r.code,t.id::text FROM public.org_next_rooms r
      JOIN public.org_next_teams t ON t.room_id=r.id WHERE r.id=$1::text::uuid",&[&random_room]).unwrap();
    let rand_code:String=rand.get(0);
    let rand_team:String=rand.get(1);
    db.execute("INSERT INTO public.org_next_teams(room_id,position,name) VALUES($1::text::uuid,2,'Second team')",&[&random_room]).unwrap();
    db.execute("INSERT INTO public.qwiz_lobby_config(room_id) VALUES($1::text::uuid)",&[&random_room]).unwrap();
    let invite=json!({"p_code":rand_code,"p_name":"QR player","p_team":rand_team,"p_inviter":null});
    assert_eq!(http_post(address,None,team_join,&invite).0,401);
    assert_eq!(http_post(address,Some(&stranger),join,&invite).0,400);
    assert_eq!(http_post(address,Some(&stranger),team_join,&invite).0,403);
    let rand_enter=json!({"p_code":rand_code,"p_name":"Waiting player"});
    let rand1=http_post(address,Some(&stranger),join,&rand_enter);
    let rand2=http_post(address,Some(&other),join,&rand_enter);
    assert_eq!(rand1.0,200);
    assert_eq!(rand2.0,200);
    assert_eq!(rand1.1["team_id"],Value::Null);
    assert_eq!(rand2.1["team_id"],Value::Null);
    assert_eq!(http_post(address,Some(&other),join,&rand_enter),rand2);
    // Preserve a placement made independently by the teacher before confirming.
    db.execute("UPDATE public.org_next_players SET team_id=$2::text::uuid WHERE id=$1::text::uuid",
      &[&rand1.1["player_id"].as_str().unwrap(),&rand_team]).unwrap();
    let pending=http_post(address,Some(&teacher),read,&json!({"p_code":rand_code})).1;
    assert_eq!(pending["team_lobby"]["confirmed"],false);
    let start=json!({"p_room":random_room,"p_action":"start","p_revision":pending["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&start).0,409);
    let confirm=json!({"p_room":random_room,"p_action":"confirm","p_input":{}});
    assert_eq!(http_post(address,Some(&stranger),lobby_action,&confirm).0,403);
    assert_eq!(http_post(address,Some(&teacher),lobby_action,&confirm).1["confirmed"],true);
    let original=http_post(address,Some(&stranger),join,&rand_enter).1;
    let assigned=http_post(address,Some(&other),join,&rand_enter).1;
    assert_eq!(original["team_id"],rand_team);
    assert_eq!(assigned["player_id"],rand2.1["player_id"]);
    assert_ne!(assigned["team_id"],rand_team);
    assert_eq!(http_post(address,Some(&teacher),lobby_action,&confirm).1["confirmed"],true);
    assert_eq!(http_post(address,Some(&other),join,&rand_enter).1,assigned);
    assert_eq!(http_post(address,Some(&linked),team_join,&invite).1["team_id"],rand_team);
    assert_eq!(http_post(address,Some(&teacher),checked,&start).1["phase"],"question");

    let (captain_room,_)=public_seed_owned(db,&q,host,&[],"lobby");
    let captain=db.query_one("SELECT r.code,t.id::text FROM public.org_next_rooms r
      JOIN public.org_next_teams t ON t.room_id=r.id WHERE r.id=$1::text::uuid",&[&captain_room]).unwrap();
    let captain_code:String=captain.get(0);
    let captain_team:String=captain.get(1);
    let other_team:String=db.query_one("INSERT INTO public.org_next_teams(room_id,position,name)
      VALUES($1::text::uuid,2,'Second team') RETURNING id::text",&[&captain_room]).unwrap().get(0);
    db.execute("UPDATE public.org_next_rooms SET team_mode='captain' WHERE id=$1::text::uuid",&[&captain_room]).unwrap();
    db.execute("INSERT INTO public.qwiz_lobby_config(room_id) VALUES($1::text::uuid)",&[&captain_room]).unwrap();
    let cap_enter=json!({"p_code":captain_code,"p_name":"Captain candidate"});
    let first=http_post(address,Some(&active_player),join,&cap_enter);
    let second_cap=http_post(address,Some(&other),join,&cap_enter);
    let guest=http_post(address,Some(&stranger),join,&cap_enter);
    for seat in [&first,&second_cap,&guest] {
        assert_eq!(seat.0,200);
        assert!(seat.1["team_id"].is_null());
    }
    let captain_id=first.1["player_id"].as_str().unwrap();
    let other_captain=second_cap.1["player_id"].as_str().unwrap();
    let claim=json!({"p_room":captain_room,"p_action":"claim","p_input":{}});
    assert_eq!(http_post(address,Some(&stranger),lobby_action,&claim).0,403);
    assert_eq!(http_post(address,Some(&linked),lobby_action,&claim).0,403);
    assert_eq!(http_post(address,Some(&teacher),lobby_action,&claim).0,403);
    let chosen=http_post(address,Some(&active_player),lobby_action,&claim);
    assert_eq!(chosen.0,200);
    assert_eq!(chosen.1["captain_team"],captain_team);
    assert_eq!(chosen.1["captains_ready"],false);
    assert!(chosen.1["captain_started_at"].is_string());
    assert_eq!(http_post(address,Some(&active_player),lobby_action,&claim),chosen);
    let mut captain_invite=json!({"p_code":captain_code,"p_name":"Captain guest","p_team":captain_team,"p_inviter":captain_id});
    assert_eq!(http_post(address,Some(&stranger),team_join,&captain_invite).0,403);
    let cap_view=http_post(address,Some(&teacher),read,&json!({"p_code":captain_code})).1;
    let cap_start=json!({"p_room":captain_room,"p_action":"start","p_revision":cap_view["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&cap_start).0,409);
    assert_eq!(http_post(address,Some(&other),lobby_action,&claim).1["captain_team"],other_team);
    let valid=http_post(address,Some(&stranger),team_join,&captain_invite);
    assert_eq!(valid.0,200);
    assert_eq!(valid.1["team_id"],captain_team);
    assert_eq!(valid.1["player_id"],guest.1["player_id"]);
    assert_eq!(http_post(address,Some(&stranger),team_join,&captain_invite),valid);
    for bad_inviter in [json!(other_captain),valid.1["player_id"].clone(),Value::Null] {
        let mut bad=captain_invite.clone();
        bad["p_inviter"]=bad_inviter;
        assert_eq!(http_post(address,Some(&linked),team_join,&bad).0,403);
    }
    captain_invite["p_team"]=json!(rand_team);
    assert_eq!(http_post(address,Some(&linked),team_join,&captain_invite).0,403);
    let move_team=json!({"p_code":captain_code,"p_name":"Captain guest","p_team":other_team,"p_inviter":other_captain});
    assert_eq!(http_post(address,Some(&stranger),team_join,&move_team).0,403);
    let public=http_post(address,None,screen,&json!({"p_code":captain_code})).1;
    assert_eq!(public["team_lobby"]["captains_ready"],true);
    assert_eq!(public["team_lobby"]["team_members"],json!([]));
    assert_eq!(public["team_lobby"]["captains"],json!([]));
    let rename=json!({"p_room":captain_room,"p_action":"rename","p_input":{"name":"  Северный ветер  "}});
    assert_eq!(http_post(address,Some(&stranger),lobby_action,&rename).0,403);
    assert_eq!(http_post(address,Some(&teacher),lobby_action,&rename).0,403);
    let collision=json!({"p_room":captain_room,"p_action":"rename","p_input":{"name":"second TEAM"}});
    assert_eq!(http_post(address,Some(&active_player),lobby_action,&collision).0,403);
    let bad_name=json!({"p_room":captain_room,"p_action":"rename","p_input":{"name":"Bad\tteam"}});
    assert_eq!(http_post(address,Some(&active_player),lobby_action,&bad_name).0,400);
    assert_eq!(http_post(address,Some(&active_player),lobby_action,&rename).0,200);
    let name:String=db.query_one("SELECT name FROM public.org_next_teams WHERE id=$1::text::uuid",&[&captain_team]).unwrap().get(0);
    assert_eq!(name,"Северный ветер");
    let wrong_transfer=json!({"p_room":captain_room,"p_action":"transfer","p_input":{"player_id":other_captain}});
    assert_eq!(http_post(address,Some(&active_player),lobby_action,&wrong_transfer).0,403);
    let target=valid.1["player_id"].as_str().unwrap();
    let transfer=json!({"p_room":captain_room,"p_action":"transfer","p_input":{"player_id":target}});
    let mut statuses=std::thread::scope(|scope|{
        let first=scope.spawn(||http_post(address,Some(&active_player),lobby_action,&transfer).0);
        let retry=scope.spawn(||http_post(address,Some(&active_player),lobby_action,&transfer).0);
        [first.join().unwrap(),retry.join().unwrap()]
    });
    statuses.sort();
    assert_eq!(statuses,[200,403]);
    let mut replaced=json!({"p_code":captain_code,"p_name":"New QR guest","p_team":captain_team,"p_inviter":captain_id});
    assert_eq!(http_post(address,Some(&linked),team_join,&replaced).0,403);
    assert_eq!(http_post(address,Some(&active_player),lobby_action,&rename).0,403);
    replaced["p_inviter"]=json!(target);
    assert_eq!(http_post(address,Some(&linked),team_join,&replaced).1["team_id"],captain_team);
    assert_eq!(http_post(address,Some(&teacher),checked,&cap_start).1["phase"],"question");

    // Stage only persistence for an in-progress memory duel. Do not execute
    // the whole arcade mode here. The board and current move must not restart.
    db.execute("UPDATE public.org_next_rooms SET phase='intermission' WHERE id=$1::text::uuid",&[&captain_room]).unwrap();
    db.execute("INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings)
      VALUES($1::text::uuid,4,'Captain memory','arcade','{\"arcade_mode\":\"captain\"}'::jsonb)",&[&captain_room]).unwrap();
    db.execute("INSERT INTO public.qwiz_arcade_memory_players(room_id,card_position,team_id,player_id,deck,matched,first_tile,second_tile,hide_until,moves,completed_at) VALUES
      ($1::text::uuid,4,$2::text::uuid,$3::text::uuid,'[\"A\",\"A\",\"B\",\"B\"]','[0,1]',2,NULL,clock_timestamp()+interval '2 seconds',7,NULL),
      ($1::text::uuid,3,$2::text::uuid,$3::text::uuid,'[\"A\",\"A\"]','[0,1]',NULL,NULL,NULL,3,clock_timestamp()),
      ($1::text::uuid,4,$4::text::uuid,$5::text::uuid,'[\"C\",\"C\"]','[]',0,NULL,NULL,1,NULL)",
      &[&captain_room,&captain_team,&target,&other_team,&other_captain]).unwrap();
    let memory_snapshot=|db:&mut postgres::Client| -> Value {
        db.query_one("SELECT jsonb_agg(to_jsonb(m) ORDER BY card_position,team_id) FROM public.qwiz_arcade_memory_players m
          WHERE room_id=$1::text::uuid",&[&captain_room]).unwrap().get(0)
    };
    let before=memory_snapshot(db);
    let transfer_back=json!({"p_room":captain_room,"p_action":"transfer","p_input":{"player_id":captain_id}});
    assert_eq!(http_post(address,Some(&stranger),lobby_action,&transfer_back).0,200);
    let after=memory_snapshot(db);
    let mut expected=before.clone();
    for row in expected.as_array_mut().unwrap() {
        if row["card_position"]==4 && row["team_id"]==captain_team {row["player_id"]=json!(captain_id);}
    }
    assert_eq!(after,expected);
    assert_eq!(http_post(address,Some(&stranger),lobby_action,&transfer_back).0,403);
    assert_eq!(memory_snapshot(db),expected);
    println!("PUBLIC_ANSWER_HTTP_CAPTAIN_HANDOFF rename_acl=1 unique_casefold=1 one_concurrent_transfer=1 foreign_team_denied=1 old_qr_denied=1 new_qr_accepted=1 active_memory_only_owner_changed=1");

    println!("PUBLIC_ANSWER_HTTP_LOBBY pending_join=1 preserved_placement=1 balanced_confirm=1 unauthorized_confirm_denied=1 captain_order=1 claims_idempotent=1 qr_preserves_seat=1 starts_after_ready=2 projector_private_roster=0");

    let (manual_room,_)=public_seed_owned(db,&q,host,&[],"lobby");
    let manual_code:String=db.query_one("UPDATE public.org_next_rooms SET team_mode='manual' WHERE id=$1::text::uuid RETURNING code",
      &[&manual_room]).unwrap().get(0);
    let id:String=db.query_one("SELECT id::text FROM public.org_next_teams WHERE room_id=$1::text::uuid",&[&manual_room]).unwrap().get(0);
    let entry=json!({"p_code":manual_code,"p_name":"Manual participant","p_group":"G1"});
    let seat=http_post(address,Some(&stranger),join,&entry);
    assert_eq!(seat.0,200);
    assert!(seat.1["team_id"].is_null());
    let assign=json!({"p_room":manual_room,"p_player":seat.1["player_id"],"p_team":id});
    assert_eq!(http_post(address,None,"org_next_assign",&assign).0,401);
    assert_eq!(http_post(address,Some(&stranger),"org_next_assign",&assign).0,403);
    let foreign=json!({"p_room":manual_room,"p_player":seat.1["player_id"],"p_team":rand_team});
    assert_eq!(http_post(address,Some(&teacher),"org_next_assign",&foreign).0,403);
    let manual_args=json!({"p_code":manual_code});
    let before=http_post(address,Some(&teacher),read,&manual_args).1;
    assert_eq!(before["players"][0]["group"],"G1");
    assert!(http_post(address,None,screen,&manual_args).1.get("players").is_none());
    assert!(http_post(address,Some(&stranger),read,&manual_args).1.get("players").is_none());
    let start=json!({"p_room":manual_room,"p_action":"start","p_revision":before["control_revision"]});
    assert_eq!(http_post(address,Some(&teacher),checked,&start).0,409);
    assert_eq!(http_post(address,Some(&teacher),"org_next_assign",&assign),(200,json!(true)));
    assert_eq!(http_post(address,Some(&teacher),read,&manual_args).1["players"][0]["team_id"],id);
    let clear=json!({"p_room":manual_room,"p_player":seat.1["player_id"],"p_team":null});
    assert_eq!(http_post(address,Some(&teacher),"org_next_assign",&clear),(200,json!(true)));
    assert_eq!(http_post(address,Some(&stranger),join,&entry),seat);
    assert_eq!(http_post(address,Some(&teacher),"org_next_assign",&assign),(200,json!(true)));
    assert_eq!(http_post(address,Some(&teacher),checked,&start).1["phase"],"question");
    assert_eq!(http_post(address,Some(&teacher),"org_next_assign",&clear).0,403);
    println!("PUBLIC_ANSWER_HTTP_TEAM_SETUP election_toggle=1 election_lock=1 host_only=1 player_roster_private=1 foreign_team_denied=1 assign_clear_reassign=1 start_requires_assignment=1 live_room_locked=1");

    let creator="e0000000-0000-4000-8000-000000000022";
    let (previous,_)=public_seed_owned(db,&q,creator,&[],"lobby");
    let source_quiz:String=db.query_one("SELECT quiz_id::text FROM public.org_next_rooms WHERE id=$1::text::uuid",&[&previous]).unwrap().get(0);
    db.execute("INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",&[&creator]).unwrap();
    let (_,create_token)=token(db,10,creator);
    let create="org_next_create_room";
    let args=json!({"p_quiz":source_quiz,"p_title":"  Новая комната  ","p_teams":3});
    assert_eq!(http_post(address,None,create,&args).0,401);
    assert_eq!(http_post(address,Some(&stranger),create,&args).0,403);
    assert_eq!(http_post(address,Some(&teacher),create,&args).0,403);
    let invalid=json!({"p_quiz":source_quiz,"p_title":"invalid","p_teams":16});
    assert_eq!(http_post(address,Some(&create_token),create,&invalid).0,400);
    let incompatible:String=db.query_one("INSERT INTO public.org_next_quizzes(owner_id,title,questions)
       VALUES($1::text::uuid,'Unsupported','[{\"kind\":\"video\"}]') RETURNING id::text",&[&creator]).unwrap().get(0);
    assert_eq!(http_post(address,Some(&create_token),create,&json!({"p_quiz":incompatible,"p_title":null})).0,409);
    let still:String=db.query_one("SELECT phase FROM public.org_next_rooms WHERE id=$1::text::uuid",&[&previous]).unwrap().get(0);
    assert_eq!(still,"lobby");
    let made=std::thread::scope(|scope|{
        let first=scope.spawn(||http_post(address,Some(&create_token),create,&args));
        let second=scope.spawn(||http_post(address,Some(&create_token),create,&args));
        [first.join().unwrap(),second.join().unwrap()]
    });
    let mut codes=Vec::new();
    for reply in &made {
        assert_eq!(reply.0,200);
        let code=reply.1.as_str().unwrap();
        assert_eq!(code.len(),8);
        assert!(code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F')));
        codes.push(code);
        let shape=db.query_one("SELECT r.title,
            (SELECT count(DISTINCT t.name) FROM public.org_next_teams t WHERE t.room_id=r.id),
            EXISTS(SELECT FROM public.qwiz_lobby_config c WHERE c.room_id=r.id AND NOT c.election_enabled AND c.confirmed_at IS NULL)
            FROM public.org_next_rooms r WHERE r.code=$1",&[&code]).unwrap();
        assert_eq!(shape.get::<_,String>(0),"Новая комната");
        assert_eq!(shape.get::<_,i64>(1),3);
        assert!(shape.get::<_,bool>(2));
    }
    assert_ne!(codes[0],codes[1]);
    let owner_count:i64=db.query_one("SELECT count(*) FROM public.org_next_rooms WHERE owner_id=$1::text::uuid AND phase<>'finished'",
      &[&creator]).unwrap().get(0);
    assert_eq!(owner_count,1);
    let still:String=db.query_one("SELECT phase FROM public.org_next_rooms WHERE id=$1::text::uuid",&[&manual_room]).unwrap().get(0);
    assert_eq!(still,"question");
    let active_code:String=db.query_one("UPDATE public.org_next_rooms SET phase='intermission'
      WHERE owner_id=$1::text::uuid AND phase='lobby' RETURNING code",&[&creator]).unwrap().get(0);
    assert_eq!(http_post(address,Some(&create_token),create,&args).0,409);
    let actual:String=db.query_one("SELECT phase FROM public.org_next_rooms WHERE code=$1",&[&active_code]).unwrap().get(0);
    assert_eq!(actual,"intermission");
    db.execute("UPDATE public.org_next_rooms SET phase='lobby' WHERE code=$1",&[&active_code]).unwrap();
    let default_room=http_post(address,Some(&create_token),create,&json!({"p_quiz":source_quiz,"p_title":null}));
    assert_eq!(default_room.0,200);
    let standard=db.query_one("SELECT r.title,(SELECT count(*) FROM public.org_next_teams t WHERE t.room_id=r.id)
      FROM public.org_next_rooms r WHERE code=$1",&[&default_room.1.as_str().unwrap()]).unwrap();
    assert_eq!(standard.get::<_,String>(0),"Новая игра");
    assert_eq!(standard.get::<_,i64>(1),4);
    println!("PUBLIC_ANSWER_HTTP_CREATE owner_only=1 quiz_owner=1 canon_code=1 seeded_teams=1 same_owner_serialized=1 other_room_unchanged=1 legacy_phase_not_closed=1 invalid_deck_no_write=1 defaults=1");

    let builder="e0000000-0000-4000-8000-000000000023";
    let (other_build_lobby,_)=public_seed_owned(db,&q,builder,&[],"lobby");
    db.execute("INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",&[&builder]).unwrap();
    let (_,builder_token)=token(db,11,builder);
    let build:String=db.query_one("INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap().get(0);
    let compiled=json!([{"type":"round","first_question":0,"settings":{},"title":"Fixture"}]);
    let questions=json!([q,q2]);
    db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
        VALUES($1::text::uuid,$2::text::uuid,'Готовая сборка',$3::jsonb,$4::jsonb)",
      &[&build,&builder,&questions,&compiled]).unwrap();
    let body=json!({"p_build":build,"p_title":null,"p_teams":1});
    let prep="qwiz_prepare_room";
    let mode="qwiz_prepare_room_mode";
    assert_eq!(http_post(address,None,prep,&body).0,401);
    assert_eq!(http_post(address,Some(&teacher),prep,&body).0,403);
    let pair=std::thread::scope(|scope|{
        let first=scope.spawn(||http_post(address,Some(&builder_token),prep,&body));
        let next=scope.spawn(||http_post(address,Some(&builder_token),prep,&body));
        [first.join().unwrap(),next.join().unwrap()]
    });
    let mut reused=vec![];
    for reply in &pair {
        assert_eq!(reply.0,200);
        assert_eq!(reply.1["total_questions"],2);
        assert_eq!(reply.1["issues"],json!([]));
        reused.push(reply.1["reused"].as_bool().unwrap());
    }
    reused.sort();
    assert_eq!(reused,[false,true]);
    let original=&pair[0].1;
    assert_eq!(pair[1].1["room_id"],original["room_id"]);
    assert_eq!(pair[1].1["code"],original["code"]);
    let old_phase:String=db.query_one("SELECT phase FROM public.org_next_rooms WHERE id=$1::text::uuid",
      &[&other_build_lobby]).unwrap().get(0);
    assert_eq!(old_phase,"finished");
    let new_questions=json!([q2]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2::jsonb WHERE build_id=$1::text::uuid",
        &[&build,&new_questions]).unwrap();
    let refresh=json!({"p_build":build,"p_title":" Обновлённая сборка ","p_teams":1});
    let refreshed=http_post(address,Some(&builder_token),prep,&refresh);
    assert_eq!(refreshed.1["room_id"],original["room_id"]);
    assert_eq!(refreshed.1["reused"],true);
    assert_eq!(refreshed.1["total_questions"],1);
    let args=json!({"p_code":original["code"]});
    let open=http_post(address,Some(&builder_token),read,&args);
    assert_eq!(open.1["title"],"Обновлённая сборка");
    let joined=http_post(address,Some(&stranger),join,&json!({"p_code":original["code"],"p_name":"No room reuse"}));
    assert_eq!(joined.0,200);
    let not_playable=json!({"p_room":original["room_id"],"p_action":"start","p_revision":open.1["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&not_playable).0,409);
    let occupied=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(occupied.0,200);
    assert_ne!(occupied.1["room_id"],original["room_id"]);
    assert_eq!(occupied.1["reused"],false);
    let ordered_questions=json!([q2,q]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2::jsonb WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    let forced=http_post(address,Some(&builder_token),mode,&json!({"p_build":build,"p_title":null,"p_teams":1,"p_force_new":true}));
    assert_eq!(forced.0,200);
    assert_ne!(forced.1["room_id"],occupied.1["room_id"]);
    let force_room=forced.1["room_id"].as_str().unwrap();
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET issues='[1]'::jsonb WHERE build_id=$1::text::uuid",&[&build]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    let phase:String=db.query_one("SELECT phase FROM public.org_next_rooms WHERE id=$1::text::uuid",&[&force_room]).unwrap().get(0);
    assert_eq!(phase,"lobby");
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET issues='[]' WHERE build_id=$1::text::uuid",&[&build]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARE owner_only=1 concurrent_reuse=1 refreshed_empty=1 occupied_not_reused=1 force_new=1 invalid_no_write=1 unconfirmed_start_denied=1");

    let intro_code=forced.1["code"].as_str().unwrap();
    let intro_code_args=json!({"p_code":intro_code});
    let intro_join=json!({"p_code":intro_code,"p_name":"Intro player"});
    assert_eq!(http_post(address,Some(&stranger),join,&intro_join).0,200);
    assert_eq!(http_post(address,Some(&other),join,&intro_join).0,200);
    let approve=json!({"p_room":force_room,"p_action":"confirm","p_input":{}});
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,&approve).1["confirmed"],true);
    let ready=http_post(address,Some(&builder_token),read,&intro_code_args).1;
    let start_intro=json!({"p_room":force_room,"p_action":"start","p_revision":ready["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&start_intro).1["phase"],"countdown");
    assert_eq!(http_post(address,Some(&builder_token),checked,&start_intro).0,409);
    let host_intro=http_post(address,Some(&builder_token),read,&intro_code_args).1;
    let player_intro=http_post(address,Some(&stranger),read,&intro_code_args).1;
    let screen_intro=http_post(address,None,screen,&intro_code_args).1;
    for pane in [&host_intro,&player_intro,&screen_intro]{
        assert_eq!(pane["phase"],"countdown");
        assert_eq!(pane["activity"]["type"],"round_intro");
        assert_eq!(pane["activity"]["title"],"Fixture");
        assert!(pane["question"].is_null());
        assert_eq!(pane["ends_at"],host_intro["ends_at"]);
        assert_eq!(pane["duration"],5);
    }
    let early=fenced(json!({"index":0}),"55555555-5555-4555-8555-555555555555");
    assert!(matches!(http_rpc(address,Some(&stranger),force_room,&early).0,403|409));
    let pause=json!({"p_room":force_room,"p_action":"pause","p_revision":host_intro["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&pause).1["paused"],true);
    let frozen=http_post(address,Some(&builder_token),read,&intro_code_args).1;
    assert_eq!(frozen["phase"],"countdown");
    assert_eq!(frozen["paused"],true);
    let resume=json!({"p_room":force_room,"p_action":"resume","p_revision":frozen["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&resume).1["paused"],false);
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",
      &[&force_room]).unwrap();
    let states=std::thread::scope(|scope|{
        let p=scope.spawn(||http_post(address,Some(&stranger),read,&intro_code_args));
        let s=scope.spawn(||http_post(address,None,screen,&intro_code_args));
        [p.join().unwrap(),s.join().unwrap()]
    });
    let question=&states[0].1;
    assert_eq!(question["phase"],"question");
    assert_eq!(states[1].1["phase"],"question");
    assert_eq!(question["ends_at"],states[1].1["ends_at"]);
    assert!(question["question"].get("correct").is_none());
    let generation=question["question_generation"].as_str().unwrap();
    assert_eq!(http_rpc(address,Some(&stranger),force_room,&fenced(json!({"index":0}),generation)),(200,json!({"accepted":true})));
    let count:i64=db.query_one("SELECT count(*) FROM public.org_next_answers WHERE room_id=$1::text::uuid",&[&force_room]).unwrap().get(0);
    assert_eq!(count,1);
    println!("PUBLIC_ANSWER_HTTP_PREPARED_INTRO confirmed=1 shared_countdown=1 private_question=1 early_denied=1 pause_resume=1 concurrent_open=1 fresh_generation=1 first_answer_accepted=1");
    let expire=|db:&mut postgres::Client| {
        db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",
          &[&force_room]).unwrap();
    };
    expire(db);
    let result1=http_post(address,None,screen,&intro_code_args).1;
    assert_eq!(result1["phase"],"result");
    assert_eq!(result1["answers_count"],1);
    expire(db);
    let question2=http_post(address,Some(&stranger),read,&intro_code_args).1;
    assert_eq!(question2["phase"],"question");
    assert_eq!(question2["index"],1);
    let generation2=question2["question_generation"].as_str().unwrap();
    assert_ne!(generation2,generation);
    assert_eq!(http_rpc(address,Some(&stranger),force_room,&fenced(json!({"index":0}),generation)).0,409);
    let mut answer2=fenced(json!({"index":1}),generation2);
    answer2["expected_question_index"]=json!(1);
    assert_eq!(http_rpc(address,Some(&stranger),force_room,&answer2).0,200);
    assert_eq!(http_rpc(address,Some(&other),force_room,&answer2).0,200);
    let result2=http_post(address,Some(&builder_token),read,&intro_code_args).1;
    assert_eq!(result2["phase"],"result");
    let next=json!({"p_room":force_room,"p_action":"next","p_revision":result2["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&next).1["phase"],"intermission");
    assert_eq!(http_post(address,Some(&builder_token),checked,&next).0,409);
    let host_stats=http_post(address,Some(&builder_token),read,&intro_code_args).1;
    let member_stats=http_post(address,Some(&stranger),read,&intro_code_args).1;
    let public_stats=http_post(address,None,screen,&intro_code_args).1;
    assert_eq!(public_stats["activity"]["type"],"round_stats");
    assert_eq!(public_stats["duration"],7);
    assert_eq!(public_stats["round_results"]["teams"][0]["score"],30);
    assert_eq!(public_stats["round_results"]["players"],json!([]));
    assert_eq!(member_stats["round_results"]["players"].as_array().unwrap().len(),1);
    assert_eq!(host_stats["round_results"]["players"].as_array().unwrap().len(),2);
    let freeze=json!({"p_room":force_room,"p_action":"pause","p_revision":host_stats["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&freeze).1["paused"],true);
    let frozen_stats=http_post(address,Some(&builder_token),read,&intro_code_args).1;
    assert_eq!(frozen_stats["phase"],"intermission");
    assert_eq!(frozen_stats["paused"],true);
    let unfreeze=json!({"p_room":force_room,"p_action":"resume","p_revision":frozen_stats["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&unfreeze).1["paused"],false);
    db.execute("UPDATE public.qwiz_room_activity SET entered_at=clock_timestamp()-interval '8 seconds' WHERE room_id=$1::text::uuid",
      &[&force_room]).unwrap();
    let final_views=std::thread::scope(|scope|{
        let p=scope.spawn(||http_post(address,Some(&stranger),read,&intro_code_args));
        let s=scope.spawn(||http_post(address,None,screen,&intro_code_args));
        [p.join().unwrap(),s.join().unwrap()]
    });
    for reply in &final_views {
        assert_eq!(reply.1["phase"],"finished");
        assert_eq!(reply.1["question_stats"].as_array().unwrap().len(),2);
        assert_eq!(reply.1["teams"][0]["score"],30);
    }
    assert!(matches!(http_rpc(address,Some(&stranger),force_room,&answer2).0,403|409));
    assert_eq!(public_state(db,force_room)["raw_receipts"],3);
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,200);
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FINALE expiry_reveal=1 next_index=1 stale_generation_denied=1 round_stats=1 aggregate_score=30 private_rows=1 stats_pause_resume=1 concurrent_finale=1 durable_receipts=3");

    let mut second_round=q2.clone();
    second_round["round_index"]=json!(1);
    let multiple=json!([q,second_round]);
    let cards=json!([
        {"type":"round","first_question":0,"settings":{},"title":"First"},
        {"type":"round","first_question":1,"settings":{},"title":"Second"}
    ]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2,timeline=$3 WHERE build_id=$1::text::uuid",
        &[&build,&multiple,&cards]).unwrap();
    let prepared=http_post(address,Some(&builder_token),prep,&body);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2,timeline=$3 WHERE build_id=$1::text::uuid",
        &[&build,&ordered_questions,&compiled]).unwrap();
    assert_eq!(prepared.0,200);
    let room=prepared.1["room_id"].as_str().unwrap();
    let code=prepared.1["code"].as_str().unwrap();
    let read_args=json!({"p_code":code});
    assert_eq!(http_post(address,Some(&stranger),join,&json!({"p_code":code,"p_name":"Round player"})).0,200);
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
        &json!({"p_room":room,"p_action":"confirm","p_input":{}})).0,200);
    let advance=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&read_args).1;
        http_post(address,Some(&builder_token),checked,
            &json!({"p_room":room,"p_action":action,"p_revision":state["control_revision"]})).1
    };
    assert_eq!(advance("start")["phase"],"countdown");
    for (index,title) in ["First","Second"].into_iter().enumerate() {
        let intro=http_post(address,None,screen,&read_args).1;
        assert_eq!(intro["activity"]["title"],title);
        assert!(intro["question"].is_null());
        assert_eq!(advance("next")["phase"],"question");
        let question=http_post(address,Some(&stranger),read,&read_args).1;
        assert_eq!(question["index"],index);
        let mut answer=fenced(json!({"index":if index==0 {1}else{0}}),question["question_generation"].as_str().unwrap());
        answer["expected_question_index"]=json!(index);
        assert_eq!(http_rpc(address,Some(&stranger),room,&answer).0,200);
        assert_eq!(advance("next")["phase"],"intermission");
        let stats=http_post(address,None,screen,&read_args).1;
        let team=&stats["round_results"]["teams"][0];
        assert_eq!(team["answers"],1);
        assert_eq!(team["score"],10);
        assert_eq!(team["total_score"],((index+1)*10) as i32);
        if index==0 {assert_eq!(advance("next")["phase"],"countdown");}
    }
    assert_eq!(advance("next")["phase"],"finished");
    assert_eq!(public_state(db,room)["raw_receipts"],2);
    println!("PUBLIC_ANSWER_HTTP_MULTIPLE_ROUNDS intro_per_card=1 question_index_preserved=1 round_answers_isolated=1");

    let multiple_choice=json!({"kind":"multi","prompt":"Выберите два ответа","options":["Альфа","Лишний ответ","Гамма"],
      "solution":{"correct_indices":[0,2]}});
    let invalid_multi=json!([{"kind":"multi","options":["A","B","C"],"solution":{"correct_indices":[0,0]}}]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2,timeline=$3 WHERE build_id=$1::text::uuid",
      &[&build,&invalid_multi,&compiled]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([multiple_choice])]).unwrap();
    let m=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(m.0,200);
    let mr=m.1["room_id"].as_str().unwrap();
    let mk=json!({"p_code":m.1["code"]});
    let join_multi=json!({"p_code":m.1["code"],"p_name":"Multi choice guest"});
    assert_eq!(http_post(address,Some(&stranger),join,&join_multi).0,200);
    assert_eq!(http_post(address,Some(&other),join,&join_multi).0,200);
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":mr,"p_action":"confirm","p_input":{}})).0,200);
    let control_multi=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&mk).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":mr,"p_action":action,"p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_multi("start")["phase"],"countdown");
    assert_eq!(control_multi("next")["phase"],"question");
    let player=http_post(address,Some(&stranger),read,&mk).1;
    let projector=http_post(address,None,screen,&mk).1;
    for audience in [&player,&projector] {
        assert_eq!(audience["question"]["kind"],"multi");
        assert_eq!(audience["question"]["prompt"],"Выберите два ответа");
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["question"].get("correct").is_none());
        assert!(audience["answer"].is_null());
    }
    let gen=player["question_generation"].as_str().unwrap();
    let wrong=fenced(json!({"indices":[0]}),gen);
    let good=fenced(json!({"indices":[2,0]}),gen);
    assert_eq!(http_rpc(address,Some(&stranger),mr,&wrong),(200,json!({"accepted":true})));
    assert_eq!(http_rpc(address,Some(&other),mr,&good),(200,json!({"accepted":true})));
    let reveal=http_post(address,None,screen,&mk).1;
    assert_eq!(reveal["phase"],"result");
    assert_eq!(reveal["answer"]["indices"],json!([0,2]));
    assert_eq!(reveal["answer"]["text"],"Альфа · Гамма");
    assert!(reveal["question"].get("solution").is_none());
    assert_eq!(control_multi("next")["phase"],"intermission");
    assert_eq!(control_multi("next")["phase"],"finished");
    let scored=public_state(db,mr);
    assert_eq!(scored["score"],10);
    assert_eq!(scored["raw_receipts"],2);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_MULTI invalid_key_denied=1 no_early_key=1 reversed_set_correct=1 subset_zero=1 original_label=1 durable_score=10");

    let text_card=json!({"kind":"text","prompt":"Введите название государства","options":[],
      "solution":{"answer":"Россия","alternatives":["Российская Федерация"]}});
    let broken_text=json!([{"kind":"text","prompt":"Fixture","solution":{"answer":"Россия","alternatives":[42]}}]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&broken_text]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([text_card])]).unwrap();
    let t=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(t.0,200);
    let room_text=t.1["room_id"].as_str().unwrap();
    let code_text=json!({"p_code":t.1["code"]});
    let join_text=json!({"p_code":t.1["code"],"p_name":"Text participant"});
    assert_eq!(http_post(address,Some(&stranger),join,&join_text).0,200);
    assert_eq!(http_post(address,Some(&other),join,&join_text).0,200);
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_text,"p_action":"confirm","p_input":{}})).0,200);
    let control_text=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_text).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_text,"p_action":action,"p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_text("start")["phase"],"countdown");
    assert_eq!(control_text("next")["phase"],"question");
    let player_t=http_post(address,Some(&stranger),read,&code_text).1;
    let projector_t=http_post(address,None,screen,&code_text).1;
    for audience in [&player_t,&projector_t] {
        assert_eq!(audience["question"]["kind"],"text");
        assert_eq!(audience["question"]["prompt"],"Введите название государства");
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["answer"].is_null());
        assert!(!audience.to_string().contains("Российская Федерация"));
    }
    let gen_t=player_t["question_generation"].as_str().unwrap();
    let bad_text=fenced(json!({"text":"неверный ответ"}),gen_t);
    let synonym=fenced(json!({"text":"  РОССИЙСКАЯ   ФЕДЕРАЦИЯ  "}),gen_t);
    assert_eq!(http_rpc(address,Some(&stranger),room_text,&bad_text),(200,json!({"accepted":true})));
    assert_eq!(http_rpc(address,Some(&other),room_text,&synonym),(200,json!({"accepted":true})));
    let reveal_t=http_post(address,None,screen,&code_text).1;
    assert_eq!(reveal_t["phase"],"result");
    assert_eq!(reveal_t["answer"]["text"],"Россия");
    assert_eq!(reveal_t["answer"]["indices"],json!([]));
    assert!(reveal_t["question"].get("solution").is_none());
    assert!(!reveal_t.to_string().contains("Российская Федерация"));
    assert_eq!(control_text("next")["phase"],"intermission");
    assert_eq!(control_text("next")["phase"],"finished");
    let saved_text=public_state(db,room_text);
    assert_eq!(saved_text["score"],10);
    assert_eq!(saved_text["raw_receipts"],2);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_TEXT invalid_key_denied=1 aliases_hidden=1 normalized_alias_accepted=1 wrong_zero=1 canonical_revealed=1 durable_score=10");

    let numeric_card=json!({"kind":"number","prompt":"Введите значение","options":[],
      "solution":{"answer":1.25,"tolerance":"0.05"}});
    let broken_number=json!([{"kind":"number","solution":{"answer":1.25,"tolerance":"не число"}}]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&broken_number]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([numeric_card])]).unwrap();
    let n=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(n.0,200);
    let room_number=n.1["room_id"].as_str().unwrap();
    let code_number=json!({"p_code":n.1["code"]});
    let join_number=json!({"p_code":n.1["code"],"p_name":"Numeric participant"});
    for token in [&stranger,&other,&linked]{
        assert_eq!(http_post(address,Some(token),join,&join_number).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_number,"p_action":"confirm","p_input":{}})).0,200);
    let control_number=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_number).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_number,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_number("start")["phase"],"countdown");
    assert_eq!(control_number("next")["phase"],"question");
    let player_n=http_post(address,Some(&stranger),read,&code_number).1;
    let projector_n=http_post(address,None,screen,&code_number).1;
    for audience in [&player_n,&projector_n]{
        assert_eq!(audience["question"]["kind"],"number");
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["answer"].is_null());
    }
    let gen_n=player_n["question_generation"].as_str().unwrap();
    let invalid=fenced(json!({"text":"1,3,0"}),gen_n);
    assert_eq!(http_rpc(address,Some(&stranger),room_number,&invalid).0,400);
    let outside=fenced(json!({"text":"1.3000000000000000001"}),gen_n);
    let upper=fenced(json!({"text":"1,30"}),gen_n);
    let lower=fenced(json!({"text":"1.20"}),gen_n);
    assert_eq!(http_rpc(address,Some(&stranger),room_number,&outside).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_number,&upper).0,200);
    assert_eq!(http_rpc(address,Some(&linked),room_number,&lower).0,200);
    let reveal_n=http_post(address,None,screen,&code_number).1;
    assert_eq!(reveal_n["phase"],"result");
    assert_eq!(reveal_n["answer"]["text"],"1.25");
    assert!(reveal_n["question"].get("solution").is_none());
    assert!(reveal_n["answer"].get("tolerance").is_none());
    assert_eq!(control_number("next")["phase"],"intermission");
    assert_eq!(control_number("next")["phase"],"finished");
    let saved_number=public_state(db,room_number);
    assert_eq!(saved_number["score"],20);
    assert_eq!(saved_number["raw_receipts"],3);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_NUMBER invalid_key_denied=1 no_early_key=1 malformed_no_receipt=1 upper_and_lower_inclusive=1 exact_outside_zero=1 canonical_revealed=1 durable_score=20");

    let ordering_card=json!({"kind":"order","prompt":"Расставьте события по порядку","options":["Третье","Первое","Второе"],
      "solution":{"order":["Первое","Второе","Третье"]}});
    let assembly_card=json!({"kind":"order","prompt":"Соберите флаг Франции","options":["#ef4135","#0055a4","#ffffff"],
        "flag_assembly":{"orientation":"vertical","colors":{"#ef4135":"#ef4135","#0055a4":"#0055a4","#ffffff":"#ffffff"}},
        "solution":{"order":["#0055a4","#ffffff","#ef4135"],"flag_mode":"assemble"}});
    for (marker,card,expected) in [
        ("ORDER",&ordering_card,["Первое","Второе","Третье"]),
        ("FLAG_ASSEMBLY",&assembly_card,["#0055a4","#ffffff","#ef4135"]),
    ]{
        let mut broken_card=card.clone();
        broken_card["solution"]["order"]=json!([expected[0]]);
        let broken_order=json!([broken_card]);
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&broken_order]).unwrap();
        assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([card])]).unwrap();
        let n=http_post(address,Some(&builder_token),prep,&body);
        assert_eq!(n.0,200);
        let room_order=n.1["room_id"].as_str().unwrap();
        let code_order=json!({"p_code":n.1["code"]});
        let join_order=json!({"p_code":n.1["code"],"p_name":"Ordering participant"});
        if marker=="FLAG_ASSEMBLY" {
            assert_eq!(http_post(address,Some(&linked),join,&join_order).0,200);
        }
        for token in [&stranger,&other]{
            assert_eq!(http_post(address,Some(token),join,&join_order).0,200);
        }
        assert_eq!(http_post(address,Some(&builder_token),lobby_action,
          &json!({"p_room":room_order,"p_action":"confirm","p_input":{}})).0,200);
        let control_order=|action:&str|{
            let state=http_post(address,Some(&builder_token),read,&code_order).1;
            http_post(address,Some(&builder_token),checked,&json!({"p_room":room_order,"p_action":action,
              "p_revision":state["control_revision"]})).1
        };
        assert_eq!(control_order("start")["phase"],"countdown");
        assert_eq!(control_order("next")["phase"],"question");
        let player_o=http_post(address,Some(&stranger),read,&code_order).1;
        let projector_o=http_post(address,None,screen,&code_order).1;
        for audience in [&player_o,&projector_o]{
            assert_eq!(audience["question"]["kind"],"order");
            assert_eq!(audience["question"]["options"],card["options"]);
            assert!(audience["question"].get("solution").is_none());
            assert!(audience["answer"].is_null());
        }
        let verdict="qwiz_my_question_result";
        let result_request=json!({"p_room":room_order,"p_index":0});
        if marker=="FLAG_ASSEMBLY" {
            assert_eq!(http_post(address,None,verdict,&result_request).0,401);
            assert_eq!(http_post(address,Some(&stranger),verdict,&result_request).0,409);
        }
        let gen_o=player_o["question_generation"].as_str().unwrap();
        let invalid=fenced(json!({"items":&expected[..2]}),gen_o);
        assert_eq!(http_rpc(address,Some(&stranger),room_order,&invalid).0,400);
        let reversed=fenced(json!({"items":[expected[2],expected[1],expected[0]]}),gen_o);
        let correct=fenced(json!({"items":expected}),gen_o);
        assert_eq!(http_rpc(address,Some(&stranger),room_order,&reversed).0,200);
        assert_eq!(http_rpc(address,Some(&other),room_order,&correct).0,200);
        if marker=="FLAG_ASSEMBLY" {
            assert_eq!(control_order("reveal")["phase"],"result");
            assert_eq!(http_post(address,Some(&stranger),verdict,&result_request),
                (200,json!({"answered":true,"correct":false})));
            assert_eq!(http_post(address,Some(&other),verdict,&result_request),
                (200,json!({"answered":true,"correct":true})));
            assert_eq!(http_post(address,Some(&linked),verdict,&result_request),
                (200,json!({"answered":false,"correct":false})));
            assert_eq!(http_post(address,Some(&builder_token),verdict,&result_request).0,403);
            assert_eq!(http_post(address,Some(&teacher),verdict,&result_request).0,403);
            assert_eq!(http_post(address,Some(&other),verdict,&json!({"p_room":room_order,"p_index":1})).0,400);
            println!("PUBLIC_ANSWER_HTTP_FLAG_ASSEMBLY_VERDICT own_only=1 early_denied=1 correct=1 incorrect=1 unanswered=1");
        }
        let reveal_o=http_post(address,None,screen,&code_order).1;
        assert_eq!(reveal_o["phase"],"result");
        assert_eq!(reveal_o["answer"]["text"],expected.join(" → "));
        if marker=="FLAG_ASSEMBLY" {
            assert_eq!(player_o["question"]["flag_assembly"],card["flag_assembly"]);
            assert_eq!(reveal_o["question"]["solution"],json!({"order":expected}));
        }else{
            assert!(reveal_o["question"].get("solution").is_none());
        }
        assert!(reveal_o["answer"]["indices"]==json!([]));
        assert_eq!(control_order("next")["phase"],"intermission");
        assert_eq!(control_order("next")["phase"],"finished");
        let saved_order=public_state(db,room_order);
        assert_eq!(saved_order["score"],10);
        assert_eq!(saved_order["raw_receipts"],2);
        let receipts=saved_order["receipts"].as_array().unwrap();
        assert!(receipts.iter().any(|r|r[1]==false && r[2]==0 && r[3]["items"]==reversed["items"]));
        assert!(receipts.iter().any(|r|r[1]==true && r[2]==10 && r[3]["items"]==correct["items"]));
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&ordered_questions]).unwrap();
        println!("PUBLIC_ANSWER_HTTP_PREPARED_{marker} invalid_key_denied=1 no_early_key=1 original_options=1 incomplete_no_receipt=1 reverse_zero=1 canonical_revealed=1 durable_score=10");
    }

    let matching_card=json!({"kind":"match","prompt":"Соотнесите столицу и страну","options":["Париж","Рим","Лиссабон"],
      "match_choices":["Италия","Испания","Португалия","Франция"],"solution":{"matches":["Франция","Италия","Португалия"]}});
    let broken_match=json!([{"kind":"match","options":["Париж","Рим"],"match_choices":["Италия","Франция"],
      "solution":{"matches":["Франция"]}}]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&broken_match]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([matching_card])]).unwrap();
    let n=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(n.0,200);
    let room_match=n.1["room_id"].as_str().unwrap();
    let code_match=json!({"p_code":n.1["code"]});
    let join_match=json!({"p_code":n.1["code"],"p_name":"Matching participant"});
    for token in [&stranger,&other]{
        assert_eq!(http_post(address,Some(token),join,&join_match).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_match,"p_action":"confirm","p_input":{}})).0,200);
    let control_match=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_match).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_match,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_match("start")["phase"],"countdown");
    assert_eq!(control_match("next")["phase"],"question");
    let player_m=http_post(address,Some(&stranger),read,&code_match).1;
    let projector_m=http_post(address,None,screen,&code_match).1;
    for audience in [&player_m,&projector_m]{
        assert_eq!(audience["question"]["kind"],"match");
        assert_eq!(audience["question"]["options"],json!(["Париж","Рим","Лиссабон"]));
        assert_eq!(audience["question"]["match_choices"],json!(["Италия","Испания","Португалия","Франция"]));
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["answer"].is_null());
    }
    let gen_m=player_m["question_generation"].as_str().unwrap();
    let invalid=fenced(json!({"items":["Франция","Италия"]}),gen_m);
    assert_eq!(http_rpc(address,Some(&stranger),room_match,&invalid).0,400);
    let swapped=fenced(json!({"items":["Италия","Франция","Португалия"]}),gen_m);
    let correct=fenced(json!({"items":["Франция","Италия","Португалия"]}),gen_m);
    assert_eq!(http_rpc(address,Some(&stranger),room_match,&swapped).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_match,&correct).0,200);
    let reveal_m=http_post(address,None,screen,&code_match).1;
    assert_eq!(reveal_m["phase"],"result");
    assert_eq!(reveal_m["answer"]["text"],"Париж → Франция; Рим → Италия; Лиссабон → Португалия");
    assert!(reveal_m["question"].get("solution").is_none());
    assert!(reveal_m["answer"]["indices"]==json!([]));
    assert_eq!(control_match("next")["phase"],"intermission");
    assert_eq!(control_match("next")["phase"],"finished");
    let saved_match=public_state(db,room_match);
    assert_eq!(saved_match["score"],10);
    assert_eq!(saved_match["raw_receipts"],2);
    let receipts=saved_match["receipts"].as_array().unwrap();
    assert!(receipts.iter().any(|r|r[1]==false && r[2]==0 && r[3]["items"]==swapped["items"]));
    assert!(receipts.iter().any(|r|r[1]==true && r[2]==10 && r[3]["items"]==correct["items"]));
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_MATCH invalid_key_denied=1 no_early_key=1 original_choices=1 distractor_retained=1 incomplete_no_receipt=1 swapped_zero=1 canonical_revealed=1 durable_score=10");

    let boolean_card=json!({"kind":"boolean","prompt":"Париж — столица Италии","options":["Верно","Неверно"],"correct":1});
    let broken_boolean=json!([{"kind":"boolean","options":["Верно","Неверно"],"correct":2}]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&broken_boolean]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([boolean_card])]).unwrap();
    let n=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(n.0,200);
    let room_boolean=n.1["room_id"].as_str().unwrap();
    let code_boolean=json!({"p_code":n.1["code"]});
    let join_boolean=json!({"p_code":n.1["code"],"p_name":"Boolean participant"});
    for token in [&stranger,&other]{
        assert_eq!(http_post(address,Some(token),join,&join_boolean).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_boolean,"p_action":"confirm","p_input":{}})).0,200);
    let control_boolean=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_boolean).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_boolean,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_boolean("start")["phase"],"countdown");
    assert_eq!(control_boolean("next")["phase"],"question");
    let player_b=http_post(address,Some(&stranger),read,&code_boolean).1;
    let projector_b=http_post(address,None,screen,&code_boolean).1;
    for audience in [&player_b,&projector_b]{
        assert_eq!(audience["question"]["kind"],"boolean");
        assert_eq!(audience["question"]["options"],json!(["Верно","Неверно"]));
        assert!(audience["question"].get("correct").is_none());
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["answer"].is_null());
    }
    let gen_b=player_b["question_generation"].as_str().unwrap();
    let invalid=fenced(json!({"index":2}),gen_b);
    assert_eq!(http_rpc(address,Some(&stranger),room_boolean,&invalid).0,400);
    let wrong=fenced(json!({"index":0}),gen_b);
    let correct=fenced(json!({"index":1}),gen_b);
    assert_eq!(http_rpc(address,Some(&stranger),room_boolean,&wrong).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_boolean,&correct).0,200);
    let reveal_b=http_post(address,None,screen,&code_boolean).1;
    assert_eq!(reveal_b["phase"],"result");
    assert_eq!(reveal_b["answer"]["text"],"Неверно");
    assert!(reveal_b["question"].get("solution").is_none());
    assert_eq!(reveal_b["answer"]["indices"],json!([1]));
    assert_eq!(control_boolean("next")["phase"],"intermission");
    assert_eq!(control_boolean("next")["phase"],"finished");
    let saved_boolean=public_state(db,room_boolean);
    assert_eq!(saved_boolean["score"],10);
    assert_eq!(saved_boolean["raw_receipts"],2);
    let receipts=saved_boolean["receipts"].as_array().unwrap();
    assert!(receipts.iter().any(|r|r[1]==false && r[2]==0 && r[3]["index"]==wrong["index"]));
    assert!(receipts.iter().any(|r|r[1]==true && r[2]==10 && r[3]["index"]==correct["index"]));
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_BOOLEAN invalid_key_denied=1 no_early_key=1 original_labels=1 invalid_index_no_receipt=1 wrong_zero=1 canonical_revealed=1 durable_score=10");

    let poll_card=json!({"kind":"poll","prompt":"Какую тему сыграем дальше?","options":["Кино","География","Музыка"]});
    let broken_poll=json!([{"kind":"poll","options":["Кино"]}]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&broken_poll]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([poll_card])]).unwrap();
    let n=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(n.0,200);
    let room_poll=n.1["room_id"].as_str().unwrap();
    let code_poll=json!({"p_code":n.1["code"]});
    let join_poll=json!({"p_code":n.1["code"],"p_name":"Poll participant"});
    for token in [&stranger,&other]{
        assert_eq!(http_post(address,Some(token),join,&join_poll).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_poll,"p_action":"confirm","p_input":{}})).0,200);
    let control_poll=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_poll).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_poll,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_poll("start")["phase"],"countdown");
    assert_eq!(control_poll("next")["phase"],"question");
    let player_v=http_post(address,Some(&stranger),read,&code_poll).1;
    let projector_v=http_post(address,None,screen,&code_poll).1;
    for audience in [&player_v,&projector_v]{
        assert_eq!(audience["question"]["kind"],"poll");
        assert_eq!(audience["question"]["options"],json!(["Кино","География","Музыка"]));
        assert!(audience["question"].get("correct").is_none());
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["answer"].is_null());
    }
    let gen_v=player_v["question_generation"].as_str().unwrap();
    let invalid=fenced(json!({"index":3}),gen_v);
    assert_eq!(http_rpc(address,Some(&stranger),room_poll,&invalid).0,400);
    let first_vote=fenced(json!({"index":0}),gen_v);
    let second_vote=fenced(json!({"index":1}),gen_v);
    assert_eq!(http_rpc(address,Some(&stranger),room_poll,&first_vote).0,200);
    assert_eq!(http_rpc(address,Some(&stranger),room_poll,&second_vote),(409,json!({"error":"answer_already_accepted"})));
    assert_eq!(http_post(address,Some(&builder_token),read,&code_poll).1["answers_count"],1);
    assert_eq!(http_rpc(address,Some(&other),room_poll,&second_vote).0,200);
    let reveal_v=http_post(address,None,screen,&code_poll).1;
    assert_eq!(reveal_v["phase"],"result");
    assert_eq!(reveal_v["answers_count"],2);
    assert_eq!(reveal_v["answer"]["text"],"Голосование завершено");
    assert!(reveal_v["question"].get("solution").is_none());
    assert_eq!(reveal_v["answer"]["indices"],json!([]));
    assert_eq!(control_poll("next")["phase"],"intermission");
    assert_eq!(control_poll("next")["phase"],"finished");
    let saved_poll=public_state(db,room_poll);
    assert_eq!(saved_poll["score"],0);
    assert_eq!(saved_poll["raw_receipts"],2);
    let receipts=saved_poll["receipts"].as_array().unwrap();
    assert!(receipts.iter().any(|r|r[1]==false && r[2]==0 && r[3]["index"]==first_vote["index"]));
    assert!(receipts.iter().any(|r|r[1]==false && r[2]==0 && r[3]["index"]==second_vote["index"]));
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_POLL invalid_options_denied=1 no_key=1 invalid_index_no_receipt=1 duplicate_denied=1 votes=2 score=0");

    let estimate_card=json!({"kind":"estimate","prompt":"Оцените температуру","options":[],
      "solution":{"answer":"-12.50","tolerance":0.25}});
    let broken_estimate=json!([{"kind":"estimate","solution":{"answer":"-12.50","tolerance":"не число"}}]);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&broken_estimate]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([estimate_card])]).unwrap();
    let n=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(n.0,200);
    let room_estimate=n.1["room_id"].as_str().unwrap();
    let code_estimate=json!({"p_code":n.1["code"]});
    let join_estimate=json!({"p_code":n.1["code"],"p_name":"Estimate participant"});
    for token in [&stranger,&other,&linked]{
        assert_eq!(http_post(address,Some(token),join,&join_estimate).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_estimate,"p_action":"confirm","p_input":{}})).0,200);
    let control_estimate=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_estimate).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_estimate,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_estimate("start")["phase"],"countdown");
    assert_eq!(control_estimate("next")["phase"],"question");
    let player_est=http_post(address,Some(&stranger),read,&code_estimate).1;
    let projector_est=http_post(address,None,screen,&code_estimate).1;
    for audience in [&player_est,&projector_est]{
        assert_eq!(audience["question"]["kind"],"estimate");
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["answer"].is_null());
    }
    let gen_est=player_est["question_generation"].as_str().unwrap();
    let invalid=fenced(json!({"text":"-12,2,5"}),gen_est);
    assert_eq!(http_rpc(address,Some(&stranger),room_estimate,&invalid).0,400);
    let outside=fenced(json!({"text":"-12.7500000000000000001"}),gen_est);
    let upper=fenced(json!({"text":"-12,25"}),gen_est);
    let lower=fenced(json!({"text":"-12.75"}),gen_est);
    assert_eq!(http_rpc(address,Some(&stranger),room_estimate,&outside).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_estimate,&upper).0,200);
    assert_eq!(http_rpc(address,Some(&linked),room_estimate,&lower).0,200);
    let reveal_est=http_post(address,None,screen,&code_estimate).1;
    assert_eq!(reveal_est["phase"],"result");
    assert_eq!(reveal_est["answer"]["text"],"-12.50");
    assert!(reveal_est["question"].get("solution").is_none());
    assert!(reveal_est["answer"].get("tolerance").is_none());
    assert_eq!(control_estimate("next")["phase"],"intermission");
    assert_eq!(control_estimate("next")["phase"],"finished");
    let saved_estimate=public_state(db,room_estimate);
    assert_eq!(saved_estimate["score"],20);
    assert_eq!(saved_estimate["raw_receipts"],3);
    let estimates=saved_estimate["receipts"].as_array().unwrap();
    for (payload,points) in [(&outside,0),(&upper,10),(&lower,10)] {
        assert!(estimates.iter().any(|r|r[2]==points && r[3]["text"]==payload["text"]));
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_ESTIMATE invalid_key_denied=1 no_early_key=1 malformed_no_receipt=1 negative_edges_inclusive=1 exact_outside_zero=1 canonical_revealed=1 durable_score=20");

    let date_card=json!({"kind":"date","prompt":"Когда состоялся первый полёт человека в космос?","options":[],
      "solution":{"answer":"12.04.1961","alternatives":["1961-04-12","12 апреля 1961"]}});
    let riddle_card=json!({"kind":"riddle","prompt":"Что можно увидеть с закрытыми глазами?","options":[],
      "solution":{"answer":"Сон","alternatives":["ночное видение","сновидение"]}});
    let puzzle_card=json!({"kind":"puzzle","prompt":"Чему равна сумма двух и трех?","options":[],
      "solution":{"answer":"5","alternatives":["пять","пятерка"]}});
    let blitz_card=json!({"kind":"blitz","prompt":"Как называется столица Италии?","duration":10,"options":[],
      "solution":{"answer":"Рим","alternatives":["Roma","Rome"]}});
    for (marker,kind,card,canonical,alias,normalized,second_alias,wrong) in [
        ("DATE","date",&date_card,"12.04.1961","12 апреля 1961","  12   АПРЕЛЯ  1961  ","1961-04-12","12/04/1961"),
        ("RIDDLE","riddle",&riddle_card,"Сон","ночное видение","  НОЧНОЕ   ВИДЕНИЕ  ","сновидение","темноту"),
        ("PUZZLE","puzzle",&puzzle_card,"5","пять","  ПЯТЬ  ","пятерка","шесть"),
        ("BLITZ","blitz",&blitz_card,"Рим","Roma","  ROMA  ","Rome","Милан"),
    ] {
        let mut broken_card=card.clone();
        broken_card["solution"]["alternatives"]=json!([42]);
        let broken_date=json!([broken_card]);
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&broken_date]).unwrap();
        assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([card])]).unwrap();
        let t=http_post(address,Some(&builder_token),prep,&body);
        assert_eq!(t.0,200);
        let room_date=t.1["room_id"].as_str().unwrap();
        let code_date=json!({"p_code":t.1["code"]});
        let join_date=json!({"p_code":t.1["code"],"p_name":"Date participant"});
        assert_eq!(http_post(address,Some(&stranger),join,&join_date).0,200);
        assert_eq!(http_post(address,Some(&other),join,&join_date).0,200);
        assert_eq!(http_post(address,Some(&linked),join,&join_date).0,200);
        assert_eq!(http_post(address,Some(&builder_token),lobby_action,
          &json!({"p_room":room_date,"p_action":"confirm","p_input":{}})).0,200);
        let control_date=|action:&str|{
            let state=http_post(address,Some(&builder_token),read,&code_date).1;
            http_post(address,Some(&builder_token),checked,&json!({"p_room":room_date,"p_action":action,"p_revision":state["control_revision"]})).1
        };
        assert_eq!(control_date("start")["phase"],"countdown");
        assert_eq!(control_date("next")["phase"],"question");
        let player_d=http_post(address,Some(&stranger),read,&code_date).1;
        let projector_d=http_post(address,None,screen,&code_date).1;
        for audience in [&player_d,&projector_d] {
            assert_eq!(audience["question"]["kind"],kind);
            assert_eq!(audience["question"]["prompt"],card["prompt"]);
            assert!(audience["question"].get("solution").is_none());
            assert!(audience["answer"].is_null());
            assert!(!audience.to_string().contains(alias));
            assert!(!audience.to_string().contains(second_alias));
        }
        let gen_d=player_d["question_generation"].as_str().unwrap();
        let bad_text=fenced(json!({"text":wrong}),gen_d);
        let synonym=fenced(json!({"text":normalized}),gen_d);
        assert_eq!(http_rpc(address,Some(&stranger),room_date,&bad_text),(200,json!({"accepted":true})));
        assert_eq!(http_rpc(address,Some(&other),room_date,&synonym),(200,json!({"accepted":true})));
        let iso=fenced(json!({"text":second_alias}),gen_d);
        assert_eq!(http_rpc(address,Some(&linked),room_date,&iso),(200,json!({"accepted":true})));
        let reveal_d=http_post(address,None,screen,&code_date).1;
        assert_eq!(reveal_d["phase"],"result");
        assert_eq!(reveal_d["answer"]["text"],canonical);
        assert_eq!(reveal_d["answer"]["indices"],json!([]));
        assert!(reveal_d["question"].get("solution").is_none());
        assert!(!reveal_d.to_string().contains(alias));
        assert!(!reveal_d.to_string().contains(second_alias));
        assert_eq!(control_date("next")["phase"],"intermission");
        assert_eq!(control_date("next")["phase"],"finished");
        let saved_date=public_state(db,room_date);
        assert_eq!(saved_date["score"],20);
        assert_eq!(saved_date["raw_receipts"],3);
        let dates=saved_date["receipts"].as_array().unwrap();
        for (payload,points) in [(&bad_text,0),(&synonym,10),(&iso,10)] {
            assert!(dates.iter().any(|r|r[2]==points && r[3]["text"]==payload["text"]));
        }
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&ordered_questions]).unwrap();
        println!("PUBLIC_ANSWER_HTTP_PREPARED_{marker} invalid_key_denied=1 aliases_hidden=1 normalized_alias_accepted=1 second_alias_accepted=1 unlisted_format_zero=1 canonical_revealed=1 durable_score=20");
    }

    let hotspot_card=json!({"kind":"hotspot","prompt":"Укажите центр эмблемы","options":[],
      "media_url":"https://qwiz-test.invalid/hotspot.svg","solution":{"x":50,"y":50,"radius":7.5}});
    let mut broken_hotspot=hotspot_card.clone();
    broken_hotspot["solution"]["radius"]=json!(0);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([broken_hotspot])]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&body).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([hotspot_card])]).unwrap();
    let launch_spot=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_spot.0,200);
    let room_spot=launch_spot.1["room_id"].as_str().unwrap();
    let code_spot=json!({"p_code":launch_spot.1["code"]});
    let join_spot=json!({"p_code":launch_spot.1["code"],"p_name":"Hotspot participant"});
    for token in [&stranger,&other]{
        assert_eq!(http_post(address,Some(token),join,&join_spot).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_spot,"p_action":"confirm","p_input":{}})).0,200);
    let control_spot=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_spot).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_spot,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_spot("start")["phase"],"countdown");
    assert_eq!(control_spot("next")["phase"],"question");
    let player_spot=http_post(address,Some(&stranger),read,&code_spot).1;
    let projector_spot=http_post(address,None,screen,&code_spot).1;
    for audience in [&player_spot,&projector_spot]{
        assert_eq!(audience["question"]["kind"],"hotspot");
        assert_eq!(audience["question"]["media_url"],"https://qwiz-test.invalid/hotspot.svg");
        assert!(audience["question"].get("solution").is_none());
        assert!(audience["answer"].is_null());
    }
    let gen_spot=player_spot["question_generation"].as_str().unwrap();
    let invalid=fenced(json!({"x":101,"y":50}),gen_spot);
    assert_eq!(http_rpc(address,Some(&stranger),room_spot,&invalid).0,400);
    let miss=fenced(json!({"x":57.51,"y":50}),gen_spot);
    let on_edge=fenced(json!({"x":57.5,"y":50}),gen_spot);
    assert_eq!(http_rpc(address,Some(&stranger),room_spot,&miss).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_spot,&on_edge).0,200);
    let reveal_spot=http_post(address,None,screen,&code_spot).1;
    assert_eq!(reveal_spot["phase"],"result");
    assert_eq!(reveal_spot["answer"]["text"],"Правильная область отмечена на иллюстрации");
    assert_eq!(reveal_spot["answer"]["hotspot"],json!({"x":50,"y":50,"radius":7.5}));
    assert!(reveal_spot["question"].get("solution").is_none());
    assert_eq!(control_spot("next")["phase"],"intermission");
    assert_eq!(control_spot("next")["phase"],"finished");
    let saved_spot=public_state(db,room_spot);
    assert_eq!(saved_spot["raw_receipts"],2);
    assert_eq!(saved_spot["score"],10);
    let spots=saved_spot["receipts"].as_array().unwrap();
    for (payload,points) in [(&miss,0),(&on_edge,10)] {
        assert!(spots.iter().any(|r|r[2]==points && r[3]["x"]==payload["x"]));
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_HOTSPOT invalid_key_denied=1 no_early_coordinates=1 out_of_bounds_no_receipt=1 edge_correct=1 just_outside_zero=1 region_revealed=1");

    let video_card=json!({"kind":"video","prompt":"Узнайте кинофрагмент","options":["Первый фильм","Второй фильм"],
        "media_url":"https://qwiz-test.invalid/missing.mp4","illustration_url":"https://qwiz-test.invalid/still.svg","correct":0});
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([video_card])]).unwrap();
    let launch_video=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_video.0,200);
    let room_video=launch_video.1["room_id"].as_str().unwrap();
    let code_video=json!({"p_code":launch_video.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_video.1["code"],"p_name":"Viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_video,"p_action":"confirm","p_input":{}})).0,200);
    let control_video=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_video).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_video,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_video("start")["phase"],"countdown");
    assert_eq!(control_video("next")["phase"],"question");
    let player_video=http_post(address,Some(&stranger),read,&code_video).1;
    let projector_video=http_post(address,None,screen,&code_video).1;
    assert_eq!(player_video["cinema_mode"],"waiting");
    assert!(player_video["ends_at"].is_null());
    assert!(player_video["question"].get("media_url").is_none());
    assert_eq!(player_video["question"]["illustration_url"],"https://qwiz-test.invalid/still.svg");
    assert_eq!(projector_video["question"]["media_url"],"https://qwiz-test.invalid/missing.mp4");
    assert!(projector_video["answer"].is_null());
    assert!(projector_video["question"].get("correct").is_none());
    let control_key:String=db.query_one("SELECT control_key::text FROM public.qwiz_cinema_projector_keys WHERE room_id=$1::text::uuid",&[&room_video]).unwrap().get(0);
    let mut ready=json!({"p_code":launch_video.1["code"],"p_index":0,"p_expected":player_video["cinema_wait_until"],"p_mode":"video"});
    assert_eq!(http_post(address,None,"qwiz_cinema_ready",&ready),(200,json!(false)));
    assert_eq!(http_post(address,Some(&stranger),"qwiz_cinema_ready",&ready),(200,json!(false)));
    ready["p_key"]=json!(control_key);
    ready["p_index"]=json!(1);
    assert_eq!(http_post(address,None,"qwiz_cinema_ready",&ready),(200,json!(false)));
    ready["p_index"]=json!(0);
    assert_eq!(http_post(address,None,"qwiz_cinema_ready",&ready),(200,json!(true)));
    let started=http_post(address,None,screen,&code_video).1;
    assert_eq!(started["cinema_mode"],"video");
    assert!(started["ends_at"].is_string());
    ready["p_mode"]=json!("frame");
    assert_eq!(http_post(address,None,"qwiz_cinema_ready",&ready),(200,json!(true)));
    assert_eq!(http_post(address,None,"qwiz_cinema_ready",&ready),(200,json!(false)));
    let frame=http_post(address,None,screen,&code_video).1;
    assert_eq!(frame["cinema_mode"],"frame");
    assert_eq!(frame["ends_at"],started["ends_at"]);
    let answer=fenced(json!({"index":0}),player_video["question_generation"].as_str().unwrap());
    assert_eq!(http_rpc(address,Some(&stranger),room_video,&answer).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_video,&answer).0,200);
    assert_eq!(http_post(address,None,screen,&code_video).1["answer"]["text"],"Первый фильм");
    assert_eq!(control_video("next")["phase"],"intermission");
    assert_eq!(control_video("next")["phase"],"finished");
    assert_eq!(public_state(db,room_video)["score"],20);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_VIDEO player_still_only=1 projector_video=1 wrong_role_denied=1 stale_denied=1 video_started=1 fallback_deadline_preserved=1 repeat_denied=1 durable_score=20");

    let flag_card=json!({"kind":"flag","prompt":"Флаг какой страны показан?","options":["Польша","Франция","Италия","Греция"],
        "media_url":"https://qwiz-test.invalid/flag.svg","illustration_url":"","correct":1,
        "flag_visual":null,"flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "solution":{"flag_mode":"country","correct":1,"private_fixture":"host-only"}});
    for excluded in ["memory","assemble","picker"] {
        let mut bad=flag_card.clone();
        bad["solution"]["flag_mode"]=json!(excluded);
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([bad])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&flag_card])]).unwrap();
    let launch_flag=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_flag.0,200);
    let room_flag=launch_flag.1["room_id"].as_str().unwrap();
    let code_flag=json!({"p_code":launch_flag.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_flag.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_flag,"p_action":"confirm","p_input":{}})).0,200);
    let control_flag=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_flag).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_flag,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_flag("start")["phase"],"countdown");
    assert_eq!(control_flag("next")["phase"],"question");
    let player_flag=http_post(address,Some(&stranger),read,&code_flag).1;
    let projector_flag=http_post(address,None,screen,&code_flag).1;
    for view in [&player_flag,&projector_flag] {
        assert_eq!(view["question"]["kind"],"flag");
        assert_eq!(view["question"]["media_url"],flag_card["media_url"]);
        assert_eq!(view["question"]["options"],flag_card["options"]);
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_flag["question_generation"].as_str().unwrap();
    let flag_answer=|index|fenced(json!({"index":index}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag,&flag_answer(4)).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag,&flag_answer(0)).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_flag,&flag_answer(1)).0,200);
    let visible_flag=http_post(address,None,screen,&code_flag).1;
    assert_eq!(visible_flag["answer"]["text"],"Франция");
    assert_eq!(visible_flag["answer"]["indices"],json!([1]));
    assert_eq!(control_flag("next")["phase"],"intermission");
    assert_eq!(control_flag("next")["phase"],"finished");
    let saved_flag=public_state(db,room_flag);
    assert_eq!(saved_flag["raw_receipts"],2);
    assert_eq!(saved_flag["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG compiler_shape=1 wrong_zero=1 invalid_no_receipt=1 key_hidden=1 modes_excluded=1 score=10");

    let similar_card=json!({"kind":"flag","prompt":"Выберите флаг Румынии среди похожих флагов","correct":2,
        "media_url":"","illustration_url":"","flag_visual":null,"flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "options":[{"image_url":"https://qwiz-test.invalid/flags/td.svg"},{"image_url":"https://qwiz-test.invalid/flags/md.svg"},
            {"image_url":"https://qwiz-test.invalid/flags/ro.svg"},{"image_url":"https://qwiz-test.invalid/flags/ad.svg"}],
        "solution":{"flag_mode":"similar","correct":2,"option_labels":["Чад","Молдова","Румыния","Андорра"]}});
    let mut invalid_similar=similar_card.clone();
    invalid_similar["options"][0]["label"]=json!("Чад");
    let mut duplicate=similar_card.clone();
    duplicate["options"][0]=similar_card["options"][2].clone();
    for invalid in [invalid_similar,duplicate] {
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&similar_card])]).unwrap();
    let launch_similar=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_similar.0,200);
    let room_similar=launch_similar.1["room_id"].as_str().unwrap();
    let code_similar=json!({"p_code":launch_similar.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_similar.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_similar,"p_action":"confirm","p_input":{}})).0,200);
    let control_similar=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_similar).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_similar,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_similar("start")["phase"],"countdown");
    assert_eq!(control_similar("next")["phase"],"question");
    let player_similar=http_post(address,Some(&stranger),read,&code_similar).1;
    let projector_similar=http_post(address,None,screen,&code_similar).1;
    for view in [&player_similar,&projector_similar] {
        assert_eq!(view["question"]["options"],similar_card["options"]);
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_similar["question_generation"].as_str().unwrap();
    let similar_answer=|index|fenced(json!({"index":index}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_similar,&similar_answer(4)).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_similar,&similar_answer(0)).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_similar,&similar_answer(2)).0,200);
    let revealed=http_post(address,None,screen,&code_similar).1;
    assert_eq!(revealed["answer"]["text"],"Румыния");
    assert_eq!(revealed["answer"]["indices"],json!([2]));
    assert_eq!(revealed["answer"]["image_url"],similar_card["options"][2]["image_url"]);
    assert_eq!(control_similar("next")["phase"],"intermission");
    assert_eq!(control_similar("next")["phase"],"finished");
    let saved_similar=public_state(db,room_similar);
    assert_eq!(saved_similar["raw_receipts"],2);
    assert_eq!(saved_similar["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_SIMILAR duplicate_denied=1 embedded_label_denied=1 invalid_no_receipt=1 wrong_zero=1 labels_hidden=1 image_reveal=1 score=10");

    let colors_card=json!({"kind":"flag","prompt":"Выберите правильный порядок цветных полос","correct":2,
        "media_url":"","illustration_url":"","flag_visual":null,"flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "options":[{"orientation":"vertical","stripes":["#FFFFFF","#0055A4","#EF4135"]},
            {"orientation":"vertical","stripes":["#EF4135","#FFFFFF","#0055A4"]},
            {"orientation":"vertical","stripes":["#0055A4","#FFFFFF","#EF4135"]},
            {"orientation":"vertical","stripes":["#0055A4","#EF4135","#FFFFFF"]}],
        "solution":{"flag_mode":"colors","correct":2,"option_labels":["Первая скрытая подпись","Вторая скрытая подпись",
            "Авторская подпись к верным полосам","Четвертая скрытая подпись"]}});
    let mut invalid_colors=colors_card.clone();
    invalid_colors["options"][0]["stripes"][1]=json!("#FFFF");
    let mut mixed=colors_card.clone();
    mixed["options"][0]["orientation"]=json!("horizontal");
    for invalid in [invalid_colors,mixed] {
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&colors_card])]).unwrap();
    let launch_colors=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_colors.0,200);
    let room_colors=launch_colors.1["room_id"].as_str().unwrap();
    let code_colors=json!({"p_code":launch_colors.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_colors.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_colors,"p_action":"confirm","p_input":{}})).0,200);
    let control_colors=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_colors).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_colors,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_colors("start")["phase"],"countdown");
    assert_eq!(control_colors("next")["phase"],"question");
    let player_colors=http_post(address,Some(&stranger),read,&code_colors).1;
    let projector_colors=http_post(address,None,screen,&code_colors).1;
    for view in [&player_colors,&projector_colors] {
        assert_eq!(view["question"]["options"],colors_card["options"]);
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_colors["question_generation"].as_str().unwrap();
    let colors_answer=|index|fenced(json!({"index":index}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_colors,&colors_answer(4)).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_colors,&colors_answer(0)).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_colors,&colors_answer(2)).0,200);
    let revealed=http_post(address,None,screen,&code_colors).1;
    assert_eq!(revealed["answer"]["text"],"Авторская подпись к верным полосам");
    assert_eq!(revealed["answer"]["indices"],json!([2]));
    assert!(revealed["answer"]["image_url"].is_null());
    assert_eq!(control_colors("next")["phase"],"intermission");
    assert_eq!(control_colors("next")["phase"],"finished");
    let saved_colors=public_state(db,room_colors);
    assert_eq!(saved_colors["raw_receipts"],2);
    assert_eq!(saved_colors["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_COLORS bad_palette_denied=1 mixed_orientation_denied=1 invalid_no_receipt=1 wrong_zero=1 labels_hidden=1 stripe_reveal=1 score=10");

    let visual=json!({"type":"symbol","x":47,"y":54,"zoom":2.5});
    let symbol_card=json!({"kind":"flag","prompt":"Чей герб на флаге?","correct":2,
        "media_url":"https://qwiz-test.invalid/flags/al.svg","illustration_url":"","flag_visual":visual,
        "flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "options":["Черногория","Сербия","Албания","Молдова"],
        "solution":{"flag_mode":"symbols","correct":2,"flag_visual":visual}});
    let mut invalid_symbol=symbol_card.clone();
    invalid_symbol["flag_visual"]["x"]=json!(95);
    let mut wrong_type=symbol_card.clone();
    wrong_type["flag_visual"]["type"]=json!("crop");
    wrong_type["flag_visual"]["pixels"]=json!(24);
    wrong_type["solution"]["flag_visual"]=wrong_type["flag_visual"].clone();
    for invalid in [invalid_symbol,wrong_type] {
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&symbol_card])]).unwrap();
    let launch_symbol=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_symbol.0,200);
    let room_symbol=launch_symbol.1["room_id"].as_str().unwrap();
    let code_symbol=json!({"p_code":launch_symbol.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_symbol.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_symbol,"p_action":"confirm","p_input":{}})).0,200);
    let control_symbol=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_symbol).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_symbol,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_symbol("start")["phase"],"countdown");
    assert_eq!(control_symbol("next")["phase"],"question");
    let player_symbol=http_post(address,Some(&stranger),read,&code_symbol).1;
    let projector_symbol=http_post(address,None,screen,&code_symbol).1;
    for view in [&player_symbol,&projector_symbol] {
        assert_eq!(view["question"]["options"],symbol_card["options"]);
        assert_eq!(view["question"]["flag_visual"],visual);
        assert_eq!(view["question"]["media_url"],symbol_card["media_url"]);
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_symbol["question_generation"].as_str().unwrap();
    let symbol_answer=|index|fenced(json!({"index":index}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_symbol,&symbol_answer(4)).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_symbol,&symbol_answer(0)).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_symbol,&symbol_answer(2)).0,200);
    let revealed=http_post(address,None,screen,&code_symbol).1;
    assert_eq!(revealed["answer"]["text"],"Албания");
    assert_eq!(revealed["answer"]["indices"],json!([2]));
    assert!(revealed["answer"]["image_url"].is_null());
    assert_eq!(control_symbol("next")["phase"],"intermission");
    assert_eq!(control_symbol("next")["phase"],"finished");
    let saved_symbol=public_state(db,room_symbol);
    assert_eq!(saved_symbol["raw_receipts"],2);
    assert_eq!(saved_symbol["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_SYMBOL bad_focus_denied=1 wrong_visual_type_denied=1 invalid_no_receipt=1 wrong_zero=1 answer_hidden=1 symbol_metadata=1 score=10");

    let crop_visual=json!({"type":"crop","x":35,"y":68,"zoom":3,"pixels":14});
    let pixel_visual=json!({"type":"pixel","x":61,"y":42,"zoom":2,"pixels":48});
    let crop_card=json!({"kind":"flag","prompt":"Узнайте флаг по скрытому фрагменту","correct":2,
        "media_url":"https://qwiz-test.invalid/flags/me.svg","illustration_url":"","flag_visual":crop_visual,
        "flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "options":["Албания","Сербия","Черногория","Молдова"],
        "solution":{"flag_mode":"fragments","correct":2,"flag_visual":crop_visual}});
    let mut pixel_card=crop_card.clone();
    pixel_card["prompt"]=json!("Узнайте пикселизированный флаг");
    pixel_card["media_url"]=json!("https://qwiz-test.invalid/flags/mk.svg");
    pixel_card["options"][2]=json!("Северная Македония");
    pixel_card["flag_visual"]=pixel_visual.clone();
    pixel_card["solution"]["flag_visual"]=pixel_visual;
    for pixels in [13,49] {
        let mut invalid=pixel_card.clone();
        invalid["flag_visual"]["pixels"]=json!(pixels);
        invalid["solution"]["flag_visual"]["pixels"]=json!(pixels);
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    for fragment_card in [&crop_card,&pixel_card] {
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([fragment_card])]).unwrap();
        let launch_fragment=http_post(address,Some(&builder_token),prep,&body);
        assert_eq!(launch_fragment.0,200);
        let room_fragment=launch_fragment.1["room_id"].as_str().unwrap();
        let code_fragment=json!({"p_code":launch_fragment.1["code"]});
        for token in [&stranger,&other] {
            assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_fragment.1["code"],"p_name":"Flag viewer"})).0,200);
        }
        assert_eq!(http_post(address,Some(&builder_token),lobby_action,
          &json!({"p_room":room_fragment,"p_action":"confirm","p_input":{}})).0,200);
        let control_fragment=|action:&str|{
            let state=http_post(address,Some(&builder_token),read,&code_fragment).1;
            http_post(address,Some(&builder_token),checked,&json!({"p_room":room_fragment,"p_action":action,
              "p_revision":state["control_revision"]})).1
        };
        assert_eq!(control_fragment("start")["phase"],"countdown");
        assert_eq!(control_fragment("next")["phase"],"question");
        let player_fragment=http_post(address,Some(&stranger),read,&code_fragment).1;
        let projector_fragment=http_post(address,None,screen,&code_fragment).1;
        for view in [&player_fragment,&projector_fragment] {
            assert_eq!(view["question"]["options"],fragment_card["options"]);
            let projected=&view["question"]["flag_visual"];
            let authored=&fragment_card["flag_visual"];
            for key in ["type","x","y","pixels"] {assert_eq!(projected[key],authored[key]);}
            assert_eq!(projected["zoom"].as_f64(),authored["zoom"].as_f64());
            assert_eq!(view["question"]["media_url"],fragment_card["media_url"]);
            assert!(view["question"].get("correct").is_none());
            assert!(view["question"].get("solution").is_none());
            assert!(view["answer"].is_null());
        }
        let generation=player_fragment["question_generation"].as_str().unwrap();
        let fragment_answer=|index|fenced(json!({"index":index}),generation);
        assert_eq!(http_rpc(address,Some(&stranger),room_fragment,&fragment_answer(4)).0,400);
        assert_eq!(http_rpc(address,Some(&stranger),room_fragment,&fragment_answer(0)).0,200);
        assert_eq!(http_rpc(address,Some(&other),room_fragment,&fragment_answer(2)).0,200);
        let revealed=http_post(address,None,screen,&code_fragment).1;
        assert_eq!(revealed["answer"]["text"],fragment_card["options"][2]);
        assert_eq!(revealed["answer"]["indices"],json!([2]));
        assert!(revealed["answer"]["image_url"].is_null());
        assert_eq!(control_fragment("next")["phase"],"intermission");
        assert_eq!(control_fragment("next")["phase"],"finished");
        let saved_fragment=public_state(db,room_fragment);
        assert_eq!(saved_fragment["raw_receipts"],2);
        assert_eq!(saved_fragment["score"],10);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_FRAGMENT crop=1 pixel=1 pixel_bounds=1 invalid_no_receipt=1 wrong_zero=1 answer_hidden=1 score_each=10");

    let flag_error_card=json!({"kind":"flag","prompt":"У какого флага неверная подпись?","correct":2,
        "media_url":"","illustration_url":"","flag_visual":null,"flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "explanation":"Это флаг Испании, а не Португалии.",
        "options":[{"image_url":"https://qwiz-test.invalid/flags/fr.svg","label":"Франция"},
            {"image_url":"https://qwiz-test.invalid/flags/it.svg","label":"Италия"},
            {"image_url":"https://qwiz-test.invalid/flags/es.svg","label":"Португалия"},
            {"image_url":"https://qwiz-test.invalid/flags/de.svg","label":"Германия"}],
        "solution":{"flag_mode":"errors","correct":2,"error_kind":"mislabeled"}});
    let mut illicit=flag_error_card.clone();
    illicit["options"][2]["is_error"]=json!(true);
    let mut duplicate=flag_error_card.clone();
    duplicate["options"][2]["label"]=json!("  фРАНЦИЯ ");
    for invalid in [illicit,duplicate] {
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&flag_error_card])]).unwrap();
    let launch_flag_error=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_flag_error.0,200);
    let room_flag_error=launch_flag_error.1["room_id"].as_str().unwrap();
    let code_flag_error=json!({"p_code":launch_flag_error.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_flag_error.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_flag_error,"p_action":"confirm","p_input":{}})).0,200);
    let control_flag_error=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_flag_error).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_flag_error,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_flag_error("start")["phase"],"countdown");
    assert_eq!(control_flag_error("next")["phase"],"question");
    let player_flag_error=http_post(address,Some(&stranger),read,&code_flag_error).1;
    let projector_flag_error=http_post(address,None,screen,&code_flag_error).1;
    for view in [&player_flag_error,&projector_flag_error] {
        assert_eq!(view["question"]["options"],flag_error_card["options"]);
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_flag_error["question_generation"].as_str().unwrap();
    let flag_error_answer=|index|fenced(json!({"index":index}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_error,&flag_error_answer(4)).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_error,&flag_error_answer(0)).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_flag_error,&flag_error_answer(2)).0,200);
    let revealed=http_post(address,None,screen,&code_flag_error).1;
    assert_eq!(revealed["answer"]["text"],"Португалия");
    assert_eq!(revealed["answer"]["image_url"],flag_error_card["options"][2]["image_url"]);
    assert_eq!(revealed["answer"]["explanation"],flag_error_card["explanation"]);
    assert_eq!(revealed["answer"]["indices"],json!([2]));
    assert_eq!(control_flag_error("next")["phase"],"intermission");
    assert_eq!(control_flag_error("next")["phase"],"finished");
    let saved_flag_error=public_state(db,room_flag_error);
    assert_eq!(saved_flag_error["raw_receipts"],2);
    assert_eq!(saved_flag_error["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_ERROR indicator_denied=1 duplicate_denied=1 invalid_no_receipt=1 wrong_zero=1 answer_hidden=1 explanation_revealed=1 score=10");

    let flag_geo_card=json!({"kind":"flag","prompt":"Выберите флаг страны, контур которой показан на карте.","correct":2,
        "media_url":"https://qwiz-test.invalid/flag-maps/outline-01.svg","illustration_url":"","flag_visual":null,
        "flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "explanation":"На карте показан обобщённый контур Италии.",
        "options":[{"image_url":"https://qwiz-test.invalid/flags/fr.svg"},{"image_url":"https://qwiz-test.invalid/flags/br.svg"},
            {"image_url":"https://qwiz-test.invalid/flags/it.svg"},{"image_url":"https://qwiz-test.invalid/flags/in.svg"}],
        "solution":{"flag_mode":"geo","correct":2,"option_labels":["Франция","Бразилия","Италия","Индия"],
            "source_urls":["https://github.com/nvkelso/natural-earth-vector/blob/9380cca83db5f9aef52d5e762765100745f84b27/geojson/ne_110m_admin_0_countries.geojson"]}});
    for invalid_url in ["","https://qwiz-test.invalid/flag-maps/outline-01.png"] {
        let mut invalid=flag_geo_card.clone();
        invalid["media_url"]=json!(invalid_url);
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&flag_geo_card])]).unwrap();
    let launch_flag_geo=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_flag_geo.0,200);
    let room_flag_geo=launch_flag_geo.1["room_id"].as_str().unwrap();
    let code_flag_geo=json!({"p_code":launch_flag_geo.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_flag_geo.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_flag_geo,"p_action":"confirm","p_input":{}})).0,200);
    let control_flag_geo=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_flag_geo).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_flag_geo,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_flag_geo("start")["phase"],"countdown");
    assert_eq!(control_flag_geo("next")["phase"],"question");
    let player_flag_geo=http_post(address,Some(&stranger),read,&code_flag_geo).1;
    let projector_flag_geo=http_post(address,None,screen,&code_flag_geo).1;
    for view in [&player_flag_geo,&projector_flag_geo] {
        assert_eq!(view["question"]["options"],flag_geo_card["options"]);
        assert_eq!(view["question"]["media_url"],flag_geo_card["media_url"]);
        assert!(view["question"].get("sources").is_none());
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_flag_geo["question_generation"].as_str().unwrap();
    let flag_geo_answer=|index|fenced(json!({"index":index}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_geo,&flag_geo_answer(4)).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_geo,&flag_geo_answer(0)).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_flag_geo,&flag_geo_answer(2)).0,200);
    let revealed=http_post(address,None,screen,&code_flag_geo).1;
    assert_eq!(revealed["answer"]["text"],"Италия");
    assert_eq!(revealed["answer"]["sources"],flag_geo_card["solution"]["source_urls"]);
    assert_eq!(revealed["answer"]["image_url"],flag_geo_card["options"][2]["image_url"]);
    assert_eq!(revealed["answer"]["explanation"],flag_geo_card["explanation"]);
    assert_eq!(revealed["answer"]["indices"],json!([2]));
    assert_eq!(control_flag_geo("next")["phase"],"intermission");
    assert_eq!(control_flag_geo("next")["phase"],"finished");
    let saved_flag_geo=public_state(db,room_flag_geo);
    assert_eq!(saved_flag_geo["raw_receipts"],2);
    assert_eq!(saved_flag_geo["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_GEO outline_required=1 non_svg_denied=1 invalid_no_receipt=1 wrong_zero=1 labels_hidden=1 sources_at_reveal=1 score=10");

    let source_url="https://www.canada.ca/en/canadian-heritage/services/flag-canada-history.html";
    let flag_history_card=json!({"kind":"flag","prompt":"Когда состоялось торжественное первое поднятие современного флага Канады?",
        "correct":2,"media_url":"","illustration_url":"","flag_visual":null,"flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "explanation":"15 февраля 1965 года.",
        "options":["1 июля 1867","28 января 1965","15 февраля 1965","1 января 1901"],
        "solution":{"flag_mode":"history","correct":2,"source_urls":[source_url]}});
    for invalid_sources in [json!([]),json!(["http://example.test/primary-source"]),json!(["https://example.test/"])] {
        let mut invalid=flag_history_card.clone();
        invalid["solution"]["source_urls"]=invalid_sources;
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&flag_history_card])]).unwrap();
    let launch_flag_history=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_flag_history.0,200);
    let room_flag_history=launch_flag_history.1["room_id"].as_str().unwrap();
    let code_flag_history=json!({"p_code":launch_flag_history.1["code"]});
    for token in [&stranger,&other] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_flag_history.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_flag_history,"p_action":"confirm","p_input":{}})).0,200);
    let control_flag_history=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_flag_history).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_flag_history,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_flag_history("start")["phase"],"countdown");
    assert_eq!(control_flag_history("next")["phase"],"question");
    let player_flag_history=http_post(address,Some(&stranger),read,&code_flag_history).1;
    let projector_flag_history=http_post(address,None,screen,&code_flag_history).1;
    for view in [&player_flag_history,&projector_flag_history] {
        assert_eq!(view["question"]["options"],flag_history_card["options"]);
        assert!(view["question"].get("sources").is_none());
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_flag_history["question_generation"].as_str().unwrap();
    let flag_history_answer=|index|fenced(json!({"index":index}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_history,&flag_history_answer(4)).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_history,&flag_history_answer(0)).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_flag_history,&flag_history_answer(2)).0,200);
    let revealed=http_post(address,None,screen,&code_flag_history).1;
    assert_eq!(revealed["answer"]["text"],"15 февраля 1965");
    assert_eq!(revealed["answer"]["sources"],flag_history_card["solution"]["source_urls"]);
    assert!(revealed["answer"]["image_url"].is_null());
    assert_eq!(revealed["answer"]["explanation"],flag_history_card["explanation"]);
    assert_eq!(revealed["answer"]["indices"],json!([2]));
    assert_eq!(control_flag_history("next")["phase"],"intermission");
    assert_eq!(control_flag_history("next")["phase"],"finished");
    let saved_flag_history=public_state(db,room_flag_history);
    assert_eq!(saved_flag_history["raw_receipts"],2);
    assert_eq!(saved_flag_history["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_HISTORY source_required=1 invalid_source_denied=1 invalid_no_receipt=1 wrong_zero=1 answer_hidden=1 sources_at_reveal=1 score=10");

    let flag_multi_card=json!({"kind":"multi","prompt":"Выберите все флаги с тремя равными вертикальными полосами без герба.",
        "correct":null,"media_url":"","illustration_url":"","flag_visual":null,"flag_assembly":null,"flag_memory":null,"round_sound":"fanfare",
        "explanation":"Правильный набор: Италия и Франция.",
        "options":[{"image_url":"https://qwiz-test.invalid/flags/fr.svg"},{"image_url":"https://qwiz-test.invalid/flags/ru.svg"},
            {"image_url":"https://qwiz-test.invalid/flags/it.svg"},{"image_url":"https://qwiz-test.invalid/flags/de.svg"}],
        "solution":{"flag_mode":"multiple","correct_indices":[2,0],"option_labels":["Франция","Россия","Италия","Германия"],
            "source_urls":["https://github.com/hampusborgos/country-flags/tree/c09927e63705529bbf59ca6684cd9b23225dddad"]}});
    for invalid_key in [json!([0]),json!([0,1,2,3]),json!([0,0])] {
        let mut invalid=flag_multi_card.clone();
        invalid["solution"]["correct_indices"]=invalid_key;
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
          &[&build,&json!([invalid])]).unwrap();
        assert_ne!(http_post(address,Some(&builder_token),prep,&body).0,200);
    }
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&json!([&flag_multi_card])]).unwrap();
    let launch_flag_multi=http_post(address,Some(&builder_token),prep,&body);
    assert_eq!(launch_flag_multi.0,200);
    let room_flag_multi=launch_flag_multi.1["room_id"].as_str().unwrap();
    let code_flag_multi=json!({"p_code":launch_flag_multi.1["code"]});
    for token in [&stranger,&other,&active_player] {
        assert_eq!(http_post(address,Some(token),join,&json!({"p_code":launch_flag_multi.1["code"],"p_name":"Flag viewer"})).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
      &json!({"p_room":room_flag_multi,"p_action":"confirm","p_input":{}})).0,200);
    let control_flag_multi=|action:&str|{
        let state=http_post(address,Some(&builder_token),read,&code_flag_multi).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":room_flag_multi,"p_action":action,
          "p_revision":state["control_revision"]})).1
    };
    assert_eq!(control_flag_multi("start")["phase"],"countdown");
    assert_eq!(control_flag_multi("next")["phase"],"question");
    let player_flag_multi=http_post(address,Some(&stranger),read,&code_flag_multi).1;
    let projector_flag_multi=http_post(address,None,screen,&code_flag_multi).1;
    for view in [&player_flag_multi,&projector_flag_multi] {
        assert_eq!(view["question"]["options"],flag_multi_card["options"]);
        assert!(view["question"].get("sources").is_none());
        assert!(view["question"].get("correct").is_none());
        assert!(view["question"].get("solution").is_none());
        assert!(view["answer"].is_null());
    }
    let generation=player_flag_multi["question_generation"].as_str().unwrap();
    let flag_multi_answer=|indices:Value|fenced(json!({"indices":indices}),generation);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_multi,&flag_multi_answer(json!([4]))).0,400);
    assert_eq!(http_rpc(address,Some(&stranger),room_flag_multi,&flag_multi_answer(json!([0]))).0,200);
    assert_eq!(http_rpc(address,Some(&other),room_flag_multi,&flag_multi_answer(json!([0,1,2]))).0,200);
    assert_eq!(http_rpc(address,Some(&active_player),room_flag_multi,&flag_multi_answer(json!([0,2]))).0,200);
    let revealed=http_post(address,None,screen,&code_flag_multi).1;
    assert_eq!(revealed["answer"]["text"],"Италия · Франция");
    assert_eq!(revealed["answer"]["sources"],flag_multi_card["solution"]["source_urls"]);
    assert!(revealed["answer"]["image_url"].is_null());
    assert_eq!(revealed["answer"]["explanation"],flag_multi_card["explanation"]);
    assert_eq!(revealed["answer"]["indices"],json!([2,0]));
    assert_eq!(control_flag_multi("next")["phase"],"intermission");
    assert_eq!(control_flag_multi("next")["phase"],"finished");
    let saved_flag_multi=public_state(db,room_flag_multi);
    assert_eq!(saved_flag_multi["raw_receipts"],3);
    for (indices,points) in [(json!([0]),0),(json!([0,1,2]),0),(json!([0,2]),10)] {
        assert!(saved_flag_multi["receipts"].as_array().unwrap().iter().any(|r|r[2]==points && r[3]["indices"]==indices));
    }
    assert_eq!(saved_flag_multi["score"],10);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2 WHERE build_id=$1::text::uuid",
      &[&build,&ordered_questions]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_PREPARED_FLAG_MULTI bad_compiled_key_denied=1 invalid_no_receipt=1 partial_zero=1 extra_zero=1 exact_set_ten=1 key_hidden=1 result_labels=1");

    // Same compiler shape as the unchanged editor: two real question
    // ranges, a no-question duel between them and an explicit finale.
    let mixed_build:String=db.query_one("INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap().get(0);
    let mut before_duel=q.clone();
    before_duel["round_index"]=json!(0);
    let mut after_duel=q2.clone();
    after_duel["round_index"]=json!(2);
    let mixed_questions=json!([before_duel,after_duel]);
    let defaults=json!({"count":5,"seconds":30,"answer_seconds":10,"order":"random","offset":0,"team_cap":null,
      "player_cap":null,"sound":"fanfare","lead_seconds":5,"stats_seconds":7,"bonus_percent":70,
      "bonus_lead":15,"flag_modes":[],"geo_modes":[]});
    let mut duel=defaults.clone();
    for (key,value) in [("arcade_mode",json!("captain")),("arcade_seconds",json!(60)),
      ("arcade_score_points",json!(0)),("bonus_min_points",json!(2)),("bonus_vote_seconds",json!(19))] {
        duel[key]=value;
    }
    let timeline=json!([
      {"type":"round","first_question":0,"title":"Первый раунд","settings":defaults},
      {"type":"duel","first_question":1,"title":"Дуэль капитанов","settings":duel},
      {"type":"round","first_question":1,"title":"Второй раунд","settings":defaults},
      {"type":"finale","first_question":2,"title":"Финал","settings":defaults}
    ]);
    db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
        VALUES($1::text::uuid,$2::text::uuid,'Смешанная сборка',$3::jsonb,$4::jsonb)",
      &[&mixed_build,&builder,&mixed_questions,&timeline]).unwrap();
    let mixed_arg=json!({"p_build":mixed_build,"p_title":null,"p_teams":1});
    assert_eq!(http_post(address,Some(&teacher),prep,&mixed_arg).0,403);
    let prepared_mixed=http_post(address,Some(&builder_token),prep,&mixed_arg);
    assert_eq!(prepared_mixed.0,200,"mixed editor build: {}",prepared_mixed.1);
    assert_eq!(prepared_mixed.1["total_questions"],2);
    assert_eq!(prepared_mixed.1["issues"],json!([]));
    let mixed_room=prepared_mixed.1["room_id"].as_str().unwrap();
    let row=db.query_one("SELECT b.timeline,q.questions,p.captain_config FROM public.qwiz_room_builds b
      JOIN public.qwiz_fixture_prepared_rooms p USING(room_id) JOIN public.org_next_rooms r ON r.id=b.room_id
      JOIN public.org_next_quizzes q ON q.id=r.quiz_id WHERE b.room_id=$1::text::uuid",&[&mixed_room]).unwrap();
    assert_eq!(row.get::<_,Value>(0),timeline);
    assert_eq!(row.get::<_,Value>(1),mixed_questions);
    assert_eq!(row.get::<_,Value>(2),json!({"card":1,"duration_seconds":60,"rating_points":0,
        "bonus_gap":15,"bonus_min_points":2,"bonus_vote_seconds":19}));
    let restored=http_post(address,Some(&builder_token),prep,&mixed_arg);
    assert_eq!(restored.1["room_id"],mixed_room);
    assert_eq!(restored.1["reused"],true);
    assert_eq!(http_post(address,Some(&builder_token),mode,&json!({
        "p_build":mixed_build,"p_title":null,"p_teams":1,"p_force_new":false
    })).1["room_id"],mixed_room);
    for (i,key,value) in [(1,"first_question",json!(0)),(2,"first_question",json!(2)),(3,"type",json!("break"))]{
        let mut bad_timeline=timeline.clone();
        bad_timeline[i][key]=value;
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET timeline=$2 WHERE build_id=$1::text::uuid",&[&mixed_build,&bad_timeline]).unwrap();
        assert_eq!(http_post(address,Some(&builder_token),prep,&mixed_arg).0,409);
    }
    let mut bad_timeline=timeline.clone();
    bad_timeline[1]["settings"]["arcade_seconds"]=json!(4);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET timeline=$2 WHERE build_id=$1::text::uuid",&[&mixed_build,&bad_timeline]).unwrap();
    assert_eq!(http_post(address,Some(&builder_token),prep,&mixed_arg).0,409);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET timeline=$2 WHERE build_id=$1::text::uuid",&[&mixed_build,&timeline]).unwrap();
    assert_eq!(db.query_one("SELECT timeline FROM public.qwiz_room_builds WHERE room_id=$1::text::uuid",&[&mixed_room])
        .unwrap().get::<_,Value>(0),timeline);
    let mut prize_timeline=timeline.clone();
    prize_timeline[1]["settings"]["arcade_score_points"]=json!(15);
    db.execute("UPDATE public.qwiz_fixture_compiled_builds SET timeline=$2 WHERE build_id=$1::text::uuid",
      &[&mixed_build,&prize_timeline]).unwrap();
    let prize=http_post(address,Some(&builder_token),prep,&mixed_arg);
    assert_eq!(prize.1["room_id"],mixed_room);
    assert_eq!(prize.1["reused"],true);
    let code_mixed=json!({"p_code":prepared_mixed.1["code"]});
    assert_eq!(http_post(address,Some(&stranger),join,&json!({"p_code":prepared_mixed.1["code"],"p_name":"Mixed player"})).0,200);
    let state_mixed=http_post(address,Some(&builder_token),read,&code_mixed).1;
    assert_eq!(state_mixed["phase"],"lobby");
    let start_mixed=json!({"p_room":mixed_room,"p_action":"start","p_revision":state_mixed["control_revision"]});
    assert_eq!(http_post(address,Some(&builder_token),checked,&start_mixed).0,409);
    assert_eq!(http_post(address,None,screen,&code_mixed).1["phase"],"lobby");
    assert_eq!(public_state(db,mixed_room)["raw_receipts"],0);
    println!("PUBLIC_ANSWER_HTTP_PREPARE_MIXED_CAPTAIN preserved_order=1 settings=1 reuse=1 invalid_no_write=1 lobby=1 guarded_start=1");

    // The normal confirmed Start and Next open the first question without
    // directly altering its phase or timestamp.
    let first_captain=http_post(address,Some(&stranger),join,&json!({"p_code":prepared_mixed.1["code"],"p_name":"Mixed player"}));
    assert_eq!(first_captain.0,200);
    let teammate=http_post(address,Some(&other),join,&json!({"p_code":prepared_mixed.1["code"],"p_name":"Mixed observer"}));
    assert_eq!(teammate.0,200);
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
        &json!({"p_room":mixed_room,"p_action":"confirm","p_input":{}})).1["confirmed"],true);
    let elected_team:String=db.query_one("INSERT INTO public.qwiz_lobby_captains(room_id,team_id,player_id)
      SELECT room_id,team_id,id FROM public.org_next_players WHERE id=$1::text::uuid RETURNING team_id::text",
      &[&first_captain.1["player_id"].as_str().unwrap()]).unwrap().get(0);
    let confirmed=http_post(address,Some(&builder_token),read,&code_mixed).1;
    assert_eq!(http_post(address,Some(&builder_token),checked,&json!({"p_room":mixed_room,"p_action":"start",
        "p_revision":confirmed["control_revision"]})).1["phase"],"countdown");
    let countdown=http_post(address,Some(&builder_token),read,&code_mixed).1;
    assert_eq!(http_post(address,Some(&builder_token),checked,&json!({"p_room":mixed_room,"p_action":"next",
        "p_revision":countdown["control_revision"]})).1["phase"],"question");
    let first_state=http_post(address,Some(&stranger),read,&code_mixed).1;
    let gen=first_state["question_generation"].as_str().unwrap();
    let answer=fenced(json!({"index":0}),gen);
    for participant in [&stranger,&other]{
        assert_eq!(http_rpc(address,Some(participant),mixed_room,&answer).0,200);
    }
    assert_eq!(http_post(address,Some(&builder_token),read,&code_mixed).1["phase"],"result");
    let next_mixed=||{
        let now=http_post(address,Some(&builder_token),read,&code_mixed).1;
        http_post(address,Some(&builder_token),checked,&json!({"p_room":mixed_room,"p_action":"next","p_revision":now["control_revision"]}))
    };
    assert_eq!(next_mixed().0,200);
    assert_eq!(http_post(address,None,screen,&code_mixed).1["activity"]["type"],"round_stats");
    assert_eq!(next_mixed().0,200);
    let intro=http_post(address,Some(&builder_token),read,&code_mixed).1;
    assert_eq!(intro["activity"]["type"],"card_intro");
    assert_eq!(intro["activity"]["settings"]["lead_seconds"],10);
    assert_eq!(intro["index"],0);
    let play="qwiz_arcade_play";
    let view="qwiz_party_arcade_read";
    let pick=|i:usize|json!({"p_room":mixed_room,"p_action":"flip","p_tile":i});
    assert_eq!(http_post(address,Some(&stranger),play,&pick(0)).0,409);
    let open=json!({"p_room":mixed_room,"p_action":"next","p_revision":intro["control_revision"]});
    let starts=std::thread::scope(|scope|{
        let x=scope.spawn(||http_post(address,Some(&builder_token),checked,&open).0);
        let y=scope.spawn(||http_post(address,Some(&builder_token),checked,&open).0);
        [x.join().unwrap(),y.join().unwrap()]
    });
    assert!(matches!(starts,[200,409]|[409,200]),"{starts:?}");
    let opened=http_post(address,None,screen,&code_mixed).1;
    assert_eq!(opened["activity"]["type"],"duel");
    assert_eq!(opened["activity"]["settings"]["arcade_mode"],"captain");
    assert_eq!(opened["index"],0);
    let board=db.query_one("SELECT m.deck,m.player_id::text,extract(epoch FROM r.ends_at-a.started_at)::int
      FROM public.qwiz_arcade_memory_players m JOIN public.org_next_rooms r ON r.id=m.room_id
      JOIN public.qwiz_arcade_runs a USING(room_id,card_position) WHERE m.room_id=$1::text::uuid",&[&mixed_room]).unwrap();
    assert_eq!(board.get::<_,String>(1),first_captain.1["player_id"].as_str().unwrap());
    assert_eq!(board.get::<_,i32>(2),60);
    let deck:Vec<u8>=serde_json::from_value(board.get(0)).unwrap();
    let mut sorted=deck.clone(); sorted.sort_unstable();
    assert_eq!(sorted,vec![0,0,1,1,2,2,3,3,4,4,5,5]);
    assert_eq!(http_post(address,Some(&teacher),view,&code_mixed).0,403);
    for token in [None,Some(builder_token.as_str()),Some(other.as_str())]{
        let snapshot=http_post(address,token,view,&code_mixed);
        assert_eq!(snapshot.0,200);
        assert_eq!(snapshot.1["extra"]["tiles"],json!([]));
        assert!(snapshot.1.get("board").is_none());
    }
    let private=http_post(address,Some(&stranger),view,&code_mixed).1;
    assert!(private["extra"]["tiles"].as_array().unwrap().iter().all(|t|t["icon"].is_null()));
    assert_eq!(http_post(address,None,play,&pick(0)).0,401);
    assert_eq!(http_post(address,Some(&other),play,&pick(0)).0,403);
    assert_eq!(http_post(address,Some(&stranger),play,&pick(12)).0,400);
    let pair:Vec<usize>=deck.iter().enumerate().filter_map(|(i,&v)|(v==0).then_some(i)).collect();
    if std::env::var_os("QWIZ_PLAYWRIGHT_MODULE").is_some(){
        let f=json!({"rust":format!("http://{address}"),"room":mixed_room,"code":prepared_mixed.1["code"],
            "captain":stranger,"teammate":other,"host":builder_token,"pair":pair});
        let run=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/captain-native-rpc-e2e.mjs"))
            .env("QWIZ_BROWSER_FIXTURE",f.to_string()).output().unwrap();
        assert!(run.status.success(),"public captain browser: {}",String::from_utf8_lossy(&run.stderr));
        print!("{}",String::from_utf8_lossy(&run.stdout));
        println!("PUBLIC_ANSWER_BROWSER_CAPTAIN existing_component=1 same_prepared_room=1");
    }else{
        assert_eq!(http_post(address,Some(&stranger),play,&pick(pair[0])).1["ok"],true);
        assert_eq!(http_post(address,Some(&stranger),play,&pick(pair[1])).1["match"],true);
    }
    assert_eq!(http_post(address,Some(&stranger),view,&code_mixed).1["extra"]["pairs"],1);
    assert_eq!(http_post(address,Some(&stranger),play,&pick(pair[0])).1["already_open"],true);
    let score_after=public_state(db,mixed_room);
    assert_eq!(score_after["score"],0);
    assert_eq!(score_after["raw_receipts"],2);
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",&[&mixed_room]).unwrap();
    assert_eq!(http_post(address,Some(&stranger),play,&pick(0)).0,409);
    assert_eq!(db.query_one("SELECT moves FROM public.qwiz_arcade_memory_players WHERE room_id=$1::text::uuid",&[&mixed_room])
        .unwrap().get::<_,i32>(0),1);
    println!("PUBLIC_ANSWER_HTTP_CAPTAIN_ACTIVE same_room=1 intro=1 one_open=1 private_board=1 matches=1 expired_denied=1");
    assert_eq!(http_post(address,Some(&teacher),view,&code_mixed).0,403);
    assert_eq!(public_state(db,mixed_room)["score"],0);
    // Failing wallet persistence must undo the run's completion marker,
    // ranking, rating increment and both achievement rows.
    db.batch_execute("ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT captain_fixture_reject_wallet CHECK(credits<>15) NOT VALID").unwrap();
    assert_eq!(http_post(address,None,view,&code_mixed).0,503);
    db.batch_execute("ALTER TABLE public.qwiz_arcade_wallets DROP CONSTRAINT captain_fixture_reject_wallet").unwrap();
    let pending_before=public_state(db,mixed_room);
    assert_eq!(pending_before["score"],0);
    assert_eq!(pending_before["awards"],0);
    assert_eq!(pending_before["credits"],0);
    assert!(!db.query_one("SELECT awarded_at IS NOT NULL FROM public.qwiz_arcade_runs WHERE room_id=$1::text::uuid",&[&mixed_room]).unwrap().get::<_,bool>(0));
    // The existing ordinary and arcade role reads race at the deadline.
    let settled=std::thread::scope(|scope|{
        let p=scope.spawn(||http_post(address,None,screen,&code_mixed));
        let a=scope.spawn(||http_post(address,None,view,&code_mixed));
        (p.join().unwrap(),a.join().unwrap())
    });
    if settled.0.0!=200||settled.1.0!=200{
        let mut diagnostic=db.transaction().unwrap();
        let raw:Option<Value>=diagnostic.query_one("SELECT public.qwiz_fixture_captain_settlement($1::text::uuid)",
            &[&mixed_room]).unwrap().get(0);
        if raw.is_some(){
            let winner=elected_team.as_str();
            let result=diagnostic.query_one("SELECT public.qwiz_fixture_captain_commit($1::text::uuid,1,$2::text::uuid,15,$3,true)",
                &[&mixed_room,&winner,&json!([{"id":winner,"name":"Fixture team","points":10,"place":1,"active":1,"members":2}])]);
            diagnostic.rollback().unwrap();
            assert!(result.is_ok(),"settlement storage: {result:?}");
        }
        panic!("Concurrent ordinary and arcade results: {settled:?}; locked snapshot: {raw:?}");
    }
    let (_,settled)=settled;
    let team=json!(elected_team);
    assert_eq!(settled.0,200);
    assert_eq!(settled.1["winner_team"],team);
    assert_eq!(settled.1["teams"][0]["points"],10.0);
    assert_eq!(settled.1["bonus_pending"],true);
    assert_eq!(settled.1["running"],false);
    assert!(!settled.1["awarded_at"].is_null());
    assert_eq!(settled.1["awards"].as_array().unwrap().len(),2);
    let replay=http_post(address,Some(&stranger),view,&code_mixed).1;
    assert_eq!(replay["awarded_at"],settled.1["awarded_at"]);
    assert_eq!(replay["extra"]["pairs"],1);
    let settled_once=public_state(db,mixed_room);
    assert_eq!(settled_once["score"],15);
    assert_eq!(settled_once["awards"],2);
    assert_eq!(settled_once["credits"],20);
    assert_eq!(settled_once["raw_receipts"],2);
    assert_eq!(settled.1["vote"]["stage"],"strategy");
    assert_eq!(settled.1["vote"]["team_members"],2);
    assert_eq!(settled.1["vote"]["auto_vote_seconds"],19);
    assert_eq!(settled.1["vote"]["can_vote"],false);
    assert_eq!(next_mixed().0,409,"cannot skip an unresolved ballot");
    let bonus="qwiz_vote_boost";
    let select_bonus=|choice:&str|json!({"p_room":mixed_room,"p_choice":choice});
    assert_eq!(http_post(address,None,bonus,&select_bonus("support")).0,401);
    assert_eq!(http_post(address,Some(&teacher),bonus,&select_bonus("support")).0,403);
    assert_eq!(http_post(address,Some(&builder_token),bonus,&select_bonus("support")).0,403);
    assert_eq!(http_post(address,Some(&stranger),bonus,&select_bonus("headstart")).0,400);
    assert_eq!(http_post(address,Some(&stranger),bonus,&select_bonus("sabotage")).0,400);
    if std::env::var_os("QWIZ_PLAYWRIGHT_MODULE").is_some(){
        let f=json!({"rust":format!("http://{address}"),"room":mixed_room,"code":prepared_mixed.1["code"],
            "captain":stranger,"teammate":other,"host":builder_token,"bonus_vote":true});
        let run=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/captain-native-rpc-e2e.mjs"))
            .env("QWIZ_BROWSER_FIXTURE",f.to_string()).output().unwrap();
        assert!(run.status.success(),"public captain ballot: {}",String::from_utf8_lossy(&run.stderr));
        print!("{}",String::from_utf8_lossy(&run.stdout));
    }else{
        assert_eq!(http_post(address,Some(&stranger),bonus,&select_bonus("support")).0,200);
        assert_eq!(http_post(address,Some(&stranger),bonus,&select_bonus("support")).0,200);
        assert_eq!(http_post(address,None,view,&code_mixed).1["vote"]["counts"]["support"],1);
        assert_eq!(http_post(address,Some(&other),bonus,&select_bonus("support")).0,200);
        assert_eq!(http_post(address,Some(&stranger),bonus,&select_bonus("headstart")).0,200);
        assert_eq!(http_post(address,Some(&other),bonus,&select_bonus("headstart")).0,200);
    }
    assert!(http_post(address,None,view,&code_mixed).1["vote"].is_null());
    assert_eq!(http_post(address,Some(&stranger),bonus,&select_bonus("headstart")).0,409);
    let ledger=db.query_one("SELECT choice,round_index,applied_at IS NOT NULL FROM public.qwiz_round_boosts
      WHERE room_id=$1::text::uuid AND card_position=1",&[&mixed_room]).unwrap();
    assert_eq!(ledger.get::<_,String>(0),"headstart");
    assert_eq!(ledger.get::<_,i32>(1),2);
    assert!(!ledger.get::<_,bool>(2));
    assert_eq!(public_state(db,mixed_room)["score"],15);
    if std::env::var_os("QWIZ_PLAYWRIGHT_MODULE").is_some(){
        let f=json!({"rust":format!("http://{address}"),"room":mixed_room,"code":prepared_mixed.1["code"],
            "captain":stranger,"teammate":other,"host":builder_token,"settled_pairs":1});
        let run=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/captain-native-rpc-e2e.mjs"))
            .env("QWIZ_BROWSER_FIXTURE",f.to_string()).output().unwrap();
        assert!(run.status.success(),"public captain result browser: {}",String::from_utf8_lossy(&run.stderr));
        print!("{}",String::from_utf8_lossy(&run.stdout));
    }
    assert_eq!(next_mixed().1["phase"],"countdown");
    assert_eq!(http_post(address,None,screen,&code_mixed).1["index"],1);
    assert_eq!(public_state(db,mixed_room)["score"],15);
    assert_eq!(next_mixed().1["phase"],"question");
    assert_eq!(public_state(db,mixed_room)["score"],27);
    let following=http_post(address,Some(&stranger),read,&code_mixed).1;
    let new_gen=following["question_generation"].as_str().unwrap();
    assert_ne!(gen,new_gen);
    assert_eq!(following["index"],1);
    let after_duel_answer=|generation:&str|json!({"index":1,"expected_question_index":1,
        "expected_question_generation":generation});
    assert_eq!(http_rpc(address,Some(&stranger),mixed_room,&after_duel_answer(gen)).0,409);
    for participant in [&stranger,&other]{
        let accepted=http_rpc(address,Some(participant),mixed_room,&after_duel_answer(new_gen));
        assert_eq!(accepted.0,200,"after-duel answer: {}",accepted.1);
    }
    assert_eq!(next_mixed().1["phase"],"intermission");
    assert_eq!(next_mixed().1["phase"],"finished");
    let final_score=public_state(db,mixed_room);
    assert_eq!(final_score["score"],27);
    assert_eq!(final_score["raw_receipts"],4);
    let once=db.query_one("SELECT count(*) FROM public.qwiz_round_boosts
      WHERE room_id=$1::text::uuid AND card_position=1 AND choice='headstart' AND points_awarded=12 AND applied_at IS NOT NULL",&[&mixed_room]).unwrap().get::<_,i64>(0);
    assert_eq!(once,1);
    println!("PUBLIC_ANSWER_HTTP_CAPTAIN_BALLOT protected=1 two_stages=1 one_effect=1 target_round=2 score=27 finale=1");

    let fast=http_post(address,Some(&builder_token),prep,&mixed_arg);
    assert_eq!(fast.0,200);
    let room_fast=fast.1["room_id"].as_str().unwrap();
    let code_fast=json!({"p_code":fast.1["code"]});
    let only=http_post(address,Some(&stranger),join,&json!({"p_code":fast.1["code"],"p_name":"Early captain"}));
    assert_eq!(only.0,200);
    assert_eq!(http_post(address,Some(&builder_token),lobby_action,
        &json!({"p_room":room_fast,"p_action":"confirm","p_input":{}})).0,200);
    // Seed only the rules screen for this second outcome; opening and every
    // flip use the production-shaped RPC calls on the disposable listener.
    db.execute("UPDATE public.org_next_rooms SET phase='intermission',question_index=0 WHERE id=$1::text::uuid",&[&room_fast]).unwrap();
    db.execute("INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings)
        VALUES($1::text::uuid,1,'Дуэль капитанов','card_intro',$2)",&[&room_fast,
            &json!({"queued_kind":"duel","queued_settings":prize_timeline[1]["settings"],"lead_seconds":10})]).unwrap();
    let rules=http_post(address,Some(&builder_token),read,&code_fast);
    assert_eq!(rules.0,200);
    assert_eq!(http_post(address,Some(&builder_token),checked,&json!({"p_room":room_fast,"p_action":"next",
        "p_revision":rules.1["control_revision"]})).0,200);
    let board_fast=db.query_one("SELECT deck FROM public.qwiz_arcade_memory_players WHERE room_id=$1::text::uuid",&[&room_fast]).unwrap();
    let deck_fast:Vec<u8>=serde_json::from_value(board_fast.get(0)).unwrap();
    for pair in 0..6{
        for (i,&symbol) in deck_fast.iter().enumerate(){
            if pair==symbol{
                let got=http_post(address,Some(&stranger),play,&json!({"p_room":room_fast,"p_action":"flip","p_tile":i}));
                assert_eq!(got.0,200,"early flip: {}",got.1);
                assert_eq!(got.1["ok"],true);
            }
        }
        if pair<5{assert_eq!(public_state(db,room_fast)["score"],0);}
    }
    // Confirm the final flip persisted the result before any read of it.
    assert_eq!(public_state(db,room_fast)["score"],15);
    let early=http_post(address,None,view,&code_fast).1;
    assert_eq!(early["winner_team"],early["teams"][0]["id"]);
    assert!(!early["winner_team"].is_null());
    assert_eq!(early["extra"]["players"][0]["pairs"],6);
    assert!(!early["awarded_at"].is_null());
    assert!(early["teams"][0]["points"].as_f64().unwrap()>=60.0);
    assert_eq!(http_post(address,Some(&stranger),play,&json!({"p_room":room_fast,"p_action":"flip","p_tile":0})).0,409);
    assert_eq!(public_state(db,room_fast)["awards"],2);
    db.execute("UPDATE public.qwiz_arcade_runs SET awarded_at=clock_timestamp()-interval '25 seconds' WHERE room_id=$1::text::uuid",&[&room_fast]).unwrap();
    db.execute("UPDATE public.org_next_rooms SET ends_at=clock_timestamp()-interval '1 second' WHERE id=$1::text::uuid",&[&room_fast]).unwrap();
    assert_eq!(http_post(address,Some(&stranger),bonus,&json!({"p_room":room_fast,"p_choice":"support"})).0,409);
    let expired=http_post(address,None,view,&code_fast).1;
    assert!(expired["vote"].is_null());
    assert_eq!(expired["bonus_pending"],false);
    assert_eq!(db.query_one("SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid",&[&room_fast]).unwrap().get::<_,i64>(0),0);
    db.execute("UPDATE public.org_next_rooms SET phase='finished',ends_at=NULL WHERE id=$1::text::uuid",&[&room_fast]).unwrap();
    println!("PUBLIC_ANSWER_HTTP_CAPTAIN_BALLOT_TIMEOUT late_denied=1 no_majority_no_effect=1");
    println!("PUBLIC_ANSWER_HTTP_CAPTAIN_SETTLED timer=1 all_completed=1 atomic_retry=1 concurrent_reads_once=1 rating=15 credits=20");

    if std::env::var_os("QWIZ_PLAYWRIGHT_MODULE").is_some() {
        // The multi-card exercise finished the builder's last lobby. The
        // browser reuse scenario requires a fresh, empty single-card room.
        let empty=http_post(address,Some(&builder_token),prep,&body);
        assert_eq!(empty.0,200);
        assert_eq!(empty.1["reused"],false);
        let (browser_room,_)=public_seed_owned(db,&q,host,&[],"lobby");
        db.execute("UPDATE public.org_next_quizzes SET questions=jsonb_build_array($2::jsonb,$3::jsonb)
            WHERE id=(SELECT quiz_id FROM public.org_next_rooms WHERE id=$1::text::uuid)", &[&browser_room,&q,&q2]).unwrap();
        let browser_code:String=db.query_one("UPDATE public.org_next_rooms SET owner_id=$2::text::uuid WHERE id=$1::text::uuid RETURNING code",
            &[&browser_room,&host]).unwrap().get(0);
        let (_,fresh)=token(db,6,DEVICE);
        let empty:i64=db.query_one("SELECT count(*) FROM public.org_next_players WHERE room_id=$1::text::uuid",&[&browser_room]).unwrap().get(0);
        assert_eq!(empty,0);
        let (qr_room,_)=public_seed_owned(db,&q,host,&[],"lobby");
        let qr=db.query_one("UPDATE public.org_next_rooms r SET team_mode='captain' WHERE r.id=$1::text::uuid
          RETURNING r.code,(SELECT id::text FROM public.org_next_teams WHERE room_id=r.id)",&[&qr_room]).unwrap();
        let qr_code:String=qr.get(0);
        let qr_team:String=qr.get(1);
        db.execute("INSERT INTO public.qwiz_lobby_config(room_id) VALUES($1::text::uuid)",&[&qr_room]).unwrap();
        let (ui_manual,_)=public_seed_owned(db,&q,host,&[SUB],"lobby");
        let ui_manual_code:String=db.query_one("UPDATE public.org_next_rooms SET team_mode='manual' WHERE id=$1::text::uuid RETURNING code",
          &[&ui_manual]).unwrap().get(0);
        let ui_manual_team:String=db.query_one("INSERT INTO public.org_next_teams(room_id,position,name)
          VALUES($1::text::uuid,2,'Browser manual destination') RETURNING id::text",&[&ui_manual]).unwrap().get(0);
        let fixture=json!({"rust":format!("http://{address}"),"room":browser_room,"code":browser_code,
            "host":teacher,"player":linked,"rejoined":fresh,"second":other,
            "invite":{"room":qr_room,"code":qr_code,"team":qr_team},
            "election":{"quiz":source_quiz,"host":create_token,"late":stranger},
            "manual":{"room":ui_manual,"code":ui_manual_code,"team":ui_manual_team},
            "prepared":{"build":build,"mixed_build":mixed_build,"host":builder_token}});
        let output=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/public-role-lane-e2e.mjs"))
            .env("QWIZ_ROLE_BROWSER_FIXTURE",fixture.to_string())
            .output().unwrap();
        assert!(output.status.success(),"browser role fixture: {}",String::from_utf8_lossy(&output.stderr));
        print!("{}",String::from_utf8_lossy(&output.stdout));
        let joined:i64=db.query_one("SELECT count(*) FROM public.org_next_players WHERE room_id=$1::text::uuid",&[&browser_room]).unwrap().get(0);
        assert_eq!(joined,2);
        let state=public_state(db,&browser_room);
        assert_eq!(state["raw_receipts"],3);
        assert_eq!(state["score"],30);
        assert_eq!(state["phase"],"finished");
        assert_eq!(state["phase_events"],7);

        // Original full pages: keep all previous modes and add a riddle.
        let mut second_browser=multiple_choice.clone();
        second_browser["round_index"]=json!(1);
        let mut third_browser=text_card.clone();
        third_browser["round_index"]=json!(2);
        let mut fourth_browser=numeric_card.clone();
        fourth_browser["round_index"]=json!(3);
        let mut fifth_browser=ordering_card.clone();
        fifth_browser["round_index"]=json!(4);
        let mut sixth_browser=matching_card.clone();
        sixth_browser["round_index"]=json!(5);
        let mut seventh_browser=boolean_card.clone();
        seventh_browser["round_index"]=json!(6);
        let mut eighth_browser=poll_card.clone();
        eighth_browser["round_index"]=json!(7);
        let mut ninth_browser=estimate_card.clone();
        ninth_browser["round_index"]=json!(8);
        let mut tenth_browser=date_card.clone();
        tenth_browser["round_index"]=json!(9);
        let mut eleventh_browser=riddle_card.clone();
        eleventh_browser["round_index"]=json!(10);
        let mut twelfth_browser=puzzle_card.clone();
        twelfth_browser["round_index"]=json!(11);
        let mut thirteenth_browser=ordering_card.clone();
        thirteenth_browser["kind"]=json!("sequence");
        thirteenth_browser["round_index"]=json!(12);
        let mut fourteenth_browser=blitz_card.clone();
        fourteenth_browser["round_index"]=json!(13);
        let image_browser=json!({"kind":"image","prompt":"Выберите изображенный объект","media_url":"https://qwiz-test.invalid/image.svg",
            "options":["Эмблема","Фотография"],"correct":0,"round_index":14,"solution":{"private_fixture":"host-only"}});
        let portrait_browser=json!({"kind":"portrait","prompt":"Кто изображен на портрете?","media_url":"https://qwiz-test.invalid/portrait.svg",
            "options":["Автор","Герой"],"correct":0,"round_index":15});
        let map_browser=json!({"kind":"map","prompt":"Что показано на схеме?","media_url":"https://qwiz-test.invalid/map.svg",
            "options":["Схема","Фотография"],"correct":0,"round_index":16});
        let audio_browser=json!({"kind":"audio","prompt":"Выберите название отрывка","media_url":"https://qwiz-test.invalid/clip.mp3",
            "options":["Первый отрывок","Второй отрывок"],"correct":0,"round_index":17});
        let mut hotspot_browser=hotspot_card.clone();
        hotspot_browser["round_index"]=json!(18);
        let mut video_browser=video_card.clone();
        video_browser["round_index"]=json!(19);
        let mut flag_browser=flag_card.clone();
        flag_browser["round_index"]=json!(20);
        let picker_browser=json!({"kind":"flag","prompt":"Выберите флаг Франции","correct":1,"round_index":21,
            "options":[{"image_url":"https://qwiz-test.invalid/flags/it.svg"},{"image_url":"https://qwiz-test.invalid/flags/fr.svg"},
                {"image_url":"https://qwiz-test.invalid/flags/nl.svg"},{"image_url":"https://qwiz-test.invalid/flags/be.svg"}],
            "solution":{"flag_mode":"picker","option_labels":["Италия","Франция","Нидерланды","Бельгия"]}});
        let mut similar_browser=similar_card.clone();
        similar_browser["round_index"]=json!(22);
        let mut colors_browser=colors_card.clone();
        colors_browser["round_index"]=json!(23);
        let mut symbol_browser=symbol_card.clone();
        symbol_browser["round_index"]=json!(24);
        let mut crop_browser=crop_card.clone();
        crop_browser["round_index"]=json!(25);
        let mut pixel_browser=pixel_card.clone();
        pixel_browser["round_index"]=json!(26);
        let mut flag_error_browser=flag_error_card.clone();
        flag_error_browser["round_index"]=json!(27);
        let mut flag_geo_browser=flag_geo_card.clone();
        flag_geo_browser["round_index"]=json!(28);
        let mut flag_history_browser=flag_history_card.clone();
        flag_history_browser["round_index"]=json!(29);
        let mut flag_multi_browser=flag_multi_card.clone();
        flag_multi_browser["round_index"]=json!(30);
        let mut assembly_browser=assembly_card.clone();
        assembly_browser["round_index"]=json!(31);
        let browser_questions=json!([q,second_browser,third_browser,fourth_browser,fifth_browser,sixth_browser,seventh_browser,eighth_browser,ninth_browser,tenth_browser,eleventh_browser,twelfth_browser,thirteenth_browser,fourteenth_browser,image_browser,portrait_browser,map_browser,audio_browser,hotspot_browser,video_browser,flag_browser,picker_browser,similar_browser,colors_browser,symbol_browser,crop_browser,pixel_browser,flag_error_browser,flag_geo_browser,flag_history_browser,flag_multi_browser,assembly_browser]);
        let mut browser_cards=cards.clone();
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":2,"settings":{},"title":"Text"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":3,"settings":{},"title":"Number"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":4,"settings":{},"title":"Order"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":5,"settings":{},"title":"Match"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":6,"settings":{},"title":"True or false"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":7,"settings":{},"title":"Poll"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":8,"settings":{},"title":"Estimate"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":9,"settings":{},"title":"Date"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":10,"settings":{},"title":"Riddle"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":11,"settings":{},"title":"Puzzle"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":12,"settings":{},"title":"Sequence"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":13,"settings":{},"title":"Blitz question"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":14,"settings":{},"title":"Image"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":15,"settings":{},"title":"Portrait"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":16,"settings":{},"title":"Map"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":17,"settings":{},"title":"Audio"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":18,"settings":{},"title":"Hotspot"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":19,"settings":{},"title":"Video"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":20,"settings":{},"title":"Flag"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":21,"settings":{},"title":"Flag picker"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":22,"settings":{},"title":"Similar flags"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":23,"settings":{},"title":"Flag stripes"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":24,"settings":{},"title":"Flag symbol"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":25,"settings":{},"title":"Flag crop"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":26,"settings":{},"title":"Pixel flag"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":27,"settings":{},"title":"Mislabeled flag"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":28,"settings":{},"title":"Flag by outline"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":29,"settings":{},"title":"Flag history"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":30,"settings":{},"title":"Several correct flags"}));
        browser_cards.as_array_mut().unwrap().push(json!({"type":"round","first_question":31,"settings":{},"title":"Flag assembly"}));
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET questions=$2,timeline=$3 WHERE build_id=$1::text::uuid",
          &[&build,&browser_questions,&browser_cards]).unwrap();
        let launch=http_post(address,Some(&builder_token),prep,&body);
        assert_eq!(launch.0,200);
        let full_room=launch.1["room_id"].as_str().unwrap();
        db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&full_room]).unwrap();
        let (live,live_stop,live_server,_)=start_answer_http_mode(cfg.clone(),key_cache,false,4,true);
        // Start the full game with fresh fixture sessions. Earlier HTTP cases
        // consume part of the normal synthetic session lifetime.
        let (_,browser_host)=token(db,25,builder);
        let (_,browser_player)=token(db,26,DEVICE);
        let (_,browser_outsider)=token(db,27,outsider);
        let ticket_request=json!({"p_room":full_room});
        assert_eq!(http_post(live,None,"qwiz_room_projector_ticket",&ticket_request).0,401);
        assert_eq!(http_post(live,Some(&browser_outsider),"qwiz_room_projector_ticket",&ticket_request).0,403);
        let ticket=http_post(live,Some(&browser_host),"qwiz_room_projector_ticket",&ticket_request);
        assert_eq!(ticket.0,200);
        let cinema_key:String=db.query_one("SELECT control_key::text FROM public.qwiz_cinema_projector_keys WHERE room_id=$1::text::uuid",&[&full_room]).unwrap().get(0);
        let full=json!({"rust":format!("http://{live}"),"room":full_room,"cinema_key":cinema_key,"code":launch.1["code"],
            "host":browser_host,"player":browser_player,"host_user":builder,"player_user":DEVICE,"build":build,
            "projector":ticket.1,"outsider":browser_outsider});
        println!("PUBLIC_ANSWER_HTTP_REALTIME_TICKET host_issued=1 anonymous_denied=1 outsider_denied=1");
        let full_result=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/full-role-pages-e2e.mjs"))
            .env("QWIZ_FULL_BROWSER_FIXTURE",full.to_string())
            .output().unwrap();
        assert!(full_result.status.success(),"full browser fixture: {}",String::from_utf8_lossy(&full_result.stderr));
        print!("{}",String::from_utf8_lossy(&full_result.stdout));
        let full_state=public_state(db,full_room);
        assert_eq!(full_state["phase"],"finished");
        assert_eq!(full_state["raw_receipts"],32);
        assert_eq!(full_state["score"],310);

        // Full mixed acceptance uses the same listener but independently
        // refreshed synthetic tokens. No phase or clock is seeded.
        let snapshot=json!({"issuer":ISS,"fetched_at":now(),"jwks":serde_json::from_str::<Value>(&keys(k)).unwrap()});
        let mixed_key=std::sync::Arc::new(qwiz_core::geo_http_stand::KeyCache::new(ISS,&snapshot.to_string(),
          std::time::Duration::from_secs(600)).unwrap());
        let (mixed_http,mixed_stop,mixed_server,_)=start_answer_http_mode(cfg.clone(),mixed_key,false,4,true);
        let (_,mixed_host)=token(db,32,builder);
        let (_,mixed_player)=token(db,33,DEVICE);
        let (_,mixed_outsider)=token(db,34,outsider);
        let browser_mixed=http_post(mixed_http,Some(&mixed_host),prep,&mixed_arg);
        assert_eq!(browser_mixed.0,200);
        let browser_mixed_room=browser_mixed.1["room_id"].as_str().unwrap();
        db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&browser_mixed_room]).unwrap();
        let mixed_ticket=http_post(mixed_http,Some(&mixed_host),"qwiz_room_projector_ticket",&json!({"p_room":browser_mixed_room}));
        assert_eq!(mixed_ticket.0,200);
        let mixed_fixture=json!({"rust":format!("http://{mixed_http}"),"room":browser_mixed_room,"code":browser_mixed.1["code"],
            "host":mixed_host,"player":mixed_player,"host_user":builder,"player_user":DEVICE,"build":mixed_build,
            "projector":mixed_ticket.1,"outsider":mixed_outsider,"mixed":true,"timeline":prize_timeline});
        {
            use std::{io::{BufRead,BufReader,Write},process::{Command,Stdio}};
            let mut child=Command::new("node")
                .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/full-role-pages-e2e.mjs"))
                .env("QWIZ_FULL_BROWSER_FIXTURE",mixed_fixture.to_string())
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
            let mut input=child.stdin.take();
            let mut plan_sent=false;
            for line in BufReader::new(child.stdout.take().unwrap()).lines(){
                let line=line.unwrap();
                if line=="QWIZ_TEST_PAIR_PLAN"{
                    assert!(!plan_sent);
                    let board=db.query_one("SELECT deck FROM public.qwiz_arcade_memory_players WHERE room_id=$1::text::uuid",&[&browser_mixed_room]).unwrap();
                    let deck:Vec<u8>=serde_json::from_value(board.get(0)).unwrap();
                    let pairs=(0..6).map(|symbol|deck.iter().enumerate()
                        .filter_map(|(i,&s)|(s==symbol).then_some(i)).collect::<Vec<_>>()).collect::<Vec<_>>();
                    // The randomized deck stays out of all HTTP payloads and
                    // browser pages. Only the test driver gets click order.
                    let mut pipe=input.take().unwrap();
                    writeln!(pipe,"{}",json!(pairs)).unwrap();
                    plan_sent=true;
                }else{println!("{line}");}
            }
            assert!(child.wait().unwrap().success(),"mixed full browser fixture");
            assert!(plan_sent);
        }
        let mixed_saved=public_state(db,browser_mixed_room);
        assert_eq!(mixed_saved["phase"],"finished");
        assert_eq!(mixed_saved["raw_receipts"],2);
        assert_eq!(mixed_saved["score"],47);
        assert_eq!(mixed_saved["credits"],20);
        assert_eq!(mixed_saved["awards"],2);
        let once=db.query_one("SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid
          AND card_position=1 AND choice='headstart' AND points_awarded=12 AND applied_at IS NOT NULL",&[&browser_mixed_room]).unwrap().get::<_,i64>(0);
        assert_eq!(once,1);
        // A public quiz ID/code, two ordinary questions, and a live Russia Map
        // card from the editor's existing compiled format. The only imported
        // fixture is the catalog; no saved map, state, score or timer is seeded.
        let map_build:String=db.query_one("INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap().get(0);
        let map_topic="3b050000-0000-4000-8000-000000000001";
        let ordinary_topic="3b050000-0000-4000-8000-000000000002";
        // Capital has its own previous acceptance. This room plays the seven
        // remaining editor-selected mechanics in one native private deck.
        let map_modes=["locate","identify","flag","silhouette","neighbour","detective","district"];
        let mut map_timeline=timeline.clone();
        let mut map_settings=defaults.clone();
        for (field,val) in [("arcade_mode",json!("russia_map")),("geo_modes",json!(map_modes)),
          ("geo_count",json!(map_modes.len())),("seconds",json!(30)),("answer_seconds",json!(8)),
          ("geo_seconds",json!(38*map_modes.len()))] {
            map_settings[field]=val;
        }
        map_timeline[0]["topic_id"]=json!(ordinary_topic);
        map_timeline[2]["topic_id"]=json!(ordinary_topic);
        map_timeline[1]=json!({"type":"round","first_question":1,"title":"География России · карта 89 субъектов",
            "topic_id":map_topic,"settings":map_settings});
        db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
          VALUES($1::text::uuid,$2::text::uuid,'География России в общей сборке',$3,$4)",
          &[&map_build,&builder,&mixed_questions,&map_timeline]).unwrap();
        let (_,map_host)=token(db,35,builder);
        let (_,map_player)=token(db,36,DEVICE);
        let (_,map_outsider)=token(db,37,outsider);
        let map_create=json!({"p_build":map_build,"p_title":null,"p_teams":1});
        let launch=http_post(mixed_http,Some(&map_host),prep,&map_create);
        assert_eq!(launch.0,200,"public geography preparation must be real: {}",launch.1);
        assert_eq!(launch.1["total_questions"],2);
        let map_room=launch.1["room_id"].as_str().unwrap();
        db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&map_room]).unwrap();
        let ticket=http_post(mixed_http,Some(&map_host),"qwiz_room_projector_ticket",&json!({"p_room":map_room}));
        assert_eq!(ticket.0,200);
        let map_regions:Vec<String>=db.query_one("SELECT array_agg(id ORDER BY id) FROM public.qwiz_geo_regions",&[]).unwrap().get(0);
        assert_eq!(map_regions.len(),89);
        let map_fixture=json!({"rust":format!("http://{mixed_http}"),"room":map_room,"code":launch.1["code"],
            "host":map_host,"player":map_player,"host_user":builder,"player_user":DEVICE,"build":map_build,
            "projector":ticket.1,"outsider":map_outsider,"geography":true,"geographyModes":map_modes,"regions":map_regions,"timeline":map_timeline,
            "topics":[{"id":map_topic,"name":"География России"},{"id":ordinary_topic,"name":"Стенд"}]});
        {
            use std::{io::{BufRead,BufReader,Write},process::{Command,Stdio}};
            let mut child=Command::new("node")
                .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/full-role-pages-e2e.mjs"))
                .env("QWIZ_FULL_BROWSER_FIXTURE",map_fixture.to_string())
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
            let mut pipe=child.stdin.take().unwrap();
            let mut actual_answers=0usize;
            let mut regions=std::collections::HashSet::with_capacity(map_modes.len());
            for line in BufReader::new(child.stdout.take().unwrap()).lines(){
                let line=line.unwrap();
                let Some(index)=line.strip_prefix("QWIZ_TEST_GEO_ANSWER ") else {println!("{line}");continue;};
                let index:usize=index.parse().unwrap();
                assert_eq!(index,actual_answers);
                let mode=map_modes[index];
                // Only this test driver sees the stored key. Neither role
                // responses nor the browser application receive a test verdict.
                let task:Value=db.query_one("SELECT g.tasks->($3::int) FROM public.qwiz_geo_runs g
                    JOIN public.org_next_players p ON (p.room_id,p.id)=(g.room_id,g.player_id)
                    WHERE g.room_id=$1::text::uuid AND g.card_position=1 AND p.user_id=$2::text::uuid
                    AND g.current_index=$3::int AND g.score=($3::int)*10 AND jsonb_array_length(g.tasks)=$4::int",
                    &[&map_room,&DEVICE,&(index as i32),&(map_modes.len() as i32)]).unwrap().get(0);
                assert_eq!(task["mode"],mode);
                assert!(regions.insert(task["region"].as_str().unwrap().to_owned()),"mixed deck repeated a region at {mode}");
                let answer=task["answer"].as_str().unwrap();
                assert!(!answer.is_empty());
                // Assert the original player RPC type/allowlist with the
                // actual persisted question, not a synthetic browser response.
                let by_room=json!({"p_room":map_room});
                let (status,view)=http_post(mixed_http,Some(&map_player),"qwiz_geo_read",&by_room);
                assert_eq!(status,200,"read failed for {mode}");
                assert_eq!(view["open"],true);
                assert_eq!(view["index"],index);
                assert_eq!(view["total"],map_modes.len());
                assert_eq!(view["score"],10*index);
                assert!(view.get("tasks").is_none());
                assert!(view.get("answer").is_none());
                assert!(view["last_answer"].is_null());
                let question=view["question"].as_object().unwrap();
                let fields:&[&str]=match mode {
                    "locate"=>&["mode","name"],
                    "identify"|"silhouette"=>&["mode","region","options"],
                    "flag"=>&["mode","flag","options"],
                    "detective"=>&["mode","capital","district","region_type","options"],
                    "neighbour"|"district"=>&["mode","name","options"],
                    _=>unreachable!(),
                };
                assert_eq!(question.len(),fields.len(),"unexpected RPC fields for {mode}");
                for &field in fields {assert_eq!(question.get(field),task.get(field),"{mode}/{field}");}
                if mode=="locate" {
                    assert_eq!(task["region"],answer);
                } else {
                    let choices=question["options"].as_array().unwrap();
                    assert_eq!(choices.len(),4,"choice count for {mode}");
                    assert_eq!(choices.iter().filter(|o|o["id"]==answer).count(),1,"one answer token for {mode}");
                    for option in choices {
                        assert_eq!(option.as_object().unwrap().len(),2);
                        assert!(!option["text"].as_str().unwrap().trim().is_empty());
                        let token=option["id"].as_str().unwrap();
                        assert!(token.len()==32&&token.bytes().all(|c|c.is_ascii_digit()||matches!(c,b'a'..=b'f')));
                    }
                }
                if index==0 {
                    assert_eq!(http_post(mixed_http,None,"qwiz_geo_read",&by_room).0,401);
                    assert_eq!(http_post(mixed_http,Some(&map_outsider),"qwiz_geo_read",&by_room).0,403);
                }
                let (status,aggregate)=http_post(mixed_http,Some(&map_host),"qwiz_geo_projection",&json!({"p_code":launch.1["code"]}));
                assert_eq!(status,200,"map host aggregate: {aggregate}");
                assert_eq!(aggregate["active"],true);
                assert_eq!(aggregate["players"],1);
                assert_eq!(aggregate["answered"],index);
                assert_eq!(aggregate["correct"],index);
                for field in ["question","tasks","answer","players_detail","player_id"]{
                    assert!(aggregate.get(field).is_none());
                }
                writeln!(pipe,"{}",json!({"mode":mode,"answer":answer})).unwrap();
                pipe.flush().unwrap();
                actual_answers+=1;
            }
            assert!(child.wait().unwrap().success(),"original three-page public mixed geography browser fixture");
            assert_eq!(actual_answers,map_modes.len());
            assert_eq!(regions.len(),map_modes.len());
        }
        let saved=public_state(db,map_room);
        assert_eq!(saved["phase"],"finished");
        assert_eq!(saved["raw_receipts"],2);
        assert_eq!(saved["score"],90);
        let run=db.query_one("SELECT count(*)::int, sum(current_index)::int, sum(correct_count)::int, sum(score)::int
            FROM public.qwiz_geo_runs WHERE room_id=$1::text::uuid AND card_position=1",&[&map_room]).unwrap();
        assert_eq!((run.get::<_,i32>(0),run.get::<_,i32>(1),run.get::<_,i32>(2),run.get::<_,i32>(3)),(1,7,7,70));
        println!("PUBLIC_ANSWER_HTTP_FULL_MAP_MIXED ordinary_answers=2 geo_runs=1 modes=7 distinct_regions=7 geo_answers=7 geo_points=70 whitelist_checks=7 host_aggregate=7 outsider_denied=1 final_score=90");


        // A second visit uses the same room and real editor/player/projector
        // flow, while each visit opens a fresh private deck and clock.
        let visits=json!([{"modes":["locate","identify"],"cardPosition":1,"roundTitle":"География России · первый визит","seconds":30},
          {"modes":["locate","district"],"cardPosition":3,"roundTitle":"География России · второй визит","seconds":40}]);
        let mut repeated_timeline=map_timeline.as_array().unwrap().clone();
        repeated_timeline[1]["title"]=visits[0]["roundTitle"].clone();
        repeated_timeline[1]["settings"]["geo_modes"]=visits[0]["modes"].clone();
        repeated_timeline[1]["settings"]["geo_count"]=json!(2);
        repeated_timeline[1]["settings"]["geo_seconds"]=json!(76);
        let mut second_map=repeated_timeline[1].clone();
        second_map["first_question"]=json!(2);
        second_map["title"]=visits[1]["roundTitle"].clone();
        second_map["settings"]["geo_modes"]=visits[1]["modes"].clone();
        second_map["settings"]["seconds"]=visits[1]["seconds"].clone();
        second_map["settings"]["geo_seconds"]=json!(96);
        let mut third_card=repeated_timeline[2].clone();
        third_card["first_question"]=json!(2);
        third_card["title"]=json!("Заключительный раунд");
        repeated_timeline.insert(3,second_map);
        repeated_timeline.insert(4,third_card);
        repeated_timeline[5]["first_question"]=json!(3);
        let mut third_question=q.clone();
        third_question["text"]=json!("Pick the final option");
        third_question["round_index"]=json!(4);
        let repeated_questions=json!([mixed_questions[0],mixed_questions[1],third_question]);
        let repeated_build:String=db.query_one("INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap().get(0);
        db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
          VALUES($1::text::uuid,$2::text::uuid,'Два визита географии',$3,$4)",
          &[&repeated_build,&builder,&repeated_questions,&Value::Array(repeated_timeline.clone())]).unwrap();
        let repeated=http_post(mixed_http,Some(&map_host),prep,&json!({"p_build":repeated_build,"p_title":null,"p_teams":1}));
        assert_eq!(repeated.0,200,"two geography visits should prepare: {}",repeated.1);
        assert_eq!(repeated.1["total_questions"],3);
        let repeated_room=repeated.1["room_id"].as_str().unwrap();
        db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&repeated_room]).unwrap();
        let repeat_ticket=http_post(mixed_http,Some(&map_host),"qwiz_room_projector_ticket",&json!({"p_room":repeated_room}));
        assert_eq!(repeat_ticket.0,200);
        let repeat_fixture=json!({"rust":format!("http://{mixed_http}"),"room":repeated_room,"code":repeated.1["code"],
            "host":map_host,"player":map_player,"host_user":builder,"player_user":DEVICE,"build":repeated_build,
            "projector":repeat_ticket.1,"outsider":map_outsider,"geography":true,"geographyVisits":visits,
            "regions":map_regions,"timeline":repeated_timeline,
            "topics":[{"id":map_topic,"name":"География России"},{"id":ordinary_topic,"name":"Стенд"}]});
        {
            use std::{io::{BufRead,BufReader,Write},process::{Command,Stdio}};
            let mut child=Command::new("node")
                .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/full-role-pages-e2e.mjs"))
                .env("QWIZ_FULL_BROWSER_FIXTURE",repeat_fixture.to_string())
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
            let mut pipe=child.stdin.take().unwrap();
            let mut steps=0usize;
            let mut regions=std::collections::HashSet::new();
            for line in BufReader::new(child.stdout.take().unwrap()).lines(){
                let line=line.unwrap();
                let Some(step)=line.strip_prefix("QWIZ_TEST_GEO_ANSWER ") else{println!("{line}");continue;};
                let (visit,index)=step.split_once(' ').unwrap();
                let (visit,index):(usize,usize)=(visit.parse().unwrap(),index.parse().unwrap());
                assert_eq!((visit,index),(steps/2,steps%2));
                let card=visits[visit]["cardPosition"].as_i64().unwrap() as i32;
                let task:Value=db.query_one("SELECT g.tasks->($4::int) FROM public.qwiz_geo_runs g
                    JOIN public.org_next_players p ON (p.room_id,p.id)=(g.room_id,g.player_id)
                    WHERE g.room_id=$1::text::uuid AND g.card_position=$3 AND p.user_id=$2::text::uuid
                    AND g.current_index=$4::int AND g.score=$4::int*10 AND jsonb_array_length(g.tasks)=2",
                    &[&repeated_room,&DEVICE,&card,&(index as i32)]).unwrap().get(0);
                assert_eq!(task["mode"],visits[visit]["modes"][index]);
                assert!(regions.insert(task["region"].as_str().unwrap().to_owned()),"same region across visits");
                writeln!(pipe,"{}",json!({"mode":task["mode"],"answer":task["answer"],"region":task["region"]})).unwrap();
                pipe.flush().unwrap();
                steps+=1;
            }
            assert!(child.wait().unwrap().success(),"original three-page repeat geography browser fixture");
            assert_eq!(steps,4);
        }
        let repeat_saved=public_state(db,repeated_room);
        assert_eq!(repeat_saved["phase"],"finished");
        assert_eq!(repeat_saved["raw_receipts"],3);
        assert_eq!(repeat_saved["score"],70);
        let repeat_runs:Value=db.query_one("SELECT jsonb_agg(jsonb_build_array(card_position,current_index,correct_count,score)
          ORDER BY card_position) FROM public.qwiz_geo_runs WHERE room_id=$1::text::uuid",&[&repeated_room]).unwrap().get(0);
        assert_eq!(repeat_runs,json!([[1,2,2,20],[3,2,2,20]]));
        let clocks=db.query_one("SELECT count(DISTINCT g.started_at),count(DISTINCT (g.config->>'seconds'))
          FROM public.qwiz_fixture_geo_cards g WHERE g.room_id=$1::text::uuid",&[&repeated_room]).unwrap();
        assert_eq!((clocks.get::<_,i64>(0),clocks.get::<_,i64>(1)),(2,2));
        println!("PUBLIC_ANSWER_HTTP_REPEAT_GEOGRAPHY visits=2 ordinary_answers=3 geo_runs=2 geo_answers=4 geo_points=40 unique_regions=4 independent_clocks=2 final_score=70");

        // Supplement the original-page run: two authenticated members have
        // independent eight-mode runs in one UUID room. This focused case
        // starts at the rules card; ordinary transitions were exercised above.
        let mut private_timeline=repeated_timeline.clone();
        let private_modes=["locate","identify","flag","silhouette","neighbour","detective","district","capital"];
        private_timeline[1]["settings"]["geo_modes"]=json!(private_modes);
        private_timeline[1]["settings"]["geo_count"]=json!(private_modes.len());
        private_timeline[1]["settings"]["geo_seconds"]=json!(38*private_modes.len());
        db.execute("UPDATE public.qwiz_fixture_compiled_builds SET timeline=$2,questions=$3 WHERE build_id=$1::text::uuid",
            &[&map_build,&Value::Array(private_timeline.clone()),&repeated_questions]).unwrap();
        let private_launch=http_post(mixed_http,Some(&map_host),prep,&map_create);
        assert_eq!(private_launch.0,200,"private decks prepare: {}",private_launch.1);
        let private_room=private_launch.1["room_id"].as_str().unwrap();
        assert_ne!(private_room,map_room);
        let private_code=json!({"p_code":private_launch.1["code"]});
        let p_room=json!({"p_room":private_room});
        for (bearer,name) in [(&map_player,"Private One"),(&map_outsider,"Private Two")] {
            assert_eq!(http_post(mixed_http,Some(bearer),join,&json!({"p_code":private_launch.1["code"],"p_name":name})).0,200);
        }
        assert_eq!(http_post(mixed_http,Some(&map_host),lobby_action,
            &json!({"p_room":private_room,"p_action":"confirm","p_input":{}})).0,200);
        db.execute("UPDATE public.org_next_rooms SET phase='intermission',question_index=0 WHERE id=$1::text::uuid",&[&private_room]).unwrap();
        db.execute("INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings) VALUES($1::text::uuid,1,'География России','card_intro',$2)",
            &[&private_room,&json!({"queued_kind":"round","queued_settings":private_timeline[1]["settings"],"lead_seconds":10})]).unwrap();
        let (_,rules)=http_post(mixed_http,Some(&map_host),read,&private_code);
        let start=http_post(mixed_http,Some(&map_host),checked,&json!({"p_room":private_room,"p_action":"next","p_revision":rules["control_revision"]}));
        assert_eq!(start.0,200,"private decks open: {}",start.1);
        let etag=|headers:&str|headers.lines().find_map(|line|{
            let (field,value)=line.split_once(':')?;
            field.eq_ignore_ascii_case("etag").then(||value.trim().to_owned())
        }).expect("active native geo reply must carry an ETag");
        let private_read=|token:&str|http_post_headers(mixed_http,Some(token),"qwiz_geo_read",&p_room,&[]);
        let private_play=|token:&str,tag:&str,key:u32,answer:Option<&str>|http_post_headers(
            mixed_http,Some(token),"qwiz_geo_play",&json!({"p_room":private_room,"p_answer":answer}),
            &[("If-Match",tag),("Idempotency-Key",&format!("{key:032x}"))]);
        let mut visits=Vec::new();
        for token in [&map_player,&map_outsider] {
            let (s,v,h)=private_read(token);
            assert_eq!(s,200);assert_eq!(v,json!({"active":true,"_write_required":true}));
            let (s,v,_)=private_play(token,&etag(&h),1,None);
            assert_eq!(s,200);
            assert_eq!(v["index"],0);assert_eq!(v["total"],private_modes.len());
            visits.push(v["question"].clone());
        }
        let saved_decks:Vec<Value>=db.query("SELECT g.tasks FROM public.qwiz_geo_runs g
            JOIN public.org_next_players p ON (p.room_id,p.id)=(g.room_id,g.player_id)
            WHERE g.room_id=$1::text::uuid AND g.card_position=1 ORDER BY p.user_id=$2::text::uuid DESC",
            &[&private_room,&DEVICE]).unwrap().into_iter().map(|r|r.get(0)).collect();
        assert_eq!(saved_decks.len(),2);
        for deck in &saved_decks {
            let deck=deck.as_array().unwrap();
            assert_eq!(deck.len(),private_modes.len());
            assert!(deck.iter().zip(private_modes).all(|(q,mode)|q["mode"]==mode));
        }
        assert_ne!(saved_decks[0][1]["answer"],saved_decks[1][1]["answer"],"sealed textual tokens must be private");
        // Finish one player; the other player's question and score do not move.
        for (index,mode) in private_modes.iter().enumerate(){
            let (s,v,h)=private_read(&map_player);
            assert_eq!(s,200);
            assert_eq!(v["index"],index);
            assert_eq!(v["question"]["mode"],*mode);
            let task=&saved_decks[0][index];
            let right=task["answer"].as_str().unwrap();
            let valid=*mode!="district";
            // Choose a genuine wrong option only for the district question.
            // Locate has a region-selection widget, not a textual choice list.
            let answer=if valid {right} else {
                task["options"].as_array().unwrap().iter().filter_map(|o|o["id"].as_str()).find(|id|*id!=right).unwrap()
            };
            let (s,v,_)=private_play(&map_player,&etag(&h),2+index as u32,Some(answer));
            assert_eq!(s,200,"geo play {mode}: {v}");
            assert_eq!(v["last_correct"],valid);
            assert_eq!(v["last_award"],if valid{10}else{0});
        }
        let (s,other_view,h)=private_read(&map_outsider);
        assert_eq!(s,200);
        assert_eq!(other_view["question"],visits[1]);
        assert_eq!(other_view["index"],0);
        assert_eq!(other_view["score"],0);
        assert_eq!(public_state(db,private_room)["score"],70);
        assert_eq!(http_post(mixed_http,Some(&map_host),read,&private_code).1["activity"]["type"],"round");
        // Seed an assigned-but-unanswered *valid* locate task whose region
        // is the deterministic rank winner for a history-less second visit.
        // This is an out-of-band oracle fixture, not a way to enter or
        // change a live game. Both browser visits above remained unseeded.
        let second_player:String=db.query_one("SELECT id::text FROM public.org_next_players
          WHERE room_id=$1::text::uuid AND user_id=$2::text::uuid",&[&private_room,&outsider]).unwrap().get(0);
        let would_repeat:Value=db.query_one("SELECT jsonb_build_object('mode','locate','region',id,'answer',id,
             'name',name,'capital',capital,'district',fd,'region_type',kind,'flag',flag,
             'options',jsonb_build_array(jsonb_build_object('id',id,'text',name)))
          FROM public.qwiz_geo_regions
          ORDER BY md5(id||':'||$2::text||':'||$1::text||':3:1'),id LIMIT 1",&[&private_room,&second_player]).unwrap().get(0);
        assert_eq!(db.execute("UPDATE public.qwiz_geo_runs SET tasks=jsonb_set(tasks,'{0}',$3::jsonb)
            WHERE room_id=$1::text::uuid AND player_id=$2::text::uuid AND current_index=0 AND card_position=1",
            &[&private_room,&second_player,&would_repeat]).unwrap(),1);
        let expected:String=db.query_one("SELECT candidate.id FROM public.qwiz_geo_regions candidate WHERE NOT EXISTS(
          SELECT FROM public.qwiz_geo_runs g CROSS JOIN LATERAL jsonb_array_elements(g.tasks) t
          WHERE (g.room_id,g.player_id,g.card_position)=($1::text::uuid,$2::text::uuid,1) AND t.value->>'region'=candidate.id)
          ORDER BY md5(candidate.id||':'||$2::text||':'||$1::text||':3:1'),candidate.id LIMIT 1",
          &[&private_room,&second_player]).unwrap().get(0);
        assert_ne!(would_repeat["region"],expected,"the seeded prior deck must change selection");

        // Manual Next goes to geography results while the other player
        // has not played. The original browser path already traversed the
        // middle round; this focused fixture fast-forwards to the next intro.
        let (_,current)=http_post(mixed_http,Some(&map_host),read,&private_code);
        assert_eq!(http_post(mixed_http,Some(&map_host),checked,&json!({"p_room":private_room,
            "p_action":"next","p_revision":current["control_revision"]})).0,200);
        assert_eq!(http_post(mixed_http,Some(&map_host),read,&private_code).1["activity"]["type"],"round_stats");
        db.execute("UPDATE public.org_next_rooms SET question_index=1 WHERE id=$1::text::uuid",&[&private_room]).unwrap();
        db.execute("UPDATE public.qwiz_room_activity SET card_position=3,kind='card_intro',title='Вторая карта',
          settings=$2,entered_at=clock_timestamp() WHERE room_id=$1::text::uuid",
          &[&private_room,&json!({"queued_kind":"round","queued_settings":private_timeline[3]["settings"],"lead_seconds":10})]).unwrap();
        let (_,current)=http_post(mixed_http,Some(&map_host),read,&private_code);
        assert_eq!(http_post(mixed_http,Some(&map_host),checked,&json!({"p_room":private_room,
            "p_action":"next","p_revision":current["control_revision"]})).0,200);
        let (s,new_view,new_headers)=private_read(&map_outsider);
        assert_eq!(s,200);assert_eq!(new_view,json!({"active":true,"_write_required":true}));
        let first_card_tag=etag(&h);
        let (s,stale,_)=private_play(&map_outsider,&first_card_tag,2,Some(would_repeat["answer"].as_str().unwrap()));
        assert_eq!(s,409);assert_eq!(stale["error"],"stale_question");
        let (s,new_view,new_headers)=private_play(&map_outsider,&etag(&new_headers),3,None);
        assert_eq!(s,200);assert_eq!(new_view["index"],0);assert_eq!(new_view["question_seconds"],40);
        let second_answer:Value=db.query_one("SELECT tasks->0 FROM public.qwiz_geo_runs
            WHERE (room_id,player_id,card_position)=($1::text::uuid,$2::text::uuid,3)",
            &[&private_room,&second_player]).unwrap().get(0);
        assert_eq!(second_answer["region"],expected,"the native generator must use all assigned history");
        let (s,v,_)=private_play(&map_outsider,&etag(&new_headers),4,Some(second_answer["answer"].as_str().unwrap()));
        assert_eq!(s,200);assert_eq!(v["last_award"],10);
        assert_eq!(public_state(db,private_room)["score"],80);
        let prior=db.query_one("SELECT current_index,score FROM public.qwiz_geo_runs
            WHERE (room_id,player_id,card_position)=($1::text::uuid,$2::text::uuid,1)",
            &[&private_room,&second_player]).unwrap();
        assert_eq!((prior.get::<_,i32>(0),prior.get::<_,i32>(1)),(0,0));
        println!("PUBLIC_ANSWER_HTTP_MAP_PRIVATE modes=8 players=2 separate_decks=2 correct_awards=8 wrong_awards=0 stale_denied=1 shared_score=80");
        println!("PUBLIC_ANSWER_HTTP_REPEAT_HISTORY prior_unanswered=1 seeded_collision_rejected=1 same_player=1 prior_score_untouched=1");

        // A single editor timeline, no seeded phases: hand the original pages
        // their ordinary/map/ordinary/duel/ordinary/finale room.
        let mut combined_plan=repeated_timeline.clone();
        combined_plan[1]["title"]=json!("География России");
        combined_plan[1]["settings"]["geo_modes"]=json!(["locate"]);
        combined_plan[1]["settings"]["geo_count"]=json!(1);
        combined_plan[1]["settings"]["geo_seconds"]=json!(38);
        combined_plan[3]=prize_timeline[1].clone();
        combined_plan[3]["first_question"]=json!(2);
        // The separate history fixture intentionally ends mid-visit. A fresh
        // synthetic host keeps its active-room guard out of these assertions.
        let combo_owner:String=db.query_one("INSERT INTO auth.users(id) VALUES(gen_random_uuid()) RETURNING id::text",
            &[]).unwrap().get(0);
        db.execute("INSERT INTO public.qwiz_fixture_host_acl(user_id) VALUES($1::text::uuid)",&[&combo_owner]).unwrap();
        let (_,combined_host)=token(db,38,&combo_owner);
        let (_,combined_player)=token(db,39,DEVICE);
        let (_,combined_outsider)=token(db,40,outsider);
        for captain_first in [false,true] {
            let mut plan=combined_plan.clone();
            if captain_first {
                plan.swap(1,3);
                plan[1]["first_question"]=json!(1);
                plan[3]["first_question"]=json!(2);
            }
            mixed_geography_captain(db,mixed_http,&combo_owner,&combined_host,&combined_player,&combined_outsider,
                &plan,&repeated_questions,&map_regions,map_topic,ordinary_topic,captain_first);
        }

        // A genuine editor bonus card (workspace data-card="bonus") surrounded
        // by ordinary questions. The browser observes symbols, not an SQL oracle.
        let (_,secret_host)=token(db,41,&combo_owner);
        let (_,secret_player)=token(db,42,DEVICE);
        let (_,secret_outsider)=token(db,43,outsider);
        let mut secret_plan=prize_timeline.clone();
        let settings=&mut secret_plan[1]["settings"];
        settings["arcade_mode"]=json!("sequence_memory");
        settings["arcade_seconds"]=json!(45);
        settings["arcade_score_points"]=json!(10);
        settings["secret_challenge"]=json!(1);
        settings["bonus_min_points"]=json!(3);
        settings["bonus_lead"]=json!(0);
        settings["bonus_vote_seconds"]=json!(60);
        secret_plan[1]["type"]=json!("bonus");
        secret_plan[1]["title"]=json!("Секретный код");
        editor_secret_code(db,mixed_http,&combo_owner,&secret_host,&secret_player,&secret_outsider,
            &secret_plan,&mixed_questions);

        let _=mixed_stop.send(());
        mixed_server.join().unwrap();
        println!("PUBLIC_ANSWER_HTTP_FULL_MIXED persisted_answers=2 rating=15 one_boost=12 wallet=20 score=47");

        // Separate matched baseline and Realtime rooms; no production users.
        let (baseline,_)=public_seed_owned(db,&q,creator,&[],"lobby");
        let (ws_room,_)=public_seed_owned(db,&q,builder,&[],"lobby");
        let wave_questions=json!([q,q,q,q,q,q]);
        for room in [&baseline,&ws_room] {
            db.execute("UPDATE public.org_next_quizzes SET questions=$2
              WHERE id=(SELECT quiz_id FROM public.org_next_rooms WHERE id=$1::text::uuid)",
              &[room,&wave_questions]).unwrap();
        }
        let code_of=|db:&mut postgres::Client,room:&str|->String {
            db.query_one("SELECT code FROM public.org_next_rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get(0)
        };
        let baseline_code=code_of(db,&baseline);
        let ws_code=code_of(db,&ws_room);
        db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&ws_room]).unwrap();
        let _=live_stop.send(());
        live_server.join().unwrap();
        let snapshot=json!({"issuer":ISS,"fetched_at":now(),"jwks":serde_json::from_str::<Value>(&keys(k)).unwrap()});
        let load_key=std::sync::Arc::new(qwiz_core::geo_http_stand::KeyCache::new(ISS,&snapshot.to_string(),
          std::time::Duration::from_secs(600)).unwrap());
        let (load_addr,load_stop,load_server,_)=start_answer_http_mode(cfg,load_key,false,4,true);
        let (_,load_base_host)=token(db,30,creator);
        let (_,load_native_host)=token(db,31,builder);
        let mut players=Vec::new();
        for n in 0..80u64 {
            let uid=format!("cc000000-0000-4000-8000-{n:012x}");
            db.execute("INSERT INTO auth.users(id) VALUES($1::text::uuid)",&[&uid]).unwrap();
            let (_,jwt)=token(db,1000+n,&uid);
            players.push(jwt);
        }
        let load_ticket=http_post(load_addr,Some(&load_native_host),"qwiz_room_projector_ticket",&json!({"p_room":ws_room}));
        assert_eq!(load_ticket.0,200);
        let workload=json!({
          "rust":format!("http://{load_addr}"),"pid":std::process::id(),"players":players,
          "baseline":{"room":baseline,"code":baseline_code,"host":load_base_host},
          "native":{"room":ws_room,"code":ws_code,"host":load_native_host,"ticket":load_ticket.1["ticket"]}
        });
        let result=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/public-realtime-load.mjs"))
            .env("QWIZ_REALTIME_LOAD_FIXTURE",workload.to_string()).output().unwrap();
        let _=load_stop.send(());
        load_server.join().unwrap();
        assert!(result.status.success(),"realtime load: {}\n{}",String::from_utf8_lossy(&result.stdout),String::from_utf8_lossy(&result.stderr));
        print!("{}",String::from_utf8_lossy(&result.stdout));
        for room in [&baseline,&ws_room] {
            let state=public_state(db,room);
            assert_eq!(state["phase"],"finished");
            assert_eq!(state["raw_receipts"],480);
            assert_eq!(state["score"],4800);
        }
        let journal:i64=db.query_one("SELECT count(*) FROM public.qwiz_fixture_events WHERE room_id=$1::text::uuid",&[&ws_room]).unwrap().get(0);
        assert_eq!(journal,93);
        println!("PUBLIC_ANSWER_LOAD_PERSISTENCE rooms=2 answers_per_room=480 score_per_room=4800 realtime_journal=93");
    }
}

/// Two previously independent mini-games share the editor room, roster and
/// ledger. The driver may see answer keys; application clients never do.
fn mixed_geography_captain(db:&mut postgres::Client,address:std::net::SocketAddr,owner:&str,
    host:&str,player:&str,outsider:&str,plan:&[Value],deck:&Value,regions:&[String],map_topic:&str,ordinary_topic:&str,captain_first:bool) {
    use std::{io::{BufRead,BufReader,Write},process::{Command,Stdio}};
    let build:String=db.query_one("INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap().get(0);
    let insert="INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
        VALUES($1::text::uuid,$2::text::uuid,'География и дуэль капитанов',$3,$4)
        ON CONFLICT(build_id) DO UPDATE SET questions=excluded.questions,timeline=excluded.timeline";
    let enter=json!({"p_build":build,"p_title":null,"p_teams":1});
    let prepare=||http_post(address,Some(host),"qwiz_prepare_room",&enter);
    let (geo_card,duel_card):(i32,i32)=if captain_first {(3,1)}else{(1,3)};
    // Keep indexes consistent: adjacency and repeated duel are genuinely
    // unsupported layouts, not failures caused by malformed question metadata.
    let reject=|db:&mut postgres::Client,cards:Vec<Value>,questions:&Value|{
        db.execute(insert,&[&build,&owner,questions,&Value::Array(cards)]).unwrap();
        assert_eq!(prepare().0,409,"unsupported composition must not create a room");
    };
    let mut adjacent=plan.to_vec();
    adjacent.swap(2,3);
    adjacent[2]["first_question"]=json!(1);
    let mut adjacent_deck=deck.clone();
    adjacent_deck[1]["round_index"]=json!(3);
    reject(db,adjacent,&adjacent_deck);
    let mut twice_duel=plan.to_vec();
    twice_duel[geo_card as usize]=plan[duel_card as usize].clone();
    twice_duel[geo_card as usize]["first_question"]=json!(if captain_first {2}else{1});
    reject(db,twice_duel,deck);
    if captain_first {
        // Four ordinary questions surround and separate three special cards.
        let mut four=deck.as_array().unwrap().clone();
        four.push(four.last().unwrap().clone());
        four[3]["round_index"]=json!(6);
        for duel_at in [1,3,5] {
            let mut cards=Vec::new();
            for n in 0..4 {
                let mut ordinary=plan[0].clone();
                ordinary["first_question"]=json!(n);
                cards.push(ordinary);
                if n<3 {
                    let idx=if 2*n+1==duel_at {duel_card}else{geo_card};
                    let mut special=plan[idx as usize].clone();
                    special["first_question"]=json!(n+1);
                    cards.push(special);
                }
            }
            let mut finale=plan.last().unwrap().clone();
            finale["first_question"]=json!(4);
            cards.push(finale);
            reject(db,cards,&json!(four));
        }
    }
    assert_eq!(db.query_one("SELECT count(*) FROM public.qwiz_room_builds WHERE build_id=$1::text::uuid",
        &[&build]).unwrap().get::<_,i64>(0),0);
    db.execute(insert,&[&build,&owner,deck,&json!(plan)]).unwrap();
    let (status,result)=prepare();
    assert_eq!(status,200,"mixed geography/captain room: {result}");
    assert_eq!(result["total_questions"],3);
    let room=result["room_id"].as_str().unwrap();
    let code=&result["code"];
    db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&room]).unwrap();
    let ticket=http_post(address,Some(host),"qwiz_room_projector_ticket",&json!({"p_room":room}));
    assert_eq!(ticket.0,200);
    let fixture=json!({"rust":format!("http://{address}"),"room":room,"code":code,
        "host":host,"player":player,"host_user":owner,"player_user":DEVICE,"build":build,
        "projector":ticket.1,"outsider":outsider,"mixed":true,"geography":true,"geographyCaptain":true,
        "captainFirst":captain_first,"geographyModes":["locate"],"regions":regions,"timeline":plan,
        "topics":[{"id":map_topic,"name":"География России"},{"id":ordinary_topic,"name":"Стенд"}]});
    let mut child=Command::new("node")
        .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/full-role-pages-e2e.mjs"))
        .env("QWIZ_FULL_BROWSER_FIXTURE",fixture.to_string())
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
    let mut pipe=child.stdin.take().unwrap();
    let mut oracles=0;
    let marker=if captain_first {"PUBLIC_ANSWER_BROWSER_CAPTAIN_GEOGRAPHY "}else{"PUBLIC_ANSWER_BROWSER_GEOGRAPHY_CAPTAIN "};
    let mut browser_accepted=false;
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        let line=line.unwrap();
        let reply=match line.as_str(){
            "QWIZ_TEST_GEO_ANSWER 0"=>{
                assert_eq!(oracles,if captain_first {1}else{0});
                let task:Value=db.query_one("SELECT g.tasks->0 FROM public.qwiz_geo_runs g
                    JOIN public.org_next_players p ON (p.room_id,p.id)=(g.room_id,g.player_id)
                    WHERE g.room_id=$1::text::uuid AND g.card_position=$3 AND p.user_id=$2::text::uuid
                    AND g.current_index=0 AND jsonb_array_length(g.tasks)=1",&[&room,&DEVICE,&geo_card]).unwrap().get(0);
                assert_eq!(task["mode"],"locate");
                json!({"mode":task["mode"],"answer":task["answer"],"region":task["region"]})
            },
            "QWIZ_TEST_PAIR_PLAN"=>{
                assert_eq!(oracles,if captain_first {0}else{1});
                let board:Value=db.query_one("SELECT deck FROM public.qwiz_arcade_memory_players
                    WHERE room_id=$1::text::uuid AND card_position=$2",&[&room,&duel_card]).unwrap().get(0);
                let symbols:Vec<u8>=serde_json::from_value(board).unwrap();
                json!((0..6).map(|s|symbols.iter().enumerate().filter_map(|(i,&t)|(s==t).then_some(i))
                    .collect::<Vec<_>>()).collect::<Vec<_>>())
            },
            _=>{
                if line.starts_with(marker) && line.ends_with("final_score=67") { browser_accepted=true; }
                println!("{line}"); continue;
            }
        };
        writeln!(pipe,"{reply}").unwrap(); pipe.flush().unwrap(); oracles+=1;
    }
    assert!(child.wait().unwrap().success(),"three-role geography/captain browser fixture");
    assert_eq!(oracles,2); assert!(browser_accepted);
    let saved=public_state(db,room);
    assert_eq!(saved["phase"],"finished");
    assert_eq!(saved["raw_receipts"],3);
    assert_eq!(saved["score"],67);
    let ledger=db.query_one("SELECT
        (SELECT count(*) FROM public.qwiz_geo_runs WHERE room_id=$1::text::uuid AND card_position=$2 AND current_index=1 AND correct_count=1 AND score=10),
        (SELECT count(*) FROM public.qwiz_arcade_runs WHERE room_id=$1::text::uuid AND card_position=$3 AND mode='captain' AND awarded_at IS NOT NULL AND winner_team IS NOT NULL),
        (SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid AND card_position=$3 AND choice='headstart' AND round_index=$4 AND points_awarded=12 AND applied_at IS NOT NULL)",
        &[&room,&geo_card,&duel_card,&(duel_card+1)]).unwrap();
    assert_eq!((ledger.get::<_,i64>(0),ledger.get::<_,i64>(1),ledger.get::<_,i64>(2)),(1,1,1));
    let direction=if captain_first {"CAPTAIN_GEOGRAPHY"}else{"GEOGRAPHY_CAPTAIN"};
    println!("PUBLIC_ANSWER_HTTP_{direction} adjacent_denied=1 repeated_duel_denied=1 shared_room=1 ordinary_answers=3 geo_points=10 captain_rating=15 headstart=12 final_score=67");
}

/// Verify the secret card against persisted public rows after normal play.
/// Never inject a phase, time, seed solution, winner or vote.
fn editor_secret_code(db:&mut postgres::Client,address:std::net::SocketAddr,owner:&str,
    host:&str,player:&str,outsider:&str,plan:&Value,deck:&Value) {
    let build:String=db.query_one("INSERT INTO public.qwiz_builds VALUES(gen_random_uuid()) RETURNING id::text",&[]).unwrap().get(0);
    db.execute("INSERT INTO public.qwiz_fixture_compiled_builds(build_id,owner_id,title,questions,timeline)
        VALUES($1::text::uuid,$2::text::uuid,'Секретный код',$3,$4)",&[&build,&owner,deck,plan]).unwrap();
    let prep=http_post(address,Some(host),"qwiz_prepare_room",&json!({"p_build":build,"p_teams":1,"p_title":null}));
    assert_eq!(prep.0,200,"public editor secret code did not prepare: {}",prep.1);
    assert_eq!(prep.1["total_questions"],2);
    let room=prep.1["room_id"].as_str().unwrap();
    db.execute("INSERT INTO public.qwiz_fixture_event_rooms VALUES($1::text::uuid)",&[&room]).unwrap();
    let ticket=http_post(address,Some(host),"qwiz_room_projector_ticket",&json!({"p_room":room}));
    assert_eq!(ticket.0,200);
    let fixture=json!({"rust":format!("http://{address}"),"room":room,"code":prep.1["code"],"host":host,
        "player":player,"host_user":owner,"player_user":DEVICE,"build":build,"projector":ticket.1,
        "outsider":outsider,"secretCode":true,"timeline":plan});
    let out=std::process::Command::new("node").arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("browser/full-role-pages-e2e.mjs")).env("QWIZ_FULL_BROWSER_FIXTURE",fixture.to_string()).output().unwrap();
    assert!(out.status.success(),"secret code on the original pages: {}",String::from_utf8_lossy(&out.stderr));
    let stdout=String::from_utf8_lossy(&out.stdout);
    assert!(stdout.lines().any(|line|line.starts_with("PUBLIC_ANSWER_BROWSER_SECRET_CODE ")&&line.ends_with("final_score=42")));
    print!("{stdout}");
    let state=public_state(db,room);
    assert_eq!((state["phase"].as_str(),state["raw_receipts"].as_i64(),state["score"].as_i64()),(Some("finished"),Some(2),Some(42)));
    let row=db.query_one("SELECT
      (SELECT count(*) FROM public.qwiz_secret_code_sessions WHERE room_id=$1::text::uuid AND card_position=1 AND template_no=1),
      (SELECT count(*) FROM public.qwiz_secret_code_answers WHERE room_id=$1::text::uuid),
      (SELECT count(*) FROM public.qwiz_secret_code_answers a JOIN public.qwiz_secret_code_sessions s USING(room_id,card_position)
         WHERE a.room_id=$1::text::uuid AND a.card_position=1 AND a.answer=s.code AND a.exact=4 AND a.points=10),
      (SELECT count(*) FROM public.qwiz_arcade_runs WHERE room_id=$1::text::uuid AND mode='sequence_memory' AND awarded_at IS NOT NULL AND winner_team IS NOT NULL),
      (SELECT count(*) FROM public.qwiz_round_boosts WHERE room_id=$1::text::uuid AND card_position=1 AND choice='headstart' AND round_index=2 AND points_awarded=12 AND applied_at IS NOT NULL),
      (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=$1::text::uuid AND card_position=1 AND code='sequence_memory_win' AND title='Хранители кода' AND credits=15)", &[&room]).unwrap();
    for i in 0..6 {assert_eq!(row.get::<usize,i64>(i),1);}
    println!("PUBLIC_ANSWER_HTTP_SECRET_CODE template=1 secret_answers=1 exact=4 secret_points=10 ordinary_answers=2 winner_ratings=1 headstart=12 final_score=42");
}
