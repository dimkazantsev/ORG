//! Durable private Captain Duel board, prepared stand only.
use crate::{geo_pg_stand::Error,minigame::{Flip,Memory,MemorySnapshot},ordinary_view::Viewer};
use postgres::{Client,Statement};
use serde_json::{json,Value};

const LOCK:&str=r#"
WITH locked AS MATERIALIZED(
 SELECT r.phase,r.paused,b.card,b.started_us,b.duration_seconds,b.awarded_us,
 m.player,m.deck,m.matched,m.first_tile,m.second_tile,m.hide_until_us,m.moves,m.completed_us,s.not_after
 FROM qwiz_round_stand.rooms r
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='captain'
 JOIN qwiz_round_stand.captain_runs b ON (b.room,b.card,b.generation)=(r.id,a.card,r.generation)
 JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=$2
 JOIN qwiz_round_stand.captain_boards m ON (m.room,m.card,m.player)=(b.room,b.card,x.player)
 JOIN qwiz_round_stand.players p ON (p.room,p.id,p.team)=(m.room,m.player,m.team) AND p.eligible
 JOIN qwiz_geo_stand.auth_sessions s ON s.id=$1 AND s.user_id=$2
 WHERE r.id=$4::text::uuid
 FOR UPDATE OF r,m FOR SHARE OF a,b,x,p,s
), wall AS MATERIALIZED(SELECT clock_timestamp() at FROM locked)
SELECT l.*,(extract(epoch FROM w.at)*1000000)::bigint
FROM locked l CROSS JOIN wall w
WHERE (l.not_after IS NULL OR l.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
"#;
const ICONS:[&str;6]=["🚀","🌈","💎","⭐","🎮","🎯"];
pub(crate) fn flip_wire(board:&mut Memory,tile:u8,now:i64,completed:&mut Option<i64>)->Result<Value,Error>{
 Ok(match board.flip_us(tile,now){
   Flip::Invalid=>return Err(Error::InvalidInput),
   Flip::Completed=>json!({"ok":true,"completed":true}),
   Flip::AlreadyOpen=>json!({"ok":false,"already_open":true}),
   Flip::Wait(ms)=>json!({"ok":false,"wait":true,"retry_ms":ms}),
   Flip::First(icon)=>json!({"ok":true,"first":tile,"icon":ICONS[icon as usize]}),
   Flip::Match{first,second,pairs,completed:done}=>{
    if done{*completed=Some(now)}
    json!({"ok":true,"match":true,"pairs":pairs,"completed":done,"first_icon":ICONS[first as usize],"icon":ICONS[second as usize]})
   },
   Flip::Mismatch{first,second,hide_ms}=>json!({"ok":true,"match":false,"first_icon":ICONS[first as usize],"icon":ICONS[second as usize],"hide_ms":hide_ms}),
 })
}

pub(crate) fn icon(id:u8)->Option<&'static str>{ICONS.get(id as usize).copied()}

// A single authorized snapshot. Only the viewer's board is joined for
// private tiles. Other boards contribute progress, never their deck.
const READ:&str=r#"
WITH wall AS MATERIALIZED(SELECT clock_timestamp() at),
scope AS MATERIALIZED(
 SELECT b.*,w.at,(extract(epoch FROM w.at)*1000000)::bigint now_us,p.id player,p.team
 FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
 JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id AND a.kind='captain'
 JOIN qwiz_round_stand.captain_runs b ON (b.room,b.card,b.generation)=(r.id,a.card,r.generation)
 CROSS JOIN wall w
 LEFT JOIN qwiz_geo_stand.auth_sessions s ON s.id=$2 AND s.user_id=$3
  AND (s.not_after IS NULL OR s.not_after>w.at) AND w.at<to_timestamp($4::bigint::double precision)
 LEFT JOIN qwiz_geo_stand.host_admins h ON h.user_id=s.user_id
 LEFT JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=s.user_id
 LEFT JOIN qwiz_round_stand.players p ON (p.room,p.id)=(x.room,x.player) AND p.eligible
 WHERE d.code=$1 AND r.phase='intermission'
 AND (($5::bool AND d.show_projector) OR (NOT $5 AND s.id IS NOT NULL
 AND (x.player IS NOT NULL OR (s.user_id=d.owner_id AND h.user_id IS NOT NULL))))
), progress AS MATERIALIZED(
 SELECT d.public_id id,d.name,d.position,p.nickname,
 coalesce(bit_count(m.matched::bit(12))::int/2,0) pairs,coalesce(m.moves,0) moves,m.completed_us,
 CASE WHEN m.completed_us IS NOT NULL THEN 60+greatest(0,40-least(40,ceil(greatest(0,m.completed_us-s.started_us)::numeric/1000000))) ELSE coalesce(bit_count(m.matched::bit(12))::int/2,0)*10 END points,
 (SELECT count(*) FROM qwiz_round_stand.captain_members p WHERE (p.room,p.card,p.team)=(s.room,s.card,d.id)) members,
 CASE WHEN m.completed_us IS NOT NULL THEN greatest(0,round((m.completed_us-s.started_us)::numeric/1000)) END completed_ms
 FROM scope s JOIN qwiz_round_stand.team_display d ON d.room=s.room
 LEFT JOIN qwiz_round_stand.captain_boards m ON (m.room,m.card,m.team)=(s.room,s.card,d.id)
 LEFT JOIN qwiz_round_stand.player_display p ON (p.room,p.id)=(m.room,m.player)
)
SELECT s.card,to_jsonb(to_timestamp(s.started_us::double precision/1000000)),
 to_jsonb(to_timestamp((s.started_us+s.duration_seconds::bigint*1000000)::double precision/1000000)),
 to_jsonb(s.at),to_jsonb(to_timestamp(s.awarded_us::double precision/1000000)),
 m.player IS NOT NULL,
 coalesce((SELECT jsonb_agg(jsonb_build_object('index',i,'icon',
 CASE WHEN ((m.matched & (1<<i))<>0 OR (m.first_tile=i AND (m.second_tile IS NULL OR s.now_us<m.hide_until_us))
 OR (m.second_tile=i AND s.now_us<m.hide_until_us))
 THEN (ARRAY['🚀','🌈','💎','⭐','🎮','🎯'])[m.deck[i+1]+1] END,
 'matched',(m.matched & (1<<i))<>0,
 'open',coalesce((m.first_tile=i AND (m.second_tile IS NULL OR s.now_us<m.hide_until_us))
 OR (m.second_tile=i AND s.now_us<m.hide_until_us),false)) ORDER BY i)
 FROM generate_series(0,11) i WHERE m.player IS NOT NULL),'[]'::jsonb),
 coalesce(bit_count(m.matched::bit(12))::int/2,0),m.moves,
 CASE WHEN m.completed_us IS NOT NULL THEN greatest(0,round((m.completed_us-s.started_us)::numeric/1000)) END::bigint,
 to_jsonb(to_timestamp(m.hide_until_us::double precision/1000000)),
 coalesce((SELECT jsonb_agg(jsonb_build_object('team_id',id,'captain',nickname,'pairs',pairs,'moves',moves,'completed_ms',completed_ms)
 ORDER BY completed_us NULLS LAST,pairs DESC,moves,position) FROM progress),'[]'::jsonb),
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'points',points,
 'place',place,'active',CASE WHEN moves>0 THEN 1 ELSE 0 END,'members',members,'taps',0) ORDER BY place)
 FROM (SELECT *,row_number() OVER(ORDER BY points DESC,moves,position) place FROM progress) ranked),'[]'::jsonb),
 CASE WHEN s.player IS NOT NULL THEN jsonb_build_object('team_id',td.public_id,'player_id',pd.public_id,
 'captain',m.player IS NOT NULL,'credits',coalesce(wallet.credits,0),'turbo',0,'grip',0,'navigator',0,'achievements','[]'::jsonb) END,
 s.ranking,(SELECT public_id::text FROM qwiz_round_stand.team_display d WHERE (d.room,d.id)=(s.room,s.winner)),s.bonus_pending,
 coalesce((SELECT jsonb_agg(jsonb_build_object('team_id',d.public_id,'title',a.title,'credits',a.credits) ORDER BY a.team,a.code)
 FROM qwiz_round_stand.captain_awards a JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(a.room,a.team)
 WHERE (a.room,a.card)=(s.room,s.card)),'[]'::jsonb)
