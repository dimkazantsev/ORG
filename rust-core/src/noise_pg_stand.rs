//! Prepared Noise attempt, no production schema writes. Counts only (never raw audio).
use crate::{geo_pg_stand::Error,noise_authority::Window,ordinary_view::Viewer};
use postgres::{Client,Statement};
use serde_json::{json,Value};
const LOCK:&str=r#"
WITH locked AS MATERIALIZED(
 SELECT a.*,r.paused,(d.owner_id=s.user_id AND h.user_id IS NOT NULL) host,s.user_id,s.not_after
 FROM qwiz_round_stand.noise_attempts a JOIN qwiz_round_stand.rooms r ON (r.id,r.generation)=(a.room,a.generation)
 JOIN qwiz_round_stand.ordinary_activity x ON (x.room,x.card)=(a.room,a.card) AND x.kind='noise'
 JOIN qwiz_round_stand.display d ON d.room=r.id
 JOIN qwiz_geo_stand.auth_sessions s ON s.id=$1 AND s.user_id=$2
 LEFT JOIN qwiz_geo_stand.host_admins h ON h.user_id=s.user_id
 WHERE a.id=$4::text::uuid AND r.phase='intermission'
 FOR UPDATE OF r,a FOR SHARE OF x,d,s
), wall AS MATERIALIZED(SELECT clock_timestamp() at FROM locked)
SELECT l.room::text,l.mode,l.seconds,l.started_us,(l.cancelled OR l.settled_us IS NOT NULL),l.hall_source::text,l.paused,l.host,
 (extract(epoch FROM w.at)*1000000)::bigint,(SELECT count(*)::int FROM qwiz_round_stand.noise_teams t WHERE t.attempt=l.id)
