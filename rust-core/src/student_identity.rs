//! Disposable student profile and account authority using PostgreSQL pgcrypto.
//! Never install this fixture or adapter on the production database.
use crate::{ordinary_pg_stand::Error,ordinary_view::Viewer};
use postgres::{Client,Statement,Transaction};
use serde::Deserialize;
use serde_json::{json,Value};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ProfileUpdate {
    full_name:String,
    nickname:String,
    avatar:String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Registration {
    login:String,password:String,full_name:String,nickname:String,avatar:String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Credentials {login:String,password:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PasswordChange {old_password:String,new_password:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PairClaim {token:String}
pub(crate) enum Action {
    Me, Update(ProfileUpdate), Register(Registration), Login(Credentials),
    ChangePassword(PasswordChange), PairCreate, PairClaim(PairClaim),
}

pub(crate) struct Identity(Statement,Statement);

// One snapshot includes the session, account and disclosed ordinary receipts.
// Distinct room/player membership avoids counting a second device twice.
// For fixture-only duplicate player history, choose the lowest player ID.
const ME:&str=r#"
WITH wall AS MATERIALIZED(SELECT clock_timestamp() AS at),
session AS MATERIALIZED(
 SELECT s.user_id FROM qwiz_geo_stand.auth_sessions s CROSS JOIN wall w
 WHERE s.id=$1 AND s.user_id=$2
 AND (s.not_after IS NULL OR s.not_after>w.at)
 AND w.at<to_timestamp($3::bigint::double precision)
),
account AS MATERIALIZED(
 SELECT a.* FROM session s JOIN qwiz_round_stand.student_links l USING(user_id)
 JOIN qwiz_round_stand.student_accounts a ON a.id=l.account_id
),
members AS MATERIALIZED(
 SELECT m.room,m.player FROM account a
 JOIN qwiz_round_stand.student_room_membership m ON m.account_id=a.id
 UNION
 SELECT x.room,x.player FROM account a
 JOIN qwiz_round_stand.student_links l ON l.account_id=a.id
 JOIN qwiz_round_stand.access x ON x.user_id=l.user_id
 WHERE NOT EXISTS(SELECT FROM qwiz_round_stand.student_room_membership m
    WHERE (m.room,m.player)=(x.room,x.player) AND m.account_id<>a.id)
),
disclosed AS(
 SELECT DISTINCT ON (ans.room,ans.question_index) ans.room,ans.question_index,ans.correct,ans.points
 FROM members m JOIN qwiz_round_stand.answers ans USING(room,player)
 JOIN qwiz_round_stand.rooms r ON r.id=ans.room
 WHERE r.phase='finished' OR ans.question_index<r.question_index
 OR (r.phase='result' AND ans.question_index=r.question_index AND ans.generation=r.generation)
 ORDER BY ans.room,ans.question_index,ans.player
),
stats AS(
 SELECT jsonb_build_object('games',count(DISTINCT room),'answers',count(*),
 'correct',count(*) FILTER(WHERE correct),'points',coalesce(sum(points),0)) AS data
 FROM disclosed
)
SELECT CASE WHEN a.id IS NULL THEN jsonb_build_object('registered',false)
 ELSE jsonb_build_object('registered',true,'login',a.login,'full_name',a.full_name,
 'nickname',a.nickname,'avatar',a.avatar,'stats',stats.data) END
FROM session s LEFT JOIN account a ON true CROSS JOIN stats
"#;
const UPDATE:&str=r#"
WITH authorized AS MATERIALIZED(
 SELECT l.account_id FROM qwiz_geo_stand.auth_sessions s
 JOIN qwiz_round_stand.student_links l ON l.user_id=s.user_id
 WHERE s.id=$1 AND s.user_id=$2
 AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
 AND clock_timestamp()<to_timestamp($3::bigint::double precision)
 FOR SHARE OF s,l
)
UPDATE qwiz_round_stand.student_accounts a
 SET full_name=$4,nickname=$5,avatar=$6
 FROM authorized v WHERE a.id=v.account_id RETURNING 1
"#;
const AVATARS:&[&str]=&["fox","owl","cat","panda","otter","raccoon","capybara","penguin","koala","red-panda","rabbit","bear","giraffe","gorilla","hyena","kangaroo","leopard","lion","orca","polarbear","rhinoceros","toucan","turtle","wolf","zebra"];
impl Identity {
    pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,postgres::Error>{
        let available:bool=db.query_one("SELECT to_regclass('qwiz_round_stand.student_accounts') IS NOT NULL AND to_regclass('qwiz_round_stand.student_links') IS NOT NULL",&[])?.get(0);
        if !available{return Ok(None)}
        Ok(Some(Self(db.prepare(ME)?,db.prepare(UPDATE)?)))
    }
    pub(crate) fn execute(&self,db:&mut Client,viewer:Viewer<'_>,action:Action)->Result<Value,Error>{
        let expiry=i64::try_from(viewer.expiry).map_err(|_|Error::Denied)?;
        if matches!(&action,Action::Me){
            return Ok(db.query_opt(&self.0,&[&viewer.sid,&viewer.sub,&expiry])?.ok_or(Error::Denied)?.get(0))
        }
        let mut tx=db.transaction()?;
        // Serialize account mutations for a device, including distinct valid
        // sessions of the same subject. Account rows serialize shared devices.
        tx.query_one("SELECT pg_advisory_xact_lock(hashtextextended('qwiz-student:'||$1::text,0))",&[&viewer.sub])?;
        authorize(&mut tx,&viewer,expiry)?;
        let result=match action {
            Action::Me=>unreachable!(),
            Action::Update(p)=>{
                let name=p.full_name.trim();
                let nick=p.nickname.trim();
                if !(2..=100).contains(&name.chars().count())||!(2..=50).contains(&nick.chars().count())
                    ||name.contains('\0')||nick.contains('\0')||!AVATARS.contains(&p.avatar.as_str()){
                    return Err(Error::Invalid)
                }
                tx.query_opt(&self.1,&[&viewer.sid,&viewer.sub,&expiry,&name,&nick,&p.avatar])?.ok_or(Error::Denied)?;
                json!({"ok":true})
            }
            Action::Register(p)=>register(&mut tx,viewer.sub,p)?,
            Action::Login(p)=>login(&mut tx,viewer.sub,p)?,
            Action::ChangePassword(p)=>change_password(&mut tx,viewer.sub,p)?,
            Action::PairCreate=>pair_create(&mut tx,viewer.sub)?,
            Action::PairClaim(p)=>pair_claim(&mut tx,viewer.sub,p)?,
        };
        authorize(&mut tx,&viewer,expiry)?;
        tx.commit()?;
        Ok(result)
    }
}
fn authorize(tx:&mut Transaction<'_>,viewer:&Viewer<'_>,expiry:i64)->Result<(),Error>{
    tx.query_opt("SELECT id FROM qwiz_geo_stand.auth_sessions WHERE id=$1 AND user_id=$2
      AND (not_after IS NULL OR not_after>clock_timestamp()) AND clock_timestamp()<to_timestamp($3::bigint::double precision)
      FOR SHARE",&[&viewer.sid,&viewer.sub,&expiry])?.ok_or(Error::Denied)?;
    Ok(())
}
fn valid_password(p:&str)->bool{(8..=72).contains(&p.len())&&!p.contains('\0')}
fn normalized_login(s:&str)->Option<String>{
    let s=s.trim().to_ascii_lowercase();
    ((3..=25).contains(&s.len())&&s.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||matches!(b,b'.'|b'_'|b'-'))).then_some(s)
}
fn rejected(message:&str)->Value{json!({"ok":false,"message":message})}
// Credential mutations and room admission share the subject advisory lock.
// Before attaching a device with history, lock its rooms in stable order.
// Reject conflicting player claims, never merge scores or consume a QR.
// Account row locks are NO KEY UPDATE, compatible with the membership FK.
fn can_link(tx:&mut Transaction<'_>,sub:&str,id:&str)->Result<bool,Error>{
    if tx.query_opt("SELECT account_id=$2::text::uuid FROM qwiz_round_stand.student_links WHERE user_id=$1 FOR SHARE",&[&sub,&id])?
        .is_some_and(|row|!row.get::<_,bool>(0)){return Ok(false)}
    tx.query("SELECT r.id FROM qwiz_round_stand.rooms r
      WHERE EXISTS(SELECT FROM qwiz_round_stand.access x WHERE x.room=r.id AND x.user_id=$1)
      ORDER BY r.id FOR UPDATE OF r",&[&sub])?;
    let conflict:bool=tx.query_one("WITH mine AS MATERIALIZED(
        SELECT room,player FROM qwiz_round_stand.access WHERE user_id=$1
      ), claims AS(
        SELECT m.room,m.player,m.account_id FROM qwiz_round_stand.student_room_membership m
          JOIN mine x ON x.room=m.room
        UNION
        SELECT x.room,x.player,l.account_id FROM qwiz_round_stand.access x
          JOIN mine m ON m.room=x.room JOIN qwiz_round_stand.student_links l ON l.user_id=x.user_id
      )
      SELECT EXISTS(SELECT FROM mine m JOIN claims c ON c.room=m.room
      WHERE (c.player=m.player AND c.account_id<>$2::text::uuid)
         OR (c.player<>m.player AND c.account_id=$2::text::uuid))",&[&sub,&id])?.get(0);
    Ok(!conflict)
}
fn link(tx:&mut Transaction<'_>,sub:&str,id:&str)->Result<(),Error>{
    // can_link has already validated and locked the subject's prior rooms.
    tx.execute("INSERT INTO qwiz_round_stand.student_links(user_id,account_id) VALUES($1,$2::text::uuid)
      ON CONFLICT(user_id) DO NOTHING",&[&sub,&id])?;
    tx.execute("INSERT INTO qwiz_round_stand.student_room_membership(room,account_id,player)
      SELECT room,$2::text::uuid,player FROM qwiz_round_stand.access WHERE user_id=$1
      ON CONFLICT(room,account_id) DO NOTHING",&[&sub,&id])?;
    Ok(())
}
fn account(tx:&mut Transaction<'_>,sub:&str)->Result<String,Error>{
    Ok(tx.query_opt("SELECT a.id::text FROM qwiz_round_stand.student_links l
      JOIN qwiz_round_stand.student_accounts a ON a.id=l.account_id WHERE l.user_id=$1 FOR NO KEY UPDATE OF a",
      &[&sub])?.ok_or(Error::Denied)?.get(0))
}
fn register(tx:&mut Transaction<'_>,sub:&str,p:Registration)->Result<Value,Error>{
    let login=normalized_login(&p.login).ok_or(Error::Invalid)?;
    let name=p.full_name.trim();let nick=p.nickname.trim();
    if !valid_password(&p.password)||!(2..=100).contains(&name.chars().count())||!(2..=50).contains(&nick.chars().count())
      ||name.contains('\0')||nick.contains('\0')||!AVATARS.contains(&p.avatar.as_str()){return Err(Error::Invalid)}
    if tx.query_opt("SELECT user_id FROM qwiz_round_stand.student_links WHERE user_id=$1",&[&sub])?.is_some(){
        return Ok(rejected("Профиль уже привязан"))
    }
    let row=tx.query_opt("INSERT INTO qwiz_round_stand.student_accounts(id,login,full_name,nickname,avatar,pass_hash)
      VALUES(gen_random_uuid(),$1,$2,$3,$4,public.crypt($5,public.gen_salt('bf',11)))
      ON CONFLICT(login) DO NOTHING RETURNING id::text",&[&login,&name,&nick,&p.avatar,&p.password])?;
    let Some(row)=row else{return Ok(rejected("Логин уже занят"))};
    let id:String=row.get(0);
    if !can_link(tx,sub,&id)?{return Err(Error::Denied)}
    link(tx,sub,&id)?;
    Ok(json!({"ok":true,"registered":true}))
}
// Never return or fetch password hashes into Rust. Lock the account before
// checking the hash; failed attempts commit instead of being rolled back.
fn verify(tx:&mut Transaction<'_>,id:&str,password:&str)->Result<bool,Error>{
    if !valid_password(password){return Ok(false)}
    let row=tx.query_one("SELECT coalesce(locked_until>clock_timestamp(),false),pass_hash IS NOT NULL
       FROM qwiz_round_stand.student_accounts WHERE id=$1::text::uuid FOR NO KEY UPDATE",&[&id])?;
    if row.get::<_,bool>(0)||!row.get::<_,bool>(1){return Ok(false)}
    let good:bool=tx.query_one("SELECT pass_hash=public.crypt($2,pass_hash)
       FROM qwiz_round_stand.student_accounts WHERE id=$1::text::uuid",&[&id,&password])?.get(0);
    if good{
        tx.execute("UPDATE qwiz_round_stand.student_accounts SET failures=0,locked_until=NULL WHERE id=$1::text::uuid",&[&id])?;
    }else{
        tx.execute("UPDATE qwiz_round_stand.student_accounts SET failures=CASE WHEN failures>=4 THEN 0 ELSE failures+1 END,
         locked_until=CASE WHEN failures>=4 THEN clock_timestamp()+interval '10 minutes' ELSE NULL END WHERE id=$1::text::uuid",&[&id])?;
    }
    Ok(good)
}
fn login(tx:&mut Transaction<'_>,sub:&str,p:Credentials)->Result<Value,Error>{
    let denied=||rejected("Проверьте логин и пароль");
    let Some(login)=normalized_login(&p.login) else{return Ok(denied())};
    if !valid_password(&p.password){return Ok(denied())}
    let Some(row)=tx.query_opt("SELECT id::text FROM qwiz_round_stand.student_accounts WHERE login=$1 FOR NO KEY UPDATE",&[&login])? else{return Ok(denied())};
    let id:String=row.get(0);
    if !verify(tx,&id,&p.password)?{return Ok(denied())}
    if !can_link(tx,sub,&id)?{return Ok(rejected("На устройстве уже привязан другой профиль"))}
    link(tx,sub,&id)?;
    Ok(json!({"ok":true}))
}
fn change_password(tx:&mut Transaction<'_>,sub:&str,p:PasswordChange)->Result<Value,Error>{
    if !valid_password(&p.new_password){return Err(Error::Invalid)}
    let id=account(tx,sub)?;
    if !verify(tx,&id,&p.old_password)?{return Ok(rejected("Старый пароль неверный"))}
    tx.execute("UPDATE qwiz_round_stand.student_accounts SET pass_hash=public.crypt($2,public.gen_salt('bf',11))
      WHERE id=$1::text::uuid",&[&id,&p.new_password])?;
    // Invalidate outstanding pairing secrets on password change.
    tx.execute("DELETE FROM qwiz_round_stand.student_pairings WHERE account_id=$1::text::uuid",&[&id])?;
    Ok(json!({"ok":true}))
}
fn pair_create(tx:&mut Transaction<'_>,sub:&str)->Result<Value,Error>{
    let id=account(tx,sub)?;
    let token:String=tx.query_one("SELECT encode(public.gen_random_bytes(24),'hex')",&[])?.get(0);
    tx.execute("DELETE FROM qwiz_round_stand.student_pairings WHERE account_id=$1::text::uuid",&[&id])?;
    tx.execute("INSERT INTO qwiz_round_stand.student_pairings(token_hash,account_id,expires_at)
       VALUES(public.digest($1::text,'sha256'),$2::text::uuid,clock_timestamp()+interval '5 minutes')",&[&token,&id])?;
    Ok(json!({"ok":true,"token":token,"expires_seconds":300}))
}
fn pair_claim(tx:&mut Transaction<'_>,sub:&str,p:PairClaim)->Result<Value,Error>{
    let token=p.token.trim().to_ascii_lowercase();
    if token.len()!=48||!token.bytes().all(|b|b.is_ascii_hexdigit()){return Ok(rejected("Код недействителен"))}
    let denied=||rejected("QR-код истек или использован");
    let Some(row)=tx.query_opt("SELECT account_id::text FROM qwiz_round_stand.student_pairings
      WHERE token_hash=public.digest($1::text,'sha256') AND expires_at>clock_timestamp()",&[&token])? else{return Ok(denied())};
    let id:String=row.get(0);
    // All pairing mutations lock account first, then consume the token.
    if tx.query_opt("SELECT id FROM qwiz_round_stand.student_accounts WHERE id=$1::text::uuid FOR NO KEY UPDATE",&[&id])?.is_none(){return Ok(denied())}
    if !can_link(tx,sub,&id)?{return Ok(rejected("На устройстве уже привязан другой профиль"))}
    if tx.query_opt("DELETE FROM qwiz_round_stand.student_pairings WHERE account_id=$2::text::uuid
       AND token_hash=public.digest($1::text,'sha256') AND expires_at>clock_timestamp() RETURNING account_id",&[&token,&id])?.is_none(){return Ok(denied())}
    link(tx,sub,&id)?;
    Ok(json!({"ok":true}))
}
