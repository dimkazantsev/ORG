//! Exact server-side timing and score arithmetic for the existing noise contract.
#[derive(Clone, Copy, Debug)]
pub struct Window { start: i64, seconds: i32, slots: i32 }
impl Window {
    pub fn new(start: i64, seconds: i32, slots: i32) -> Option<Self> {
        if !(5..=120).contains(&seconds) || !(0..=10000).contains(&slots) { return None }
        let w=Self{start,seconds,slots};
        w.done()?;
        Some(w)
    }
    fn edge(&self, seconds:i64)->Option<i64>{self.start.checked_add(seconds.checked_mul(1_000_000)?)}
    pub fn claim_open(&self, now:i64)->bool{self.edge(17).is_some_and(|end|now<end)}
    pub fn submit_open(&self, slot:i32, now:i64)->bool{
        if slot<0||slot>=self.slots{return false}
        let end=20+i64::from(self.seconds)+i64::from(slot)*(i64::from(self.seconds)+2);
        match (self.edge(end),self.edge(end+5)){(Some(a),Some(b))=>now>=a&&now<=b,_=>false}
    }
    pub fn valid_counts(&self,quiet:i32,observed:i32)->bool{
        let expected=self.seconds*5;
        quiet>=0&&quiet<=observed&&observed<=expected&&observed*10>=expected*9
    }
    pub fn results(&self)->Option<i64>{self.edge(25+i64::from(self.slots)*i64::from(self.seconds)+i64::from((self.slots-1).max(0))*2)}
    pub fn done(&self)->Option<i64>{self.results()?.checked_add(8_000_000)}
    // PostgreSQL round(numeric,1) for a nonnegative mean of quiet*20/seconds.
    // No binary floating-point comparisons determine the ranking.
    pub fn points_tenths(&self,total:i64,valid:i64,quiet_sum:i64,cancelled:bool)->Option<i64>{
        if cancelled||total<=0||valid<=0||valid>total||valid.checked_mul(5)?<total.checked_mul(4)?||quiet_sum<0||quiet_sum>valid.checked_mul(i64::from(self.seconds)*5)?{return None}
        let d=valid.checked_mul(i64::from(self.seconds))?;
        let n=quiet_sum.checked_mul(200)?;
        n.checked_add(d/2)?.checked_div(d)
    }
}
/// Shared result projection for the read path and durable finalization.
/// The input must be in frozen slot order. Equal scores keep that order.
pub(crate) fn rating(w:Window,hall:bool,cancelled:bool,roster:&[serde_json::Value])->Option<serde_json::Value>{
 use serde_json::json;
 let mut rows=Vec::with_capacity(roster.len());
 for t in roster{
  let total=if hall{1}else{t["members"].as_i64()?};
  let valid=t["valid"].as_i64()?;let sum=t["quiet_sum"].as_i64()?;
  let points=w.points_tenths(total,valid,sum,cancelled);
  rows.push((points,json!({"id":t["id"],"name":t["name"],"score":points.map(|p|p as f64/10.0),"valid":valid,"total":total})));
 }
 rows.sort_by_key(|(p,_)|std::cmp::Reverse(*p));
 Some(json!(rows.into_iter().map(|(_,v)|v).collect::<Vec<_>>()))
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]
 fn exact_legacy_noise_edges_and_coverage(){
  let w=Window::new(123,5,2).unwrap();
  assert!(w.claim_open(17_000_122));assert!(!w.claim_open(17_000_123));
  assert!(!w.submit_open(0,25_000_122));assert!(w.submit_open(0,25_000_123));
  assert!(w.submit_open(0,30_000_123));assert!(!w.submit_open(0,30_000_124));
  assert!(w.submit_open(1,32_000_123));assert!(!w.submit_open(2,39_000_123));
  assert_eq!(w.results(),Some(37_000_123));assert_eq!(w.done(),Some(45_000_123));
  assert!(!w.valid_counts(22,22));assert!(w.valid_counts(22,23));assert!(!w.valid_counts(24,23));
  assert_eq!(w.points_tenths(5,3,60,false),None);
  assert_eq!(w.points_tenths(5,4,80,false),Some(800));
  assert_eq!(w.points_tenths(5,4,81,false),Some(810));
  assert_eq!(w.points_tenths(5,4,81,true),None);
  assert!(Window::new(i64::MAX,5,1).is_none());
  let w=Window::new(0,6,1).unwrap();assert_eq!(w.points_tenths(1,1,1,false),Some(33));
 }
}
