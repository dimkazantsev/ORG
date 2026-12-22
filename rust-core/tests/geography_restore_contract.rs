use qwiz_core::geography::{GeoError, Mode, RestoreError, RestoredDeck, Run, StepInput};
const A: &str = "0123456789abcdef0123456789abcdef";
const B: &str = "fedcba9876543210fedcba9876543210";
const TEXT: &str = r#"{"mode":"capital","region":"r_a","answer":"0123456789abcdef0123456789abcdef","name":"Старое название","capital":"Первый","district":"Центр","region_type":"область","flag":null,"options":[{"id":"fedcba9876543210fedcba9876543210","text":"Вариант \"Б\""},{"id":"0123456789abcdef0123456789abcdef","text":"Первый"}]}"#;
const MAP: &str = r#"{"mode":"locate","region":"r_a","answer":"r_a","name":"Старое название","capital":"Первый","district":"Центр","region_type":"область","flag":null,"options":[{"id":"r_a","text":"Старое название"}]}"#;

fn state(index: usize) -> Run {
    Run {
        index,
        score: 20,
        correct: 2,
        updated_us: 0,
    }
}
fn input(now_us: i64, answer: Option<&str>) -> StepInput<'_> {
    StepInput {
        now_us,
        room_remaining_secs: 20,
        question_seconds: 5,
        paused: false,
        answer,
    }
}
#[test]
fn restores_opaque_tokens_and_option_order_across_reconnect() {
    let json = format!("[{TEXT}]");
    let first = RestoredDeck::decode(&json, &[Mode::Capital]).unwrap();
    let snapshot = first.public_json(0).unwrap().unwrap();
    drop(first);
    let restored = RestoredDeck::decode(&json, &[Mode::Capital]).unwrap();
    assert_eq!(restored.public_json(0).unwrap().unwrap(), snapshot);
    let v: serde_json::Value = serde_json::from_str(&snapshot).unwrap();
    assert_eq!(v["options"][0]["id"], B);
    assert_eq!(v["options"][0]["text"], "Вариант \"Б\"");
    assert_eq!(v["options"][1]["id"], A);
    assert!(v.get("answer").is_none() && v.get("capital").is_none() && v.get("region").is_none());
    let graded = restored
        .plan_step(state(0), input(1, Some(A)), |_| {
            panic!("text answer needs no catalog")
        })
        .unwrap();
    assert_eq!(graded.points_delta, 10);
    assert_eq!(graded.reveal.unwrap().correct_text, "Первый");
    assert!(graded.check_early_finish);
    let wrong = restored
        .plan_step(state(0), input(1, Some(B)), |_| None)
        .unwrap();
    assert_eq!(
        (wrong.next.index, wrong.points_delta, wrong.last_correct),
        (1, 0, Some(false))
    );
}

#[test]
fn locate_snapshot_keeps_stored_name_but_feedback_uses_trusted_label() {
    let json = format!("[{MAP}]");
    let deck = RestoredDeck::decode(&json, &[Mode::Locate]).unwrap();
    let v: serde_json::Value =
        serde_json::from_str(&deck.public_json(0).unwrap().unwrap()).unwrap();
    assert_eq!(
        v,
        serde_json::json!({"mode":"locate","name":"Старое название"})
    );
    assert_eq!(deck.public_json(1).unwrap(), None);
    let grade = deck
        .plan_step(state(0), input(2, Some("r_a")), |id| {
            (id == "r_a").then_some("Текущее название")
        })
        .unwrap();
    assert_eq!(grade.reveal.unwrap().correct_text, "Текущее название");
    assert!(matches!(
        deck.plan_step(state(0), input(2, Some("r_a")), |_| None),
        Err(GeoError::MissingLocateLabel)
    ));
    let mut paused = input(3, Some("r_a"));
    paused.paused = true;
    assert_eq!(
        deck.plan_step(state(0), paused, |_| panic!("paused lookup"))
            .unwrap()
            .points_delta,
        0
    );
}

#[test]
fn expired_stored_question_never_grades_a_token_for_the_next() {
    let json = format!("[{MAP},{TEXT}]");
    let deck = RestoredDeck::decode(&json, &[Mode::Locate, Mode::Capital]).unwrap();
    let step = deck
        .plan_step(state(0), input(5_000_000, Some(A)), |_| Some("Регион"))
        .unwrap();
    assert!(step.timed_out);
    assert_eq!(
        (
            step.next.index,
            step.next.score,
            step.points_delta,
            step.check_early_finish
        ),
        (1, 20, 0, false)
    );
    assert_eq!(step.reveal.unwrap().correct, None);
    assert_eq!(step.question_index, Some(1));
}

#[test]
fn malformed_payload_falls_back_and_never_prints_private_tokens() {
    let repeated = format!("[{TEXT},{TEXT}]");
    assert!(matches!(
        RestoredDeck::decode(&repeated, &[Mode::Capital]),
        Err(RestoreError::DuplicateToken { task: 1 })
    ));
    let json = format!("[{TEXT}]");
    assert!(matches!(
        RestoredDeck::decode(&json, &[Mode::Locate]),
        Err(RestoreError::DisallowedMode { task: 0 })
    ));
    let missing = json.replacen(A, "00000000000000000000000000000000", 1);
    let err = RestoredDeck::decode(&missing, &[Mode::Capital])
        .err()
        .unwrap();
    assert_eq!(err, RestoreError::InvalidAnswer { task: 0 });
    assert!(!format!("{err:?}").contains(A));
    assert!(RestoredDeck::decode("[{\"answer\":\"TOP SECRET\"}]", &[Mode::Capital]).is_err());
    let too_large = " ".repeat(1_048_577);
    assert!(matches!(
        RestoredDeck::decode(&too_large, &[Mode::Capital]),
        Err(RestoreError::SizeLimit)
    ));
}

#[test]
fn restored_player_payloads_and_feedback_match_postgres_rpc() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/postgres_geography_restore.json")).unwrap();
    let json = fixture["stored"].to_string();
    let all = [
        Mode::Locate,
        Mode::Identify,
        Mode::Capital,
        Mode::Flag,
        Mode::Silhouette,
        Mode::Neighbour,
        Mode::Detective,
        Mode::District,
    ];
    let deck = RestoredDeck::decode(&json, &all).unwrap();
    for (i, expected) in fixture["snapshots"].as_array().unwrap().iter().enumerate() {
        let got: serde_json::Value =
            serde_json::from_str(&deck.public_json(i).unwrap().unwrap()).unwrap();
        assert_eq!(got, expected["question"], "stored question {i}");
        let answer = fixture["stored"][i]["answer"].as_str().unwrap();
        let step = deck
            .plan_step(state(i), input(0, Some(answer)), |id| {
                (id == "b").then_some("Nameb")
            })
            .unwrap();
        let last = step.reveal.unwrap();
        assert_eq!(
            serde_json::json!({"correct":last.correct,"correct_text":last.correct_text,
            "correct_region_id":last.correct_region_id,"selected_region_id":last.selected_region_id}),
            expected["last_answer"],
            "graded question {i}"
        );
        // The wrapper sets a 5 second timer exactly as the SQL oracle does.
        assert_eq!(
            serde_json::json!([
                step.next.score,
                step.next.correct,
                step.remaining_secs,
                step.points_delta
            ]),
            serde_json::json!([
                expected["score"],
                expected["correct"],
                expected["remaining"],
                expected["points"]
            ])
        );
    }
    assert_eq!(deck.len(), 9);
}
