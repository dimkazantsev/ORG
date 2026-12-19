use qwiz_core::penalty::{Applied, Kind, Penalty, Question, QuizPenalties};
fn q(kind: Option<&str>, options: Option<u32>) -> Question {
    Question::from_fields(kind, options, None, None)
}
fn award(card: u32, first: u32, kind: Kind) -> Applied {
    Applied {
        card_position: card,
        first_question: first,
        kind,
    }
}
const SEED: u128 = 0x10203040_5060_4070_8090_a0b0c0d0e0f0;

#[test]
fn masked_questions_count_only_compatible_cards() {
    let list = [
        q(None, Some(5)),
        q(Some("numeric"), Some(5)),
        q(Some("multi"), Some(5)),
        q(Some("single"), Some(1)),
        q(Some("map"), Some(5)),
        q(Some("poll"), Some(5)),
    ];
    let index = QuizPenalties::new(&list);
    let b = [award(10, 0, Kind::BlindZone { seed: SEED })];
    for (i, left) in [(0, 3), (2, 2), (4, 1)] {
        let Some(Penalty::BlindZone {
            allowed_indices,
            remaining,
        }) = index.at(i, &b)
        else {
            panic!("missing blind zone");
        };
        assert_eq!(remaining, left);
        assert!(allowed_indices[0] < allowed_indices[1] && allowed_indices[1] < 5);
    }
    for i in [1, 3, 5, 6] {
        assert_eq!(index.at(i, &b), None);
    }
}

#[test]
fn fog_counts_all_questions_and_subtracts_flag_memory_exactly() {
    let list = [
        q(None, None),
        Question::from_fields(Some("flag"), Some(5), Some(19_000_003), Some(6_000_001)),
        Question::from_fields(Some("flag"), None, Some(1), Some(2)),
        q(None, None),
    ];
    let index = QuizPenalties::new(&list);
    let a = [award(10, 0, Kind::TimeFog)];
    assert_eq!(
        index.at(0, &a),
        Some(Penalty::TimeFog {
            cut_quarter_micros: 30_000_000,
            remaining: 3
        })
    );
    assert_eq!(
        index.at(1, &a),
        Some(Penalty::TimeFog {
            cut_quarter_micros: 13_000_002,
            remaining: 2
        })
    );
    assert_eq!(
        index.at(2, &a),
        Some(Penalty::TimeFog {
            cut_quarter_micros: 0,
            remaining: 1
        })
    );
    assert_eq!(index.at(3, &a), None);
}
#[test]
fn newest_applicable_card_wins_and_future_cards_do_not_hide_older_ones() {
    let list = [q(None, Some(2)), q(Some("numeric"), None), q(None, Some(2))];
    let ix = QuizPenalties::new(&list);
    let a = [
        award(30, 2, Kind::TimeFog),
        award(12, 0, Kind::BlindZone { seed: SEED }),
        award(5, 0, Kind::TimeFog),
    ];
    assert!(matches!(
        ix.at(0, &a),
        Some(Penalty::BlindZone { remaining: 3, .. })
    ));
    assert!(matches!(
        ix.at(1, &a),
        Some(Penalty::TimeFog { remaining: 2, .. })
    ));
    assert!(matches!(
        ix.at(2, &a),
        Some(Penalty::TimeFog { remaining: 3, .. })
    ));
}
#[test]
fn operating_system_draw_is_sorted_and_unique() {
    for _ in 0..100 {
        let draw = qwiz_core::penalty::draw_roulette().expect("OS entropy");
        let slots = draw.blocked_slots();
        assert!((1..=7).contains(&slots.len()));
        assert!(slots.iter().all(|n| (1..=8).contains(n)));
        assert!(slots.windows(2).all(|p| p[0] < p[1]));
    }
}

#[test]
fn matches_postgres_with_overlap_masking_and_fractional_deadlines() {
    fn val<T: std::str::FromStr>(text: &str) -> Option<T>
    where
        T::Err: std::fmt::Debug,
    {
        (text != "-" && text != "obj").then(|| text.parse().unwrap())
    }
    let fixture = include_str!("fixtures/postgres_penalties.tsv");
    let qs: Vec<_> = fixture
        .lines()
        .filter_map(|line| {
            let bits: Vec<_> = line.split('\t').collect();
            match bits.as_slice() {
                ["Q", kind, options, duration, memory] => Some(Question::from_fields(
                    (*kind != "-").then_some(*kind),
                    val(options),
                    val(duration),
                    val(memory),
                )),
                _ => None,
            }
        })
        .collect();
    let index = QuizPenalties::new(&qs);
    let mut awards = Vec::new();
    let mut count = 0;
    for row in fixture.lines() {
        if row.is_empty() || row.starts_with('#') {
            continue;
        }
        let bits: Vec<_> = row.split('\t').collect();
        match bits.as_slice() {
            ["Q", ..] => {}
            ["A", xs] => {
                awards.clear();
                for r in xs.split(';').filter(|r| !r.is_empty() && *r != "-") {
                    let parts: Vec<_> = r.split(',').collect();
                    let [p, f, k, s] = <[&str; 4]>::try_from(parts).unwrap();
                    let kind = match k {
                        "b" => Kind::BlindZone {
                            seed: u128::from_str_radix(s, 16).unwrap(),
                        },
                        "f" => Kind::TimeFog,
                        _ => panic!("unexpected award kind"),
                    };
                    awards.push(award(p.parse().unwrap(), f.parse().unwrap(), kind));
                }
            }
            ["C", question, kind, remaining, payload] => {
                let expected = match *kind {
                    "-" => None,
                    "time_fog" => Some(Penalty::TimeFog {
                        cut_quarter_micros: payload.parse().unwrap(),
                        remaining: remaining.parse().unwrap(),
                    }),
                    "blind_zone" => {
                        let (a, b) = payload.split_once(',').unwrap();
                        Some(Penalty::BlindZone {
                            allowed_indices: [a.parse().unwrap(), b.parse().unwrap()],
                            remaining: remaining.parse().unwrap(),
                        })
                    }
                    _ => panic!("unexpected output {row}"),
                };
                assert_eq!(
                    index.at(question.parse().unwrap(), &awards),
                    expected,
                    "{row}"
                );
                count += 1;
            }
            _ => panic!("bad fixture row: {row}"),
        }
    }
    assert_eq!(count, 180);
}
