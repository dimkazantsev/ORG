//! Disposable, explicitly prepared Blitz Consensus write authority.
//! The live RPC has no visit ID. Admit a single generation-bound visit per
//! room until the client protocol can reject delayed requests across cards.
use crate::{geo_pg_stand::Error,minigame::{BlitzAction,BlitzReject,BlitzWindow},ordinary_view::Viewer};
use postgres::{Client,Statement};
use serde_json::{json,Value};

const LOCK:&str=r#"
WITH locked AS MATERIALIZED (
 SELECT r.phase,r.paused,b.card,b.started_us,b.duration_seconds,b.awarded_us,
 m.player,m.team,m.captain,s.not_after
 FROM qwiz_round_stand.rooms r
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='blitz'
 JOIN qwiz_round_stand.blitz_runs b ON (b.room,b.card,b.generation)=(r.id,a.card,r.generation)
 JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=$2
 JOIN qwiz_round_stand.blitz_members m ON (m.room,m.card,m.player)=(b.room,b.card,x.player)
 JOIN qwiz_round_stand.players p ON (p.room,p.id,p.team)=(m.room,m.player,m.team) AND p.eligible
 JOIN qwiz_geo_stand.auth_sessions s ON s.id=$1 AND s.user_id=$2
 WHERE r.id=$4::text::uuid
 FOR UPDATE OF r,b FOR SHARE OF a,x,m,p,s
), wall AS MATERIALIZED (SELECT clock_timestamp() AS at FROM locked)
SELECT l.phase,l.paused,l.card,l.started_us,l.duration_seconds,l.awarded_us,l.player,l.team,l.captain,
 (extract(epoch FROM w.at)*1000000)::bigint
FROM locked l CROSS JOIN wall w
WHERE (l.not_after IS NULL OR l.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
"#;
const VOTES:&str=r#"
SELECT array_agg(v.updated_us ORDER BY m.player)
FROM qwiz_round_stand.blitz_members m LEFT JOIN qwiz_round_stand.blitz_votes v
 ON (v.room,v.card,v.player,v.team)=(m.room,m.card,m.player,m.team)
WHERE m.room=$1::text::uuid AND m.card=$2
"#;
pub(crate) struct Rpc{lock:Statement,votes:Statement,ballot:Statement,final_choice:Statement}
impl Rpc{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.blitz_runs') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  Ok(Some(Self{
   lock:db.prepare(LOCK)?,votes:db.prepare(VOTES)?,
   ballot:db.prepare("INSERT INTO qwiz_round_stand.blitz_votes(room,card,player,team,choice,updated_us) VALUES($1::text::uuid,$2,$3,$4,$5,$6) ON CONFLICT(room,card,player) DO UPDATE SET choice=excluded.choice,updated_us=excluded.updated_us")?,
   final_choice:db.prepare("INSERT INTO qwiz_round_stand.blitz_decisions(room,card,captain,team,choice,submitted_us) VALUES($1::text::uuid,$2,$3,$4,$5,$6) ON CONFLICT(room,card,team) DO UPDATE SET choice=excluded.choice,captain=excluded.captain,submitted_us=excluded.submitted_us")?,
  }))
 }
 pub(crate) fn vote(&self,db:&mut Client,who:Viewer<'_>,room:&str,choice:i32,phase:&str)->Result<Value,Error>{
  let action=match phase{"vote"=>BlitzAction::Vote,"final"=>BlitzAction::Final,_=>return Err(Error::InvalidInput)};
  if !(0..=3).contains(&choice){return Err(Error::InvalidInput)}
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let mut tx=db.transaction()?;
  let r=tx.query_opt(&self.lock,&[&who.sid,&who.sub,&expiry,&room])?.ok_or(Error::Denied)?;
  if r.get::<_,&str>(0)!="intermission"{return Err(Error::Conflict)}
  let card:i32=r.get(2);let start:i64=r.get(3);let duration:i32=r.get(4);
  let settled=r.get::<_,Option<i64>>(5).is_some();
  let player:i64=r.get(6);let team:i64=r.get(7);let captain:bool=r.get(8);let now:i64=r.get(9);
  // Read ballots in a fresh statement after the shared room lock. No
  // client-supplied player, team, timestamp or captain is authoritative.
  let votes=tx.query_one(&self.votes,&[&room,&card])?.get::<_,Option<Vec<Option<i64>>>>(0).unwrap_or_default();
  let window=BlitzWindow::from_votes(start,Some(duration),&votes).ok_or(Error::InvalidInput)?;
  window.admit(now,action,choice,true,captain,r.get(1),settled).map_err(|e|match e{
   BlitzReject::Choice=>Error::InvalidInput,
   BlitzReject::Ineligible|BlitzReject::NotCaptain=>Error::Denied,
   BlitzReject::Closed|BlitzReject::WrongPhase=>Error::Conflict,
  })?;
  tx.execute(match action{BlitzAction::Vote=>&self.ballot,BlitzAction::Final=>&self.final_choice},&[&room,&card,&player,&team,&choice,&now])?;
  tx.commit()?;
  Ok(json!({"ok":true,"phase":phase,"choice":choice}))
 }
}
