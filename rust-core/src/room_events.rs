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
pub(crate) struct Events(Statement);
impl Events{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.room_events') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  Ok(Some(Self(db.prepare(READ)?)))
 }
 pub(crate) fn read(&self,db:&mut Client,who:Viewer<'_>,room:&str,after:i64)->Result<Value,Error>{
  if !(0..=9007199254740991).contains(&after){return Err(Error::InvalidInput)}
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let row=db.query_opt(&self.0,&[&who.sid,&who.sub,&expiry,&room,&after])?.ok_or(Error::Denied)?;
  let head:i64=row.get(0);let reset:bool=row.get(1);let events:Value=row.get(2);
  let next=if reset{head}else{events.as_array().and_then(|a|a.last()).and_then(|e|e["seq"].as_i64()).unwrap_or(after)};
  Ok(json!({"room":room,"head":head,"next":next,"reset":reset,"more":next<head,"events":events}))
 }
}
