use qwiz_core::effects::{plan, Effect, Entry, Team};
use std::hint::black_box;
use std::time::Instant;

fn main() {
    const RUNS: usize = 31;
    const CALLS: usize = 100_000;
    let effects = [
        Effect::Headstart,
        Effect::Teamwork,
        Effect::Momentum,
        Effect::TimeFog,
        Effect::BlindZone,
        Effect::ResourceIntercept,
        Effect::Fog,
        Effect::Storm,
        Effect::Drain,
    ];
    let entry = Entry {
        was_question: false,
        is_question: true,
        previous_question: 4,
        question: 5,
        current_round: 2,
    };
    let winner = Team {
        id: 2,
        score: 120,
        members: 4,
    };
    let run = || {
        let started = Instant::now();
        let mut sum = 0i64;
        for i in 0..CALLS {
            let t = Team {
                id: 1,
                score: (i % 400) as i32,
                members: (i % 10) as u32,
            };
            let effect = effects[i % effects.len()];
            let o = black_box(plan(
                black_box(entry),
                2,
                false,
                black_box(effect),
                black_box(t),
                black_box(Some(winner)),
            ))
            .unwrap()
            .unwrap();
            sum += i64::from(o.points_awarded);
        }
        black_box(sum);
        (
            started.elapsed().as_secs_f64() * 1_000_000_000.0 / CALLS as f64,
            sum,
        )
    };
    let (_, baseline_checksum) = run();
    let mut ns = [0.0; RUNS];
    for n in &mut ns {
        let (elapsed, checksum) = run();
        assert_eq!(checksum, baseline_checksum);
        *n = elapsed;
    }
    ns.sort_unstable_by(f64::total_cmp);
    println!("Synthetic native planner, no database or network: {} runs of {} calls; median {:.1} ns/call, p95 batch {:.1} ns/call; checksum {}", RUNS, CALLS, ns[RUNS/2], ns[(RUNS*95).div_ceil(100)-1], baseline_checksum);
}
