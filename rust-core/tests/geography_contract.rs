use qwiz_core::geography::{
    plan_step, Catalog, History, Mode, PlanSeed, Region, Run, StepInput, Task,
};
fn region<'a>(
    id: &'a str,
    capital: &'a str,
    district: &'a str,
    flag: Option<&'a str>,
    neighbors: &'a [&'a str],
) -> Region<'a> {
    Region {
        id,
        name: id,
        capital,
        district,
        kind: "region",
        flag,
        neighbors,
    }
}
const SEED: PlanSeed = PlanSeed {
    room: 1,
    player: 2,
    card_position: 6,
};

#[test]
fn route_validates_modes_and_never_repeats_a_supported_pair_early() {
    let regions = [
        region("a", "Alpha", "one", Some("f"), &["b"]),
        region("b", "Beta", "one", None, &["a"]),
        region("c", "Gamma", "two", Some("g"), &["d"]),
        region("d", "Delta", "three", None, &["c"]),
        region("e", "Delta", "four", Some("h"), &[]),
    ];
    let bank = Catalog::new(&regions).unwrap();
    assert!(bank.plan(&[], Some(4), &[], SEED).is_err());
    let plans = bank
        .plan(
            &[Mode::Flag],
            Some(4),
            &[History {
                region: "a",
                mode: Mode::Flag,
            }],
            SEED,
        )
        .unwrap();
    let ids: Vec<_> = plans.iter().map(|p| p.region.id).collect();
    assert_ne!(ids[0], "a");
    assert_ne!(ids[1], "a");
    assert_ne!(ids[0], ids[1]);
    assert!(plans.iter().all(|p| p.region.flag.is_some()));
    let plans = bank
        .plan(
            &[Mode::Capital, Mode::District, Mode::Neighbour],
            Some(3),
            &[],
            SEED,
        )
        .unwrap();
    for p in &plans {
        match p.mode {
            Mode::Capital => {
                for a in &p.options {
                    for b in &p.options {
                        if a.id != b.id {
                            assert_ne!(a.capital, b.capital);
                        }
                    }
                }
            }
            Mode::District => {
                for a in &p.options {
                    for b in &p.options {
                        if a.id != b.id {
                            assert_ne!(a.district, b.district);
                        }
                    }
                }
            }
            Mode::Neighbour => assert!(
                p.region.neighbors.contains(&p.answer_region.id)
                    && p.options
                        .iter()
                        .skip(1)
                        .all(|r| !p.region.neighbors.contains(&r.id))
            ),
            _ => panic!("unexpected mode"),
        }
    }
}

#[test]
fn projection_preserves_per_mode_fields_without_exposing_answer() {
    let a = region("a", "A", "one", Some("flag-a"), &["b"]);
    let b = region("b", "B", "two", Some("flag-b"), &["a"]);
    let pool = [a, b];
    let bank = Catalog::new(&pool).unwrap();
    let modes = [
        Mode::Locate,
        Mode::Identify,
        Mode::Capital,
        Mode::Flag,
        Mode::Silhouette,
        Mode::Neighbour,
        Mode::Detective,
        Mode::District,
    ];
    let plans = bank.plan(&modes, Some(8), &[], SEED).unwrap();
    let tasks = bank.seal(&plans).unwrap();
    for task in &tasks {
        let p = task.public_question();
        match p.mode {
            Mode::Locate => assert!(
                p.name.is_some() && p.options.is_none() && p.region.is_none() && p.flag.is_none()
            ),
            Mode::Identify | Mode::Silhouette => assert!(
                p.region.is_some() && p.name.is_none() && p.options.is_some() && p.flag.is_none()
            ),
            Mode::Flag => assert!(p.flag.is_some() && p.region.is_none() && p.name.is_none()),
            Mode::Detective => assert!(
                p.capital.is_some()
                    && p.district.is_some()
                    && p.kind.is_some()
                    && p.name.is_none()
                    && p.flag.is_none()
            ),
            _ => assert!(
                p.name.is_some()
                    && p.region.is_none()
                    && p.capital.is_none()
                    && p.district.is_none()
                    && p.flag.is_none()
            ),
        }
        if let Some(opts) = p.options {
            assert!(opts
                .iter()
                .all(|o| o.id.len() == 32 && o.id.bytes().all(|b| b.is_ascii_hexdigit())));
            assert!(opts
                .iter()
                .enumerate()
                .all(|(i, o)| opts.iter().skip(i + 1).all(|z| z.id != o.id)));
        }
    }
}

