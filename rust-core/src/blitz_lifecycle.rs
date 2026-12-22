//! Prepared one-visit Blitz launch; the caller holds the room lock.
//! Settlement and shared bonus resolution hold the room lock.
use crate::{geo_pg_stand::Error,ordinary_clock::Step,minigame::{self,Mode,TeamScore,RankInput}};
use serde_json::{json,Value};
use postgres::{Client,Statement,Transaction};

pub(crate) struct Lifecycle{admit:Statement,run:Statement,open:Statement,members:Statement,deadline:Statement,rank:Statement,results:Statement,award:Statement,settle:Statement,bonus:crate::bonus_pg_stand::Resolve}
impl Lifecycle{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   bonus:crate::bonus_pg_stand::Resolve::attach(db)?,
   admit:db.prepare(r#"SELECT EXISTS(SELECT FROM qwiz_round_stand.blitz_config c
    WHERE c.room=$1::text::uuid AND c.card=$2
    AND (SELECT count(*) FROM qwiz_round_stand.ordinary_cards o WHERE o.room=c.room AND o.kind='blitz')=1
    AND NOT EXISTS(SELECT FROM qwiz_round_stand.blitz_runs b WHERE b.room=c.room))"#)?,
   run:db.prepare("SELECT b.started_us,b.duration_seconds,b.option_order,b.correct,b.rating_points,b.adaptive,b.bonus_min_points,b.awarded_us,b.bonus_pending,b.winner,b.ranking,b.bonus_vote_seconds FROM qwiz_round_stand.blitz_runs b JOIN qwiz_round_stand.rooms r ON (r.id,r.generation)=(b.room,b.generation) WHERE b.room=$1::text::uuid AND b.card=$2 FOR UPDATE OF b")?,
   open:db.prepare(r#"INSERT INTO qwiz_round_stand.blitz_runs(room,card,generation,started_us,duration_seconds,prompt,options,option_order,correct,media_url,explanation,rating_points,adaptive,bonus_min_points,bonus_vote_seconds)
    SELECT c.room,c.card,r.generation,$3,c.duration_seconds,c.prompt,c.options,c.option_order,c.correct,c.media_url,c.explanation,c.rating_points,c.adaptive,c.bonus_min_points,c.bonus_vote_seconds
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
     WHERE p.room=$1::text::uuid AND p.eligible AND NOT qwiz_round_stand.roulette_skipped(p.room,p.id,$2)
    ) roster"#)?,
   deadline:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
   rank:db.prepare(r#"
    SELECT d.id,d.public_id::text,d.name,d.position,count(m.player)::int members,
     coalesce(jsonb_agg(jsonb_build_array(v.choice,v.updated_us)) FILTER(WHERE v.player IS NOT NULL),'[]'::jsonb),
     f.choice
    FROM qwiz_round_stand.team_display d
    LEFT JOIN qwiz_round_stand.blitz_members m ON (m.room,m.team,m.card)=(d.room,d.id,$2)
    LEFT JOIN qwiz_round_stand.blitz_votes v ON (v.room,v.card,v.player)=(m.room,m.card,m.player)
    LEFT JOIN qwiz_round_stand.blitz_decisions f ON (f.room,f.card,f.team)=(d.room,$2,d.id)
    WHERE d.room=$1::text::uuid GROUP BY d.id,d.public_id,d.name,d.position,f.choice ORDER BY d.position
   "#)?,
   results:db.prepare(r#"
    WITH receipts AS(
     INSERT INTO qwiz_round_stand.blitz_results(room,card,team,decision,correct,rating_points,votes,members)
     SELECT $1::text::uuid,$2,x.team,x.decision,x.correct,x.rating_points,x.votes,x.members
     FROM jsonb_to_recordset($3::jsonb) AS x(team bigint,decision int,correct bool,rating_points int,votes int,members int)
     RETURNING room,team,rating_points
    )
    UPDATE qwiz_round_stand.teams t SET score=t.score+r.rating_points
    FROM receipts r WHERE (t.room,t.id)=(r.room,r.team)
   "#)?,
   award:db.prepare(r#"
    WITH inserted AS(
     INSERT INTO qwiz_round_stand.blitz_awards(room,card,team,code,title,credits)
     SELECT $1::text::uuid,$2,x.team,x.code,x.title,x.credits
     FROM jsonb_to_recordset($3::jsonb) AS x(team bigint,code text,title text,credits int)
     RETURNING team,credits
    ), totals AS(SELECT team,sum(credits)::int credits FROM inserted GROUP BY team)
    INSERT INTO qwiz_round_stand.rewind_wallets AS w(room,team,credits)
    SELECT $1::text::uuid,team,least(1000,credits) FROM totals
    ON CONFLICT(room,team) DO UPDATE SET credits=least(1000,w.credits+excluded.credits)
   "#)?,
   settle:db.prepare("UPDATE qwiz_round_stand.blitz_runs SET awarded_us=$3,winner=$4,ranking=$5,bonus_pending=$6 WHERE room=$1::text::uuid AND card=$2 AND awarded_us IS NULL")?,
  })
 }
 pub(crate) fn admit(&self,tx:&mut Transaction<'_>,room:&str,card:i32)->Result<bool,Error>{
  Ok(tx.query_one(&self.admit,&[&room,&card])?.get(0))
 }
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,manual_next:bool)->Result<Option<Step>,Error>{
  if let Some(run)=tx.query_opt(&self.run,&[&room,&card])? {
   if let Some(start)=run.get::<_,Option<i64>>(7){
    if !run.get::<_,bool>(8){return Ok(None)}
    let winner=run.get::<_,Option<i64>>(9).ok_or(Error::Conflict)?;
    let ranking:Value=run.get(10);
    if !self.bonus.resolve_with_policy(tx,room,card,now,start,run.get(11),winner,&ranking,manual_next)?{return Ok(Some(Step::Parked))}
    // Manual Next closes the current bonus ballot and crosses the boundary
    // in the same room transaction. Automatic completion keeps result time.
    if manual_next{return Ok(None)}
    tx.execute(&self.deadline,&[&room,&now.checked_add(7_000_000).ok_or(Error::InvalidInput)?])?;
    return Ok(Some(Step::Activity))
   }
   // Manual early finish remains outside this slice; don't consume ballots.
   let end=run.get::<_,i64>(0).checked_add(i64::from(run.get::<_,i32>(1))*1_000_000).ok_or(Error::InvalidInput)?;
   if now<end{return Ok(Some(Step::Parked))}
   let order:Vec<i32>=run.get(2);let correct:i32=run.get(3);
   let shown=i32::try_from(order.iter().position(|i|*i==correct).ok_or(Error::LegacyDeck)?).map_err(|_|Error::InvalidInput)?;
   let points:i32=run.get(4);let adaptive:bool=run.get(5);let minimum:i32=run.get(6);
   let rows=tx.query(&self.rank,&[&room,&card])?;
   let mut results=Vec::with_capacity(rows.len());let mut scores=Vec::with_capacity(rows.len());let mut receipts=Vec::with_capacity(rows.len());let mut awards=Vec::new();
   for (i,r) in rows.iter().enumerate(){
    let votes:Vec<(i32,i64)>=serde_json::from_value(r.get(5)).map_err(|_|Error::LegacyDeck)?;
    let team=u32::try_from(i).map_err(|_|Error::InvalidInput)?;
    let position=u32::try_from(r.get::<_,i32>(3)).map_err(|_|Error::InvalidInput)?;
    let members=u32::try_from(r.get::<_,i32>(4)).map_err(|_|Error::InvalidInput)?;
    let t=minigame::blitz_team_result(team,position,members,shown,r.get(6),&votes);
    let id:i64=r.get(0);
    receipts.push(json!({"team":id,"decision":t.decision,"correct":t.correct,"rating_points":if t.correct{points}else{0},"votes":votes.len(),"members":members}));
    scores.push(TeamScore{team,position,score:minigame::blitz_score(t.correct),moves:0,support:t.support,roster:members});
    if t.correct{awards.push(json!({"team":id,"code":"blitz_answer","title":"Знатоки консенсуса","credits":20}));}
    if t.active>0{awards.push(json!({"team":id,"code":"participant","title":"Команда в деле","credits":5}));}
    if t.active>=3{awards.push(json!({"team":id,"code":"coordinated","title":"Слаженная команда","credits":8}));}
    results.push(t);
   }
   let winner=minigame::blitz_reward_winner(adaptive,&results);
   let winner_id=winner.map(|i|rows[i as usize].get::<_,i64>(0));
   if let Some(id)=winner_id{awards.push(json!({"team":id,"code":"blitz_consensus","title":"Командный консенсус","credits":12}));}
   let ranked=minigame::rank_teams(Mode::Blitz,adaptive,&scores);
   let eligible=winner.map(|i|{let t=results[i as usize];RankInput{points_tenths:100,active:t.active,members:t.roster}});
   let other=ranked.iter().filter(|p|Some(p.team)!=winner).map(|p|p.points_tenths).max();
   let pending=minigame::bonus_eligible(Mode::Blitz,true,eligible,other,None,None,Some(minimum));
   let public:Vec<_>=ranked.iter().map(|p|{
    let r=&rows[p.team as usize];let t=results[p.team as usize];
    json!({"id":r.get::<_,&str>(1),"name":r.get::<_,&str>(2),"points":p.points_tenths as f64/10.0,
     "place":p.place,"active":t.active,"members":t.roster,"taps":0})
   }).collect();
   if tx.execute(&self.results,&[&room,&card,&json!(receipts)])?!=rows.len() as u64{return Err(Error::Conflict)}
   tx.execute(&self.award,&[&room,&card,&json!(awards)])?;
   if tx.execute(&self.settle,&[&room,&card,&now,&winner_id,&json!(public),&pending])?!=1{return Err(Error::Conflict)}
   let delay=if pending{i64::from(run.get::<_,i32>(11))*1_000_000}else{7_000_000};
   tx.execute(&self.deadline,&[&room,&now.checked_add(delay).ok_or(Error::InvalidInput)?])?;
   return Ok(Some(Step::Activity))
  }
  if !self.admit(tx,room,card)?{return Ok(Some(Step::Parked))}
  let Some(row)=tx.query_opt(&self.open,&[&room,&card,&now])? else{return Ok(Some(Step::Parked))};
  let duration:i32=row.get(0);
  // Roulette can exclude every member of this card. Keep an empty
  // roster and settle zero scores normally rather than deadlocking the room.
  tx.execute(&self.members,&[&room,&card])?;
  let end=now.checked_add(i64::from(duration)*1_000_000).ok_or(Error::InvalidInput)?;
  tx.execute(&self.deadline,&[&room,&end])?;
  Ok(Some(Step::Activity))
 }
}