FROM scope s
LEFT JOIN qwiz_round_stand.captain_boards m ON (m.room,m.card,m.player,m.team)=(s.room,s.card,s.player,s.team)
LEFT JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(s.room,s.team)
LEFT JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(s.room,s.player)
LEFT JOIN qwiz_round_stand.rewind_wallets wallet ON (wallet.room,wallet.team)=(s.room,s.team)
"#;
pub(crate) struct Rpc{lock:Statement,save:Statement,read:Statement,complete:Statement}
impl Rpc{
 pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
  if !db.query_one("SELECT to_regclass('qwiz_round_stand.captain_runs') IS NOT NULL",&[])?.get::<_,bool>(0){return Ok(None)}
  Ok(Some(Self{lock:db.prepare(LOCK)?,read:db.prepare(READ)?,complete:db.prepare("UPDATE qwiz_round_stand.rooms r SET deadline_us=least(r.deadline_us,$3) WHERE r.id=$1::text::uuid AND r.phase='intermission' AND NOT r.paused AND EXISTS(SELECT FROM qwiz_round_stand.captain_members m WHERE m.room=r.id AND m.card=$2) AND NOT EXISTS(SELECT FROM qwiz_round_stand.captain_boards m WHERE m.room=r.id AND m.card=$2 AND m.completed_us IS NULL)")?,save:db.prepare("UPDATE qwiz_round_stand.captain_boards SET matched=$4,first_tile=$5,second_tile=$6,hide_until_us=$7,moves=$8,completed_us=$9 WHERE room=$1::text::uuid AND card=$2 AND player=$3")?}))
 }
 pub(crate) fn read(&self,db:&mut Client,code:&str,viewer:Option<&Viewer<'_>>)->Result<Option<Value>,Error>{
  let public=viewer.is_none();
  let sid=viewer.map(|v|v.sid);let sub=viewer.map(|v|v.sub);let expiry=viewer.and_then(|v|i64::try_from(v.expiry).ok());
  let Some(r)=db.query_opt(&self.read,&[&code,&sid,&sub,&expiry,&public])? else{return Ok(None)};
  let extra=json!({"kind":"memory","captain":r.get::<_,bool>(5),"tiles":r.get::<_,Value>(6),
   "pairs":r.get::<_,i32>(7),"moves":r.get::<_,Option<i32>>(8),
   "completed_ms":r.get::<_,Option<i64>>(9),"locked_until":r.get::<_,Option<Value>>(10),"players":r.get::<_,Value>(11)});
  Ok(Some(json!({"mode":"captain","running":true,"card_position":r.get::<_,i32>(0),
   "started_at":r.get::<_,Value>(1),"ends_at":r.get::<_,Value>(2),"server_now":r.get::<_,Value>(3),
   "awarded_at":r.get::<_,Option<Value>>(4),"teams":r.get::<_,Option<Value>>(14).unwrap_or_else(||r.get(12)),"mine":r.get::<_,Option<Value>>(13),
   "extra":extra,"winner_team":r.get::<_,Option<String>>(15),"awards":r.get::<_,Value>(17),"bonus_pending":r.get::<_,bool>(16),"vote":null,"question":null,"consensus":null,"secret_code":null})))
 }
 pub(crate) fn flip(&self,db:&mut Client,who:Viewer<'_>,room:&str,tile:u8)->Result<Value,Error>{
  if tile>=12{return Err(Error::InvalidInput)}
  let expiry=i64::try_from(who.expiry).map_err(|_|Error::Denied)?;
  let mut tx=db.transaction()?;
  let r=tx.query_opt(&self.lock,&[&who.sid,&who.sub,&expiry,&room])?.ok_or(Error::Denied)?;
  let start:i64=r.get(3);let seconds:i32=r.get(4);let now:i64=r.get(15);
  let end=start.checked_add(i64::from(seconds)*1_000_000).ok_or(Error::InvalidInput)?;
  if r.get::<_,&str>(0)!="intermission"||r.get::<_,bool>(1)||r.get::<_,Option<i64>>(5).is_some()||now<start||now>=end{return Err(Error::Conflict)}
  let raw:Vec<i32>=r.get(7);
  let deck:Vec<u8>=raw.into_iter().map(|i|u8::try_from(i).ok().filter(|&i|i<6).ok_or(Error::LegacyDeck)).collect::<Result<_,_>>()?;
  let deck:[u8;12]=deck.try_into().map_err(|_|Error::LegacyDeck)?;
  let read_tile=|i|r.get::<_,Option<i32>>(i).map(|n|u8::try_from(n).map_err(|_|Error::LegacyDeck)).transpose();
  let before=MemorySnapshot{matched:u16::try_from(r.get::<_,i32>(8)).map_err(|_|Error::LegacyDeck)?,first:read_tile(9usize)?,second:read_tile(10usize)?,hide_until:r.get(11),moves:u32::try_from(r.get::<_,i32>(12)).map_err(|_|Error::LegacyDeck)?};
  let mut completed:Option<i64>=r.get(13);
  if completed.is_some()!=(before.matched==4095){return Err(Error::LegacyDeck)}
  let mut board=Memory::restore(deck,before).ok_or(Error::LegacyDeck)?;
  let reply=flip_wire(&mut board,tile,now,&mut completed)?;
  let after=board.snapshot();
  if after!=before{
   let card:i32=r.get(2);let player:i64=r.get(6);
   if tx.execute(&self.save,&[&room,&card,&player,&i32::from(after.matched),&after.first.map(i32::from),&after.second.map(i32::from),&after.hide_until,&i32::try_from(after.moves).map_err(|_|Error::InvalidInput)?,&completed])?!=1{return Err(Error::Conflict)}
  }
  if before.matched!=4095&&after.matched==4095{
   tx.execute(&self.complete,&[&room,&r.get::<_,i32>(2),&now])?;
  }
  tx.commit()?;Ok(reply)
 }
}
