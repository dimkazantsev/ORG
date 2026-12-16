#![cfg(feature = "http-stand")]
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use qwiz_core::geo_http_stand::{bind, JwtVerifier, Links};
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
fn config() -> postgres::Config {
    let cfg: postgres::Config = std::env::var(URL).unwrap().parse().unwrap();
    assert_eq!(cfg.get_dbname(), Some("qwiz_geo_stand"));
    assert!(matches!(cfg.get_hosts(),[postgres::config::Host::Tcp(s)] if s=="127.0.0.1"));
    cfg
}
fn seed(token: [u8; 32]) -> i64 {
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
    t.execute("INSERT INTO qwiz_geo_stand.sessions VALUES(sha256($1::bytea),$2,clock_timestamp()+interval '20 min')",&[&&token[..],&room]).unwrap();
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
    let mut token = [0u8; 32];
    getrandom::fill(&mut token).unwrap();
    let room = tokio::task::spawn_blocking(move || seed(token))
        .await
        .unwrap();
    let k = key();
    let api = bind(
        JwtVerifier::new(ISS, &keys(&k)).unwrap(),
        Links::from_json(
            &json!([{"subject":SUB,"session_id":SID,
            "stand_token":token.into_iter().map(|b|format!("{b:02x}")).collect::<String>()}])
            .to_string(),
        )
        .unwrap(),
        config(),
        0,
        3,
    )
    .await
    .unwrap();
    let addr = api.address().unwrap();
    assert!(addr.ip().is_loopback());
    let (stop, shutdown) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(api.serve(async {
        let _ = shutdown.await;
    }));
    let good = sign(&k, &claims(), "stand-1");
    let mut alt = claims();
    alt["session_id"] = json!("c3333333-3333-4333-8333-333333333333");
    let unlinked = sign(&k, &alt, "stand-1");
    let bad = sign(&key(), &claims(), "stand-1");
    tokio::task::spawn_blocking(move || {
        let request = json!({"room":room,"card":6,"expected_index":0,
            "request_id":"10000000000000000000000000000001","answer":"r_a"});
        let raw = request.to_string();
        assert_eq!(wire(addr, None, &raw).0, 401);
        assert_eq!(wire(addr, Some(&bad), &raw).0, 401);
        assert_eq!(wire(addr, Some(&unlinked), &raw).0, 403);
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
        let pair = std::thread::scope(|scope| {
            let a = scope.spawn(|| wire(addr, Some(&good), &raw));
            let b = scope.spawn(|| wire(addr, Some(&good), &raw));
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
        let mut db = config().connect(postgres::NoTls).unwrap();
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
