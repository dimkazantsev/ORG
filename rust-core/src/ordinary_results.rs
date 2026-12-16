//! Ordinary-only timeline boundaries and immutable score summaries.
//! All writes share the room lock used by the answer and host paths.
//! This stand has no frozen run timing data; never invent speed statistics.
use crate::{geo_pg_stand::Error, ordinary_clock::{basic, Step}};
use postgres::{Client, Statement, Transaction};
use serde_json::{json, Value};

const CARD: &str = r#"
SELECT c.card,c.first_index,c.last_index,c.stats_seconds,d.total,
 n.kind,n.first_index,n.lead_seconds,n.card,
 EXISTS(SELECT FROM qwiz_round_stand.ordinary_round_results rr WHERE rr.room=c.room AND rr.card=c.card)
FROM qwiz_round_stand.ordinary_cards c
JOIN qwiz_round_stand.rewind_rooms w ON w.room=c.room AND w.external_effects_absent
JOIN qwiz_round_stand.display d ON d.room=c.room
JOIN qwiz_round_stand.rewind_questions q ON q.room=c.room AND q.question_index=$2
JOIN qwiz_round_stand.ordinary_cards n ON n.room=c.room AND n.card=c.card+1
WHERE c.room=$1::text::uuid AND c.kind='round' AND c.last_index=$2
 AND q.question=$3 AND q.question->'round_index'=to_jsonb(c.card)
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.players p WHERE p.room=c.room
  AND (p.cut_seconds<>0 OR p.blind_indices IS NOT NULL))
FOR SHARE OF c,n,w,d,q
"#;
const QUESTION: &str = r#"
SELECT q.question FROM qwiz_round_stand.rewind_questions q
WHERE q.room=$1::text::uuid AND q.question_index=$2
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE a.room=q.room AND a.question_index=q.question_index)
FOR SHARE OF q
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
 card:Statement,question:Statement,players:Statement,teams:Statement,
 round_save:Statement,final_save:Statement,stats:Statement,countdown:Statement,finish:Statement,
}
impl Boundary {
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   card:db.prepare(CARD)?,question:db.prepare(QUESTION)?,players:db.prepare(PLAYERS)?,teams:db.prepare(TEAMS)?,
   round_save:db.prepare("INSERT INTO qwiz_round_stand.ordinary_round_results VALUES($1::text::uuid,$2,$3)")?,
   final_save:db.prepare("INSERT INTO qwiz_round_stand.ordinary_final_results VALUES($1::text::uuid,$2)")?,
   stats:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='intermission',paused=false,deadline_us=$2 WHERE id=$1::text::uuid")?,
   countdown:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='countdown',paused=false,question_index=$2,question=$3,generation=gen_random_uuid()::text,deadline_us=$4,countdown_seconds=$5 WHERE id=$1::text::uuid")?,
   finish:db.prepare("UPDATE qwiz_round_stand.rooms SET phase='finished',paused=false,deadline_us=NULL WHERE id=$1::text::uuid")?,
  })
 }
 fn summary(&self,tx:&mut Transaction<'_>,room:&str,first:i32,last:i32,finale:bool)->Result<Value,Error>{
  let players=tx.query(&self.players,&[&room,&first,&last])?;
  let teams=tx.query(&self.teams,&[&room])?;
  let mut by_team=std::collections::HashMap::<i64,(i64,i64,i64,i64)>::new();
  let mut people=Vec::with_capacity(players.len());
  for p in players {
   let (score,answers,correct):(i64,i64,i64)=(p.get(6),p.get(7),p.get(8));
   let t=by_team.entry(p.get(1)).or_default();
   t.0+=score;t.1+=answers;t.2+=correct;t.3+=1;
   let value=if finale{
    json!({"nickname":p.get::<_,&str>(3),"score":score,"answers":answers,"correct":correct,"latest_seconds":null})
   }else{
    json!({"id":p.get::<_,&str>(2),"nickname":p.get::<_,&str>(3),"team_id":p.get::<_,&str>(4),"team_name":p.get::<_,&str>(5),"score":score,"metric":null,"answers":answers,"correct":correct})
   };
   people.push((score,value));
  }
  // Stable score sorting preserves SQL name order for round results.
  people.sort_by_key(|p|std::cmp::Reverse(p.0));
  let mut people:Vec<_>=people.into_iter().map(|(_,p)|p).collect();
  let mut groups=Vec::with_capacity(teams.len());
  for t in teams {
   let (score,answers,correct,members)=by_team.get(&t.get::<_,i64>(0)).copied().unwrap_or_default();
   let total=i64::from(t.get::<_,i32>(4));
   let position:i32=t.get(3);
   let value=if finale{
    json!({"id":t.get::<_,&str>(1),"name":t.get::<_,&str>(2),"position":position,"score":total,"members":members,"answered":answers,"correct":correct,"mean_seconds":null,"speed_delta":null})
   }else{
    json!({"id":t.get::<_,&str>(1),"name":t.get::<_,&str>(2),"score":score,"metric":null,"total_score":total,"answers":answers,"correct":correct})
   };
   groups.push((if finale{total}else{score},if finale{position}else{0},value));
  }
  groups.sort_by_key(|(s,pos,_)|(std::cmp::Reverse(*s),*pos));
  let mut groups:Vec<_>=groups.into_iter().map(|(_,_,t)|t).collect();
  if finale {
   for (i,t) in groups.iter_mut().enumerate(){t["rank"]=json!(i+1);}
   for (i,p) in people.iter_mut().enumerate(){p["position"]=json!(i+1);}
   Ok(json!({"teams":groups,"players":people,"question_stats":[]}))
  }else{
   Ok(json!({"mode":"","team_unit":"баллы за вопросы","player_unit":"баллы за вопросы","metric_unit":null,"teams":groups,"players":people,"reward":null}))
  }
 }
 pub(crate) fn apply(&self,tx:&mut Transaction<'_>,room:&str,phase:&str,index:i32,q:&Value,now:i64)->Result<Step,Error>{
  if !matches!(phase,"result"|"intermission"){return Ok(Step::Parked)}
  let Some(c)=tx.query_opt(&self.card,&[&room,&index,q])? else{return Ok(Step::Parked)};
  let card:i32=c.get(0);let first:i32=c.get(1);let total:i32=c.get(4);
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
  }else if next_kind=="finale"&&index.checked_add(1)==Some(total){None}
  else{return Ok(Step::Parked)};
  if (phase=="intermission") != c.get::<_,bool>(9){return Ok(Step::Parked)}
  if phase=="result"{
   let duration:i32=c.get(3);
   let payload=self.summary(tx,room,first,index,false)?;
   tx.execute(&self.round_save,&[&room,&card,&payload])?;
   tx.execute(&self.stats,&[&room,&(now+i64::from(duration)*1_000_000)])?;
   return Ok(Step::RoundStats)
  }
  if let Some((i,q))=next{
   let lead:i32=c.get(7);
   tx.execute(&self.countdown,&[&room,&i,&q,&(now+i64::from(lead)*1_000_000),&lead])?;
   Ok(Step::RoundIntro)
  }else{
   let payload=self.summary(tx,room,0,index,true)?;
   tx.execute(&self.final_save,&[&room,&payload])?;
   tx.execute(&self.finish,&[&room])?;
   Ok(Step::Finished)
  }
 }
}
