//! Prepared one-visit Blitz launch; the caller holds the room lock.
//! No settlement until the legacy ranking and bonus contract is ported.
use crate::{geo_pg_stand::Error,ordinary_clock::Step};
use postgres::{Client,Statement,Transaction};

pub(crate) struct Lifecycle{admit:Statement,run:Statement,open:Statement,members:Statement,deadline:Statement}
impl Lifecycle{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   admit:db.prepare(r#"SELECT EXISTS(SELECT FROM qwiz_round_stand.blitz_config c
    WHERE c.room=$1::text::uuid AND c.card=$2
    AND (SELECT count(*) FROM qwiz_round_stand.ordinary_cards o WHERE o.room=c.room AND o.kind='blitz')=1
    AND NOT EXISTS(SELECT FROM qwiz_round_stand.blitz_runs b WHERE b.room=c.room))"#)?,
   run:db.prepare("SELECT EXISTS(SELECT FROM qwiz_round_stand.blitz_runs WHERE room=$1::text::uuid)")?,
   open:db.prepare(r#"INSERT INTO qwiz_round_stand.blitz_runs(room,card,generation,started_us,duration_seconds,prompt,options,option_order,correct,media_url,explanation)
    SELECT c.room,c.card,r.generation,$3,c.duration_seconds,c.prompt,c.options,c.option_order,c.correct,c.media_url,c.explanation
    FROM qwiz_round_stand.blitz_config c JOIN qwiz_round_stand.rooms r ON r.id=c.room
    WHERE c.room=$1::text::uuid AND c.card=$2 AND r.phase='intermission' AND NOT r.paused
    AND NOT EXISTS(SELECT FROM qwiz_round_stand.blitz_captains k WHERE k.room=c.room AND NOT EXISTS(
     SELECT FROM qwiz_round_stand.players p WHERE (p.room,p.id,p.team)=(k.room,k.player,k.team) AND p.eligible))
    RETURNING duration_seconds"#)?,
   members:db.prepare(r#"INSERT INTO qwiz_round_stand.blitz_members(room,card,player,team,captain)
    SELECT $1::text::uuid,$2,id,team,place=1 FROM (
     SELECT p.id,p.team,row_number() OVER(PARTITION BY p.team ORDER BY
       (k.player IS NOT NULL AND k.player=p.id) DESC,d.joined_us,p.id) place
     FROM qwiz_round_stand.players p
     JOIN qwiz_round_stand.player_display d ON (d.room,d.id)=(p.room,p.id)
     LEFT JOIN qwiz_round_stand.blitz_captains k ON (k.room,k.team)=(p.room,p.team)
     WHERE p.room=$1::text::uuid AND p.eligible
    ) roster"#)?,
   deadline:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
  })
 }
 pub(crate) fn admit(&self,tx:&mut Transaction<'_>,room:&str,card:i32)->Result<bool,Error>{
  Ok(tx.query_one(&self.admit,&[&room,&card])?.get(0))
 }
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64)->Result<Step,Error>{
  if tx.query_one(&self.run,&[&room])?.get::<_,bool>(0){return Ok(Step::Parked)}
  if !self.admit(tx,room,card)?{return Ok(Step::Parked)}
  let Some(row)=tx.query_opt(&self.open,&[&room,&card,&now])? else{return Ok(Step::Parked)};
  let duration:i32=row.get(0);
  if tx.execute(&self.members,&[&room,&card])?==0{return Err(Error::LegacyDeck)}
  let end=now.checked_add(i64::from(duration)*1_000_000).ok_or(Error::InvalidInput)?;
  tx.execute(&self.deadline,&[&room,&end])?;
  Ok(Step::Activity)
 }
}
