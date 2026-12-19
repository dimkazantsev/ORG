use qwiz_core::geography::{Mode, RestoredDeck};
use serde_json::json;
use std::{hint::black_box, time::Instant};
fn batch<T>(rounds: u32, f: impl Fn() -> T) -> f64 {
    let start = Instant::now();
    for _ in 0..rounds {
        black_box(f());
    }
    start.elapsed().as_secs_f64() * 1_000_000.0 / f64::from(rounds)
}
fn main() {
    let staged: Vec<_> = (0..89)
        .map(|i| {
            let mut options = Vec::new();
            for k in 0..4 {
                options.push(json!({"id":format!("{:032x}",i*4+k),"text":format!("Вариант {k}")}));
            }
            json!({"mode":"capital","region":format!("r{i}"),"answer":format!("{:032x}",i*4+1),
          "name":"Архивное имя","capital":"Центр","district":"Старый округ","region_type":"область",
          "flag":null,"options":options})
        })
        .collect();
    let raw = serde_json::to_string(&staged).unwrap();
    let allowed = [Mode::Capital];
    let restored = RestoredDeck::decode(&raw, &allowed).unwrap();
    assert_eq!(restored.len(), 89);
    let before = restored.public_json(57).unwrap().unwrap();
    assert_eq!(
        before,
        RestoredDeck::decode(&raw, &allowed)
            .unwrap()
            .public_json(57)
            .unwrap()
            .unwrap()
    );
    let mut a = [0.0; 9];
    let mut b = [0.0; 9];
    for i in 0..9 {
        a[i] = batch(1_000, || {
            RestoredDeck::decode(black_box(&raw), &allowed)
                .unwrap()
                .public_json(57)
                .unwrap()
        });
        b[i] = batch(20_000, || restored.public_json(black_box(57)).unwrap());
    }
    a.sort_unstable_by(f64::total_cmp);
    b.sort_unstable_by(f64::total_cmp);
    println!("89 tasks / {} bytes, local median: decode + project {:.2} us; project from validated deck {:.2} us",
        raw.len(),a[4],b[4]);
}
