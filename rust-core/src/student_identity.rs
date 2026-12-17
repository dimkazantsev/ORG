//! Disposable student profile authority. Passwords and pairing are not yet
//! supported. Never install this fixture or adapter on the production database.
use crate::{ordinary_pg_stand::Error,ordinary_view::Viewer};
use postgres::{Client,Statement};
use serde::Deserialize;
use serde_json::{json,Value};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ProfileUpdate {
    full_name:String,
    nickname:String,
    avatar:String,
}
pub(crate) enum Action {
    Me,
    Update(ProfileUpdate),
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
 SELECT DISTINCT x.room,x.player FROM account a
 JOIN qwiz_round_stand.student_links l ON l.account_id=a.id
 JOIN qwiz_round_stand.access x ON x.user_id=l.user_id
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
        match action {
            Action::Me=>Ok(db.query_opt(&self.0,&[&viewer.sid,&viewer.sub,&expiry])?.ok_or(Error::Denied)?.get(0)),
            Action::Update(p)=>{
                let name=p.full_name.trim();
                let nick=p.nickname.trim();
                if !(2..=100).contains(&name.chars().count())||!(2..=50).contains(&nick.chars().count())
                    ||name.contains('\0')||nick.contains('\0')||!AVATARS.contains(&p.avatar.as_str()){
                    return Err(Error::Invalid)
                }
                db.query_opt(&self.1,&[&viewer.sid,&viewer.sub,&expiry,&name,&nick,&p.avatar])?.ok_or(Error::Denied)?;
                Ok(json!({"ok":true}))
            }
        }
    }
}
