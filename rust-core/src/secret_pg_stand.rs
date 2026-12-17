//! Native Secret Code lifecycle on the explicitly admitted disposable stand.
//! A caller must hold the shared room row lock before transition/settlement.
use crate::{geo_pg_stand::Error, minigame::{self,Mode,TeamScore,RankInput}, ordinary_clock::Step};
use postgres::{Client,Statement,Transaction};
use serde_json::{json,Value};

const ENTER:&str=r#"
INSERT INTO qwiz_round_stand.secret_runs(room,card,stage)
SELECT c.room,c.card,'intro' FROM qwiz_round_stand.secret_config c
WHERE c.room=$1::text::uuid AND c.card=$2
 AND array_position(c.code,NULL) IS NULL AND array_position(c.choices,NULL) IS NULL
 AND (SELECT count(*) FROM qwiz_round_stand.ordinary_cards t WHERE t.room=c.room AND t.kind='secret')=1
ON CONFLICT DO NOTHING
"#;
const START:&str=r#"
WITH opened AS (
 UPDATE qwiz_round_stand.secret_runs SET stage='playing',started_us=$3
 WHERE room=$1::text::uuid AND card=$2 AND stage='intro' RETURNING room,card
)
INSERT INTO qwiz_round_stand.secret_members(room,card,player,team)
SELECT o.room,o.card,p.id,p.team FROM opened o
JOIN qwiz_round_stand.players p ON p.room=o.room WHERE p.eligible AND NOT qwiz_round_stand.roulette_skipped(o.room,p.id,o.card)
"#;
const RANK:&str=r#"
SELECT t.id,d.public_id::text,d.name,d.position,
 count(m.player)::int AS members,count(a.player)::int AS active,coalesce(sum(a.points),0)::bigint AS points
