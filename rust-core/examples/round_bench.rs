use qwiz_core::round::RoundProgress;
use std::{hint::black_box,time::Instant};
const ROUNDS:usize=20000;

fn scan(size:usize)->(f64,usize){
    let t=Instant::now();let mut completed=0;
    for _ in 0..ROUNDS {
        let mut answered=vec![false;size];
        for i in 0..size {
            answered[i]=true;
            completed+=usize::from(black_box(&answered).iter().all(|&a|a));
        }
        black_box(answered);
    }
    (t.elapsed().as_secs_f64()*1000.0,completed)
}
fn indexed(size:usize)->(f64,usize){
    let t=Instant::now();let mut completed=0;
    for _ in 0..ROUNDS {
        let mut progress=RoundProgress::new(size,Some(10000)).unwrap();
        for i in 0..size{progress.set_eligible(i,true).unwrap();}
        for i in 0..size {
            progress.record(i).unwrap();
            completed+=usize::from(black_box(&progress).can_reveal(5000));
        }
        black_box(progress);
    }
    (t.elapsed().as_secs_f64()*1000.0,completed)
}
fn median(mut data:Vec<f64>)->f64{data.sort_by(f64::total_cmp);data[data.len()/2]}
fn main(){
    println!("synthetic native Rust only; no database, auth, HTTP or concurrency; both include initialization");
    for size in [6,15,30,40,60,80,100] {
        assert_eq!(scan(size).1,ROUNDS);assert_eq!(indexed(size).1,ROUNDS);
        let (mut a,mut b)=(vec![],vec![]);
        for i in 0..5 {
            let (s,p)=if i%2==0{(scan(size),indexed(size))}else{let p=indexed(size);(scan(size),p)};
            assert_eq!(s.1,p.1);a.push(s.0);b.push(p.0);
        }
        println!("round_progress players={} rounds={} scan_ms={:.3} indexed_ms={:.3}",size,ROUNDS,median(a),median(b));
    }
}
