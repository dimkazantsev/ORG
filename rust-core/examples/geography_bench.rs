use qwiz_core::geography::{Catalog, History, Mode, PlanSeed, Region};
use std::{hint::black_box, time::Instant};

fn scan<'a>(
    regions: &[Region<'a>],
    history: &[History<'a>],
    count: usize,
) -> Vec<(&'a str, Vec<&'a str>)> {
    let mut used = history.to_vec();
    let mut out = Vec::with_capacity(count);
    for i in 1..=count {
        let pick=regions.iter().min_by_key(|r|{
            let uses=used.iter().filter(|x|x.region==r.id).count();
            let key=format!("{}:00000000-0000-0000-0000-000000000002:00000000-0000-0000-0000-000000000001:6:{i}",r.id);
            (uses>0,uses,md5::compute(key).0,r.id)
        }).unwrap();
        let mut rivals: Vec<_> = regions
            .iter()
            .filter(|r| r.id != pick.id)
            .map(|r| {
                let hash =
                    md5::compute(format!("{}:00000000-0000-0000-0000-000000000002:{i}", r.id)).0;
                (hash, r.id)
            })
            .collect();
        rivals.sort_unstable();
        let choices = std::iter::once(pick.id)
            .chain(rivals.into_iter().take(3).map(|(_, id)| id))
            .collect();
        out.push((pick.id, choices));
        used.push(History {
            mode: Mode::Locate,
            region: pick.id,
        });
    }
    out
}

fn measure<T>(mut f: impl FnMut() -> T) -> f64 {
    const REPS: u32 = 6;
    let now = Instant::now();
    for _ in 0..REPS {
        black_box(f());
    }
    now.elapsed().as_secs_f64() * 1000.0 / f64::from(REPS)
}
fn main() {
    let ids: Vec<_> = (0..89).map(|i| format!("r{i:02}")).collect();
    let regions: Vec<_> = ids
        .iter()
        .map(|id| Region {
            id,
            name: id,
            capital: id,
            district: id,
            kind: "test",
            flag: None,
            neighbors: &[],
        })
        .collect();
    let cat = Catalog::new(&regions).unwrap();
    for h in [0, 89, 890] {
        let history: Vec<_> = regions
            .iter()
            .cycle()
            .take(h)
            .map(|r| History {
                region: r.id,
                mode: Mode::Locate,
            })
            .collect();
        let old = || scan(black_box(&regions), black_box(&history), 15);
        let new = || {
            cat.plan(
                &[Mode::Locate],
                Some(15),
                black_box(&history),
                PlanSeed {
                    room: 1,
                    player: 2,
                    card_position: 6,
                },
            )
            .unwrap()
            .into_iter()
            .map(|p| {
                (
                    p.region.id,
                    p.options.into_iter().map(|o| o.id).collect::<Vec<_>>(),
                )
            })
            .collect::<Vec<_>>()
        };
        assert_eq!(old(), new());
        let _ = measure(old);
        let _ = measure(new);
        let mut a = [0.0; 9];
        let mut b = [0.0; 9];
        for i in 0..9 {
            if i % 2 == 0 {
                a[i] = measure(old);
                b[i] = measure(new);
            } else {
                b[i] = measure(new);
                a[i] = measure(old);
            }
        }
        a.sort_unstable_by(f64::total_cmp);
        b.sort_unstable_by(f64::total_cmp);
        println!("89 regions, 15 Locate tasks, {h} prior tasks: scan+sort {:.3} ms; indexed {:.3} ms; {:.2}x",
            a[4],b[4],a[4]/b[4]);
    }
}
