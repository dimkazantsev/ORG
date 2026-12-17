//! Durable settlement for an explicitly prepared roulette visit. Future
//! card exclusion must be integrated before admitting timeline progression.
use crate::{geo_pg_stand::Error,ordinary_clock::Step};
use postgres::{Client,Statement,Transaction};
pub(crate) struct Lifecycle{run:Statement,mark:Statement,outcomes:Statement,deadline:Statement}
impl Lifecycle{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   run:db.prepare("SELECT b.started_us,b.betting_ends_us,b.result_ends_us,b.blocked_slots,b.settled_us FROM qwiz_round_stand.roulette_runs b JOIN qwiz_round_stand.rooms r ON (r.id,r.generation)=(b.room,b.generation) WHERE b.room=$1::text::uuid AND b.card=$2 FOR UPDATE OF b")?,
   mark:db.prepare("UPDATE qwiz_round_stand.roulette_runs SET betting_ends_us=$3,result_ends_us=$4,settled_us=$5 WHERE room=$1::text::uuid AND card=$2 AND settled_us IS NULL")?,
   outcomes:db.prepare(r#"
    WITH next_card AS(SELECT min(card) card FROM qwiz_round_stand.ordinary_cards WHERE room=$1::text::uuid AND card>$2 AND kind IN ('round','secret','blitz','captain','roulette'))
    UPDATE qwiz_round_stand.roulette_members m SET outcome=CASE WHEN slot IS NULL THEN 'no_pick' WHEN slot=ANY($3::int[]) THEN 'eliminated' ELSE 'survived' END,
     skip_card=CASE WHEN slot=ANY($3::int[]) THEN (SELECT card FROM next_card) END
    WHERE m.room=$1::text::uuid AND m.card=$2 AND m.outcome IS NULL
   "#)?,
   deadline:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
  })
 }
 // Caller holds the room lock; no read path can write a settlement.
 pub(crate) fn settle(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,all_picked:bool)->Result<bool,Error>{
  let Some(r)=tx.query_opt(&self.run,&[&room,&card])? else{return Err(Error::Conflict)};
  if r.get::<_,Option<i64>>(4).is_some(){return Ok(false)}
  let start:i64=r.get(0);let bet:i64=r.get(1);let result:i64=r.get(2);
  if now<start.checked_add(10_000_000).ok_or(Error::InvalidInput)?||(!all_picked&&now<bet){return Ok(false)}
  let blocked:Vec<i32>=r.get(3);
  let mut unique=blocked.clone();unique.sort_unstable();unique.dedup();
  if unique.len()!=blocked.len()||!(1..=7).contains(&blocked.len())||blocked.iter().any(|n|!(1..=8).contains(n)){return Err(Error::LegacyDeck)}
  let (bet,result)=if all_picked&&now<bet{(now,now.checked_add(6_000_000).ok_or(Error::InvalidInput)?)}else{(bet,result)};
  if tx.execute(&self.mark,&[&room,&card,&bet,&result,&now])?!=1{return Err(Error::Conflict)}
  tx.execute(&self.outcomes,&[&room,&card,&blocked])?;
  tx.execute(&self.deadline,&[&room,&result])?;
  Ok(true)
 }
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64)->Result<Step,Error>{
  // Park after results until all subsequent activity eligibility paths
  // enforce the persisted skip receipt. Never silently skip penalties.
  Ok(if self.settle(tx,room,card,now,false)?{Step::Activity}else{Step::Parked})
 }
}
