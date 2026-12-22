//! Prepared Captain Duel timeline. Caller owns the room lock.
use crate::{geo_pg_stand::Error,ordinary_clock::Step,minigame::{self,Mode,TeamScore,RankInput}};
use serde_json::{json,Value};
use postgres::{Client,Statement,Transaction};

pub(crate) struct Lifecycle{admit:Statement,run:Statement,open:Statement,boards:Statement,deadline:Statement,members:Statement,rank:Statement,settle:Statement,score:Statement,award:Statement,summary:Statement,bonus:crate::bonus_pg_stand::Resolve}
impl Lifecycle{
 pub(crate) fn attach(db:&mut Client)->Result<Self,Error>{
  Ok(Self{
   admit:db.prepare(r#"SELECT EXISTS(SELECT FROM qwiz_round_stand.captain_config c
    WHERE c.room=$1::text::uuid AND c.card=$2
    AND (SELECT count(*) FROM qwiz_round_stand.ordinary_cards o WHERE o.room=c.room AND o.kind='captain')=1
    AND NOT EXISTS(SELECT FROM qwiz_round_stand.captain_runs b WHERE b.room=c.room))"#)?,
   run:db.prepare("SELECT b.started_us,b.duration_seconds,b.rating_points,b.bonus_gap,b.bonus_min_points,b.bonus_vote_seconds,b.awarded_us,b.winner,b.ranking,b.bonus_pending FROM qwiz_round_stand.captain_runs b JOIN qwiz_round_stand.rooms r ON (r.id,r.generation)=(b.room,b.generation) WHERE b.room=$1::text::uuid AND b.card=$2 FOR UPDATE OF b")?,
   open:db.prepare(r#"INSERT INTO qwiz_round_stand.captain_runs(room,card,generation,started_us,duration_seconds,rating_points,bonus_gap,bonus_min_points,bonus_vote_seconds)
    SELECT c.room,c.card,r.generation,$3,c.duration_seconds,c.rating_points,c.bonus_gap,c.bonus_min_points,c.bonus_vote_seconds FROM qwiz_round_stand.captain_config c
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
     WHERE p.room=$1::text::uuid AND p.eligible AND NOT qwiz_round_stand.roulette_skipped(p.room,p.id,$2)
    )
    INSERT INTO qwiz_round_stand.captain_boards(room,card,team,player,deck)
    SELECT $1::text::uuid,$2,r.team,r.id,array_agg(i/2 ORDER BY random())
    FROM roster r CROSS JOIN generate_series(0,11) i WHERE r.place=1 GROUP BY r.team,r.id
   "#)?,
   deadline:db.prepare("UPDATE qwiz_round_stand.rooms SET deadline_us=$2 WHERE id=$1::text::uuid")?,
   members:db.prepare("INSERT INTO qwiz_round_stand.captain_members(room,card,player,team) SELECT room,$2,id,team FROM qwiz_round_stand.players WHERE room=$1::text::uuid AND eligible AND NOT qwiz_round_stand.roulette_skipped(room,id,$2)")?,
   rank:db.prepare(r#"
    SELECT d.id,d.public_id::text,d.name,d.position,m.player,
     coalesce(bit_count(m.matched::bit(12))::int/2,0),coalesce(m.moves,0),m.completed_us,
     (SELECT count(*)::int FROM qwiz_round_stand.captain_members p WHERE (p.room,p.card,p.team)=(d.room,$2,d.id))
    FROM qwiz_round_stand.team_display d LEFT JOIN qwiz_round_stand.captain_boards m ON (m.room,m.card,m.team)=(d.room,$2,d.id)
    WHERE d.room=$1::text::uuid ORDER BY d.position
   "#)?,
   settle:db.prepare("UPDATE qwiz_round_stand.captain_runs SET awarded_us=$3,winner=$4,ranking=$5,bonus_pending=$6 WHERE room=$1::text::uuid AND card=$2 AND awarded_us IS NULL")?,
   score:db.prepare("UPDATE qwiz_round_stand.teams SET score=score+$3 WHERE room=$1::text::uuid AND id=$2")?,
   award:db.prepare(r#"
    WITH inserted AS(
     INSERT INTO qwiz_round_stand.captain_awards(room,card,team,code,title,credits)
     SELECT $1::text::uuid,$2,x.team,x.code,x.title,x.credits
     FROM jsonb_to_recordset($3::jsonb) AS x(team bigint,code text,title text,credits int)
     RETURNING team,credits
    ), totals AS(SELECT team,sum(credits)::int credits FROM inserted GROUP BY team)
    INSERT INTO qwiz_round_stand.rewind_wallets AS w(room,team,credits)
    SELECT $1::text::uuid,team,least(1000,credits) FROM totals
    ON CONFLICT(room,team) DO UPDATE SET credits=least(1000,w.credits+excluded.credits)
   "#)?,
   summary:db.prepare(r#"
UPDATE qwiz_round_stand.captain_runs b SET round_results=jsonb_build_object(
 'mode','captain','team_unit','баллы рейтинга','player_unit','баллы за вопросы','metric_unit','результат мэмори',
 'teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.public_id,'name',d.name,
  'score',CASE WHEN d.id=b.winner THEN b.rating_points ELSE 0 END,'metric',x.v->'points',
  'total_score',t.score,'answers',0,'correct',0) ORDER BY x.pos)
  FROM jsonb_array_elements(b.ranking) WITH ORDINALITY x(v,pos)
  JOIN qwiz_round_stand.team_display d ON d.room=b.room AND d.public_id::text=x.v->>'id'
  JOIN qwiz_round_stand.teams t ON (t.room,t.id)=(d.room,d.id)),'[]'::jsonb),
 'players',coalesce((SELECT jsonb_agg(jsonb_build_object('id',pd.public_id,'nickname',pd.nickname,
  'team_id',td.public_id,'team_name',td.name,'score',0,'metric',
  CASE WHEN cb.player=m.player THEN coalesce((SELECT (x->>'points')::numeric FROM jsonb_array_elements(b.ranking) x WHERE x->>'id'=td.public_id::text),0) ELSE 0 END,
  'answers',0,'correct',0) ORDER BY
  CASE WHEN cb.player=m.player THEN coalesce((SELECT (x->>'points')::numeric FROM jsonb_array_elements(b.ranking) x WHERE x->>'id'=td.public_id::text),0) ELSE 0 END DESC,pd.nickname)
 FROM qwiz_round_stand.captain_members m
 JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(m.room,m.player)
 JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(m.room,m.team)
 LEFT JOIN qwiz_round_stand.captain_boards cb ON (cb.room,cb.card,cb.team)=(m.room,m.card,m.team)
 WHERE (m.room,m.card)=(b.room,b.card)),'[]'::jsonb),
 'reward',NULL)
 WHERE b.room=$1::text::uuid AND b.card=$2 AND b.awarded_us IS NOT NULL AND b.round_results IS NULL
"#)?,
   bonus:crate::bonus_pg_stand::Resolve::attach(db)?,
  })
 }
 pub(crate) fn admit(&self,tx:&mut Transaction<'_>,room:&str,card:i32)->Result<bool,Error>{
  Ok(tx.query_one(&self.admit,&[&room,&card])?.get(0))
 }
 pub(crate) fn advance(&self,tx:&mut Transaction<'_>,room:&str,card:i32,now:i64,manual_next:bool)->Result<Option<Step>,Error>{
  if let Some(run)=tx.query_opt(&self.run,&[&room,&card])?{
   if let Some(awarded)=run.get::<_,Option<i64>>(6){
    if !run.get::<_,bool>(9){return Ok(None)}
    let winner=run.get::<_,Option<i64>>(7).ok_or(Error::Conflict)?;
    if !self.bonus.resolve_with_policy(tx,room,card,now,awarded,run.get(5),winner,&run.get::<_,Value>(8),manual_next)?{return Ok(Some(Step::Parked))}
    if manual_next{return Ok(None)}
    tx.execute(&self.deadline,&[&room,&now.checked_add(7_000_000).ok_or(Error::InvalidInput)?])?;
    return Ok(Some(Step::Activity))
   }
   let start:i64=run.get(0);
   let end=start.checked_add(i64::from(run.get::<_,i32>(1))*1_000_000).ok_or(Error::InvalidInput)?;
   let rows=tx.query(&self.rank,&[&room,&card])?;
   let all=rows.iter().filter(|r|r.get::<_,Option<i64>>(4).is_some()).all(|r|r.get::<_,Option<i64>>(7).is_some())
    &&rows.iter().any(|r|r.get::<_,Option<i64>>(4).is_some());
   if now<end&&!all{return Ok(Some(Step::Parked))}
   let mut scores=Vec::with_capacity(rows.len());
   for (i,r) in rows.iter().enumerate(){
    let pairs=u8::try_from(r.get::<_,i32>(5)).map_err(|_|Error::LegacyDeck)?;
    let elapsed=r.get::<_,Option<i64>>(7).map(|at|at.saturating_sub(start).max(0));
    scores.push(TeamScore{team:u32::try_from(i).map_err(|_|Error::InvalidInput)?,
     position:u32::try_from(r.get::<_,i32>(3)).map_err(|_|Error::InvalidInput)?,
     score:minigame::captain_score(pairs,elapsed),moves:u32::try_from(r.get::<_,i32>(6)).map_err(|_|Error::LegacyDeck)?,
     support:0,roster:u32::try_from(r.get::<_,i32>(8)).map_err(|_|Error::LegacyDeck)?});
   }
   let ranked=minigame::rank_teams(Mode::Captain,false,&scores);
   let winner=ranked.first().filter(|p|p.points_tenths>0);
   let winner_id=winner.map(|p|rows[p.team as usize].get::<_,i64>(0));
   let eligible=winner.map(|p|RankInput{points_tenths:p.points_tenths,active:u32::from(scores[p.team as usize].moves>0),members:scores[p.team as usize].roster});
   let pending=minigame::bonus_eligible(Mode::Captain,true,eligible,ranked.get(1).map(|p|p.points_tenths),None,Some(run.get(3)),Some(run.get(4)));
   let mut awards=Vec::new();let mut public=Vec::new();
   for p in &ranked{
    let r=&rows[p.team as usize];let team:i64=r.get(0);let active=u32::from(scores[p.team as usize].moves>0);
    public.push(json!({"id":r.get::<_,&str>(1),"name":r.get::<_,&str>(2),"points":p.points_tenths as f64/10.0,"place":p.place,"active":active,"members":scores[p.team as usize].roster,"taps":0}));
    if Some(team)==winner_id{awards.push(json!({"team":team,"code":"captain_win","title":"Мастера памяти","credits":15}));}
    if active>0{awards.push(json!({"team":team,"code":"participant","title":"Команда в деле","credits":5}));}
   }
   if tx.execute(&self.settle,&[&room,&card,&now,&winner_id,&json!(public),&pending])?!=1{return Err(Error::Conflict)}
   if let Some(team)=winner_id{if tx.execute(&self.score,&[&room,&team,&run.get::<_,i32>(2)])?!=1{return Err(Error::Conflict)}}
   tx.execute(&self.award,&[&room,&card,&json!(awards)])?;
   if tx.execute(&self.summary,&[&room,&card])?!=1{return Err(Error::Conflict)}
   let delay=if pending{i64::from(run.get::<_,i32>(5))*1_000_000}else{7_000_000};
   tx.execute(&self.deadline,&[&room,&now.checked_add(delay).ok_or(Error::InvalidInput)?])?;
   return Ok(Some(Step::Activity))
  }
  if !self.admit(tx,room,card)?{return Ok(Some(Step::Parked))}
  let Some(row)=tx.query_opt(&self.open,&[&room,&card,&now])? else{return Ok(Some(Step::Parked))};
  let members=tx.execute(&self.members,&[&room,&card])?;
  let boards=tx.execute(&self.boards,&[&room,&card])?;
  if members>0&&boards==0{return Err(Error::LegacyDeck)}
  let end=now.checked_add(i64::from(row.get::<_,i32>(0))*1_000_000).ok_or(Error::InvalidInput)?;
  tx.execute(&self.deadline,&[&room,&end])?;
  Ok(Some(Step::Activity))
 }
}
