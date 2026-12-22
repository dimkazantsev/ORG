//! Durable voting shared by admitted native mini-game cards. Room lock is the
//! write authority; vote snapshots are read-only and contain no private keys.
use crate::{geo_pg_stand::Error, minigame::{Choice,Strategy,VoteStage}};
use postgres::{Client,Statement,Transaction};
use serde_json::{json,Value};

pub(crate) struct Tally{members:i64,support:i64,sabotage:i64,options:i64,counts:Value}
impl Tally{
 pub(crate) fn from_counts(members:i64,counts:Value)->Option<Self>{
  let mut t=Self{members,support:0,sabotage:0,options:0,counts};
  for (key,value) in t.counts.as_object()?{
   let n=value.as_i64().filter(|n|(0..=members).contains(n))?;
   match choice(key)?{Choice::Support=>t.support=n,Choice::Sabotage=>t.sabotage=n,_=>t.options=t.options.checked_add(n)?}
  }
  (t.support.saturating_add(t.sabotage)<=members&&t.options<=members).then_some(t)
 }
 pub(crate) fn accepts(&self,stage:VoteStage,selected:Choice,rival:bool)->bool{
  match (stage,self.strategy()){
   (VoteStage::Strategy,_)=>selected==Choice::Support||(selected==Choice::Sabotage&&rival),
   (VoteStage::Option,Some(Strategy::Support))=>matches!(selected,Choice::Headstart|Choice::Teamwork|Choice::Momentum),
   (VoteStage::Option,Some(Strategy::Sabotage))=>matches!(selected,Choice::TimeFog|Choice::BlindZone|Choice::ResourceIntercept),
   _=>false,
  }
 }
 pub(crate) fn counts_for(&self,stage:VoteStage)->Value{
  Value::Object(self.counts.as_object().into_iter().flatten().filter(|(k,_)|
   (stage==VoteStage::Strategy)==matches!(k.as_str(),"support"|"sabotage")).map(|(k,v)|(k.clone(),v.clone())).collect())
 }

 pub(crate) fn strategy(&self)->Option<Strategy>{if self.support>self.members/2{Some(Strategy::Support)}else if self.sabotage>self.members/2{Some(Strategy::Sabotage)}else{None}}
 pub(crate) fn stage(&self,elapsed:i64,window:i64)->VoteStage{
  if elapsed>=first(window)||(self.strategy().is_some()&&self.members>0&&self.support+self.sabotage==self.members){VoteStage::Option}else{VoteStage::Strategy}
 }
 pub(crate) fn complete(&self,elapsed:i64,window:i64)->bool{
  self.members==0||if self.strategy().is_none(){self.support+self.sabotage==self.members}else{self.options==self.members&&(self.support+self.sabotage==self.members||elapsed>=first(window))}
 }
 pub(crate) fn effect(&self)->Option<&'static str>{
  let choices=match self.strategy()?{Strategy::Support=>["headstart","teamwork","momentum"],Strategy::Sabotage=>["time_fog","blind_zone","resource_intercept"]};
  choices.into_iter().find(|c|self.counts[*c].as_i64().unwrap_or(0)>self.members/2)
 }
}
fn first(window:i64)->i64{((window/1_000_000*46+99)/100)*1_000_000}
pub(crate) fn stage_name(stage:VoteStage)->&'static str{match stage{VoteStage::Strategy=>"strategy",VoteStage::Option=>"option"}}
pub(crate) fn strategy_name(strategy:Strategy)->&'static str{match strategy{Strategy::Support=>"support",Strategy::Sabotage=>"sabotage"}}
pub(crate) fn choice(s:&str)->Option<Choice>{Some(match s{"support"=>Choice::Support,"sabotage"=>Choice::Sabotage,"headstart"=>Choice::Headstart,"teamwork"=>Choice::Teamwork,"momentum"=>Choice::Momentum,"time_fog"=>Choice::TimeFog,"blind_zone"=>Choice::BlindZone,"resource_intercept"=>Choice::ResourceIntercept,_=>return None})}
const TALLY:&str=r#"
WITH electorate AS MATERIALIZED (
 SELECT m.player FROM qwiz_round_stand.bonus_members m JOIN qwiz_round_stand.bonus_runs s USING(room,card)
 WHERE m.room=$1::text::uuid AND m.card=$2 AND m.team=s.winner
), counts AS (
 SELECT b.choice,count(*) n FROM qwiz_round_stand.secret_ballots b JOIN electorate e USING(player)
 WHERE b.room=$1::text::uuid AND b.card=$2 GROUP BY b.choice
)
SELECT (SELECT count(*) FROM electorate),
 coalesce(sum(n) FILTER(WHERE choice='support'),0)::bigint,
 coalesce(sum(n) FILTER(WHERE choice='sabotage'),0)::bigint,
 coalesce(sum(n) FILTER(WHERE choice NOT IN ('support','sabotage')),0)::bigint,
 coalesce(jsonb_object_agg(choice,n),'{}'::jsonb) FROM counts
