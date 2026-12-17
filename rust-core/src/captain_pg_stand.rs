//! Durable private Captain Duel board, prepared stand only.
use crate::{geo_pg_stand::Error,minigame::{Flip,Memory,MemorySnapshot},ordinary_view::Viewer};
use postgres::{Client,Statement};
use serde_json::{json,Value};

const LOCK:&str=r#"
WITH locked AS MATERIALIZED(
 SELECT r.phase,r.paused,b.card,b.started_us,b.duration_seconds,b.awarded_us,
 m.player,m.deck,m.matched,m.first_tile,m.second_tile,m.hide_until_us,m.moves,m.completed_us,s.not_after
 FROM qwiz_round_stand.rooms r
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='captain'
 JOIN qwiz_round_stand.captain_runs b ON (b.room,b.card,b.generation)=(r.id,a.card,r.generation)
 JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=$2
 JOIN qwiz_round_stand.captain_boards m ON (m.room,m.card,m.player)=(b.room,b.card,x.player)
 JOIN qwiz_round_stand.players p ON (p.room,p.id,p.team)=(m.room,m.player,m.team) AND p.eligible
 JOIN qwiz_geo_stand.auth_sessions s ON s.id=$1 AND s.user_id=$2
 WHERE r.id=$4::text::uuid
 FOR UPDATE OF r,m FOR SHARE OF a,b,x,p,s
), wall AS MATERIALIZED(SELECT clock_timestamp() at FROM locked)
SELECT l.*,(extract(epoch FROM w.at)*1000000)::bigint
FROM locked l CROSS JOIN wall w
WHERE (l.not_after IS NULL OR l.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
"#;
const ICONS:[&str;6]=["🚀","🌈","💎","⭐","🎮","🎯"];
pub(crate) struct Rpc{lock:Statement,save:Statement}
impl Rpc{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.captain_runs') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  Ok(Some(Self{lock:db.prepare(LOCK)?,save:db.prepare("UPDATE qwiz_round_stand.captain_boards SET matched=$4,first_tile=$5,second_tile=$6,hide_until_us=$7,moves=$8,completed_us=$9 WHERE room=$1::text::uuid AND card=$2 AND player=$3")?}))
 }
 pub(crate) fn flip(&self,db:&mut Client,who:Viewer<'_>,room:&str,tile:u8)->Result<Value,Error>{
  if tile>=12{return Err(Error::InvalidInput)}
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let mut tx=db.transaction()?;
  let r=tx.query_opt(&self.lock,&[&who.sid,&who.sub,&expiry,&room])?.ok_or(Error::Denied)?;
  let start:i64=r.get(3);let seconds:i32=r.get(4);let now:i64=r.get(15);
  let end=start.checked_add(i64::from(seconds)*1_000_000).ok_or(Error::InvalidInput)?;
  if r.get::<_,&str>(0)!="intermission"||r.get::<_,bool>(1)||r.get::<_,Option<i64>>(5).is_some()||now<start||now>=end{return Err(Error::Conflict)}
  let raw:Vec<i32>=r.get(7);
  let deck:Vec<u8>=raw.into_iter().map(|i|u8::try_from(i).ok().filter(|&i|i<6).ok_or(Error::LegacyDeck)).collect::<Result<_,_>>()?;
  let deck:[u8;12]=deck.try_into().map_err(|_|Error::LegacyDeck)?;
  let read_tile=|i|r.get::<_,Option<i32>>(i).map(|n|u8::try_from(n).map_err(|_|Error::LegacyDeck)).transpose();
  let before=MemorySnapshot{matched:u16::try_from(r.get::<_,i32>(8)).map_err(|_|Error::LegacyDeck)?,first:read_tile(9usize)?,second:read_tile(10usize)?,hide_until:r.get(11),moves:u32::try_from(r.get::<_,i32>(12)).map_err(|_|Error::LegacyDeck)?};
  let mut completed:Option<i64>=r.get(13);
  if completed.is_some()!=(before.matched==4095){return Err(Error::LegacyDeck)}
  let mut board=Memory::restore(deck,before).ok_or(Error::LegacyDeck)?;
  let reply=match board.flip_us(tile,now){
   Flip::Invalid=>return Err(Error::InvalidInput),
   Flip::Completed=>json!({"ok":true,"completed":true}),
   Flip::AlreadyOpen=>json!({"ok":false,"already_open":true}),
   Flip::Wait(ms)=>json!({"ok":false,"wait":true,"retry_ms":ms}),
   Flip::First(icon)=>json!({"ok":true,"first":tile,"icon":ICONS[icon as usize]}),
   Flip::Match{first,second,pairs,completed:done}=>{
    if done{completed=Some(now)}
    json!({"ok":true,"match":true,"pairs":pairs,"completed":done,"first_icon":ICONS[first as usize],"icon":ICONS[second as usize]})
   },
   Flip::Mismatch{first,second,hide_ms}=>json!({"ok":true,"match":false,"first_icon":ICONS[first as usize],"icon":ICONS[second as usize],"hide_ms":hide_ms}),
  };
  let after=board.snapshot();
  if after!=before{
   let card:i32=r.get(2);let player:i64=r.get(6);
   if tx.execute(&self.save,&[&room,&card,&player,&i32::from(after.matched),&after.first.map(i32::from),&after.second.map(i32::from),&after.hide_until,&i32::try_from(after.moves).map_err(|_|Error::InvalidInput)?,&completed])?!=1{return Err(Error::Conflict)}
  }
  tx.commit()?;Ok(reply)
 }
}
