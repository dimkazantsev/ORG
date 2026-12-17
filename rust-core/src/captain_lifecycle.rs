//! Prepared Captain Duel timeline. Caller owns the room lock.
use crate::{geo_pg_stand::Error,ordinary_clock::Step};
use postgres::{Client,Statement,Transaction};

pub(crate) struct Lifecycle{admit:Statement,run:Statement,open:Statement,boards:Statement,deadline:Statement}
impl Lifecycle{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   admit:db.prepare(r#"SELECT EXISTS(SELECT FROM qwiz_round_stand.captain_config c
    WHERE c.room=$1::text::uuid AND c.card=$2
    AND (SELECT count(*) FROM qwiz_round_stand.ordinary_cards o WHERE o.room=c.room AND o.kind='captain')=1
    AND NOT EXISTS(SELECT FROM qwiz_round_stand.captain_runs b WHERE b.room=c.room))"#)?,
   run:db.prepare("SELECT EXISTS(SELECT FROM qwiz_round_stand.captain_runs WHERE room=$1::text::uuid)")?,
   open:db.prepare(r#"INSERT INTO qwiz_round_stand.captain_runs(room,card,generation,started_us,duration_seconds)
    SELECT c.room,c.card,r.generation,$3,c.duration_seconds FROM qwiz_round_stand.captain_config c
    JOIN qwiz_round_stand.rooms r ON r.id=c.room
    WHERE c.room=$1::text::uuid AND c.card=$2 AND r.phase='intermission' AND NOT r.paused
    AND NOT EXISTS(SELECT FROM qwiz_round_stand.captain_selection k WHERE k.room=c.room AND NOT EXISTS(
     SELECT FROM qwiz_round_stand.players p WHERE (p.room,p.id,p.team)=(k.room,k.player,k.team) AND p.eligible))
    RETURNING duration_seconds"#)?,
   boards:db.prepare(r#"
    WITH roster AS MATERIALIZED(
     SELECT p.id,p.team,row_number() OVER(PARTITION BY p.team ORDER BY
      (k.player IS NOT NULL AND k.player=p.id) DESC,d.joined_us,p.id) place
     FROM qwiz_round_stand.players p JOIN qwiz_round_stand.player_display d ON (d.room,d.id)=(p.room,p.id)
     LEFT JOIN qwiz_round_stand.captain_selection k ON (k.room,k.team)=(p.room,p.team)
     WHERE p.room=$1::text::uuid AND p.eligible
    )
    INSERT INTO qwiz_round_stand.captain_boards(room,card,team,player,deck)
    SELECT $1::text::uuid,$2,r.team,r.id,array_agg(i/2 ORDER BY random())
    FROM roster r CROSS JOIN generate_series(0,11) i WHERE r.place=1 GROUP BY r.team,r.id
   "#)?,
   deadline:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
  })
 }
 pub(crate) fn admit(&self,tx:&mut Transaction<'_>,room:&str,card:i32)->Result<bool,Error>{
  Ok(tx.query_one(&self.admit,&[&room,&card])?.get(0))
 }
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64)->Result<Step,Error>{
  // Until settlement is implemented, a launched duel cannot be skipped.
  if tx.query_one(&self.run,&[&room])?.get::<_,bool>(0)||!self.admit(tx,room,card)?{return Ok(Step::Parked)}
  let Some(row)=tx.query_opt(&self.open,&[&room,&card,&now])? else{return Ok(Step::Parked)};
  if tx.execute(&self.boards,&[&room,&card])?==0{return Err(Error::LegacyDeck)}
  let end=now.checked_add(i64::from(row.get::<_,i32>(0))*1_000_000).ok_or(Error::InvalidInput)?;
  tx.execute(&self.deadline,&[&room,&end])?;
  Ok(Step::Activity)
 }
}
