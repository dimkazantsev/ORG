//! Ordinary-only timeline boundaries and immutable score summaries.
//! All writes share the room lock used by the answer and host paths.
//! Frozen run membership and measured server timings feed cached public metrics.
use crate::{geo_pg_stand::Error, ordinary_clock::{basic, Step}};
use postgres::{Client, Statement, Transaction};
use serde_json::{json, Value};

const CARD: &str = r#"
SELECT c.card,c.first_index,c.last_index,c.stats_seconds,d.total,
 n.kind,n.first_index,n.lead_seconds,n.card,
 EXISTS(SELECT FROM qwiz_round_stand.ordinary_round_results rr WHERE rr.room=c.room AND rr.card=c.card),c.kind
FROM qwiz_round_stand.ordinary_cards c
JOIN qwiz_round_stand.rewind_rooms w ON w.room=c.room AND w.external_effects_absent
JOIN qwiz_round_stand.display d ON d.room=c.room
JOIN qwiz_round_stand.rewind_questions q ON q.room=c.room AND q.question_index=$2
JOIN qwiz_round_stand.ordinary_cards n ON n.room=c.room AND n.card=c.card+1
WHERE c.room=$1::text::uuid AND c.kind='round' AND c.last_index=$2
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a WHERE a.room=c.room)
 AND q.question=$3 AND q.question->'round_index'=to_jsonb(c.card)
 AND (SELECT count(*) FROM qwiz_round_stand.ordinary_runs v WHERE v.room=c.room AND v.question_index BETWEEN 0 AND $2 AND v.closed_us IS NOT NULL)=$2::bigint+1
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE a.room=c.room AND a.question_index<=$2 AND a.answered_us IS NULL)
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.players p WHERE p.room=c.room
  AND (p.cut_seconds<>0 OR p.blind_indices IS NOT NULL))
FOR SHARE OF c,n,w,d,q
"#;

const ACTIVE: &str = r#"
SELECT a.card,c.first_index,c.last_index,c.stats_seconds,d.total,
 n.kind,n.first_index,n.lead_seconds,n.card,true,c.kind
FROM qwiz_round_stand.ordinary_activity a
JOIN qwiz_round_stand.ordinary_cards c ON (c.room,c.card,c.kind)=(a.room,a.card,a.kind)
JOIN qwiz_round_stand.ordinary_cards n ON n.room=c.room AND n.card=c.card+1
JOIN qwiz_round_stand.rewind_rooms w ON w.room=c.room AND w.external_effects_absent
JOIN qwiz_round_stand.display d ON d.room=c.room
JOIN qwiz_round_stand.rewind_questions q ON q.room=c.room AND q.question_index=$2
WHERE a.room=$1::text::uuid AND q.question=$3
 AND EXISTS(SELECT FROM qwiz_round_stand.ordinary_round_results rr WHERE rr.room=c.room AND q.question->'round_index'=to_jsonb(rr.card))
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.players p WHERE p.room=c.room
  AND (p.cut_seconds<>0 OR p.blind_indices IS NOT NULL))
