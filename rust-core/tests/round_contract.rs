use qwiz_core::round::{grade, Answer, Key, GradeError, Decimal, Participant, RoundGate, SubmissionError, RoundProgress, Phase, Verdict};

fn d(s: &str) -> Decimal { Decimal::parse(s).unwrap() }
#[test]
fn indexed_and_poll_answers() {
    let key = Key::Choice { count: 4, correct: Some(2), poll: false };
    assert_eq!(grade(&key, Answer::Choice(2), None).unwrap(), Verdict { correct: true, points: 10, choice: 2 });
    assert_eq!(grade(&key, Answer::Choice(1), None).unwrap().points, 0);
    assert_eq!(grade(&key, Answer::Choice(4), None), Err(GradeError::InvalidIndex));
    assert_eq!(grade(&key, Answer::Choice(2), Some(&[0, 1])), Err(GradeError::FrozenOption));
    let poll = Key::Choice { count: 4, correct: None, poll: true };
    assert_eq!(grade(&poll, Answer::Choice(2), None).unwrap().points, 0);
}
#[test]
fn multi_order_and_text() {
    let key = Key::Multi { count: 6, correct: &[1, 3] };
    assert!(grade(&key, Answer::Multi(&[3, 1, 1]), None).unwrap().correct);
    assert!(!grade(&key, Answer::Multi(&[1]), None).unwrap().correct);
    assert_eq!(grade(&key, Answer::Multi(&[]), None), Err(GradeError::InvalidCount));
    assert_eq!(grade(&key, Answer::Multi(&[1, 3]), Some(&[1])), Err(GradeError::FrozenOption));
    let key = Key::Ordered { expected: &["красный", "белый", "синий"] };
    assert!(grade(&key, Answer::Ordered(&["красный", "белый", "синий"]), None).unwrap().correct);
    assert!(!grade(&key, Answer::Ordered(&["белый", "красный", "синий"]), None).unwrap().correct);
    assert_eq!(grade(&key, Answer::Ordered(&["красный"]), None), Err(GradeError::InvalidCount));
    let key = Key::Text { expected: "барнаул", alternatives: &["город барнаул"] };
    assert!(grade(&key, Answer::Text("город барнаул"), None).unwrap().correct);
    assert_eq!(grade(&key, Answer::Text(""), None), Err(GradeError::EmptyText));
}
#[test]
fn numeric_and_hotspot_boundaries_are_exact() {
    let key = Key::Numeric { target:d("0.3"), tolerance:d("0.2") };
    assert!(grade(&key, Answer::Numeric(d("0.1")), None).unwrap().correct);
    assert!(!grade(&key, Answer::Numeric(d("0.099999999999999999")), None).unwrap().correct);
    assert_eq!(d("-12,50"),d("-12.5"));
    assert!(Decimal::parse("1e3").is_err());
    assert!(Decimal::parse("+1").is_err());
    let key = Key::Hotspot { x:d("50"), y:d("50"), radius:d("5") };
    assert!(grade(&key, Answer::Hotspot(d("53"),d("54")),None).unwrap().correct);
    assert!(!grade(&key, Answer::Hotspot(d("53.000000000000000001"),d("54")),None).unwrap().correct);
    assert_eq!(grade(&key, Answer::Hotspot(d("101"),d("54")),None),Err(GradeError::InvalidCoordinate));
    assert!(Decimal::parse("0.0000000000000000001").is_err());
}
#[test]
fn gate_rejects_stale_generation_and_respects_deadlines() {
    let base=RoundGate { phase:Phase::Question, paused:false,index:7,generation:"gen-b",ends_at_ms:Some(10000),cinema_wait_until_ms:None,flag_unlock_ms:Some(4000) };
    let mut p=Participant { eligible:true,answered:false,cut_seconds:2 };
    assert_eq!(base.check(p,5000,Some((7,"gen-a"))),Err(SubmissionError::StaleQuestion));
    assert_eq!(base.check(p,3999,Some((7,"gen-b"))),Err(SubmissionError::FlagLocked));
    assert_eq!(base.check(p,8000,Some((7,"gen-b"))),Err(SubmissionError::TimeFog));
    assert_eq!(base.check(p,7999,Some((7,"gen-b"))),Ok(()));
    p.answered=true;
    assert_eq!(base.check(p,5000,None),Err(SubmissionError::Duplicate));
    let cinema=RoundGate {ends_at_ms:None,cinema_wait_until_ms:Some(12000),flag_unlock_ms:None,..base};
    p.answered=false;
    assert_eq!(cinema.check(p,11000,None),Ok(()));
    assert_eq!(cinema.check(p,12000,None),Err(SubmissionError::Closed));
}
#[test]
fn early_completion_preserves_eligible_and_timeout_rules() {
    let mut round=RoundProgress::new(40,Some(10000)).unwrap();
    for i in 0..40 { round.set_eligible(i,true).unwrap(); }
    for i in 0..39 { assert!(round.record(i).unwrap()); assert!(!round.everyone_done(5000)); }
    assert!(!round.record(0).unwrap());
    assert!(round.record(39).unwrap());
    assert!(round.everyone_done(5000));
    round.set_paused(true);
    assert!(!round.everyone_done(5000));
    let mut round=RoundProgress::new(100,Some(10000)).unwrap();
    round.set_eligible(2,true).unwrap();
    round.set_eligible(99,true).unwrap();
    round.set_deadline(99,Some(8000)).unwrap();
    round.record(2).unwrap();
    assert!(!round.everyone_done(7999));
    assert!(round.everyone_done(8000));
    assert!(!RoundProgress::new(0,None).unwrap().everyone_done(0));
    let mut no_answer=RoundProgress::new(1,Some(10000)).unwrap();
    no_answer.set_eligible(0,true).unwrap(); no_answer.set_deadline(0,Some(5000)).unwrap();
    assert!(!no_answer.everyone_done(6000));
}
