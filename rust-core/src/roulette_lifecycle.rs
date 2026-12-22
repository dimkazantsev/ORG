//! Durable roulette launch and settlement under the room lock.
use crate::{geo_pg_stand::Error,ordinary_clock::Step};
use postgres::{Client,Statement,Transaction};
pub(crate) struct Lifecycle{run:Statement,mark:Statement,outcomes:Statement,geo_skips:Statement,deadline:Statement,open:Statement,members:Statement,cancel:Statement,summary:Statement}
impl Lifecycle{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   run:db.prepare("SELECT b.started_us,b.betting_ends_us,b.result_ends_us,b.blocked_slots,b.settled_us FROM qwiz_round_stand.roulette_runs b JOIN qwiz_round_stand.rooms r ON (r.id,r.generation)=(b.room,b.generation) WHERE b.room=$1::text::uuid AND b.card=$2 FOR UPDATE OF b")?,
   mark:db.prepare("UPDATE qwiz_round_stand.roulette_runs SET betting_ends_us=$3,result_ends_us=$4,settled_us=$5 WHERE room=$1::text::uuid AND card=$2 AND settled_us IS NULL")?,
   outcomes:db.prepare(r#"
    WITH next_card AS(SELECT min(card) card FROM qwiz_round_stand.ordinary_cards WHERE room=$1::text::uuid AND card>$2 AND kind IN ('round','secret','blitz','captain','roulette','noise','geography'))
    UPDATE qwiz_round_stand.roulette_members m SET outcome=CASE WHEN slot IS NULL THEN 'no_pick' WHEN slot=ANY($3::int[]) THEN 'eliminated' ELSE 'survived' END,
     skip_card=CASE WHEN slot=ANY($3::int[]) THEN (SELECT card FROM next_card) END
    WHERE m.room=$1::text::uuid AND m.card=$2 AND m.outcome IS NULL
   "#)?,
   geo_skips:db.prepare("SELECT qwiz_round_stand.copy_roulette_geo_skips($1::text::uuid,$2)")?,
   deadline:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
   open:db.prepare(r#"INSERT INTO qwiz_round_stand.roulette_runs(room,card,generation,started_us,betting_ends_us,result_ends_us,blocked_slots)
     SELECT c.room,c.card,r.generation,$3,$3+(10+c.bet_seconds)::bigint*1000000,$3+(16+c.bet_seconds)::bigint*1000000,qwiz_round_stand.roulette_draw()
     FROM qwiz_round_stand.roulette_config c JOIN qwiz_round_stand.rooms r ON r.id=c.room
     WHERE c.room=$1::text::uuid AND c.card=$2 AND r.phase='intermission' AND NOT r.paused
      AND (SELECT count(*) FROM qwiz_round_stand.ordinary_cards o WHERE o.room=c.room AND o.kind='roulette')=1
      AND NOT EXISTS(SELECT FROM qwiz_round_stand.roulette_runs b WHERE b.room=c.room)
     RETURNING betting_ends_us"#)?,
   members:db.prepare("INSERT INTO qwiz_round_stand.roulette_members(room,card,player,team) SELECT p.room,$2,p.id,p.team FROM qwiz_round_stand.players p WHERE p.room=$1::text::uuid AND p.eligible AND NOT qwiz_round_stand.roulette_skipped(p.room,p.id,$2)")?,
   cancel:db.prepare("UPDATE qwiz_round_stand.roulette_runs SET settled_us=$3,cancelled=true WHERE room=$1::text::uuid AND card=$2 AND settled_us IS NULL")?,
   summary:db.prepare(r#"
    UPDATE qwiz_round_stand.roulette_runs b SET round_results=jsonb_build_object(
     'mode','roulette','team_unit','продолжают игру','player_unit','продолжение игры','metric_unit','ставок',
     'teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.public_id,'name',d.name,'score',x.survivors,'metric',x.picks,'total_score',t.score) ORDER BY x.survivors DESC,d.position)
      FROM qwiz_round_stand.team_display d JOIN qwiz_round_stand.teams t ON (t.room,t.id)=(d.room,d.id)
      CROSS JOIN LATERAL(SELECT count(*) FILTER(WHERE m.outcome='survived') survivors,count(m.slot) picks FROM qwiz_round_stand.roulette_members m WHERE (m.room,m.card,m.team)=(b.room,b.card,d.id)) x WHERE d.room=b.room),'[]'::jsonb),
     'players',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.public_id,'nickname',p.nickname,'team_id',d.public_id,'team_name',d.name,
      'score',CASE WHEN m.outcome='survived' THEN 1 ELSE 0 END,'status',coalesce(m.outcome,'no_pick')) ORDER BY m.outcome='survived' DESC NULLS LAST,p.nickname)
      FROM qwiz_round_stand.roulette_members m JOIN qwiz_round_stand.player_display p ON (p.room,p.id)=(m.room,m.player)
      JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(m.room,m.team) WHERE (m.room,m.card)=(b.room,b.card)),'[]'::jsonb),'reward',NULL)
    WHERE b.room=$1::text::uuid AND b.card=$2 AND b.settled_us IS NOT NULL AND b.round_results IS NULL
   "#)?,
  })
 }
 // Caller holds the room lock; no read path can write a settlement.
 pub(crate) fn settle(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,all_picked:bool)->Result<bool,Error>{
  let Some(r)=tx.query_opt(&self.run,&[&room,&card])? else{return Err(Error::Conflict)};
  if r.get::<_,Option<i64>>(4).is_some(){return Ok(false)}
  let start:i64=r.get(0);let bet:i64=r.get(1);let result:i64=r.get(2);
  let blocked:Vec<i32>=r.get(3);
  let Some((bet,result))=settlement_edges(start,bet,result,now,all_picked,&blocked)? else{return Ok(false)};
  if tx.execute(&self.mark,&[&room,&card,&bet,&result,&now])?!=1{return Err(Error::Conflict)}
  tx.execute(&self.outcomes,&[&room,&card,&blocked])?;
  if !tx.query_one(&self.geo_skips,&[&room,&card])?.get::<_,bool>(0){return Err(Error::LegacyDeck)}
  if tx.execute(&self.summary,&[&room,&card])?!=1{return Err(Error::Conflict)}
  tx.execute(&self.deadline,&[&room,&result])?;
  Ok(true)
 }
 pub(crate) fn enter(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64)->Result<(),Error>{
  let row=tx.query_opt(&self.open,&[&room,&card,&now])?.ok_or(Error::LegacyDeck)?;
  tx.execute(&self.members,&[&room,&card])?;
  tx.execute(&self.deadline,&[&room,&row.get::<_,i64>(0)])?;
  Ok(())
 }
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,manual_next:bool)->Result<Option<Step>,Error>{
  let Some(r)=tx.query_opt(&self.run,&[&room,&card])?else{return Ok(Some(Step::Parked))};
  if r.get::<_,Option<i64>>(4).is_some(){return Ok(if manual_next||now>=r.get::<_,i64>(2){None}else{Some(Step::Parked)})}
  if manual_next&&now<r.get::<_,i64>(1){
   if tx.execute(&self.cancel,&[&room,&card,&now])?!=1{return Err(Error::Conflict)}
   if tx.execute(&self.summary,&[&room,&card])?!=1{return Err(Error::Conflict)}
   return Ok(None)
  }
  if self.settle(tx,room,card,now,false)?{return Ok(if manual_next{None}else{Some(Step::Activity)})}
  Ok(Some(Step::Parked))
 }
}

/// Canonical early-completion and timing decision for both PostgreSQL schemas.
pub(crate) fn settlement_edges(start:i64,bet:i64,result:i64,now:i64,all_picked:bool,blocked:&[i32])->Result<Option<(i64,i64)>,Error>{
  if now<start.checked_add(10_000_000).ok_or(Error::InvalidInput)?||(!all_picked&&now<bet){return Ok(None)}
  let mut unique=blocked.to_vec();unique.sort_unstable();unique.dedup();
  if unique.len()!=blocked.len()||!(1..=7).contains(&blocked.len())||blocked.iter().any(|n|!(1..=8).contains(n)){return Err(Error::LegacyDeck)}
  let (bet,result)=if all_picked&&now<bet{(now,now.checked_add(6_000_000).ok_or(Error::InvalidInput)?)}else{(bet,result)};
  Ok(Some((bet,result)))
}