"#;
fn tally(db:&mut impl postgres::GenericClient,stmt:&Statement,room:&str,card:i32)->Result<Tally,Error>{
 let r=db.query_one(stmt,&[&room,&card])?;
 Ok(Tally{members:r.get(0),support:r.get(1),sabotage:r.get(2),options:r.get(3),counts:r.get(4)})
}
pub(crate) struct Resolve{tally:Statement,target:Statement,save:Statement,clear:Statement,clear_blitz:Statement,clear_captain:Statement}
impl Resolve{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{Ok(Self{
  tally:db.prepare(TALLY)?,
  target:db.prepare("SELECT c.card FROM qwiz_round_stand.ordinary_cards c WHERE c.room=$1::text::uuid AND c.card>$2 AND c.kind='round' ORDER BY c.card LIMIT 1")?,
  save:db.prepare("INSERT INTO qwiz_round_stand.secret_boost_decisions(room,card,choice,target_team,target_round) VALUES($1::text::uuid,$2,$3,$4,$5)")?,
  clear:db.prepare("UPDATE qwiz_round_stand.secret_runs SET bonus_pending=false WHERE room=$1::text::uuid AND card=$2 AND bonus_pending")?,
  clear_blitz:db.prepare("UPDATE qwiz_round_stand.blitz_runs SET bonus_pending=false WHERE room=$1::text::uuid AND card=$2 AND bonus_pending")?,
  clear_captain:db.prepare("UPDATE qwiz_round_stand.captain_runs SET bonus_pending=false WHERE room=$1::text::uuid AND card=$2 AND bonus_pending")?,
 })}
 // Returns true only once the decision can be recorded. Unsupported penalties
 // are persisted, but their target-round entry must park until supported.
 pub(crate) fn resolve(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,start:i64,seconds:i32,winner:i64,ranking:&Value)->Result<bool,Error>{
  self.resolve_with_policy(tx,room,card,now,start,seconds,winner,ranking,false)
 }
 pub(crate) fn resolve_with_policy(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,start:i64,seconds:i32,winner:i64,ranking:&Value,manual_next:bool)->Result<bool,Error>{
  let window=i64::from(seconds)*1_000_000;let elapsed=now.saturating_sub(start);
  let t=tally(tx,&self.tally,room,card)?;
  if !manual_next&&elapsed<window&&!t.complete(elapsed,window){
   // Keep the shared worker asleep until the real full-window deadline.
   return Ok(false)
  }
  let target_round:Option<i32>=tx.query_opt(&self.target,&[&room,&card])?.map(|r|r.get(0));
  let mut effect=t.effect().filter(|_|target_round.is_some());
  let mut recipient=Some(winner);
  if t.strategy()==Some(Strategy::Sabotage){
   // Ranking stores public IDs; resolve the runner-up within this room only.
   recipient=tx.query_opt(r#"SELECT d.id FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS x(v,pos)
    JOIN qwiz_round_stand.team_display d ON d.room=$1::text::uuid AND d.public_id::text=x.v->>'id'
    WHERE d.id<>$3 ORDER BY x.pos LIMIT 1"#,&[&room,ranking,&winner])?.map(|r|r.get(0));
  }
  if recipient.is_none(){effect=None;}
  tx.execute(&self.save,&[&room,&card,&effect,&recipient.filter(|_|effect.is_some()),&target_round.filter(|_|effect.is_some())])?;
  if tx.execute(&self.clear,&[&room,&card])?+tx.execute(&self.clear_blitz,&[&room,&card])?+tx.execute(&self.clear_captain,&[&room,&card])?!=1{return Err(Error::Conflict)}
  Ok(true)
 }
}
#[cfg(feature="http-stand")]
pub(crate) struct Rpc{lock:Statement,authority:Statement,tally:Statement,save:Statement,expire:Statement,view:Statement}
#[cfg(feature="http-stand")]
impl Rpc{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{Ok(Self{
  lock:db.prepare("SELECT id::text FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid FOR UPDATE")?,
  authority:db.prepare(r#"
WITH wall AS MATERIALIZED(SELECT clock_timestamp() at)
SELECT r.phase,r.paused,s.card,s.awarded_us,s.bonus_vote_seconds,m.player,
 EXISTS(SELECT FROM qwiz_round_stand.teams t WHERE t.room=r.id AND t.id<>s.winner),
 (extract(epoch FROM w.at)*1000000)::bigint
FROM qwiz_round_stand.rooms r JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id
JOIN qwiz_round_stand.bonus_runs s ON (s.room,s.card,s.kind)=(a.room,a.card,a.kind) AND s.bonus_pending
JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=$2
JOIN qwiz_round_stand.bonus_members m ON (m.room,m.card,m.player)=(s.room,s.card,x.player) AND m.team=s.winner
JOIN qwiz_geo_stand.auth_sessions u ON u.id=$1 AND u.user_id=$2
CROSS JOIN wall w
WHERE r.id=$4::text::uuid AND (u.not_after IS NULL OR u.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
 AND (s.kind='secret' OR (s.kind='blitz' AND EXISTS(SELECT FROM qwiz_round_stand.blitz_runs b WHERE (b.room,b.card,b.generation)=(s.room,s.card,r.generation))) OR (s.kind='captain' AND EXISTS(SELECT FROM qwiz_round_stand.captain_runs b WHERE (b.room,b.card,b.generation)=(s.room,s.card,r.generation))))
FOR SHARE OF x,u
"#)?,
  tally:db.prepare(TALLY)?,
  save:db.prepare("INSERT INTO qwiz_round_stand.secret_ballots VALUES($1::text::uuid,$2,$3,$4,$5) ON CONFLICT(room,card,player,phase) DO UPDATE SET choice=excluded.choice")?,
  expire:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
  view:db.prepare(r#"
WITH wall AS MATERIALIZED (SELECT clock_timestamp() at),
scope AS MATERIALIZED (
 SELECT r.id,s.card,s.awarded_us AS start_us,s.bonus_vote_seconds AS seconds,s.ranking,
 t.public_id::text AS winner_team,m.player AS viewer_player,s.winner,
 (extract(epoch FROM w.at)*1000000)::bigint AS now_us
 FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id
 JOIN qwiz_round_stand.bonus_runs s ON (s.room,s.card,s.kind)=(a.room,a.card,a.kind) AND s.bonus_pending
 JOIN qwiz_round_stand.team_display t ON (t.room,t.id)=(s.room,s.winner)
 CROSS JOIN wall w
 LEFT JOIN qwiz_geo_stand.auth_sessions u ON u.id=$2 AND u.user_id=$3 AND (u.not_after IS NULL OR u.not_after>w.at) AND w.at<to_timestamp($4::bigint::double precision)
 LEFT JOIN qwiz_geo_stand.host_admins h ON h.user_id=u.user_id
 LEFT JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=u.user_id
 LEFT JOIN qwiz_round_stand.bonus_members m ON (m.room,m.card,m.player)=(s.room,s.card,x.player) AND m.team=s.winner
 WHERE d.code=$1 AND r.phase='intermission'
 AND (s.kind='secret' OR (s.kind='blitz' AND EXISTS(SELECT FROM qwiz_round_stand.blitz_runs b WHERE (b.room,b.card,b.generation)=(s.room,s.card,r.generation))) OR (s.kind='captain' AND EXISTS(SELECT FROM qwiz_round_stand.captain_runs b WHERE (b.room,b.card,b.generation)=(s.room,s.card,r.generation))))
 AND (($5::bool AND d.show_projector) OR (NOT $5 AND u.id IS NOT NULL
 AND (x.player IS NOT NULL OR (u.user_id=d.owner_id AND h.user_id IS NOT NULL))))
), electorate AS MATERIALIZED (
 SELECT m.room,m.card,m.player FROM scope s JOIN qwiz_round_stand.bonus_members m
 ON (m.room,m.card,m.team)=(s.id,s.card,s.winner)
), ballots AS MATERIALIZED (
 SELECT b.player,b.phase,b.choice FROM qwiz_round_stand.secret_ballots b JOIN electorate e USING(room,card,player)
), counts AS (
 SELECT choice,count(*) n FROM ballots GROUP BY choice
), totals AS (
 SELECT (SELECT count(*) FROM electorate) members,
 coalesce(sum(n) FILTER(WHERE choice='support'),0)::bigint AS support,
 coalesce(sum(n) FILTER(WHERE choice='sabotage'),0)::bigint AS sabotage,
 coalesce(sum(n) FILTER(WHERE choice NOT IN ('support','sabotage')),0)::bigint AS options,
 coalesce(jsonb_object_agg(choice,n),'{}'::jsonb) AS choices FROM counts
)
SELECT s.start_us,s.seconds,s.ranking,s.winner_team,s.viewer_player,s.now_us,
 t.members,t.support,t.sabotage,t.options,t.choices,
 (SELECT choice FROM ballots WHERE player=s.viewer_player AND phase='strategy'),
 (SELECT choice FROM ballots WHERE player=s.viewer_player AND phase='option'),
 to_jsonb(to_timestamp((s.start_us+((s.seconds::bigint*46+99)/100)*1000000)::double precision/1000000)),
 to_jsonb(to_timestamp((s.start_us+s.seconds::bigint*1000000)::double precision/1000000))
FROM scope s CROSS JOIN totals t
"#)?,
 })}
 pub(crate) fn vote(&self,db:&mut Client,who:crate::ordinary_view::Viewer<'_>,room:&str,raw:&str)->Result<Value,Error>{
  let selected=choice(raw).ok_or(Error::InvalidInput)?;
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let mut tx=db.transaction()?;
  tx.query_opt(&self.lock,&[&room])?.ok_or(Error::Denied)?;
  let r=tx.query_opt(&self.authority,&[&who.sid,&who.sub,&expiry,&room])?.ok_or(Error::Denied)?;
  let card:i32=r.get(2);let start:i64=r.get(3);let window=i64::from(r.get::<_,i32>(4))*1_000_000;let player:i64=r.get(5);let now:i64=r.get(7);
  let elapsed=now.saturating_sub(start);
  if r.get::<_,&str>(0)!="intermission"||r.get::<_,bool>(1)||elapsed<0||elapsed>=window{return Err(Error::Conflict)}
  let t=tally(&mut tx,&self.tally,room,card)?;
  if t.complete(elapsed,window){return Err(Error::Conflict)}
  let stage=t.stage(elapsed,window);
  if !t.accepts(stage,selected,r.get::<_,bool>(6)){return Err(Error::InvalidInput)}
  tx.execute(&self.save,&[&room,&card,&player,&stage_name(stage),&raw])?;
  if tally(&mut tx,&self.tally,room,card)?.complete(elapsed,window){tx.execute(&self.expire,&[&room,&now])?;}
  tx.commit()?;Ok(json!({"ok":true,"stage":stage_name(stage),"choice":raw}))
 }
 // The snapshot independently verifies room access, so a revoked session
 // cannot expose a ballot between the arcade read and this query.
 pub(crate) fn view(&self,db:&mut Client,code:&str,viewer:Option<&crate::ordinary_view::Viewer<'_>>)->Result<Value,Error>{
  let sid=viewer.map(|v|v.sid);let sub=viewer.map(|v|v.sub);let expiry=viewer.and_then(|v|i64::try_from(v.expiry).ok());
  let public=viewer.is_none();
  let Some(r)=db.query_opt(&self.view,&[&code,&sid,&sub,&expiry,&public])?else{return Ok(Value::Null)};
  let start:i64=r.get(0);let seconds:i32=r.get(1);let window=i64::from(seconds)*1_000_000;let elapsed=r.get::<_,i64>(5)-start;
  if elapsed<0||elapsed>=window{return Ok(Value::Null)}
  let t=Tally{members:r.get(6),support:r.get(7),sabotage:r.get(8),options:r.get(9),counts:r.get(10)};
  let stage=t.stage(elapsed,window);let player:Option<i64>=r.get(4);
  let picked:Option<String>=r.get(if stage==VoteStage::Strategy{11}else{12});
  let counts:serde_json::Map<String,Value>=t.counts.as_object().into_iter().flatten().filter(|(k,_)|(stage==VoteStage::Strategy)==matches!(k.as_str(),"support"|"sabotage")).map(|(k,v)|(k.clone(),v.clone())).collect();
  let rank:Value=r.get(2);
  let full_end:Value=r.get(14);
  let stage_end:Value=if stage==VoteStage::Strategy{r.get(13)}else{full_end.clone()};
  Ok(json!({"winner_team":r.get::<_,&str>(3),"team_members":t.members,"counts":counts,"my_choice":picked,"stage":stage_name(stage),
   "strategy":t.strategy().map(strategy_name),"target_name":rank.as_array().and_then(|a|a.iter().find(|v|v["id"].as_str()!=Some(r.get::<_,&str>(3)))).and_then(|v|v["name"].as_str()),
   "can_vote":player.is_some()&&(stage==VoteStage::Strategy||t.strategy().is_some())&&!t.complete(elapsed,window),
   "open":true,"auto_vote_seconds":seconds,"vote_ends_at":stage_end,"full_vote_ends_at":full_end}))
 }
}

pub(crate) struct Apply{pending:Statement,teams:Statement,score:Statement,mark:Statement,mark_timed:Statement,active:Statement,deck:Statement,projection:Statement}
impl Apply{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{Ok(Self{
  pending:db.prepare("SELECT d.card,d.choice,d.target_team,s.winner FROM qwiz_round_stand.secret_boost_decisions d JOIN qwiz_round_stand.bonus_runs s USING(room,card) WHERE d.room=$1::text::uuid AND d.target_round=$2 AND NOT d.applied ORDER BY d.card FOR UPDATE OF d")?,
  teams:db.prepare("SELECT t.id,t.score,(SELECT count(*) FROM qwiz_round_stand.players p WHERE p.room=t.room AND p.team=t.id) FROM qwiz_round_stand.teams t WHERE t.room=$1::text::uuid AND t.id=ANY($2::bigint[]) ORDER BY t.id FOR UPDATE OF t")?,
  score:db.prepare("UPDATE qwiz_round_stand.teams SET score=$3 WHERE room=$1::text::uuid AND id=$2")?,
  mark:db.prepare("UPDATE qwiz_round_stand.secret_boost_decisions SET applied=true WHERE room=$1::text::uuid AND card=$2 AND NOT applied")?,
  mark_timed:db.prepare("UPDATE qwiz_round_stand.secret_boost_decisions SET applied=true,first_question=$3,penalty_seed=gen_random_uuid() WHERE room=$1::text::uuid AND card=$2 AND NOT applied")?,
  active:db.prepare("SELECT card,target_team,choice,first_question,penalty_seed::text FROM qwiz_round_stand.secret_boost_decisions WHERE room=$1::text::uuid AND applied AND first_question<=$2 AND (choice='blind_zone' OR (choice='time_fog' AND first_question>=$2-2)) ORDER BY card")?,
  deck:db.prepare(r#"SELECT question,CASE WHEN $3::bool THEN ARRAY(
   SELECT question_index FROM qwiz_round_stand.rewind_questions
   WHERE room=$1::text::uuid AND question_index<=$2
     AND qwiz_round_stand.blind_eligible(question)
   ORDER BY question_index DESC LIMIT 4
  ) ELSE ARRAY[]::int[] END
  FROM qwiz_round_stand.rewind_questions WHERE room=$1::text::uuid AND question_index=$2"#)?,
  projection:db.prepare("UPDATE qwiz_round_stand.ordinary_run_members SET cut_micros=$4,blind_indices=$5,penalty_remaining=$6 WHERE room=$1::text::uuid AND question_index=$2 AND team=$3")?,
 })}
 pub(crate) fn on_open(&self,tx:&mut Transaction<'_>,room:&str,index:i32,q:&Value)->Result<bool,Error>{
  use crate::effects::{self,Effect,Entry,Team};
  let Some(round)=q["round_index"].as_i64().and_then(|n|i32::try_from(n).ok())else{return Ok(true)};
  let rows=tx.query(&self.pending,&[&room,&round])?;
  for row in rows{
   let card:i32=row.get(0);let raw:&str=row.get(1);let target:i64=row.get(2);let winner:i64=row.get(3);
   let effect=choice(raw).and_then(Effect::from_choice).ok_or(Error::LegacyDeck)?;
   if matches!(effect,Effect::TimeFog|Effect::BlindZone){
    if tx.execute(&self.mark_timed,&[&room,&card,&index])?!=1{return Err(Error::Conflict)}
    continue
   }
   let mut ids=vec![target,winner];ids.sort_unstable();ids.dedup();
   let teams=tx.query(&self.teams,&[&room,&ids])?;
   let get=|id:i64|->Result<Team,Error>{
    let r=teams.iter().find(|r|r.get::<_,i64>(0)==id).ok_or(Error::Conflict)?;
    Ok(Team{id:u128::try_from(id).map_err(|_|Error::InvalidInput)?,score:r.get(1),members:u32::try_from(r.get::<_,i64>(2)).map_err(|_|Error::InvalidInput)?})
   };
   let result=effects::plan(Entry{was_question:false,is_question:true,previous_question:0,question:u32::try_from(index).map_err(|_|Error::InvalidInput)?,current_round:round},round,false,effect,get(target)?,Some(get(winner)?))
    .map_err(|_|Error::InvalidInput)?.ok_or(Error::Conflict)?;
   if let Some(score)=result.target_score{tx.execute(&self.score,&[&room,&target,&score])?;}
   if let Some(score)=result.winner_score{tx.execute(&self.score,&[&room,&winner,&score])?;}
   if tx.execute(&self.mark,&[&room,&card])?!=1{return Err(Error::Conflict)}
  }
  Ok(true)
 }
 /// Project the native penalty onto frozen members. Rewind deletes these
 /// rows and recomputes from the same persisted award and private seed.
 pub(crate) fn project(&self,tx:&mut Transaction<'_>,room:&str,index:i32)->Result<(),Error>{
  use crate::penalty::{at_recent,Applied,Kind,Penalty,Question};
  let rows=tx.query(&self.active,&[&room,&index])?;
  if rows.is_empty(){return Ok(())}
  let question=u32::try_from(index).map_err(|_|Error::InvalidInput)?;
  let needs_blind=rows.iter().any(|r|r.get::<_,&str>(2)=="blind_zone");
  let row=tx.query_opt(&self.deck,&[&room,&index,&needs_blind])?.ok_or(Error::LegacyDeck)?;
  let q:Value=row.get(0);
  let recent:Vec<u32>=row.get::<_,Vec<i32>>(1).into_iter().map(|i|u32::try_from(i).map_err(|_|Error::LegacyDeck)).collect::<Result<_,_>>()?;
  let options=q["options"].as_array().and_then(|a|u32::try_from(a.len()).ok());
  let duration=crate::ordinary_clock::seconds(&q,"duration",30,10,120).ok_or(Error::LegacyDeck)?;
  if !q["flag_memory"].is_null(){return Err(Error::LegacyDeck)}
  let current=Question::from_fields(q["kind"].as_str(),options,Some(duration*1_000_000),None);
  let mut teams=std::collections::BTreeMap::<i64,Vec<Applied>>::new();
  for r in rows{
   let kind=match r.get::<_,&str>(2){
    "time_fog"=>Kind::TimeFog,
    "blind_zone"=>{
     let seed:String=r.get::<_,Option<String>>(4).ok_or(Error::LegacyDeck)?;
     Kind::BlindZone{seed:u128::from_str_radix(seed.replace('-', "").as_str(),16).map_err(|_|Error::LegacyDeck)?}
    }
    _=>return Err(Error::LegacyDeck),
   };
   teams.entry(r.get(1)).or_default().push(Applied{
    card_position:u32::try_from(r.get::<_,i32>(0)).map_err(|_|Error::LegacyDeck)?,
    first_question:u32::try_from(r.get::<_,Option<i32>>(3).ok_or(Error::LegacyDeck)?).map_err(|_|Error::LegacyDeck)?,kind});
  }
  for(team,awards)in teams{
   let Some(p)=at_recent(current,question,&awards,&recent)else{continue};
   let(cut,blind,remaining)=match p{
    Penalty::TimeFog{cut_quarter_micros,remaining}=>(Some(i64::try_from(cut_quarter_micros/4).map_err(|_|Error::InvalidInput)?),None,remaining),
    Penalty::BlindZone{allowed_indices,remaining}=>(None,Some(allowed_indices.into_iter().map(|i|i32::try_from(i).map_err(|_|Error::InvalidInput)).collect::<Result<Vec<_>,_>>()?),remaining),
   };
   tx.execute(&self.projection,&[&room,&index,&team,&cut,&blind,&i32::from(remaining)])?;
  }
  Ok(())
 }
}