FOR UPDATE OF a FOR SHARE OF c,n,w,d,q
"#;
const FINISH_ALLOWED: &str = r#"
SELECT EXISTS(
 SELECT FROM qwiz_round_stand.rewind_rooms w
 JOIN qwiz_round_stand.rewind_questions q ON q.room=w.room AND q.question_index=$2
 WHERE w.room=$1::text::uuid AND w.external_effects_absent AND q.question=$3
 AND $2>=0 AND EXISTS(SELECT FROM qwiz_round_stand.ordinary_cards c WHERE c.room=w.room AND c.kind='round' AND q.question->'round_index'=to_jsonb(c.card) AND $2 BETWEEN c.first_index AND c.last_index)
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE a.room=w.room AND a.question_index>$2)
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a WHERE a.room=w.room AND a.kind IN ('secret','blitz','captain','roulette','noise'))
 AND EXISTS(SELECT FROM qwiz_round_stand.ordinary_cards c WHERE c.room=w.room AND c.kind='finale')
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.players p WHERE p.room=w.room
  AND (p.cut_seconds<>0 OR p.blind_indices IS NOT NULL))
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE a.room=w.room AND a.answered_us IS NULL)
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v WHERE v.room=w.room AND v.closed_us IS NULL AND
  ($4<>'question' OR v.question_index<>$2))
 AND (SELECT count(*) FROM qwiz_round_stand.ordinary_runs v WHERE v.room=w.room AND v.question_index<$2 AND v.closed_us IS NOT NULL)=$2::bigint
 AND ($4<>'question' OR EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v JOIN qwiz_round_stand.rooms r ON r.id=v.room
 WHERE v.room=w.room AND v.question_index=$2 AND v.generation=r.generation AND v.closed_us IS NULL))
 AND ($4 NOT IN ('result','intermission') OR EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v
 WHERE v.room=w.room AND v.question_index=$2 AND v.closed_us IS NOT NULL))
 AND ($4<>'countdown' OR NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v WHERE v.room=w.room AND v.question_index=$2))
)
"#;
fn passive_seconds(kind:&str)->Option<i64>{
 match kind{"break"=>Some(12),"intro"|"team_stats"|"player_stats"=>Some(9),_=>None}
}

const QUESTION: &str = r#"
SELECT q.question FROM qwiz_round_stand.rewind_questions q
WHERE q.room=$1::text::uuid AND q.question_index=$2
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE a.room=q.room AND a.question_index=q.question_index)
FOR SHARE OF q
"#;

