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
        "session_id":SID,"iat":n,"exp":n+180})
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

fn public_seed(db: &mut postgres::Client, question: &Value, users: &[&str]) -> (String,String) {
    for user in users {
        db.execute("INSERT INTO auth.users VALUES($1::text::uuid) ON CONFLICT DO NOTHING",&[user]).unwrap();
    }
    let row=db.query_one("WITH quiz AS (
      INSERT INTO public.org_next_quizzes(owner_id,title,questions)
      VALUES($1::text::uuid,'Fixture',jsonb_build_array($2::jsonb)) RETURNING id
    ) INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title,phase,question_index,ends_at,qwiz_question_generation)
      SELECT id,$1::text::uuid,upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),'Fixture','question',0,clock_timestamp()+interval '60 seconds',gen_random_uuid()
      FROM quiz RETURNING id::text,qwiz_question_generation::text",&[&users[0],question]).unwrap();
    let room: String=row.get(0);
    let generation: String=row.get(1);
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
fn public_state(db:&mut postgres::Client,room:&str)->Value {
    db.query_one("SELECT jsonb_build_object('phase',r.phase,'score',t.score,'raw_receipts',(SELECT count(*) FROM public.org_next_answers WHERE room_id=r.id),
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
    let adapter=PublicAnswer::attach(&mut db).unwrap();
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
        tx.query_one("SELECT set_config('request.jwt.claim.sub',$1,true)",&[&SUB]).unwrap();
        let reply:Value=tx.query_one("SELECT public.qwiz_submit_answer($1::text::uuid,$2)",&[&legacy,&fenced(p.clone(),&lg)]).unwrap().get(0);
        tx.commit().unwrap();
        assert_eq!(ack,reply);
        assert_eq!(public_state(&mut db,&native),public_state(&mut db,&legacy),"{}",q["kind"]);
    }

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
    println!("PUBLIC_ANSWER_GATE parity_cases={} linked_duplicate=1 atomic_overflow=1 final_reveal=1",cases.len());
}
