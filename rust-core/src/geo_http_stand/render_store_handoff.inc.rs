// Test-only adapter: same Render Rust router and role/TLS construction as
// the production binary, with the destination forcibly restricted to the
// disposable loopback PG used by render-store/tls-fixture.mjs.
#[test]
#[ignore = "fresh isolated Render-shaped PostgreSQL with local TLS and handoff parent process"]
fn native_classroom_handoff_release_tls_fixture() {
    use super::super::{public_answer_http, KeyCache};
    use serde_json::{json, Value};
    use std::{
        io::Write,
        net::{IpAddr, Ipv4Addr},
        sync::Arc,
        time::Duration,
    };

    let port = std::env::var("QWIZ_RENDER_TLS_FIXTURE_PORT")
        .unwrap()
        .parse::<u16>()
        .unwrap();
    assert!(port >= 1024);
    let proof = opaque_file("QWIZ_RENDER_TLS_FIXTURE_PROOF").unwrap();
    let proof_digest = ring::digest::digest(&ring::digest::SHA256, proof.as_bytes())
        .as_ref()
        .try_into()
        .unwrap();
    let root = fixed_file("QWIZ_RENDER_TLS_FIXTURE_CA", 32_768).unwrap();
    let build_target = |role, group| {
        let key = match role {
            RenderStoreRole::Game => "QWIZ_RENDER_TLS_FIXTURE_GAME",
            RenderStoreRole::Authority => "QWIZ_RENDER_TLS_FIXTURE_AUTH",
        };
        let mut config =
            RenderPostgres::driver_config("localhost", port, role, &password_file(key).unwrap());
        config.hostaddr(IpAddr::V4(Ipv4Addr::LOCALHOST));
        RenderPostgres {
            role,
            classroom_group: group,
            native_classroom_launch: std::env::var("QWIZ_RENDER_TLS_FIXTURE_DYNAMIC").as_deref()
                == Ok("1"),
            config,
            tls: trusted_connector(&root).unwrap(),
            host: "ep-quiz-store-1234.c-5.us-west-2.aws.neon.tech".into(),
            storage: "7829d050-98ca-49cd-b374-aa6d841be670".into(),
            service: "srv-releasefixture01".into(),
            proof_digest,
        }
    };
    let snapshot =
        std::fs::read_to_string(std::env::var("QWIZ_RENDER_TLS_HANDOFF_JWKS").unwrap()).unwrap();
    let verifier = Arc::new(
        KeyCache::new(
            "https://qwiz-persistent-preview.invalid/auth/v1",
            &snapshot,
            Duration::from_secs(900),
        )
        .unwrap(),
    );
    let owner = std::env::var("QWIZ_RENDER_TLS_FIXTURE_GROUP_OWNER").unwrap();
    let dynamic = std::env::var("QWIZ_RENDER_TLS_FIXTURE_DYNAMIC").as_deref() == Ok("1");
    let authority = build_target(RenderStoreRole::Authority, None);
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        let reply = |v: Value| {
            let mut out = std::io::stdout().lock();
            writeln!(out, "CLASSROOM_HANDOFF_CONTROL {v}").unwrap();
            out.flush().unwrap();
        };
        let mut group: Option<RenderGroup> = None;
        let read_lease = || {
            let store = authority.clone();
            let host = owner.clone();
            tokio::task::spawn_blocking(move || {
                store.current_classroom_lease(&host).unwrap().unwrap()
            })
        };
        let mut generation = None;
        let expiry = std::env::var("QWIZ_RENDER_TLS_FIXTURE_EXPIRY_RECOVERY").as_deref() == Ok("1");
        let repeat=std::env::var("QWIZ_RENDER_TLS_FIXTURE_REPEAT").as_deref()==Ok("1");
        let phases = &["prepare", "classroom", "restart", "recovery"][..if expiry || repeat { 4 } else { 3 }];
        for &phase in phases {
            if (expiry||repeat) && phase == "recovery" {
                let latest = read_lease().await.unwrap();
                assert_ne!(Some(latest.generation.clone()), generation);
                assert_ne!(group.as_ref().unwrap().room(), latest.group.room());
                group = Some(latest.group);
            }
            if dynamic && phase == "restart" {
                let latest = read_lease().await.unwrap();
                assert_eq!(Some(latest.generation), generation);
                assert_eq!(group.as_ref().unwrap().room(), latest.group.room());
                group = Some(latest.group);
            }
            let router = public_answer_http::bind_render_play(
                verifier.clone(),
                build_target(RenderStoreRole::Game, group.clone()),
                0,
                2,
            )
            .await
            .unwrap();
            let addr = router.address().unwrap();
            assert!(addr.ip().is_loopback());
            let (stop, done) = tokio::sync::oneshot::channel::<()>();
            let server = tokio::spawn(router.serve(async move {
                let _ = done.await;
            }));
            reply(json!({"phase":phase,"port":addr.port()}));
            let message: Value = tokio::task::spawn_blocking(|| {
                let mut raw = String::new();
                assert!(std::io::stdin().read_line(&mut raw).unwrap() > 0);
                serde_json::from_str(&raw).unwrap()
            })
            .await
            .unwrap();
            match phase {
                "prepare" if dynamic => {
                    assert_eq!(message, json!({"cmd":"activate"}));
                    let lease = read_lease().await.unwrap();
                    assert_eq!(lease.group.cap(), 100);
                    generation = Some(lease.generation);
                    group = Some(lease.group);
                }
                "prepare" => {
                    assert_eq!(message["cmd"], "arm");
                    let pin = RenderGroup {
                        room: message["room"].as_str().unwrap().to_owned(),
                        code: message["code"].as_str().unwrap().to_owned(),
                        cap: 100,
                        end: message["expiresAt"].as_i64().unwrap(),
                        classroom: true,
                        admit_until: message["admitUntil"].as_i64(),
                    };
                    assert!(super::super::jwt::uuid(pin.room()));
                    assert!(super::super::jwt::room_code(pin.code()));
                    let tested = pin.clone();
                    let store = authority.clone();
                    let host = owner.clone();
                    tokio::task::spawn_blocking(move || {
                        let mut db = store.connect().unwrap();
                        assert!(
                            tested.verify(&mut db, &host),
                            "runtime authority must see the exact armed room"
                        );
                        assert!(!RenderGroup { cap: 99, ..tested }.verify(&mut db, &host));
                    })
                    .await
                    .unwrap();
                    group = Some(pin);
                }
                "classroom" => assert_eq!(message["cmd"], "restart"),
                "restart" if expiry||repeat => assert_eq!(message["cmd"], "recovery"),
                _ => assert_eq!(message["cmd"], "done"),
            }
            let _ = stop.send(());
            tokio::time::timeout(Duration::from_secs(12), server)
                .await
                .unwrap()
                .unwrap()
                .unwrap();
        }
    });
}