const METRICS: &str = r#"
WITH records AS MATERIALIZED (
 SELECT m.player,m.team,m.question_index,v.duration_seconds,v.closed_us,
 a.player AS answered,a.correct,a.points,
 CASE WHEN a.player IS NULL THEN v.duration_seconds::numeric ELSE
  greatest(0,least(v.duration_seconds::numeric,(a.answered_us-v.started_us)::numeric/1000000)) END elapsed,
 CASE WHEN a.player IS NULL THEN 1::numeric ELSE
  greatest(0,least(1::numeric,(a.answered_us-v.started_us)::numeric/(v.duration_seconds::numeric*1000000))) END normalized
 FROM qwiz_round_stand.ordinary_run_members m JOIN qwiz_round_stand.ordinary_runs v USING(room,question_index)
 LEFT JOIN qwiz_round_stand.answers a ON (a.room,a.player,a.question_index,a.generation)=(m.room,m.player,m.question_index,v.generation)
 WHERE m.room=$1::text::uuid AND v.closed_us IS NOT NULL
), current_team AS (
 SELECT team,count(*) members,count(answered) answered,count(*) FILTER(WHERE correct) correct,
 avg(elapsed) mean_seconds,avg(normalized) speed FROM records WHERE question_index=$2 GROUP BY team
), previous_team AS (
 SELECT DISTINCT ON(team) team,avg(normalized) speed FROM records WHERE question_index<$2
 GROUP BY team,question_index ORDER BY team,question_index DESC
), all_team AS (
 SELECT team,avg(normalized) speed FROM records WHERE $3::bool GROUP BY team
), team_rows AS (
 SELECT d.public_id id,d.name,d.position,t.score,
 coalesce(c.members,(SELECT count(*) FROM qwiz_round_stand.players p WHERE p.room=t.room AND p.team=t.id)) members,
 coalesce(c.answered,0) answered,c.correct,round(c.mean_seconds,2) mean_seconds,
 CASE WHEN pt.speed>0 AND c.speed>0 THEN round(100*(pt.speed/c.speed-1),1) END speed_delta,
 row_number() over(ORDER BY CASE WHEN $3 THEN t.score END DESC,
 CASE WHEN $3 THEN at.speed ELSE c.speed END ASC NULLS LAST,d.position) rank
 FROM qwiz_round_stand.teams t JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(t.room,t.id)
 LEFT JOIN current_team c ON c.team=t.id LEFT JOIN previous_team pt ON pt.team=t.id LEFT JOIN all_team at ON at.team=t.id
 WHERE t.room=$1::text::uuid
), player_rows AS (
 SELECT p.id,d.nickname,d.joined_us,coalesce(sum(a.points),0) score,count(a.player) answers,
 count(a.player) FILTER(WHERE a.correct) correct,
 max(CASE WHEN a.question_index=$2 THEN a.correct::int ELSE 0 END) latest_correct,
 min(r.elapsed) FILTER(WHERE a.question_index=$2 AND a.correct) latest_elapsed,
 avg(r.normalized) FILTER(WHERE a.correct) mean_correct_time
 FROM qwiz_round_stand.players p JOIN qwiz_round_stand.player_display d ON (d.room,d.id)=(p.room,p.id)
 LEFT JOIN qwiz_round_stand.answers a ON (a.room,a.player)=(p.room,p.id)
 LEFT JOIN records r ON (r.player,r.question_index)=(a.player,a.question_index)
 WHERE p.room=$1::text::uuid GROUP BY p.id,d.nickname,d.joined_us
), ranked_players AS (
 SELECT *,row_number() OVER(ORDER BY score DESC,latest_correct DESC,latest_elapsed ASC NULLS LAST,
 mean_correct_time ASC NULLS LAST,joined_us,id) rank FROM player_rows
), question_rows AS (
 SELECT v.question_index,q.question->>'prompt' prompt,count(r.player) participants,
 count(r.answered) answered,count(*) FILTER(WHERE r.correct) correct
 FROM qwiz_round_stand.ordinary_runs v JOIN qwiz_round_stand.rewind_questions q USING(room,question_index)
 LEFT JOIN records r ON r.question_index=v.question_index
 WHERE $3 AND v.room=$1::text::uuid AND v.closed_us IS NOT NULL AND coalesce(q.question->>'kind','single')<>'poll'
 GROUP BY v.question_index,q.question
)
SELECT jsonb_build_object(
 'teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'position',position,'rank',rank,'score',score,
 'members',members,'answered',answered,'correct',correct,'mean_seconds',mean_seconds,'speed_delta',speed_delta) ORDER BY rank) FROM team_rows),'[]'::jsonb),
 'players',coalesce((SELECT jsonb_agg(jsonb_build_object('nickname',nickname,'score',score,'answers',answers,'correct',correct,
 'latest_seconds',round(latest_elapsed,2),'position',rank) ORDER BY rank) FROM ranked_players),'[]'::jsonb),
 'question_stats',coalesce((SELECT jsonb_agg(jsonb_build_object('index',question_index,'prompt',prompt,'participants',participants,
 'answered',answered,'correct',correct,'incorrect',answered-correct,'unanswered',participants-answered,
 'correct_rate',round(100*correct/nullif(participants::numeric,0),1),
 'incorrect_rate',round(100*(answered-correct)/nullif(participants::numeric,0),1)) ORDER BY question_index) FROM question_rows),'[]'::jsonb)
)
"#;

const PLAYERS: &str = r#"
WITH scores AS (
 SELECT player,sum(points)::bigint score,count(*) answers,count(*) FILTER(WHERE correct) correct
 FROM qwiz_round_stand.answers
 WHERE room=$1::text::uuid AND question_index BETWEEN $2 AND $3 GROUP BY player
)
SELECT p.id,p.team,pd.public_id::text,pd.nickname,td.public_id::text,td.name,
 coalesce(s.score,0),coalesce(s.answers,0),coalesce(s.correct,0)
