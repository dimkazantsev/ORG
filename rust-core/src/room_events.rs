//! Authenticated, bounded commit journal for future WebSocket delivery.
//! Events are invalidation hints only. Clients recover from authoritative
//! role-filtered snapshots; they never apply an event as a game mutation.
use crate::{geo_pg_stand::Error,ordinary_view::Viewer};
use postgres::{Client,Statement};
use serde_json::{json,Value};

const READ:&str=r#"
WITH wall AS MATERIALIZED (SELECT clock_timestamp() at),
 identity AS MATERIALIZED (
  SELECT s.user_id FROM qwiz_geo_stand.auth_sessions s CROSS JOIN wall w
  WHERE s.id=$1 AND s.user_id=$2 AND (s.not_after IS NULL OR s.not_after>w.at)
    AND w.at<to_timestamp($3::bigint::double precision)
 ), scopes AS MATERIALIZED (
  SELECT EXISTS(SELECT FROM qwiz_round_stand.display d WHERE d.room=$4::text::uuid) ordinary_exists,
   EXISTS(SELECT FROM qwiz_geo_stand.room_alias z WHERE z.public_id=$4::text::uuid) geo_exists,
   EXISTS(SELECT FROM qwiz_round_stand.display d CROSS JOIN identity i
     WHERE d.room=$4::text::uuid AND (
       EXISTS(SELECT FROM qwiz_round_stand.access a WHERE a.room=d.room AND a.user_id=i.user_id)
       OR (d.owner_id=i.user_id AND EXISTS(SELECT FROM qwiz_geo_stand.host_admins h WHERE h.user_id=i.user_id))
     )) ordinary_ok,
   EXISTS(SELECT FROM qwiz_geo_stand.room_alias z CROSS JOIN identity i
     WHERE z.public_id=$4::text::uuid AND (
       EXISTS(SELECT FROM qwiz_geo_stand.player_access a WHERE a.room=z.room AND a.user_id=i.user_id)
       OR EXISTS(SELECT FROM qwiz_geo_stand.host_owners o JOIN qwiz_geo_stand.host_admins h ON h.user_id=o.owner_id
         WHERE o.room=z.room AND o.owner_id=i.user_id)
       OR EXISTS(SELECT FROM qwiz_round_stand.geography_timeline t
         JOIN qwiz_round_stand.display d ON d.room=t.room
         JOIN qwiz_geo_stand.host_admins h ON h.user_id=d.owner_id
         WHERE t.room=z.public_id AND t.geo_room=z.room AND d.owner_id=i.user_id)
     )) geo_ok
 ), authorized AS MATERIALIZED (
  SELECT coalesce(h.head,0) head FROM scopes s LEFT JOIN qwiz_round_stand.event_heads h ON h.room=$4::text::uuid
  WHERE (s.ordinary_exists OR s.geo_exists)
    AND (NOT s.ordinary_exists OR s.ordinary_ok) AND (NOT s.geo_exists OR s.geo_ok)
 ), bounds AS MATERIALIZED (
  SELECT head,($5::bigint>head OR $5<greatest(0,head-256)) reset FROM authorized
 )
 SELECT b.head,b.reset,coalesce((
  SELECT jsonb_agg(jsonb_build_object('seq',q.seq,'source',q.source,'kind','state_changed') ORDER BY q.seq)
  FROM (SELECT seq,source FROM qwiz_round_stand.room_events
        WHERE room=$4::text::uuid AND seq>$5 AND NOT b.reset ORDER BY seq LIMIT 32) q
 ),'[]'::jsonb) FROM bounds b
