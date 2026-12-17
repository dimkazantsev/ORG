//! Private roulette picks and role-scoped read-only results.
use crate::{geo_pg_stand::Error,ordinary_view::Viewer,roulette_lifecycle::Lifecycle};
use postgres::{Client,Statement};
use serde_json::{json,Value};
const LOCK:&str=r#"
WITH locked AS MATERIALIZED(
 SELECT r.phase,r.paused,b.started_us,b.betting_ends_us,b.settled_us,m.player,s.not_after
 FROM qwiz_round_stand.rooms r JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='roulette'
 JOIN qwiz_round_stand.roulette_runs b ON (b.room,b.card,b.generation)=(r.id,a.card,r.generation)
 JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=$2
 JOIN qwiz_round_stand.roulette_members m ON (m.room,m.card,m.player)=(b.room,b.card,x.player)
 JOIN qwiz_round_stand.players p ON (p.room,p.id,p.team)=(m.room,m.player,m.team) AND p.eligible
 JOIN qwiz_geo_stand.auth_sessions s ON s.id=$1 AND s.user_id=$2
 WHERE r.id=$4::text::uuid AND b.card=$5
 FOR UPDATE OF r,b,m FOR SHARE OF a,x,p,s
), wall AS MATERIALIZED(SELECT clock_timestamp() at FROM locked)
SELECT l.*,(extract(epoch FROM w.at)*1000000)::bigint FROM locked l CROSS JOIN wall w
WHERE (l.not_after IS NULL OR l.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
"#;
const READ:&str=r#"
WITH wall AS MATERIALIZED(SELECT clock_timestamp() at),
scope AS MATERIALIZED(
 SELECT b.*,w.at,(extract(epoch FROM w.at)*1000000)::bigint now_us,m.slot,m.outcome,m.player,r.paused
 FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='roulette'
 JOIN qwiz_round_stand.roulette_runs b ON (b.room,b.card,b.generation)=(r.id,a.card,r.generation)
 CROSS JOIN wall w
 LEFT JOIN qwiz_geo_stand.auth_sessions s ON s.id=$2 AND s.user_id=$3
  AND (s.not_after IS NULL OR s.not_after>w.at) AND w.at<to_timestamp($4::bigint::double precision)
 LEFT JOIN qwiz_geo_stand.host_admins h ON h.user_id=s.user_id
 LEFT JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=s.user_id
 LEFT JOIN qwiz_round_stand.players p ON (p.room,p.id)=(x.room,x.player) AND p.eligible
 LEFT JOIN qwiz_round_stand.roulette_members m ON (m.room,m.card,m.player,m.team)=(b.room,b.card,p.id,p.team)
 WHERE d.code=$1 AND r.phase='intermission'
 AND (($5::bool AND d.show_projector) OR (NOT $5 AND s.id IS NOT NULL
 AND (x.player IS NOT NULL OR (s.user_id=d.owner_id AND h.user_id IS NOT NULL))))
), counts AS(
 SELECT count(*) eligible,count(m.slot) picked,count(*) FILTER(WHERE m.outcome='survived') survived,
 count(*) FILTER(WHERE m.outcome='eliminated') eliminated
 FROM scope s JOIN qwiz_round_stand.roulette_members m USING(room,card)
)
SELECT s.card,s.started_us,s.betting_ends_us,s.now_us,s.settled_us IS NOT NULL,s.cancelled,
 cardinality(s.blocked_slots),CASE WHEN s.settled_us IS NOT NULL AND NOT s.cancelled THEN s.blocked_slots END,
 s.slot,s.outcome,s.player IS NOT NULL,c.eligible,c.picked,c.survived,c.eliminated,to_jsonb(s.at),
 to_jsonb(to_timestamp(s.started_us::double precision/1000000)),
 to_jsonb(to_timestamp((s.started_us+10000000)::double precision/1000000)),
 to_jsonb(to_timestamp(s.betting_ends_us::double precision/1000000)),
 to_jsonb(to_timestamp(s.result_ends_us::double precision/1000000)),s.paused
 FROM scope s CROSS JOIN counts c
"#;
pub(crate) struct Rpc{lock:Statement,save:Statement,remaining:Statement,read:Statement,lifecycle:Lifecycle}
impl Rpc{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.roulette_runs') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  Ok(Some(Self{lock:db.prepare(LOCK)?,read:db.prepare(READ)?,
   save:db.prepare("UPDATE qwiz_round_stand.roulette_members SET slot=$4,picked_us=$5 WHERE room=$1::text::uuid AND card=$2 AND player=$3 AND outcome IS NULL")?,
   remaining:db.prepare("SELECT EXISTS(SELECT FROM qwiz_round_stand.roulette_members WHERE room=$1::text::uuid AND card=$2 AND slot IS NULL)")?,
   lifecycle:Lifecycle::attach(db)?}))
 }
 pub(crate) fn pick(&self,db:&mut Client,who:Viewer<'_>,room:&str,card:i32,slot:i32)->Result<Value,Error>{
  if !(1..=8).contains(&slot)||card<0{return Err(Error::InvalidInput)}
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let mut tx=db.transaction()?;
  let r=tx.query_opt(&self.lock,&[&who.sid,&who.sub,&expiry,&room,&card])?.ok_or(Error::Denied)?;
  let now:i64=r.get(7);let start:i64=r.get(2);let end:i64=r.get(3);
  if r.get::<_,&str>(0)!="intermission"||r.get::<_,bool>(1)||r.get::<_,Option<i64>>(4).is_some()
   ||now<start.checked_add(10_000_000).ok_or(Error::InvalidInput)?||now>=end{return Err(Error::Conflict)}
  if tx.execute(&self.save,&[&room,&card,&r.get::<_,i64>(5),&slot,&now])?!=1{return Err(Error::Conflict)}
  if !tx.query_one(&self.remaining,&[&room,&card])?.get::<_,bool>(0){
   if !self.lifecycle.settle(&mut tx,room,card,now,true)?{return Err(Error::Conflict)}
  }
  tx.commit()?;Ok(json!({"ok":true,"slot":slot,"card_position":card}))
 }
 pub(crate) fn read(&self,db:&mut Client,code:&str,viewer:Option<&Viewer<'_>>)->Result<Option<Value>,Error>{
  let public=viewer.is_none();let sid=viewer.map(|v|v.sid);let sub=viewer.map(|v|v.sub);
  let expiry=viewer.and_then(|v|i64::try_from(v.expiry).ok());
  let Some(r)=db.query_opt(&self.read,&[&code,&sid,&sub,&expiry,&public])? else{return Ok(None)};
  let start:i64=r.get(1);let bet:i64=r.get(2);let now:i64=r.get(3);let settled:bool=r.get(4);let cancelled:bool=r.get(5);
  // Hide outcomes until the authoritative transaction commits, even if
  // the timer is due. A read never forces settlement.
  let (stage,deadline)=if cancelled{("cancelled",19)}else if settled{("result",19)}else if now<start.saturating_add(10_000_000){("intro",17)}else{("betting",18)};
  let roulette=json!({"stage":stage,"blocked_count":r.get::<_,i32>(6),"accepted":r.get::<_,i64>(12),"eligible_count":r.get::<_,i64>(11),
   "can_pick":r.get::<_,bool>(10)&&!r.get::<_,bool>(20)&&!settled&&!cancelled&&now>=start.saturating_add(10_000_000)&&now<bet,
   "my_pick":r.get::<_,Option<i32>>(8),"betting_ends_at":r.get::<_,Value>(18),"result_ends_at":r.get::<_,Value>(19),
   "blocked_slots":r.get::<_,Option<Vec<i32>>>(7),"survived":if settled&&!cancelled{Some(r.get::<_,i64>(13))}else{None},
   "eliminated":if settled&&!cancelled{Some(r.get::<_,i64>(14))}else{None},"my_result":if settled&&!cancelled{r.get::<_,Option<String>>(9)}else{None}});
  Ok(Some(json!({"mode":"blitz","running":true,"card_position":r.get::<_,i32>(0),"server_now":r.get::<_,Value>(15),
   "started_at":r.get::<_,Value>(16),"ends_at":r.get::<_,Value>(deadline),"vote":null,"teams":[],"awards":[],"roulette":roulette})))
 }
}
