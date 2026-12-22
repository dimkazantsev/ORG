//! Disposable, explicitly prepared Blitz Consensus write authority.
//! The live RPC has no visit ID. Admit a single generation-bound visit per
//! room until the client protocol can reject delayed requests across cards.
use crate::{geo_pg_stand::Error,minigame::{BlitzAction,BlitzReject,BlitzStage,BlitzWindow,consensus_choice},ordinary_view::Viewer};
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
// Single consistent snapshot, with private choices scoped to the viewer.
const READ:&str=r#"
WITH wall AS MATERIALIZED(SELECT clock_timestamp() at),
scope AS MATERIALIZED(
 SELECT b.*,w.at,(extract(epoch FROM w.at)*1000000)::bigint now_us,m.player,m.team,m.captain
 FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='blitz'
 JOIN qwiz_round_stand.blitz_runs b ON (b.room,b.card,b.generation)=(r.id,a.card,r.generation)
 CROSS JOIN wall w
 LEFT JOIN qwiz_geo_stand.auth_sessions s ON s.id=$2 AND s.user_id=$3
  AND (s.not_after IS NULL OR s.not_after>w.at) AND w.at<to_timestamp($4::bigint::double precision)
 LEFT JOIN qwiz_geo_stand.host_admins h ON h.user_id=s.user_id
 LEFT JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=s.user_id
 LEFT JOIN qwiz_round_stand.players p ON (p.room,p.id)=(x.room,x.player) AND p.eligible
 LEFT JOIN qwiz_round_stand.blitz_members m ON (m.room,m.card,m.player,m.team)=(b.room,b.card,p.id,p.team)
 WHERE d.code=$1 AND r.phase='intermission' AND
  (($5::bool AND d.show_projector) OR (NOT $5 AND s.id IS NOT NULL
    AND (x.player IS NOT NULL OR (s.user_id=d.owner_id AND h.user_id IS NOT NULL))))
), ballots AS MATERIALIZED(
 SELECT m.player,m.team,v.choice,v.updated_us FROM scope s
 JOIN qwiz_round_stand.blitz_members m USING(room,card)
 LEFT JOIN qwiz_round_stand.blitz_votes v ON (v.room,v.card,v.player,v.team)=(m.room,m.card,m.player,m.team)
), progress AS(
 SELECT team,count(*) members,count(choice) votes FROM ballots GROUP BY team
), private_counts AS(
 SELECT b.choice,count(*) votes FROM ballots b JOIN scope s ON s.team=b.team
 WHERE b.choice IS NOT NULL GROUP BY b.choice
)
SELECT s.card,s.started_us,s.duration_seconds,s.awarded_us,s.now_us,to_jsonb(s.at),
 s.prompt,s.options,s.option_order,s.correct,
 coalesce((SELECT array_agg(updated_us ORDER BY player) FROM ballots),ARRAY[]::bigint[]),
 coalesce((SELECT jsonb_agg(jsonb_build_object('team_id',d.public_id,'name',d.name,
 'votes',coalesce(p.votes,0),'members',coalesce(p.members,0),'submitted',f.team IS NOT NULL) ORDER BY d.position)
 FROM qwiz_round_stand.team_display d LEFT JOIN progress p ON p.team=d.id
 LEFT JOIN qwiz_round_stand.blitz_decisions f ON (f.room,f.card,f.team)=(s.room,s.card,d.id)
 WHERE d.room=s.room),'[]'::jsonb),
 (SELECT choice FROM ballots WHERE player=s.player),
 (SELECT choice FROM qwiz_round_stand.blitz_decisions f WHERE (f.room,f.card,f.team)=(s.room,s.card,s.team)),
 coalesce(s.captain,false),
 CASE WHEN s.player IS NOT NULL THEN coalesce((SELECT jsonb_agg(jsonb_build_object('choice',choice,'votes',votes) ORDER BY choice) FROM private_counts),'[]'::jsonb) END,
 (SELECT count(choice) FROM ballots WHERE team=s.team),
 td.public_id::text,
 CASE WHEN s.player IS NOT NULL THEN jsonb_build_object('team_id',td.public_id,'player_id',pd.public_id,'captain',s.captain,
 'credits',coalesce(wallet.credits,0),'turbo',0,'grip',0,'navigator',0,'achievements','[]'::jsonb) END,
 coalesce((SELECT jsonb_agg(jsonb_build_array(choice,updated_us)) FROM ballots WHERE team=s.team AND choice IS NOT NULL),'[]'::jsonb),
 to_jsonb(to_timestamp(s.started_us::double precision/1000000)),
 to_jsonb(to_timestamp(s.awarded_us::double precision/1000000)),
 s.media_url,s.explanation,
 to_jsonb(to_timestamp((s.started_us+s.duration_seconds::bigint*1000000)::double precision/1000000)),
 to_jsonb(to_timestamp((CASE WHEN (SELECT count(*)>0 AND count(choice)=count(*) FROM ballots)
  THEN least(s.started_us+greatest(7,(s.duration_seconds::bigint*65+99)/100)*1000000,
             greatest(s.started_us+3000000,(SELECT max(updated_us) FROM ballots)))
  ELSE s.started_us+greatest(7,(s.duration_seconds::bigint*65+99)/100)*1000000 END)::double precision/1000000)),
 s.ranking,(SELECT public_id::text FROM qwiz_round_stand.team_display d WHERE (d.room,d.id)=(s.room,s.winner)),s.bonus_pending,
 coalesce((SELECT jsonb_agg(jsonb_build_object('team_id',d.public_id,'title',a.title,'credits',a.credits) ORDER BY a.team,a.code)
 FROM qwiz_round_stand.blitz_awards a JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(a.room,a.team)
 WHERE (a.room,a.card)=(s.room,s.card)),'[]'::jsonb)
