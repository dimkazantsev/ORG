use qwiz_core::effects::{plan, Effect, Entry, Outcome, PlanError, Team};

fn at() -> Entry {
    Entry {
        was_question: false,
        is_question: true,
        previous_question: 12,
        question: 12,
        current_round: 3,
    }
}
fn team(id: u128, score: i32, members: u32) -> Team {
    Team { id, score, members }
}

#[test]
fn only_unapplied_effects_on_entry_to_the_target_round() {
    let t = team(1, 10, 4);
    for e in [
        Entry {
            is_question: false,
            ..at()
        },
        Entry {
            was_question: true,
            ..at()
        },
        Entry {
            current_round: 2,
            ..at()
        },
    ] {
        assert_eq!(plan(e, 3, false, Effect::Headstart, t, None), Ok(None));
    }
    assert_eq!(plan(at(), 3, true, Effect::Headstart, t, None), Ok(None));
    let next = Entry {
        previous_question: 11,
        was_question: true,
        ..at()
    };
    assert_eq!(
        plan(next, 3, false, Effect::Headstart, t, None)
            .unwrap()
            .unwrap()
            .target_score,
        Some(22)
    );
}

#[test]
fn boost_arithmetic_preserves_exact_rounding_and_caps() {
    let rows = [
        (Effect::Headstart, 1, 3, 13, 12),
        (Effect::Teamwork, 1, 0, 1, 0),
        (Effect::Teamwork, 1, 6, 19, 18),
        (Effect::Teamwork, 1, 99, 25, 24),
        (Effect::Momentum, 10, 2, 15, 5),
        (Effect::Momentum, 30, 2, 35, 5),
        (Effect::Momentum, 50, 2, 58, 8),
        (Effect::Momentum, 197, 2, 227, 30),
        (Effect::Fog, 3, 1, 0, -3),
        (Effect::Storm, 9, 1, 1, -8),
        (Effect::Drain, 12, 1, 0, -12),
    ];
    for (effect, prior, members, score, awarded) in rows {
        let got = plan(at(), 3, false, effect, team(1, prior, members), None)
            .unwrap()
            .unwrap();
        assert_eq!(
            got,
            Outcome {
                points_awarded: awarded,
                target_score: Some(score),
                winner_score: None,
                start_question: None
            }
        );
    }
}

#[test]
fn timed_effects_only_mark_the_start_question() {
    for effect in [Effect::TimeFog, Effect::BlindZone] {
        assert_eq!(
            plan(at(), 3, false, effect, team(1, 30, 1), None),
            Ok(Some(Outcome {
                points_awarded: 0,
                target_score: None,
                winner_score: None,
                start_question: Some(12)
            }))
        );
    }
}

#[test]
fn intercept_transfers_only_to_a_distinct_locked_winner() {
    let effect = Effect::ResourceIntercept;
    for (prior, moved) in [(0, 0), (9, 0), (10, 1), (99, 9), (100, 10), (101, 10)] {
        let got = plan(
            at(),
            3,
            false,
            effect,
            team(1, prior, 1),
            Some(team(2, 5, 8)),
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            got,
            Outcome {
                points_awarded: -moved,
                target_score: Some(prior - moved),
                winner_score: Some(5 + moved),
                start_question: Some(12)
            }
        );
    }
    for invalid in [None, Some(team(1, 33, 1))] {
        assert_eq!(
            plan(at(), 3, false, effect, team(1, 100, 1), invalid),
            Ok(Some(Outcome {
                points_awarded: 0,
                target_score: None,
                winner_score: None,
                start_question: None
            }))
        );
    }
}

#[test]
fn overflow_returns_no_partial_plan() {
    assert_eq!(
        plan(
            at(),
            3,
            false,
            Effect::Headstart,
            team(1, i32::MAX, 1),
            None
        ),
        Err(PlanError::ScoreOverflow)
    );
    assert_eq!(
        plan(
            at(),
            3,
            false,
            Effect::ResourceIntercept,
            team(1, 100, 1),
            Some(team(2, i32::MAX, 1))
        ),
        Err(PlanError::ScoreOverflow)
    );
    assert_eq!(
        plan(at(), 3, false, Effect::Drain, team(1, i32::MIN, 1), None),
        Err(PlanError::ScoreOverflow)
    );
}

#[test]
fn ballot_strategy_is_not_an_applicable_effect() {
    use qwiz_core::minigame::Choice;
    assert_eq!(Effect::from_choice(Choice::Support), None);
    assert_eq!(Effect::from_choice(Choice::Sabotage), None);
    assert_eq!(
        Effect::from_choice(Choice::BlindZone),
        Some(Effect::BlindZone)
    );
}
#[test]
fn matches_recorded_postgres_trigger() {
    fn val(s: &str) -> Option<i32> {
        (s != "-").then(|| s.parse().unwrap())
    }
    let mut compared = 0;
    for line in include_str!("fixtures/postgres_effects.tsv").lines() {
        if line.starts_with('#') || line.is_empty() {
            continue;
        }
        let fields: Vec<_> = line.split('\t').collect();
        let [effect, prior, members, winner, gate, marked, points, target, winner_score, start] =
            <[&str; 10]>::try_from(fields).expect("recorded fixture shape");
        let effect = match effect {
            "headstart" => Effect::Headstart,
            "teamwork" => Effect::Teamwork,
            "momentum" => Effect::Momentum,
            "fog" => Effect::Fog,
            "storm" => Effect::Storm,
            "drain" => Effect::Drain,
            "time_fog" => Effect::TimeFog,
            "blind_zone" => Effect::BlindZone,
            "resource_intercept" => Effect::ResourceIntercept,
            _ => panic!("unknown fixture effect"),
        };
        let t = team(1, prior.parse().unwrap(), members.parse().unwrap());
        let w = match winner {
            "valid" => Some(team(2, 40, 0)),
            "same" => Some(t),
            "absent" | "foreign" => None,
            _ => panic!("unknown fixture winner"),
        };
        let entry = Entry {
            was_question: matches!(gate, "same" | "advance"),
            is_question: gate != "closed",
            previous_question: u32::from(gate != "advance"),
            question: 1,
            current_round: if gate == "round_mismatch" { 2 } else { 3 },
        };
        let expected = match marked {
            "0" => None,
            "1" => Some(Outcome {
                points_awarded: val(points).unwrap(),
                target_score: val(target),
                winner_score: val(winner_score),
                start_question: val(start).map(|v| u32::try_from(v).unwrap()),
            }),
            _ => panic!("invalid persistence marker"),
        };
        assert_eq!(
            plan(entry, 3, gate == "applied", effect, t, w),
            Ok(expected),
            "{line}"
        );
        compared += 1;
    }
    assert_eq!(compared, 261);
}
