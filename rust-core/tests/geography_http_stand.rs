#![cfg(feature = "http-stand")]
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use qwiz_core::geo_http_stand::{bind, bind_with_queue, JwtVerifier, KeyCache};
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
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
#[test]
fn verifier_pins_algorithm_issuer_audience_role_session_signature_and_time() {
    let k = key();
    let other = key();
    let v = JwtVerifier::new(ISS, &keys(&k)).unwrap();
    assert!(JwtVerifier::new(ISS, r#"{"keys":[]}"#).is_err());
    let clean = claims();
    assert!(v.verify(&sign(&k, &clean, "stand-1")).is_ok());
    assert!(v.verify(&sign(&other, &clean, "stand-1")).is_err());
    assert!(v.verify(&sign(&k, &clean, "untrusted")).is_err());
    for (claim, value) in [
        ("iss", json!("https://else.invalid/auth/v1")),
        ("aud", json!("anon")),
        ("role", json!("service_role")),
        ("session_id", json!("invalid")),
        ("sub", json!("invalid")),
        ("exp", json!(now() - 1)),
        ("iat", json!(now() + 90)),
        ("nbf", json!(now() + 90)),
    ] {
        let mut c = clean.clone();
        c[claim] = value;
        assert!(v.verify(&sign(&k, &c, "stand-1")).is_err(), "{claim}");
    }
}
fn snapshot(at: u64, key: &EcdsaKeyPair, kid: &str) -> String {
    json!({"issuer":ISS,"fetched_at":at,
        "jwks":serde_json::from_str::<Value>(&keys(key).replace("stand-1",kid)).unwrap()})
    .to_string()
}
#[test]
fn rotation_replaces_keys_without_accepting_bad_rollback_or_stale_snapshots() {
    let a = key();
    let b = key();
    let t = now();
    let cache = KeyCache::new(
        ISS,
        &snapshot(t - 1, &a, "stand-1"),
        Duration::from_secs(60),
    )
    .unwrap();
    let old = sign(&a, &claims(), "stand-1");
    let new = sign(&b, &claims(), "stand-2");
    assert!(cache.verify(&old).is_ok());
    assert!(cache.verify(&new).is_err());
    assert!(cache
        .refresh(&snapshot(t, &b, "stand-2").replace(ISS, "https://wrong.invalid/auth/v1"))
        .is_err());
    assert!(cache.refresh("{").is_err());
    assert!(cache.verify(&old).is_ok());
    cache.refresh(&snapshot(t, &b, "stand-2")).unwrap();
    assert!(cache.refresh(&snapshot(t - 1, &a, "stand-1")).is_err());
    assert!(cache.refresh(&snapshot(t + 1, &a, "stand-1")).is_err());
    assert!(cache.verify(&old).is_err());
    assert!(cache.verify(&new).is_ok());
    assert!(KeyCache::new(
        ISS,
        &snapshot(t - 61, &a, "stand-1"),
        Duration::from_secs(60)
    )
    .is_err());
}
#[test]
fn expired_cache_refuses_previously_valid_signature_without_refresh() {
    let a = key();
    let t = now();
    let cache = KeyCache::new(ISS, &snapshot(t, &a, "stand-1"), Duration::from_secs(1)).unwrap();
    let token = sign(&a, &claims(), "stand-1");
    std::thread::sleep(Duration::from_millis(1050));
    assert!(cache.verify(&token).is_err());
}

fn config() -> postgres::Config {
    let cfg: postgres::Config = std::env::var(URL).unwrap().parse().unwrap();
    assert_eq!(cfg.get_dbname(), Some("qwiz_geo_stand"));
    assert!(matches!(cfg.get_hosts(),[postgres::config::Host::Tcp(s)] if s=="127.0.0.1"));
    cfg
}
fn run_sid(room: i64, role: u32) -> String {
    format!(
        "{role:08x}-{:04x}-4000-8000-{:012x}",
        room >> 48,
        room & 0xffff_ffff_ffff
    )
}
fn seed() -> i64 {
    let room = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as i64;
    let mut db = config().connect(postgres::NoTls).unwrap();
    let mut t = db.transaction().unwrap();
    let item = json!({"mode":"locate","region":"r_a","answer":"r_a","name":"Saved label","capital":"A",
        "district":"North","region_type":"region","flag":null,"options":[{"id":"r_a","text":"Saved label"}]});
    let deck = json!([item.clone(), item]);
    t.execute("INSERT INTO qwiz_geo_stand.catalog VALUES('r_a','Current catalog label') ON CONFLICT DO NOTHING",&[]).unwrap();
    t.execute("INSERT INTO qwiz_geo_stand.rooms(id,card,deadline_us,question_seconds,answer_seconds,modes)
        VALUES($1,6,(extract(epoch FROM clock_timestamp())*1000000)::bigint+120000000,30,8,ARRAY['locate'])",&[&room]).unwrap();
    t.execute(
        "INSERT INTO qwiz_geo_stand.teams(room,id) VALUES($1,1)",
        &[&room],
    )
    .unwrap();
    t.execute(
        "INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team) VALUES($1,$1,1,1)",
        &[&room],
    )
    .unwrap();
    t.execute(
        "INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us)
        VALUES($1,6,1,$2,(extract(epoch FROM clock_timestamp())*1000000)::bigint)",
        &[&room, &deck],
    )
    .unwrap();
    for (subject, role, kind) in [(SUB, 1, "owner"), (DEVICE, 2, "device")] {
        let sid = run_sid(room, role);
        t.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '20 min')",&[&sid,&subject]).unwrap();
        t.execute(
            "INSERT INTO qwiz_geo_stand.player_access VALUES($1,$2,$1,$3)",
            &[&room, &subject, &kind],
        )
        .unwrap();
    }
    t.commit().unwrap();
    room
}
fn wire(addr: SocketAddr, jwt: Option<&str>, raw: &str) -> (u16, String, Value) {
    let mut c = TcpStream::connect_timeout(&addr, Duration::from_secs(4)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let bearer = jwt.map_or(String::new(), |j| format!("Authorization: Bearer {j}\r\n"));
    write!(c,"POST /stand/geography/answer HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n{bearer}Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{raw}",raw.len()).unwrap();
    let mut out = String::new();
    c.read_to_string(&mut out).unwrap();
    let (h, b) = out.split_once("\r\n\r\n").unwrap();
    assert!(h.to_ascii_lowercase().contains("cache-control: no-store"));
    (
        h.split_whitespace().nth(1).unwrap().parse().unwrap(),
        h.to_ascii_lowercase(),
        serde_json::from_str(b).unwrap(),
    )
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the initialized disposable PostgreSQL fixture"]
async fn http_auth_error_projection_deduplication_and_db_updates() {
    let room = tokio::task::spawn_blocking(seed).await.unwrap();
    let k = key();
    let keys = std::sync::Arc::new(
        KeyCache::new(
            ISS,
            &snapshot(now() - 1, &k, "stand-1"),
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let api = bind(keys.clone(), config(), 0, 3).await.unwrap();
    let addr = api.address().unwrap();
    assert!(addr.ip().is_loopback());
    let (stop, shutdown) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(api.serve(async {
        let _ = shutdown.await;
    }));
    let owner_sid = run_sid(room, 1);
    let device_sid = run_sid(room, 2);
    let mut owner = claims();
    owner["session_id"] = json!(owner_sid);
    let good = sign(&k, &owner, "stand-1");
    let mut alt = owner.clone();
    alt["session_id"] = json!(run_sid(room, 3));
    let unlinked = sign(&k, &alt, "stand-1");
    alt["session_id"] = json!(device_sid);
    let wrong_owner = sign(&k, &alt, "stand-1");
    let mut cardholder = claims();
    cardholder["sub"] = json!(DEVICE);
    cardholder["session_id"] = json!(device_sid);
    let device_token = sign(&k, &cardholder, "stand-1");
    let bad = sign(&key(), &claims(), "stand-1");
    tokio::task::spawn_blocking(move || {
        let request = json!({"room":room,"card":6,"expected_index":0,
            "request_id":"10000000000000000000000000000001","answer":"r_a"});
        let raw = request.to_string();
        assert_eq!(wire(addr, None, &raw).0, 401);
        assert_eq!(wire(addr, Some(&bad), &raw).0, 401);
        assert_eq!(wire(addr, Some(&unlinked), &raw).0, 403);
        assert_eq!(wire(addr, Some(&wrong_owner), &raw).0, 403);
        let mut wrong = request.clone();
        wrong["room"] = json!(room - 1);
        assert_eq!(wire(addr, Some(&good), &wrong.to_string()).0, 403);
        assert_eq!(wire(addr, Some(&good), &" ".repeat(8193)).0, 413);
        let mut legacy = request.clone();
        legacy.as_object_mut().unwrap().remove("expected_index");
        assert_eq!(wire(addr, Some(&good), &legacy.to_string()).0, 400);
        let mut forged = request.clone();
        forged["player"] = json!("forged");
        assert_eq!(wire(addr, Some(&good), &forged.to_string()).0, 400);
        let mut db = config().connect(postgres::NoTls).unwrap();
        db.execute(
            "UPDATE qwiz_geo_stand.rooms SET paused=true,pause_remaining_ms=9000 WHERE id=$1",
            &[&room],
        )
        .unwrap();
        let paused = wire(addr, Some(&good), &raw);
        assert_eq!(paused.0, 200);
        assert_eq!(paused.2["paused"], true);
        assert_eq!(paused.2["remaining"], 9);
        assert_eq!(paused.2["last_award"], 0);
        assert!(paused.2["last_answer"].is_null());
        assert!(!paused.1.contains("x-qwiz-replayed: true"));
        db.execute(
            "UPDATE qwiz_geo_stand.rooms SET paused=false,pause_remaining_ms=null WHERE id=$1",
            &[&room],
        )
        .unwrap();
        let pair = std::thread::scope(|scope| {
            let a = scope.spawn(|| wire(addr, Some(&good), &raw));
            let b = scope.spawn(|| wire(addr, Some(&device_token), &raw));
            [a.join().unwrap(), b.join().unwrap()]
        });
        assert!(pair.iter().all(|r| r.0 == 200));
        assert_eq!(pair[0].2, pair[1].2);
        assert_eq!(
            pair.iter()
                .filter(|r| r.1.contains("x-qwiz-replayed: true"))
                .count(),
            1
        );
        assert_eq!(pair[0].2["last_award"], 10);
        assert_eq!(
            pair[0].2["question"],
            json!({"mode":"locate","name":"Saved label"})
        );
        assert!(pair[0].2["question"].get("answer").is_none());
        let mut stale = request.clone();
        stale["request_id"] = json!("10000000000000000000000000000002");
        assert_eq!(
            wire(addr, Some(&good), &stale.to_string()).2["error"],
            "stale_question"
        );
        let mut conflict = request.clone();
        conflict["answer"] = json!("wrong");
        assert_eq!(
            wire(addr, Some(&good), &conflict.to_string()).2["error"],
            "request_id_conflict"
        );
        let mut elapsed = Vec::new();
        for _ in 0..24 {
            let start = Instant::now();
            let r = wire(addr, Some(&good), &raw);
            assert!(r.0 == 200 && r.1.contains("x-qwiz-replayed: true"));
            elapsed.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        elapsed.sort_unstable_by(f64::total_cmp);
        println!(
            "24 HTTP replays incl. connection and ES256 verification: p50 {:.2} ms; p95 {:.2} ms",
            elapsed[11], elapsed[22]
        );
        let next_key = key();
        keys.refresh(&snapshot(now(), &next_key, "stand-2"))
            .unwrap();
        let owner_rotated = sign(&next_key, &owner, "stand-2");
        let device_rotated = sign(&next_key, &cardholder, "stand-2");
        assert_eq!(wire(addr, Some(&good), &raw).0, 401);
        assert_eq!(wire(addr, Some(&owner_rotated), &raw).0, 200);
        let mut db = config().connect(postgres::NoTls).unwrap();
        db.execute(
            "DELETE FROM qwiz_geo_stand.player_access WHERE room=$1 AND user_id=$2",
            &[&room, &DEVICE],
        )
        .unwrap();
        assert_eq!(wire(addr, Some(&device_rotated), &raw).0, 403);
        assert_eq!(wire(addr, Some(&owner_rotated), &raw).0, 200);
        db.execute(
            "UPDATE qwiz_geo_stand.memberships SET eligible=false WHERE room=$1",
            &[&room],
        )
        .unwrap();
        let late = wire(addr, Some(&owner_rotated), &raw);
        assert_eq!(late.0, 200);
        assert_eq!(late.2, json!({"active":false,"eligible":false}));
        assert!(!late.1.contains("x-qwiz-replayed: true"));
        db.execute(
            "UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp() WHERE id=$1",
            &[&owner_sid],
        )
        .unwrap();
        assert_eq!(wire(addr, Some(&owner_rotated), &raw).0, 403);
        let row = db
            .query_one(
                "SELECT score,(SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1)
           FROM qwiz_geo_stand.teams WHERE room=$1",
                &[&room],
            )
            .unwrap();
        assert_eq!((row.get::<_, i32>(0), row.get::<_, i64>(1)), (10, 1));
    })
    .await
    .unwrap();
    stop.send(()).unwrap();
    server.await.unwrap().unwrap();
}

fn rpc_wire(
    addr: SocketAddr,
    method: &str,
    jwt: Option<&str>,
    headers: &[(&str, &str)],
    body: Value,
) -> (u16, String, Value) {
    let mut c = TcpStream::connect_timeout(&addr, Duration::from_secs(4)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let raw = body.to_string();
    let bearer = jwt.map_or(String::new(), |j| format!("Authorization: Bearer {j}\r\n"));
    let extras = headers
        .iter()
        .map(|(k, v)| format!("{k}: {v}\r\n"))
        .collect::<String>();
    write!(c,"POST /rest/v1/rpc/{method} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n{bearer}{extras}Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{raw}",raw.len()).unwrap();
    let mut out = String::new();
    c.read_to_string(&mut out).unwrap();
    let (h, b) = out.split_once("\r\n\r\n").unwrap();
    let h = h.to_ascii_lowercase();
    assert!(h.contains("cache-control: no-store"));
    (
        h.split_whitespace().nth(1).unwrap().parse().unwrap(),
        h,
        serde_json::from_str(b).unwrap(),
    )
}

fn read_etag(header: &str) -> &str {
    header
        .split("\r\n")
        .find_map(|line| line.strip_prefix("etag: "))
        .unwrap()
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the initialized disposable PostgreSQL fixture"]
async fn uuid_rpc_fences_visits_and_preserves_player_and_projector_contracts() {
    let room = tokio::task::spawn_blocking(seed).await.unwrap();
    let k = key();
    let cache = std::sync::Arc::new(
        KeyCache::new(
            ISS,
            &snapshot(now() - 1, &k, "stand-1"),
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let api = bind(cache, config(), 0, 3).await.unwrap();
    let addr = api.address().unwrap();
    let (stop, shutdown) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(api.serve(async {
        let _ = shutdown.await;
    }));
    let mut owner = claims();
    owner["session_id"] = json!(run_sid(room, 1));
    let good = sign(&k, &owner, "stand-1");
    let mut device = claims();
    device["sub"] = json!(DEVICE);
    device["session_id"] = json!(run_sid(room, 2));
    let device_token = sign(&k, &device, "stand-1");
    owner["session_id"] = json!(run_sid(room, 3));
    let stranger = sign(&k, &owner, "stand-1");
    tokio::task::spawn_blocking(move|| {
        let uuid=run_sid(room,9);
        let other=run_sid(room,10);
        let code=format!("{:08X}",room & 0xffff_ffff);
        let mut db=config().connect(postgres::NoTls).unwrap();
        db.execute("INSERT INTO qwiz_geo_stand.room_alias VALUES($1::text::uuid,$2)",&[&uuid,&room]).unwrap();
        db.execute("INSERT INTO qwiz_geo_stand.projection_meta VALUES($1,$2,'intermission','russia_map','Map',2)",&[&code,&room]).unwrap();
        let read=|token:Option<&str>|rpc_wire(addr,"qwiz_geo_read",token,&[],json!({"p_room":uuid}));
        let play=|token:&str,tag:&str,key:&str,answer:Value|rpc_wire(addr,"qwiz_geo_play",Some(token),
            &[("If-Match",tag),("Idempotency-Key",key)],json!({"p_room":uuid,"p_answer":answer}));
        let projector=||rpc_wire(addr,"qwiz_geo_projection",None,&[],json!({"p_code":code}));
        let insert_run=|db:&mut postgres::Client,generation:i64|{
            db.execute("INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us,generation)
              SELECT room,card,player,deck,(extract(epoch FROM clock_timestamp())*1000000)::bigint,$2
              FROM qwiz_geo_stand.runs WHERE room=$1 AND generation=0",&[&room,&generation]).unwrap();
        };
        assert_eq!(read(None).0,401);
        assert_eq!(read(Some(&stranger)).0,403);
        assert_eq!(read(Some(&good)).2["error"],"legacy_path_required");
        assert_eq!(projector().2,json!({"active":false}));
        for generation in [11_i64,21] {insert_run(&mut db,generation);}
        db.execute("UPDATE qwiz_geo_stand.rooms SET generation=11 WHERE id=$1",&[&room]).unwrap();
        assert_eq!(rpc_wire(addr,"qwiz_geo_read",Some(&good),&[],json!({"p_room":other})).0,403);
        // Read holds no database write/row lock: it works while a moderation tx
        // has the room row locked, and returns only the serialized public task.
        let held=db.transaction().unwrap();
        let mut held=held;
        held.query_one("SELECT id FROM qwiz_geo_stand.rooms WHERE id=$1 FOR UPDATE",&[&room]).unwrap();
        let snap=read(Some(&good));
        held.commit().unwrap();
        assert_eq!(snap.0,200);
        assert_eq!(snap.2["index"],0);
        assert!(snap.2["question"].get("answer").is_none());
        assert_eq!(read(Some(&device_token)).2["question"],snap.2["question"]);
        let old=read_etag(&snap.1);
        let oldkey="00000000000000000000000000000110";
        assert_eq!(rpc_wire(addr,"qwiz_geo_play",Some(&good),&[],json!({"p_room":uuid,"p_answer":"r_a"})).0,428);
        assert_eq!(play(&good,"*",oldkey,json!("r_a")).0,428);
        assert_eq!(play(&stranger,old,oldkey,json!("r_a")).0,403);
        let played=play(&good,old,oldkey,json!("r_a"));
        assert_eq!(played.0,200);
        assert_eq!(played.2["last_award"],10);
        let replay=play(&device_token,old,oldkey,json!("r_a"));
        assert_eq!(replay.2,played.2);
        assert!(replay.1.contains("x-qwiz-replayed: true"));
        assert_eq!(projector().2["answered"],1);
        assert!(projector().2.get("question").is_none());

        db.execute("UPDATE qwiz_geo_stand.rooms SET generation=21 WHERE id=$1",&[&room]).unwrap();
        let new=read(Some(&good));
        let newtag=read_etag(&new.1);
        assert_ne!(newtag,old);
        assert_eq!(projector().2["answered"],0);
        assert_eq!(play(&good,old,"00000000000000000000000000000111",json!("r_a")).0,403);
        let exact=play(&good,old,oldkey,json!("r_a"));
        assert_eq!(exact.2,played.2);
        assert!(exact.1.contains("x-qwiz-replayed: true"));
        assert_eq!(play(&good,old,oldkey,json!("changed")).2["error"],"request_id_conflict");
        assert_eq!(play(&good,newtag,oldkey,json!("r_a")).2["last_award"],10);
        let turn=read(Some(&good));
        assert_eq!(turn.2["index"],1);
        let fresh=read_etag(&turn.1);
        assert_eq!(play(&good,newtag,"00000000000000000000000000000121",json!("r_a")).2["error"],"stale_question");
        // Reconcile expiry via the same existing null play, not a new polling route.
        db.execute("UPDATE qwiz_geo_stand.runs SET updated_us=updated_us-31000000 WHERE room=$1 AND generation=21",&[&room]).unwrap();
        let timed=read(Some(&good));
        assert_eq!(timed.2,json!({"active":true,"_write_required":true}));
        assert_eq!(read_etag(&timed.1),fresh);
        let timeout=play(&good,fresh,"00000000000000000000000000000122",Value::Null);
        assert_eq!(timeout.0,200);
        assert_eq!(timeout.2["timed_out"],true);
        assert_eq!(timeout.2["finished"],true);
        assert_eq!(timeout.2["last_award"],0);
        let state=db.query_one("SELECT t.score,(SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1) FROM qwiz_geo_stand.teams t WHERE room=$1",&[&room]).unwrap();
        assert_eq!((state.get::<_,i32>(0),state.get::<_,i64>(1)),(20,3));
        db.execute("DELETE FROM qwiz_geo_stand.player_access WHERE room=$1 AND user_id=$2",&[&room,&DEVICE]).unwrap();
        assert_eq!(read(Some(&device_token)).0,403);
        assert_eq!(play(&device_token,old,oldkey,json!("r_a")).0,403);
        assert!(read(Some(&good)).2["finished"].as_bool().unwrap());

        // Bind a fresh activation of the same room to the existing timeline.
        // The final HTTP answer must durably publish the results phase.
        insert_run(&mut db,31);
        let settings=json!({"arcade_mode":"russia_map","stats_seconds":6});
        let phase=json!({"Intermission":{"card":6,"kind":"round","title":"Map","settings":settings}});
        let card=json!({"type":"round","title":"Map","settings":settings});
        let mut timeline=vec![json!({"type":"break","title":"Pause","settings":{}});6];
        timeline.push(card);
        let timeline=json!(timeline);
        let mut tx=db.transaction().unwrap();
        tx.execute("UPDATE qwiz_geo_stand.rooms SET generation=31 WHERE id=$1",&[&room]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.runtime_rooms(id,generation,phase,timeline,question_index,entered_us,deadline_us,bound)
            SELECT id,generation,$2,$3,0,0,deadline_us,true FROM qwiz_geo_stand.rooms WHERE id=$1",&[&room,&phase,&timeline]).unwrap();
        tx.commit().unwrap();
        for n in 0..2{
            let frame=read(Some(&good));
            let current=read_etag(&frame.1);
            let id=format!("{:032x}",100+n);
            let result=play(&good,current,&id,json!("r_a"));
            assert_eq!(result.2["last_award"],10);
            if n==1{
                assert_eq!(result.2["finished"],true);
                let again=play(&good,current,&id,json!("r_a"));
                assert_eq!(again.2,result.2);
                assert!(again.1.contains("x-qwiz-replayed: true"));
            }
        }
        assert_eq!(read(Some(&good)).2,json!({"active":false}));
        assert_eq!(projector().2,json!({"active":false}));
        let row=db.query_one("SELECT phase#>>'{Intermission,kind}',generation FROM qwiz_geo_stand.runtime_rooms WHERE id=$1",&[&room]).unwrap();
        assert_eq!((row.get::<_,String>(0),row.get::<_,i64>(1)),("round_stats".into(),32));

        // Card-only exclusion survives reconnect, cannot submit or reveal a
        // private task, and does not change the global membership flag.
        insert_run(&mut db,41);
        db.execute("UPDATE qwiz_geo_stand.rooms SET generation=41,accepting=true WHERE id=$1",&[&room]).unwrap();
        db.execute("UPDATE qwiz_geo_stand.projection_meta SET phase='intermission',mode='russia_map' WHERE room=$1",&[&room]).unwrap();
        let before=read(Some(&good));assert_eq!(before.0,200);let tag=read_etag(&before.1);
        db.execute("INSERT INTO qwiz_geo_stand.card_exclusions(room,card,player,source_room,source_card) SELECT room,6,player,$2::text::uuid,5 FROM qwiz_geo_stand.memberships WHERE room=$1",&[&room,&uuid]).unwrap();
        assert_eq!(read(Some(&good)).2,json!({"active":false,"eligible":false}));
        assert_eq!(play(&good,tag,"00000000000000000000000000000410",json!("r_a")).0,403);
        assert_eq!(projector().2["players"],0);
        assert!(db.query_one("SELECT bool_and(eligible) FROM qwiz_geo_stand.memberships WHERE room=$1",&[&room]).unwrap().get::<_,bool>(0));

        // A fully excluded roster waits for the authoritative deadline. No
        // player can create a receipt or award points to force completion.
        db.execute("UPDATE qwiz_geo_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000 WHERE id=$1",&[&room]).unwrap();
        db.execute("UPDATE qwiz_geo_stand.runtime_rooms a SET generation=41,phase=$2,deadline_us=r.deadline_us FROM qwiz_geo_stand.rooms r WHERE a.id=$1 AND r.id=a.id",&[&room,&phase]).unwrap();
        {
            use qwiz_core::geo_phase_pg::{Driver,Trigger};
            let mut driver=Driver::attach(&mut db).unwrap();
            assert!(driver.advance(room,41,Trigger::GeographyComplete).unwrap().is_none());
            assert!(driver.advance(room,41,Trigger::Deadline).unwrap().is_none());
        }
        db.execute("UPDATE qwiz_geo_stand.rooms SET deadline_us=1 WHERE id=$1",&[&room]).unwrap();
        db.execute("UPDATE qwiz_geo_stand.runtime_rooms SET deadline_us=1 WHERE id=$1",&[&room]).unwrap();
        {
            use qwiz_core::geo_phase_pg::{Driver,Trigger};
            let mut driver=Driver::attach(&mut db).unwrap();
            assert_eq!(driver.advance(room,41,Trigger::Deadline).unwrap().unwrap().generation,42);
            assert!(driver.advance(room,41,Trigger::Deadline).unwrap().is_none());
        }
        let ended=db.query_one("SELECT a.phase#>>'{Intermission,kind}',r.accepting,e.reason,(SELECT count(*) FROM qwiz_geo_stand.receipts p WHERE p.room=r.id AND p.generation=41) FROM qwiz_geo_stand.rooms r JOIN qwiz_geo_stand.runtime_rooms a ON a.id=r.id JOIN qwiz_geo_stand.runtime_phase_events e ON (e.room,e.generation)=(a.id,a.generation) WHERE r.id=$1",&[&room]).unwrap();
        assert_eq!((ended.get::<_,String>(0),ended.get::<_,bool>(1),ended.get::<_,String>(2),ended.get::<_,i64>(3)),("round_stats".into(),false,"deadline".into(),0));

        // The previous penalty expires on the next card. Another excluded
        // member has an unfinished deck, which must not block early finish.
        db.execute("INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team) VALUES($1,$1::bigint+1,2,1)",&[&room]).unwrap();
        db.execute("INSERT INTO qwiz_geo_stand.card_exclusions(room,card,player,source_room,source_card) VALUES($1,7,2,$2::text::uuid,6)",&[&room,&uuid]).unwrap();
        db.execute("INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us,generation) SELECT room,7,p,deck,(extract(epoch FROM clock_timestamp())*1000000)::bigint,43 FROM qwiz_geo_stand.runs CROSS JOIN generate_series(1,2) p WHERE room=$1 AND card=6 AND generation=41",&[&room]).unwrap();
        let mut next_timeline=timeline.clone();
        next_timeline.as_array_mut().unwrap().push(timeline[6].clone());
        let mut next_phase=phase.clone();
        next_phase["Intermission"]["card"]=json!(7);
        db.execute("UPDATE qwiz_geo_stand.rooms SET card=7,generation=43,accepting=true,deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000 WHERE id=$1",&[&room]).unwrap();
        db.execute("UPDATE qwiz_geo_stand.runtime_rooms a SET generation=43,phase=$2,timeline=$3,deadline_us=r.deadline_us FROM qwiz_geo_stand.rooms r WHERE a.id=$1 AND r.id=a.id",&[&room,&next_phase,&next_timeline]).unwrap();
        db.execute("UPDATE qwiz_geo_stand.projection_meta SET phase='intermission',mode='russia_map' WHERE room=$1",&[&room]).unwrap();
        assert_eq!(read(Some(&good)).2["active"],true);
        assert_eq!(projector().2["players"],1);
        for n in 0..2{
            let frame=read(Some(&good));
            let id=format!("{:032x}",500+n);
            let result=play(&good,read_etag(&frame.1),&id,json!("r_a"));
            assert_eq!(result.0,200);
            assert_eq!(result.2["last_award"],10);
            if n==0 { assert_eq!(read(Some(&good)).2["active"],true); }
        }
        let finished=db.query_one("SELECT a.phase#>>'{Intermission,kind}',r.accepting,e.reason,(SELECT current_index FROM qwiz_geo_stand.runs WHERE room=r.id AND card=7 AND generation=43 AND player=2) FROM qwiz_geo_stand.rooms r JOIN qwiz_geo_stand.runtime_rooms a ON a.id=r.id JOIN qwiz_geo_stand.runtime_phase_events e ON (e.room,e.generation)=(a.id,a.generation) WHERE r.id=$1",&[&room]).unwrap();
        assert_eq!((finished.get::<_,String>(0),finished.get::<_,bool>(1),finished.get::<_,String>(2),finished.get::<_,i32>(3)),("round_stats".into(),false,"complete".into(),0));
        assert_eq!(read(Some(&good)).2,json!({"active":false}));

    }).await.unwrap();
    stop.send(()).unwrap();
    server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn checked_host_next_restores_saved_build_and_decks() {
    let room = tokio::task::spawn_blocking(seed).await.unwrap();
    let k = key();
    let cache = std::sync::Arc::new(
        KeyCache::new(
            ISS,
            &snapshot(now() - 1, &k, "stand-1"),
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let api = bind(cache, config(), 0, 3).await.unwrap();
    let addr = api.address().unwrap();
    let (stop, shutdown) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(api.serve(async {
        let _ = shutdown.await;
    }));
    let host = run_sid(room, 20);
    let host_session = run_sid(room, 21);
    let mut owner = claims();
    owner["sub"] = json!(host);
    owner["session_id"] = json!(host_session);
    let good = sign(&k, &owner, "stand-1");
    let mut device = claims();
    device["sub"] = json!(DEVICE);
    device["session_id"] = json!(run_sid(room, 2));
    let player = sign(&k, &device, "stand-1");
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let uuid=run_sid(room,9);
        let code=format!("{:08X}",room & 0xffff_ffff);
        let settings=json!({"arcade_mode":"russia_map","geo_modes":["locate"],"geo_count":3,"seconds":15,"stats_seconds":6});
        let phase=json!({"Intermission":{"card":6,"title":"Saved map","kind":"card_intro",
            "settings":{"queued_kind":"round","queued_settings":settings,"lead_seconds":10}}});
        let mut cards=vec![json!({"type":"break","title":"Break","settings":{}});6];
        cards.push(json!({"type":"round","title":"Saved map","settings":settings}));
        cards.push(json!({"type":"finale","title":"Finale","settings":{}}));
        let saved=json!(cards);
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.room_alias VALUES($1::text::uuid,$2)",&[&uuid,&room]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.projection_meta VALUES($1,$2,'intermission','','Map',3)",&[&code,&room]).unwrap();
        tx.execute("UPDATE qwiz_geo_stand.rooms SET generation=10,accepting=false WHERE id=$1",&[&room]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.runtime_rooms(id,generation,phase,timeline,question_index,entered_us,deadline_us,bound)
            SELECT id,generation,$2,'[]'::jsonb,0,0,deadline_us,true FROM qwiz_geo_stand.rooms WHERE id=$1",&[&room,&phase]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.room_build_snapshot VALUES($1,$2::text::uuid,$3)",&[&room,&run_sid(room,8),&saved]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '20 min')",&[&host_session,&host]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_owners VALUES($1,$2)",&[&room,&host]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team) VALUES($1::bigint,$1::bigint+1,2,1)",&[&room]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.saved_geo_decks
            SELECT room,card,player,deck||jsonb_build_array(deck->0) FROM qwiz_geo_stand.runs WHERE room=$1 AND generation=0",
            &[&room]).unwrap();
        tx.commit().unwrap();
        let state=|j:&str|rpc_wire(addr,"qwiz_party_state",Some(j),&[],json!({"p_code":code}));
        let next=|j:&str,rev:&str,act:&str|rpc_wire(addr,"qwiz_party_control_checked",Some(j),&[],json!({
            "p_room":uuid,"p_action":act,"p_revision":rev
        }));
        assert_eq!(state(&good).0,403); // owner alone is not an administrator
        db.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1),($2) ON CONFLICT DO NOTHING",&[&host,&DEVICE]).unwrap();
        assert_eq!(state(&player).0,403); // administrator alone does not own this room
        let rev=|value:Value|value["control_revision"].as_str().unwrap().to_owned();
        let intro=rev(state(&good).2);
        assert_eq!(next(&player,&intro,"next").0,403);
        assert_eq!(next(&good,&intro,"back").2["error"],"legacy_path_required");
        assert_eq!(next(&good,&intro,"next").2["error"],"legacy_path_required");
        db.execute("INSERT INTO qwiz_geo_stand.saved_geo_decks VALUES($1,6,2,'[{}]'::jsonb)",&[&room]).unwrap();
        assert_eq!(next(&good,&intro,"next").2["error"],"legacy_path_required");
        let empty=db.query_one("SELECT count(*) FROM qwiz_geo_stand.runs WHERE room=$1 AND generation=11",&[&room]).unwrap();
        assert_eq!(empty.get::<_,i64>(0),0);
        assert_eq!(rev(state(&good).2),intro);
        db.execute("UPDATE qwiz_geo_stand.saved_geo_decks dest SET tasks=src.tasks FROM
            qwiz_geo_stand.saved_geo_decks src WHERE dest.room=$1 AND dest.player=2 AND src.room=$1 AND src.player=1",&[&room]).unwrap();
        let mut mismatched=phase.clone();
        mismatched["Intermission"]["settings"]["queued_settings"]["seconds"]=json!(7);
        db.execute("UPDATE qwiz_geo_stand.runtime_rooms SET phase=$2 WHERE id=$1",&[&room,&mismatched]).unwrap();
        assert_eq!(next(&good,&intro,"next").2["error"],"legacy_path_required");
        db.execute("UPDATE qwiz_geo_stand.runtime_rooms SET phase=$2 WHERE id=$1",&[&room,&phase]).unwrap();
        assert_eq!(next(&good,&intro,"next").2,json!({"phase":"intermission","paused":false}));
        let rows=db.query("SELECT x.current_index,x.deck=d.tasks,x.updated_us=a.entered_us
            FROM qwiz_geo_stand.runs x JOIN qwiz_geo_stand.saved_geo_decks d USING(room,card,player)
            JOIN qwiz_geo_stand.runtime_rooms a ON a.id=x.room WHERE x.room=$1 AND x.generation=11",
            &[&room]).unwrap();
        assert_eq!(rows.len(),2);
        assert!(rows.iter().all(|r|r.get::<_,i32>(0)==0 && r.get::<_,bool>(1) && r.get::<_,bool>(2)));
        let active=rev(state(&good).2);
        let frame=rpc_wire(addr,"qwiz_geo_read",Some(&player),&[],json!({"p_room":uuid}));
        let tag=read_etag(&frame.1);
        let answer=rpc_wire(addr,"qwiz_geo_play",Some(&player),&[("If-Match",tag),
            ("Idempotency-Key","00000000000000000000000000012312")],json!({"p_room":uuid,"p_answer":"r_a"}));
        assert_eq!(answer.2["last_award"],10);
        assert_eq!(rev(state(&good).2),active);
        assert!(qwiz_core::geo_phase_worker::set_paused(&mut db,room,11,true).unwrap());
        let paused=state(&good).2;
        assert_eq!(paused["paused"],true);
        assert_eq!(next(&good,&active,"next").2["error"],"stale_control_revision");
        let rev_paused=rev(paused);
        let pair=std::thread::scope(|s|{
            let a=s.spawn(||next(&good,&rev_paused,"next"));
            let b=s.spawn(||next(&good,&rev_paused,"next"));
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert_eq!(pair.iter().filter(|r|r.0==200 && r.2==json!({"phase":"intermission","geo_advanced":true})).count(),1);
        assert_eq!(pair.iter().filter(|r|r.2["error"]=="stale_control_revision").count(),1);
        let after=state(&good).2;
        assert_eq!(after["paused"],false);
        let row=db.query_one("SELECT t.score,(SELECT array_agg(current_index ORDER BY player)
            FROM qwiz_geo_stand.runs WHERE room=$1 AND generation=11) FROM qwiz_geo_stand.teams t WHERE room=$1",
            &[&room]).unwrap();
        assert_eq!(row.get::<_,i32>(0),10);
        assert_eq!(row.get::<_,Vec<i32>>(1),vec![2,1]);
        for _ in 0..2 {
            let fresh=rev(state(&good).2);
            assert_eq!(next(&good,&fresh,"next").2["geo_advanced"],true);
        }
        let fresh=rev(state(&good).2);
        assert_eq!(next(&good,&fresh,"next").2,json!({"phase":"intermission","paused":false}));
        let fresh=rev(state(&good).2);
        assert_eq!(next(&good,&fresh,"next").2,json!({"phase":"finished","paused":false}));
        let journal=db.query("SELECT reason FROM qwiz_geo_stand.runtime_phase_events WHERE room=$1 ORDER BY generation",&[&room]).unwrap();
        assert_eq!(journal.iter().map(|r|r.get::<_,&str>(0)).collect::<Vec<_>>(),vec!["host";3]);
    }).await.unwrap();
    stop.send(()).unwrap();
    server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires disposable PostgreSQL plus Node / Playwright browsers"]
async fn browser_roles_use_live_rust_stand_without_new_gameplay_calls() {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as i64;
    let host_id = run_sid(stamp, 30);
    let host_sid = run_sid(stamp, 31);
    let uuid = run_sid(stamp, 9);
    let code = format!("{:08X}", stamp & 0xffff_ffff);
    let a_sid = run_sid(stamp, 1);
    let b_sid = run_sid(stamp, 2);
    let imported_unit = json!({"format":"qwiz-geography-synthetic-v1","room_id":uuid,
        "build_id":run_sid(stamp,8),"code":code,
        "host":{"user_id":host_id,"session_id":host_sid,"ttl_seconds":180},
        "generation_state":{"card":6,"question_index":0,"phase":"intro","paused":false,"remaining_us":10_000_000}});
    let room=tokio::task::spawn_blocking(move||{
        let settings=json!({"arcade_mode":"russia_map","geo_modes":["capital"],"geo_count":2,"seconds":45,"stats_seconds":6,"arcade_seconds":120});
        let tasks:Vec<_>=(0..2u32).map(|i|{
            let yes=format!("{:032x}",i*2+1);
            let no=format!("{:032x}",i*2+2);
            json!({"mode":"capital","region":"r_a","answer":yes,"name":"Тестовый регион","capital":"Верный",
                "district":"North","region_type":"region","flag":null,
                "options":[{"id":yes,"text":"Верный"},{"id":no,"text":"Неверный"}]})
        }).collect();
        let mut cards=vec![json!({"type":"break","title":"Break","settings":{}});6];
        cards.push(json!({"type":"round","title":"Карта России","settings":settings}));
        cards.push(json!({"type":"finale","title":"Finale","settings":{}}));
        let mut snapshot=imported_unit;
        let members=[(SUB,run_sid(stamp,1),run_sid(stamp,41)),(DEVICE,run_sid(stamp,2),run_sid(stamp,42))];
        snapshot["timeline"]=json!(cards);
        snapshot["teams"]=json!([{"id":1,"score":0}]);
        snapshot["players"]=json!(members.iter().map(|(user,sid,player)|json!({
            "player_id":player,"team":1,"eligible":true,"devices":[],
            "owner":{"user_id":user,"session_id":sid,"ttl_seconds":180}
        })).collect::<Vec<_>>());
        snapshot["decks"]=json!(members.iter().map(|(_,_,player)|json!({"player_id":player,"card":6,"tasks":tasks})).collect::<Vec<_>>());
        qwiz_core::geo_stage_import::import(&mut config().connect(postgres::NoTls).unwrap(),snapshot.to_string().as_bytes()).unwrap().room
    }).await.unwrap();
    let k = key();
    let token = |sub: &str, sid: &str| {
        let mut c = claims();
        c["sub"] = json!(sub);
        c["session_id"] = json!(sid);
        sign(&k, &c, "stand-1")
    };
    let cache = std::sync::Arc::new(
        KeyCache::new(
            ISS,
            &snapshot(now() - 1, &k, "stand-1"),
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let api = bind(cache, config(), 0, 4).await.unwrap();
    let addr = api.address().unwrap();
    let fixture = json!({"room":uuid,"code":code,"rust":format!("http://{addr}"),
        "host":token(&host_id,&host_sid),"a":token(SUB,&a_sid),"b":token(DEVICE,&b_sid)});
    let (send, stop) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(api.serve(async {
        let _ = stop.await;
    }));
    let result = tokio::task::spawn_blocking(move || {
        use qwiz_core::geo_phase_feed::PhaseFeed;
        use std::process::{Command, Stdio};
        let mut db = config().connect(postgres::NoTls).unwrap();
        db.batch_execute(include_str!("fixtures/geo_phase_feed.sql"))
            .unwrap();
        let mut feed = PhaseFeed::listen(&mut db, room, 1).unwrap();
        let mut child = Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/geo-stand-e2e.mjs"))
            .env_remove(URL)
            .env("QWIZ_BROWSER_FIXTURE", fixture.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut input = child.stdin.take().unwrap();
        let deadline = Instant::now() + Duration::from_secs(35);
        let mut relayed = Vec::new();
        loop {
            if child.try_wait().unwrap().is_some() {
                break;
            }
            if Instant::now() >= deadline {
                child.kill().ok();
                break;
            }
            if let Some(hint) = feed.next(Duration::from_millis(80)).unwrap() {
                let line = serde_json::to_string(&hint).unwrap();
                if writeln!(input, "{line}").is_err() {
                    break;
                }
                input.flush().unwrap();
                relayed.push(hint.generation);
            }
        }
        drop(input);
        let output = child.wait_with_output().unwrap();
        if output.status.success() {
            assert_eq!(relayed, [2, 3, 4]);
        }
        output
    })
    .await
    .unwrap();
    send.send(()).unwrap();
    server.await.unwrap().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    println!("{}", String::from_utf8_lossy(&result.stdout));
    tokio::task::spawn_blocking(move || {
        let mut db = config().connect(postgres::NoTls).unwrap();
        let row = db
            .query_one(
                "SELECT (SELECT score FROM qwiz_geo_stand.teams WHERE room=$1),
           (SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1 AND generation=2),
           (SELECT phase='\"Finished\"'::jsonb FROM qwiz_geo_stand.runtime_rooms WHERE id=$1)",
                &[&room],
            )
            .unwrap();
        assert_eq!(
            (
                row.get::<_, i32>(0),
                row.get::<_, i64>(1),
                row.get::<_, bool>(2)
            ),
            (40, 4, true)
        );

        // Reconnecting the server relay after the committed result has
        // no queued NOTIFY to consume. It resumes the durable cursor.
        let mut restarted = qwiz_core::geo_phase_feed::PhaseFeed::listen(&mut db, room, 2).unwrap();
        for revision in [3, 4] {
            assert_eq!(
                restarted.next(Duration::ZERO).unwrap().unwrap().generation,
                revision
            );
        }
        assert!(restarted.next(Duration::ZERO).unwrap().is_none());
    })
    .await
    .unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "release preflight: observes bounded admission on a disposable PostgreSQL stand"]
async fn imported_room_http_burst_records_accepted_and_busy_without_retries() {
    let k = key();
    let cache = std::sync::Arc::new(
        KeyCache::new(
            ISS,
            &snapshot(now() - 1, &k, "stand-1"),
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let before = bind_with_queue(cache.clone(), config(), 0, 4, 8)
        .await
        .unwrap();
    let after = bind(cache, config(), 0, 4).await.unwrap();
    let addrs = [before.address().unwrap(), after.address().unwrap()];
    let (stop, shutdown) = tokio::sync::oneshot::channel();
    let (stop2, shutdown2) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(before.serve(async {
        let _ = shutdown.await;
    }));
    let server2 = tokio::spawn(after.serve(async {
        let _ = shutdown2.await;
    }));
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as i64;
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        for (arm,addr) in addrs.into_iter().enumerate() {
        for (scenario,n) in [6usize,40,80].into_iter().enumerate(){
            let prefix=stamp+(arm*10+scenario) as i64;
            let public=run_sid(prefix,90);
            let code=format!("{:08X}",prefix & 0xffff_ffff);
            let auth=|id:u32| json!({"user_id":run_sid(prefix,id+1000),"session_id":run_sid(prefix,id+2000),"ttl_seconds":300});
            let task=json!({"mode":"locate","region":"r_a","answer":"r_a","name":"Saved label","capital":"A",
                "district":"North","region_type":"region","flag":null,"options":[{"id":"r_a","text":"Saved label"}]});
            let at=json!({
                "format":"qwiz-geography-synthetic-v1","room_id":public,"build_id":run_sid(prefix,89),"code":code,
                "host":auth(0),"generation_state":{"card":0,"question_index":0,"phase":"playing","paused":false,"remaining_us":100_000_000},
                "timeline":[{"type":"round","title":"Map","settings":{"arcade_mode":"russia_map","geo_modes":["locate"],"geo_count":2,"seconds":45,"arcade_seconds":120}}],
                "teams":[{"id":1,"score":0}],
                "players":(1..=n).map(|i|json!({"player_id":run_sid(prefix,3000+i as u32),"team":1,"eligible":true,"owner":auth(i as u32),"devices":[]})).collect::<Vec<_>>(),
                "decks":(1..=n).map(|i|json!({"player_id":run_sid(prefix,3000+i as u32),"card":0,"tasks":[task,task],
                    "checkpoint":{"index":0,"correct":0,"score":0,"question_age_us":0}})).collect::<Vec<_>>()
            });
            let imported=qwiz_core::geo_stage_import::import(&mut db,at.to_string().as_bytes()).unwrap();
            let read_args=json!({"p_room":public});
            let jobs:Vec<_>=(1..=n).map(|i|{
                let mut c=claims();c["sub"]=json!(run_sid(prefix,1000+i as u32));c["session_id"]=json!(run_sid(prefix,2000+i as u32));
                let token=sign(&k,&c,"stand-1");
                let frame=rpc_wire(addr,"qwiz_geo_read",Some(&token),&[],read_args.clone());
                assert_eq!(frame.0,200);
                (token,read_etag(&frame.1).to_owned(),format!("{i:032x}"))
            }).collect();
            let start=std::sync::Barrier::new(n);
            let args=json!({"p_room":public,"p_answer":"r_a"});
            let observed=std::thread::scope(|scope|{
                let start=&start;let args=&args;
                let tasks:Vec<_>=jobs.iter().map(|(token,tag,key)|scope.spawn(move||{
                    start.wait();
                    let from=Instant::now();
                    let result=rpc_wire(addr,"qwiz_geo_play",Some(token),&[("If-Match",tag),("Idempotency-Key",key)],args.clone());
                    (result.0,result.2,from.elapsed().as_secs_f64()*1_000.0)
                })).collect();
                tasks.into_iter().map(|t|t.join().unwrap()).collect::<Vec<_>>()
            });
            let busy=observed.iter().filter(|(status,p,_)|*status==503&&p["error"]=="stand_busy").count();
            let mut accepted:Vec<_>=observed.iter().filter(|(status,p,_)|*status==200&&p["last_award"]==10)
                .map(|(_,_,ms)|*ms).collect();
            assert_eq!(accepted.len()+busy,n);
            accepted.sort_by(f64::total_cmp);
            let p95=accepted.get((accepted.len()*95).div_ceil(100).saturating_sub(1)).copied().unwrap_or(0.0);
            let room=imported.room;
            let counts=db.query_one("SELECT (SELECT score FROM qwiz_geo_stand.teams WHERE room=$1),
                (SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1)",&[&room]).unwrap();
            assert_eq!(counts.get::<_,i64>(1),accepted.len() as i64);
            assert_eq!(counts.get::<_,i32>(0),accepted.len() as i32*10);
            let slots=if arm==0{8}else{80};
            println!("Imported stand, 4 workers, {slots} slots: {n} writes, {} accepted, {busy} busy, p95 accepted-only {p95:.1} ms",accepted.len());
            if arm==1 {assert_eq!(busy,0);assert_eq!(accepted.len(),n);}
        }
        }
    }).await.unwrap();
    stop.send(()).unwrap();
    stop2.send(()).unwrap();
    server.await.unwrap().unwrap();
    server2.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_rpc_preserves_acceptance_roles_and_one_atomic_reveal() {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as i64;
    let roles = [
        (SUB, run_sid(stamp, 1), 1_i64),
        (DEVICE, run_sid(stamp, 2), 1),
        ("d4444444-4444-4444-8444-444444444444", run_sid(stamp, 3), 2),
        ("e5555555-5555-4555-8555-555555555555", run_sid(stamp, 4), 3),
    ];
    let ids = roles.clone();
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        db.batch_execute(include_str!("fixtures/round_pg_stand.sql")).unwrap();
        for (subject,sid,_) in ids {
            db.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[&sid,&subject]).unwrap();
        }
    }).await.unwrap();
    let k = key();
    let tokens: Vec<_> = roles
        .iter()
        .map(|(subject, sid, _)| {
            let mut c = claims();
            c["sub"] = json!(subject);
            c["session_id"] = json!(sid);
            sign(&k, &c, "stand-1")
        })
        .collect();
    let cache = std::sync::Arc::new(
        KeyCache::new(
            ISS,
            &snapshot(now() - 1, &k, "stand-1"),
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let api = bind(cache, config(), 0, 4).await.unwrap();
    let addr = api.address().unwrap();
    let (stop, shutdown) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(api.serve(async {
        let _ = shutdown.await;
    }));
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let seed=|db:&mut postgres::Client,id:u32,q:Value|{
            let room=run_sid(stamp,id);
            let mut tx=db.transaction().unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
                VALUES($1::text::uuid,'question','visit-a',5,(extract(epoch FROM clock_timestamp())*1000000)::bigint+40000000,$2)",
                &[&room,&q]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.teams(room,id) VALUES($1::text::uuid,1),($1::text::uuid,2)",&[&room]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible)
                VALUES($1::text::uuid,1,1,true),($1::text::uuid,2,2,true),($1::text::uuid,3,2,false)",&[&room]).unwrap();
            for (uid,_,slot) in &roles {
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&room,&uid,&slot]).unwrap();
            }
            tx.commit().unwrap();
            room
        };
        let post=|room:&str,i:usize,payload:Value|
            rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":payload}));
        let guarded=|mut v:Value|{
            v["expected_question_generation"]=json!("visit-a");
            v["expected_question_index"]=json!(5);v
        };
        let room=seed(&mut db,91,json!({"kind":"single","options":["A","B"],"correct":1,"answer_duration":6}));
        let choice=guarded(json!({"index":1}));
        assert_eq!(post(&room,0,json!({"index":1})).2["error"],"legacy_path_required");
        assert_eq!(post(&room,3,choice.clone()).0,403);
        let mut stale=choice.clone();stale["expected_question_generation"]=json!("old");
        assert_eq!(post(&room,0,stale).2["error"],"stale_question");
        let mut huge=choice.clone();huge["ignored_string"]=json!("a".repeat(5000));
        assert_eq!(post(&room,0,huge).0,400);
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(post(&room,0,choice.clone()).2["error"],"round_closed");
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=false,flag_unlock_us=deadline_us WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(post(&room,0,choice.clone()).2["error"],"flag_memory_opening");
        db.execute("UPDATE qwiz_round_stand.rooms SET flag_unlock_us=NULL WHERE id=$1::text::uuid",&[&room]).unwrap();
        db.execute("UPDATE qwiz_round_stand.players SET blind_indices=ARRAY[0] WHERE room=$1::text::uuid AND id=1",&[&room]).unwrap();
        assert_eq!(post(&room,0,choice.clone()).0,400);
        db.execute("UPDATE qwiz_round_stand.players SET blind_indices=NULL WHERE room=$1::text::uuid AND id=1",&[&room]).unwrap();
        let pair=std::thread::scope(|s|{
            let a=s.spawn(||post(&room,0,choice.clone()));
            let b=s.spawn(||post(&room,1,choice.clone()));
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert_eq!(pair.iter().filter(|r|r.2==json!({"accepted":true})).count(),1);
        assert_eq!(pair.iter().filter(|r|r.2["error"]=="answer_already_accepted").count(),1);
        let phase=|db:&mut postgres::Client,room:&str|db.query_one(
            "SELECT phase FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get::<_,String>(0);
        assert_eq!(phase(&mut db,&room),"question");
        assert_eq!(post(&room,2,guarded(json!({"index":0}))).2,json!({"accepted":true}));
        assert_eq!(phase(&mut db,&room),"result");
        let row=db.query_one("SELECT (SELECT sum(score) FROM qwiz_round_stand.teams WHERE room=$1::text::uuid),
           (SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid),
           (SELECT count(*) FROM qwiz_round_stand.phase_events WHERE room=$1::text::uuid),
           (SELECT response FROM qwiz_round_stand.answers WHERE room=$1::text::uuid AND player=1)",&[&room]).unwrap();
        assert_eq!((row.get::<_,i64>(0),row.get::<_,i64>(1),row.get::<_,i64>(2)),(10,2,1));
        assert_eq!(row.get::<_,Value>(3),json!({"index":1}));
        for (i,(question,answer,points)) in [
            (json!({"kind":"poll","options":["A","B"]}),json!({"index":1}),0),
            (json!({"kind":"multi","options":["A","B"],"solution":{"correct_indices":[0,1]}}),json!({"indices":[1,0,0]}),10),
            (json!({"kind":"text","solution":{"answer":"other","alternatives":["  ПЕРВЫЙ  вариант "]}}),json!({"text":"Первый  ВАРИАНТ"}),10),
            (json!({"kind":"number","solution":{"answer":"12.300","tolerance":"0.001"}}),json!({"text":"12,301"}),10),
            (json!({"kind":"match","options":["A","B"],"solution":{"matches":[" one ","TWO"]}}),json!({"items":["ONE","two"]}),10),
            (json!({"kind":"sequence","options":["A","B"],"flag_assembly":{"orientation":"horizontal","colors":{"A":"#0000ff","B":"#ff0000","a1":"#0000ff","b1":"#ff0000","a2":"#0000FF","b2":"#FF0000"}},
                "solution":{"order":["a1","b1"]}}),json!({"items":["a2","b2"]}),10),
        ].into_iter().enumerate(){
            let r=seed(&mut db,100+i as u32,question);
            assert_eq!(post(&r,0,guarded(answer)).2,json!({"accepted":true}));
            let committed=db.query_one("SELECT points FROM qwiz_round_stand.answers WHERE room=$1::text::uuid",&[&r]).unwrap().get::<_,i32>(0);
            assert_eq!(committed,points,"variant {i}");
        }
        let fog=seed(&mut db,110,json!({"kind":"single","options":["A","B"],"correct":0}));
        db.execute("UPDATE qwiz_round_stand.players SET cut_seconds=50 WHERE room=$1::text::uuid AND id=2",&[&fog]).unwrap();
        assert_eq!(post(&fog,2,guarded(json!({"index":0}))).2["error"],"time_fog_expired");
        assert_eq!(post(&fog,0,guarded(json!({"index":0}))).2,json!({"accepted":true}));
        assert_eq!(phase(&mut db,&fog),"result");
        let map=seed(&mut db,111,json!({"kind":"hotspot","solution":{"x":1,"y":1,"radius":4}}));
        assert_eq!(post(&map,0,guarded(json!({"x":1.2345,"y":2}))).2["error"],"legacy_path_required");
        assert_eq!(phase(&mut db,&map),"question");
    }).await.unwrap();
    stop.send(()).unwrap();
    server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_snapshot_recovers_an_unread_reply_and_keeps_roles_separate() {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_micros() as i64;
    let code = format!("{:08X}", stamp & 0xffff_ffff);
    let room = run_sid(stamp, 20);
    let roles: Vec<_> = (1..=6u32)
        .map(|i| (run_sid(stamp, 100 + i), run_sid(stamp, i)))
        .collect();
    let (r0, c0, auth) = (room.clone(), code.clone(), roles.clone());
    tokio::task::spawn_blocking(move|| {
        let mut db=config().connect(postgres::NoTls).unwrap();
        db.batch_execute(include_str!("fixtures/round_pg_stand.sql")).unwrap();
        let question=json!({"kind":"single","prompt":"Question","options":[{"label":"A","correct":true},
            {"label":"B","solution":{"answer":"never-visible"}}],"correct":1,"solution":{"answer":"secret"},
            "explanation":"Reason","duration":60,"answer_duration":8});
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
           VALUES($1::text::uuid,'question','visit-a',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$2)",
           &[&r0,&question]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector)
           VALUES($1::text::uuid,$2,'Safe ordinary view',3,$3,true)",&[&r0,&c0,&auth[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1),($2) ON CONFLICT DO NOTHING",
            &[&auth[3].0,&auth[4].0]).unwrap();
        for (i,(sub,sid)) in auth.iter().enumerate(){
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",
                &[&sid,&sub]).unwrap();
            if i<2 {
                let slot=i as i64+1;
                tx.execute("INSERT INTO qwiz_round_stand.teams(room,id,score) VALUES($1::text::uuid,$2,$3)",
                    &[&r0,&slot,&(i as i32*50)]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5)",
                    &[&r0,&slot,&run_sid(stamp,30+i as u32),&(i as i32+1),&format!("Team {i}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",
                    &[&r0,&slot]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.player_display VALUES($1::text::uuid,$2,$3::text::uuid,$4)",
                    &[&r0,&slot,&run_sid(stamp,40+i as u32),&format!("Private {i}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r0,&sub,&slot]).unwrap();
            }else if i==2{
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,1)",&[&r0,&sub]).unwrap();
            }
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k = key();
    let tokens: Vec<_> = roles
        .iter()
        .map(|(sub, sid)| {
            let mut c = claims();
            c["sub"] = json!(sub);
            c["session_id"] = json!(sid);
            sign(&k, &c, "stand-1")
        })
        .collect();
    let cache = std::sync::Arc::new(
        KeyCache::new(
            ISS,
            &snapshot(now() - 1, &k, "stand-1"),
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let api = bind(cache, config(), 0, 4).await.unwrap();
    let diagnostics=api.realtime_diagnostics();
    let addr = api.address().unwrap();
    let (stop, shutdown) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(api.serve(async {
        let _ = shutdown.await;
    }));
    tokio::task::spawn_blocking(move||{
        let private=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(tokens[i].as_str()),&[],json!({"p_code":code.to_ascii_lowercase()}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let verdict=|token:Option<&str>,index:i32|rpc_wire(addr,"qwiz_my_question_result",token,&[],json!({"p_room":room,"p_index":index}));
        let answer_args=json!({"p_room":room,"p_payload":{"index":1,"expected_question_generation":"visit-a","expected_question_index":0}});
        let body=answer_args.to_string();
        assert_eq!(rpc_wire(addr,"qwiz_party_state_read",None,&[],json!({"p_code":code})).0,401);
        assert_eq!(private(4).0,403);// Admin does not own this room.
        assert_eq!(private(5).0,403);// No membership.
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut lock=db.transaction().unwrap();
        lock.query_one("SELECT id FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid FOR UPDATE",&[&room]).unwrap();
        let before=private(0);
        let screen=public();
        lock.commit().unwrap();
        assert_eq!(before.0,200);
        assert_eq!(before.2["has_answer"],false);
        assert_eq!(before.2["question_generation"],"visit-a");
        assert_eq!(before.2["public_stats"]["teams"],json!([]));
        assert_eq!(before.2["teams"][1]["score"],50);
        assert_eq!(screen.0,200);
        assert_eq!(screen.2["teams"][1]["score"],Value::Null);
        assert_eq!(screen.2["player_count"],2);
        for field in ["me","players","answer","room_id","question_generation","has_answer"]{
            assert!(screen.2.get(field).is_none(),"{field}");
        }
        for snap in [before.2,private(3).2,screen.2]{
            assert!(!snap["question"].to_string().contains("never-visible"));
            assert!(snap["question"].get("correct").is_none());
            assert!(snap["question"].get("solution").is_none());
            assert!(snap["question"]["options"][0].get("correct").is_none());
        }
        let host=private(3).2;
        assert_eq!(host["host"],true);
        assert_eq!(host["players"].as_array().unwrap().len(),2);
        assert!(host.get("question_generation").is_none());
        // Read only the status headers, then discard the body. PostgreSQL
        // already committed, but the client's JSON acknowledgement is lost.
        let mut c=TcpStream::connect(addr).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(c,"POST /rest/v1/rpc/qwiz_submit_answer HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            tokens[0],body.len()).unwrap();
        let mut h=Vec::new();
        while !h.ends_with(b"\r\n\r\n"){
            let mut byte=[0u8];c.read_exact(&mut byte).unwrap();h.push(byte[0]);
            assert!(h.len()<=8192);
        }
        assert!(String::from_utf8_lossy(&h).starts_with("HTTP/1.1 200"));
        drop(c);
        assert_eq!(private(0).2["has_answer"],true);
        assert_eq!(private(2).2["has_answer"],true); // linked device, same membership
        assert_eq!(private(1).2["has_answer"],false);
        assert_eq!(private(1).2["answers_count"],1);
        assert_eq!(public().2["teams"][0]["answered"],1);
        assert!(public().2.get("answer").is_none());
        assert_eq!(rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[1]),&[],answer_args).0,200);
        let result=public().2;
        assert_eq!(result["phase"],"result");
        assert_eq!(result["answer"]["text"],"B");
        assert_eq!(result["answer"]["indices"],json!([1]));
        assert_eq!(result["teams"][0]["score"],10);
        assert_eq!(result["teams"][1]["score"],60);
        assert!(result.get("players").is_none());
        assert_eq!(verdict(None,0).0,401);
        for i in [3,4,5]{assert_eq!(verdict(Some(&tokens[i]),0).0,403);}
        for i in [0,1,2]{let v=verdict(Some(&tokens[i]),0);assert_eq!(v.0,200);assert_eq!(v.2,json!({"answered":true,"correct":true}));}
        assert_eq!(verdict(Some(&tokens[0]),-1).0,400);
        assert_eq!(verdict(Some(&tokens[0]),3).0,400);
        assert_eq!(verdict(Some(&tokens[0]),1).0,409);
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[2].1]).unwrap();
        assert_eq!(verdict(Some(&tokens[2]),0).0,403);
        assert_eq!(verdict(Some(&tokens[0]),0).2,json!({"answered":true,"correct":true}));
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()+interval '5 minutes' WHERE id=$1",&[&roles[2].1]).unwrap();
        let receipts:i64=db.query_one("SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid",&[&room]).unwrap().get(0);
        assert_eq!(receipts,2);
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='question',generation='visit-b' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(verdict(Some(&tokens[0]),0).0,409);
        // Synthetic generation change retains the old receipt only to test
        // the disclosure fence, independently of the real rewind path.
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='result' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(verdict(Some(&tokens[0]),0).2,json!({"answered":false,"correct":false}));
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='question' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(private(0).2["question_generation"],"visit-b");
        assert_eq!(private(0).2["has_answer"],false);
        assert_eq!(private(0).2["answers_count"],0);
        assert!(public().2.get("answer").is_none());
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(public().0,403);

        // Batched fixture expansion: same round projection with a full
        // synthetic roster, not a claim about 80 physical clients.
        let mut bulk=db.transaction().unwrap();
        bulk.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible)
            SELECT $1::text::uuid,i,1+i%2,true FROM generate_series(3,80) i",
            &[&room]).unwrap();
        bulk.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname)
            SELECT $1::text::uuid,i,gen_random_uuid(),'Test '||i FROM generate_series(3,80) i",
            &[&room]).unwrap();
        bulk.execute("UPDATE qwiz_round_stand.display SET show_projector=true WHERE room=$1::text::uuid",&[&room]).unwrap();
        bulk.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000
            WHERE id=$1::text::uuid",&[&room]).unwrap();
        bulk.commit().unwrap();
        let start=std::sync::Barrier::new(40);
        let mut timings=std::thread::scope(|scope|{
            let start=&start;
            let public=&public;
            let private=&private;
            let calls:Vec<_>=(0..40).map(|i|scope.spawn(move||{
                start.wait();
                let at=Instant::now();
                let r=if i%2==0{public()}else{private(0)};
                let elapsed=at.elapsed().as_secs_f64()*1000.0;
                assert_eq!(r.0,200);
                if i%2==0 {assert_eq!(r.2["player_count"],80);}
                else {assert_eq!(r.2["has_answer"],false);}
                elapsed
            })).collect();
            calls.into_iter().map(|c|c.join().unwrap()).collect::<Vec<_>>()
        });
        timings.sort_unstable_by(f64::total_cmp);
        println!("80-seat synthetic ordinary room: 40 concurrent mixed HTTP reads, no writes; p95 {:.1} ms",timings[37]);

        // Let the standalone timer drive real HTTP snapshots. No RPC triggers either transition.
        use qwiz_core::ordinary_clock::{Step, Worker};
        let mut listen=config().connect(postgres::NoTls).unwrap();
        let mut writer=config().connect(postgres::NoTls).unwrap();
        let mut worker=Worker::attach(&mut listen,&mut writer).unwrap();
        let mut arm=db.transaction().unwrap();
        arm.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)", &[&room]).unwrap();
        let target=json!({"kind":"single","prompt":"Next ordinary question","options":["C","D"],"correct":0});
        arm.execute("INSERT INTO qwiz_round_stand.clock_next VALUES($1::text::uuid,'visit-b',0,'visit-c',$2)", &[&room,&target]).unwrap();
        arm.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1
            WHERE id=$1::text::uuid",&[&room]).unwrap();
        arm.commit().unwrap();
        let mut await_step=|want| {
            let started=Instant::now();
            loop {
                assert!(started.elapsed()<Duration::from_secs(3),"missing clock step {want:?}");
                if worker.step(Duration::from_millis(50)).unwrap()==want {break;}
            }
        };
        await_step(Step::Revealed);
        assert_eq!(public().2["answer"]["text"],"B");
        assert_eq!(private(3).2["phase"],"result");
        db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1
            WHERE id=$1::text::uuid",&[&room]).unwrap();
        await_step(Step::NextQuestion);
        let current=private(0);
        assert_eq!(current.0,200);
        assert_eq!(current.2["question_generation"],"visit-c");
        assert_eq!(current.2["has_answer"],false);
        let projector=public();
        assert_eq!(projector.0,200);
        assert_eq!(projector.2["question"]["prompt"],"Next ordinary question");
        assert!(projector.2.get("answer").is_none());
        let count:i64=db.query_one("SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid",&[&room]).unwrap().get(0);
        assert_eq!(count,2);
        // Durable hint cursor: authorized only, no private payload, no event
        // from a rolled-back room mutation, bounded history and gap recovery.
        let events=|i:Option<usize>,after:i64|rpc_wire(addr,"qwiz_room_events",i.map(|i|tokens[i].as_str()),&[],json!({"p_room":room,"p_after":after}));
        assert_eq!(events(None,0).0,401);assert_eq!(events(Some(4),0).0,403);
        let initial=events(Some(0),0);assert_eq!(initial.0,200);
        let head=initial.2["head"].as_i64().unwrap();assert!(head>0);
        assert_eq!(initial.2["events"][0]["kind"],"state_changed");
        assert!(initial.2["events"].as_array().unwrap().iter().all(|e|e.as_object().unwrap().len()==3));
        assert_eq!(events(Some(3),head).2["events"],json!([]));
        let issue=|i:Option<usize>|rpc_wire(addr,"qwiz_room_projector_ticket",i.map(|i|tokens[i].as_str()),&[],json!({"p_room":room}));
        let projection_events=|ticket:Option<&str>,target:&str,after:i64|{
            let header=ticket.map(|t|format!("Projector {t}"));
            let headers:Vec<_>=header.as_ref().map(|s|vec![("Authorization",s.as_str())]).unwrap_or_default();
            rpc_wire(addr,"qwiz_room_projector_events",None,&headers,json!({"p_room":target,"p_after":after}))
        };
        assert_eq!(issue(None).0,401);assert_eq!(issue(Some(0)).0,403);assert_eq!(issue(Some(4)).0,403);
        assert_eq!(projection_events(None,&room,0).0,401);
        let issued=issue(Some(3));assert_eq!(issued.0,200);
        let ticket=issued.2["ticket"].as_str().unwrap();
        assert_eq!(ticket.len(),64);assert!(issued.2["expires_at"].as_i64().unwrap()>now() as i64);
        assert_eq!(projection_events(Some(ticket),&room,0).2,initial.2);
        assert_eq!(projection_events(Some(ticket),&run_sid(stamp,9999),0).0,403);
        assert_eq!(projection_events(Some(ticket),&room,-1).0,400);
        assert_eq!(rpc_wire(addr,"qwiz_room_events",None,&[("Authorization",&format!("Projector {ticket}"))],json!({"p_room":room,"p_after":0})).0,401);
        let rotated=issue(Some(3));assert_eq!(rotated.0,200);
        let second=rotated.2["ticket"].as_str().unwrap();assert_ne!(ticket,second);
        assert_eq!(projection_events(Some(ticket),&room,head).0,403);
        assert_eq!(projection_events(Some(second),&room,head).0,200);
        db.execute("UPDATE qwiz_round_stand.projector_tickets SET expires_at=clock_timestamp()-interval '1 second' WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(projection_events(Some(second),&room,head).0,403);
        let third=issue(Some(3));assert_eq!(third.0,200);let third=third.2["ticket"].as_str().unwrap();
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[3].1]).unwrap();
        assert_eq!(projection_events(Some(third),&room,head).0,403);
        assert_eq!(issue(Some(3)).0,403);
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()+interval '5 minutes' WHERE id=$1",&[&roles[3].1]).unwrap();
        let fourth=issue(Some(3));assert_eq!(fourth.0,200);let fourth=fourth.2["ticket"].as_str().unwrap();
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(projection_events(Some(fourth),&room,head).0,403);
        assert_eq!(issue(Some(3)).0,403);
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=true WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(projection_events(Some(fourth),&room,head).0,403);
        println!("projector journal: host-only issuance, rotation, room isolation, expiry and visibility revocation passed");
        let mut rolled=db.transaction().unwrap();
        rolled.execute("UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",&[&room]).unwrap();
        rolled.rollback().unwrap();
        assert_eq!(events(Some(0),head).2["head"],head);
        // Many committed changes in one transaction publish only one hint.
        let mut batch=db.transaction().unwrap();
        batch.execute("UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",&[&room]).unwrap();
        batch.execute("UPDATE qwiz_round_stand.teams SET score=score+1 WHERE room=$1::text::uuid",&[&room]).unwrap();
        batch.execute("UPDATE qwiz_round_stand.teams SET score=score-1 WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(events(Some(0),head).2["head"],head);
        batch.commit().unwrap();
        assert_eq!(events(Some(0),head).2["next"],head+1);
        db.execute("UPDATE qwiz_round_stand.teams SET score=score WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(events(Some(0),head+1).2["head"],head+1);
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.event_dirty WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),0);
        println!("room journal coalescing: phase and four team writes in one commit, one hint, no-op silent");
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=false WHERE id=$1::text::uuid",&[&room]).unwrap();
        db.query("SELECT qwiz_round_stand.emit_room_event($1::text::uuid,'ordinary') FROM generate_series(1,260)",&[&room]).unwrap();
        let reset=events(Some(0),head).2;assert_eq!(reset["reset"],true);
        assert_eq!(reset["events"],json!([]));assert_eq!(reset["next"],reset["head"]);
        let latest=reset["head"].as_i64().unwrap();
        let page=events(Some(0),latest-256).2;assert_eq!(page["events"].as_array().unwrap().len(),32);
        assert_eq!(page["next"],latest-224);assert_eq!(page["more"],true);
        assert_eq!(events(Some(0),latest+1).2["reset"],true);
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.room_events WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),256);
        {
            let mut shutdown=Some(stop);
            use std::{io::{BufRead,BufReader},process::{Command,Stdio}};
            let issued=issue(Some(3));assert_eq!(issued.0,200);
            let mut child=Command::new("node")
                .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/room-events-ws.mjs"))
                .env_remove(URL).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
            let mut input=child.stdin.take().unwrap();
            let fixture=json!({"ws":format!("ws://{addr}/stand/room-events/ws"),"room":room,"code":code,"other":run_sid(stamp,9999),
                "head":latest,"member":tokens[0],"host":tokens[3],"idle":tokens[2],"ticket":issued.2["ticket"]});
            writeln!(input,"{fixture}").unwrap();input.flush().unwrap();
            let mut output=BufReader::new(child.stdout.take().unwrap()).lines();
            let mut blocker=config().connect(postgres::NoTls).unwrap();
            let mut held=false;
            let readers=format!("qwiz-room-read-{}",addr.port());
            let mut blocked_reads:Vec<(i32,String)>=Vec::new();
            let mut initial_reads=0;
            let mut initial_slots=0;
            let result=(||->Result<(),String>{
                for line in &mut output{
                    let request:Value=serde_json::from_str(&line.map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
                    let command=request["command"].as_str().ok_or("invalid command")?;
                    if command=="done"{return Ok(())}
                    let mut status=200;
                    let mut http_ms=0.0;
                    match command{
                        "read_lock"=>{
                            assert!(!held);
                            initial_reads=diagnostics.reads_started();
                            initial_slots=diagnostics.available_slots();
                            assert_eq!(initial_slots,125);
                            blocker.batch_execute("BEGIN; LOCK TABLE qwiz_round_stand.room_events IN ACCESS EXCLUSIVE MODE").unwrap();
                            held=true;
                        },
                        "read_blocked"=>{
                            let start=Instant::now();
                            loop{
                                blocked_reads=db.query("SELECT pid,query_start::text FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' ORDER BY pid",&[&readers]).unwrap().into_iter().map(|r|(r.get(0),r.get(1))).collect();
                                if blocked_reads.len()==2&&diagnostics.available_slots()==initial_slots-20{break}
                                assert!(start.elapsed()<Duration::from_secs(2),"expected both dedicated readers blocked");
                                std::thread::sleep(Duration::from_millis(10));
                            }
                        },
                        "read_release"=>{
                            // Require every disconnected socket to release its
                            // admission permit before releasing the SQL lock.
                            let start=Instant::now();
                            while diagnostics.available_slots()!=initial_slots{
                                assert!(start.elapsed()<Duration::from_secs(2),"disconnected socket permits leaked");
                                std::thread::sleep(Duration::from_millis(10));
                            }
                            assert_eq!(diagnostics.reads_started(),initial_reads+2);
                            assert!(held);blocker.batch_execute("COMMIT").unwrap();held=false;
                            let start=Instant::now();
                            loop{
                                let idle:i64=db.query_one("SELECT count(*) FROM pg_stat_activity WHERE application_name=$1 AND state='idle'",&[&readers]).unwrap().get(0);
                                if idle==2{break}
                                assert!(start.elapsed()<Duration::from_secs(2),"dedicated read pool did not recover");
                                std::thread::sleep(Duration::from_millis(10));
                            }
                            std::thread::sleep(Duration::from_millis(250));
                            let after:Vec<(i32,String)>=db.query("SELECT pid,query_start::text FROM pg_stat_activity WHERE application_name=$1 ORDER BY pid",&[&readers]).unwrap().into_iter().map(|r|(r.get(0),r.get(1))).collect();
                            println!("room WebSocket cancellation diagnostics: pg query_start before {blocked_reads:?}, after {after:?}");
                            assert_eq!(diagnostics.reads_started(),initial_reads+2,"disconnected peers must not dispatch further SQL");
                        },
                        "cancel_pass"=>{
                            println!("room WebSocket cancellation: 20 disconnected readers, only two already-started SQL reads, no queued stale work, fresh read recovered");
                        },
                        "projector_enable"=>{
                            db.execute("UPDATE qwiz_round_stand.display SET show_projector=true WHERE room=$1::text::uuid",&[&room]).unwrap();
                        },
                        "projector_expire"=>{
                            let mut tx=db.transaction().unwrap();
                            assert_eq!(tx.execute("UPDATE qwiz_round_stand.projector_tickets SET expires_at=clock_timestamp()-interval '1 second' WHERE room=$1::text::uuid",&[&room]).unwrap(),1);
                            tx.execute("UPDATE qwiz_round_stand.teams SET score=score+1 WHERE room=$1::text::uuid",&[&room]).unwrap();
                            tx.commit().unwrap();
                        },
                        "projector_popup_pass"=>{
                            println!("room WebSocket projector popup: actual host-issued ticket, unrelated window denied, expiry renewal and reload without opener or storage passed");
                        },
                        "browser_burst"=>{
                            db.query("SELECT qwiz_round_stand.emit_room_event($1::text::uuid,'ordinary') FROM generate_series(1,64)",&[&room]).unwrap();
                        },
                        "browser_budget_pass"=>{
                            assert_eq!(request["events"],64);
                            assert_eq!(request["reads"],json!({"host":1,"player":1,"projector":1}));
                            println!("room WebSocket browser request budget: 64 events, two pages, exactly one real snapshot HTTP request per role (3 total)");
                        },
                        "browser_pass"=>{
                            println!("room WebSocket browser: real Chromium host/player/projector subscriptions, safe endpoint, legacy fallback, reconnect and cleanup passed");
                        },
                        "heartbeat_pass"=>{
                            assert!(request["pings"].as_u64().unwrap()>=2);
                            println!("room WebSocket heartbeat: missing Pong closed idle protocol peer");
                        },
                        "shutdown"=>{
                            shutdown.take().unwrap().send(()).unwrap();
                        },
                        "capacity_pass"=>{
                            assert_eq!(request["count"],128);
                            println!("room WebSocket capacity: 128 admitted, excess denied, released permit reused");
                        },
                        "metrics"|"reconnect_metrics"=>{
                            assert_eq!(request["count"],100);
                            println!("room WebSocket load: {request}");
                        },
                        "load_commit"=>{
                            let row=db.query_one("SELECT generation,question_index FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap();
                            let generation:String=row.get(0);let index:i32=row.get(1);
                            let start=Instant::now();
                            let reply=rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[1]),&[],json!({"p_room":room,"p_payload":{"index":0,"expected_question_generation":generation,"expected_question_index":index}}));
                            http_ms=start.elapsed().as_secs_f64()*1000.0;status=reply.0;
                            assert_eq!(status,200,"{}",reply.2);
                        },
                        "listener_recover"=>{
                            let name=format!("qwiz-room-listen-{}",addr.port());
                            let pid:i32=db.query_one("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1",&[&name]).unwrap().get(0);
                            assert!(db.query_one("SELECT pg_terminate_backend($1)",&[&pid]).unwrap().get::<_,bool>(0));
                            db.execute("UPDATE qwiz_round_stand.teams SET score=score+1 WHERE room=$1::text::uuid",&[&room]).unwrap();
                            let start=Instant::now();
                            loop{
                                if db.query_one("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND pid<>$2)",&[&name,&pid]).unwrap().get::<_,bool>(0){break}
                                assert!(start.elapsed()<Duration::from_secs(5),"LISTEN did not reconnect");
                                std::thread::sleep(Duration::from_millis(20));
                            }
                            println!("room WebSocket LISTEN connection replaced after backend termination");
                        },
                        "idle_expire"=>{
                            db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[2].1]).unwrap();
                        },
                        "rollback"=>{
                            let mut tx=db.transaction().unwrap();
                            tx.execute("UPDATE qwiz_round_stand.teams SET score=score+1 WHERE room=$1::text::uuid",&[&room]).unwrap();
                            tx.rollback().unwrap();
                        },
                        "commit"=>{db.execute("UPDATE qwiz_round_stand.teams SET score=score+1 WHERE room=$1::text::uuid",&[&room]).unwrap();},
                        "revoke"=>{
                            let mut tx=db.transaction().unwrap();
                            tx.execute("DELETE FROM qwiz_round_stand.access WHERE room=$1::text::uuid AND user_id=$2",&[&room,&roles[0].0]).unwrap();
                            tx.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
                            tx.execute("UPDATE qwiz_round_stand.teams SET score=score+1 WHERE room=$1::text::uuid",&[&room]).unwrap();
                            tx.commit().unwrap();
                        },
                        "retained_window"=>{db.query("SELECT qwiz_round_stand.emit_room_event($1::text::uuid,'ordinary') FROM generate_series(1,256)",&[&room]).unwrap();},
                        "slow_pass"=>{
                            println!("room WebSocket slow consumer: paused TCP reading, healthy peer received all 256 retained events, reconnect replayed eight pages, expired cursor reset");
                        },
                        "overflow"=>{db.query("SELECT qwiz_round_stand.emit_room_event($1::text::uuid,'ordinary') FROM generate_series(1,260)",&[&room]).unwrap();},
                        _=>return Err("unexpected command".into()),
                    }
                    let head:i64=db.query_one("SELECT head FROM qwiz_round_stand.event_heads WHERE room=$1::text::uuid",&[&room]).unwrap().get(0);
                    writeln!(input,"{}",json!({"head":head,"ok":true,"status":status,"http_ms":http_ms})).map_err(|e|e.to_string())?;
                    input.flush().map_err(|e|e.to_string())?;
                }
                Err("client ended before done".into())
            })();
            if held{let _=blocker.batch_execute("ROLLBACK");}
            drop(input);
            if result.is_err(){let _=child.kill();}
            let status=child.wait().unwrap();assert!(status.success());result.unwrap();
            println!("room WebSocket: real authentication, rollback silence, committed fanout, 12 concurrent reconnects, revocation, cursor reset and read-only passed");
            println!("room WebSocket extended: 100 concurrent connections, HTTP answer during fanout, 100 reconnects, listener recovery and idle expiry passed");
            assert!(shutdown.is_none());
            println!("room WebSocket lifecycle: active peer received server shutdown close");
        }
        db.execute("DELETE FROM qwiz_round_stand.clock_next WHERE room=$1::text::uuid",&[&room]).unwrap();
        db.execute("DELETE FROM qwiz_round_stand.clock_rooms WHERE room=$1::text::uuid",&[&room]).unwrap();

    }).await.unwrap();
    server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_lobby_admission_is_scoped_balanced_and_idempotent() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,950);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(0..8u32).map(|i|(run_sid(stamp,960+i),run_sid(stamp,970+i))).collect();
    let teams=[run_sid(stamp,980),run_sid(stamp,981)];
    let (r,c,ids,team_ids)=(room.clone(),code.clone(),roles.clone(),teams.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[0].0]).unwrap();
        let q=json!({"kind":"single","prompt":"Hidden until start","options":["A","B"],"correct":1});
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,question) VALUES($1::text::uuid,'lobby','admission-fixture',-1,$2)",&[&r,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Lobby fixture',1,$3,true)",&[&r,&c,&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.lobby_admission VALUES($1::text::uuid)",&[&r]).unwrap();
        for i in [1usize,2,3,6,7]{
            tx.execute("INSERT INTO qwiz_round_stand.lobby_guests VALUES($1::text::uuid,$2)",&[&r,&ids[i].0]).unwrap();
        }
        for (i,t) in team_ids.iter().enumerate(){
            let slot=i as i64+1;
            tx.execute("INSERT INTO qwiz_round_stand.teams(room,id,score) VALUES($1::text::uuid,$2,0)",&[&r,&slot]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5)",&[&r,&slot,t,&(slot as i32),&format!("Team {slot}")]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let args=json!({"p_code":code,"p_name":"  Test Player  ","p_group":" Group "});
        let join=|i:usize|rpc_wire(addr,"org_next_join",Some(&tokens[i]),&[],args.clone());
        let read=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let invite=|i:usize,team:&str,inviter:&str|rpc_wire(addr,"qwiz_join_team",Some(&tokens[i]),&[],json!({"p_code":code,"p_name":"Invited Player","p_group":"","p_team":team,"p_inviter":inviter}));
        assert_eq!(rpc_wire(addr,"org_next_join",None,&[],args.clone()).0,401);
        assert_eq!(join(0).0,403);assert_eq!(join(4).0,403);assert_eq!(read(1).0,403);
        let (one,two)=std::thread::scope(|scope|{
            let a=scope.spawn(||join(1));let b=scope.spawn(||join(1));(a.join().unwrap(),b.join().unwrap())
        });
        assert_eq!(one.0,200);assert_eq!(two.0,200);assert_eq!(one.2,two.2);
        let first=one.2;let first_team=first["team_id"].as_str().unwrap();let player=first["player_id"].as_str().unwrap();
        let other_team=teams.iter().find(|t|t.as_str()!=first_team).unwrap();
        assert_eq!(invite(2,other_team,player).0,403);
        let invited=invite(2,first_team,player);assert_eq!(invited.0,200);assert_eq!(invited.2["team_id"],first_team);
        let third=join(3);assert_eq!(third.0,200);assert_eq!(third.2["team_id"],other_team.as_str());
        assert_eq!(invite(1,other_team,third.2["player_id"].as_str().unwrap()).0,403);
        let own=read(1);assert_eq!(own.0,200);assert_eq!(own.2["phase"],"lobby");
        assert_eq!(own.2["me"]["id"],player);assert!(own.2["question"].is_null());assert_eq!(own.2["players"],json!([]));
        assert_eq!(own.2["_transition"]["action"],"none");
        let host=read(0);assert_eq!(host.0,200);assert_eq!(host.2["players"].as_array().unwrap().len(),3);
        assert_eq!(host.2["players"][0]["name"],"Test Player");assert_eq!(host.2["players"][0]["group"],"Group");
        let screen=rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        assert_eq!(screen.0,200);assert_eq!(screen.2["player_count"],3);assert!(screen.2["question"].is_null());
        for field in ["me","players","answer","room_id","question_generation"]{assert!(screen.2.get(field).is_none());}
        let mut db=config().connect(postgres::NoTls).unwrap();
        // Execute actual browser joinRoom / QwizTeams.joinRequest with a fresh guest
        // and a preexisting invited player against the same disposable authority.
        let fixture=json!({"rust":format!("http://{addr}"),"room":room,"code":code,
            "guest":tokens[7],"invited":tokens[2],"invitedId":invited.2["player_id"],
            "team":first_team,"otherTeam":other_team,"inviter":player});
        let output=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/lobby-native-rpc-e2e.mjs"))
            .env_remove(URL).env("QWIZ_BROWSER_FIXTURE",fixture.to_string())
            .output().unwrap();
        assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
        println!("{}",String::from_utf8_lossy(&output.stdout));
        let browser_guest=read(7);assert_eq!(browser_guest.0,200);
        assert_eq!(browser_guest.2["me"]["team_id"],other_team.as_str());
        assert_eq!(read(0).2["players"].as_array().unwrap().len(),4);
        let browser_count=db.query_one("SELECT count(*) FROM qwiz_round_stand.access WHERE room=$1::text::uuid AND user_id=$2",&[&room,&roles[7].0]).unwrap();
        assert_eq!(browser_count.get::<_,i64>(0),1);
        // This linked device is provisioned by the fixture, not by the unported identity API.
        db.execute("INSERT INTO qwiz_round_stand.access(room,user_id,player) SELECT room,$2,player FROM qwiz_round_stand.access WHERE room=$1::text::uuid AND user_id=$3",&[&room,&roles[5].0,&roles[1].0]).unwrap();
        assert_eq!(join(5).2,first);assert_eq!(read(5).2["me"],own.2["me"]);
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[5].1]).unwrap();
        assert_eq!(join(5).0,403);assert_eq!(join(1).2,first);
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='question',question_index=0 WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(join(1).2,first);assert_eq!(join(6).0,409);
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='lobby',question_index=-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        db.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) SELECT $1::text::uuid,i,1,true FROM generate_series(5,80) i",&[&room]).unwrap();
        assert_eq!(join(6).0,409);assert_eq!(join(1).2,first);
        let row=db.query_one("SELECT (SELECT count(*) FROM qwiz_round_stand.players WHERE room=$1::text::uuid),(SELECT count(*) FROM qwiz_round_stand.access WHERE room=$1::text::uuid)",&[&room]).unwrap();
        assert_eq!(row.get::<_,i64>(0),80);assert_eq!(row.get::<_,i64>(1),5);
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='finished' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(join(1).0,409);
        println!("nativeLobbyAdmission: scoped joins, concurrent reconnect, invitations, linked identity, role projections and capacity passed");
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_browser_native_rpc_recovers_lost_mutations_without_replay() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,700);
    let generation=run_sid(stamp,701);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=4u32).map(|i|(run_sid(stamp,710+i),run_sid(stamp,720+i))).collect();
    let (r,c,g,ids)=(room.clone(),code.clone(),generation.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let q=json!({"kind":"single","prompt":"Ordinary browser fixture","options":["A","B"],"correct":1,"duration":60,"answer_duration":8,"round_index":0});
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1) ON CONFLICT DO NOTHING",&[&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'question',$2,0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$3)",&[&r,&g,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Browser native RPC fixture',2,$3,true)",&[&r,&c,&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        for i in 1..=2usize{
            let slot=i as i64;
            tx.execute("INSERT INTO qwiz_round_stand.teams(room,id,score) VALUES($1::text::uuid,$2,0)",&[&r,&slot]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$3,$4)",&[&r,&slot,&(i as i32),&format!("Team {i}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&slot]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&slot,&format!("Player {i}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[i].0,&slot]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();
    let addr=api.address().unwrap();
    let (stop,shutdown)=tokio::sync::oneshot::channel();
    let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let fixture=json!({"rust":format!("http://{addr}"),"room":room,"code":code,"generation":generation,
        "host":tokens[0],"player":tokens[1],"other":tokens[2],"outsider":tokens[3]});
    let result=tokio::task::spawn_blocking(move||{
        let output=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/ordinary-native-rpc-e2e.mjs"))
            .env_remove(URL).env("QWIZ_BROWSER_FIXTURE",fixture.to_string())
            .output().unwrap();
        assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
        println!("{}",String::from_utf8_lossy(&output.stdout));
        let mut db=config().connect(postgres::NoTls).unwrap();
        let row=db.query_one("SELECT r.phase,r.paused,(SELECT count(*) FROM qwiz_round_stand.answers WHERE room=r.id),
            (SELECT sum(score)::bigint FROM qwiz_round_stand.teams WHERE room=r.id),
            (SELECT count(*) FROM qwiz_round_stand.phase_events WHERE room=r.id)
            FROM qwiz_round_stand.rooms r WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(row.get::<_,String>(0),"result");
        assert!(!row.get::<_,bool>(1));
        assert_eq!(row.get::<_,i64>(2),1);
        assert_eq!(row.get::<_,i64>(3),10);
        assert_eq!(row.get::<_,i64>(4),1);
        db.execute("DELETE FROM qwiz_round_stand.clock_rooms WHERE room=$1::text::uuid",&[&room]).unwrap();
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_host_commands_share_timer_authority_and_reject_stale_revisions() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,200);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=3u32).map(|i|(run_sid(stamp,200+i),run_sid(stamp,300+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let q=json!({"kind":"single","options":["A","B"],"correct":1,"duration":60,"answer_duration":8,"round_index":0});
        let target=json!({"kind":"single","prompt":"Prepared successor","options":["C","D"],"correct":0,"duration":30,"round_index":0});
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        for i in [0,1] {tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1) ON CONFLICT DO NOTHING",&[&ids[i].0]).unwrap();}
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'question','host-a',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$2)",&[&r,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Host fixture',2,$3,true)",&[&r,&c,&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,1,10)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,1,gen_random_uuid(),1,'Team')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,1,1,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.player_display VALUES($1::text::uuid,1,gen_random_uuid(),'Player')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,1)",&[&r,&ids[2].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_next VALUES($1::text::uuid,'host-a',0,'host-b',$2)",&[&r,&target]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();
    let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();
    let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let read=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let revision=||read(0).2["control_revision"].as_str().unwrap().to_owned();
        let control=|i:usize,action:&str,rev:&str|rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[i]),&[],json!({"p_room":room,"p_action":action,"p_revision":rev}));
        let rev=revision();
        assert_eq!(read(1).0,403);
        assert!(read(2).2.get("control_revision").is_none());
        assert_eq!(rpc_wire(addr,"qwiz_party_state",Some(&tokens[0]),&[],json!({"p_code":code})).2["control_revision"],rev);
        assert_eq!(control(1,"next",&rev).0,403);
        assert_eq!(control(2,"next",&rev).0,403);
        assert_eq!(control(0,"pause",&rev).2["paused"],true);
        assert_eq!(control(0,"next",&rev).0,409);
        let paused=revision();assert_ne!(paused,rev);
        assert_eq!(control(0,"reveal",&paused).0,409);
        assert_eq!(control(0,"resume",&paused).2["paused"],false);
        let active=revision();assert_ne!(active,paused);
        let mut db=config().connect(postgres::NoTls).unwrap();
        // Two host clicks on the same revision serialize; only one reveal is written.
        let outcomes=std::thread::scope(|scope|{
            let a=scope.spawn(||control(0,"reveal",&active).0);
            let b=scope.spawn(||control(0,"next",&active).0);
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert!(outcomes==[200,409]||outcomes==[409,200],"{outcomes:?}");
        assert_eq!(read(0).2["phase"],"result");
        assert_eq!(read(2).2["answer"]["text"],"B");
        assert_eq!(control(0,"next",&revision()).2["phase"],"question");
        let state=read(2);
        assert_eq!(state.2["question_generation"],"host-b");
        assert_eq!(state.2["index"],1);
        assert!(state.2["answer"].is_null());
        assert_eq!(control(0,"next",&revision()).2["phase"],"result");
        // Missing successor (round boundary) must not change phase or revision.
        let last=revision();assert_eq!(control(0,"next",&last).0,409);assert_eq!(revision(),last);
        let row=db.query_one("SELECT (SELECT count(*) FROM qwiz_round_stand.phase_events WHERE room=r.id),(SELECT score FROM qwiz_round_stand.teams WHERE room=r.id) FROM qwiz_round_stand.rooms r WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(row.get::<_,i64>(0),2);assert_eq!(row.get::<_,i32>(1),10);
        db.execute("DELETE FROM qwiz_round_stand.clock_next WHERE room=$1::text::uuid",&[&room]).unwrap();
        db.execute("DELETE FROM qwiz_round_stand.clock_rooms WHERE room=$1::text::uuid",&[&room]).unwrap();
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_back_atomically_reverses_scores_and_rotates_generation() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,500);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=3u32).map(|i|(run_sid(stamp,500+i),run_sid(stamp,600+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let q0=json!({"kind":"single","options":["Old A","Old B"],"correct":1,"round_index":0});
        let q1=json!({"kind":"single","prompt":"Previous question","options":["A","B"],"correct":1,"duration":30,"round_index":1});
        let q2=json!({"kind":"single","prompt":"Current question","options":["C","D"],"correct":0,"round_index":1});
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'result','old-c',2,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$2)",&[&r,&q2]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Back fixture',3,$3,true)",&[&r,&c,&ids[0].0]).unwrap();
        for (team,score) in [(1_i64,100_i32),(2,60)] {
            tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,$2,$3)",&[&r,&team,&score]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,'Team')",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display VALUES($1::text::uuid,$2,gen_random_uuid(),'Player')",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[team as usize].0,&team]).unwrap();
            for index in 0..3_i32 {
                let generation=["old-a","old-b","old-c"][index as usize];
                tx.execute("INSERT INTO qwiz_round_stand.answers VALUES($1::text::uuid,$2,$3,$4,1,true,10,'{}')",&[&r,&team,&index,&generation]).unwrap();
            }
        }
        tx.execute("INSERT INTO qwiz_round_stand.phase_events VALUES($1::text::uuid,'old-b',1,1),($1::text::uuid,'old-c',2,2)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        for (i,q) in [q0,q1,q2].iter().enumerate(){
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,$2,$3)",&[&r,&(i as i32),q]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.rewind_wallets VALUES($1::text::uuid,1,10),($1::text::uuid,2,1)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_achievements VALUES($1::text::uuid,1,'knowledge_3',3),($1::text::uuid,2,'knowledge_3',3),($1::text::uuid,1,'arcade_winner',4)",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();
    let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();
    let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let read=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let revision=||read(0).2["control_revision"].as_str().unwrap().to_owned();
        let control=|i:usize,action:&str,rev:&str|rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[i]),&[],json!({"p_room":room,"p_action":action,"p_revision":rev}));
        let answer=|i:usize,generation:&str,index:i32|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"index":1,"expected_question_generation":generation,"expected_question_index":index}}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        let totals=|db:&mut postgres::Client| {
            let row=db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=r.id ORDER BY id),ARRAY(SELECT credits FROM qwiz_round_stand.rewind_wallets WHERE room=r.id ORDER BY team),(SELECT count(*) FROM qwiz_round_stand.answers WHERE room=r.id),(SELECT count(*) FROM qwiz_round_stand.rewind_achievements WHERE room=r.id) FROM qwiz_round_stand.rooms r WHERE r.id=$1::text::uuid",&[&room]).unwrap();
            (row.get::<_,Vec<i32>>(0),row.get::<_,Vec<i32>>(1),row.get::<_,i64>(2),row.get::<_,i64>(3))
        };
        let verdict=|index:i32|rpc_wire(addr,"qwiz_my_question_result",Some(&tokens[1]),&[],json!({"p_room":room,"p_index":index}));
        assert_eq!(verdict(2).2,json!({"answered":true,"correct":true}));
        let rev=revision();
        assert_eq!(control(1,"back",&rev).0,403);
        assert_eq!(control(0,"back",&rev).0,409); // spent knowledge credit
        assert_eq!(revision(),rev);
        assert_eq!(totals(&mut db),(vec![100,60],vec![10,1],6,3));
        db.execute("UPDATE qwiz_round_stand.rewind_wallets SET credits=5 WHERE room=$1::text::uuid AND team=2",&[&room]).unwrap();
        assert_eq!(control(0,"pause",&rev).2["paused"],true);
        let paused=revision();
        let outcomes=std::thread::scope(|scope|{
            let a=scope.spawn(||control(0,"back",&paused).0);
            let b=scope.spawn(||control(0,"back",&paused).0);
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert!(outcomes==[200,409]||outcomes==[409,200],"{outcomes:?}");
        assert_eq!(totals(&mut db),(vec![80,40],vec![7,2],2,1));
        let snap=read(1);
        assert_eq!(snap.0,200);
        assert_eq!(snap.2["phase"],"countdown");
        assert_eq!(verdict(1).0,409);
        assert_eq!(verdict(2).0,409);
        assert_eq!(snap.2["index"],1);
        assert_eq!(snap.2["paused"],false);
        assert!(snap.2["question"].get("prompt").is_none());
        assert!(public().2["question"].get("options").is_none());
        assert!(public().2.get("answer").is_none());
        assert_ne!(answer(1,"old-b",1).0,200);
        let boundary=revision();
        assert_eq!(control(0,"back",&boundary).0,409); // previous card is another round
        assert_eq!(revision(),boundary);
        // Expire countdown using the real worker, without sleeps or a client tick.
        db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        let mut listen=config().connect(postgres::NoTls).unwrap();
        let mut writer=config().connect(postgres::NoTls).unwrap();
        let mut worker=qwiz_core::ordinary_clock::Worker::attach(&mut listen,&mut writer).unwrap();
        let started=Instant::now();
        loop {
            assert!(started.elapsed()<Duration::from_secs(3));
            if worker.step(Duration::from_millis(50)).unwrap()==qwiz_core::ordinary_clock::Step::NextQuestion {break;}
        }
        let current=read(1).2;
        let generation=current["question_generation"].as_str().unwrap();
        assert_ne!(generation,"old-b");
        assert_eq!(current["question"]["prompt"],"Previous question");
        assert_eq!(answer(1,"old-b",1).0,409);
        assert_eq!(answer(1,generation,1).0,200);
        assert_eq!(answer(1,generation,1).0,409);
        assert_eq!(answer(2,generation,1).0,200);
        assert_eq!(verdict(1).2,json!({"answered":true,"correct":true}));
        assert_eq!(verdict(2).0,409);
        assert_eq!(totals(&mut db),(vec![90,50],vec![7,2],4,1));
        assert_eq!(control(0,"next",&revision()).2["phase"],"question");
        let next=read(1).2;
        assert_eq!(next["index"],2);
        assert_ne!(next["question_generation"],"old-c");
        assert_eq!(next["question"]["prompt"],"Current question");
        assert_eq!(answer(1,"old-c",2).0,409);
        let events:i64=db.query_one("SELECT count(*) FROM qwiz_round_stand.phase_events WHERE room=$1::text::uuid",&[&room]).unwrap().get(0);
        assert_eq!(events,3);
        db.execute("DELETE FROM qwiz_round_stand.rewind_questions WHERE room=$1::text::uuid",&[&room]).unwrap();
        db.execute("DELETE FROM qwiz_round_stand.rewind_rooms WHERE room=$1::text::uuid",&[&room]).unwrap();
        db.execute("DELETE FROM qwiz_round_stand.clock_rooms WHERE room=$1::text::uuid",&[&room]).unwrap();
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_round_statistics_and_finale_are_atomic_and_role_filtered() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,700);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=3u32).map(|i|(run_sid(stamp,700+i),run_sid(stamp,800+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let q0=json!({"kind":"single","prompt":"First card","options":["A","B"],"correct":1,"round_index":0});
        let q1=json!({"kind":"single","prompt":"Second card","options":["C","D"],"correct":0,"round_index":1});
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'question','first-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$2)",&[&r,&q0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Stats fixture',2,$3,true)",&[&r,&c,&ids[0].0]).unwrap();
        for (team,score,name) in [(1_i64,20_i32,"Alpha"),(2,50,"Beta")] {
            tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,$2,$3)",&[&r,&team,&score]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&name]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&team,&name]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[team as usize].0,&team]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        for(i,q)in [q0,q1].iter().enumerate(){
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,$2,$3)",&[&r,&(i as i32),q]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index,stats_seconds,lead_seconds) VALUES($1::text::uuid,0,'round','First round',0,0,6,5),($1::text::uuid,1,'round','Second round',1,1,9,3),($1::text::uuid,2,'finale','Final screen',NULL,NULL,7,5)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds) SELECT id,0,generation,deadline_us-60000000,60 FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_run_members SELECT room,0,id,team FROM qwiz_round_stand.players WHERE room=$1::text::uuid",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        use qwiz_core::ordinary_clock::{Step,Worker};
        let read=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let revision=||read(0).2["control_revision"].as_str().unwrap().to_owned();
        let control=|i:usize,action:&str,rev:&str|rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[i]),&[],json!({"p_room":room,"p_action":action,"p_revision":rev}));
        let answer=|i:usize,generation:&str,index:i32,choice:i32|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"index":choice,"expected_question_generation":generation,"expected_question_index":index}}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        assert_eq!(answer(1,"first-visit",0,1).0,200);
        assert_eq!(answer(2,"first-visit",0,0).0,200);
        assert_eq!(read(0).2["phase"],"result");
        let r=revision();
        assert_eq!(control(1,"next",&r).0,403);
        let outcomes=std::thread::scope(|scope|{
            let a=scope.spawn(||control(0,"next",&r).0);let b=scope.spawn(||control(0,"next",&r).0);
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert!(outcomes==[200,409]||outcomes==[409,200],"{outcomes:?}");
        let stats=read(0).2;
        assert_eq!(stats["phase"],"intermission");
        assert_eq!(stats["activity"]["type"],"round_stats");
        assert_eq!(stats["activity"]["settings"]["stats_seconds"],6);
        assert_eq!(stats["round_results"]["teams"][0]["name"],"Alpha");
        assert_eq!(stats["round_results"]["teams"][0]["score"],10);
        assert_eq!(stats["round_results"]["teams"][0]["total_score"],30);
        assert_eq!(stats["round_results"]["players"][0]["score"],10);
        assert_eq!(stats["round_results"]["players"][1]["score"],0);
        assert_eq!(stats["public_stats"]["players"][0]["score"],10);
        assert!(stats["public_stats"]["teams"][0]["mean_seconds"].is_number());
        assert_eq!(read(1).2["round_results"],stats["round_results"]);
        let screen=public().2;
        assert!(screen["round_results"].get("players").is_none());
        assert!(screen["round_results"].get("player_unit").is_none());
        assert!(screen.get("players").is_none());
        assert!(screen.get("answer").is_none());
        assert!(screen["question"].is_null());
        assert_eq!(control(0,"back",&revision()).0,409);
        assert_eq!(control(0,"pause",&revision()).2["paused"],true);
        assert_eq!(control(0,"resume",&revision()).2["paused"],false);
        let mut listen=config().connect(postgres::NoTls).unwrap();let mut writer=config().connect(postgres::NoTls).unwrap();
        let mut worker=Worker::attach(&mut listen,&mut writer).unwrap();
        let advance=|db:&mut postgres::Client,worker:&mut Worker<'_>,want:Step|{
            db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
            let started=Instant::now();
            loop{assert!(started.elapsed()<Duration::from_secs(3),"missing {want:?}");if worker.step(Duration::from_millis(50)).unwrap()==want{break;}}
        };
        advance(&mut db,&mut worker,Step::RoundIntro);
        let intro=read(0).2;
        assert_eq!(intro["phase"],"countdown");
        assert_eq!(intro["index"],1);
        assert_eq!(intro["duration"],3);
        assert_eq!(intro["activity"]["title"],"Second round");
        assert!(intro["round_results"].is_null());
        assert!(public().2["question"].get("options").is_none());
        advance(&mut db,&mut worker,Step::NextQuestion);
        let state=read(1).2;
        let generation=state["question_generation"].as_str().unwrap();
        assert_ne!(generation,"first-visit");
        assert_eq!(answer(1,"first-visit",0,1).0,409);
        assert_eq!(answer(1,generation,1,0).0,200);
        assert_eq!(answer(2,generation,1,0).0,200);
        advance(&mut db,&mut worker,Step::RoundStats);
        assert_eq!(read(0).2["round_results"]["teams"][0]["score"],10);
        advance(&mut db,&mut worker,Step::Finished);
        let final_state=read(0).2;
        assert_eq!(final_state["phase"],"finished");
        for (i,index,correct) in [(1usize,0,true),(2,0,false),(1,1,true),(2,1,true)]{
            let v=rpc_wire(addr,"qwiz_my_question_result",Some(&tokens[i]),&[],json!({"p_room":room,"p_index":index}));
            assert_eq!(v.0,200);assert_eq!(v.2,json!({"answered":true,"correct":correct}));
        }
        assert!(final_state["ends_at"].is_null());
        assert_eq!(final_state["activity"]["title"],"Final screen");
        assert_eq!(final_state["public_stats"]["teams"][0]["name"],"Beta");
        assert_eq!(final_state["public_stats"]["teams"][0]["score"],60);
        assert_eq!(final_state["public_stats"]["players"][0]["score"],20);
        assert_eq!(read(2).2["phase"],"finished");
        let screen=public().2;
        assert_eq!(screen["teams"][0]["score"],60);
        assert_eq!(screen["question_stats"].as_array().unwrap().len(),2);
        assert_eq!(screen["question_stats"][0]["participants"],2);
        assert_eq!(screen["question_stats"][0]["correct_rate"],50.0);
        assert_eq!(screen["question_stats"][1]["correct_rate"],100.0);
        assert_eq!(final_state["public_stats"]["question_stats"],screen["question_stats"]);
        assert!(screen.get("players").is_none());
        assert!(screen.get("answer").is_none());
        assert_eq!(public().2["teams"],screen["teams"]);
        assert_ne!(answer(1,generation,1,0).0,200);
        let counts=db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=r.id ORDER BY id),(SELECT count(*) FROM qwiz_round_stand.answers WHERE room=r.id),(SELECT count(*) FROM qwiz_round_stand.ordinary_round_results WHERE room=r.id),(SELECT count(*) FROM qwiz_round_stand.ordinary_final_results WHERE room=r.id) FROM qwiz_round_stand.rooms r WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(counts.get::<_,Vec<i32>>(0),vec![40,60]);
        assert_eq!(counts.get::<_,i64>(1),4);assert_eq!(counts.get::<_,i64>(2),2);assert_eq!(counts.get::<_,i64>(3),1);
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn mixed_passive_cards_and_early_finish_are_serialized() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,900);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=3u32).map(|i|(run_sid(stamp,900+i),run_sid(stamp,1000+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let q0=json!({"kind":"single","prompt":"First card","options":["A","B"],"correct":1,"round_index":0});
        let q1=json!({"kind":"single","prompt":"Second card","options":["C","D"],"correct":0,"round_index":3});
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'question','first-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$2)",&[&r,&q0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Stats fixture',2,$3,true)",&[&r,&c,&ids[0].0]).unwrap();
        for (team,score,name) in [(1_i64,20_i32,"Alpha"),(2,50,"Beta")] {
            tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,$2,$3)",&[&r,&team,&score]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&name]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&team,&name]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[team as usize].0,&team]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        for(i,q)in [q0,q1].iter().enumerate(){
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,$2,$3)",&[&r,&(i as i32),q]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index,stats_seconds,lead_seconds) VALUES($1::text::uuid,0,'round','First round',0,0,6,5),($1::text::uuid,1,'break','Break card',NULL,NULL,7,5),($1::text::uuid,2,'team_stats','Standings card',NULL,NULL,7,5),($1::text::uuid,3,'round','Second round',1,1,9,3),($1::text::uuid,4,'finale','Final screen',NULL,NULL,7,5)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds) SELECT id,0,generation,deadline_us-60000000,60 FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_run_members SELECT room,0,id,team FROM qwiz_round_stand.players WHERE room=$1::text::uuid",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        use qwiz_core::ordinary_clock::{Step,Worker};
        let read=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let revision=||read(0).2["control_revision"].as_str().unwrap().to_owned();
        let control=|i:usize,action:&str,rev:&str|rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[i]),&[],json!({"p_room":room,"p_action":action,"p_revision":rev}));
        let answer=|i:usize,generation:&str,index:i32,choice:i32|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"index":choice,"expected_question_generation":generation,"expected_question_index":index}}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        assert_eq!(answer(1,"first-visit",0,1).0,200);
        assert_eq!(answer(2,"first-visit",0,0).0,200);
        assert_eq!(read(0).2["phase"],"result");
        let r=revision();
        assert_eq!(control(1,"next",&r).0,403);
        let outcomes=std::thread::scope(|scope|{
            let a=scope.spawn(||control(0,"next",&r).0);let b=scope.spawn(||control(0,"next",&r).0);
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert!(outcomes==[200,409]||outcomes==[409,200],"{outcomes:?}");
        let stats=read(0).2;
        assert_eq!(stats["phase"],"intermission");
        assert_eq!(stats["activity"]["type"],"round_stats");
        assert_eq!(stats["activity"]["settings"]["stats_seconds"],6);
        assert_eq!(stats["round_results"]["teams"][0]["name"],"Alpha");
        assert_eq!(stats["round_results"]["teams"][0]["score"],10);
        assert_eq!(stats["round_results"]["teams"][0]["total_score"],30);
        assert_eq!(stats["round_results"]["players"][0]["score"],10);
        assert_eq!(stats["round_results"]["players"][1]["score"],0);
        assert_eq!(stats["public_stats"]["players"][0]["score"],10);
        assert!(stats["public_stats"]["teams"][0]["mean_seconds"].is_number());
        assert_eq!(read(1).2["round_results"],stats["round_results"]);
        let screen=public().2;
        assert!(screen["round_results"].get("players").is_none());
        assert!(screen["round_results"].get("player_unit").is_none());
        assert!(screen.get("players").is_none());
        assert!(screen.get("answer").is_none());
        assert!(screen["question"].is_null());
        assert_eq!(control(0,"back",&revision()).0,409);
        assert_eq!(control(0,"pause",&revision()).2["paused"],true);
        assert_eq!(control(0,"resume",&revision()).2["paused"],false);
        let mut listen=config().connect(postgres::NoTls).unwrap();let mut writer=config().connect(postgres::NoTls).unwrap();
        let mut worker=Worker::attach(&mut listen,&mut writer).unwrap();
        let advance=|db:&mut postgres::Client,worker:&mut Worker<'_>,want:Step|{
            db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
            let started=Instant::now();
            loop{assert!(started.elapsed()<Duration::from_secs(3),"missing {want:?}");if worker.step(Duration::from_millis(50)).unwrap()==want{break;}}
        };
        advance(&mut db,&mut worker,Step::Activity);
        let inter=read(0).2;
        assert_eq!(inter["activity"]["type"],"break");
        assert_eq!(inter["activity"]["title"],"Break card");
        assert!(inter["round_results"].is_null());
        assert!(inter["question"].is_null());
        let rev=revision();
        assert_eq!(control(1,"finish",&rev).0,403);
        assert_eq!(control(0,"back",&rev).0,409);
        // A passive transition cannot share the previous card's revision.
        advance(&mut db,&mut worker,Step::Activity);
        assert_eq!(control(0,"next",&rev).0,409);
        let standings=read(0).2;
        assert_eq!(standings["activity"]["type"],"team_stats");
        // Missing successor must park the current card, never replay the break.
        db.execute("DELETE FROM qwiz_round_stand.ordinary_cards WHERE room=$1::text::uuid AND card=3",&[&room]).unwrap();
        let stable=revision();
        assert_eq!(control(0,"next",&stable).0,409);
        assert_eq!(revision(),stable);
        assert_eq!(read(0).2["activity"]["type"],"team_stats");
        db.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index,stats_seconds,lead_seconds) VALUES($1::text::uuid,3,\'round\',\'Second round\',1,1,9,3)",&[&room]).unwrap();
        assert_eq!(standings["public_stats"]["players"][0]["score"],10);
        assert!(public().2.get("players").is_none());
        advance(&mut db,&mut worker,Step::RoundIntro);
        let intro=read(0).2;
        assert_eq!(intro["phase"],"countdown");
        assert_eq!(intro["index"],1);
        assert_eq!(intro["duration"],3);
        assert_eq!(intro["activity"]["title"],"Second round");
        assert!(intro["round_results"].is_null());
        assert!(public().2["question"].get("options").is_none());
        advance(&mut db,&mut worker,Step::NextQuestion);
        let state=read(1).2;
        let generation=state["question_generation"].as_str().unwrap();
        assert_ne!(generation,"first-visit");
        assert_eq!(answer(1,"first-visit",0,1).0,409);
        assert_eq!(answer(1,generation,1,0).0,200);
        assert_eq!(read(0).2["phase"],"question");
        assert_eq!(control(0,"pause",&revision()).2["paused"],true);
        let rev=revision();
        let barrier=std::sync::Barrier::new(2);
        let outcomes=std::thread::scope(|scope|{
            let a=scope.spawn(||{barrier.wait();control(0,"finish",&rev).0});
            let b=scope.spawn(||{barrier.wait();control(0,"finish",&rev).0});
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert!(outcomes==[200,409]||outcomes==[409,200],"{outcomes:?}");
        let final_state=read(0).2;
        assert_eq!(final_state["phase"],"finished");
        assert_eq!(final_state["paused"],false);
        assert!(final_state["ends_at"].is_null());
        assert_eq!(final_state["activity"]["title"],"Final screen");
        assert_eq!(final_state["public_stats"]["teams"][0]["score"],50);
        assert_eq!(final_state["public_stats"]["players"][0]["score"],20);
        assert_eq!(final_state["public_stats"]["question_stats"][1]["unanswered"],1);
        let screen=public().2;
        assert_eq!(screen["question_stats"][1]["correct_rate"],50.0);
        assert!(screen.get("players").is_none());
        assert_eq!(read(2).2["phase"],"finished");
        assert_ne!(answer(2,generation,1,0).0,200);
        assert_eq!(control(0,"finish",&rev).0,409);
        let counts=db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=r.id ORDER BY id),(SELECT count(*) FROM qwiz_round_stand.answers WHERE room=r.id),(SELECT count(*) FROM qwiz_round_stand.ordinary_round_results WHERE room=r.id),(SELECT count(*) FROM qwiz_round_stand.ordinary_final_results WHERE room=r.id),(SELECT count(*) FROM qwiz_round_stand.ordinary_runs WHERE room=r.id AND closed_us IS NOT NULL),(SELECT count(*) FROM qwiz_round_stand.ordinary_activity WHERE room=r.id) FROM qwiz_round_stand.rooms r WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(counts.get::<_,Vec<i32>>(0),vec![40,50]);
        assert_eq!(counts.get::<_,i64>(1),3);assert_eq!(counts.get::<_,i64>(2),1);assert_eq!(counts.get::<_,i64>(3),1);
        assert_eq!(counts.get::<_,i64>(4),2);assert_eq!(counts.get::<_,i64>(5),0);
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn secret_code_lifecycle_settlement_is_atomic_and_bonus_is_not_skipped() {
    secret_lifecycle(None).await;
    secret_lifecycle(Some("headstart")).await;
    secret_lifecycle(Some("teamwork")).await;
    secret_lifecycle(Some("momentum")).await;
    secret_lifecycle(Some("resource_intercept")).await;
    secret_lifecycle(Some("timeout")).await;
    secret_lifecycle(Some("tie")).await;
    secret_lifecycle(Some("no_target")).await;
    secret_lifecycle(Some("time_fog")).await;
    secret_lifecycle(Some("blind_zone")).await;
}
async fn secret_lifecycle(bonus:Option<&'static str>) {
    let eligible_bonus=bonus.is_some();
    let timed=matches!(bonus,Some("time_fog"|"blind_zone"));
    let total=if timed{6_i32}else{2_i32};
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1100);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=3u32).map(|i|(run_sid(stamp,1100+i),run_sid(stamp,1200+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let q0=json!({"kind":"single","prompt":"First card","options":["A","B"],"correct":1,"round_index":0});
        let q1=json!({"kind":"single","prompt":"Second card","options":["C","D","E"],"correct":0,"duration":31,"round_index":2});
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'question','first-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$2)",&[&r,&q0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Stats fixture',$4,$3,true)",&[&r,&c,&ids[0].0,&total]).unwrap();
        for (team,score,name) in [(1_i64,20_i32,"Alpha"),(2,50,"Beta")] {
            tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,$2,$3)",&[&r,&team,&score]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&name]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&team,&name]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[team as usize].0,&team]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        let mut deck=vec![q0,q1];
        if timed {
            deck.push(json!({"kind":"text","prompt":"Unrestricted text","solution":{"answer":"ok"},"duration":30,"round_index":2}));
            for i in 3..6 {
                deck.push(json!({"kind":"single","prompt":format!("Follow-up {i}"),"options":["C","D","E"],"correct":0,"duration":30,"round_index":2}));
            }
        }
        for(i,q)in deck.iter().enumerate(){
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,$2,$3)",&[&r,&(i as i32),q]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index,stats_seconds,lead_seconds) VALUES($1::text::uuid,0,'round','First round',0,0,6,5),($1::text::uuid,1,'secret','Secret Code',NULL,NULL,7,5),($1::text::uuid,2,'round','Second round',1,$2,9,3),($1::text::uuid,3,'finale','Final screen',NULL,NULL,7,5)",&[&r,&(total-1)]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.secret_config(room,card,template,level,code,choices,answer_seconds,rating_points,bonus_lead) VALUES($1::text::uuid,1,'Fixture code',1,ARRAY['red','blue','red','green'],ARRAY['red','blue','green'],30,10,$2)",&[&r,&if eligible_bonus{0_i32}else{15_i32}]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_wallets VALUES($1::text::uuid,1,995)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds) SELECT id,0,generation,deadline_us-60000000,60 FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_run_members SELECT room,0,id,team FROM qwiz_round_stand.players WHERE room=$1::text::uuid",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        use qwiz_core::ordinary_clock::{Step,Worker};
        let read=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let revision=||read(0).2["control_revision"].as_str().unwrap().to_owned();
        let control=|i:usize,action:&str,rev:&str|rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[i]),&[],json!({"p_room":room,"p_action":action,"p_revision":rev}));
        let answer=|i:usize,generation:&str,index:i32,choice:i32|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"index":choice,"expected_question_generation":generation,"expected_question_index":index}}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        assert_eq!(answer(1,"first-visit",0,1).0,200);
        assert_eq!(answer(2,"first-visit",0,0).0,200);
        assert_eq!(read(0).2["phase"],"result");
        let secret=|i:Option<usize>|rpc_wire(addr,"qwiz_secret_code_state",i.map(|i|tokens[i].as_str()),&[],json!({"p_code":code}));
        let arcade=|i:Option<usize>|rpc_wire(addr,"qwiz_party_arcade_read",i.map(|i|tokens[i].as_str()),&[],json!({"p_code":code}));
        let submit=|i:Option<usize>,v:serde_json::Value|rpc_wire(addr,"qwiz_secret_code_submit",i.map(|i|tokens[i].as_str()),&[],json!({"p_room":room,"p_answer":v}));
        let next=||control(0,"next",&revision());
        assert_eq!(next().0,200); // round stats
        assert_eq!(next().0,200); // rules intro
        assert_eq!(read(0).2["activity"]["type"],"card_intro");
        assert_eq!(secret(Some(1)).2["phase"],"ready");
        assert!(secret(None).2["solution"].is_null());
        assert_eq!(next().0,200); // playing
        assert_eq!(read(0).2["activity"]["settings"]["arcade_mode"],"sequence_memory");
        let correct=json!(["red","blue","red","green"]);
        assert_ne!(submit(Some(1),correct.clone()).0,200);
        assert!(secret(Some(1)).2["solution"].is_null());
        assert_eq!(submit(None,correct.clone()).0,401);
        // Set synthetic elapsed time without sleeping; no live DB.
        db.execute("UPDATE qwiz_round_stand.secret_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-22000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(secret(Some(1)).2["phase"],"answer");
        assert!(secret(None).2["solution"].is_null());
        assert!(arcade(None).2["mine"].is_null());
        assert_eq!(submit(Some(1),json!(["red","unknown","red","green"])).0,400);
        let barrier=std::sync::Barrier::new(2);
        let results=std::thread::scope(|s|{
            let a=s.spawn(||{barrier.wait();submit(Some(1),correct.clone())});
            let b=s.spawn(||{barrier.wait();submit(Some(1),correct.clone())});
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert!(results.iter().all(|r|r.0==200));
        assert_eq!(results.iter().filter(|r|r.2["already_submitted"]==true).count(),1);
        assert!(secret(Some(1)).2["my_points"].is_null());
        assert_eq!(submit(Some(2),json!(["blue","blue","blue","blue"])).0,200);
        // Last eligible answer schedules the shared clock immediately.
        let remaining:i64=db.query_one("SELECT deadline_us-(extract(epoch FROM clock_timestamp())*1000000)::bigint FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get(0);
        assert!(remaining<=0);
        let mut listen=config().connect(postgres::NoTls).unwrap();let mut writer=config().connect(postgres::NoTls).unwrap();
        // Fail one wallet update after ranking/score writes; all must roll back.
        db.batch_execute("ALTER TABLE qwiz_round_stand.rewind_wallets ADD CONSTRAINT secret_test_fail CHECK(credits<1000) NOT VALID").unwrap();
        {
            let mut worker=Worker::attach(&mut listen,&mut writer).unwrap();
            let started=Instant::now();
            loop{assert!(started.elapsed()<Duration::from_secs(3));if worker.step(Duration::from_millis(50)).is_err(){break;}}
        }
        let rollback=db.query_one("SELECT s.stage,t.score,w.credits,(SELECT count(*) FROM qwiz_round_stand.secret_awards z WHERE z.room=s.room) FROM qwiz_round_stand.secret_runs s JOIN qwiz_round_stand.teams t ON t.room=s.room AND t.id=1 JOIN qwiz_round_stand.rewind_wallets w ON w.room=s.room AND w.team=1 WHERE s.room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(rollback.get::<_,String>(0),"playing");assert_eq!(rollback.get::<_,i32>(1),30);assert_eq!(rollback.get::<_,i32>(2),995);assert_eq!(rollback.get::<_,i64>(3),0);
        db.batch_execute("ALTER TABLE qwiz_round_stand.rewind_wallets DROP CONSTRAINT secret_test_fail").unwrap();
        let mut worker=Worker::attach(&mut listen,&mut writer).unwrap();
        let started=Instant::now();
        loop{assert!(started.elapsed()<Duration::from_secs(3));if worker.step(Duration::from_millis(50)).unwrap()==Step::Activity{break;}}
        let state=arcade(Some(1)).2;
        assert_eq!(state["secret_code"]["phase"],"result");
        assert_eq!(state["secret_code"]["my_points"],10);
        assert_eq!(state["secret_code"]["solution"],correct);
        assert_eq!(state["teams"][0]["points"],10.0);
        assert_eq!(state["mine"]["credits"],1000);
        assert_eq!(state["bonus_pending"],eligible_bonus);
        assert!(arcade(None).2["secret_code"]["my_points"].is_null());
        let mut rev=revision();
        let scores=|db:&mut postgres::Client|{
            let r=db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id),ARRAY(SELECT credits FROM qwiz_round_stand.rewind_wallets WHERE room=$1::text::uuid ORDER BY team),(SELECT count(*) FROM qwiz_round_stand.secret_awards WHERE room=$1::text::uuid),(SELECT count(*) FROM qwiz_round_stand.secret_answers WHERE room=$1::text::uuid)",&[&room]).unwrap();
            (r.get::<_,Vec<i32>>(0),r.get::<_,Vec<i32>>(1),r.get::<_,i64>(2),r.get::<_,i64>(3))
        };
        assert_eq!(scores(&mut db),(vec![40,50],vec![1000,5],3,2));
        if eligible_bonus{
            let vote=|i:usize,choice:&str|rpc_wire(addr,"qwiz_vote_boost",Some(&tokens[i]),&[],json!({"p_room":room,"p_choice":choice}));
            assert_eq!(control(0,"next",&rev).0,409);
            let initial=arcade(Some(1)).2["vote"].clone();
            assert_eq!(initial["stage"],"strategy");
            assert_eq!(initial["can_vote"],true);
            assert_eq!(initial["counts"],json!({}));
            assert!(initial["my_choice"].is_null());
            assert_ne!(initial["vote_ends_at"],initial["full_vote_ends_at"]);
            let loser=arcade(Some(2)).2["vote"].clone();
            assert_eq!(loser["can_vote"],false);
            assert!(loser["my_choice"].is_null());
            let public=arcade(None).2["vote"].clone();
            assert_eq!(public["can_vote"],false);
            assert!(public["my_choice"].is_null());
            assert_eq!(public["winner_team"],initial["winner_team"]);
            assert_eq!(vote(2,"support").0,403);
            assert_eq!(vote(1,"headstart").0,400);
            if bonus==Some("tie"){
                // Synthetic second frozen voter, inserted after settlement to
                // isolate the resolution contract from ranking and rewards.
                db.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,3,1,true)",&[&room]).unwrap();
                db.execute("INSERT INTO qwiz_round_stand.secret_members(room,card,player,team) VALUES($1::text::uuid,1,3,1)",&[&room]).unwrap();
                assert_eq!(vote(1,"support").0,200);
                db.execute("INSERT INTO qwiz_round_stand.secret_ballots VALUES($1::text::uuid,1,3,'strategy','sabotage')",&[&room]).unwrap();
                assert_eq!(next().0,200);
                assert!(db.query_one("SELECT choice IS NULL AND target_team IS NULL AND target_round IS NULL FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,bool>(0));
                db.execute("DELETE FROM qwiz_round_stand.secret_ballots WHERE room=$1::text::uuid AND player=3",&[&room]).unwrap();
                db.execute("DELETE FROM qwiz_round_stand.secret_members WHERE room=$1::text::uuid AND player=3",&[&room]).unwrap();
                db.execute("DELETE FROM qwiz_round_stand.players WHERE room=$1::text::uuid AND id=3",&[&room]).unwrap();
            }else if bonus==Some("no_target"){
                // A sabotage ballot may have been valid when cast; if its
                // ranked recipient is absent, resolve an explicit no-op.
                assert_eq!(vote(1,"sabotage").0,200);
                assert_eq!(vote(1,"resource_intercept").0,200);
                db.execute("UPDATE qwiz_round_stand.secret_runs SET ranking=jsonb_build_array(ranking->0) WHERE room=$1::text::uuid",&[&room]).unwrap();
                assert_eq!(next().0,200);
                assert!(db.query_one("SELECT choice IS NULL AND target_team IS NULL AND target_round IS NULL FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,bool>(0));
            }else if bonus==Some("timeout"){
                assert_eq!(vote(1,"support").0,200);
                // Expire the shared window without an option majority.
                db.execute("UPDATE qwiz_round_stand.secret_runs SET awarded_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-61000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
                assert_ne!(vote(1,"headstart").0,200);
                assert_eq!(next().0,200);
                let receipt=db.query_one("SELECT choice,target_team,target_round FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap();
                assert_eq!(receipt.get::<_,Option<String>>(0),None);
                assert_eq!(receipt.get::<_,Option<i64>>(1),None);
                assert_eq!(receipt.get::<_,Option<i32>>(2),None);
                assert_eq!(scores(&mut db),(vec![40,50],vec![1000,5],3,2));
            }else{
            let selected=bonus.unwrap();
            let strategy=if matches!(selected,"headstart"|"teamwork"|"momentum"){"support"}else{"sabotage"};
            assert_eq!(vote(1,strategy).2["stage"],"strategy");
            let option=arcade(Some(1)).2["vote"].clone();
            assert_eq!(option["stage"],"option");
            assert_eq!(option["strategy"],strategy);
            assert_eq!(option["counts"],json!({}));
            assert!(option["my_choice"].is_null());
            assert_eq!(option["vote_ends_at"],option["full_vote_ends_at"]);
            assert_eq!(vote(1,if strategy=="support"{"time_fog"}else{"headstart"}).0,400);
            assert_eq!(vote(1,selected).2["stage"],"option");
            let completed=arcade(Some(1)).2["vote"].clone();
            assert_eq!(completed["my_choice"],selected);
            assert_eq!(completed["counts"][selected],1);
            assert_eq!(completed["can_vote"],false);
            let public=arcade(None).2["vote"].clone();
            assert_eq!(public["counts"],completed["counts"]);
            assert!(public["my_choice"].is_null());
            assert_ne!(vote(1,selected).0,200);
            assert_eq!(next().0,200); // resolve completed vote; persist unique decision
            assert_eq!(db.query_one("SELECT choice FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,String>(0),selected);
            assert_eq!(scores(&mut db),(vec![40,50],vec![1000,5],3,2));
            }
            rev=revision();
        }
        let barrier=std::sync::Barrier::new(2);
        let outcomes=std::thread::scope(|s|{
            let a=s.spawn(||{barrier.wait();control(0,"next",&rev).0});
            let b=s.spawn(||{barrier.wait();control(0,"next",&rev).0});
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert!(outcomes==[200,409]||outcomes==[409,200],"{outcomes:?}");
        assert_eq!(read(0).2["phase"],"countdown");
        assert_eq!(read(0).2["index"],1);
        assert_ne!(submit(Some(1),correct.clone()).0,200);
        assert_eq!(scores(&mut db),(vec![40,50],vec![1000,5],3,2));
        if timed {
            // Force a failure at projection, after recording the award and opening
            // the run. The transaction must roll back every one of those writes.
            db.batch_execute("ALTER TABLE qwiz_round_stand.ordinary_run_members ADD CONSTRAINT timed_projection_fail CHECK(penalty_remaining IS NULL) NOT VALID").unwrap();
            assert_ne!(next().0,200);
            assert_eq!(read(0).2["phase"],"countdown");
            let failed=db.query_one("SELECT applied,first_question,penalty_seed IS NULL,(SELECT count(*) FROM qwiz_round_stand.ordinary_runs v WHERE v.room=d.room AND v.question_index=1) FROM qwiz_round_stand.secret_boost_decisions d WHERE d.room=$1::text::uuid",&[&room]).unwrap();
            assert!(!failed.get::<_,bool>(0));assert_eq!(failed.get::<_,Option<i32>>(1),None);assert!(failed.get::<_,bool>(2));assert_eq!(failed.get::<_,i64>(3),0);
            db.batch_execute("ALTER TABLE qwiz_round_stand.ordinary_run_members DROP CONSTRAINT timed_projection_fail").unwrap();
        }
        if bonus==Some("resource_intercept") {
            // Fail the second score update, after the target was debited.
            // Both score writes and the receipt must roll back.
            db.batch_execute("ALTER TABLE qwiz_round_stand.teams ADD CONSTRAINT intercept_test_fail CHECK(id<>1 OR score<>45) NOT VALID").unwrap();
            assert_ne!(next().0,200);
            assert_eq!(scores(&mut db),(vec![40,50],vec![1000,5],3,2));
            assert_eq!(read(0).2["phase"],"countdown");
            assert!(!db.query_one("SELECT applied FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,bool>(0));
            db.batch_execute("ALTER TABLE qwiz_round_stand.teams DROP CONSTRAINT intercept_test_fail").unwrap();
        }
        assert_eq!(next().0,200);
        let (winner_base,rival_base)=match bonus{
            Some("headstart")=>(52,50),
            Some("teamwork")=>(43,50),
            Some("momentum")=>(46,50),
            Some("resource_intercept")=>(45,45),
            _=>(40,50),
        };
        assert_eq!(scores(&mut db),(vec![winner_base,rival_base],vec![1000,5],3,2));
        if eligible_bonus && !matches!(bonus,Some("timeout"|"tie"|"no_target")) {
            assert!(db.query_one("SELECT applied FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,bool>(0));
            assert_ne!(control(0,"next",&rev).0,200);
            assert_eq!(scores(&mut db),(vec![winner_base,rival_base],vec![1000,5],3,2));
        }
        let generation=read(1).2["question_generation"].as_str().unwrap().to_owned();
        let mut rival_score=rival_base+10;
        if matches!(bonus,Some("time_fog"|"blind_zone")){
            let target=read(2).2;
            assert_eq!(target["penalty"]["kind"],bonus.unwrap());
            assert_eq!(target["penalty"]["remaining"],3);
            assert!(read(1).2.get("penalty").is_none());
            assert!(read(0).2.get("penalty").is_none());
            assert!(public().2.get("penalty").is_none());
            let receipt=db.query_one("SELECT applied,first_question,penalty_seed IS NOT NULL FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap();
            assert!(receipt.get::<_,bool>(0));
            assert_eq!(receipt.get::<_,i32>(1),1);
            assert!(receipt.get::<_,bool>(2));
            if bonus==Some("time_fog"){
                assert_eq!(target["penalty"]["cut_seconds"],7.75);
                assert_eq!(target["duration"],23.25);
                assert_eq!(read(1).2["duration"],31);
                db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+7000000 WHERE id=$1::text::uuid",&[&room]).unwrap();
                assert_eq!(answer(2,&generation,1,0).2["error"],"time_fog_expired");
                assert_eq!(answer(1,&generation,1,0).0,200);
                assert_eq!(read(0).2["phase"],"result");
                rival_score=50;
            }else{
                let allowed=target["penalty"]["allowed_indices"].as_array().unwrap();
                assert_eq!(allowed.len(),2);
                assert_eq!(read(2).2["penalty"],target["penalty"]);
                let forbidden=(0..3).find(|i|!allowed.contains(&json!(i))).unwrap();
                assert_eq!(answer(2,&generation,1,forbidden).0,400);
                let chosen=allowed[0].as_i64().unwrap() as i32;
                assert_eq!(answer(2,&generation,1,chosen).0,200);
                assert_eq!(answer(1,&generation,1,0).0,200);
                rival_score=if chosen==0{60}else{50};
            }
        }else{
            assert_eq!(answer(1,&generation,1,0).0,200);
            assert_eq!(answer(2,&generation,1,0).0,200);
        }
        let mut winner_score=winner_base+10;
        if timed {
            let seed:String=db.query_one("SELECT penalty_seed::text FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap().get(0);
            let old_projection=db.query_one("SELECT cut_micros,blind_indices,penalty_remaining FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1 AND team=2",&[&room]).unwrap();
            let projection=|r:&postgres::Row|(r.get::<_,Option<i64>>(0),r.get::<_,Option<Vec<i32>>>(1),r.get::<_,Option<i32>>(2));
            assert_eq!(next().0,200); // second question
            assert_eq!(read(0).2["index"],2);
            assert_eq!(control(0,"back",&revision()).0,200);
            assert_eq!(read(0).2["index"],1);
            assert_eq!(read(0).2["phase"],"countdown");
            assert_eq!(scores(&mut db),(vec![40,50],vec![1000,5],3,2));
            assert_eq!(next().0,200);
            let reopened=read(2).2;
            let new_generation=reopened["question_generation"].as_str().unwrap();
            assert_ne!(new_generation,generation);
            assert_eq!(answer(2,&generation,1,0).0,409);
            let new_projection=db.query_one("SELECT cut_micros,blind_indices,penalty_remaining FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1 AND team=2",&[&room]).unwrap();
            assert_eq!(projection(&old_projection),projection(&new_projection));
            assert_eq!(db.query_one("SELECT penalty_seed::text FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,String>(0),seed);
            assert_eq!(control(0,"pause",&revision()).0,200);
            assert_eq!(read(2).2["penalty"],reopened["penalty"]);
            assert_ne!(answer(2,new_generation,1,0).0,200);
            assert_eq!(control(0,"resume",&revision()).0,200);
            assert_eq!(read(2).2["penalty"],reopened["penalty"]);
            let chosen=reopened["penalty"]["allowed_indices"].get(0).and_then(|v|v.as_i64()).unwrap_or(0) as i32;
            assert_eq!(answer(2,new_generation,1,chosen).0,200);
            assert_eq!(answer(1,new_generation,1,0).0,200);
            winner_score=50;rival_score=if chosen==0{60}else{50};
            for idx in 2..6 {
                assert_eq!(next().0,200);
                let target=read(2).2;
                assert_eq!(target["index"],idx);
                let generation=target["question_generation"].as_str().unwrap();
                let remaining=if bonus==Some("time_fog"){match idx{2=>Some(2),3=>Some(1),_=>None}}
                    else{match idx{3=>Some(2),4=>Some(1),_=>None}};
                if let Some(n)=remaining{
                    assert_eq!(target["penalty"]["kind"],bonus.unwrap());
                    assert_eq!(target["penalty"]["remaining"],n);
                }else{assert!(target.get("penalty").is_none());}
                assert!(read(1).2.get("penalty").is_none());
                if idx==2 {
                    for i in [1,2]{
                        assert_eq!(rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"text":"ok","expected_question_generation":generation,"expected_question_index":idx}})).0,200);
                    }
                    rival_score+=10;
                }else if idx==3 && bonus==Some("time_fog") {
                    // Keep the shared deadline ~9s away, but the rival's
                    // personal deadline ~1.5s away. Attach while both are
                    // unanswered so the accepted answer must rearm the timer.
                    db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+9000000 WHERE id=$1::text::uuid",&[&room]).unwrap();
                    let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
                    let mut clock=Worker::attach(&mut l,&mut w).unwrap();
                    for eligible in [false,true]{
                        let mut tx=db.transaction().unwrap();
                        tx.query_one("SELECT id::text FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid FOR UPDATE",&[&room]).unwrap();
                        tx.execute("UPDATE qwiz_round_stand.players SET eligible=$2 WHERE room=$1::text::uuid AND id=1",&[&room,&eligible]).unwrap();
                        tx.commit().unwrap();
                        let started=Instant::now();
                        loop{
                            assert!(started.elapsed()<Duration::from_millis(900),"eligibility wake not received");
                            if clock.step(Duration::from_millis(50)).unwrap()==Step::Wake{break}
                        }
                        assert_eq!(read(0).2["phase"],"question");
                    }
                    assert_eq!(answer(1,generation,idx,0).0,200);
                    assert_eq!(read(0).2["phase"],"question");
                    // Process the committed notification then pause. A
                    // restarted worker must rebuild the effective deadline,
                    // and two workers cannot reveal the same visit twice.
                    clock.step(Duration::ZERO).unwrap();
                    assert_eq!(control(0,"pause",&revision()).0,200);
                    clock.step(Duration::ZERO).unwrap();
                    assert_eq!(read(0).2["paused"],true);
                    assert_ne!(answer(2,generation,idx,0).0,200);
                    drop(clock);
                    assert_eq!(control(0,"resume",&revision()).0,200);
                    let shared:i64=db.query_one("SELECT deadline_us FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get(0);
                    let mut clock=Worker::attach(&mut l,&mut w).unwrap();
                    let mut l2=config().connect(postgres::NoTls).unwrap();let mut w2=config().connect(postgres::NoTls).unwrap();
                    let mut competitor=Worker::attach(&mut l2,&mut w2).unwrap();
                    let started=Instant::now();
                    loop{
                        assert!(started.elapsed()<Duration::from_secs(5),"native fog timer did not wake");
                        clock.step(Duration::from_millis(100)).unwrap();
                        competitor.step(Duration::ZERO).unwrap();
                        if read(0).2["phase"]=="result"{break}
                    }
                    assert_ne!(competitor.step(Duration::ZERO).unwrap(),Step::Revealed);
                    assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.phase_events WHERE room=$1::text::uuid AND question_index=$2 AND generation=$3",&[&room,&idx,&generation]).unwrap().get::<_,i64>(0),1);
                    let closed:i64=db.query_one("SELECT closed_us FROM qwiz_round_stand.ordinary_runs WHERE room=$1::text::uuid AND question_index=$2",&[&room,&idx]).unwrap().get(0);
                    assert!((shared-7500000..shared).contains(&closed));
                    assert_ne!(answer(2,generation,idx,0).0,200);
                }else{
                    let chosen=target["penalty"]["allowed_indices"].get(0).and_then(|v|v.as_i64()).unwrap_or(0) as i32;
                    assert_eq!(answer(2,generation,idx,chosen).0,200);
                    assert_eq!(answer(1,generation,idx,0).0,200);
                    if chosen==0{rival_score+=10;}
                }
                winner_score+=10;
                assert_eq!(read(0).2["phase"],"result");
            }
        }
        assert_eq!(next().0,200); // stats
        assert_eq!(next().0,200); // finale
        assert_eq!(read(0).2["phase"],"finished");
        assert_eq!(scores(&mut db),(vec![winner_score,rival_score],vec![1000,5],3,2));
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[test]
#[ignore = "requires initialized disposable PostgreSQL"]
fn bounded_penalty_query_parity_and_latency() {
    use qwiz_core::penalty::{Applied,Kind,Question,QuizPenalties};
    let mut db=config().connect(postgres::NoTls).unwrap();
    let mut tx=db.transaction().unwrap();
    // Check the SQL partial-index predicate against the native planner,
    // including missing kind, short arrays and non-array options.
    let award=[Applied{card_position:1,first_question:0,kind:Kind::BlindZone{seed:1}}];
    for kind in [None,Some("single"),Some("boolean"),Some("flag"),Some("portrait"),Some("image"),
        Some("audio"),Some("video"),Some("map"),Some("poll"),Some("multi"),Some("text"),
        Some("number"),Some("match"),Some("order"),Some("sequence"),Some("date"),Some("riddle"),Some("blitz")] {
        for options in [Value::Null,json!([]),json!(["a"]),json!(["a","b"]),json!(["a","b","c"]),json!({"0":"a","1":"b"})] {
            let mut q=json!({"options":options});
            if let Some(kind)=kind{q["kind"]=json!(kind);}
            let native=Question::from_fields(kind,q["options"].as_array().map(|a|a.len() as u32),None,None);
            let expected=QuizPenalties::new(&[native]).at(0,&award).is_some();
            let actual:bool=tx.query_one("SELECT qwiz_round_stand.blind_eligible($1::jsonb)",&[&q]).unwrap().get(0);
            assert_eq!(expected,actual,"{q}");
        }
    }
    let room:String=tx.query_one("SELECT gen_random_uuid()::text",&[]).unwrap().get(0);
    tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,question) VALUES($1::text::uuid,'finished','benchmark',0,'{}')",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.rewind_questions SELECT $1::text::uuid,i,jsonb_build_object('kind',CASE WHEN i%5<2 THEN 'text' ELSE 'single' END,'options',jsonb_build_array('A','B','C'),'prompt',repeat(md5(i::text),16),'duration',31) FROM generate_series(0,2999) i",&[&room]).unwrap();
    tx.batch_execute("ANALYZE qwiz_round_stand.rewind_questions").unwrap();
    let old_sql="SELECT question_index,question FROM qwiz_round_stand.rewind_questions WHERE room=$1::text::uuid AND question_index<=$2 ORDER BY question_index";
    let new_sql="SELECT question,ARRAY(SELECT question_index FROM qwiz_round_stand.rewind_questions WHERE room=$1::text::uuid AND question_index<=$2 AND qwiz_round_stand.blind_eligible(question) ORDER BY question_index DESC LIMIT 4) FROM qwiz_round_stand.rewind_questions WHERE room=$1::text::uuid AND question_index=$2";
    let old=tx.prepare(old_sql).unwrap();
    let new=tx.prepare(new_sql).unwrap();
    let index=2999_i32;
    for sql in [old_sql,new_sql] {
        let plan:Value=tx.query_one(&format!("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) {sql}"),&[&room,&index]).unwrap().get(0);
        println!("PENALTY_SQL_PLAN {plan}");
    }
    let mut old_us=Vec::new();let mut new_us=Vec::new();
    for i in 0..65 {
        for bounded in [i%2==0,i%2!=0] {
            let start=Instant::now();
            let rows=tx.query(if bounded{&new}else{&old},&[&room,&index]).unwrap();
            let us=start.elapsed().as_micros();
            if bounded {
                assert_eq!(rows.len(),1);
                assert_eq!(rows[0].get::<_,Vec<i32>>(1),vec![2999,2998,2997,2994]);
                if i>=5{new_us.push(us);}
            }else{
                assert_eq!(rows.len(),3000);
                if i>=5{old_us.push(us);}
            }
        }
    }
    old_us.sort_unstable();new_us.sort_unstable();
    println!("PENALTY_SQL_BENCH samples=60 deck=3000 old_p50_us={} old_p95_us={} new_p50_us={} new_p95_us={}",
        old_us[29],old_us[56],new_us[29],new_us[56]);
    tx.rollback().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn blitz_votes_and_captain_decisions_are_generation_scoped_and_serialized() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1400);
    let roles:Vec<_>=(1..=4u32).map(|i|(run_sid(stamp,1400+i),run_sid(stamp,1500+i))).collect();
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let (r,ids,c)=(room.clone(),roles.clone(),code.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        for(sub,sid)in &ids{tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'intermission','blitz-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,'{}')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Blitz test',1,$3,true)",&[&r,&c,&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title) VALUES($1::text::uuid,1,'blitz','Blitz fixture')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_activity VALUES($1::text::uuid,1,'blitz')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,1,20),($1::text::uuid,2,30)",&[&r]).unwrap();
        for team in 1..=2_i64{
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&format!("Team {team}")]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.blitz_runs(room,card,generation,started_us,duration_seconds,prompt,options,option_order,correct) VALUES($1::text::uuid,1,'blitz-visit',(extract(epoch FROM clock_timestamp())*1000000)::bigint+1000000,60,'Private fixture',ARRAY['A','B','C','D'],ARRAY[2,0,3,1],0)",&[&r]).unwrap();
        for i in 1..=3_i64 {
            let team=if i<3{1_i64}else{2_i64};
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",&[&r,&i,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname) VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&i,&format!("Player {i}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[(i-1) as usize].0,&i]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.blitz_members VALUES($1::text::uuid,1,$2,$3,$4)",&[&r,&i,&team,&(i!=2)]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let vote=|i:Option<usize>,choice:i32,phase:&str|rpc_wire(addr,"qwiz_consensus_vote",i.map(|j|tokens[j].as_str()),&[],json!({"p_room":room,"p_choice":choice,"p_phase":phase}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        let read=|i:Option<usize>|rpc_wire(addr,"qwiz_party_arcade_read",i.map(|j|tokens[j].as_str()),&[],json!({"p_code":code}));
        assert_eq!(read(None).0,200);
        assert_eq!(read(None).2["consensus"]["stage"],"reading");
        assert!(read(None).2["question"].is_null());
        assert_eq!(vote(None,0,"vote").0,401);
        assert_eq!(vote(Some(3),0,"vote").0,403);
        assert_eq!(vote(Some(0),4,"vote").0,400);
        assert_eq!(vote(Some(0),0,"other").0,400);
        assert_eq!(vote(Some(0),0,"vote").0,409);
        db.execute("UPDATE qwiz_round_stand.blitz_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-4000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
        let q=read(None).2["question"].clone();
        assert_eq!(q["options"],json!(["C","A","D","B"]));
        assert!(q["correct"].is_null());
        assert!(q["explanation"].is_null());
        assert_eq!(vote(Some(0),0,"final").0,409);
        assert_eq!(vote(Some(0),0,"vote").0,200);
        assert_eq!(vote(Some(0),1,"vote").0,200);
        let barrier=std::sync::Barrier::new(2);
        let outcomes=std::thread::scope(|s|{
            let a=s.spawn(||{barrier.wait();vote(Some(1),1,"vote").0});
            let b=s.spawn(||{barrier.wait();vote(Some(2),2,"vote").0});
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert_eq!(outcomes,[200,200]);
        let one=read(Some(0)).2;let two=read(Some(2)).2;
        assert_eq!(one["consensus"]["stage"],"captain");
        assert_eq!(one["consensus"]["my_choice"],1);
        assert_eq!(one["consensus"]["my_team_votes"],json!([{"choice":1,"votes":2}]));
        assert_eq!(two["consensus"]["my_team_votes"],json!([{"choice":2,"votes":1}]));
        assert_eq!(one["consensus"]["captain"],true);
        assert_eq!(read(Some(1)).2["consensus"]["captain"],false);
        for observer in [None,Some(3)]{
            let state=read(observer).2;
            assert!(state["consensus"]["my_team_votes"].is_null());
            assert!(state["consensus"]["my_choice"].is_null());
            assert!(state["consensus"]["final_choice"].is_null());
            assert!(state["question"]["correct"].is_null());
            assert_eq!(state["consensus"]["team_progress"][0]["votes"],2);
        }
        assert_eq!(read(Some(0)).2["consensus"]["my_choice"],1);
        assert_eq!(vote(Some(1),0,"vote").0,409);
        assert_eq!(vote(Some(1),0,"final").0,403);
        assert_eq!(vote(Some(0),3,"final").2,json!({"ok":true,"phase":"final","choice":3}));
        assert_eq!(vote(Some(0),2,"final").0,200);
        assert_eq!(vote(Some(2),1,"final").0,200);
        assert_eq!(read(Some(0)).2["consensus"]["final_choice"],2);
        assert_eq!(read(Some(2)).2["consensus"]["final_choice"],1);
        assert!(read(None).2["consensus"]["final_choice"].is_null());
        assert!(read(Some(0)).2["consensus"]["team_decision"].is_null());
        let saved=db.query_one("SELECT ARRAY(SELECT choice FROM qwiz_round_stand.blitz_votes WHERE room=$1::text::uuid ORDER BY player),ARRAY(SELECT choice FROM qwiz_round_stand.blitz_decisions WHERE room=$1::text::uuid ORDER BY team),ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id)",&[&room]).unwrap();
        assert_eq!(saved.get::<_,Vec<i32>>(0),vec![1,1,2]);
        assert_eq!(saved.get::<_,Vec<i32>>(1),vec![2,1]);
        assert_eq!(saved.get::<_,Vec<i32>>(2),vec![20,30]);
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(vote(Some(0),0,"final").0,409);
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=false,generation='other-visit' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(vote(Some(0),0,"final").0,403);
        db.execute("UPDATE qwiz_round_stand.rooms SET generation='blitz-visit' WHERE id=$1::text::uuid",&[&room]).unwrap();
        db.execute("UPDATE qwiz_round_stand.blitz_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-61000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(vote(Some(0),0,"final").0,409);
        let finished=read(Some(0)).2;
        assert_eq!(finished["consensus"]["stage"],"completed");
        assert_eq!(finished["question"]["correct"],1);
        assert_eq!(finished["consensus"]["team_decision"],2);
        assert_eq!(read(Some(2)).2["consensus"]["team_decision"],1);
        assert!(read(None).2["consensus"]["team_decision"].is_null());
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(read(None).0,403);
        let saved:Vec<i32>=db.query_one("SELECT ARRAY(SELECT choice FROM qwiz_round_stand.blitz_decisions WHERE room=$1::text::uuid ORDER BY team)",&[&room]).unwrap().get(0);
        assert_eq!(saved,vec![2,1]);
        db.execute("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid",&[&room]).unwrap();
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn blitz_timeline_starts_once_and_freezes_configured_captain() {
    blitz_timeline(None).await;
    blitz_timeline(Some("headstart")).await;
    blitz_timeline(Some("time_fog")).await;
    for effect in ["teamwork","momentum","resource_intercept","blind_zone","manual","timeout"] {
        blitz_timeline(Some(effect)).await;
    }
}
async fn blitz_timeline(effect:Option<&'static str>) {
    let bonus=effect.is_some();
    use qwiz_core::ordinary_clock::{Step,Worker};
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1600);let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=4u32).map(|i|(run_sid(stamp,1600+i),run_sid(stamp,1700+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        let q=json!({"kind":"single","prompt":"Ordinary","options":["A","B"],"correct":0,"round_index":0});
        for(sub,sid)in &ids{tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'result','ordinary-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+8000000,$2)",&[&r,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Blitz timeline',$4,$3,true)",&[&r,&c,&ids[3].0,&if bonus{2_i32}else{1}]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,0,$2)",&[&r,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index) VALUES($1::text::uuid,0,'round','Ordinary',0,0),($1::text::uuid,1,'blitz','Blitz',NULL,NULL),($1::text::uuid,2,'finale','Final',NULL,NULL)",&[&r]).unwrap();
        if bonus{
            tx.execute("DELETE FROM qwiz_round_stand.ordinary_cards WHERE room=$1::text::uuid AND card=2",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index) VALUES($1::text::uuid,2,'round','Next round',1,1),($1::text::uuid,3,'finale','Final',NULL,NULL)",&[&r]).unwrap();
            let q1=json!({"kind":"single","prompt":"Next ordinary","options":["A","B","C"],"correct":0,"duration":31,"round_index":2});
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,1,$2)",&[&r,&q1]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds,closed_us) VALUES($1::text::uuid,0,'ordinary-visit',0,30,30000000)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.blitz_config(room,card,duration_seconds,prompt,options,option_order,correct,rating_points,adaptive,bonus_min_points) VALUES($1::text::uuid,1,60,'Prepared',ARRAY['A','B','C','D'],ARRAY[1,0,3,2],0,7,true,$2)",&[&r,&if bonus{1_i32}else{11}]).unwrap();
        for team in 1..=2_i64{
            tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,$2,0)",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&format!("Team {team}")]).unwrap();
        }
        for i in 1..=3_i64{
            let team=if i<3{1_i64}else{2_i64};
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",&[&r,&i,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname,joined_us) VALUES($1::text::uuid,$2,gen_random_uuid(),$3,$2)",&[&r,&i,&format!("Player {i}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[(i-1) as usize].0,&i]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.blitz_captains VALUES($1::text::uuid,1,2)",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let read=||rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[3]),&[],json!({"p_code":code})).2;
        let next=||rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"next","p_revision":read()["control_revision"]}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        assert_eq!(next().0,200); // ordinary round statistics
        assert_eq!(next().0,200); // Blitz intro
        let intro=read();
        assert_eq!(intro["activity"]["type"],"card_intro");
        assert_eq!(intro["activity"]["settings"]["queued_settings"]["arcade_mode"],"blitz");
        assert_eq!(intro["activity"]["settings"]["lead_seconds"],10);
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.blitz_runs WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),0);
        db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
        let mut clock=Worker::attach(&mut l,&mut w).unwrap();
        let start=Instant::now();
        loop{assert!(start.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).unwrap()==Step::Activity{break}}
        let active=read();
        assert_eq!(active["activity"]["type"],"round");
        assert_eq!(active["activity"]["settings"]["arcade_mode"],"blitz");
        let row=db.query_one("SELECT b.generation=r.generation,r.deadline_us-b.started_us,ARRAY(SELECT player FROM qwiz_round_stand.blitz_members WHERE room=b.room AND captain ORDER BY team),(SELECT count(*) FROM qwiz_round_stand.blitz_members WHERE room=b.room) FROM qwiz_round_stand.blitz_runs b JOIN qwiz_round_stand.rooms r ON r.id=b.room WHERE b.room=$1::text::uuid",&[&room]).unwrap();
        assert!(row.get::<_,bool>(0));assert_eq!(row.get::<_,i64>(1),60_000_000);
        assert_eq!(row.get::<_,Vec<i64>>(2),vec![2,3]);assert_eq!(row.get::<_,i64>(3),3);
        assert_ne!(next().0,200); // no early settlement before the deadline
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.blitz_runs WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),1);
        drop(clock);
        db.execute("UPDATE qwiz_round_stand.blitz_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-4000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
        let vote=|i:usize,choice:i32,phase:&str|rpc_wire(addr,"qwiz_consensus_vote",Some(&tokens[i]),&[],json!({"p_room":room,"p_choice":choice,"p_phase":phase}));
        assert_eq!(vote(0,0,"vote").0,200);
        assert_eq!(vote(1,1,"vote").0,200);
        assert_eq!(vote(2,1,"vote").0,200);
        assert_eq!(vote(1,1,"final").0,200);
        // Team 2 uses majority fallback; adaptive support 1/1 beats 1/2.
        db.execute("UPDATE qwiz_round_stand.blitz_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-61000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
        db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        db.batch_execute("ALTER TABLE qwiz_round_stand.rewind_wallets ADD CONSTRAINT blitz_test_fail CHECK(credits<>37) NOT VALID").unwrap();
        {
            let mut clock=Worker::attach(&mut l,&mut w).unwrap();
            let started=Instant::now();loop{assert!(started.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).is_err(){break}}
        }
        let before=db.query_one("SELECT awarded_us IS NULL,(SELECT sum(score)::bigint FROM qwiz_round_stand.teams WHERE room=b.room),(SELECT count(*) FROM qwiz_round_stand.blitz_results WHERE room=b.room),(SELECT count(*) FROM qwiz_round_stand.blitz_awards WHERE room=b.room) FROM qwiz_round_stand.blitz_runs b WHERE b.room=$1::text::uuid",&[&room]).unwrap();
        assert!(before.get::<_,bool>(0));assert_eq!(before.get::<_,i64>(1),0);assert_eq!(before.get::<_,i64>(2),0);assert_eq!(before.get::<_,i64>(3),0);
        db.batch_execute("ALTER TABLE qwiz_round_stand.rewind_wallets DROP CONSTRAINT blitz_test_fail").unwrap();
        let mut clock=Worker::attach(&mut l,&mut w).unwrap();
        let start=Instant::now();loop{assert!(start.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).unwrap()==Step::Activity{break}}
        let after=db.query_one("SELECT winner,bonus_pending,ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=b.room ORDER BY id),ARRAY(SELECT credits FROM qwiz_round_stand.rewind_wallets WHERE room=b.room ORDER BY team),(SELECT count(*) FROM qwiz_round_stand.blitz_results WHERE room=b.room) FROM qwiz_round_stand.blitz_runs b WHERE b.room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(after.get::<_,i64>(0),2);assert_eq!(after.get::<_,bool>(1),bonus);
        assert_eq!(after.get::<_,Vec<i32>>(2),vec![7,7]);assert_eq!(after.get::<_,Vec<i32>>(3),vec![33,37]);assert_eq!(after.get::<_,i64>(4),2);
        let view=rpc_wire(addr,"qwiz_party_arcade_read",Some(&tokens[1]),&[],json!({"p_code":code})).2;
        assert_eq!(view["question"]["correct"],1);assert_eq!(view["consensus"]["stage"],"completed");
        assert_eq!(view["teams"][0]["points"],10.0);assert_eq!(view["teams"][0]["id"],view["winner_team"]);
        assert_eq!(view["mine"]["credits"],33);
        if let Some(effect)=effect{
            let arcade=|i:Option<usize>|rpc_wire(addr,"qwiz_party_arcade_read",i.map(|j|tokens[j].as_str()),&[],json!({"p_code":code})).2;
            let boost=|i:usize,choice:&str|rpc_wire(addr,"qwiz_vote_boost",Some(&tokens[i]),&[],json!({"p_room":room,"p_choice":choice}));
            assert_eq!(arcade(Some(2))["vote"]["stage"],"strategy");
            assert_eq!(arcade(Some(2))["vote"]["auto_vote_seconds"],60);
            assert_eq!(arcade(Some(2))["vote"]["can_vote"],true);
            assert_eq!(arcade(Some(1))["vote"]["can_vote"],false);
            assert_eq!(arcade(None)["vote"]["can_vote"],false);
            assert_eq!(boost(1,"support").0,403);
            let no_effect=matches!(effect,"manual"|"timeout");
            let strategy=if matches!(effect,"headstart"|"teamwork"|"momentum"|"manual"|"timeout"){"support"}else{"sabotage"};
            assert_eq!(boost(2,strategy).0,200);
            assert_eq!(arcade(Some(2))["vote"]["stage"],"option");
            if effect=="manual" {
                let revision=read()["control_revision"].clone();
                assert_ne!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[1]),&[],json!({"p_room":room,"p_action":"next","p_revision":revision})).0,200);
                assert_eq!(next().0,200);
                assert_eq!(read()["phase"],"countdown");
                assert_ne!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"next","p_revision":revision})).0,200);
            }else{
                if effect=="timeout"{
                    db.execute("UPDATE qwiz_round_stand.blitz_runs SET awarded_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-61000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
                    db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
                    assert_ne!(boost(2,"headstart").0,200);
                }else{
                    assert_eq!(boost(2,effect).0,200);
                    assert_ne!(boost(2,effect).0,200);
                }
                let started=Instant::now();
                loop{assert!(started.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).unwrap()==Step::Activity{break}}
            }
            let receipt=db.query_one("SELECT choice,target_team,target_round,applied FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid AND card=1",&[&room]).unwrap();
            assert_eq!(receipt.get::<_,Option<String>>(0).as_deref(),if no_effect{None}else{Some(effect)});
            let target=if matches!(effect,"headstart"|"teamwork"|"momentum"){2_i64}else{1_i64};
            assert_eq!(receipt.get::<_,Option<i64>>(1),if no_effect{None}else{Some(target)});
            assert_eq!(receipt.get::<_,Option<i32>>(2),if no_effect{None}else{Some(2)});
            assert!(!receipt.get::<_,bool>(3));
            if effect!="manual"{
                assert_eq!(arcade(Some(2))["bonus_pending"],false);
                assert_eq!(next().0,200);
            }
            assert_eq!(read()["phase"],"countdown");
            if effect=="resource_intercept"{
                // Supply a nonzero target balance. Force failure of the
                // second score update; the first debit must roll back.
                db.execute("UPDATE qwiz_round_stand.teams SET score=50 WHERE room=$1::text::uuid AND id=1",&[&room]).unwrap();
                db.batch_execute("ALTER TABLE qwiz_round_stand.teams ADD CONSTRAINT blitz_intercept_test_fail CHECK(score<>12) NOT VALID").unwrap();
                assert_ne!(next().0,200);
                assert_eq!(read()["phase"],"countdown");
                let before=db.query_one("SELECT applied,ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=d.room ORDER BY id) FROM qwiz_round_stand.secret_boost_decisions d WHERE room=$1::text::uuid AND card=1",&[&room]).unwrap();
                assert!(!before.get::<_,bool>(0));
                assert_eq!(before.get::<_,Vec<i32>>(1),vec![50,7]);
                db.batch_execute("ALTER TABLE qwiz_round_stand.teams DROP CONSTRAINT blitz_intercept_test_fail").unwrap();
            }
            assert_eq!(next().0,200);
            assert_eq!(read()["phase"],"question");
            let row=db.query_one("SELECT applied,first_question FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid AND card=1",&[&room]).unwrap();
            assert_eq!(row.get::<_,bool>(0),!no_effect);
            let scores:Vec<i32>=db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id)",&[&room]).unwrap().get(0);
            assert_eq!(scores,match effect{"headstart"=>vec![7,19],"teamwork"=>vec![7,10],"momentum"=>vec![7,12],"resource_intercept"=>vec![45,12],_=>vec![7,7]});
            if effect=="time_fog"{
                assert_eq!(row.get::<_,Option<i32>>(1),Some(1));
                let cuts:Vec<Option<i64>>=db.query_one("SELECT ARRAY(SELECT cut_micros FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1 ORDER BY player)",&[&room]).unwrap().get(0);
                assert_eq!(cuts,vec![Some(7750000),Some(7750000),None]);
            }else if effect=="blind_zone"{
                assert_eq!(row.get::<_,Option<i32>>(1),Some(1));
                let masked:Vec<bool>=db.query_one("SELECT ARRAY(SELECT cardinality(blind_indices)=2 AND penalty_remaining=3 FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1 AND team=1 ORDER BY player)",&[&room]).unwrap().get(0);
                assert_eq!(masked,vec![true,true]);
                assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1 AND team=2 AND blind_indices IS NOT NULL",&[&room]).unwrap().get::<_,i64>(0),0);
            }
            assert_ne!(boost(2,effect).0,200);
            // Finish this fixture without replaying the settled mini-game.
            assert_eq!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"finish","p_revision":read()["control_revision"]})).0,200);
            return;
        }
        let revision=read()["control_revision"].clone();
        assert_eq!(next().0,200); // finale, no pending bonus for this synthetic threshold
        assert_eq!(read()["phase"],"finished");
        assert_ne!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"next","p_revision":revision})).0,200);
        assert_eq!(db.query_one("SELECT sum(score)::bigint FROM qwiz_round_stand.teams WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),14);
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[test]
#[ignore = "requires initialized disposable PostgreSQL"]
fn native_wake_planner_hundred_frozen_members() {
    let mut db=config().connect(postgres::NoTls).unwrap();
    let mut tx=db.transaction().unwrap();
    let room:String=tx.query_one("SELECT gen_random_uuid()::text",&[]).unwrap().get(0);
    let deadline=120_000_000_i64;
    tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'question','wake-bench',0,$2,'{}')",&[&room,&deadline]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,0,'{}')",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds) VALUES($1::text::uuid,0,'wake-bench',90000000,30)",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,1,0),($1::text::uuid,2,0)",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) SELECT $1::text::uuid,i,CASE WHEN i<=50 THEN 1 ELSE 2 END,true FROM generate_series(1,100) i",&[&room]).unwrap();
    tx.execute("INSERT INTO qwiz_round_stand.ordinary_run_members(room,question_index,player,team,cut_micros) SELECT room,0,id,team,CASE WHEN team=2 THEN 7500000 ELSE NULL END FROM qwiz_round_stand.players WHERE room=$1::text::uuid",&[&room]).unwrap();
    let plan=tx.prepare("SELECT qwiz_round_stand.native_wake_us(id,question_index,generation,deadline_us,phase) FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid").unwrap();
    let base=tx.prepare("SELECT deadline_us FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid").unwrap();
    let old=tx.prepare("SELECT qwiz_round_stand.native_wake_reference_us(id,question_index,generation,deadline_us,phase) FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid").unwrap();
    let read=|tx:&mut postgres::Transaction<'_>|{
        let actual=tx.query_one(&plan,&[&room]).unwrap().get::<_,i64>(0);
        let expected=tx.query_one(&old,&[&room]).unwrap().get::<_,i64>(0);
        assert_eq!(actual,expected);
        actual
    };
    assert_eq!(read(&mut tx),deadline);
    tx.execute("INSERT INTO qwiz_round_stand.answers(room,player,question_index,generation,choice,correct,points,response,answered_us) SELECT room,id,0,'wake-bench',0,true,10,'{}',95000000 FROM qwiz_round_stand.players WHERE room=$1::text::uuid AND id<50",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline); // one unanswered normal member
    tx.execute("UPDATE qwiz_round_stand.players SET eligible=false WHERE room=$1::text::uuid AND id=50",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline-7500000);
    tx.execute("UPDATE qwiz_round_stand.players SET eligible=true WHERE room=$1::text::uuid AND id=50",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline);
    tx.execute("INSERT INTO qwiz_round_stand.answers(room,player,question_index,generation,choice,correct,points,response,answered_us) VALUES($1::text::uuid,50,0,'wake-bench',0,true,10,'{}',95000000)",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline-7500000);
    tx.execute("UPDATE qwiz_round_stand.players SET cut_seconds=2 WHERE room=$1::text::uuid AND id=51",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline-7500000); // frozen native cut wins
    tx.execute("UPDATE qwiz_round_stand.ordinary_run_members SET cut_micros=NULL WHERE room=$1::text::uuid AND player=51",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline-2000000);
    tx.execute("UPDATE qwiz_round_stand.ordinary_run_members SET cut_micros=7500000 WHERE room=$1::text::uuid AND player=51",&[&room]).unwrap();
    let mut timings:[Vec<u128>;3]=Default::default();
    let queries=[&base,&old,&plan];
    for i in 0..110{
        for offset in 0..3{
            let j=(i+offset)%3;
            let at=Instant::now();
            let value:i64=tx.query_one(queries[j],&[&room]).unwrap().get(0);
            let us=at.elapsed().as_micros();
            assert_eq!(value,if j==0{deadline}else{deadline-7500000});
            if i>=10{timings[j].push(us);}
        }
    }
    for v in &mut timings{v.sort_unstable();}
    println!("NATIVE_WAKE_COMPARE samples=100 members=100 shared_p50_us={} shared_p95_us={} old_p50_us={} old_p95_us={} new_p50_us={} new_p95_us={}",timings[0][49],timings[0][94],timings[1][49],timings[1][94],timings[2][49],timings[2][94]);
    tx.execute("UPDATE qwiz_round_stand.players SET eligible=false WHERE room=$1::text::uuid",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline); // conservative empty roster
    tx.execute("UPDATE qwiz_round_stand.ordinary_runs SET closed_us=120000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
    assert_eq!(read(&mut tx),deadline);
    tx.rollback().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn captain_flip_persists_private_board_and_rejects_stale_or_foreign_requests(){
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1800);
    let roles:Vec<_>=(1..=4u32).map(|i|(run_sid(stamp,1800+i),run_sid(stamp,1900+i))).collect();
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let (r,ids,c)=(room.clone(),roles.clone(),code.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        for(sub,sid)in &ids{tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'intermission','captain-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,'{}')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Captain read',1,$3,true)",&[&r,&c,&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title) VALUES($1::text::uuid,1,'captain','Prepared Duel')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_activity VALUES($1::text::uuid,1,'captain')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,1,20),($1::text::uuid,2,30)",&[&r]).unwrap();
        for team in 1..=2_i64{
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&format!("Team {team}")]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.captain_runs(room,card,generation,started_us,duration_seconds) VALUES($1::text::uuid,1,'captain-visit',(extract(epoch FROM clock_timestamp())*1000000)::bigint,60)",&[&r]).unwrap();
        for i in 1..=3_i64{
            let team=if i<3{1_i64}else{2_i64};
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",&[&r,&i,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname) VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&i,&format!("Player {i}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[(i-1) as usize].0,&i]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.captain_boards(room,card,team,player,deck) VALUES($1::text::uuid,1,1,1,ARRAY[0,1,0,1,2,2,3,3,4,4,5,5]),($1::text::uuid,1,2,3,ARRAY[5,5,4,4,3,3,2,2,1,1,0,0])",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let flip=|i:Option<usize>,tile:i32|rpc_wire(addr,"qwiz_arcade_play",i.map(|j|tokens[j].as_str()),&[],json!({"p_room":room,"p_action":"flip","p_tile":tile}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        let read=|i:Option<usize>|rpc_wire(addr,"qwiz_party_arcade_read",i.map(|j|tokens[j].as_str()),&[],json!({"p_code":code}));
        let state=read(Some(0));assert_eq!(state.0,200);
        assert_eq!(state.2["extra"]["kind"],"memory");assert_eq!(state.2["extra"]["captain"],true);
        assert!(state.2["extra"]["completed_ms"].is_null());
        let tiles=state.2["extra"]["tiles"].as_array().unwrap();assert_eq!(tiles.len(),12);
        assert!(tiles.iter().all(|t|t["icon"].is_null()&&t["open"]==false));
        for observer in [None,Some(1),Some(3)]{
            let s=read(observer);assert_eq!(s.0,200);
            assert_eq!(s.2["extra"]["captain"],false);assert_eq!(s.2["extra"]["tiles"],json!([]));
        }
        assert_eq!(flip(None,0).0,401);
        assert_eq!(flip(Some(1),0).0,403);
        assert_eq!(flip(Some(3),0).0,403);
        assert_eq!(flip(Some(0),12).0,400);
        assert_eq!(flip(Some(0),0).2,json!({"ok":true,"first":0,"icon":"🚀"}));
        assert_eq!(flip(Some(2),0).2,json!({"ok":true,"first":0,"icon":"🎯"}));
        assert_eq!(read(Some(0)).2["extra"]["tiles"][0]["icon"],"🚀");
        assert_eq!(read(Some(2)).2["extra"]["tiles"][0]["icon"],"🎯");
        assert_eq!(flip(Some(0),0).2,json!({"ok":false,"already_open":true}));
        assert_eq!(flip(Some(0),1).2,json!({"ok":true,"match":false,"first_icon":"🚀","icon":"🌈","hide_ms":640}));
        // Re-read the persisted lock and extend it for a deterministic wait
        // assertion without sleeping through the actual UI delay.
        let saved=db.query_one("SELECT first_tile,second_tile,matched,moves,hide_until_us IS NOT NULL FROM qwiz_round_stand.captain_boards WHERE room=$1::text::uuid AND team=1",&[&room]).unwrap();
        assert_eq!(saved.get::<_,Option<i32>>(0),Some(0));assert_eq!(saved.get::<_,Option<i32>>(1),Some(1));
        assert_eq!(saved.get::<_,i32>(2),0);assert_eq!(saved.get::<_,i32>(3),1);assert!(saved.get::<_,bool>(4));
        db.execute("UPDATE qwiz_round_stand.captain_boards SET hide_until_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+1000000 WHERE room=$1::text::uuid AND team=1",&[&room]).unwrap();
        let open=read(Some(0)).2;
        assert_eq!(open["extra"]["tiles"][1]["icon"],"🌈");
        assert_eq!(open["extra"]["tiles"][1]["open"],true);
        let waiting=flip(Some(0),2).2;assert_eq!(waiting["wait"],true);assert!((1..=700).contains(&waiting["retry_ms"].as_i64().unwrap()));
        db.execute("UPDATE qwiz_round_stand.captain_boards SET hide_until_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE room=$1::text::uuid AND team=1",&[&room]).unwrap();
        let hidden=read(Some(0)).2;
        assert!(hidden["extra"]["tiles"][0]["icon"].is_null());
        assert!(hidden["extra"]["tiles"][1]["icon"].is_null());
        assert_eq!(hidden["extra"]["moves"],1);
        assert_eq!(flip(Some(0),2).2,json!({"ok":true,"first":2,"icon":"🚀"}));
        assert_eq!(flip(Some(0),0).2,json!({"ok":true,"match":true,"pairs":1,"completed":false,"first_icon":"🚀","icon":"🚀"}));
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(flip(Some(0),1).0,409);
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=false,generation='stale' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(flip(Some(0),1).0,403);
        db.execute("UPDATE qwiz_round_stand.rooms SET generation='captain-visit' WHERE id=$1::text::uuid",&[&room]).unwrap();
        // Two simultaneous opens of the same tile can yield only one first
        // flip; the second is a duplicate with no additional move.
        let barrier=std::sync::Barrier::new(2);
        let replies=std::thread::scope(|s|{
            let a=s.spawn(||{barrier.wait();flip(Some(0),1).2});
            let b=s.spawn(||{barrier.wait();flip(Some(0),1).2});
            [a.join().unwrap(),b.join().unwrap()]
        });
        assert_eq!(replies.iter().filter(|v|v["first"]==1).count(),1);
        assert_eq!(replies.iter().filter(|v|v["already_open"]==true).count(),1);
        assert_eq!(flip(Some(0),3).2["pairs"],2);
        for(a,b)in [(4,5),(6,7),(8,9),(10,11)]{
            assert_eq!(flip(Some(0),a).0,200);
            assert_eq!(flip(Some(0),b).0,200);
        }
        assert_eq!(flip(Some(0),11).2,json!({"ok":true,"completed":true}));
        let completed=read(Some(0)).2;assert_eq!(completed["extra"]["pairs"],6);
        assert!(completed["extra"]["completed_ms"].is_number());
        assert!(completed["extra"]["tiles"].as_array().unwrap().iter().all(|t|t["matched"]==true&&t["icon"].is_string()));
        let spectator=read(Some(1)).2;assert_eq!(spectator["extra"]["tiles"],json!([]));
        assert_eq!(spectator["extra"]["players"][0]["pairs"],6);
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(read(None).0,403);
        let final_row=db.query_one("SELECT matched,moves,completed_us IS NOT NULL FROM qwiz_round_stand.captain_boards WHERE room=$1::text::uuid AND team=1",&[&room]).unwrap();
        assert_eq!(final_row.get::<_,i32>(0),4095);assert_eq!(final_row.get::<_,i32>(1),7);assert!(final_row.get::<_,bool>(2));
        assert_eq!(db.query_one("SELECT matched=0 AND first_tile=0 AND moves=0 FROM qwiz_round_stand.captain_boards WHERE room=$1::text::uuid AND team=2",&[&room]).unwrap().get::<_,bool>(0),true);
        db.execute("UPDATE qwiz_round_stand.captain_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-61000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(flip(Some(2),1).0,409);
        db.execute("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(flip(Some(0),0).0,403);
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn captain_timeline_launch_freezes_captains_and_deals_private_pairs() {
    captain_timeline(false).await;
    captain_timeline(true).await;
}
async fn captain_timeline(timeout:bool) {
    use qwiz_core::ordinary_clock::{Step,Worker};
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,2000);let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=4u32).map(|i|(run_sid(stamp,2000+i),run_sid(stamp,2100+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        let q=json!({"kind":"single","prompt":"Ordinary","options":["A","B"],"correct":0,"round_index":0});
        for(sub,sid)in &ids{tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,$3,'ordinary-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+30000000,$2)",&[&r,&q,&if timeout{"result"}else{"question"}]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Captain timeline',$4,$3,true)",&[&r,&c,&ids[3].0,&if timeout{1_i32}else{2}]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,0,$2)",&[&r,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index) VALUES($1::text::uuid,0,'round','Ordinary',0,0),($1::text::uuid,1,'captain','Captain',NULL,NULL),($1::text::uuid,2,'finale','Final',NULL,NULL)",&[&r]).unwrap();
        if !timeout{
            let return_q=json!({"kind":"single","prompt":"Вопрос после дуэли","options":["A","B"],"correct":0,"round_index":2});
            tx.execute("UPDATE qwiz_round_stand.ordinary_cards SET card=3 WHERE room=$1::text::uuid AND card=2",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index) VALUES($1::text::uuid,2,'round','После дуэли',1,1)",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,1,$2)",&[&r,&return_q]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds,closed_us)
            VALUES($1::text::uuid,0,'ordinary-visit',CASE WHEN $2::bigint IS NULL THEN (extract(epoch FROM clock_timestamp())*1000000)::bigint ELSE 0 END,30,$2)",&[&r,&timeout.then_some(30000000_i64)]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.captain_config(room,card,duration_seconds,rating_points,bonus_gap,bonus_min_points) VALUES($1::text::uuid,1,60,15,0,1)",&[&r]).unwrap();
        for team in 1..=2_i64{
            tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,$2,0)",&[&r,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&format!("Team {team}")]).unwrap();
        }
        for i in 1..=3_i64{
            let team=if i<3{1_i64}else{2_i64};
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",&[&r,&i,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname,joined_us) VALUES($1::text::uuid,$2,gen_random_uuid(),$3,$2)",&[&r,&i,&format!("Player {i}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[(i-1) as usize].0,&i]).unwrap();
            if !timeout{tx.execute("INSERT INTO qwiz_round_stand.ordinary_run_members(room,question_index,player,team) VALUES($1::text::uuid,0,$2,$3)",&[&r,&i,&team]).unwrap();}
        }
        tx.execute("INSERT INTO qwiz_round_stand.captain_selection VALUES($1::text::uuid,1,2)",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let member=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code})).2;
        let read=||member(3);
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code})).2;
        let next=||rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"next","p_revision":read()["control_revision"]}));
        let submit=|i:usize,index:i32,generation:&str,choice:i32|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"index":choice,"expected_question_generation":generation,"expected_question_index":index}}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        let earlier=if timeout{0}else{10};
        if !timeout{
            assert_eq!(member(0)["question_generation"],"ordinary-visit");
            for i in 0..3{
                let ans=submit(i,0,"ordinary-visit",if i==0{0}else{1});
                assert_eq!(ans.0,200,"first question: {}",ans.2);
            }
            assert_eq!(read()["phase"],"result");
        }
        assert_eq!(next().0,200); // ordinary round statistics
        assert_eq!(next().0,200); // captain intro
        let intro=read();
        assert_eq!(intro["activity"]["type"],"card_intro");
        assert_eq!(intro["activity"]["settings"]["queued_settings"]["arcade_mode"],"captain");
        assert_eq!(intro["activity"]["settings"]["lead_seconds"],10);
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.captain_runs WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),0);
        db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
        let mut clock=Worker::attach(&mut l,&mut w).unwrap();
        let start=Instant::now();
        loop{assert!(start.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).unwrap()==Step::Activity{break}}
        let active=read();
        assert_eq!(active["activity"]["type"],"round");
        assert_eq!(active["activity"]["settings"]["arcade_mode"],"captain");
        let row=db.query_one("SELECT b.generation=r.generation,r.deadline_us-b.started_us,ARRAY(SELECT player FROM qwiz_round_stand.captain_boards WHERE room=b.room ORDER BY team) FROM qwiz_round_stand.captain_runs b JOIN qwiz_round_stand.rooms r ON r.id=b.room WHERE b.room=$1::text::uuid",&[&room]).unwrap();
        assert!(row.get::<_,bool>(0));assert_eq!(row.get::<_,i64>(1),60_000_000);assert_eq!(row.get::<_,Vec<i64>>(2),vec![2,3]);
        let boards=db.query("SELECT deck FROM qwiz_round_stand.captain_boards WHERE room=$1::text::uuid ORDER BY team",&[&room]).unwrap();
        assert_eq!(boards.len(),2);
        for board in boards{let mut deck:Vec<i32>=board.get(0);deck.sort_unstable();assert_eq!(deck,vec![0,0,1,1,2,2,3,3,4,4,5,5]);}
        let own=rpc_wire(addr,"qwiz_party_arcade_read",Some(&tokens[1]),&[],json!({"p_code":code})).2;
        assert_eq!(own["extra"]["captain"],true);assert_eq!(own["extra"]["tiles"].as_array().unwrap().len(),12);
        let spectator=rpc_wire(addr,"qwiz_party_arcade_read",Some(&tokens[0]),&[],json!({"p_code":code})).2;
        assert_eq!(spectator["extra"]["captain"],false);assert_eq!(spectator["extra"]["tiles"],json!([]));
        assert_ne!(next().0,200);
        let flip=|i:usize,tile:i32|rpc_wire(addr,"qwiz_arcade_play",Some(&tokens[i]),&[],json!({"p_room":room,"p_action":"flip","p_tile":tile}));
        let arcade=|i:usize|rpc_wire(addr,"qwiz_party_arcade_read",Some(&tokens[i]),&[],json!({"p_code":code})).2;
        let deadline:i64=db.query_one("SELECT deadline_us FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get(0);
        let browser_pair=if !timeout&&std::env::var_os("QWIZ_PLAYWRIGHT_MODULE").is_some(){
            let deck:Vec<i32>=db.query_one("SELECT deck FROM qwiz_round_stand.captain_boards WHERE room=$1::text::uuid AND team=1",&[&room]).unwrap().get(0);
            let pair:Vec<usize>=deck.iter().enumerate().filter_map(|(i,&symbol)|(symbol==0).then_some(i)).collect();
            let fixture=json!({"rust":format!("http://{addr}"),"room":room,"code":code,
                "captain":tokens[1],"teammate":tokens[0],"host":tokens[3],"pair":pair});
            let output=std::process::Command::new("node")
                .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/captain-native-rpc-e2e.mjs"))
                .env_remove(URL).env("QWIZ_BROWSER_FIXTURE",fixture.to_string()).output().unwrap();
            assert!(output.status.success(),"captain browser fixture: {}",String::from_utf8_lossy(&output.stderr));
            print!("{}",String::from_utf8_lossy(&output.stdout));
            true
        }else{false};
        for (team,i) in [(1_i64,1_usize),(2,2)]{
            let deck:Vec<i32>=db.query_one("SELECT deck FROM qwiz_round_stand.captain_boards WHERE room=$1::text::uuid AND team=$2",&[&room,&team]).unwrap().get(0);
            for pair in (if browser_pair&&team==1{1}else{0})..(if timeout&&team==2{2}else{6}){
                for (tile,&icon) in deck.iter().enumerate(){if icon==pair{assert_eq!(flip(i,tile as i32).0,200);}}
            }
            if team==1{
                assert_eq!(db.query_one("SELECT deadline_us FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),deadline);
                assert!(arcade(i)["awarded_at"].is_null());
            }
        }
        if timeout{
            assert_eq!(db.query_one("SELECT deadline_us FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),deadline);
            db.execute("UPDATE qwiz_round_stand.captain_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-61000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
            db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        }else{
            assert!(db.query_one("SELECT deadline_us<$2 FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room,&deadline]).unwrap().get::<_,bool>(0));
        }
        // Stable ranking across slow CI runners: synthetic authoritative elapsed fixture.
        db.execute("UPDATE qwiz_round_stand.captain_boards m SET completed_us=b.started_us+CASE WHEN m.team=1 THEN 1000000 ELSE 3000000 END FROM qwiz_round_stand.captain_runs b WHERE m.room=b.room AND m.room=$1::text::uuid AND m.completed_us IS NOT NULL",&[&room]).unwrap();
        let active=arcade(1);
        assert_eq!(active["teams"][0]["points"].as_f64(),Some(99.0));
        assert_eq!(active["teams"][1]["points"].as_f64(),Some(if timeout{20.0}else{97.0}));
        db.batch_execute("ALTER TABLE qwiz_round_stand.rewind_wallets ADD CONSTRAINT captain_award_test_fail CHECK(credits<>20) NOT VALID").unwrap();
        let start=Instant::now();loop{assert!(start.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).is_err(){break}}
        let rolled=db.query_one("SELECT awarded_us IS NULL,(SELECT sum(score)::bigint FROM qwiz_round_stand.teams WHERE room=b.room),(SELECT count(*) FROM qwiz_round_stand.captain_awards WHERE room=b.room) FROM qwiz_round_stand.captain_runs b WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert!(rolled.get::<_,bool>(0));assert_eq!(rolled.get::<_,i64>(1),i64::from(earlier));assert_eq!(rolled.get::<_,i64>(2),0);
        db.batch_execute("ALTER TABLE qwiz_round_stand.rewind_wallets DROP CONSTRAINT captain_award_test_fail").unwrap();
        drop(clock);
        let mut clock=Worker::attach(&mut l,&mut w).unwrap();
        let start=Instant::now();loop{assert!(start.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).unwrap()==Step::Activity{break}}
        let result=db.query_one("SELECT winner,bonus_pending,ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=b.room ORDER BY id),ARRAY(SELECT credits FROM qwiz_round_stand.rewind_wallets WHERE room=b.room ORDER BY team) FROM qwiz_round_stand.captain_runs b WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(result.get::<_,i64>(0),1);assert!(result.get::<_,bool>(1));
        assert_eq!(result.get::<_,Vec<i32>>(2),vec![earlier+15,0]);assert_eq!(result.get::<_,Vec<i32>>(3),vec![20,5]);
        assert_eq!(arcade(0)["vote"]["can_vote"],true);assert_eq!(arcade(1)["vote"]["can_vote"],true);assert_eq!(arcade(2)["vote"]["can_vote"],false);
        let stats=read()["round_results"].clone();
        assert_eq!(stats["mode"],"captain");assert_eq!(stats["teams"][0]["score"],15);
        assert_eq!(stats["teams"][0]["metric"].as_f64(),Some(99.0));
        let people=stats["players"].as_array().unwrap();assert_eq!(people.len(),3);
        let metric=|name:&str|people.iter().find(|p|p["nickname"]==name).unwrap()["metric"].clone();
        assert_eq!(metric("Player 1").as_f64(),Some(0.0));assert_eq!(metric("Player 2").as_f64(),Some(99.0));
        assert_eq!(metric("Player 3").as_f64(),Some(if timeout{20.0}else{97.0}));
        assert_eq!(flip(1,0).0,409);
        if timeout{
            assert_eq!(next().0,200); // close pending vote with no effect and advance
            assert_eq!(read()["phase"],"finished");
            assert_eq!(db.query_one("SELECT sum(score)::bigint FROM qwiz_round_stand.teams WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),15);
        }else{
            let vote=|i:usize,choice:&str|rpc_wire(addr,"qwiz_vote_boost",Some(&tokens[i]),&[],json!({"p_room":room,"p_choice":choice}));
            assert_eq!(vote(2,"support").0,403);
            for i in 0..2{assert_eq!(vote(i,"support").0,200);}
            assert_eq!(arcade(1)["vote"]["stage"],"option");
            for i in 0..2{assert_eq!(vote(i,"headstart").0,200);}
            let start=Instant::now();
            loop{assert!(start.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).unwrap()==Step::Activity{break}}
            assert_eq!(next().0,200);
            assert_eq!(read()["phase"],"countdown");
            assert_eq!(public()["phase"],"countdown");
            assert_eq!(next().0,200);
            let q=member(2);
            assert_eq!(q["phase"],"question");
            assert_eq!(q["index"],1);
            assert_eq!(q["question"]["prompt"],"Вопрос после дуэли");
            assert_eq!(public()["question"]["prompt"],"Вопрос после дуэли");
            assert!(public().get("question_generation").is_none());
            let generation=q["question_generation"].as_str().unwrap();
            assert_ne!(generation,"ordinary-visit");
            assert_eq!(submit(2,1,"ordinary-visit",0).0,409);
            for i in 0..3{
                assert_eq!(submit(i,1,generation,if i==2{0}else{1}).0,200);
            }
            assert_eq!(next().0,200);
            assert_eq!(next().0,200);
            assert_eq!(read()["phase"],"finished");
            assert_eq!(public()["phase"],"finished");
            let row=db.query_one("SELECT
                ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id),
                (SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid),
                (SELECT count(*) FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid
                 AND card=1 AND choice='headstart' AND target_round=2 AND first_question IS NULL AND applied)",&[&room]).unwrap();
            assert_eq!(row.get::<_,Vec<i32>>(0),vec![37,10]);
            assert_eq!(row.get::<_,i64>(1),6);
            assert_eq!(row.get::<_,i64>(2),1);
            println!("CAPTAIN_NATIVE_MIXED_GAME ordinary_rounds=2 duels=1 answers=6 bonus_once=1 final_scores=37,10");
        }
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn roulette_picks_private_early_and_timeout_settlement(){
    roulette_prepared(false,false,false,None).await;
    roulette_prepared(true,false,false,None).await;
    roulette_prepared(false,true,false,None).await;
    roulette_prepared(false,true,true,None).await;
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn noise_timeline_after_roulette_freezes_eligible_roster_and_finishes(){
    for mode in ["devices","hall","cancel","empty"]{
        roulette_prepared(false,true,false,Some(mode)).await;
    }
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn roulette_exclusion_other_native_games(){
    for mode in ["secret","secret_empty","blitz","blitz_empty","captain","captain_empty"]{
        roulette_prepared(false,true,false,Some(mode)).await;
    }
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn roulette_geography_bridge_is_atomic_and_scoped(){
    roulette_prepared(false,false,false,Some("geography")).await;
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_geography_roundtrip_uses_one_timeline(){
    roulette_prepared(false,false,false,Some("geography_auto")).await;
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_geography_multiple_visits_keep_scores_and_generations_separate(){
    roulette_prepared(false,false,false,Some("geography_multi")).await;
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_geography_host_next_while_paused_settles_last_task_once(){
    roulette_prepared(false,false,false,Some("geography_manual")).await;
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_geography_all_excluded_waits_for_deadline(){
    roulette_prepared(false,false,false,Some("geography_all_empty")).await;
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_geography_answer_host_and_clock_race_settles_once(){
    for mode in ["geography_race_complete","geography_race_deadline"]{
        roulette_prepared(false,false,false,Some(mode)).await;
    }
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_geography_host_finish_preserves_only_earned_scores(){
    for mode in ["geography_finish_intro","geography_finish_play","geography_finish_stats"]{
        roulette_prepared(false,false,false,Some(mode)).await;
    }
}
async fn roulette_prepared(timeout:bool,automatic:bool,cancel:bool,noise:Option<&'static str>){
    use qwiz_core::ordinary_clock::{Step,Worker};
    let multiple=noise==Some("geography_multi");
    let manual_geo=noise==Some("geography_manual");
    let finish_geo=noise.is_some_and(|m|m.starts_with("geography_finish_"));
    let all_excluded=noise==Some("geography_all_empty");
    let race_geo=noise.is_some_and(|m|m.starts_with("geography_race_"));
    let unified=multiple||manual_geo||finish_geo||all_excluded||race_geo||noise==Some("geography_auto");
    let geography=unified||noise==Some("geography");
    let empty_roster=noise.is_some_and(|m|m=="empty"||m.ends_with("_empty"));
    let native=noise.and_then(|m|match m.split('_').next(){Some(k @ ("secret"|"blitz"|"captain"))=>Some(k),_=>None});
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,2200);let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=4u32).map(|i|(run_sid(stamp,2200+i),run_sid(stamp,2300+i))).collect();
    let (r,c,ids)=(room.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();let mut tx=db.transaction().unwrap();
        let q=json!({"kind":"single","prompt":"Ordinary","options":["A","B"],"correct":0,"round_index":0});
        for(sub,sid)in &ids{tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,$3,'roulette-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+70000000,$2)",&[&r,&q,&if automatic{"result"}else{"intermission"}]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Roulette test',$4,$3,true)",&[&r,&c,&ids[3].0,&if noise.is_some(){2_i32}else{3}]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,0,$2)",&[&r,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index) VALUES($1::text::uuid,0,'round','Ordinary',0,0),($1::text::uuid,1,'roulette','Roulette',NULL,NULL),($1::text::uuid,2,'round','Next',1,1),($1::text::uuid,3,'round','Return',2,2),($1::text::uuid,4,'finale','Final',NULL,NULL)",&[&r]).unwrap();
        if let Some(mode)=noise{
            tx.execute("DELETE FROM qwiz_round_stand.ordinary_cards WHERE room=$1::text::uuid AND card=2",&[&r]).unwrap();
            tx.execute("UPDATE qwiz_round_stand.ordinary_cards SET first_index=1,last_index=1 WHERE room=$1::text::uuid AND card=3",&[&r]).unwrap();
            let kind=if geography{"geography"}else{native.unwrap_or("noise")};
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title) VALUES($1::text::uuid,2,$2,$2)",&[&r,&kind]).unwrap();
            match kind{
                "secret"=>{tx.execute("INSERT INTO qwiz_round_stand.secret_config(room,card,template,level,code,choices,answer_seconds,rating_points,bonus_lead) VALUES($1::text::uuid,2,'Fixture code',1,ARRAY['red','blue','red','green'],ARRAY['red','blue','green'],30,10,15)",&[&r]).unwrap();},
                "blitz"=>{tx.execute("INSERT INTO qwiz_round_stand.blitz_config(room,card,duration_seconds,prompt,options,option_order,correct,rating_points,adaptive,bonus_min_points) VALUES($1::text::uuid,2,60,'Prepared',ARRAY['A','B','C','D'],ARRAY[1,0,3,2],0,7,true,11)",&[&r]).unwrap();},
                "captain"=>{tx.execute("INSERT INTO qwiz_round_stand.captain_config(room,card,duration_seconds,rating_points,bonus_gap,bonus_min_points) VALUES($1::text::uuid,2,60,15,0,1)",&[&r]).unwrap();},
                "geography"=>{},
                _=>{tx.execute("INSERT INTO qwiz_round_stand.noise_config VALUES($1::text::uuid,2,$2,5)",&[&r,&if mode=="hall"||mode=="empty"{"hall"}else{"devices"}]).unwrap();}
            }
        }
        if multiple{
            tx.execute("DELETE FROM qwiz_round_stand.ordinary_cards WHERE room=$1::text::uuid AND card IN (3,4)",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index) VALUES($1::text::uuid,3,'geography','Second map',NULL,NULL),($1::text::uuid,4,'round','Return',1,1),($1::text::uuid,5,'finale','Final',NULL,NULL)",&[&r]).unwrap();
        }
        let questions=if multiple{vec![(1_i32,4_i32)]}else if noise.is_some(){vec![(1_i32,3_i32)]}else{vec![(1_i32,2_i32),(2,3)]};
        for (index,card) in questions{
            let q=json!({"kind":"single","prompt":"After roulette","options":["A","B"],"correct":0,"round_index":card});
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,$2,$3)",&[&r,&index,&q]).unwrap();
        }
        if automatic{
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds,closed_us) VALUES($1::text::uuid,0,'roulette-visit',0,30,30000000)",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.roulette_config VALUES($1::text::uuid,1,60)",&[&r]).unwrap();
        }else{
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_round_results(room,card,payload,public_metrics) VALUES($1::text::uuid,0,'{}','{}')",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_activity VALUES($1::text::uuid,1,'roulette')",&[&r]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,1,20),($1::text::uuid,2,30)",&[&r]).unwrap();
        for team in 1..=2_i64{
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&format!("Team {team}")]).unwrap();
        }
        if !automatic{
            tx.execute("INSERT INTO qwiz_round_stand.roulette_runs(room,card,generation,started_us,betting_ends_us,result_ends_us,blocked_slots) SELECT id,1,generation,deadline_us-70000000,deadline_us,deadline_us+6000000,ARRAY[2,5] FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&r]).unwrap();
        }
        for i in 1..=3_i64{
            let team=if i<3{1_i64}else{2_i64};
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",&[&r,&i,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[(i-1) as usize].0,&i]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname) VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&i,&format!("Player {i}")]).unwrap();
            if !automatic{
                tx.execute("INSERT INTO qwiz_round_stand.roulette_members(room,card,player,team) VALUES($1::text::uuid,1,$2,$3)",&[&r,&i,&team]).unwrap();
            }
        }
        if geography{
            let geo=stamp;
            tx.execute("INSERT INTO qwiz_geo_stand.rooms(id,card,accepting,deadline_us,question_seconds,answer_seconds,modes,generation) VALUES($1,1,false,0,30,8,ARRAY['locate'],10)",&[&geo]).unwrap();
            tx.execute("INSERT INTO qwiz_geo_stand.room_alias VALUES($1::text::uuid,$2)",&[&r,&geo]).unwrap();
            tx.execute("INSERT INTO qwiz_geo_stand.projection_meta VALUES($1,$2,'intermission','russia_map','Prepared geography',2)",&[&c,&geo]).unwrap();
            tx.execute("INSERT INTO qwiz_geo_stand.teams(room,id) VALUES($1,1),($1,2)",&[&geo]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.roulette_geo_bridge VALUES($1::text::uuid,2,$2)",&[&r,&geo]).unwrap();
            let item=json!({"mode":"locate","region":"r_a","answer":"r_a","name":"Saved label","capital":"A","district":"North","region_type":"region","flag":null,"options":[{"id":"r_a","text":"Saved label"}]});
            let deck=json!([item.clone(),item]);
            tx.execute("INSERT INTO qwiz_geo_stand.catalog VALUES('r_a','Current catalog label') ON CONFLICT DO NOTHING",&[]).unwrap();
            for i in 1..=3_i64{
                let player=i+10;let team=if i<3{1_i64}else{2_i64};
                tx.execute("INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team) VALUES($1,$2,$2,$3)",&[&geo,&player,&team]).unwrap();
                tx.execute("INSERT INTO qwiz_geo_stand.player_access VALUES($1,$2,$3,'owner')",&[&geo,&ids[(i-1) as usize].0,&player]).unwrap();
                if i!=3{tx.execute("INSERT INTO qwiz_geo_stand.import_player_alias SELECT $1,$2,public_id FROM qwiz_round_stand.player_display WHERE room=$3::text::uuid AND id=$4",&[&geo,&player,&r,&i]).unwrap();}
                if unified {
                    tx.execute("INSERT INTO qwiz_geo_stand.saved_geo_decks VALUES($1,2,$2,$3)",&[&geo,&player,&deck]).unwrap();
                    if multiple{tx.execute("INSERT INTO qwiz_geo_stand.saved_geo_decks VALUES($1,3,$2,$3)",&[&geo,&player,&json!([deck[0].clone()])]).unwrap();}
                }else{
                    tx.execute("INSERT INTO qwiz_geo_stand.runs(room,card,player,deck,updated_us,generation) VALUES($1,2,$2,$3,(extract(epoch FROM clock_timestamp())*1000000)::bigint,11),($1,3,$2,$3,(extract(epoch FROM clock_timestamp())*1000000)::bigint,12)",&[&geo,&player,&deck]).unwrap();
                }
            }
        }
        if unified{tx.execute("INSERT INTO qwiz_round_stand.geography_timeline(room,card,geo_room,duration_seconds,task_count) VALUES($1::text::uuid,2,$2,60,2)",&[&r,&stamp]).unwrap();}
        if unified{tx.execute("UPDATE qwiz_round_stand.ordinary_cards SET stats_seconds=8 WHERE room=$1::text::uuid AND card=2",&[&r]).unwrap();}
        if multiple{tx.execute("UPDATE qwiz_round_stand.ordinary_cards SET stats_seconds=10 WHERE room=$1::text::uuid AND card=3",&[&r]).unwrap();}
        if finish_geo||multiple||race_geo{
            // Frozen first-round history accounts for the existing 20 team points.
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds,closed_us) VALUES($1::text::uuid,0,'first-visit',0,30,30000000)",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_run_members(room,question_index,player,team) VALUES($1::text::uuid,0,2,1)",&[&r]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.answers(room,player,question_index,generation,choice,correct,points,response,answered_us) VALUES($1::text::uuid,2,0,'first-visit',0,true,20,'{}',1000000)",&[&r]).unwrap();
        }
        if multiple{tx.execute("INSERT INTO qwiz_round_stand.geography_timeline(room,card,geo_room,duration_seconds,task_count,question_seconds,answer_seconds) VALUES($1::text::uuid,3,$2,45,1,20,5)",&[&r,&stamp]).unwrap();}
        // The elected captain is player 1, who will lose roulette.
        if native==Some("captain"){tx.execute("INSERT INTO qwiz_round_stand.captain_selection VALUES($1::text::uuid,1,1)",&[&r]).unwrap();}
        if native==Some("blitz"){tx.execute("INSERT INTO qwiz_round_stand.blitz_captains VALUES($1::text::uuid,1,1)",&[&r]).unwrap();}
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    // One worker makes reuse of the routing hint deterministic.
    let api=bind(cache,config(),0,if native.is_some(){1}else{4}).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let pick=|i:Option<usize>,card:i32,slot:i32|rpc_wire(addr,"qwiz_roulette_pick",i.map(|j|tokens[j].as_str()),&[],json!({"p_room":room,"p_card":card,"p_slot":slot}));
        let read=|i:Option<usize>|rpc_wire(addr,"qwiz_party_arcade_read",i.map(|j|tokens[j].as_str()),&[],json!({"p_code":code}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        let ordinary=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code})).2;
        let next=||rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"next","p_revision":ordinary(3)["control_revision"]}));
        if automatic{
            assert_eq!(next().0,200);
            assert_eq!(next().0,200);
            let row=db.query_one("SELECT blocked_slots,betting_ends_us-started_us,result_ends_us-betting_ends_us,(SELECT count(*) FROM qwiz_round_stand.roulette_members WHERE room=b.room) FROM qwiz_round_stand.roulette_runs b WHERE room=$1::text::uuid",&[&room]).unwrap();
            let slots:Vec<i32>=row.get(0);assert!((1..=7).contains(&slots.len()));assert!(slots.windows(2).all(|w|w[0]<w[1]));assert!(slots.iter().all(|s|(1..=8).contains(s)));
            assert_eq!(row.get::<_,i64>(1),70000000);assert_eq!(row.get::<_,i64>(2),6000000);assert_eq!(row.get::<_,i64>(3),3);
            assert_eq!(ordinary(3)["activity"]["settings"]["arcade_mode"],"blitz");
            // Override only synthetic random draw to cover every branch deterministically.
            db.execute("UPDATE qwiz_round_stand.roulette_runs SET blocked_slots=ARRAY[2,5] WHERE room=$1::text::uuid",&[&room]).unwrap();
        }
        let visit:String=db.query_one("SELECT generation FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get(0);
        let intro=read(None);assert_eq!(intro.0,200);assert_eq!(intro.2["mode"],"blitz");
        assert_eq!(intro.2["roulette"]["stage"],"intro");assert_eq!(intro.2["roulette"]["blocked_count"],2);
        assert!(intro.2["roulette"]["blocked_slots"].is_null());
        assert_eq!(pick(None,1,2).0,401);assert_eq!(pick(Some(3),1,2).0,403);
        assert_eq!(pick(Some(0),1,9).0,400);assert_eq!(pick(Some(0),1,2).0,409);
        db.execute("UPDATE qwiz_round_stand.roulette_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-11000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(pick(Some(0),2,2).0,403);assert_eq!(pick(Some(0),1,1).0,200);assert_eq!(pick(Some(0),1,2).0,200);
        assert_eq!(read(Some(0)).2["roulette"]["my_pick"],2);assert!(read(Some(1)).2["roulette"]["my_pick"].is_null());
        assert_eq!(read(None).2["roulette"]["accepted"],1);assert!(read(None).2["roulette"]["blocked_slots"].is_null());
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(pick(Some(1),1,1).0,409);assert_eq!(read(Some(1)).2["roulette"]["can_pick"],false);
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=false,generation='other' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(pick(Some(1),1,1).0,403);
        db.execute("UPDATE qwiz_round_stand.rooms SET generation=$2 WHERE id=$1::text::uuid",&[&room,&visit]).unwrap();
        if cancel{
            assert_eq!(next().0,200);
            assert_eq!(ordinary(0)["phase"],"countdown");
            assert_eq!(ordinary(0)["roulette_skip"],false);
            assert!(db.query_one("SELECT cancelled FROM qwiz_round_stand.roulette_runs WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,bool>(0));
            assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.roulette_members WHERE room=$1::text::uuid AND skip_card IS NOT NULL",&[&room]).unwrap().get::<_,i64>(0),0);
            assert_eq!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"finish","p_revision":ordinary(3)["control_revision"]})).0,200);
            return;
        }
        if geography{
            assert_eq!(pick(Some(1),1,if all_excluded{2}else{1}).0,200);
            // The missing public identity makes settlement fail atomically.
            assert_eq!(pick(Some(2),1,5).0,409);
            let row=db.query_one("SELECT settled_us IS NULL,(SELECT count(slot) FROM qwiz_round_stand.roulette_members WHERE room=b.room),(SELECT count(*) FROM qwiz_geo_stand.card_exclusions WHERE room=$2) FROM qwiz_round_stand.roulette_runs b WHERE room=$1::text::uuid",&[&room,&stamp]).unwrap();
            assert!(row.get::<_,bool>(0));assert_eq!(row.get::<_,i64>(1),2);assert_eq!(row.get::<_,i64>(2),0);
            db.execute("INSERT INTO qwiz_geo_stand.import_player_alias SELECT $1,13,public_id FROM qwiz_round_stand.player_display WHERE room=$2::text::uuid AND id=3",&[&stamp,&room]).unwrap();
            // An inactive room is not proof that its target card has never
            // started. Reject active, already reached and already passed cards.
            for (geo_card,accepting) in [(2_i32,true),(2,false),(3,false)] {
                db.execute("UPDATE qwiz_geo_stand.rooms SET card=$2,accepting=$3 WHERE id=$1",&[&stamp,&geo_card,&accepting]).unwrap();
                assert_eq!(pick(Some(2),1,5).0,409);
                let rollback=db.query_one("SELECT settled_us IS NULL,(SELECT count(slot) FROM qwiz_round_stand.roulette_members WHERE room=b.room),(SELECT count(*) FROM qwiz_geo_stand.card_exclusions WHERE room=$2) FROM qwiz_round_stand.roulette_runs b WHERE room=$1::text::uuid",&[&room,&stamp]).unwrap();
                assert_eq!((rollback.get::<_,bool>(0),rollback.get::<_,i64>(1),rollback.get::<_,i64>(2)),(true,2,0));
            }
            db.execute("UPDATE qwiz_geo_stand.rooms SET card=1,accepting=false WHERE id=$1",&[&stamp]).unwrap();
            assert_eq!(pick(Some(2),1,5).0,200);
        }else if timeout{
            assert_eq!(pick(Some(1),1,1).0,200);
            db.execute("UPDATE qwiz_round_stand.roulette_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-71000000,betting_ends_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1,result_ends_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+6000000 WHERE room=$1::text::uuid",&[&room]).unwrap();
            db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
            assert_eq!(pick(Some(2),1,5).0,409);
            assert!(read(None).2["roulette"]["blocked_slots"].is_null()); // read does not settle
            let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
            let mut clock=Worker::attach(&mut l,&mut w).unwrap();
            let start=Instant::now();loop{assert!(start.elapsed()<Duration::from_secs(3));if clock.step(Duration::from_millis(50)).unwrap()==Step::Activity{break}}
        }else{
            let barrier=std::sync::Barrier::new(2);
            let outcomes=std::thread::scope(|s|{
                let a=s.spawn(||{barrier.wait();pick(Some(1),1,if empty_roster{2}else{1}).0});
                let b=s.spawn(||{barrier.wait();pick(Some(2),1,5).0});
                [a.join().unwrap(),b.join().unwrap()]
            });
            assert_eq!(outcomes,[200,200]);
        }
        let state=read(None).2;assert_eq!(state["roulette"]["stage"],"result");
        assert_eq!(state["roulette"]["blocked_slots"],json!([2,5]));assert_eq!(state["roulette"]["survived"],if empty_roster{0}else{1});
        assert_eq!(state["roulette"]["eliminated"],if empty_roster{3}else if timeout{1}else{2});
        assert_eq!(read(Some(0)).2["roulette"]["my_result"],"eliminated");
        assert_eq!(read(Some(1)).2["roulette"]["my_result"],if empty_roster{"eliminated"}else{"survived"});
        assert_eq!(read(Some(2)).2["roulette"]["my_result"],if timeout{"no_pick"}else{"eliminated"});
        let r=db.query_one("SELECT ARRAY(SELECT skip_card FROM qwiz_round_stand.roulette_members WHERE room=b.room ORDER BY player),ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=b.room ORDER BY id),result_ends_us-betting_ends_us,settled_us FROM qwiz_round_stand.roulette_runs b WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(r.get::<_,Vec<Option<i32>>>(0),vec![Some(2),if empty_roster{Some(2)}else{None},if timeout{None}else{Some(2)}]);
        assert_eq!(r.get::<_,Vec<i32>>(1),vec![20,30]);if !timeout{assert_eq!(r.get::<_,i64>(2),6000000);}
        assert!(r.get::<_,Option<i64>>(3).is_some());assert_eq!(pick(Some(0),1,3).0,409);
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();assert_eq!(read(None).0,403);
        if geography{
            let skips:Vec<i64>=db.query_one("SELECT ARRAY(SELECT player FROM qwiz_geo_stand.card_exclusions WHERE room=$1 AND card=2 ORDER BY player)",&[&stamp]).unwrap().get(0);
            assert_eq!(skips,if all_excluded{vec![11,12,13]}else{vec![11,13]});
            assert!(db.query_one("SELECT bool_and(eligible) FROM qwiz_geo_stand.memberships WHERE room=$1",&[&stamp]).unwrap().get::<_,bool>(0));
            let geo=|i:usize|rpc_wire(addr,"qwiz_geo_read",Some(&tokens[i]),&[],json!({"p_room":room}));
            let projector=||rpc_wire(addr,"qwiz_geo_projection",None,&[],json!({"p_code":code}));
            if unified{
                db.execute("UPDATE qwiz_round_stand.display SET show_projector=true WHERE room=$1::text::uuid",&[&room]).unwrap();
                // Ordinary host starts the next card; no synthetic updates to
                // map phase, card, generation, scores or ordinary return.
                assert_eq!(next().0,200);
                assert_eq!(ordinary(3)["activity"]["type"],"card_intro");
                assert_eq!(ordinary(3)["activity"]["settings"]["queued_settings"]["arcade_mode"],"russia_map");
                assert_eq!(ordinary(3)["duration"],10);
                let ordinary_projector=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
                let p=ordinary_projector();assert_eq!(p.0,200);assert_eq!(p.2["duration"],10);
                assert_eq!(geo(1).2,json!({"active":false}));
                assert_eq!(projector().2,json!({"active":false}));
                let control=|action:&str,revision:Value|rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":action,"p_revision":revision}));
                let check_final=|db:&mut postgres::Client,points:i32,answers:i32,stage:&str|{
                    let state=ordinary(3);
                    assert_eq!(state["phase"],"finished");
                    assert_eq!(state["paused"],false);
                    let p=state["public_stats"]["players"].as_array().unwrap().iter().find(|p|p["nickname"]=="Player 2").unwrap();
                    assert_eq!(p["score"],points);
                    assert_eq!(p["answers"],answers);
                    assert_eq!(p["correct"],answers);
                    assert_eq!(geo(1).2,json!({"active":false}));
                    assert_eq!(projector().2,json!({"active":false}));
                    let row=db.query_one("SELECT t.stage,t.paused_at_us,g.paused,g.accepting,(SELECT count(*) FROM qwiz_round_stand.ordinary_final_results WHERE room=t.room),(SELECT score FROM qwiz_round_stand.teams WHERE room=t.room AND id=1) FROM qwiz_round_stand.geography_timeline t JOIN qwiz_geo_stand.rooms g ON g.id=t.geo_room WHERE t.room=$1::text::uuid AND t.card=2",&[&room]).unwrap();
                    assert_eq!(row.get::<_,String>(0),stage);
                    assert!(row.get::<_,Option<i64>>(1).is_none());
                    assert!(!row.get::<_,bool>(2)&&!row.get::<_,bool>(3));
                    assert_eq!(row.get::<_,i64>(4),1);
                    assert_eq!(row.get::<_,i32>(5),points);
                    println!("linked geography final: stage {stage}, player points {points}, actual answers {answers}");
                };
                assert_eq!(control("pause",ordinary(3)["control_revision"].clone()).0,200);
                assert_eq!(ordinary(3)["paused"],true);
                assert_eq!(geo(1).2,json!({"active":false}));
                if noise==Some("geography_finish_intro"){
                    assert_eq!(control("finish",ordinary(3)["control_revision"].clone()).0,200);
                    check_final(&mut db,20,1,"cancelled");
                    assert_eq!(db.query_one("SELECT count(*) FROM qwiz_geo_stand.runs WHERE room=$1",&[&stamp]).unwrap().get::<_,i64>(0),0);
                    return
                }
                assert_eq!(control("resume",ordinary(3)["control_revision"].clone()).0,200);
                assert_eq!(ordinary(3)["paused"],false);
                if all_excluded{
                    assert_eq!(next().0,200);
                    for i in 0..3{assert_eq!(geo(i).2,json!({"active":false,"eligible":false}));}
                    assert_eq!(projector().2["players"],0);
                    let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
                    let mut clock=Worker::attach(&mut l,&mut w).unwrap();
                    for _ in 0..5{clock.step(Duration::from_millis(20)).unwrap();}
                    assert_eq!(db.query_one("SELECT stage FROM qwiz_round_stand.geography_timeline WHERE room=$1::text::uuid AND card=2",&[&room]).unwrap().get::<_,String>(0),"playing");
                    assert_eq!(db.query_one("SELECT count(*) FROM qwiz_geo_stand.runs WHERE room=$1",&[&stamp]).unwrap().get::<_,i64>(0),0);
                    let mut t=db.transaction().unwrap();
                    let end:i64=t.query_one("SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint-1",&[]).unwrap().get(0);
                    t.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid",&[&room,&end]).unwrap();
                    t.execute("UPDATE qwiz_geo_stand.rooms SET deadline_us=$2 WHERE id=$1",&[&stamp,&end]).unwrap();
                    t.commit().unwrap();
                    let started=Instant::now();
                    loop{
                        if db.query_one("SELECT stage FROM qwiz_round_stand.geography_timeline WHERE room=$1::text::uuid AND card=2",&[&room]).unwrap().get::<_,String>(0)=="stats"{break}
                        assert!(started.elapsed()<Duration::from_secs(3));
                        clock.step(Duration::from_millis(50)).unwrap();
                    }
                    assert_eq!(ordinary(3)["round_results"]["players"],json!([]));
                    assert_eq!(db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id)",&[&room]).unwrap().get::<_,Vec<i32>>(0),vec![20,30]);
                    assert_eq!(next().0,200);assert_eq!(ordinary(0)["phase"],"countdown");
                    assert_eq!(ordinary(0)["roulette_skip"],false);
                    println!("linked geography all excluded: no premature completion, zero awards, timeout and return passed");
                    return
                }
                // Missing saved deck prevents activation atomically.
                let saved:Value=db.query_one("DELETE FROM qwiz_geo_stand.saved_geo_decks WHERE room=$1 AND card=2 AND player=12 RETURNING tasks",&[&stamp]).unwrap().get(0);
                assert_eq!(next().0,409);
                assert_eq!(ordinary(3)["activity"]["type"],"card_intro");
                assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.geography_timeline_members WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),0);
                db.execute("INSERT INTO qwiz_geo_stand.saved_geo_decks VALUES($1,2,12,$2)",&[&stamp,&saved]).unwrap();
                assert_eq!(next().0,200);
                assert_eq!(ordinary(3)["activity"]["settings"]["arcade_mode"],"russia_map");
                for i in [1,3]{assert_eq!(ordinary(i)["duration"],60);}
                let p=ordinary_projector();assert_eq!(p.0,200);assert_eq!(p.2["duration"],60);
                assert_eq!(geo(0).2,json!({"active":false,"eligible":false}));
                assert_eq!(geo(2).2,json!({"active":false,"eligible":false}));
                assert_eq!(geo(1).2["active"],true);
                assert_eq!(projector().2["players"],1);
                db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
                assert_eq!(projector().2,json!({"active":false}));
                db.execute("UPDATE qwiz_round_stand.display SET show_projector=true WHERE room=$1::text::uuid",&[&room]).unwrap();
                db.execute("DELETE FROM qwiz_round_stand.access WHERE room=$1::text::uuid AND user_id=$2",&[&room,&roles[1].0]).unwrap();
                assert_eq!(geo(1).0,403);
                db.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,2)",&[&room,&roles[1].0]).unwrap();
                let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
                let mut clock=Worker::attach(&mut l,&mut w).unwrap();
                let first_tag=read_etag(&geo(1).1).to_owned();
                if noise==Some("geography_auto"){
                    let mut revoker=config().connect(postgres::NoTls).unwrap();
                    let mut revoked=revoker.transaction().unwrap();
                    let pid:i32=revoked.query_one("SELECT pg_backend_pid()",&[]).unwrap().get(0);
                    revoked.execute("DELETE FROM qwiz_round_stand.access WHERE room=$1::text::uuid AND user_id=$2",&[&room,&roles[1].0]).unwrap();
                    let (blocked,status)=std::thread::scope(|s|{
                        let pending=s.spawn(||rpc_wire(addr,"qwiz_geo_play",Some(&tokens[1]),&[("If-Match",&first_tag),("Idempotency-Key","00000000000000000000000000000995")],json!({"p_room":room,"p_answer":"r_a"})).0);
                        let started=Instant::now();
                        let mut blocked=false;
                        while started.elapsed()<Duration::from_secs(2){
                            if db.query_one("SELECT EXISTS(SELECT FROM pg_stat_activity a WHERE $1=ANY(pg_blocking_pids(a.pid)))",&[&pid]).unwrap().get::<_,bool>(0){blocked=true;break}
                            std::thread::sleep(Duration::from_millis(10));
                        }
                        revoked.commit().unwrap();
                        (blocked,pending.join().unwrap())
                    });
                    assert!(blocked,"answer did not lock canonical access row");
                    assert_eq!(status,403);
                    assert_eq!(db.query_one("SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=$1",&[&stamp]).unwrap().get::<_,i64>(0),0);
                    db.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,2)",&[&room,&roles[1].0]).unwrap();
                    println!("linked geography revoke race: waiting answer denied after revocation, no receipt");
                }
                let before:i64=db.query_one("SELECT updated_us FROM qwiz_geo_stand.runs WHERE room=$1 AND card=2 AND player=12",&[&stamp]).unwrap().get(0);
                let revision=ordinary(3)["control_revision"].clone();
                assert_eq!(control("pause",revision.clone()).0,200);
                assert_eq!(control("resume",revision).0,409);
                let frozen=geo(1);
                assert_eq!(frozen.2["paused"],true);
                assert_eq!(projector().2["paused"],true);
                let freeze=db.query_one("SELECT t.paused_at_us,g.pause_remaining_ms,d.pause_remaining_us,r.deadline_us FROM qwiz_round_stand.geography_timeline t JOIN qwiz_geo_stand.rooms g ON g.id=t.geo_room JOIN qwiz_round_stand.rooms r ON r.id=t.room JOIN qwiz_round_stand.display d ON d.room=t.room WHERE t.room=$1::text::uuid AND t.card=2",&[&room]).unwrap();
                let pause_at:i64=freeze.get(0);
                let left:i64=freeze.get(2);
                assert_eq!(freeze.get::<_,i64>(1)*1000,left);
                assert!(freeze.get::<_,Option<i64>>(3).is_none());
                std::thread::sleep(Duration::from_millis(1100));
                assert_eq!(geo(1).2["remaining"],frozen.2["remaining"]);
                let p=rpc_wire(addr,"qwiz_geo_play",Some(&tokens[1]),&[("If-Match",&first_tag),("Idempotency-Key","00000000000000000000000000000701")],json!({"p_room":room,"p_answer":"r_a"}));
                assert_eq!(p.0,200,"{}",p.2);
                assert_eq!(p.2["paused"],true);
                assert_eq!(p.2["last_award"],0);
                assert_eq!(p.2["index"],0);
                assert_eq!(control("resume",ordinary(3)["control_revision"].clone()).0,200);
                let resumed=db.query_one("SELECT g.deadline_us,r.deadline_us,n.updated_us,t.paused_at_us,g.paused,r.paused FROM qwiz_round_stand.geography_timeline t JOIN qwiz_geo_stand.rooms g ON g.id=t.geo_room JOIN qwiz_round_stand.rooms r ON r.id=t.room JOIN qwiz_geo_stand.runs n ON (n.room,n.card,n.generation)=(g.id,g.card,g.generation) WHERE t.room=$1::text::uuid AND t.card=2 AND n.player=12",&[&room]).unwrap();
                let end:i64=resumed.get(0);
                assert_eq!(end,resumed.get::<_,i64>(1));
                assert_eq!(resumed.get::<_,i64>(2)-before,end-left.max(1000)-pause_at);
                assert!(resumed.get::<_,Option<i64>>(3).is_none());
                assert!(!resumed.get::<_,bool>(4)&&!resumed.get::<_,bool>(5));
                assert_eq!(geo(1).2["paused"],false);
                println!("linked geography pause: frozen player clock, stale revision, denied award and exact resumed deadline passed");
                let journal=|after:i64|rpc_wire(addr,"qwiz_room_events",Some(&tokens[1]),&[],json!({"p_room":room,"p_after":after}));
                let mut cursor=journal(0).2["head"].as_i64().unwrap();
                let host_journal=rpc_wire(addr,"qwiz_room_events",Some(&tokens[3]),&[],json!({"p_room":room,"p_after":cursor}));
                assert_eq!(host_journal.0,200,"canonical ordinary host must see linked map journal");
                assert_eq!(host_journal.2["events"],json!([]));
                for n in 0..if manual_geo||race_geo||noise==Some("geography_finish_play"){1}else{2}{
                    let snap=geo(1);
                    let id=format!("{:032x}",700+n);
                    let answer=rpc_wire(addr,"qwiz_geo_play",Some(&tokens[1]),&[("If-Match",read_etag(&snap.1)),("Idempotency-Key",&id)],json!({"p_room":room,"p_answer":"r_a"}));
                    assert_eq!(answer.0,200,"{}",answer.2);
                    assert_eq!(answer.2["last_award"],10);
                    let page=journal(cursor);assert_eq!(page.0,200);
                    assert_eq!(page.2["head"],cursor+1);
                    assert_eq!(page.2["events"],json!([{"seq":cursor+1,"source":"geography","kind":"state_changed"}]));
                    cursor+=1;
                    let replay=rpc_wire(addr,"qwiz_geo_play",Some(&tokens[1]),&[("If-Match",read_etag(&snap.1)),("Idempotency-Key",&id)],json!({"p_room":room,"p_answer":"r_a"}));
                    assert_eq!(replay.0,200);assert!(replay.1.contains("x-qwiz-replayed: true"));
                    assert_eq!(journal(cursor).2["head"],cursor);
                }
                println!("geography journal: each committed answer invalidates once, receipt replay silent");
                if race_geo{
                    // Four warm clients share the existing four-worker HTTP
                    // stand. No test traffic is sent to the live application.
                    let read_gate=std::sync::Barrier::new(4);
                    let mut samples=std::thread::scope(|s|{
                        let handles:Vec<_>=(0..4).map(|role|{
                            let (gate,geo,ordinary,projector)=(&read_gate,&geo,&ordinary,&projector);
                            s.spawn(move||{
                                let read=||match role{
                                    0|1=>{let r=geo(1);assert_eq!(r.0,200);assert_eq!(r.2["index"],1);},
                                    2=>{assert_eq!(ordinary(3)["activity"]["settings"]["arcade_mode"],"russia_map");},
                                    _=>{let r=projector();assert_eq!(r.0,200);assert_eq!(r.2["players"],1);}
                                };
                                read();gate.wait();
                                (0..20).map(|_|{let start=Instant::now();read();start.elapsed().as_micros() as u64}).collect::<Vec<_>>()
                            })
                        }).collect();
                        handles.into_iter().flat_map(|h|h.join().unwrap()).collect::<Vec<_>>()
                    });
                    samples.sort_unstable();
                    assert_eq!(samples.len(),80);
                    println!("linked geography warm mixed reads: 4 clients, {} successful, p50 {} us, p95 {} us, max {} us",samples.len(),samples[39],samples[75],samples[79]);
                    let race_deadline=if noise==Some("geography_race_deadline"){
                        // Obtain a genuine checked-control revision while the
                        // deadline is still open. Expired ordinary reads are
                        // intentionally fail-closed until the server tick.
                        let mut t=db.transaction().unwrap();
                        let end:i64=t.query_one("SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint+2000000",&[]).unwrap().get(0);
                        t.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid",&[&room,&end]).unwrap();
                        t.execute("UPDATE qwiz_geo_stand.rooms SET deadline_us=$2 WHERE id=$1",&[&stamp,&end]).unwrap();
                        t.commit().unwrap();
                        Some(end)
                    }else{None};
                    let last=read_etag(&geo(1).1).to_owned();
                    let rev=ordinary(3)["control_revision"].clone();
                    assert_eq!(rev.as_str().map(str::len),Some(32));
                    if let Some(end)=race_deadline{
                        db.query_one("SELECT pg_sleep(greatest(0,($1::bigint-(extract(epoch FROM clock_timestamp())*1000000)::bigint)::double precision/1000000))",&[&end]).unwrap();
                        assert!(db.query_one("SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint >= $1",&[&end]).unwrap().get::<_,bool>(0));
                    }
                    let gate=std::sync::Barrier::new(3);
                    let race_start=Instant::now();
                    let (answer,host)=std::thread::scope(|s|{
                        let worker=s.spawn(||{
                            let mut l=config().connect(postgres::NoTls).unwrap();
                            let mut w=config().connect(postgres::NoTls).unwrap();
                            let mut worker=Worker::attach(&mut l,&mut w).unwrap();
                            gate.wait();
                            worker.step(Duration::from_millis(250)).unwrap();
                        });
                        let a=s.spawn(||{
                            gate.wait();
                            rpc_wire(addr,"qwiz_geo_play",Some(&tokens[1]),&[("If-Match",&last),("Idempotency-Key","00000000000000000000000000000997")],json!({"p_room":room,"p_answer":"r_a"}))
                        });
                        let h=s.spawn(||{gate.wait();control("finish",rev.clone())});
                        let result=(a.join().unwrap(),h.join().unwrap());
                        worker.join().unwrap();result
                    });
                    assert!(matches!(answer.0,200|403|409|412),"{}",answer.2);
                    assert!(matches!(host.0,200|409),"{}",host.2);
                    if ordinary(3)["phase"]!="finished"{
                        assert_eq!(control("finish",ordinary(3)["control_revision"].clone()).0,200);
                    }
                    let earned=db.query_one("SELECT score,correct,(SELECT count(*) FROM qwiz_geo_stand.receipts WHERE room=n.room AND card=n.card AND generation=n.generation AND jsonb_typeof(payload#>'{last_answer,correct}')='boolean') FROM qwiz_geo_stand.runs n WHERE room=$1 AND card=2 AND player=12",&[&stamp]).unwrap();
                    let points:i32=earned.get(0);let correct:i32=earned.get(1);let answers:i64=earned.get(2);
                    assert!(matches!(points,10|20));
                    if noise==Some("geography_race_deadline"){assert_eq!(points,10);}
                    assert_eq!(points,correct*10);assert_eq!(answers,i64::from(correct));
                    check_final(&mut db,20+points,1+correct,"stats");
                    assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.ordinary_round_results WHERE room=$1::text::uuid AND card=2",&[&room]).unwrap().get::<_,i64>(0),1);
                    assert_eq!(db.query_one("SELECT (payload->'players'->0->>'score')::int FROM qwiz_round_stand.ordinary_round_results WHERE room=$1::text::uuid AND card=2",&[&room]).unwrap().get::<_,i32>(0),points);
                    println!("linked geography settlement race: {:?}, answer {}, host {}, earned {}, elapsed {} us",noise,answer.0,host.0,points,race_start.elapsed().as_micros());
                    return
                }
                if noise==Some("geography_finish_play"){
                    assert_eq!(control("pause",ordinary(3)["control_revision"].clone()).0,200);
                    let rev=ordinary(3)["control_revision"].clone();
                    assert_eq!(control("finish",rev.clone()).0,200);
                    assert_ne!(control("finish",rev).0,200);
                    check_final(&mut db,30,2,"stats");
                    assert_eq!(db.query_one("SELECT current_index FROM qwiz_geo_stand.runs WHERE room=$1 AND card=2 AND player=12",&[&stamp]).unwrap().get::<_,i32>(0),1);
                    return
                }
                if manual_geo{
                    assert_eq!(control("pause",ordinary(3)["control_revision"].clone()).0,200);
                    let rev=ordinary(3)["control_revision"].clone();
                    assert_eq!(control("next",rev.clone()).0,200);
                    assert_eq!(control("next",rev).0,409);
                    assert_eq!(ordinary(3)["activity"]["type"],"round_stats");
                    assert_eq!(ordinary(3)["paused"],false);
                    let state=db.query_one("SELECT t.stage,t.paused_at_us,g.paused,g.accepting,n.current_index,n.score,n.correct FROM qwiz_round_stand.geography_timeline t JOIN qwiz_geo_stand.rooms g ON g.id=t.geo_room JOIN qwiz_geo_stand.runs n ON (n.room,n.card,n.generation)=(g.id,g.card,g.generation) WHERE t.room=$1::text::uuid AND t.card=2",&[&room]).unwrap();
                    assert_eq!(state.get::<_,String>(0),"stats");
                    assert!(state.get::<_,Option<i64>>(1).is_none());
                    assert!(!state.get::<_,bool>(2)&&!state.get::<_,bool>(3));
                    assert_eq!((state.get::<_,i32>(4),state.get::<_,i32>(5),state.get::<_,i32>(6)),(2,10,1));
                    println!("linked geography manual Next: paused last task skipped, one settlement, stale control denied");
                }
                let started=Instant::now();
                loop{
                    let stage:String=db.query_one("SELECT stage FROM qwiz_round_stand.geography_timeline WHERE room=$1::text::uuid AND card=2",&[&room]).unwrap().get(0);
                    if stage=="stats"{break}
                    assert!(started.elapsed()<Duration::from_secs(3),"linked completion did not wake ordinary clock");
                    clock.step(Duration::from_millis(50)).unwrap();
                }
                assert_eq!(geo(1).2,json!({"active":false}));
                assert_eq!(projector().2,json!({"active":false}));
                assert_eq!(ordinary(3)["activity"]["type"],"round_stats");
                assert_eq!(ordinary(3)["round_results"]["players"].as_array().unwrap().len(),1);
                assert_eq!(ordinary(3)["round_results"]["players"][0]["score"],if manual_geo{10}else{20});
                assert_eq!(ordinary(3)["round_results"]["players"][0]["answers"],if manual_geo{1}else{2});
                assert_eq!(ordinary(3)["duration"],8);
                let p=ordinary_projector();assert_eq!(p.0,200);assert_eq!(p.2["duration"],8);
                assert!(p.2["round_results"].get("players").is_none());
                assert!(p.2["round_results"].get("player_unit").is_none());
                assert_eq!(p.2["round_results"]["teams"],ordinary(3)["round_results"]["teams"]);
                assert_eq!(control("pause",ordinary(3)["control_revision"].clone()).0,200);
                assert_eq!(ordinary(3)["paused"],true);
                if noise==Some("geography_finish_stats"){
                    assert_eq!(control("finish",ordinary(3)["control_revision"].clone()).0,200);
                    check_final(&mut db,40,3,"stats");
                    return
                }
                assert_eq!(control("resume",ordinary(3)["control_revision"].clone()).0,200);
                assert_eq!(ordinary(3)["paused"],false);
                assert_eq!(db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id)",&[&room]).unwrap().get::<_,Vec<i32>>(0),if manual_geo{vec![30,30]}else{vec![40,30]});
                if multiple {
                    assert_eq!(next().0,200);
                    assert_eq!(ordinary(3)["activity"]["type"],"card_intro");
                    assert_eq!(ordinary(3)["activity"]["settings"]["queued_settings"]["seconds"],20);
                    assert_eq!(geo(0).2,json!({"active":false}));
                    assert_eq!(next().0,200);
                    assert_eq!(ordinary(3)["activity"]["settings"]["geo_count"],1);
                    assert_eq!(ordinary(3)["duration"],45);
                    assert_eq!(ordinary_projector().2["duration"],45);
                    assert_eq!(projector().2["players"],3);
                    for i in 0..3{assert_eq!(geo(i).2["active"],true);assert_eq!(geo(i).2["total"],1);assert_eq!(geo(i).2["question_seconds"],20);}
                    assert_ne!(read_etag(&geo(1).1),first_tag.as_str());
                    let stale=rpc_wire(addr,"qwiz_geo_play",Some(&tokens[1]),&[("If-Match",&first_tag),("Idempotency-Key","00000000000000000000000000000999")],json!({"p_room":room,"p_answer":"r_a"}));
                    assert!(matches!(stale.0,403|409|412),"{}",stale.2);
                    let snap=geo(2);
                    let answer=rpc_wire(addr,"qwiz_geo_play",Some(&tokens[2]),&[("If-Match",read_etag(&snap.1)),("Idempotency-Key","00000000000000000000000000000998")],json!({"p_room":room,"p_answer":"r_a"}));
                    assert_eq!(answer.0,200,"{}",answer.2);
                    assert_eq!(answer.2["last_award"],10);
                    // Only move the test wall-clock deadline; actual timeout
                    // and settlement belong to the ordinary server worker.
                    let mut t=db.transaction().unwrap();
                    let end:i64=t.query_one("SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint-1",&[]).unwrap().get(0);
                    t.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid",&[&room,&end]).unwrap();
                    t.execute("UPDATE qwiz_geo_stand.rooms SET deadline_us=$2 WHERE id=$1",&[&stamp,&end]).unwrap();
                    t.commit().unwrap();
                    let started=Instant::now();
                    loop{
                        let stage:String=db.query_one("SELECT stage FROM qwiz_round_stand.geography_timeline WHERE room=$1::text::uuid AND card=3",&[&room]).unwrap().get(0);
                        if stage=="stats"{break}
                        assert!(started.elapsed()<Duration::from_secs(3),"second map did not settle on timeout");
                        clock.step(Duration::from_millis(50)).unwrap();
                    }
                    assert_eq!(ordinary(3)["round_results"]["players"].as_array().unwrap().len(),3);
                    assert_eq!(ordinary(3)["duration"],10);
                    assert_eq!(ordinary_projector().2["duration"],10);
                    println!("linked geography wire: intro 10s, play 60/45s, stats 8/10s, aggregate-only projection");
                    assert_eq!(ordinary(3)["round_results"]["players"][0]["score"],10);
                    assert_eq!(db.query_one("SELECT ARRAY(SELECT geo_generation FROM qwiz_round_stand.geography_timeline WHERE room=$1::text::uuid ORDER BY card)",&[&room]).unwrap().get::<_,Vec<i64>>(0),vec![11,12]);
                    assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.geography_timeline_members WHERE room=$1::text::uuid",&[&room]).unwrap().get::<_,i64>(0),6);
                    println!("multiple geography visits: independent settings, restored roster, stale fence and timeout passed");
                }
                assert_eq!(next().0,200);
                assert_eq!(ordinary(0)["phase"],"countdown");
                assert_eq!(ordinary(0)["roulette_skip"],false);
                assert_eq!(ordinary(2)["roulette_skip"],false);
                assert_eq!(next().0,200);
                assert_eq!(ordinary(0)["phase"],"question");
                assert_eq!(db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id)",&[&room]).unwrap().get::<_,Vec<i32>>(0),if multiple{vec![40,40]}else if manual_geo{vec![30,30]}else{vec![40,30]});
                if multiple{
                    assert_eq!(control("finish",ordinary(3)["control_revision"].clone()).0,200);
                    check_final(&mut db,40,3,"stats");
                    let state=ordinary(3);
                    let p=state["public_stats"]["players"].as_array().unwrap().iter().find(|p|p["nickname"]=="Player 3").unwrap();
                    assert_eq!(p["score"],10);assert_eq!(p["answers"],1);
                }
                println!("ordinary geography roundtrip: roulette exclusions, missing deck rollback, scope, early timer settlement and return passed");
                return
            }
            // Prepared explicit handoff only: independent geography authority fixture.
            db.execute("UPDATE qwiz_geo_stand.rooms SET card=2,generation=11,accepting=true,deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000 WHERE id=$1",&[&stamp]).unwrap();
            assert_eq!(geo(0).2,json!({"active":false,"eligible":false}));
            assert_eq!(geo(2).2,json!({"active":false,"eligible":false}));
            assert_eq!(geo(1).2["active"],true);assert_eq!(projector().2["players"],1);
            db.execute("UPDATE qwiz_geo_stand.rooms SET card=3,generation=12 WHERE id=$1",&[&stamp]).unwrap();
            assert_eq!(geo(0).2["active"],true);assert_eq!(geo(2).2["active"],true);
            assert_eq!(projector().2["players"],3);
            let phase=json!({"Intermission":{"card":3,"kind":"round","title":"Map","settings":{"arcade_mode":"russia_map"}}});
            db.execute("INSERT INTO qwiz_geo_stand.runtime_rooms(id,generation,phase,timeline,question_index,entered_us,deadline_us,bound) VALUES($1,12,$2,'[]',0,0,NULL,false)",&[&stamp,&phase]).unwrap();
            let events=rpc_wire(addr,"qwiz_room_events",Some(&tokens[0]),&[],json!({"p_room":room,"p_after":0}));
            assert_eq!(events.0,200);
            assert!(events.2["events"].as_array().unwrap().iter().any(|e|e["source"]=="geography"));
            assert!(events.2["events"].as_array().unwrap().iter().any(|e|e["source"]=="ordinary"));

            // Journal authorization is evaluated on every read, not just the
            // first subscription. Both linked authorities must grant access.
            let journal=|i:Option<usize>,after:i64|rpc_wire(addr,"qwiz_room_events",i.map(|j|tokens[j].as_str()),&[],json!({"p_room":room,"p_after":after}));
            let head=events.2["head"].as_i64().unwrap();
            assert_eq!(journal(None,head).0,401);
            assert_eq!(journal(Some(0),-1).0,400);
            assert_eq!(journal(Some(0),9007199254740992).0,400);
            assert_eq!(journal(Some(3),head).0,403); // ordinary host only
            assert_eq!(rpc_wire(addr,"qwiz_room_events",Some(&tokens[0]),&[],json!({"p_room":run_sid(stamp,9999),"p_after":0})).0,403);
            assert_eq!(journal(Some(0),0).2,events.2); // stable replay
            db.execute("DELETE FROM qwiz_geo_stand.player_access WHERE room=$1 AND user_id=$2",&[&stamp,&roles[0].0]).unwrap();
            assert_eq!(journal(Some(0),head).0,403);
            assert_eq!(journal(Some(1),head).0,200);
            db.execute("INSERT INTO qwiz_geo_stand.player_access VALUES($1,$2,11,'owner')",&[&stamp,&roles[0].0]).unwrap();
            assert_eq!(journal(Some(0),head).0,200);
            db.execute("DELETE FROM qwiz_round_stand.access WHERE room=$1::text::uuid AND user_id=$2",&[&room,&roles[0].0]).unwrap();
            assert_eq!(journal(Some(0),head).0,403);
            db.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,1)",&[&room,&roles[0].0]).unwrap();
            assert_eq!(journal(Some(0),head).0,200);
            db.execute("INSERT INTO qwiz_geo_stand.host_owners VALUES($1,$2)",&[&stamp,&roles[3].0]).unwrap();
            assert_eq!(journal(Some(3),head).0,200);
            db.execute("DELETE FROM qwiz_geo_stand.host_owners WHERE room=$1",&[&stamp]).unwrap();
            assert_eq!(journal(Some(3),head).0,403);
            db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[0].1]).unwrap();
            assert_eq!(journal(Some(0),head).0,403);
            db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()+interval '5 minutes' WHERE id=$1",&[&roles[0].1]).unwrap();
            assert_eq!(journal(Some(0),head).0,200);

            // Transactional NOTIFY is a wake hint only. A rollback must not
            // publish it or consume a sequence, and a commit must publish it.
            use postgres::fallible_iterator::FallibleIterator;
            let mut listener=config().connect(postgres::NoTls).unwrap();
            listener.batch_execute("LISTEN qwiz_room_events_v1").unwrap();
            let mut rolled=db.transaction().unwrap();
            rolled.query_one("SELECT qwiz_round_stand.emit_room_event($1::text::uuid,'geography')",&[&room]).unwrap();
            assert_eq!(journal(Some(0),head).2["head"],head);
            rolled.rollback().unwrap();
            assert!(listener.notifications().timeout_iter(Duration::from_millis(50)).next().unwrap().is_none());
            assert_eq!(journal(Some(0),head).2["head"],head);
            db.query_one("SELECT qwiz_round_stand.emit_room_event($1::text::uuid,'ordinary')",&[&room]).unwrap();
            let notice=listener.notifications().timeout_iter(Duration::from_secs(2)).next().unwrap().unwrap();
            assert_eq!(notice.channel(),"qwiz_room_events_v1");
            assert_eq!(notice.payload(),room);
            let committed=journal(Some(0),head);
            assert_eq!(committed.0,200);
            assert_eq!(committed.2["next"],head+1);

            // Independent database sessions append both source types to a
            // single monotonic cursor without lost or duplicate sequence IDs.
            let barrier=std::sync::Barrier::new(2);
            std::thread::scope(|s|{
                let writes:Vec<_>=["ordinary","geography"].into_iter().map(|source|{
                    let room=&room;let barrier=&barrier;
                    s.spawn(move||{
                        let mut connection=config().connect(postgres::NoTls).unwrap();
                        barrier.wait();
                        for _ in 0..8{
                            connection.query_one("SELECT qwiz_round_stand.emit_room_event($1::text::uuid,$2)",&[room,&source]).unwrap();
                        }
                    })
                }).collect();
                for write in writes{write.join().unwrap();}
            });
            let batch=journal(Some(0),head+1);
            assert_eq!(batch.0,200);
            let entries=batch.2["events"].as_array().unwrap();
            assert_eq!(entries.len(),16);
            for (i,e) in entries.iter().enumerate(){
                assert_eq!(e["seq"],head+2+i as i64);
                assert_eq!(e["kind"],"state_changed");
                assert_eq!(e.as_object().unwrap().len(),3);
            }
            assert_eq!(entries.iter().filter(|e|e["source"]=="ordinary").count(),8);
            assert_eq!(entries.iter().filter(|e|e["source"]=="geography").count(),8);
            assert_eq!(batch.2["next"],head+17);
            assert_eq!(batch.2["more"],false);
            assert_eq!(journal(Some(0),head+17).2["events"],json!([]));
            println!("room journal: linked scope revocation, session expiry, committed NOTIFY and 16 concurrent appends passed");

            db.execute("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid",&[&room]).unwrap();
            db.execute("UPDATE qwiz_geo_stand.rooms SET accepting=false WHERE id=$1",&[&stamp]).unwrap();
            return;
        }
        if automatic{
            let results=ordinary(3)["round_results"].clone();
            assert_eq!(results["mode"],"roulette");
            assert_eq!(results["players"].as_array().unwrap().len(),3);
            assert_eq!(next().0,200);
            assert_eq!(ordinary(0)["roulette_skip"],true);
            assert_eq!(ordinary(1)["roulette_skip"],empty_roster);
            if let Some(kind)=native{
                assert_eq!(ordinary(3)["activity"]["type"],"card_intro");
                assert_eq!(next().0,200);
                let mode=if kind=="secret"{"sequence_memory"}else{kind};
                assert_eq!(ordinary(3)["activity"]["settings"]["arcade_mode"],mode);
                let first=read(Some(1));assert_eq!(first.0,200);assert_eq!(first.2["mode"],mode);
                assert_eq!(read(None).0,403);
                let skipped=read(Some(0));assert_eq!(skipped.0,200);assert_eq!(skipped.2["mode"],mode);
                if kind=="captain"{assert_eq!(skipped.2["extra"]["tiles"],json!([]));}
                let mut samples=Vec::new();
                for _ in 0..60{
                    let at=Instant::now();let got=read(Some(1));samples.push(at.elapsed().as_micros());
                    assert_eq!(got.0,200);assert_eq!(got.2["mode"],mode);
                }
                samples.sort_unstable();
                println!("ARCADE_WARM_READ mode={kind} empty={empty_roster} samples=60 p50_us={} p95_us={}",samples[29],samples[56]);
                let member_sql=format!("SELECT player FROM qwiz_round_stand.{kind}_members WHERE room=$1::text::uuid ORDER BY player");
                let members:Vec<i64>=db.query(&member_sql,&[&room]).unwrap().iter().map(|r|r.get(0)).collect();
                assert_eq!(members,if empty_roster{vec![]}else{vec![2]});
                if kind!="secret"{
                    let sql=if kind=="blitz"{"SELECT player FROM qwiz_round_stand.blitz_members WHERE room=$1::text::uuid AND captain"}else{"SELECT player FROM qwiz_round_stand.captain_boards WHERE room=$1::text::uuid"};
                    let captains:Vec<i64>=db.query(sql,&[&room]).unwrap().iter().map(|r|r.get(0)).collect();
                    assert_eq!(captains,members);
                }
                let submit=|i:usize|match kind{
                    "secret"=>rpc_wire(addr,"qwiz_secret_code_submit",Some(&tokens[i]),&[],json!({"p_room":room,"p_answer":["red","blue","red","green"]})),
                    "blitz"=>rpc_wire(addr,"qwiz_consensus_vote",Some(&tokens[i]),&[],json!({"p_room":room,"p_choice":0,"p_phase":"vote"})),
                    _=>rpc_wire(addr,"qwiz_arcade_play",Some(&tokens[i]),&[],json!({"p_room":room,"p_action":"flip","p_tile":0}))
                };
                let shift=format!("UPDATE qwiz_round_stand.{kind}_runs SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-$2 WHERE room=$1::text::uuid");
                db.execute(&shift,&[&room,&if kind=="secret"{22_000_000_i64}else{4_000_000_i64}]).unwrap();
                assert_eq!(submit(0).0,403);assert_eq!(submit(2).0,403);
                if empty_roster{assert_eq!(submit(1).0,403);}
                // Let the card expire without a valid response; no points or awards.
                db.execute(&shift,&[&room,&61_000_000_i64]).unwrap();
                db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
                // An expired unsettled snapshot intentionally has no control
                // revision. Use the autonomous worker, not an invalid RPC.
                let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
                let mut clock=Worker::attach(&mut l,&mut w).unwrap();
                let started=Instant::now();
                let settled_sql=format!("SELECT awarded_us IS NOT NULL FROM qwiz_round_stand.{kind}_runs WHERE room=$1::text::uuid");
                loop{
                    assert!(started.elapsed()<Duration::from_secs(3),"unsettled {kind}, empty={empty_roster}");
                    clock.step(Duration::from_millis(50)).unwrap();
                    if db.query_one(&settled_sql,&[&room]).unwrap().get::<_,bool>(0){break}
                }
                drop(clock);
                let award_sql=format!("SELECT count(*) FROM qwiz_round_stand.{kind}_awards WHERE room=$1::text::uuid");
                assert_eq!(db.query_one(&award_sql,&[&room]).unwrap().get::<_,i64>(0),0);
                assert_eq!(db.query_one("SELECT ARRAY(SELECT score FROM qwiz_round_stand.teams WHERE room=$1::text::uuid ORDER BY id)",&[&room]).unwrap().get::<_,Vec<i32>>(0),vec![20,30]);
                assert_eq!(next().0,200);
                assert_eq!(ordinary(0)["phase"],"countdown");
                assert_eq!(ordinary(0)["roulette_skip"],false);
                assert!(read(Some(1)).2["mode"].is_null()); // no stale arcade frame
                assert_eq!(next().0,200);
                assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1",&[&room]).unwrap().get::<_,i64>(0),3);
                assert_eq!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"finish","p_revision":ordinary(3)["control_revision"]})).0,200);
                return;
            }
            if let Some(mode)=noise{
                let hall=mode=="hall"||mode=="empty";let empty=mode=="empty";
                let state=ordinary(3);assert_eq!(state["phase"],"intermission");
                assert_eq!(state["activity"]["settings"]["arcade_mode"],"noise");
                let attempt=state["activity"]["settings"]["_noise_attempt"].as_str().unwrap().to_owned();
                let row=db.query_one("SELECT r.deadline_us-a.started_us,ARRAY(SELECT player FROM qwiz_round_stand.noise_members WHERE attempt=a.id ORDER BY player),(SELECT count(*) FROM qwiz_round_stand.noise_teams WHERE attempt=a.id),a.hall_source IS NULL FROM qwiz_round_stand.noise_attempts a JOIN qwiz_round_stand.rooms r ON r.id=a.room WHERE a.id=$1::text::uuid",&[&attempt]).unwrap();
                assert_eq!(row.get::<_,i64>(0),if empty{33000000}else{38000000});
                assert_eq!(row.get::<_,Vec<i64>>(1),if empty{vec![]}else{vec![2]});
                assert_eq!(row.get::<_,i64>(2),if empty{0}else{1});assert!(row.get::<_,bool>(3));
                let snapshot=||rpc_wire(addr,"qwiz_noise_snapshot",Some(&tokens[1]),&[],json!({"p_code":code})).2;
                let source=run_sid(stamp,2900);
                let claim=||rpc_wire(addr,"qwiz_noise_claim",Some(&tokens[3]),&[],json!({"p_attempt":attempt,"p_instance":source}));
                let submit=|i:usize|rpc_wire(addr,"qwiz_noise_submit",Some(&tokens[i]),&[],json!({"p_attempt":attempt,"p_slot":0,"p_quiet":20,"p_observed":25,"p_instance":if hall{Some(&source)}else{None}}));
                assert_eq!(snapshot()["mode"],if hall{"hall"}else{"devices"});
                assert_eq!(snapshot()["teams"].as_array().unwrap().len(),if empty{0}else{1});
                assert!(snapshot()["rating"].is_null());
                if mode=="cancel"{
                    assert_eq!(next().0,200);
                    assert!(db.query_one("SELECT cancelled AND settled_us IS NOT NULL FROM qwiz_round_stand.noise_attempts WHERE id=$1::text::uuid",&[&attempt]).unwrap().get::<_,bool>(0));
                }else{
                    if hall&&!empty{assert_eq!(claim().2,true);}
                    db.execute("UPDATE qwiz_round_stand.noise_attempts SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-26000000 WHERE id=$1::text::uuid",&[&attempt]).unwrap();
                    assert_eq!(submit(0).2,false);assert_eq!(submit(2).2,false);
                    assert_eq!(submit(if hall{3}else{1}).2,!empty);
                    // Synthetic wall-clock shift, real autonomous worker transition.
                    db.execute("UPDATE qwiz_round_stand.noise_attempts SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-39000000 WHERE id=$1::text::uuid",&[&attempt]).unwrap();
                    let before=snapshot()["rating"].clone();
                    if empty{assert_eq!(before,json!([]));}else{assert_eq!(before[0]["score"].as_f64(),Some(80.0));}
                    db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
                    let mut l=config().connect(postgres::NoTls).unwrap();let mut w=config().connect(postgres::NoTls).unwrap();
                    let mut clock=Worker::attach(&mut l,&mut w).unwrap();
                    let start=Instant::now();
                    loop{assert!(start.elapsed()<Duration::from_secs(3));clock.step(Duration::from_millis(50)).unwrap();if ordinary(3)["phase"]=="countdown"{break}}
                    let r=db.query_one("SELECT rating,cancelled,settled_us IS NOT NULL FROM qwiz_round_stand.noise_attempts WHERE id=$1::text::uuid",&[&attempt]).unwrap();
                    assert_eq!(r.get::<_,Value>(0),before);assert!(!r.get::<_,bool>(1));assert!(r.get::<_,bool>(2));
                }
                assert_eq!(ordinary(0)["phase"],"countdown");
                assert_eq!(ordinary(0)["roulette_skip"],false);
                assert_eq!(next().0,200);
                assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1",&[&room]).unwrap().get::<_,i64>(0),3);
                assert_eq!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"finish","p_revision":ordinary(3)["control_revision"]})).0,200);
                return;
            }
            assert_eq!(next().0,200);
            let state=ordinary(1);assert_eq!(state["phase"],"question");
            let generation=state["question_generation"].clone();
            let answer=|i:usize,index:i32,generation:&Value|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"index":0,"expected_question_generation":generation,"expected_question_index":index}}));
            assert_eq!(db.query_one("SELECT ARRAY(SELECT player FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=1 ORDER BY player)",&[&room]).unwrap().get::<_,Vec<i64>>(0),vec![2]);
            assert_eq!(answer(0,1,&generation).0,403);
            assert_eq!(answer(2,1,&generation).0,403);
            assert_eq!(answer(1,1,&generation).0,200);
            assert_eq!(ordinary(1)["phase"],"result"); // excluded players cannot block early reveal
            assert_eq!(next().0,200);assert_eq!(next().0,200);
            assert_eq!(ordinary(0)["roulette_skip"],false);
            assert_eq!(next().0,200);
            let generation=ordinary(0)["question_generation"].clone();
            assert_eq!(answer(0,2,&generation).0,200);
            assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=2",&[&room]).unwrap().get::<_,i64>(0),3);
            assert_eq!(rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":"finish","p_revision":ordinary(3)["control_revision"]})).0,200);
        }else{
            db.execute("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid",&[&room]).unwrap();
        }
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn noise_prepared_authority_checks_source_coverage_replay_and_deadline(){
    for hall in [false,true]{noise_prepared(hall,false).await;}
}
#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn noise_browser_native_rpc_scopes_attempts_and_replays_receipts(){
    for hall in [false,true]{noise_prepared(hall,true).await;}
}
async fn noise_prepared(hall:bool,browser:bool){
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,2400);let attempt=run_sid(stamp,2500);let source=run_sid(stamp,2501);let other=run_sid(stamp,2502);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=4u32).map(|i|(run_sid(stamp,2400+i),run_sid(stamp,2600+i))).collect();
    let (r,a,c,ids)=(room.clone(),attempt.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();let mut tx=db.transaction().unwrap();
        for(sub,sid)in &ids{tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();}
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'intermission','noise-visit',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,'{}')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Noise test',1,$3,true)",&[&r,&c,&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title) VALUES($1::text::uuid,1,'noise','Prepared noise')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_activity VALUES($1::text::uuid,1,'noise')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.teams VALUES($1::text::uuid,1,20),($1::text::uuid,2,30)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.noise_attempts(id,room,card,generation,mode,seconds,started_us) VALUES($1::text::uuid,$2::text::uuid,1,'noise-visit',$3,5,(extract(epoch FROM clock_timestamp())*1000000)::bigint)",&[&a,&r,&if hall{"hall"}else{"devices"}]).unwrap();
        for team in 1..=2_i64{
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",&[&r,&team,&format!("Team {team}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.noise_teams VALUES($1::text::uuid,($2::bigint-1)::int,$2)",&[&a,&team]).unwrap();
        }
        for i in 1..=3_i64{
            let team=if i<3{1_i64}else{2_i64};
            tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",&[&r,&i,&team]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname) VALUES($1::text::uuid,$2,gen_random_uuid(),$3)",&[&r,&i,&format!("Player {i}")]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,&ids[(i-1) as usize].0,&i]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.noise_members VALUES($1::text::uuid,$2,$3)",&[&a,&i,&team]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let read=|i:Option<usize>|rpc_wire(addr,"qwiz_noise_snapshot",i.map(|j|tokens[j].as_str()),&[],json!({"p_code":code}));
        let claim=|i:usize,instance:&str|rpc_wire(addr,"qwiz_noise_claim",Some(&tokens[i]),&[],json!({"p_attempt":attempt,"p_instance":instance}));
        let submit=|i:usize,slot:i32,quiet:i32,observed:i32,instance:Option<&str>|rpc_wire(addr,"qwiz_noise_submit",Some(&tokens[i]),&[],json!({"p_attempt":attempt,"p_slot":slot,"p_quiet":quiet,"p_observed":observed,"p_instance":instance}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        if browser {
            use std::{io::{BufRead,BufReader},process::{Command,Stdio}};
            let fixture=json!({"rust":format!("http://{addr}"),"room":room,"code":code,"attempt":attempt,"source":source,"other":other,"hall":hall,"host":tokens[3],"player":tokens[0],"second":tokens[2]});
            let mut child=Command::new("node").arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/noise-native-rpc-e2e.mjs"))
                .env_remove(URL).env("QWIZ_BROWSER_FIXTURE",fixture.to_string())
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
            let mut input=child.stdin.take().unwrap();
            let lines=BufReader::new(child.stdout.take().unwrap()).lines();
            let result=(||->Result<(),String>{
                let mut step=0;
                for line in lines{
                    let v:Value=serde_json::from_str(&line.map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
                    if v["nativeNoiseBrowser"]=="passed" {
                        if step!=4{return Err("incomplete browser sequence".into())}
                        println!("{v}");return Ok(())
                    }
                    let command=v["command"].as_str().ok_or("missing command")?;
                    let expected=["settle","restart","expired","cancelled"];
                    if expected.get(step).copied()!=Some(command){return Err("unexpected command".into())}
                    match command{
                        "settle"|"restart"|"expired"=>{
                            let elapsed=match command{"settle"=>26_000_000_i64,"restart"=>27_000_000,_=>45_000_000};
                            db.execute("UPDATE qwiz_round_stand.noise_attempts SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-$2 WHERE id=$1::text::uuid",&[&attempt,&elapsed]).map_err(|e|e.to_string())?;
                        },
                        "cancelled"=>{db.execute("UPDATE qwiz_round_stand.noise_attempts SET cancelled=true WHERE id=$1::text::uuid",&[&attempt]).map_err(|e|e.to_string())?;},
                        _=>unreachable!()
                    }
                    step+=1;
                    writeln!(input,"{{\"ok\":true}}").map_err(|e|e.to_string())?;input.flush().map_err(|e|e.to_string())?;
                }
                Err("browser exited before acceptance".into())
            })();
            drop(input);if result.is_err(){let _=child.kill();}
            let status=child.wait().unwrap();result.unwrap();assert!(status.success());
            let receipt=db.query_one("SELECT count(*),coalesce(sum(quiet),0)::bigint,coalesce(sum(observed),0)::bigint FROM qwiz_round_stand.noise_results WHERE attempt=$1::text::uuid",&[&attempt]).unwrap();
            assert_eq!(receipt.get::<_,i64>(0),1);assert_eq!(receipt.get::<_,i64>(1),20);assert_eq!(receipt.get::<_,i64>(2),25);
            db.execute("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid",&[&room]).unwrap();
            return;
        }
        let at=read(None);assert_eq!(at.0,200);assert_eq!(at.2["mode"],if hall{"hall"}else{"devices"});assert_eq!(at.2["settle_ms"],5000);
        assert!(at.2["rating"].is_null());assert_eq!(at.2["teams"].as_array().unwrap().len(),2);
        assert!(at.2.get("hall_source").is_none());assert!(at.2.get("roster").is_none());
        assert_eq!(claim(0,&source).2,false);
        assert_eq!(claim(3,&source).2,hall);assert_eq!(claim(3,&source).2,hall);assert_eq!(claim(3,&other).2,false);
        assert_eq!(submit(if hall{3}else{0},0,20,25,Some(&source)).2,false);
        let elapsed=|db:&mut postgres::Client,us:i64|{db.execute("UPDATE qwiz_round_stand.noise_attempts SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-$2 WHERE id=$1::text::uuid",&[&attempt,&us]).unwrap();};
        elapsed(&mut db,26_000_000);
        assert_eq!(claim(3,&source).2,false);
        assert_eq!(submit(if hall{3}else{0},0,20,22,Some(&source)).2,false);
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=true WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(submit(if hall{3}else{0},0,20,25,Some(&source)).2,false);
        db.execute("UPDATE qwiz_round_stand.rooms SET paused=false WHERE id=$1::text::uuid",&[&room]).unwrap();
        if hall{
            assert_eq!(submit(0,0,20,25,Some(&source)).2,false);
            assert_eq!(submit(3,0,20,25,Some(&other)).2,false);
            assert_eq!(submit(3,1,25,25,Some(&source)).2,false);
            assert_eq!(submit(3,0,20,25,Some(&source)).2,true);
            assert_eq!(submit(3,0,20,25,Some(&source)).2,true);
            assert_eq!(submit(3,0,21,25,Some(&source)).2,false);
            elapsed(&mut db,33_000_000);
            assert_eq!(submit(3,1,25,25,Some(&source)).2,true);
        }else{
            assert_eq!(submit(3,0,20,25,None).2,false);
            assert_eq!(submit(0,1,20,25,None).2,false);
            assert_eq!(submit(0,0,20,25,None).2,true);
            assert_eq!(submit(0,0,20,25,None).2,true);
            assert_eq!(submit(0,0,21,25,None).2,false);
            assert_eq!(submit(2,0,25,25,None).2,true);
        }
        assert!(read(Some(0)).2["rating"].is_null());
        elapsed(&mut db,40_000_000);
        let result=read(None).2;let rows=result["rating"].as_array().unwrap();
        assert_eq!(rows[0]["name"],"Team 2");assert_eq!(rows[0]["score"].as_f64(),Some(100.0));
        assert_eq!(rows[1]["name"],"Team 1");assert_eq!(rows[1]["score"].as_f64(),if hall{Some(80.0)}else{None});
        assert_eq!(rows[1]["valid"],1);assert_eq!(rows[1]["total"],if hall{1}else{2});
        assert_eq!(submit(if hall{3}else{0},0,20,25,Some(&source)).2,false);
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.noise_results WHERE attempt=$1::text::uuid",&[&attempt]).unwrap().get::<_,i64>(0),2);
        db.execute("UPDATE qwiz_round_stand.noise_attempts SET cancelled=true WHERE id=$1::text::uuid",&[&attempt]).unwrap();
        assert!(read(None).2["rating"].as_array().unwrap().iter().all(|v|v["score"].is_null()));
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert!(read(None).2.is_null());assert!(read(Some(0)).2.is_object());
        db.execute("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid",&[&room]).unwrap();
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn noise_hundred_clients_burst_and_aggregate_benchmark(){
    use std::sync::Barrier;
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,3000);let attempt=run_sid(stamp,3100);let owner=run_sid(stamp,3200);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(1..=100u32).map(|i|(run_sid(stamp,3300+i),run_sid(stamp,3500+i))).collect();
    let (r,a,c,ids)=(room.clone(),attempt.clone(),code.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question) VALUES($1::text::uuid,'intermission','noise-load',0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,'{}')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Noise load',1,$3,true)",&[&r,&c,&owner]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title) VALUES($1::text::uuid,1,'noise','Load')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.ordinary_activity VALUES($1::text::uuid,1,'noise')",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.teams(room,id,score) SELECT $1::text::uuid,i,0 FROM generate_series(1,10) i",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.team_display SELECT room,id,gen_random_uuid(),id::int,'Team '||id FROM qwiz_round_stand.teams WHERE room=$1::text::uuid",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) SELECT $1::text::uuid,i,(i-1)/10+1,true FROM generate_series(1,100) i",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname) SELECT room,id,gen_random_uuid(),'Player '||id FROM qwiz_round_stand.players WHERE room=$1::text::uuid",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.noise_attempts(id,room,card,generation,mode,seconds,started_us) VALUES($1::text::uuid,$2::text::uuid,1,'noise-load','devices',5,(extract(epoch FROM clock_timestamp())*1000000)::bigint)",&[&a,&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.noise_teams SELECT $1::text::uuid,(id-1)::int,id FROM qwiz_round_stand.teams WHERE room=$2::text::uuid",&[&a,&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.noise_members SELECT $1::text::uuid,id,team FROM qwiz_round_stand.players WHERE room=$2::text::uuid",&[&a,&r]).unwrap();
        for (i,(sub,sid)) in ids.iter().enumerate(){
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,sub,&((i+1) as i64)]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,8).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        // Three synchronized 100-client read bursts and one measurement
        // submission burst. New TCP connection for every attempt; explicitly
        // count backpressure retries rather than hiding them.
        for wave in 0..4{
            let submit=wave==3;
            let gate=Barrier::new(tokens.len()+1);
            let results=std::thread::scope(|s|{
                let mut handles=Vec::new();
                for (client,token) in tokens.iter().enumerate(){
                    let g=&gate;let a=&attempt;let c=&code;
                    handles.push(s.spawn(move||{
                        g.wait();
                        let start=Instant::now();let mut busy=0;
                        loop{
                            let (status,_,value)=if submit{
                                rpc_wire(addr,"qwiz_noise_submit",Some(token),&[],json!({"p_attempt":a,"p_slot":0,"p_quiet":20,"p_observed":25}))
                            }else{
                                rpc_wire(addr,"qwiz_noise_snapshot",Some(token),&[],json!({"p_code":c}))
                            };
                            if status==503&&value["error"]=="stand_busy"&&busy<24{
                                busy+=1;
                                std::thread::sleep(Duration::from_millis(25+(client as u64%17)));
                                continue;
                            }
                            assert_eq!(status,200,"wave={wave} client={client} retries={busy} response={value}");
                            if submit{assert_eq!(value,true);}else{assert_eq!(value["attempt"],a.as_str());}
                            return (start.elapsed().as_micros(),busy);
                        }
                    }));
                }
                if submit{
                    db.execute("UPDATE qwiz_round_stand.noise_attempts SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-25100000 WHERE id=$1::text::uuid",&[&attempt]).unwrap();
                }
                gate.wait();
                handles.into_iter().map(|h|h.join().unwrap()).collect::<Vec<_>>()
            });
            let mut times:Vec<_>=results.iter().map(|r|r.0).collect();times.sort_unstable();
            let retries:u32=results.iter().map(|r|r.1).sum();
            println!("NOISE_100_CLIENT_BURST wave={wave} submit={submit} clients=100 accepted=100 busy_retries={retries} p50_us={} p95_us={} max_us={}",times[49],times[94],times[99]);
        }
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.noise_results WHERE attempt=$1::text::uuid",&[&attempt]).unwrap().get::<_,i64>(0),100);
        // Same connection, prepared statements, alternating order, 10 warmups,
        // 100 measured observations. SQL oracle is the former correlated path.
        let old=db.prepare(r#"
            SELECT d.public_id::text,d.name,t.slot,count(m.player),
             (SELECT count(*) FROM qwiz_round_stand.noise_results z WHERE (z.attempt,z.team)=(t.attempt,t.team)),
             (SELECT coalesce(sum(z.quiet),0)::bigint FROM qwiz_round_stand.noise_results z WHERE (z.attempt,z.team)=(t.attempt,t.team))
            FROM qwiz_round_stand.noise_attempts a JOIN qwiz_round_stand.noise_teams t ON t.attempt=a.id
            JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(a.room,t.team)
            LEFT JOIN qwiz_round_stand.noise_members m ON (m.attempt,m.team)=(t.attempt,t.team)
            WHERE a.id=$1::text::uuid GROUP BY d.public_id,d.name,t.slot,t.attempt,t.team ORDER BY t.slot
        "#).unwrap();
        let new=db.prepare("SELECT * FROM qwiz_round_stand.noise_totals($1::text::uuid) ORDER BY slot").unwrap();
        let reference=db.prepare("SELECT * FROM qwiz_round_stand.noise_totals_reference($1::text::uuid) ORDER BY slot").unwrap();
        let plan=db.query("EXPLAIN (ANALYZE,BUFFERS) SELECT * FROM qwiz_round_stand.noise_totals($1::text::uuid) ORDER BY slot",&[&attempt]).unwrap();
        println!("NOISE_AGG_PLAN {}",plan.iter().map(|r|r.get::<_,String>(0)).collect::<Vec<_>>().join(" | "));
        let mut times:[Vec<u128>;3]=Default::default();
        for i in 0..110{
            let mut observed=Vec::new();
            for j in [i%3,(i+1)%3,(i+2)%3]{
                let at=Instant::now();
                let rows=db.query(match j{0=>&old,1=>&new,_=>&reference},&[&attempt]).unwrap();
                let us=at.elapsed().as_micros();
                let normalized:Vec<_>=rows.iter().map(|r|(r.get::<_,String>(0),r.get::<_,String>(1),r.get::<_,i32>(2),r.get::<_,i64>(3),r.get::<_,i64>(4),r.get::<_,i64>(5))).collect();
                assert_eq!(normalized.len(),10);
                assert!(normalized.iter().all(|r|r.3==10&&r.4==10&&r.5==200));
                observed.push(normalized);
                if i>=10{times[j].push(us);}
            }
            assert_eq!(observed[0],observed[1]);assert_eq!(observed[1],observed[2]);
        }
        for t in &mut times{t.sort_unstable();}
        println!("NOISE_AGG_COMPARE samples=100 members=100 teams=10 old_p50_us={} old_p95_us={} new_p50_us={} new_p95_us={} previous_batched_p50_us={} previous_batched_p95_us={}",times[0][49],times[0][94],times[1][49],times[1][94],times[2][49],times[2][94]);
        db.execute("UPDATE qwiz_round_stand.noise_attempts SET started_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-31000000 WHERE id=$1::text::uuid",&[&attempt]).unwrap();
        let (status,_,result)=rpc_wire(addr,"qwiz_noise_snapshot",None,&[],json!({"p_code":code}));
        assert_eq!(status,200);
        assert!(result["rating"].as_array().unwrap().iter().all(|t|t["score"].as_f64()==Some(80.0)&&t["valid"]==10));
        db.execute("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid",&[&room]).unwrap();
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='finished',deadline_us=NULL WHERE id=$1::text::uuid",&[&room]).unwrap();
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}


#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn student_identity_profile_is_session_scoped_and_deduplicates_disclosed_answers() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1100);
    let roles:Vec<_>=(0..4u32).map(|i|(run_sid(stamp,1110+i),run_sid(stamp,1120+i))).collect();
    let accounts=[run_sid(stamp,1130),run_sid(stamp,1131)];
    let (r,ids,accts)=(room.clone(),roles.clone(),accounts.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
        let login_a=format!("a{:016x}",stamp);
        let login_b=format!("b{:016x}",stamp);
        tx.execute("INSERT INTO qwiz_round_stand.student_accounts(id,login,full_name,nickname,avatar) VALUES($1::text::uuid,$2,'First Student','First','fox'),($3::text::uuid,$4,'Other Student','Other','owl')",&[&accts[0],&login_a,&accts[1],&login_b]).unwrap();
        for (i,a) in [(0usize,0usize),(1,0),(2,1)]{
            tx.execute("INSERT INTO qwiz_round_stand.student_links(user_id,account_id) VALUES($1,$2::text::uuid)",&[&ids[i].0,&accts[a]]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,question) VALUES($1::text::uuid,'question','profile-visit',1,'{}'::jsonb)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.teams(room,id,score) VALUES($1::text::uuid,1,0)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,1,1,true),($1::text::uuid,2,1,true)",&[&r]).unwrap();
        for (i,p) in [(0usize,1i64),(1,1),(2,2)]{
            tx.execute("INSERT INTO qwiz_round_stand.access(room,user_id,player) VALUES($1::text::uuid,$2,$3)",&[&r,&ids[i].0,&p]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.answers(room,player,question_index,generation,choice,correct,points,response) VALUES
          ($1::text::uuid,1,0,'old-visit',0,true,10,'{}'),($1::text::uuid,1,1,'profile-visit',1,true,10,'{}'),
          ($1::text::uuid,2,0,'old-visit',1,false,0,'{}')",&[&r]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let request=|token:Option<&str>,action:&str,data:serde_json::Value|rpc_wire(addr,"qwiz_student_identity",token,&[],json!({"p_action":action,"p_data":data}));
        let me=|i:usize|request(Some(&tokens[i]),"me",json!({}));
        let update=|i:usize,data:serde_json::Value|request(Some(&tokens[i]),"update",data);
        assert_eq!(request(None,"me",json!({})).0,401);
        assert_eq!(me(3).2,json!({"registered":false}));
        let own=me(0);assert_eq!(own.0,200);assert_eq!(own.2["registered"],true);
        assert_eq!(own.2["full_name"],"First Student");assert_eq!(own.2["nickname"],"First");
        assert_eq!(own.2.as_object().unwrap().len(),6);
        assert_eq!(own.2["stats"],json!({"games":1,"answers":1,"correct":1,"points":10}));
        assert_eq!(me(1).2,own.2);
        let other=me(2);assert_eq!(other.0,200);
        assert_eq!(other.2["stats"],json!({"games":1,"answers":1,"correct":0,"points":0}));
        assert_eq!(other.2["nickname"],"Other");
        assert_eq!(request(Some(&tokens[0]),"me",json!({"account_id":accounts[1]})).0,400);
        assert_eq!(request(Some(&tokens[0]),"register",json!({})).0,400);
        assert_eq!(update(3,json!({"full_name":"Unlinked Student","nickname":"Unknown","avatar":"fox"})).0,403);
        assert_eq!(update(0,json!({"full_name":"A","nickname":"Good","avatar":"fox"})).0,400);
        assert_eq!(update(0,json!({"full_name":"Valid Student","nickname":"Good","avatar":"unrecognized"})).0,400);
        assert_eq!(update(0,json!({"full_name":"Valid Student","nickname":"Good","avatar":"fox","account_id":accounts[1]})).0,400);
        let changed=update(0,json!({"full_name":"  Changed Student  ","nickname":"  Changed  ","avatar":"zebra"}));
        assert_eq!(changed.0,200);assert_eq!(changed.2,json!({"ok":true}));
        assert_eq!(me(1).2["full_name"],"Changed Student");assert_eq!(me(1).2["nickname"],"Changed");
        assert_eq!(me(1).2["avatar"],"zebra");assert_eq!(me(2).2,other.2);
        let mut db=config().connect(postgres::NoTls).unwrap();
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='result' WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(me(0).2["stats"],json!({"games":1,"answers":2,"correct":2,"points":20}));
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[1].1]).unwrap();
        assert_eq!(me(1).0,403);
        assert_eq!(update(1,json!({"full_name":"Denied Update","nickname":"Denied","avatar":"fox"})).0,403);
        assert_eq!(me(0).2["nickname"],"Changed");
        db.execute("DELETE FROM qwiz_round_stand.student_links WHERE user_id=$1",&[&roles[0].0]).unwrap();
        assert_eq!(me(0).2,json!({"registered":false}));
        println!("nativeStudentProfile: session scopes, linked devices, profile update, private stats and disclosure fence passed");
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}


#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn student_identity_credentials_and_pairing_are_atomic_and_session_scoped() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let roles:Vec<_>=(0..6u32).map(|i|(run_sid(stamp,1210+i),run_sid(stamp,1220+i))).collect();
    let ids=roles.clone();
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        for (sub,sid) in &ids {
            db.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let login=format!("c{:016x}",stamp);
        let password="fixture-old-123";
        let new_password="fixture-new-456";
        let request=|i:usize,action:&str,data:serde_json::Value|rpc_wire(addr,"qwiz_student_identity",Some(&tokens[i]),&[],json!({"p_action":action,"p_data":data}));
        let me=|i|request(i,"me",json!({}));
        let credentials=|pass:&str|json!({"login":login,"password":pass});
        let registration=json!({"login":login.to_ascii_uppercase(),"password":password,"full_name":" Test Student ","nickname":" Tester ","avatar":"wolf"});
        assert_eq!(request(0,"register",json!({"login":login,"password":"short","full_name":"Test Student","nickname":"Tester","avatar":"wolf"})).0,400);
        let (one,two)=std::thread::scope(|scope|{
            let a=scope.spawn(||request(0,"register",registration.clone()));
            let b=scope.spawn(||request(0,"register",registration.clone()));
            (a.join().unwrap(),b.join().unwrap())
        });
        assert_eq!(one.0,200);assert_eq!(two.0,200);
        assert_ne!(one.2["ok"],two.2["ok"]);
        assert_eq!(me(0).2["login"],login);assert_eq!(me(0).2["nickname"],"Tester");
        assert_eq!(me(0).2.as_object().unwrap().len(),6);
        assert_eq!(request(1,"register",registration.clone()).2["ok"],false);
        assert_eq!(me(1).2,json!({"registered":false}));
        for _ in 0..5{
            let r=request(1,"login",credentials("wrong-password"));
            assert_eq!(r.0,200);assert_eq!(r.2["ok"],false);
        }
        assert_eq!(request(1,"login",credentials(password)).2["ok"],false);
        let mut db=config().connect(postgres::NoTls).unwrap();
        let row=db.query_one("SELECT pass_hash IS NOT NULL AND pass_hash<>$2 AND pass_hash LIKE '$2a$11$%',locked_until>clock_timestamp() FROM qwiz_round_stand.student_accounts WHERE login=$1",&[&login,&password]).unwrap();
        assert!(row.get::<_,bool>(0));assert!(row.get::<_,bool>(1));
        db.execute("UPDATE qwiz_round_stand.student_accounts SET locked_until=clock_timestamp()-interval '1 second' WHERE login=$1",&[&login]).unwrap();
        assert_eq!(request(1,"login",credentials(password)).2,json!({"ok":true}));
        assert_eq!(me(0).2,me(1).2);
        assert_eq!(request(0,"change_password",json!({"old_password":"wrong-password","new_password":new_password})).2["ok"],false);
        assert_eq!(request(0,"change_password",json!({"old_password":password,"new_password":"short"})).0,400);
        let before_change=request(0,"pair_create",json!({}));assert_eq!(before_change.0,200);
        assert_eq!(request(0,"change_password",json!({"old_password":password,"new_password":new_password})).2,json!({"ok":true}));
        assert_eq!(request(2,"pair_claim",json!({"token":before_change.2["token"]})).2["ok"],false);
        assert_eq!(request(2,"login",credentials(password)).2["ok"],false);
        assert_eq!(request(2,"login",credentials(new_password)).2,json!({"ok":true}));
        assert_eq!(me(2).2,me(0).2);
        assert_eq!(request(3,"pair_create",json!({})).0,403);
        let pair=request(0,"pair_create",json!({}));assert_eq!(pair.0,200);
        let old=pair.2["token"].as_str().unwrap();
        assert_eq!(old.len(),48);assert_eq!(pair.2["expires_seconds"],300);
        let next=request(1,"pair_create",json!({}));assert_eq!(next.0,200);
        let token=next.2["token"].as_str().unwrap();assert_ne!(old,token);
        assert_eq!(request(3,"pair_claim",json!({"token":old})).2["ok"],false);
        let (a,b)=std::thread::scope(|scope|{
            let x=scope.spawn(||request(3,"pair_claim",json!({"token":token})));
            let y=scope.spawn(||request(4,"pair_claim",json!({"token":token})));
            (x.join().unwrap(),y.join().unwrap())
        });
        assert_eq!(a.0,200);assert_eq!(b.0,200);assert_ne!(a.2["ok"],b.2["ok"]);
        let winner=if a.2["ok"]==true{3}else{4};let loser=if winner==3{4}else{3};
        assert_eq!(me(winner).2,me(0).2);assert_eq!(me(loser).2,json!({"registered":false}));
        let second_login=format!("d{:016x}",stamp);
        assert_eq!(request(loser,"register",json!({"login":second_login,"password":password,"full_name":"Other Student","nickname":"Other","avatar":"owl"})).2["ok"],true);
        assert_eq!(request(loser,"login",credentials(new_password)).2["ok"],false);
        let restricted_pair=request(0,"pair_create",json!({}));assert_eq!(restricted_pair.0,200);
        assert_eq!(request(loser,"pair_claim",json!({"token":restricted_pair.2["token"]})).2["ok"],false);
        assert_eq!(me(loser).2["login"],second_login);
        assert_eq!(request(winner,"pair_claim",json!({"token":restricted_pair.2["token"]})).2,json!({"ok":true}));
        let expired=request(0,"pair_create",json!({}));
        db.execute("UPDATE qwiz_round_stand.student_pairings SET expires_at=clock_timestamp()-interval '1 second' WHERE account_id=(SELECT id FROM qwiz_round_stand.student_accounts WHERE login=$1)",&[&login]).unwrap();
        assert_eq!(request(loser,"pair_claim",json!({"token":expired.2["token"]})).2["ok"],false);
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[5].1]).unwrap();
        assert_eq!(request(5,"login",credentials(new_password)).0,403);
        assert_eq!(request(5,"pair_claim",json!({"token":token})).0,403);
        assert_eq!(request(5,"register",registration).0,403);
        let count=db.query_one("SELECT count(*) FROM qwiz_round_stand.student_links WHERE account_id=(SELECT id FROM qwiz_round_stand.student_accounts WHERE login=$1)",&[&login]).unwrap();
        assert_eq!(count.get::<_,i64>(0),4);
        println!("nativeStudentCredentials: registration race, bcrypt, lockout, password rotation, one-time pairing, expiry and session revocation passed");
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}


#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn student_account_room_membership_is_atomic_across_devices() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1300);
    let code=format!("{:08X}",stamp & 0xffff_ffff);
    let roles:Vec<_>=(0..7u32).map(|i|(run_sid(stamp,1310+i),run_sid(stamp,1320+i))).collect();
    let teams=[run_sid(stamp,1330),run_sid(stamp,1331)];
    let (r,c,ids,team_ids)=(room.clone(),code.clone(),roles.clone(),teams.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids {
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[0].0]).unwrap();
        let q=json!({"kind":"single","prompt":"Account fixture","options":["A","B"],"correct":1,"duration":60,"round_index":0});
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,question) VALUES($1::text::uuid,'lobby','account-visit',-1,$2)",&[&r,&q]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector) VALUES($1::text::uuid,$2,'Account room',1,$3,true)",&[&r,&c,&ids[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.lobby_admission VALUES($1::text::uuid)",&[&r]).unwrap();
        for i in [1usize,2,4,5]{
            tx.execute("INSERT INTO qwiz_round_stand.lobby_guests VALUES($1::text::uuid,$2)",&[&r,&ids[i].0]).unwrap();
        }
        for (i,t) in team_ids.iter().enumerate(){
            let slot=i as i64+1;
            tx.execute("INSERT INTO qwiz_round_stand.teams(room,id,score) VALUES($1::text::uuid,$2,0)",&[&r,&slot]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5)",&[&r,&slot,t,&(slot as i32),&format!("Team {slot}")]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    tokio::task::spawn_blocking(move||{
        let login=format!("e{:016x}",stamp);
        let other_login=format!("f{:016x}",stamp);
        let register=|i:usize,login:&str|rpc_wire(addr,"qwiz_student_identity",Some(&tokens[i]),&[],json!({"p_action":"register","p_data":{"login":login,"password":"fixture-account-123","full_name":"Test Student","nickname":"Tester","avatar":"fox"}}));
        let profile=|i:usize,action:&str,data:Value|rpc_wire(addr,"qwiz_student_identity",Some(&tokens[i]),&[],json!({"p_action":action,"p_data":data}));
        let join=|i:usize|rpc_wire(addr,"org_next_join",Some(&tokens[i]),&[],json!({"p_code":code,"p_name":"Test Player","p_group":"Group"}));
        let read=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let invite=|i:usize,team:&str,via:&str|rpc_wire(addr,"qwiz_join_team",Some(&tokens[i]),&[],json!({"p_code":code,"p_name":"Test Player","p_group":"Group","p_team":team,"p_inviter":via}));
        let pair=|from:usize,to:usize|{
            let p=profile(from,"pair_create",json!({}));assert_eq!(p.0,200);
            profile(to,"pair_claim",json!({"token":p.2["token"]}))
        };
        assert_eq!(register(1,&login).2["ok"],true);
        assert_eq!(pair(1,2).2["ok"],true);
        let (a,b)=std::thread::scope(|scope|{
            let x=scope.spawn(||join(1));let y=scope.spawn(||join(2));
            (x.join().unwrap(),y.join().unwrap())
        });
        assert_eq!(a.0,200);assert_eq!(b.0,200);assert_eq!(a.2,b.2);
        let player=a.2["player_id"].as_str().unwrap();
        let team=a.2["team_id"].as_str().unwrap();
        let other_team=teams.iter().find(|t|t.as_str()!=team).unwrap();
        assert_eq!(read(1).2["me"],read(2).2["me"]);
        assert_eq!(read(0).2["players"].as_array().unwrap().len(),1);
        // Existing guest history must be adopted by a newly registered account.
        let guest=join(4);assert_eq!(guest.0,200);assert_ne!(guest.2["player_id"],player);
        assert_eq!(register(4,&other_login).2["ok"],true);
        assert_eq!(join(4).2,guest.2);
        assert_eq!(guest.2["team_id"],other_team.as_str());
        // A guest with an existing different player must not merge two players
        // or consume a pairing secret on a rejected link.
        let conflict=join(5);assert_eq!(conflict.0,200);
        let p=profile(1,"pair_create",json!({}));assert_eq!(p.0,200);
        let token=p.2["token"].clone();
        assert_eq!(profile(5,"pair_claim",json!({"token":token})).2["ok"],false);
        assert_eq!(profile(5,"me",json!({})).2,json!({"registered":false}));
        assert_eq!(profile(3,"pair_claim",json!({"token":token})).2["ok"],true);
        assert_eq!(read(3).0,403);assert_eq!(join(6).0,403);
        let mut db=config().connect(postgres::NoTls).unwrap();
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='question',question_index=0,deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000 WHERE id=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(invite(3,other_team,guest.2["player_id"].as_str().unwrap()).0,403);
        assert_eq!(invite(3,team,player).2,a.2);assert_eq!(read(3).2["me"],read(1).2["me"]);
        let answer=|i:usize|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,"p_payload":{"index":1,"expected_question_generation":"account-visit","expected_question_index":0}}));
        let (x,y)=std::thread::scope(|scope|{
            let x=scope.spawn(||answer(1).0);let y=scope.spawn(||answer(3).0);
            (x.join().unwrap(),y.join().unwrap())
        });
        assert!(matches!((x,y),(200,409)|(409,200)));
        let row=db.query_one("SELECT (SELECT count(*) FROM qwiz_round_stand.players WHERE room=$1::text::uuid),
          (SELECT count(*) FROM qwiz_round_stand.access WHERE room=$1::text::uuid),
          (SELECT count(*) FROM qwiz_round_stand.student_room_membership WHERE room=$1::text::uuid),
          (SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid),
          (SELECT sum(score)::bigint FROM qwiz_round_stand.teams WHERE room=$1::text::uuid)",&[&room]).unwrap();
        assert_eq!(row.get::<_,i64>(0),3);assert_eq!(row.get::<_,i64>(1),5);
        assert_eq!(row.get::<_,i64>(2),2);assert_eq!(row.get::<_,i64>(3),1);assert_eq!(row.get::<_,i64>(4),10);
        db.execute("UPDATE qwiz_round_stand.rooms SET phase='result' WHERE id=$1::text::uuid",&[&room]).unwrap();
        let stats=json!({"games":1,"answers":1,"correct":1,"points":10});
        assert_eq!(profile(1,"me",json!({})).2["stats"],stats);
        assert_eq!(profile(2,"me",json!({})).2["stats"],stats);
        assert_eq!(profile(3,"me",json!({})).2["stats"],stats);
        assert_eq!(profile(4,"me",json!({})).2["stats"],json!({"games":0,"answers":0,"correct":0,"points":0}));
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[3].1]).unwrap();
        assert_eq!(join(3).0,403);assert_eq!(read(3).0,403);assert_eq!(join(1).2,a.2);
        println!("nativeStudentRoomMembership: concurrent joins, guest adoption, conflict refusal, late paired reconnect, one answer and one award passed");
    }).await.unwrap();
    stop.send(()).unwrap();server.await.unwrap().unwrap();
}


#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL and Chromium"]
async fn student_profile_full_browser_uses_native_identity_without_legacy_replay() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let roles:Vec<_>=(0..5u32).map(|i|(run_sid(stamp,1410+i),run_sid(stamp,1420+i))).collect();
    let ids=roles.clone();
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        for (sub,sid) in &ids {
            db.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let login=format!("b{:016x}",stamp);
    let fixture=json!({"rust":format!("http://{addr}"),"login":login,"devices":{
        "owner":tokens[0],"login":tokens[1],"paired":tokens[2],"replay":tokens[3],"malformed":tokens[4]}});
    let result=tokio::task::spawn_blocking(move||{
        let output=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/profile-native-rpc-e2e.mjs"))
            .env_remove(URL).env("QWIZ_BROWSER_FIXTURE",fixture.to_string())
            .output().unwrap();
        assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
        println!("{}",String::from_utf8_lossy(&output.stdout));
        let mut db=config().connect(postgres::NoTls).unwrap();
        let row=db.query_one("SELECT a.full_name,a.nickname,a.avatar,
           a.pass_hash=public.crypt('fixture-browser-new-456',a.pass_hash),
           (SELECT count(*) FROM qwiz_round_stand.student_links l WHERE l.account_id=a.id),
           (SELECT count(*) FROM qwiz_round_stand.student_pairings p WHERE p.account_id=a.id)
           FROM qwiz_round_stand.student_accounts a WHERE a.login=$1",&[&login]).unwrap();
        assert_eq!(row.get::<_,String>(0),"Updated Browser Student");
        assert_eq!(row.get::<_,String>(1),"Updated");
        assert_eq!(row.get::<_,String>(2),"fox");
        assert!(row.get::<_,bool>(3));
        assert_eq!(row.get::<_,i64>(4),3);
        assert_eq!(row.get::<_,i64>(5),0);
        for (i,(sub,_)) in roles.iter().enumerate(){
            let linked=db.query_one("SELECT EXISTS(SELECT FROM qwiz_round_stand.student_links WHERE user_id=$1)",&[sub]).unwrap().get::<_,bool>(0);
            assert_eq!(linked,i<3);
        }
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}


#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn audience_discovery_and_projector_preferences_are_scoped_and_atomic() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let rooms:Vec<_>=(0..4u32).map(|i|run_sid(stamp,1510+i)).collect();
    let codes:Vec<_>=(0..4i64).map(|i|format!("{:08X}",(stamp+i)&0xffff_ffff)).collect();
    let roles:Vec<_>=(0..4u32).map(|i|(run_sid(stamp,1520+i),run_sid(stamp,1530+i))).collect();
    let (rs,cs,ids)=(rooms.clone(),codes.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids{
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
        for i in [0usize,2]{
            tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[i].0]).unwrap();
        }
        let q=json!({"kind":"single","prompt":"Private question","options":["A","B"],"correct":1});
        for (i,phase) in ["lobby","question","question","finished"].into_iter().enumerate(){
            let index=if i==0{-1}else{0};
            tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,question,deadline_us)
              VALUES($1::text::uuid,$2,'projector-fixture',$3,$4,CASE WHEN $3<0 THEN NULL ELSE (extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000 END)",&[&rs[i],&phase,&index,&q]).unwrap();
            let date=match i{0=>"2101-01-01",1=>"2100-01-01",2=>"2102-01-01",_=>"2103-01-01"};
            tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector,created_at)
              VALUES($1::text::uuid,$2,$3,1,$4,$5,$6::text::timestamptz)",
              &[&rs[i],&cs[i],&format!("Projector fixture {i}"),&ids[0].0,&(i!=2),&date]).unwrap();
            if i==0{tx.execute("INSERT INTO qwiz_round_stand.lobby_admission VALUES($1::text::uuid)",&[&rs[i]]).unwrap();}
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let result=tokio::task::spawn_blocking(move||{
        let discover=||rpc_wire(addr,"qwiz_audience_active_room",None,&[],json!({}));
        let prefs=|i:usize,params:Value|rpc_wire(addr,"qwiz_projector_settings",Some(&tokens[i]),&[],params);
        let music=|i:usize,params:Value|rpc_wire(addr,"qwiz_projector_music",Some(&tokens[i]),&[],params);
        let project=|i:usize|rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":codes[i]}));
        let room=&rooms[1];
        let defaults=json!({"sound_enabled":true,"volume":45,"music_enabled":false});
        assert_eq!(discover().0,200);
        assert_eq!(discover().2,json!({"code":codes[1],"title":"Projector fixture 1","phase":"question"}));
        assert_eq!(rpc_wire(addr,"qwiz_audience_active_room",None,&[],json!({"p_code":codes[1]})).0,400);
        assert_eq!(prefs(0,json!({"p_room":room})).2,defaults);
        assert_eq!(project(0).2["screen_settings"],defaults);
        assert_eq!(project(1).2["screen_settings"],defaults);
        assert_eq!(project(2).0,403);
        assert_eq!(rpc_wire(addr,"qwiz_projector_settings",None,&[],json!({"p_room":room})).0,401);
        for i in [1usize,2,3]{
            assert_eq!(prefs(i,json!({"p_room":room,"p_volume":99})).0,403);
            assert_eq!(music(i,json!({"p_room":room,"p_enable":true})).0,403);
        }
        for invalid in [json!({"p_room":room,"p_volume":101}),json!({"p_room":room,"p_volume":-1}),json!({"p_room":room,"p_enabled":"yes"}),json!({"p_room":room,"extra":true})]{
            assert_eq!(prefs(0,invalid).0,400);
        }
        let (a,b,c)=std::thread::scope(|s|{
            let a=s.spawn(||prefs(0,json!({"p_room":room,"p_volume":0})));
            let b=s.spawn(||prefs(0,json!({"p_room":room,"p_enabled":false})));
            let c=s.spawn(||music(0,json!({"p_room":room,"p_enable":true})));
            (a.join().unwrap(),b.join().unwrap(),c.join().unwrap())
        });
        assert_eq!((a.0,b.0,c.0),(200,200,200));
        assert_eq!(c.2,json!({"music_enabled":true}));
        let changed=json!({"sound_enabled":false,"volume":0,"music_enabled":true});
        assert_eq!(prefs(0,json!({"p_room":room})).2,changed);
        assert_eq!(project(1).2["screen_settings"],changed);
        assert_eq!(project(0).2["screen_settings"],defaults);
        assert_eq!(music(0,json!({"p_room":room})).2,json!({"music_enabled":true}));
        let mut db=config().connect(postgres::NoTls).unwrap();
        db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&roles[0].1]).unwrap();
        assert_eq!(prefs(0,json!({"p_room":room,"p_volume":100})).0,403);
        assert_eq!(music(0,json!({"p_room":room,"p_enable":false})).0,403);
        assert_eq!(project(1).2["screen_settings"],changed);
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(project(1).0,403);assert_ne!(discover().2["code"],codes[1]);
        // Do not change any other fixture room: remove only our discovery opt-ins.
        for r in &rooms{db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[r]).unwrap();}
        println!("nativeProjectorPreferences: public discovery, hidden-room exclusion, scoped defaults, independent concurrent writes and revoked sessions passed");
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}


#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn host_directory_is_owner_scoped_and_archive_preview_is_nonmutating() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let rooms:Vec<_>=(0..38u32).map(|i|run_sid(stamp,1610+i)).collect();
    let codes:Vec<_>=(0..38i64).map(|i|format!("{:08X}",(stamp+i)&0xffff_ffff)).collect();
    let roles:Vec<_>=(0..4u32).map(|i|(run_sid(stamp,1660+i),run_sid(stamp,1670+i))).collect();
    let (rs,cs,ids)=(rooms.clone(),codes.clone(),roles.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        for (sub,sid) in &ids{
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
        for i in [0usize,1,3]{
            tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[i].0]).unwrap();
        }
        let q=json!({"kind":"single","prompt":"Private directory fixture","options":["A","B"],"correct":1});
        for i in 0..38usize{
            let phase=if i==34||i==35{"finished"}else{"lobby"};
            let owner=if i==37{&ids[1].0}else{&ids[0].0};
            tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,question)
                VALUES($1::text::uuid,$2,'directory-fixture',-1,$3)",&[&rs[i],&phase,&q]).unwrap();
            let at=4_100_000_000i64+i as i64;
            tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,created_at,archived)
                VALUES($1::text::uuid,$2,$3,1,$4,to_timestamp($5::bigint::double precision),$6)",
                &[&rs[i],&cs[i],&format!("Directory {i}"),owner,&at,&(i==36)]).unwrap();
            if i==34{
                tx.execute("INSERT INTO qwiz_round_stand.teams(room,id,score) VALUES($1::text::uuid,1,10)",&[&rs[i]]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,1,1,true)",&[&rs[i]]).unwrap();
            }
        }
        tx.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",&[&ids[3].1]).unwrap();
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let result=tokio::task::spawn_blocking(move||{
        let listing=|i:usize|rpc_wire(addr,"qwiz_host_rooms",Some(&tokens[i]),&[],json!({}));
        let preview=|i:usize,params:Value|rpc_wire(addr,"qwiz_clear_finished_rooms",Some(&tokens[i]),&[],params);
        let all=listing(0);assert_eq!(all.0,200);
        let rows=all.2.as_array().unwrap();assert_eq!(rows.len(),30);
        for (index,row) in rows.iter().enumerate(){
            let i=34-index;
            assert_eq!(row["id"],rooms[i]);assert_eq!(row["code"],codes[i]);assert_eq!(row["title"],format!("Directory {i}"));
            assert_eq!(row["phase"],if i==34{"finished"}else{"lobby"});
            assert_eq!(row["players"],if i==34{1}else{0});assert_eq!(row["teams"],if i==34{1}else{0});
            assert!(row["created_at"].is_string());assert_eq!(row.as_object().unwrap().len(),7);
        }
        let second=listing(1);assert_eq!(second.0,200);
        assert_eq!(second.2.as_array().unwrap().len(),1);assert_eq!(second.2[0]["id"],rooms[37]);
        for args in [json!({}),json!({"p_confirm":false}),json!({"p_confirm":null})]{
            let p=preview(0,args);assert_eq!(p.0,200);assert_eq!(p.2,json!({"count":3,"deleted":false}));
        }
        assert_eq!(preview(1,json!({})).2,json!({"count":0,"deleted":false}));
        for i in [2usize,3]{
            assert_eq!(listing(i).0,403);assert_eq!(preview(i,json!({})).0,403);
        }
        assert_eq!(rpc_wire(addr,"qwiz_host_rooms",None,&[],json!({})).0,401);
        assert_eq!(rpc_wire(addr,"qwiz_host_rooms",Some(&tokens[0]),&[],json!({"owner_id":roles[1].0})).0,400);
        assert_eq!(preview(0,json!({"p_confirm":"true"})).0,400);
        assert_eq!(preview(0,json!({"p_confirm":true})).0,409);
        let mut db=config().connect(postgres::NoTls).unwrap();
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.display WHERE owner_id=$1",&[&roles[0].0]).unwrap().get::<_,i64>(0),37);
        assert_eq!(db.query_one("SELECT count(*) FROM qwiz_round_stand.players WHERE room=$1::text::uuid",&[&rooms[34]]).unwrap().get::<_,i64>(0),1);
        assert_eq!(listing(0).2,all.2);
        db.execute("DELETE FROM qwiz_geo_stand.host_admins WHERE user_id=$1",&[&roles[0].0]).unwrap();
        assert_eq!(listing(0).0,403);assert_eq!(preview(0,json!({})).0,403);
        println!("nativeHostDirectory: capped stable ordering, owner isolation, exact uncapped archive preview, revoked authorization and no deletion passed");
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn flag_assembly_reveals_only_display_palette_then_correct_order_and_awards_once() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1710);let generation=run_sid(stamp,1711);let code=format!("{:08X}",stamp&0xffff_ffff);
    let roles:Vec<_>=(0..5u32).map(|i|(run_sid(stamp,1720+i),run_sid(stamp,1730+i))).collect();
    let (r,g,c,ids)=(room.clone(),generation.clone(),code.clone(),roles.clone());
    let q=json!({"kind":"sequence","prompt":"Assemble the flag","options":["Blue","White","Red"],
       "duration":60,"answer_duration":8,"flag_assembly":{"orientation":"vertical","colors":{
         "Blue":"#0000FF","White":"#FFFFFF","Red":"#FF0000",
         "secret-white":"#FFFFFF","secret-blue":"#0000ff","secret-red":"#ff0000"},"secret":"never-visible"},
       "solution":{"order":["secret-white","secret-blue","secret-red"],"secret":"never-visible"}});
    let fixture=q.clone();
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
         VALUES($1::text::uuid,'question',$2,0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$3)",&[&r,&g,&fixture]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector)
          VALUES($1::text::uuid,$2,'Assembly',2,$3,true)",&[&r,&c,&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        for (i,(sub,sid)) in ids.iter().enumerate(){
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
            if i<2{
                let n=i as i64+1;
                tx.execute("INSERT INTO qwiz_round_stand.teams(room,id) VALUES($1::text::uuid,$2)",&[&r,&n]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.team_display(room,id,public_id,position,name)
                  VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5)",&[&r,&n,&run_sid(stamp,1740+i as u32),&(n as i32),&format!("Team {n}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&n]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname)
                  VALUES($1::text::uuid,$2,$3::text::uuid,$4)",&[&r,&n,&run_sid(stamp,1750+i as u32),&format!("Player {n}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,sub,&n]).unwrap();
            }else if i==2{
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,1)",&[&r,sub]).unwrap();
            }
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let result=tokio::task::spawn_blocking(move||{
        let private=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let post=|i:usize,items:Value|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,
          "p_payload":{"items":items,"expected_question_generation":generation,"expected_question_index":0}}));
        let palette=json!({"orientation":"vertical","colors":{"Blue":"#0000ff","White":"#ffffff","Red":"#ff0000"}});
        for frame in [private(0),private(2),private(3),public()]{
            assert_eq!(frame.0,200);
            assert_eq!(frame.2["question"]["flag_assembly"],palette);
            assert_eq!(frame.2["question"]["options"],json!(["Blue","White","Red"]));
            assert!(frame.2["question"].get("solution").is_none());
            assert!(!frame.2["question"].to_string().contains("secret-"));
        }
        assert_eq!(private(4).0,403);
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut invalid=q.clone();invalid["flag_assembly"]["colors"]["Blue"]=json!("url(unsafe)");
        db.execute("UPDATE qwiz_round_stand.rooms SET question=$2 WHERE id=$1::text::uuid",&[&room,&invalid]).unwrap();
        assert_eq!(public().0,409);
        assert_eq!(post(0,json!(["White","Blue","Red"])).0,409);
        db.execute("UPDATE qwiz_round_stand.rooms SET question=$2 WHERE id=$1::text::uuid",&[&room,&q]).unwrap();
        assert_eq!(post(0,json!(["White","Blue"])).0,400);
        let (a,b)=std::thread::scope(|s|{
            let a=s.spawn(||post(0,json!(["White","Blue","Red"])));
            let b=s.spawn(||post(2,json!(["White","Blue","Red"])));
            (a.join().unwrap(),b.join().unwrap())
        });
        assert_eq!([a.0,b.0].iter().filter(|&&s|s==200).count(),1);
        assert_eq!([a.0,b.0].iter().filter(|&&s|s==409).count(),1);
        assert_eq!(private(2).2["has_answer"],true);
        assert_eq!(public().2["phase"],"question");
        assert!(public().2["question"].get("solution").is_none());
        assert_eq!(post(1,json!(["Red","Blue","White"])).0,200);
        let revealed=public();assert_eq!(revealed.0,200);
        assert_eq!(revealed.2["phase"],"result");
        assert_eq!(revealed.2["question"]["solution"],json!({"order":["White","Blue","Red"]}));
        assert_eq!(revealed.2["question"]["flag_assembly"],palette);
        assert_eq!(revealed.2["teams"][0]["score"],10);
        assert_eq!(revealed.2["teams"][1]["score"],0);
        for (i,correct) in [(0,true),(1,false),(2,true)]{
            let v=rpc_wire(addr,"qwiz_my_question_result",Some(&tokens[i]),&[],json!({"p_room":room,"p_index":0}));
            assert_eq!(v.0,200);assert_eq!(v.2,json!({"answered":true,"correct":correct}));
        }
        let count:i64=db.query_one("SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid",&[&room]).unwrap().get(0);
        assert_eq!(count,2);
        // Verify that the standalone clock can enter and reveal the next
        // assembly, rather than parking it as an unsupported legacy card.
        let mut listen=config().connect(postgres::NoTls).unwrap();let mut writer=config().connect(postgres::NoTls).unwrap();
        let mut clock=qwiz_core::ordinary_clock::Worker::attach(&mut listen,&mut writer).unwrap();
        let next=run_sid(stamp,1712);
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&room]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_next VALUES($1::text::uuid,$2,0,$3,$4)",&[&room,&generation,&next,&q]).unwrap();
        tx.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        tx.commit().unwrap();
        let until=Instant::now()+Duration::from_secs(3);
        loop{assert!(Instant::now()<until,"assembly next timer did not advance");if clock.step(Duration::from_millis(50)).unwrap()==qwiz_core::ordinary_clock::Step::NextQuestion{break}}
        let frame=private(0);assert_eq!(frame.0,200);assert_eq!(frame.2["question_generation"],next);assert!(frame.2["question"].get("solution").is_none());
        db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        let until=Instant::now()+Duration::from_secs(3);
        loop{assert!(Instant::now()<until,"assembly reveal timer did not advance");if clock.step(Duration::from_millis(50)).unwrap()==qwiz_core::ordinary_clock::Step::Revealed{break}}
        assert_eq!(public().2["question"]["solution"],json!({"order":["White","Blue","Red"]}));
        println!("nativeFlagAssembly: safe palette, alias grading, linked retry, private verdict, timed next and reveal passed");
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn hotspot_exact_boundary_and_private_reveal() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1810);let generation=run_sid(stamp,1811);let code=format!("{:08X}",stamp&0xffff_ffff);
    let roles:Vec<_>=(0..5u32).map(|i|(run_sid(stamp,1820+i),run_sid(stamp,1830+i))).collect();
    let (r,g,c,ids)=(room.clone(),generation.clone(),code.clone(),roles.clone());
    let q=json!({"kind":"hotspot","prompt":"Select a region on the image","media_url":"https://example.invalid/fixture.png",
       "duration":60,"answer_duration":8,"solution":{"x":50,"y":50,"radius":5,"secret":"never-visible"}});
    let fixture=q.clone();
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
         VALUES($1::text::uuid,'question',$2,0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$3)",&[&r,&g,&fixture]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector)
          VALUES($1::text::uuid,$2,'Hotspot',2,$3,true)",&[&r,&c,&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        for (i,(sub,sid)) in ids.iter().enumerate(){
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
            if i<2{
                let n=i as i64+1;
                tx.execute("INSERT INTO qwiz_round_stand.teams(room,id) VALUES($1::text::uuid,$2)",&[&r,&n]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.team_display(room,id,public_id,position,name)
                  VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5)",&[&r,&n,&run_sid(stamp,1840+i as u32),&(n as i32),&format!("Team {n}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&n]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname)
                  VALUES($1::text::uuid,$2,$3::text::uuid,$4)",&[&r,&n,&run_sid(stamp,1850+i as u32),&format!("Player {n}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,sub,&n]).unwrap();
            }else if i==2{
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,1)",&[&r,sub]).unwrap();
            }
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let result=tokio::task::spawn_blocking(move||{
        let private=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let post=|i:usize,x:Value,y:Value|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,
          "p_payload":{"x":x,"y":y,"expected_question_generation":generation,"expected_question_index":0}}));
        for frame in [private(0),private(2),private(3),public()]{
            assert_eq!(frame.0,200);
            assert_eq!(frame.2["question"]["kind"],"hotspot");
            assert_eq!(frame.2["question"]["media_url"],"https://example.invalid/fixture.png");
            assert!(frame.2["question"].get("solution").is_none());
            assert!(frame.2.get("answer").is_none_or(|a|a.is_null()));
            assert!(!frame.2["question"].to_string().contains("never-visible"));
        }
        assert_eq!(private(4).0,403);
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut invalid=q.clone();invalid["solution"]["radius"]=json!(0);
        db.execute("UPDATE qwiz_round_stand.rooms SET question=$2 WHERE id=$1::text::uuid",&[&room,&invalid]).unwrap();
        assert_eq!(public().0,409);
        assert_eq!(post(0,json!(55),json!(50)).0,409);
        db.execute("UPDATE qwiz_round_stand.rooms SET question=$2 WHERE id=$1::text::uuid",&[&room,&q]).unwrap();
        for x in [json!("55"),json!(-1),json!(101),Value::Null]{
            assert_eq!(post(0,x,json!(50)).0,400);
        }
        assert_eq!(post(4,json!(55),json!(50)).0,403);
        // Scientific notation is a JSON number, not a string. Exact boundary
        // is accepted; two devices still share a single receipt and award.
        let edge:Value=serde_json::from_str("5.5e1").unwrap();
        let (a,b)=std::thread::scope(|s|{
            let a=s.spawn(||post(0,edge.clone(),json!(50)));
            let b=s.spawn(||post(2,edge.clone(),json!(50)));
            (a.join().unwrap(),b.join().unwrap())
        });
        assert_eq!([a.0,b.0].iter().filter(|&&s|s==200).count(),1);
        assert_eq!([a.0,b.0].iter().filter(|&&s|s==409).count(),1);
        assert_eq!(private(2).2["has_answer"],true);
        assert_eq!(public().2["phase"],"question");
        assert!(public().2.get("answer").is_none());
        let outside:Value=serde_json::from_str("55.000000000000000001").unwrap();
        assert_eq!(outside.to_string(),"55.000000000000000001");
        assert_eq!(post(1,outside,json!(50)).0,200);
        let revealed=public();assert_eq!(revealed.0,200);
        assert_eq!(revealed.2["phase"],"result");
        assert_eq!(revealed.2["answer"]["hotspot"],json!({"x":50,"y":50,"radius":5}));
        assert!(revealed.2["question"].get("solution").is_none());
        assert_eq!(revealed.2["teams"][0]["score"],10);
        assert_eq!(revealed.2["teams"][1]["score"],0);
        for (i,correct) in [(0,true),(1,false),(2,true)]{
            let v=rpc_wire(addr,"qwiz_my_question_result",Some(&tokens[i]),&[],json!({"p_room":room,"p_index":0}));
            assert_eq!(v.0,200);assert_eq!(v.2,json!({"answered":true,"correct":correct}));
        }
        let count:i64=db.query_one("SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid",&[&room]).unwrap().get(0);
        assert_eq!(count,2);
        // Next question and reveal are driven by the existing authoritative
        // timer, with no browser poll triggering a mutation.
        let mut listen=config().connect(postgres::NoTls).unwrap();let mut writer=config().connect(postgres::NoTls).unwrap();
        let mut clock=qwiz_core::ordinary_clock::Worker::attach(&mut listen,&mut writer).unwrap();
        let next=run_sid(stamp,1812);
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&room]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_next VALUES($1::text::uuid,$2,0,$3,$4)",&[&room,&generation,&next,&q]).unwrap();
        tx.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        tx.commit().unwrap();
        let until=Instant::now()+Duration::from_secs(3);
        loop{assert!(Instant::now()<until,"hotspot next timer did not advance");if clock.step(Duration::from_millis(50)).unwrap()==qwiz_core::ordinary_clock::Step::NextQuestion{break}}
        let frame=private(0);assert_eq!(frame.0,200);assert_eq!(frame.2["question_generation"],next);assert!(frame.2.get("answer").is_none_or(|a|a.is_null()));
        db.execute("UPDATE qwiz_round_stand.rooms SET deadline_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();
        let until=Instant::now()+Duration::from_secs(3);
        loop{assert!(Instant::now()<until,"hotspot reveal timer did not advance");if clock.step(Duration::from_millis(50)).unwrap()==qwiz_core::ordinary_clock::Step::Revealed{break}}
        assert_eq!(public().2["answer"]["hotspot"],json!({"x":50,"y":50,"radius":5}));
        println!("nativeHotspot: exact boundary, 18-place decimal, scoped reveal, linked retry, timed next and reveal passed");
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn cinema_readiness_controls_and_timeout_are_authoritative() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,1910);let generation=run_sid(stamp,1911);let code=format!("{:08X}",stamp&0xffff_ffff);
    let roles:Vec<_>=(0..5u32).map(|i|(run_sid(stamp,1920+i),run_sid(stamp,1930+i))).collect();
    let (r,g,c,ids)=(room.clone(),generation.clone(),code.clone(),roles.clone());
    let q=json!({"kind":"video","prompt":"Identify the clip","media_url":"https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef?t=100",
       "illustration_url":"https://example.invalid/still.png","options":["A","B"],"correct":0,
       "duration":23,"answer_duration":8,"solution":{"secret":"never-visible"}});
    let fixture=q.clone();
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
         VALUES($1::text::uuid,'countdown',$2,0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$3)",&[&r,&g,&fixture]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector)
          VALUES($1::text::uuid,$2,'Cinema',4,$3,true)",&[&r,&c,&ids[3].0]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[3].0]).unwrap();
        for (i,(sub,sid)) in ids.iter().enumerate(){
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
            if i<2{
                let n=i as i64+1;
                tx.execute("INSERT INTO qwiz_round_stand.teams(room,id) VALUES($1::text::uuid,$2)",&[&r,&n]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.team_display(room,id,public_id,position,name)
                  VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5)",&[&r,&n,&run_sid(stamp,1940+i as u32),&(n as i32),&format!("Team {n}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$2,true)",&[&r,&n]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname)
                  VALUES($1::text::uuid,$2,$3::text::uuid,$4)",&[&r,&n,&run_sid(stamp,1950+i as u32),&format!("Player {n}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",&[&r,sub,&n]).unwrap();
            }else if i==2{
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,1)",&[&r,sub]).unwrap();
            }
        }
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        let mut no_frame=fixture.clone();no_frame.as_object_mut().unwrap().remove("illustration_url");
        let g2=run_sid(stamp,1912);let g3=run_sid(stamp,1913);let g4=run_sid(stamp,1914);
        for (prev,index,next,question) in [(&g,0,&g2,&fixture),(&g2,1,&g3,&no_frame),(&g3,2,&g4,&no_frame)]{
            tx.execute("INSERT INTO qwiz_round_stand.clock_next VALUES($1::text::uuid,$2,$3,$4,$5)",&[&r,prev,&index,next,question]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let result=tokio::task::spawn_blocking(move||{
        let private=|i:usize|rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[i]),&[],json!({"p_code":code}));
        let public=||rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}));
        let control=|action:&str|{
            let h=private(3);assert_eq!(h.0,200);
            rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[3]),&[],json!({"p_room":room,"p_action":action,"p_revision":h.2["control_revision"]}))
        };
        let ready=|who:Option<&str>,key:Option<&str>,index:i32,expected:&str,mode:&str|
            rpc_wire(addr,"qwiz_cinema_ready",who,&[],json!({"p_code":code,"p_index":index,"p_expected":expected,"p_mode":mode,"p_key":key}));
        let post=|i:usize,gen:&str,index:i32,choice:i32|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[i]),&[],json!({"p_room":room,
          "p_payload":{"index":choice,"expected_question_generation":gen,"expected_question_index":index}}));
        assert_eq!(control("next").0,200);
        let h=private(3);let key=h.2["cinema_control_key"].as_str().unwrap().to_owned();
        let initial=public();assert_eq!(initial.0,200);
        let expected=initial.2["cinema_wait_until"].as_str().unwrap().to_owned();
        assert_eq!(initial.2["cinema_mode"],"waiting");assert!(initial.2["ends_at"].is_null());
        assert_eq!(initial.2["question"]["media_url"],q["media_url"]);
        for i in [0usize,1,2]{
            let s=private(i);assert_eq!(s.0,200);assert!(s.2["question"].get("media_url").is_none());
            assert!(s.2.get("cinema_control_key").is_none());assert_eq!(s.2["question"]["illustration_url"],q["illustration_url"]);
            assert!(s.2["question"].get("solution").is_none());
        }
        assert!(initial.2.get("cinema_control_key").is_none());
        assert_eq!(ready(None,None,0,&expected,"video").2,false);
        assert_eq!(ready(Some(&tokens[0]),None,0,&expected,"video").2,false);
        assert_eq!(ready(Some(&tokens[4]),None,0,&expected,"video").2,false);
        assert_eq!(ready(None,Some(&key),1,&expected,"video").2,false);
        assert_eq!(post(0,&generation,0,0).0,200);
        assert_eq!(post(2,&generation,0,0).0,409);
        assert_eq!(public().2["phase"],"question");
        assert!(public().2.get("answer").is_none());
        assert_eq!(control("pause").0,200);
        assert_eq!(ready(None,Some(&key),0,&expected,"video").2,false);
        assert_ne!(post(1,&generation,0,1).0,200);
        std::thread::sleep(Duration::from_millis(20));
        assert_eq!(control("resume").0,200);
        let expected2=public().2["cinema_wait_until"].as_str().unwrap().to_owned();
        assert_ne!(expected,expected2);
        assert_eq!(ready(None,Some(&key),0,&expected,"video").2,false);
        let mut db=config().connect(postgres::NoTls).unwrap();
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=false WHERE room=$1::text::uuid",&[&room]).unwrap();
        assert_eq!(ready(None,Some(&key),0,&expected2,"video").2,false);
        db.execute("UPDATE qwiz_round_stand.display SET show_projector=true WHERE room=$1::text::uuid",&[&room]).unwrap();
        let key2=private(3).2["cinema_control_key"].as_str().unwrap().to_owned();assert_ne!(key,key2);
        assert_eq!(ready(None,Some(&key),0,&expected2,"video").2,false);
        let (a,b)=std::thread::scope(|s|{
            let a=s.spawn(||ready(None,Some(&key2),0,&expected2,"video"));
            let b=s.spawn(||ready(None,Some(&key2),0,&expected2,"video"));
            (a.join().unwrap(),b.join().unwrap())
        });
        assert_eq!((a.0,b.0),(200,200));assert_ne!(a.2,b.2);assert!([a.2,b.2].contains(&json!(true)));
        let v=public();assert_eq!(v.2["cinema_mode"],"video");assert!(!v.2["ends_at"].is_null());
        let remaining:i64=db.query_one("SELECT deadline_us-(extract(epoch FROM clock_timestamp())*1000000)::bigint FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room]).unwrap().get(0);
        assert!((20_000_000..=23_000_000).contains(&remaining));
        assert_eq!(ready(None,Some(&key2),0,&expected2,"skip").2,false);
        assert_eq!(ready(None,Some(&key2),0,&expected2,"frame").2,true);
        let frame=public();assert_eq!(frame.2["cinema_mode"],"frame");assert_eq!(frame.2["ends_at"],v.2["ends_at"]);
        assert_eq!(ready(None,Some(&key2),0,&expected2,"frame").2,false);
        assert_eq!(post(1,&generation,0,1).0,200);let reveal=public();assert_eq!(reveal.2["phase"],"result");
        assert!(reveal.2.get("cinema_wait_until").is_none());assert_eq!(reveal.2["answer"]["text"],"A");
        assert_eq!(reveal.2["teams"][0]["score"],10);
        assert_eq!(control("next").0,200);
        let next=public();assert_eq!(next.2["index"],1);assert_eq!(next.2["cinema_mode"],"waiting");
        assert_eq!(ready(None,Some(&key2),0,&expected2,"video").2,false);
        // Missing projector readiness falls back to the stored still.
        let mut listen=config().connect(postgres::NoTls).unwrap();let mut writer=config().connect(postgres::NoTls).unwrap();
        let mut clock=qwiz_core::ordinary_clock::Worker::attach(&mut listen,&mut writer).unwrap();
        let expire=|db:&mut postgres::Client|{db.execute("UPDATE qwiz_round_stand.rooms SET cinema_wait_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint-1 WHERE id=$1::text::uuid",&[&room]).unwrap();};
        expire(&mut db);
        let until=Instant::now()+Duration::from_secs(3);
        loop{assert!(Instant::now()<until,"cinema fallback did not run");clock.step(Duration::from_millis(50)).unwrap();if public().2["cinema_mode"]=="frame"{break}}
        // Host Next skips both the question and its result dwell.
        assert_eq!(control("next").0,200);
        let third=private(0);assert_eq!(third.2["index"],2);assert_eq!(third.2["cinema_mode"],"waiting");
        let gen=third.2["question_generation"].as_str().unwrap().to_owned();let wait=third.2["cinema_wait_until"].as_str().unwrap().to_owned();
        assert_eq!(ready(Some(&tokens[3]),None,2,&wait,"frame").2,false);
        assert_eq!(post(0,&gen,2,0).0,200);assert_eq!(post(1,&gen,2,0).0,200);
        assert_eq!(public().2["phase"],"question");
        assert_eq!(ready(Some(&tokens[3]),None,2,&wait,"video").2,true);
        assert_eq!(public().2["phase"],"result");
        assert_eq!(control("next").0,200);assert_eq!(public().2["index"],3);
        expire(&mut db);
        let until=Instant::now()+Duration::from_secs(3);
        loop{assert!(Instant::now()<until,"cinema no-still timeout did not reveal");clock.step(Duration::from_millis(50)).unwrap();if public().2["phase"]=="result"{break}}
        assert_eq!(public().2["answer"]["text"],"A");
        println!("nativeCinema: authorized readiness, early guesses, pause/resume, key revocation, preserved deadline, frame fallback, skip and timeout passed");
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL and Chromium"]
async fn active_answer_kinds_use_original_browser_controls_and_rust_authority() {
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let room=run_sid(stamp,2010);let code=format!("{:08X}",stamp&0xffff_ffff);
    let roles:Vec<_>=(0..2u32).map(|i|(run_sid(stamp,2020+i),run_sid(stamp,2030+i))).collect();
    let mut cases:Vec<(Value,Value,bool)>=Vec::new();
    for kind in ["single","boolean","flag","portrait","image","audio","map","poll","video"]{
        let mut q=json!({"kind":kind,"options":["A","B"],"correct":1});
        if kind=="audio"{q["media_url"]=json!("https://example.invalid/fixture.mp3");}
        if kind=="video"{q["media_url"]=json!("https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef?t=100");q["illustration_url"]=json!("https://example.invalid/still.png");}
        cases.push((q,json!({"index":1}),kind!="poll"));
    }
    for kind in ["text","riddle","puzzle","blitz","date"]{
        cases.push((json!({"kind":kind,"solution":{"answer":"Expected","alternatives":["  ПЕРВЫЙ  вариант "]}}),
          json!({"text":"Первый  ВАРИАНТ"}),true));
    }
    cases.extend([
        (json!({"kind":"multi","options":["A","B","C"],"solution":{"correct_indices":[0,2]}}),json!({"indices":[0,2]}),true),
        (json!({"kind":"match","options":["A","B"],"match_choices":["two","one"],"solution":{"matches":["one","two"]}}),json!({"items":["one","two"]}),true),
        (json!({"kind":"order","options":["A","B","C"],"solution":{"order":["C","A","B"]}}),json!({"items":["C","A","B"]}),true),
        (json!({"kind":"sequence","options":["A","B"],"solution":{"order":["B","A"]}}),json!({"items":["B","A"]}),true),
        (json!({"kind":"number","solution":{"answer":"12.300","tolerance":0.001}}),json!({"text":"12,301"}),true),
        (json!({"kind":"estimate","solution":{"answer":"1.000000000000000000001","tolerance":"0"}}),json!({"text":"1.000000000000000000001"}),true),
        (json!({"kind":"number","solution":{"answer":"1","tolerance":"0.000000000000000000001"}}),json!({"text":"1.000000000000000000002"}),false),
        (json!({"kind":"hotspot","media_url":"https://example.invalid/fixture.png","solution":{"x":50,"y":50,"radius":5}}),json!({"x":55,"y":50}),true),
        (json!({"kind":"hotspot","media_url":"https://example.invalid/fixture.png","solution":{"x":50,"y":50,"radius":serde_json::from_str::<Value>("4.999999999999999999999").unwrap()}}),json!({"x":55,"y":50}),false),
    ]);
    for visual in ["symbol","crop","pixel"]{
        cases.push((json!({"kind":"flag","options":["A","B"],"correct":1,
          "media_url":"https://example.invalid/flag.svg","flag_visual":{"type":visual,"x":50,"y":40,"zoom":2.5,"pixels":24,"private":"secret-only"}}),
          json!({"index":1}),true));
    }
    cases.extend([
        (json!({"kind":"flag","options":[
          {"stripes":["#000000","#ffffff","#ff0000"],"orientation":"horizontal","private":"secret-only"},
          {"stripes":["#ffffff","#0000ff","#ff0000"],"orientation":"horizontal"}],
          "correct":1,"solution":{"option_labels":["Wrong palette","Correct palette"]}}),json!({"index":1}),true),
        (json!({"kind":"flag","options":[{"image_url":"https://example.invalid/a.svg","private":"secret-only"},{"image_url":"https://example.invalid/b.svg"}],
          "correct":1,"solution":{"option_labels":["A","B"]}}),json!({"index":1}),true),
        (json!({"kind":"multi","options":[{"image_url":"https://example.invalid/a.svg"},{"image_url":"https://example.invalid/b.svg"},{"image_url":"https://example.invalid/c.svg"}],
          "solution":{"correct_indices":[0,2],"option_labels":["A","B","C"]}}),json!({"indices":[0,2]}),true),
        (json!({"kind":"order","options":["Blue","White","Red"],"flag_assembly":{"orientation":"vertical","colors":{"Blue":"#0000FF","White":"#FFFFFF","Red":"#FF0000"},"private":"secret-only"},
          "solution":{"order":["White","Blue","Red"]}}),json!({"items":["White","Blue","Red"]}),true),
    ]);
    for (i,(q,_,_)) in cases.iter_mut().enumerate(){
        q["prompt"]=json!(format!("Prepared question {i}"));q["duration"]=json!(60);q["answer_duration"]=json!(30);
        q["solution"]["private"]=json!("secret-only");
    }
    let count=cases.len() as i32;
    let expected_score=cases.iter().filter(|(_,_,correct)|*correct).count() as i64*10;
    let generations:Vec<_>=(0..cases.len()).map(|i|run_sid(stamp,2100+i as u32)).collect();
    let generation=generations[0].clone();
    let browser_cases:Vec<_>=cases.iter().map(|(q,a,correct)|json!({
        "kind":q["kind"],"answer":a,"correct":correct,
        "visual":q["flag_visual"]["type"],
        "stripes":q["options"].get(0).is_some_and(|o|o["stripes"].is_array()),
        "images":q["options"].get(0).is_some_and(|o|o["image_url"].is_string())
    })).collect();
    let (r,c,ids,gs,qs)=(room.clone(),code.clone(),roles.clone(),generations.clone(),cases.clone());
    tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        let mut tx=db.transaction().unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
         VALUES($1::text::uuid,'question',$2,0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+60000000,$3)",&[&r,&gs[0],&qs[0].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector)
          VALUES($1::text::uuid,$2,'Active answers',$3,$4,true)",&[&r,&c,&count,&ids[1].0]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&ids[1].0]).unwrap();
        for (sub,sid) in &ids{
            tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",&[sid,sub]).unwrap();
        }
        tx.execute("INSERT INTO qwiz_round_stand.teams(room,id) VALUES($1::text::uuid,1)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.team_display(room,id,public_id,position,name)
          VALUES($1::text::uuid,1,$2::text::uuid,1,'Team')",&[&r,&run_sid(stamp,2040)]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,1,1,true)",&[&r]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname)
          VALUES($1::text::uuid,1,$2::text::uuid,'Player')",&[&r,&run_sid(stamp,2050)]).unwrap();
        tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,1)",&[&r,&ids[0].0]).unwrap();
        for i in 1..qs.len(){
            tx.execute("INSERT INTO qwiz_round_stand.clock_next VALUES($1::text::uuid,$2,$3,$4,$5)",&[&r,&gs[i-1],&((i-1) as i32),&gs[i],&qs[i].0]).unwrap();
        }
        tx.commit().unwrap();
    }).await.unwrap();
    let k=key();
    let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")}).collect();
    let cache=std::sync::Arc::new(KeyCache::new(ISS,&snapshot(now()-1,&k,"stand-1"),Duration::from_secs(120)).unwrap());
    let api=bind(cache,config(),0,4).await.unwrap();let addr=api.address().unwrap();
    let(stop,shutdown)=tokio::sync::oneshot::channel();let server=tokio::spawn(api.serve(async{let _=shutdown.await;}));
    let result=tokio::task::spawn_blocking(move||{
        let mut db=config().connect(postgres::NoTls).unwrap();
        // Retired flag-memory and invalid imported presentation data must not
        // open a usable room or accept an answer. Preserve the active fixture.
        for invalid in [
            json!({"kind":"flag","options":["A","B"],"correct":1,"solution":{"flag_mode":"memory"}}),
            json!({"kind":"flag","options":["A","B"],"correct":1,"media_url":"https://example.invalid/flag.svg","flag_visual":{"type":"pixel","x":100,"y":50,"zoom":2,"pixels":20}}),
            json!({"kind":"flag","options":[{"orientation":"horizontal","stripes":["#ffffff","url(unsafe)"]},"B"],"correct":1})
        ]{
            db.execute("UPDATE qwiz_round_stand.rooms SET question=$2 WHERE id=$1::text::uuid",&[&room,&invalid]).unwrap();
            assert_eq!(rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code})).0,409);
            assert_eq!(rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[0]),&[],json!({"p_room":room,
              "p_payload":{"index":1,"expected_question_generation":generation,"expected_question_index":0}})).0,409);
        }
        db.execute("UPDATE qwiz_round_stand.rooms SET question=$2 WHERE id=$1::text::uuid",&[&room,&cases[0].0]).unwrap();
        let fixture=json!({"rust":format!("http://{addr}"),"room":room,"code":code,
          "player":tokens[0],"host":tokens[1],"cases":browser_cases});
        let output=std::process::Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("browser/active-answer-native-rpc-e2e.mjs"))
            .env_remove(URL).env("QWIZ_BROWSER_FIXTURE",fixture.to_string())
            .output().unwrap();
        assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
        println!("{}",String::from_utf8_lossy(&output.stdout));
        let row=db.query_one("SELECT (SELECT count(*) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid),
          (SELECT coalesce(sum(points),0) FROM qwiz_round_stand.answers WHERE room=$1::text::uuid),
          (SELECT coalesce(sum(score),0) FROM qwiz_round_stand.teams WHERE room=$1::text::uuid)",&[&room]).unwrap();
        assert_eq!((row.get::<_,i64>(0),row.get::<_,i64>(1),row.get::<_,i64>(2)),(i64::from(count),expected_score,expected_score));
        for (i,(_,answer,correct)) in cases.iter().enumerate(){
            let row=db.query_one("SELECT response,correct,points FROM qwiz_round_stand.answers WHERE room=$1::text::uuid AND question_index=$2",&[&room,&(i as i32)]).unwrap();
            assert_eq!(row.get::<_,Value>(0),*answer);
            assert_eq!(row.get::<_,bool>(1),*correct);
            assert_eq!(row.get::<_,i32>(2),if *correct{10}else{0});
        }
    }).await;
    stop.send(()).unwrap();server.await.unwrap().unwrap();result.unwrap();
}

#[path = "ordinary_answer_load/mod.rs"]
mod ordinary_answer_load;