FROM locked l CROSS JOIN wall w
WHERE (l.not_after IS NULL OR l.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
"#;
const READ:&str=r#"
WITH wall AS MATERIALIZED(SELECT clock_timestamp() at),
scope AS MATERIALIZED(
 SELECT a.*,w.at,(extract(epoch FROM w.at)*1000000)::bigint now_us,r.paused
 FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
 JOIN qwiz_round_stand.ordinary_activity x ON x.room=r.id AND x.kind='noise'
 JOIN qwiz_round_stand.noise_attempts a ON (a.room,a.card,a.generation)=(x.room,x.card,r.generation)
 CROSS JOIN wall w
 LEFT JOIN qwiz_geo_stand.auth_sessions s ON s.id=$2 AND s.user_id=$3
  AND (s.not_after IS NULL OR s.not_after>w.at) AND w.at<to_timestamp($4::bigint::double precision)
 LEFT JOIN qwiz_geo_stand.host_admins h ON h.user_id=s.user_id
 LEFT JOIN qwiz_round_stand.access z ON z.room=r.id AND z.user_id=s.user_id
 WHERE d.code=$1 AND r.phase='intermission'
 AND (($5::bool AND d.show_projector) OR (NOT $5 AND s.id IS NOT NULL AND (z.player IS NOT NULL OR (s.user_id=d.owner_id AND h.user_id IS NOT NULL))))
), slots AS MATERIALIZED(
 SELECT s.id,t.slot,d.public_id::text id_text,d.name
 FROM scope s JOIN qwiz_round_stand.noise_teams t ON t.attempt=s.id
 JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(s.room,t.team)
), ready AS MATERIALIZED(
 SELECT s.id FROM scope s WHERE s.rating IS NULL
 AND s.now_us>s.started_us+(25+s.seconds::bigint*CASE WHEN s.mode='hall' THEN (SELECT count(*) FROM slots) ELSE 1 END
 +CASE WHEN s.mode='hall' THEN greatest(0,(SELECT count(*) FROM slots)-1)*2 ELSE 0 END)*1000000
), roster AS(
 SELECT t.* FROM ready s CROSS JOIN LATERAL qwiz_round_stand.noise_totals(s.id) t
 UNION ALL
 SELECT l.id_text,l.name,l.slot,0::bigint,0::bigint,0::bigint FROM slots l
 WHERE NOT EXISTS(SELECT FROM ready)
)
SELECT s.id::text,s.mode,s.seconds,s.started_us,s.now_us,s.paused,s.cancelled,to_jsonb(s.at),
 to_jsonb(to_timestamp(s.started_us::double precision/1000000)),
 coalesce((SELECT jsonb_agg(to_jsonb(roster) ORDER BY slot) FROM roster),'[]'::jsonb),s.rating
FROM scope s
"#;
pub(crate) struct Rpc{lock:Statement,submit_lock:Statement,claim:Statement,device:Statement,hall:Statement,submit:Statement,replay:Statement,read:Statement}
impl Rpc{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.noise_attempts') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  // Submissions affect independent immutable receipt rows. Share the
  // room/attempt lock against host transitions and source claims, but
  // do not serialize unrelated players behind an exclusive room lock.
  Ok(Some(Self{lock:db.prepare(LOCK)?,submit_lock:db.prepare(&LOCK.replace("FOR UPDATE OF r,a FOR SHARE OF x,d,s","FOR SHARE OF r,a,x,d,s"))?,read:db.prepare(READ)?,
   claim:db.prepare("UPDATE qwiz_round_stand.noise_attempts SET hall_source=$2::text::uuid WHERE id=$1::text::uuid AND (hall_source IS NULL OR hall_source=$2::text::uuid)")?,
   device:db.prepare(r#"SELECT m.player,m.team FROM qwiz_round_stand.noise_members m JOIN qwiz_round_stand.access x ON x.room=$2::text::uuid AND x.player=m.player AND x.user_id=$3
     JOIN qwiz_round_stand.players p ON (p.room,p.id,p.team)=(x.room,m.player,m.team) AND p.eligible
     WHERE m.attempt=$1::text::uuid FOR SHARE OF m,x,p"#)?,
   hall:db.prepare("SELECT team FROM qwiz_round_stand.noise_teams WHERE attempt=$1::text::uuid AND slot=$2")?,
   submit:db.prepare("INSERT INTO qwiz_round_stand.noise_results(attempt,subject,team,quiet,observed) VALUES($1::text::uuid,$2,$3,$4,$5) ON CONFLICT DO NOTHING")?,
   replay:db.prepare("SELECT EXISTS(SELECT FROM qwiz_round_stand.noise_results WHERE attempt=$1::text::uuid AND subject=$2 AND team=$3 AND quiet=$4 AND observed=$5)")?}))
 }
 pub(crate) fn claim(&self,db:&mut Client,who:Viewer<'_>,attempt:&str,instance:&str)->Result<Value,Error>{
  let mut tx=db.transaction()?;let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let Some(r)=tx.query_opt(&self.lock,&[&who.sid,&who.sub,&expiry,&attempt])? else{return Ok(json!(false))};
  let w=Window::new(r.get(3),r.get(2),r.get(9)).ok_or(Error::LegacyDeck)?;
  if r.get::<_,&str>(1)!="hall"||r.get::<_,bool>(4)||r.get::<_,bool>(6)||!r.get::<_,bool>(7)||!w.claim_open(r.get(8)){return Ok(json!(false))}
  let accepted=tx.execute(&self.claim,&[&attempt,&instance])?==1;
  tx.commit()?;Ok(json!(accepted))
 }
 pub(crate) fn submit(&self,db:&mut Client,who:Viewer<'_>,attempt:&str,slot:i32,quiet:i32,observed:i32,instance:Option<&str>)->Result<Value,Error>{
  let mut tx=db.transaction()?;let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let Some(r)=tx.query_opt(&self.submit_lock,&[&who.sid,&who.sub,&expiry,&attempt])? else{return Ok(json!(false))};
  let hall=r.get::<_,&str>(1)=="hall";
  let w=Window::new(r.get(3),r.get(2),if hall{r.get(9)}else{1}).ok_or(Error::LegacyDeck)?;
  if r.get::<_,bool>(4)||r.get::<_,bool>(6)||!w.valid_counts(quiet,observed)||!w.submit_open(slot,r.get(8)){return Ok(json!(false))}
  let (subject,team)=if hall{
   if !r.get::<_,bool>(7)||instance.is_none()||r.get::<_,Option<&str>>(5)!=instance{return Ok(json!(false))}
   let Some(t)=tx.query_opt(&self.hall,&[&attempt,&slot])?else{return Ok(json!(false))};let team:i64=t.get(0);(team,team)
  }else{
   let Some(m)=tx.query_opt(&self.device,&[&attempt,&r.get::<_,&str>(0),&who.sub])?else{return Ok(json!(false))};
   (m.get::<_,i64>(0),m.get::<_,i64>(1))
  };
  let args:&[&(dyn postgres::types::ToSql+Sync)]=&[&attempt,&subject,&team,&quiet,&observed];
  let accepted=tx.execute(&self.submit,args)?==1||tx.query_one(&self.replay,args)?.get(0);
  tx.commit()?;Ok(json!(accepted))
 }
 pub(crate) fn read(&self,db:&mut Client,code:&str,viewer:Option<&Viewer<'_>>)->Result<Value,Error>{
  let public=viewer.is_none();let sid=viewer.map(|v|v.sid);let sub=viewer.map(|v|v.sub);let expiry=viewer.and_then(|v|i64::try_from(v.expiry).ok());
  let Some(r)=db.query_opt(&self.read,&[&code,&sid,&sub,&expiry,&public])?else{return Ok(Value::Null)};
  let roster:Vec<Value>=serde_json::from_value(r.get(9)).map_err(|_|Error::LegacyDeck)?;
  let mode:&str=r.get(1);let hall=mode=="hall";let seconds:i32=r.get(2);let cancelled:bool=r.get(6);
  let w=Window::new(r.get(3),seconds,if hall{i32::try_from(roster.len()).map_err(|_|Error::LegacyDeck)?}else{1}).ok_or(Error::LegacyDeck)?;
  let teams:Vec<_>=roster.iter().map(|t|json!({"id":t["id"],"name":t["name"]})).collect();
  let stored:Option<Value>=r.get(10);
  let rating=if stored.is_some(){stored}else if r.get::<_,i64>(4)>w.results().ok_or(Error::LegacyDeck)?{
   Some(crate::noise_authority::rating(w,hall,cancelled,&roster).ok_or(Error::LegacyDeck)?)
  }else{None};
  Ok(json!({"attempt":r.get::<_,&str>(0),"start":r.get::<_,Value>(8),"now":r.get::<_,Value>(7),"mode":mode,"seconds":seconds,"settle_ms":5000,"paused":r.get::<_,bool>(5),"cancelled":cancelled,"rating":rating,"teams":teams}))
 }
}