FROM qwiz_round_stand.teams t JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(t.room,t.id)
LEFT JOIN qwiz_round_stand.secret_members m ON m.room=t.room AND m.team=t.id AND m.card=$2
LEFT JOIN qwiz_round_stand.secret_answers a ON (a.room,a.card,a.player)=(m.room,m.card,m.player)
WHERE t.room=$1::text::uuid GROUP BY t.id,d.public_id,d.name,d.position ORDER BY d.position
"#;
const AWARD:&str=r#"
WITH inserted AS (
 INSERT INTO qwiz_round_stand.secret_awards(room,card,team,code,title,credits)
 SELECT $1::text::uuid,$2,x.team,x.code,x.title,x.credits
 FROM jsonb_to_recordset($3::jsonb) AS x(team bigint,code text,title text,credits int)
 ON CONFLICT DO NOTHING RETURNING team,credits
), totals AS (SELECT team,sum(credits)::int credits FROM inserted GROUP BY team)
INSERT INTO qwiz_round_stand.rewind_wallets AS w(room,team,credits)
SELECT $1::text::uuid,team,least(1000,credits) FROM totals
ON CONFLICT(room,team) DO UPDATE SET credits=least(1000,w.credits+excluded.credits)
"#;
pub(crate) struct Lifecycle {
 enter:Statement,load:Statement,start:Statement,rank:Statement,award:Statement,
 activate:Statement,settle:Statement,score:Statement,bonus:crate::bonus_pg_stand::Resolve,
}
impl Lifecycle {
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   enter:db.prepare(ENTER)?,bonus:crate::bonus_pg_stand::Resolve::attach(db)?,
   load:db.prepare("SELECT s.stage,s.bonus_pending,c.answer_seconds,c.rating_points,c.bonus_percent,c.bonus_lead,c.bonus_min_points,s.started_us,s.awarded_us,s.winner,s.ranking,c.bonus_vote_seconds FROM qwiz_round_stand.secret_runs s JOIN qwiz_round_stand.secret_config c USING(room,card) WHERE s.room=$1::text::uuid AND s.card=$2 FOR UPDATE OF s FOR SHARE OF c")?,
   start:db.prepare(START)?,rank:db.prepare(RANK)?,award:db.prepare(AWARD)?,
   activate:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='intermission',generation=gen_random_uuid()::text,paused=false,deadline_us=$2 WHERE id=$1::text::uuid")?,
   settle:db.prepare("UPDATE qwiz_round_stand.secret_runs SET stage='settled',awarded_us=$3,winner=$4,bonus_pending=$5,ranking=$6 WHERE room=$1::text::uuid AND card=$2 AND stage='playing'")?,
   score:db.prepare("UPDATE qwiz_round_stand.teams SET score=score+$3 WHERE room=$1::text::uuid AND id=$2")?,
  })
 }
 pub(crate) fn enter(&self,tx:&mut Transaction<'_>,room:&str,card:i32)->Result<bool,Error>{
  Ok(tx.execute(&self.enter,&[&room,&card])?==1)
 }
 /// Some step means the current card transitioned internally. None means
 /// a settled, non-bonus card can advance. A pending bonus MUST park.
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64)->Result<Option<Step>,Error>{
  let Some(row)=tx.query_opt(&self.load,&[&room,&card])? else{return Ok(Some(Step::Parked))};
  let stage:&str=row.get(0);
  match stage{
   "intro"=>{
    let seconds:i32=row.get(2);
    tx.execute(&self.start,&[&room,&card,&now])?;
    tx.execute(&self.activate,&[&room,&(now+i64::from(seconds+21)*1_000_000)])?;
    Ok(Some(Step::Activity))
   }
   "playing"=>{
    let rows=tx.query(&self.rank,&[&room,&card])?;
    let mut native=Vec::with_capacity(rows.len());
    for (i,r) in rows.iter().enumerate(){
     let members=u32::try_from(r.get::<_,i32>(4)).map_err(|_|Error::InvalidInput)?;
     let sum=u32::try_from(r.get::<_,i64>(6)).map_err(|_|Error::InvalidInput)?;
     native.push(TeamScore{team:u32::try_from(i).map_err(|_|Error::InvalidInput)?,position:u32::try_from(r.get::<_,i32>(3)).map_err(|_|Error::InvalidInput)?,score:minigame::secret_team_score(sum,members),moves:0,support:0,roster:members});
    }
    let ranked=minigame::rank_teams(Mode::Secret,true,&native);
    let winner=ranked.first().filter(|p|p.points_tenths>0);
    let winner_id=winner.map(|p|rows[p.team as usize].get::<_,i64>(0));
    let other=ranked.get(1).map(|p|p.points_tenths);
    let eligibility=winner.map(|p|{
     let r=&rows[p.team as usize];
     RankInput{points_tenths:p.points_tenths,active:r.get::<_,i32>(5) as u32,members:r.get::<_,i32>(4) as u32}
    });
    let pending=minigame::bonus_eligible(Mode::Secret,true,eligibility,other,Some(row.get(4)),Some(row.get(5)),Some(row.get(6)));
    let mut awards=Vec::new();
    let mut public=Vec::with_capacity(rows.len());
    for p in ranked{
     let r=&rows[p.team as usize];
     let team:i64=r.get(0);
     let active:i32=r.get(5);
     public.push(json!({"id":r.get::<_,&str>(1),"name":r.get::<_,&str>(2),"points":p.points_tenths as f64/10.0,"place":p.place,"active":active,"members":r.get::<_,i32>(4),"taps":0}));
     if Some(team)==winner_id{awards.push(json!({"team":team,"code":"sequence_memory_win","title":"Хранители кода","credits":15}));}
     if active>0{awards.push(json!({"team":team,"code":"participant","title":"Команда в деле","credits":5}));}
     if active>=3{awards.push(json!({"team":team,"code":"coordinated","title":"Слаженная команда","credits":8}));}
    }
    // Everything below is in the caller's room transaction. A failed wallet,
    // receipt, score, or phase write rolls back the entire settlement.
    if tx.execute(&self.settle,&[&room,&card,&now,&winner_id,&pending,&json!(public)])?!=1{return Err(Error::Conflict)}
    if let Some(team)=winner_id{
     tx.execute(&self.score,&[&room,&team,&row.get::<_,i32>(3)])?;
    }
    tx.execute(&self.award,&[&room,&card,&json!(awards)])?;
    let delay=if pending{i64::from(row.get::<_,i32>(11))*1_000_000}else{7_000_000};
    tx.execute(&self.activate,&[&room,&(now+delay)])?;
    Ok(Some(Step::Activity))
   }
   "settled"=>if row.get::<_,bool>(1){
    let done=self.bonus.resolve(tx,room,card,now,row.get(8),row.get(11),row.get(9),&row.get::<_,Value>(10))?;
    if !done{return Ok(Some(Step::Parked))}
    tx.execute(&self.activate,&[&room,&(now+7_000_000)])?;
    Ok(Some(Step::Activity))
   }else{Ok(None)},
   _=>Ok(Some(Step::Parked))
  }
 }
}

