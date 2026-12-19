use qwiz_core::penalty::{Applied, Kind, Penalty, Question, QuizPenalties};
use std::hint::black_box;
use std::time::Instant;

const SEED: u128 = 0x10203040_5060_4070_8090_a0b0c0d0e0f0;
const UUID: &str = "10203040-5060-4070-8090-a0b0c0d0e0f0";

fn reference(flags: &[bool], question: u32, options: u32) -> Penalty {
    let eligible = flags[..=question as usize].iter().filter(|v| **v).count();
    let mut ranked: Vec<_> = (0..options)
        .map(|i| (md5::compute(format!("{UUID}:{question}:{i}")).0, i))
        .collect();
    ranked.sort_unstable();
    let mut pair = [ranked[0].1, ranked[1].1];
    pair.sort_unstable();
    Penalty::BlindZone {
        allowed_indices: pair,
        remaining: (4 - eligible) as u8,
    }
}

fn batch(mut f: impl FnMut() -> Penalty, rounds: u32) -> f64 {
    let start = Instant::now();
    for _ in 0..rounds {
        black_box(f());
    }
    1_000_000_000.0 * start.elapsed().as_secs_f64() / f64::from(rounds)
}

fn main() {
    const CALLS: u32 = 10_000;
    const RUNS: usize = 9;
    for size in [32u32, 128, 512] {
        let question = size - 1;
        let options = 12;
        let flags: Vec<_> = (0..size).map(|i| i == 0 || i == question).collect();
        let metadata: Vec<_> = flags
            .iter()
            .map(|v| {
                Question::from_fields(
                    Some(if *v { "multi" } else { "numeric" }),
                    Some(options),
                    None,
                    None,
                )
            })
            .collect();
        let index = QuizPenalties::new(&metadata);
        let awards = [Applied {
            card_position: 1,
            first_question: 0,
            kind: Kind::BlindZone { seed: SEED },
        }];
        let old = || reference(black_box(&flags), black_box(question), black_box(options));
        let new = || index.at(black_box(question), black_box(&awards)).unwrap();
        assert_eq!(old(), new());
        let _ = batch(old, 1000);
        let _ = batch(new, 1000);
        let mut a = [0.0; RUNS];
        let mut b = [0.0; RUNS];
        for i in 0..RUNS {
            if i % 2 == 0 {
                a[i] = batch(old, CALLS);
                b[i] = batch(new, CALLS);
            } else {
                b[i] = batch(new, CALLS);
                a[i] = batch(old, CALLS);
            }
        }
        a.sort_unstable_by(f64::total_cmp);
        b.sort_unstable_by(f64::total_cmp);
        println!("{size} questions, {options} choices: native scan+sort {:.0} ns, indexed+top-two {:.0} ns, {:.2}x",
            a[RUNS/2],b[RUNS/2],a[RUNS/2]/b[RUNS/2]);
    }
}