FROM qwiz_round_stand.players p
JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(p.room,p.id)
JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(p.room,p.team)
LEFT JOIN scores s ON s.player=p.id
WHERE p.room=$1::text::uuid ORDER BY pd.nickname,p.id
"#;
const TEAMS: &str = r#"
SELECT t.id,td.public_id::text,td.name,td.position,t.score
FROM qwiz_round_stand.teams t JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(t.room,t.id)
WHERE t.room=$1::text::uuid ORDER BY td.name,td.position
"#;
pub(crate) struct Boundary {
 card:Statement,active:Statement,question:Statement,players:Statement,teams:Statement,metrics:Statement,
 secret:crate::secret_pg_stand::Lifecycle,
 blitz:crate::blitz_lifecycle::Lifecycle,
 captain:crate::captain_lifecycle::Lifecycle,
 roulette:crate::roulette_lifecycle::Lifecycle,
 noise:crate::noise_lifecycle::Lifecycle,
 finish_allowed:Statement,close_run:Statement,clear_activity:Statement,set_activity:Statement,activate:Statement,
 round_save:Statement,final_save:Statement,stats:Statement,countdown:Statement,finish:Statement,
}
impl Boundary {
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   card:db.prepare(CARD)?,active:db.prepare(ACTIVE)?,question:db.prepare(QUESTION)?,
   secret:crate::secret_pg_stand::Lifecycle::attach(db)?,
   blitz:crate::blitz_lifecycle::Lifecycle::attach(db)?,
   captain:crate::captain_lifecycle::Lifecycle::attach(db)?,
   roulette:crate::roulette_lifecycle::Lifecycle::attach(db)?,
   noise:crate::noise_lifecycle::Lifecycle::attach(db)?,
   finish_allowed:db.prepare(FINISH_ALLOWED)?,
   close_run:db.prepare("UPDATE qwiz_round_stand.ordinary_runs v SET closed_us=greatest(v.started_us,least($3,coalesce(r.deadline_us,$3))) FROM qwiz_round_stand.rooms r WHERE r.id=v.room AND v.room=$1::text::uuid AND v.question_index=$2 AND v.closed_us IS NULL")?,
   clear_activity:db.prepare("DELETE FROM qwiz_round_stand.ordinary_activity WHERE room=$1::text::uuid")?,
   set_activity:db.prepare("INSERT INTO qwiz_round_stand.ordinary_activity(room,card,kind) VALUES($1::text::uuid,$2,$3) ON CONFLICT(room) DO UPDATE SET card=excluded.card,kind=excluded.kind")?,
   activate:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='intermission',paused=false,generation=gen_random_uuid()::text,deadline_us=$2 WHERE id=$1::text::uuid")?,players:db.prepare(PLAYERS)?,teams:db.prepare(TEAMS)?,metrics:db.prepare(METRICS)?,
   round_save:db.prepare("INSERT INTO qwiz_round_stand.ordinary_round_results(room,card,payload,public_metrics) VALUES($1::text::uuid,$2,$3,$4)")?,
   final_save:db.prepare("INSERT INTO qwiz_round_stand.ordinary_final_results VALUES($1::text::uuid,$2)")?,
   stats:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='intermission',paused=false,deadline_us=$2 WHERE id=$1::text::uuid")?,
   countdown:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='countdown',paused=false,question_index=$2,question=$3,generation=gen_random_uuid()::text,deadline_us=$4,countdown_seconds=$5 WHERE id=$1::text::uuid")?,
   finish:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='finished',paused=false,deadline_us=NULL WHERE id=$1::text::uuid")?,
  })
 }
 fn summary(&self,tx:&mut Transaction<'_>,room:&str,first:i32,last:i32)->Result<Value,Error>{
  let players=tx.query(&self.players,&[&room,&first,&last])?;
  let teams=tx.query(&self.teams,&[&room])?;
  let mut by_team=std::collections::HashMap::<i64,(i64,i64,i64,i64)>::new();
  let mut people=Vec::with_capacity(players.len());
  for p in players {
   let (score,answers,correct):(i64,i64,i64)=(p.get(6),p.get(7),p.get(8));
   let t=by_team.entry(p.get(1)).or_default();
   t.0+=score;t.1+=answers;t.2+=correct;t.3+=1;
   let value=json!({"id":p.get::<_,&str>(2),"nickname":p.get::<_,&str>(3),"team_id":p.get::<_,&str>(4),"team_name":p.get::<_,&str>(5),"score":score,"metric":null,"answers":answers,"correct":correct});
   people.push((score,value));
  }
  // Stable score sorting preserves SQL name order for round results.
  people.sort_by_key(|p|std::cmp::Reverse(p.0));
  let people:Vec<_>=people.into_iter().map(|(_,p)|p).collect();
  let mut groups=Vec::with_capacity(teams.len());
  for t in teams {
   let (score,answers,correct,_members)=by_team.get(&t.get::<_,i64>(0)).copied().unwrap_or_default();
   let total=i64::from(t.get::<_,i32>(4));
   
   let value=json!({"id":t.get::<_,&str>(1),"name":t.get::<_,&str>(2),"score":score,"metric":null,"total_score":total,"answers":answers,"correct":correct});
   groups.push((score,0,value));
  }
  groups.sort_by_key(|(s,pos,_)|(std::cmp::Reverse(*s),*pos));
  let groups:Vec<_>=groups.into_iter().map(|(_,_,t)|t).collect();
  Ok(json!({"mode":"","team_unit":"баллы за вопросы","player_unit":"баллы за вопросы","metric_unit":null,"teams":groups,"players":people,"reward":null}))
 }
 pub(crate) fn finish_early(&self,tx:&mut Transaction<'_>,room:&str,phase:&str,index:i32,q:&Value,now:i64)->Result<(),Error>{
  if !matches!(phase,"question"|"result"|"countdown"|"intermission")||!basic(q)||!tx.query_one(&self.finish_allowed,&[&room,&index,q,&phase])?.get::<_,bool>(0){return Err(Error::LegacyDeck)}
  if phase=="question" && tx.execute(&self.close_run,&[&room,&index,&now])?!=1{return Err(Error::LegacyDeck)}
  let payload:Value=tx.query_one(&self.metrics,&[&room,&index,&true])?.get(0);
  tx.execute(&self.final_save,&[&room,&payload])?;
  tx.execute(&self.clear_activity,&[&room])?;
  tx.execute(&self.finish,&[&room])?;
  Ok(())
 }
 pub(crate) fn apply(&self,tx:&mut Transaction<'_>,room:&str,phase:&str,index:i32,q:&Value,now:i64,manual_next:bool)->Result<Step,Error>{
  if !matches!(phase,"result"|"intermission"){return Ok(Step::Parked)}
  let active=if phase=="intermission"{tx.query_opt(&self.active,&[&room,&index,q])?}else{None};
  let (c,passive)=match active{Some(c)=>(c,true),None=>{
   let Some(c)=tx.query_opt(&self.card,&[&room,&index,q])? else{return Ok(Step::Parked)};
   (c,false)
  }};
  let card:i32=c.get(0);let total:i32=c.get(4);
  if passive && c.get::<_,&str>(10)=="noise" {
   if let Some(step)=self.noise.advance(tx,room,card,now,manual_next)?{return Ok(step)}
  }
  if passive && c.get::<_,&str>(10)=="roulette" {
   if let Some(step)=self.roulette.advance(tx,room,card,now,manual_next)?{return Ok(step)}
  }
  if passive && c.get::<_,&str>(10)=="captain" {
   if let Some(step)=self.captain.advance(tx,room,card,now,manual_next)?{return Ok(step)}
  }
  if passive && c.get::<_,&str>(10)=="blitz" {
   if let Some(step)=self.blitz.advance(tx,room,card,now,manual_next)?{return Ok(step)}
  }
  if passive && c.get::<_,&str>(10)=="secret" {
   if let Some(step)=self.secret.advance(tx,room,card,now)? {return Ok(step)}
  }
  let next_kind:&str=c.get(5);
  let next_index:Option<i32>=c.get(6);
  let next_card:i32=c.get(8);
  // Validate the next prepared card before crossing the boundary.
  let next=if next_kind=="round"{
   let Some(i)=next_index.filter(|&i|index.checked_add(1)==Some(i)&&i<total)else{return Ok(Step::Parked)};
   let Some(row)=tx.query_opt(&self.question,&[&room,&i])? else{return Ok(Step::Parked)};
   let q:Value=row.get(0);
   if !basic(&q)||q["round_index"].as_i64()!=Some(i64::from(next_card)){return Ok(Step::Parked)}
   Some((i,q))
  }else if (next_kind=="finale"&&index.checked_add(1)==Some(total))||passive_seconds(next_kind).is_some()||matches!(next_kind,"secret"|"blitz"|"captain"|"roulette"|"noise"){None}
  else{return Ok(Step::Parked)};
  if !passive && (phase=="intermission") != c.get::<_,bool>(9){return Ok(Step::Parked)}
  if phase=="result"{
   let duration:i32=c.get(3);
   let first:i32=c.get(1);
   let payload=self.summary(tx,room,first,index)?;
   let metrics:Value=tx.query_one(&self.metrics,&[&room,&index,&false])?.get(0);
   tx.execute(&self.round_save,&[&room,&card,&payload,&metrics])?;
   tx.execute(&self.stats,&[&room,&(now+i64::from(duration)*1_000_000)])?;
   return Ok(Step::RoundStats)
  }
  if next_kind=="noise" {
   tx.execute(&self.set_activity,&[&room,&next_card,&next_kind])?;
   tx.execute(&self.activate,&[&room,&now])?;
   self.noise.enter(tx,room,next_card,now)?;
   return Ok(Step::Activity)
  }
  if next_kind=="roulette" {
   tx.execute(&self.set_activity,&[&room,&next_card,&next_kind])?;
   tx.execute(&self.activate,&[&room,&now])?;
   self.roulette.enter(tx,room,next_card,now)?;
   return Ok(Step::Activity)
  }
  if next_kind=="captain" {
   if !self.captain.admit(tx,room,next_card)?{return Ok(Step::Parked)}
   tx.execute(&self.set_activity,&[&room,&next_card,&next_kind])?;
   tx.execute(&self.activate,&[&room,&(now+10_000_000)])?;
   return Ok(Step::Activity)
  }
  if next_kind=="blitz" {
   if !self.blitz.admit(tx,room,next_card)? {return Ok(Step::Parked)}
   tx.execute(&self.set_activity,&[&room,&next_card,&next_kind])?;
   tx.execute(&self.activate,&[&room,&(now+10_000_000)])?;
   return Ok(Step::Activity)
  }
  if next_kind=="secret" {
   if !self.secret.enter(tx,room,next_card)? {return Ok(Step::Parked)}
   tx.execute(&self.set_activity,&[&room,&next_card,&next_kind])?;
   tx.execute(&self.activate,&[&room,&(now+10_000_000)])?;
   return Ok(Step::Activity)
  }
  if let Some(duration)=passive_seconds(next_kind){
   tx.execute(&self.set_activity,&[&room,&next_card,&next_kind])?;
   tx.execute(&self.activate,&[&room,&(now+duration*1_000_000)])?;
   return Ok(Step::Activity)
  }
  tx.execute(&self.clear_activity,&[&room])?;
  if let Some((i,q))=next{
   let lead:i32=c.get(7);
   tx.execute(&self.countdown,&[&room,&i,&q,&(now+i64::from(lead)*1_000_000),&lead])?;
   Ok(Step::RoundIntro)
  }else{
   let payload:Value=tx.query_one(&self.metrics,&[&room,&index,&true])?.get(0);
   tx.execute(&self.final_save,&[&room,&payload])?;
   tx.execute(&self.finish,&[&room])?;
   Ok(Step::Finished)
  }
 }
}