fn run() -> Run {
    Run {
        index: 0,
        score: 0,
        correct: 0,
        updated_us: 0,
    }
}
fn time(at: i64, answer: Option<&str>) -> StepInput<'_> {
    StepInput {
        now_us: at,
        room_remaining_secs: 25,
        question_seconds: 5,
        paused: false,
        answer,
    }
}
fn locate_tasks<'a>(pool: &'a [Region<'a>]) -> Vec<Task<'a>> {
    let cat = Catalog::new(pool).unwrap();
    cat.seal(&cat.plan(&[Mode::Locate], Some(3), &[], SEED).unwrap())
        .unwrap()
}
#[test]
fn geography_timeout_never_uses_a_late_answer_for_the_next_question() {
    let pool = [
        region("a", "A", "one", None, &[]),
        region("b", "B", "two", None, &[]),
        region("c", "C", "three", None, &[]),
    ];
    let tasks = locate_tasks(&pool);
    let late = plan_step(&tasks, run(), time(10_000_000, Some("a"))).unwrap();
    assert_eq!(late.next.index, 2);
    assert_eq!(late.next.updated_us, 10_000_000);
    assert_eq!(late.points_delta, 0);
    assert!(!late.check_early_finish);
    assert!(late.timed_out);
    assert_eq!(late.last_correct, Some(false));
    assert_eq!(late.reveal.as_ref().unwrap().correct, None);
    let mut pause = time(10_000_000, Some("a"));
    pause.paused = true;
    let hold = plan_step(&tasks, run(), pause).unwrap();
    assert_eq!(hold.next, run());
    assert_eq!(hold.remaining_secs, 0);
}
#[test]
fn server_only_grading_and_finish_matches_existing_rpc() {
    let pool = [
        region("a", "A", "one", None, &[]),
        region("b", "B", "two", None, &[]),
        region("c", "C", "three", None, &[]),
    ];
    let tasks = locate_tasks(&pool);
    let mut state = run();
    for (i, task) in tasks.iter().enumerate() {
        let public = task.public_question();
        let answer = pool
            .iter()
            .find(|r| Some(r.name) == public.name)
            .unwrap()
            .id;
        let step = plan_step(&tasks, state, time(1_000_000 + i as i64, Some(answer))).unwrap();
        assert_eq!(step.points_delta, 10);
        assert_eq!(step.last_correct, Some(true));
        assert_eq!(step.check_early_finish, i == 2);
        assert!(step.was_open);
        assert_eq!(
            step.reveal.as_ref().unwrap().correct_region_id,
            Some(answer)
        );
        assert_eq!(
            step.reveal.as_ref().unwrap().selected_region_id,
            Some(answer)
        );
        state = step.next;
    }
    assert_eq!((state.index, state.score, state.correct), (3, 30, 3));
}

fn option_label<'a>(mode: Mode, r: &Region<'a>) -> &'a str {
    match mode {
        Mode::Capital => r.capital,
        Mode::District => r.district,
        _ => r.name,
    }
}
#[test]
fn matches_postgres_generated_routes_and_scoring_snapshots() {
    let pool = [
        Region {
            name: "Namea",
            ..region("a", "CapA", "North", Some("Fa"), &["b", "c"])
        },
        Region {
            name: "Nameb",
            ..region("b", "CapB", "North", None, &["a"])
        },
        Region {
            name: "Namec",
            ..region("c", "CapC", "East", Some("Fc"), &["a", "d"])
        },
        Region {
            name: "Named",
            ..region("d", "CapD", "East", None, &["c", "e"])
        },
        Region {
            name: "Namee",
            ..region("e", "CapE", "South", Some("Fe"), &[])
        },
        Region {
            name: "Namef",
            ..region("f", "CapD", "South", Some("Ff"), &["g"])
        },
        Region {
            name: "Nameg",
            ..region("g", "CapG", "West", None, &["f", "h"])
        },
        Region {
            name: "Nameh",
            ..region("h", "CapH", "West", Some("Fh"), &["g"])
        },
    ];
    let bank = Catalog::new(&pool).unwrap();
    let modes = [
        Mode::Locate,
        Mode::Identify,
        Mode::Capital,
        Mode::Flag,
        Mode::Silhouette,
        Mode::Neighbour,
        Mode::Detective,
        Mode::District,
    ];
    let seed = PlanSeed {
        room: 1,
        player: 2,
        card_position: 6,
    };
    let hist1 = [
        History {
            mode: Mode::Locate,
            region: "a",
        },
        History {
            mode: Mode::Flag,
            region: "c",
        },
        History {
            mode: Mode::Identify,
            region: "a",
        },
    ];
    let hist2: Vec<_> = pool
        .iter()
        .map(|x| History {
            mode: Mode::Locate,
            region: x.id,
        })
        .collect();
    let decks = [
        bank.plan(&modes, Some(8), &[], seed).unwrap(),
        bank.plan(&modes, Some(8), &hist1, seed).unwrap(),
        bank.plan(&modes, Some(8), &hist2, seed).unwrap(),
    ];
    let step_plans = pool[..3]
        .iter()
        .map(|r| qwiz_core::geography::TaskPlan {
            mode: Mode::Locate,
            region: r,
            answer_region: r,
            options: vec![r],
        })
        .collect::<Vec<_>>();
    let step_tasks = bank.seal(&step_plans).unwrap();
    let read = |s: &str| s.parse::<i64>().unwrap();
    let boolean = |s: &str| match s {
        "-" => None,
        "0" => Some(false),
        "1" => Some(true),
        _ => panic!("bad bool"),
    };
    let mut di = [0; 3];
    let mut checked = 0;
    for line in include_str!("fixtures/postgres_geography.tsv").lines() {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let f: Vec<_> = line.split('\t').collect();
        match f.as_slice() {
            ["D", s, mode, id, correct, labels] => {
                let suite = read(s) as usize;
                let p = &decks[suite][di[suite]];
                di[suite] += 1;
                assert_eq!(p.region.id, *id, "{line}");
                assert_eq!(Some(p.mode), Mode::parse(mode), "{line}");
                assert_eq!(option_label(p.mode, p.answer_region), *correct, "{line}");
                let mut native: Vec<_> =
                    p.options.iter().map(|r| option_label(p.mode, r)).collect();
                native.sort_unstable();
                assert_eq!(native.join(","), *labels, "{line}");
            }
            ["S", age, remain, pause, start, given, i, score, correct, left, open, timeout, last, delta, tick, visible, answer_text, hit, correct_region, selected] =>
            {
                let run = Run {
                    index: read(start) as usize,
                    score: 20,
                    correct: 2,
                    updated_us: -read(age),
                };
                let step = plan_step(
                    &step_tasks,
                    run,
                    StepInput {
                        now_us: 0,
                        room_remaining_secs: read(remain) as u32,
                        question_seconds: 5,
                        paused: boolean(pause).unwrap(),
                        answer: (*given != "-").then_some(*given),
                    },
                )
                .unwrap();
                assert_eq!(step.next.index, read(i) as usize, "{line}");
                assert_eq!(step.next.score, read(score) as i32, "{line}");
                assert_eq!(step.next.correct, read(correct) as u32, "{line}");
                assert_eq!(step.remaining_secs, read(left) as u32, "{line}");
                assert_eq!(Some(step.was_open), boolean(open), "{line}");
                assert_eq!(Some(step.timed_out), boolean(timeout), "{line}");
                assert_eq!(step.last_correct, boolean(last), "{line}");
                assert_eq!(step.points_delta, read(delta) as i32, "{line}");
                assert_eq!(Some(step.check_early_finish), boolean(tick), "{line}");
                assert_eq!(
                    Some(step.question_index.is_some()),
                    boolean(visible),
                    "{line}"
                );
                assert_eq!(
                    step.reveal.as_ref().map_or("-", |v| v.correct_text),
                    *answer_text,
                    "{line}"
                );
                assert_eq!(
                    step.reveal.as_ref().and_then(|v| v.correct),
                    boolean(hit),
                    "{line}"
                );
                assert_eq!(
                    step.reveal
                        .as_ref()
                        .and_then(|v| v.correct_region_id)
                        .unwrap_or("-"),
                    *correct_region,
                    "{line}"
                );
                assert_eq!(
                    step.reveal
                        .as_ref()
                        .and_then(|v| v.selected_region_id)
                        .unwrap_or("-"),
                    *selected,
                    "{line}"
                );
                checked += 1;
            }
            _ => panic!("fixture shape: {line}"),
        }
    }
    assert_eq!(di, [8; 3]);
    assert_eq!(checked, 180);
}