"#;
const ISSUE:&str=r#"
WITH wall AS MATERIALIZED (SELECT clock_timestamp() at),
 allowed AS MATERIALIZED (
 SELECT d.room,s.user_id,s.id,least(w.at+interval '5 minutes',
  coalesce(s.not_after,'infinity'::timestamptz),to_timestamp($3::bigint::double precision)) expires
 FROM qwiz_round_stand.display d
 JOIN qwiz_geo_stand.host_admins h ON h.user_id=d.owner_id
 JOIN qwiz_geo_stand.auth_sessions s ON s.user_id=h.user_id AND s.id=$1
 CROSS JOIN wall w
 WHERE d.room=$4::text::uuid AND d.show_projector AND d.owner_id=$2
 AND (s.not_after IS NULL OR s.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
 FOR SHARE OF d,h,s
 )
 INSERT INTO qwiz_round_stand.projector_tickets AS t(room,digest,issuer,session_id,expires_at)
 SELECT room,sha256($5::bytea),user_id,id,expires FROM allowed
 ON CONFLICT(room) DO UPDATE SET digest=excluded.digest,issuer=excluded.issuer,session_id=excluded.session_id,expires_at=excluded.expires_at
 RETURNING (extract(epoch FROM expires_at))::bigint
"#;
const PROJECTOR_AUTH:&str=r#"
WITH wall AS MATERIALIZED (SELECT clock_timestamp() at),
 authorized AS MATERIALIZED (
 SELECT coalesce(h.head,0) head
 FROM qwiz_round_stand.projector_tickets t
 JOIN qwiz_round_stand.display d ON d.room=t.room AND d.owner_id=t.issuer AND d.show_projector
 JOIN qwiz_geo_stand.host_admins a ON a.user_id=t.issuer
 JOIN qwiz_geo_stand.auth_sessions s ON s.id=t.session_id AND s.user_id=t.issuer
 LEFT JOIN qwiz_round_stand.event_heads h ON h.room=t.room
 CROSS JOIN wall w
 WHERE t.room=$2::text::uuid AND t.digest=sha256($1::bytea)
 AND t.expires_at>w.at AND (s.not_after IS NULL OR s.not_after>w.at)
"#;
pub(crate) struct Events{member:Statement,issue:Statement,projector:Statement}
impl Events{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.room_events') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  let (_,tail)=READ.split_once("), bounds AS").ok_or(Error::Database)?;
  let projector=format!("{PROJECTOR_AUTH}), bounds AS{}",tail.replace("$4","$2").replace("$5","$3"));
  Ok(Some(Self{member:db.prepare(READ)?,issue:db.prepare(ISSUE)?,projector:db.prepare(&projector)?}))
 }
 pub(crate) fn read(&self,db:&mut Client,who:Viewer<'_>,room:&str,after:i64)->Result<Value,Error>{
  if !(0..=9007199254740991).contains(&after){return Err(Error::InvalidInput)}
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let row=db.query_opt(&self.member,&[&who.sid,&who.sub,&expiry,&room,&after])?.ok_or(Error::Denied)?;
  Self::page(room,after,row)
 }
 pub(crate) fn issue(&self,db:&mut Client,who:Viewer<'_>,room:&str)->Result<Value,Error>{
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let mut secret=[0u8;32];
  getrandom::fill(&mut secret).map_err(|_|Error::Database)?;
  let expires:i64=db.query_opt(&self.issue,&[&who.sid,&who.sub,&expiry,&room,&&secret[..]])?.ok_or(Error::Denied)?.get(0);
  let token=secret.iter().map(|b|format!("{b:02x}")).collect::<String>();
  Ok(json!({"room":room,"ticket":token,"expires_at":expires}))
 }
 pub(crate) fn read_projector(&self,db:&mut Client,room:&str,ticket:&[u8;32],after:i64)->Result<Value,Error>{
  if !(0..=9007199254740991).contains(&after){return Err(Error::InvalidInput)}
  let row=db.query_opt(&self.projector,&[&&ticket[..],&room,&after])?.ok_or(Error::Denied)?;
  Self::page(room,after,row)
 }
 fn page(room:&str,after:i64,row:postgres::Row)->Result<Value,Error>{
  let head:i64=row.get(0);let reset:bool=row.get(1);let events:Value=row.get(2);
  let next=if reset{head}else{events.as_array().and_then(|a|a.last()).and_then(|e|e["seq"].as_i64()).unwrap_or(after)};
  Ok(json!({"room":room,"head":head,"next":next,"reset":reset,"more":next<head,"events":events}))
 }
}
