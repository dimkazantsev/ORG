use qwiz_core::minigame::{obstacle_ms, BonusVote, Choice, Strategy, VoteStage};
use std::{hint::black_box,time::Instant};

fn scan_obstacle(index:i32)->i64{
 1200+(1..=i64::from(index.clamp(1,200))).map(|n|(2200-55*n).max(850)).sum::<i64>()
}
fn obstacle_run(f:fn(i32)->i64,indices:&[i32])->(f64,i64){
 let t=Instant::now();let mut checksum=0;
 for &i in indices{checksum+=black_box(f(black_box(i)))}
 (t.elapsed().as_secs_f64()*1000.0,checksum)
}
fn scan_majority(votes:&[Option<Strategy>])->Option<Strategy>{
 let a=votes.iter().filter(|v|**v==Some(Strategy::Support)).count();
 let b=votes.iter().filter(|v|**v==Some(Strategy::Sabotage)).count();
 if a>votes.len()/2{Some(Strategy::Support)}else if b>votes.len()/2{Some(Strategy::Sabotage)}else{None}
}
fn vote_checksum(m:Option<Strategy>)->usize{match m{None=>0,Some(Strategy::Support)=>1,Some(Strategy::Sabotage)=>2}}
fn scan_votes(n:usize,events:&[(usize,bool)])->(f64,usize){
 let mut votes=vec![None;n];let t=Instant::now();let mut sum=0;
 for &(i,support) in events{
  // An uncast ballot keeps the first stage open. Like BonusVote, check
  // the majority before applying the ballot and again after applying it.
  let majority=scan_majority(black_box(&votes));
  let stage=if majority.is_some()&&votes.iter().all(Option::is_some){VoteStage::Option}else{VoteStage::Strategy};
  assert_eq!(stage,VoteStage::Strategy);
  votes[i]=Some(if support{Strategy::Support}else{Strategy::Sabotage});
  sum+=vote_checksum(scan_majority(black_box(&votes)));
 }
 (t.elapsed().as_secs_f64()*1000.0,sum)
}
fn indexed_votes(n:usize,events:&[(usize,bool)])->(f64,usize){
 let mut v=BonusVote::new(n,60,true).unwrap();let t=Instant::now();let mut sum=0;
 for &(i,support) in events{
  assert_eq!(black_box(&mut v).cast(i,if support{Choice::Support}else{Choice::Sabotage},0),Ok(VoteStage::Strategy));
  sum+=vote_checksum(v.majority());
 }
 (t.elapsed().as_secs_f64()*1000.0,sum)
}
fn median(mut a:Vec<f64>)->f64{a.sort_by(f64::total_cmp);a[a.len()/2]}
fn main(){
 println!("Synthetic single-thread native benchmark; no network or database");
 let indices:Vec<_>=(0..1_000_000).map(|i|i%204-1).collect();
 let(mut a,mut b)=(vec![],vec![]);
 for i in 0..5{
  let(x,y)=if i%2==0{(obstacle_run(scan_obstacle,&indices),obstacle_run(obstacle_ms,&indices))}else{let y=obstacle_run(obstacle_ms,&indices);(obstacle_run(scan_obstacle,&indices),y)};
  assert_eq!(x.1,y.1);a.push(x.0);b.push(y.0);
 }
 println!("obstacle cases={} scan_ms={:.3} indexed_ms={:.3}",indices.len(),median(a),median(b));
 for n in [6,15,30,40,60,80,100]{
  let mut seed=42_u64;
  let events:Vec<_>=(0..200_000).map(|_|{seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);(((seed>>32) as usize)%(n-1),(seed>>31)&1==1)}).collect();
  let(mut a,mut b)=(vec![],vec![]);
  for i in 0..5{
   let(x,y)=if i%2==0{(scan_votes(n,&events),indexed_votes(n,&events))}else{let y=indexed_votes(n,&events);(scan_votes(n,&events),y)};
   assert_eq!(x.1,y.1);a.push(x.0);b.push(y.0);
  }
  println!("bonus_vote players={} events={} scan_ms={:.3} indexed_ms={:.3}",n,events.len(),median(a),median(b));
 }
}