FROM scope s
LEFT JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(s.room,s.team)
LEFT JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(s.room,s.player)
LEFT JOIN qwiz_round_stand.rewind_wallets wallet ON (wallet.room,wallet.team)=(s.room,s.team)
"#;

pub(crate) struct Rpc{lock:Statement,votes:Statement,ballot:Statement,final_choice:Statement,read:Statement}
impl Rpc{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.blitz_runs') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  Ok(Some(Self{
   lock:db.prepare(LOCK)?,votes:db.prepare(VOTES)?,read:db.prepare(READ)?,
   ballot:db.prepare("INSERT INTO qwiz_round_stand.blitz_votes(room,card,player,team,choice,updated_us) VALUES($1::text::uuid,$2,$3,$4,$5,$6) ON CONFLICT(room,card,player) DO UPDATE SET choice=excluded.choice,updated_us=excluded.updated_us")?,
   final_choice:db.prepare("INSERT INTO qwiz_round_stand.blitz_decisions(room,card,captain,team,choice,submitted_us) VALUES($1::text::uuid,$2,$3,$4,$5,$6) ON CONFLICT(room,card,team) DO UPDATE SET choice=excluded.choice,captain=excluded.captain,submitted_us=excluded.submitted_us")?,
  }))
 }
 pub(crate) fn read(&self,db:&mut Client,code:&str,viewer:Option<&Viewer<'_>>)->Result<Option<Value>,Error>{
  let public=viewer.is_none();
  let sid=viewer.map(|v|v.sid);let sub=viewer.map(|v|v.sub);let expiry=viewer.and_then(|v|i64::try_from(v.expiry).ok());
  let Some(r)=db.query_opt(&self.read,&[&code,&sid,&sub,&expiry,&public])? else{return Ok(None)};
  let start:i64=r.get(1);let duration:i32=r.get(2);let awarded:Option<i64>=r.get(3);let now:i64=r.get(4);
  let votes:Vec<Option<i64>>=r.get(10);
  let window=BlitzWindow::from_votes(start,Some(duration),&votes).ok_or(Error::InvalidInput)?;
  let stage=if awarded.is_some(){BlitzStage::Completed}else{window.stage(now)};
  let stage_name=match stage{BlitzStage::Reading=>"reading",BlitzStage::Voting=>"voting",BlitzStage::Captain=>"captain",BlitzStage::Completed=>"completed"};
  let disclose=awarded.is_some()||now>=window.ends_us;
  let correct:i32=r.get(9);let order:Vec<i32>=r.get(8);let options:Vec<String>=r.get(7);
  let mut presented=Vec::with_capacity(4);
  for &i in &order{presented.push(options.get(usize::try_from(i).map_err(|_|Error::LegacyDeck)?).ok_or(Error::LegacyDeck)?);}
  let correct_display=order.iter().position(|i|*i==correct).ok_or(Error::LegacyDeck)?;
  let own_final:Option<i32>=r.get(13);
  let own_votes:Vec<(i32,i64)>=serde_json::from_value(r.get(19)).map_err(|_|Error::LegacyDeck)?;
  let team_decision=if disclose{consensus_choice(own_final,&own_votes)}else{None};
  let question=if now>=window.reading_until_us||awarded.is_some(){json!({"prompt":r.get::<_,String>(6),"options":presented,
   "media_url":r.get::<_,String>(22),"explanation":if disclose{r.get::<_,Option<String>>(23)}else{None},"correct":if disclose{Some(correct_display)}else{None}})}else{Value::Null};
  let progress:Value=r.get(11);
  let teams=r.get::<_,Option<Value>>(26).unwrap_or_else(||json!(progress.as_array().into_iter().flatten().enumerate().map(|(i,t)|json!({
   "id":t["team_id"],"name":t["name"],"points":0,"place":i+1,"active":t["votes"].as_i64().unwrap_or(0)+i64::from(t["submitted"]==true),"members":t["members"],"taps":0
  })).collect::<Vec<_>>()));
  let consensus=json!({"stage":stage_name,"vote_ends_at":r.get::<_,Value>(25),"ends_at":r.get::<_,Value>(24),
   "team_progress":r.get::<_,Value>(11),"my_choice":r.get::<_,Option<i32>>(12),"final_choice":own_final,"captain":r.get::<_,bool>(14),
   "my_team_votes":r.get::<_,Option<Value>>(15),"my_team_count":if r.get::<_,Option<String>>(17).is_some(){Some(r.get::<_,i64>(16))}else{None},
   "my_team_id":r.get::<_,Option<String>>(17),"team_decision":team_decision});
  Ok(Some(json!({"mode":"blitz","running":true,"card_position":r.get::<_,i32>(0),"started_at":r.get::<_,Value>(20),
   "ends_at":r.get::<_,Value>(24),"server_now":r.get::<_,Value>(5),"teams":teams,"question":question,"consensus":consensus,
   "secret_code":null,"winner_team":r.get::<_,Option<String>>(27),"awarded_at":r.get::<_,Option<Value>>(21),"awards":r.get::<_,Value>(29),"mine":r.get::<_,Option<Value>>(18),
   "vote":null,"extra":{},"bonus_pending":r.get::<_,bool>(28)})))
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
