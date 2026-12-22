//! Server-owned Noise timeline; all transitions hold the room lock.
use crate::{geo_pg_stand::Error,noise_authority::{self,Window},ordinary_clock::Step};
use postgres::{Client,Statement,Transaction};
use serde_json::Value;
pub(crate) struct Lifecycle{open:Statement,teams:Statement,members:Statement,run:Statement,totals:Statement,finish:Statement,deadline:Statement}
impl Lifecycle{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   open:db.prepare(r#"INSERT INTO qwiz_round_stand.noise_attempts(id,room,card,generation,mode,seconds,started_us)
    SELECT gen_random_uuid(),c.room,c.card,r.generation,c.mode,c.seconds,$3
    FROM qwiz_round_stand.noise_config c JOIN qwiz_round_stand.rooms r ON r.id=c.room
    WHERE c.room=$1::text::uuid AND c.card=$2 AND r.phase='intermission' AND NOT r.paused
     AND (SELECT count(*) FROM qwiz_round_stand.ordinary_cards o WHERE o.room=c.room AND o.kind='noise')=1
     AND NOT EXISTS(SELECT FROM qwiz_round_stand.noise_attempts a WHERE a.room=c.room)
    RETURNING id::text,mode,seconds"#)?,
   teams:db.prepare(r#"INSERT INTO qwiz_round_stand.noise_teams(attempt,slot,team)
    SELECT $1::text::uuid,(row_number() OVER(ORDER BY d.position,d.id)-1)::int,d.id
    FROM qwiz_round_stand.team_display d
    WHERE d.room=$2::text::uuid AND EXISTS(SELECT FROM qwiz_round_stand.players p
    WHERE p.room=d.room AND p.team=d.id AND p.eligible AND NOT qwiz_round_stand.roulette_skipped(p.room,p.id,$3))"#)?,
   members:db.prepare(r#"INSERT INTO qwiz_round_stand.noise_members(attempt,player,team)
    SELECT $1::text::uuid,p.id,p.team FROM qwiz_round_stand.players p
    JOIN qwiz_round_stand.noise_teams t ON t.attempt=$1::text::uuid AND t.team=p.team
    WHERE p.room=$2::text::uuid AND p.eligible AND NOT qwiz_round_stand.roulette_skipped(p.room,p.id,$3)"#)?,
   run:db.prepare(r#"SELECT a.id::text,a.mode,a.seconds,a.started_us,a.cancelled,a.settled_us,
    (SELECT count(*)::int FROM qwiz_round_stand.noise_teams t WHERE t.attempt=a.id)
    FROM qwiz_round_stand.noise_attempts a JOIN qwiz_round_stand.rooms r ON (r.id,r.generation)=(a.room,a.generation)
    WHERE a.room=$1::text::uuid AND a.card=$2 FOR UPDATE OF a"#)?,
   totals:db.prepare("SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.slot),'[]'::jsonb) FROM qwiz_round_stand.noise_totals($1::text::uuid) t")?,
   finish:db.prepare("UPDATE qwiz_round_stand.noise_attempts SET settled_us=$2,cancelled=$3,rating=$4 WHERE id=$1::text::uuid AND settled_us IS NULL")?,
   deadline:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
  })
 }
 pub(crate) fn enter(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64)->Result<(),Error>{
  let row=tx.query_opt(&self.open,&[&room,&card,&now])?.ok_or(Error::LegacyDeck)?;
  let id:&str=row.get(0);let hall=row.get::<_,&str>(1)=="hall";
  let teams=i32::try_from(tx.execute(&self.teams,&[&id,&room,&card])?).map_err(|_|Error::InvalidInput)?;
  tx.execute(&self.members,&[&id,&room,&card])?;
  let w=Window::new(now,row.get(2),if hall{teams}else{1}).ok_or(Error::InvalidInput)?;
  tx.execute(&self.deadline,&[&room,&w.done().ok_or(Error::InvalidInput)?])?;
  Ok(())
 }
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,manual_next:bool)->Result<Option<Step>,Error>{
  let Some(r)=tx.query_opt(&self.run,&[&room,&card])?else{return Ok(Some(Step::Parked))};
  if r.get::<_,Option<i64>>(5).is_some(){return Ok(None)}
  let id:&str=r.get(0);let hall=r.get::<_,&str>(1)=="hall";
  let w=Window::new(r.get(3),r.get(2),if hall{r.get(6)}else{1}).ok_or(Error::LegacyDeck)?;
  if !manual_next&&now<w.done().ok_or(Error::InvalidInput)?{return Ok(Some(Step::Parked))}
  // A manual transition during measurement abandons that attempt. During
  // the results screen, keep its valid rating. No global rating-point
  // award: the live Noise contract only has a local mini-game ranking.
  let cancelled=r.get::<_,bool>(4)||now<=w.results().ok_or(Error::InvalidInput)?;
  let roster:Value=tx.query_one(&self.totals,&[&id])?.get(0);
  let rating=noise_authority::rating(w,hall,cancelled,roster.as_array().ok_or(Error::LegacyDeck)?).ok_or(Error::LegacyDeck)?;
  if tx.execute(&self.finish,&[&id,&now,&cancelled,&rating])?!=1{return Err(Error::Conflict)}
  Ok(None)
 }
}