#[cfg(feature="http-stand")]
mod rpc_impl {
 use super::*;
 use crate::ordinary_view::Viewer;
 const LOCK:&str=r#"
 WITH locked AS MATERIALIZED (
 SELECT r.id,r.phase,r.paused,r.deadline_us,s.card,s.stage,s.started_us,c.code,c.choices,c.answer_seconds,
 m.player,u.not_after
 FROM qwiz_round_stand.rooms r
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='secret'
 JOIN qwiz_round_stand.secret_runs s ON (s.room,s.card)=(a.room,a.card)
 JOIN qwiz_round_stand.secret_config c ON (c.room,c.card)=(s.room,s.card)
 JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=$2
 JOIN qwiz_round_stand.secret_members m ON (m.room,m.card,m.player)=(s.room,s.card,x.player)
 JOIN qwiz_geo_stand.auth_sessions u ON u.id=$1 AND u.user_id=$2
 WHERE r.id=$4::text::uuid
 FOR UPDATE OF r,s FOR SHARE OF c,x,m,u
 ), wall AS MATERIALIZED (SELECT clock_timestamp() at FROM locked)
 SELECT l.phase,l.paused,l.deadline_us,l.card,l.stage,l.started_us,l.code,l.choices,l.answer_seconds,l.player,
 (extract(epoch FROM w.at)*1000000)::bigint
 FROM locked l CROSS JOIN wall w
 WHERE (l.not_after IS NULL OR l.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
 "#;
 const READ:&str=r#"
 WITH wall AS MATERIALIZED (SELECT clock_timestamp() at),
 scope AS MATERIALIZED (
 SELECT r.id,r.phase,r.paused,d.show_projector,r.deadline_us,w.at,x.player,p.team
 FROM qwiz_round_stand.rooms r JOIN qwiz_round_stand.display d ON d.room=r.id
 CROSS JOIN wall w
 LEFT JOIN qwiz_geo_stand.auth_sessions u ON u.id=$2 AND u.user_id=$3 AND (u.not_after IS NULL OR u.not_after>w.at)
 AND w.at<to_timestamp($4::bigint::double precision)
 LEFT JOIN qwiz_geo_stand.host_admins h ON h.user_id=u.user_id
 LEFT JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=u.user_id
 LEFT JOIN qwiz_round_stand.players p ON (p.room,p.id)=(x.room,x.player)
 WHERE d.code=$1 AND (($5::bool AND d.show_projector) OR (NOT $5 AND u.id IS NOT NULL
 AND (x.player IS NOT NULL OR (u.user_id=d.owner_id AND h.user_id IS NOT NULL))))
 )
 SELECT r.phase,r.paused,s.card,s.stage,s.started_us,s.awarded_us,s.bonus_pending,s.ranking,c.template,c.level,c.code,c.choices,c.answer_seconds,
 (extract(epoch FROM r.at)*1000000)::bigint,to_jsonb(r.at),
 to_jsonb(to_timestamp(s.started_us::double precision/1000000)),
 to_jsonb(to_timestamp(s.awarded_us::double precision/1000000)),
 (SELECT count(*) FROM qwiz_round_stand.secret_answers z WHERE (z.room,z.card)=(s.room,s.card)),
 a.points,a.exact,td.public_id::text,
 CASE WHEN r.player IS NOT NULL THEN jsonb_build_object('team_id',td.public_id,'player_id',pd.public_id,
 'captain',false,'credits',coalesce(w.credits,0),'turbo',0,'grip',0,'navigator',0,
 'achievements',coalesce((SELECT jsonb_agg(jsonb_build_object('title',z.title,'credits',z.credits,'code',z.code) ORDER BY z.card,z.code)
 FROM qwiz_round_stand.secret_awards z WHERE z.room=r.id AND z.team=r.team),'[]'::jsonb)) END,
 coalesce((SELECT jsonb_agg(jsonb_build_object('team_id',t.public_id,'title',z.title,'credits',z.credits) ORDER BY z.team,z.code)
 FROM qwiz_round_stand.secret_awards z JOIN qwiz_round_stand.team_display t ON (t.room,t.id)=(z.room,z.team)
 WHERE (z.room,z.card)=(s.room,s.card)),'[]'::jsonb),
 (SELECT public_id::text FROM qwiz_round_stand.team_display t WHERE (t.room,t.id)=(s.room,s.winner)),
 EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity o WHERE o.room=r.id AND o.kind='secret' AND o.card=s.card),
 r.deadline_us,
 to_jsonb(to_timestamp(r.deadline_us::double precision/1000000))
 FROM scope r LEFT JOIN qwiz_round_stand.secret_runs s ON s.room=r.id
 LEFT JOIN qwiz_round_stand.secret_config c ON (c.room,c.card)=(s.room,s.card)
 LEFT JOIN qwiz_round_stand.secret_answers a ON (a.room,a.card,a.player)=(s.room,s.card,r.player)
 LEFT JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(r.id,r.team)
 LEFT JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(r.id,r.player)
 LEFT JOIN qwiz_round_stand.rewind_wallets w ON (w.room,w.team)=(r.id,r.team)
 "#;
 pub(crate) struct Rpc {lock:Statement,read:Statement,exists:Statement,insert:Statement,all_done:Statement,expire:Statement}
 impl Rpc{
  pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
   let exists:bool=db.query_one("SELECT to_regclass('qwiz_round_stand.secret_runs') IS NOT NULL",&[])?.get(0);
   if !exists{return Ok(None)}
   Ok(Some(Self{lock:db.prepare(LOCK)?,read:db.prepare(READ)?,
    exists:db.prepare("SELECT EXISTS(SELECT FROM qwiz_round_stand.secret_answers WHERE room=$1::text::uuid AND card=$2 AND player=$3)")?,
    insert:db.prepare("INSERT INTO qwiz_round_stand.secret_answers VALUES($1::text::uuid,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING")?,
    all_done:db.prepare("SELECT NOT EXISTS(SELECT FROM qwiz_round_stand.secret_members m WHERE m.room=$1::text::uuid AND m.card=$2 AND NOT EXISTS(SELECT FROM qwiz_round_stand.secret_answers a WHERE (a.room,a.card,a.player)=(m.room,m.card,m.player)))")?,
    expire:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?}))
  }
  pub(crate) fn submit(&self,db:&mut Client,who:Viewer<'_>,room:&str,answer:&[String])->Result<Value,Error>{
   let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
   let mut tx=db.transaction()?;
   let row=tx.query_opt(&self.lock,&[&who.sid,&who.sub,&expiry,&room])?.ok_or(Error::Denied)?;
   let card:i32=row.get(3);let player:i64=row.get(9);
   if row.get::<_,&str>(0)!="intermission"||row.get::<_,bool>(1){return Err(Error::Conflict)}
   if tx.query_one(&self.exists,&[&room,&card,&player])?.get::<_,bool>(0){return Ok(json!({"ok":true,"already_submitted":true}))}
   let now:i64=row.get(10);
   if row.get::<_,&str>(4)!="playing"||row.get::<_,Option<i64>>(2).is_none_or(|d|now>=d){return Err(Error::Conflict)}
   let start:i64=row.get(5);let code:Vec<String>=row.get(6);let choices:Vec<String>=row.get(7);
   // Build borrowed lists explicitly; no answer keys enter the response.
   let code_refs:Vec<_>=code.iter().map(String::as_str).collect();
   let answer_refs:Vec<_>=answer.iter().map(String::as_str).collect();
   let choice_refs:Vec<_>=choices.iter().map(String::as_str).collect();
   let (exact,points)=minigame::secret_score(&code_refs,&answer_refs,&choice_refs,(now-start).div_euclid(1000),row.get::<_,i32>(8)+21)
     .map_err(|e|match e{minigame::SecretError::Showing| minigame::SecretError::Expired=>Error::Conflict,_=>Error::InvalidInput})?;
   let n=tx.execute(&self.insert,&[&room,&card,&player,&answer,&(exact as i32),&i32::from(points)])?;
   if n!=1{return Err(Error::Conflict)}
   if tx.query_one(&self.all_done,&[&room,&card])?.get::<_,bool>(0){tx.execute(&self.expire,&[&room,&now])?;}
   tx.commit()?;
   Ok(json!({"ok":true,"submitted":true}))
  }
  pub(crate) fn read(&self,db:&mut Client,code:&str,viewer:Option<Viewer<'_>>,arcade:bool)->Result<Value,Error>{
   let public=viewer.is_none();
   let sid=viewer.as_ref().map(|v|v.sid);let sub=viewer.as_ref().map(|v|v.sub);
   let expiry=viewer.as_ref().and_then(|v|i64::try_from(v.expiry).ok());
   let row=db.query_opt(&self.read,&[&code,&sid,&sub,&expiry,&public])?.ok_or(Error::Denied)?;
   let now:Value=row.get(14);let mine:Option<Value>=row.get(21);
   let card:Option<i32>=row.get(2);
   let active=row.get::<_,bool>(24)&&row.get::<_,&str>(0)=="intermission";
   let Some(card)=card else{return Ok(if arcade{json!({"mode":null,"server_now":now,"mine":mine})}else{Value::Null})};
   if !active{return Ok(if arcade{json!({"mode":null,"server_now":now,"mine":mine})}else{Value::Null})}
   let stage:&str=row.get(3);let started:Option<i64>=row.get(4);
   let code:Vec<String>=row.get(10);let choices:Vec<String>=row.get(11);
   let elapsed=started.map_or(0,|s:i64|(row.get::<_,i64>(13)-s).div_euclid(1000).max(0));
   let phase=if stage=="settled"{"result"}else if stage=="intro"{"ready"}else if elapsed<5000{"prepare"}else if elapsed<21000{"show"}else{"answer"};
   let index=if phase=="show"{Some((((elapsed-5000)*code.len() as i64)/16000) as usize)}else{None};
   let symbol=index.and_then(|i|code.get(i));
   let points:Option<i32>=row.get(18);let exact:Option<i32>=row.get(19);
   let secret=json!({"phase":phase,"template":row.get::<_,&str>(8),"level":row.get::<_,i32>(9),"length":code.len(),
    "index":index.map(|i|i+1),"symbol":symbol,"choices":choices,"show_ms":16000.0/code.len() as f64,"ready_ms":5000,
    "started_at":row.get::<_,Option<Value>>(15),"server_now":now,"submitted":points.is_some(),
    "my_points":if stage=="settled"{points}else{None},"my_exact":if stage=="settled"{exact}else{None},
    "solution":if stage=="settled"{Some(code)}else{None},"answer_count":row.get::<_,i64>(17)});
   if !arcade{return Ok(secret)}
   Ok(json!({"mode":"sequence_memory","running":active,"card_position":card,
    "started_at":row.get::<_,Option<Value>>(15),"ends_at":row.get::<_,Option<Value>>(26),"server_now":now,
    "teams":row.get::<_,Option<Value>>(7).unwrap_or(json!([])),"question":null,"secret_code":secret,"consensus":null,
    "winner_team":row.get::<_,Option<String>>(23),"awarded_at":row.get::<_,Option<Value>>(16),
    "awards":row.get::<_,Value>(22),"mine":mine,"vote":null,"extra":{},"bonus_pending":row.get::<_,bool>(6)}))
  }
 }
}
#[cfg(feature="http-stand")]
pub(crate) use rpc_impl::Rpc;
