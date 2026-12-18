//! Isolated public-schema answer adapter. Not registered on the HTTP router.
//! Reuses native grading and the shared legacy room transition primitives.
use super::jwt::{self, Verified};
use crate::ordinary_pg_stand::{Error as GradeError, Grader};
use postgres::{Client, Statement};
use serde_json::{json, Value};

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    Database,
    NotIsolated,
    Denied,
    Closed,
    Stale,
    Invalid,
    Session,
    Ineligible,
    FlagLocked,
    TimeFog,
    Duplicate,
    Unsupported,
}
impl From<postgres::Error> for Error {
    fn from(_: postgres::Error) -> Self { Self::Database }
}
impl From<GradeError> for Error {
    fn from(e: GradeError) -> Self {
        match e {
            GradeError::Database => Self::Database,
            GradeError::Legacy => Self::Unsupported,
            GradeError::FlagLocked => Self::FlagLocked,
            _ => Self::Invalid,
        }
    }
}

pub struct PublicAnswer {
    lock: Statement,
    context: Statement,
    persist: Statement,
    grader: Grader,
    sessions_required: bool,
}

const LOCK: &str = "SELECT public.qwiz_fixture_lock_answer_room($1::text::uuid)";
// Read under a fresh READ COMMITTED statement snapshot after acquiring the
// canonical room lock; never take eligibility/deadline from the waiter's old snapshot.
const CONTEXT: &str = r#"
WITH r AS MATERIALIZED (
 SELECT r.id,r.phase,r.question_index,r.ends_at,r.cinema_mode,r.cinema_wait_until,
        r.qwiz_question_generation,q.questions->r.question_index AS question,
        clock_timestamp() AS at
 FROM public.org_next_rooms r JOIN public.org_next_quizzes q ON q.id=r.quiz_id
 WHERE r.id=$1::text::uuid
), p AS MATERIALIZED (
 SELECT p.id,p.team_id FROM public.org_next_players p
 WHERE p.room_id=$1::text::uuid AND (p.user_id=$2::text::uuid OR EXISTS(
   SELECT FROM public.qwiz_player_device_access d
   WHERE d.room_id=p.room_id AND d.player_id=p.id AND d.user_id=$2::text::uuid))
 LIMIT 2
), c AS MATERIALIZED (
 SELECT r.*,p.id AS player,p.team_id,
 public.qwiz_penalty_for_question(r.id,p.team_id,r.question_index) AS penalty
 FROM r LEFT JOIN p ON true
)
SELECT phase='question' AND NOT public.qwiz_party_paused(id)
 AND coalesce(ends_at>at,cinema_mode='waiting' AND cinema_wait_until>at,false),
 question_index,question,player::text,team_id::text,
 coalesce(public.qwiz_answer_eligible(id,player,question_index),false),
 CASE WHEN $3::jsonb ? 'expected_question_generation' OR $3::jsonb ? 'expected_question_index'
 THEN coalesce(jsonb_typeof($3->'expected_question_generation')='string'
 AND ($3->>'expected_question_generation')=qwiz_question_generation::text
 AND ($3->'expected_question_index')=to_jsonb(question_index),false)
 ELSE true END,
 coalesce(question->'flag_memory'->>'seconds' IS NOT NULL AND
 at<ends_at-make_interval(secs=>(question->>'duration')::int-(question->'flag_memory'->>'seconds')::int),false),
 coalesce(penalty->>'kind'='time_fog' AND at>=ends_at-make_interval(secs=>(penalty->>'cut_seconds')::double precision),false),
 CASE WHEN penalty->>'kind'='blind_zone' THEN penalty->'allowed_indices' END,
 pg_column_size($3::jsonb), at<to_timestamp($4::bigint::double precision),ends_at IS NOT NULL,
 CASE WHEN $5::text IS NULL THEN true
   ELSE public.qwiz_fixture_answer_session_valid($5::text::uuid,$2::text::uuid,at) END
FROM c
"#;

// Only persistence is batched. Rust still validates the request and grades
// before passing typed values while the canonical room lock is held.
const PERSIST: &str = r#"
SELECT public.qwiz_fixture_persist_answer($1::text::uuid,$2::text::uuid,$3,$4,$5,$6,$7::jsonb,$8::text::uuid,$9)
"#;
const NORM: &str = r#"
SELECT coalesce(array_agg(CASE WHEN $2::bool THEN lower(btrim(item))
 ELSE public.qwiz_normalize_answer(item) END ORDER BY pos),'{}')
FROM unnest($1::text[]) WITH ORDINALITY AS s(item,pos)
"#;

impl PublicAnswer {
    /// Deliberately refuse attachment outside the dedicated disposable fixture.
    pub fn attach(db: &mut Client) -> Result<Self, Error> {
        Self::attach_inner(db, false)
    }

    pub(super) fn attach_sessions(db: &mut Client) -> Result<Self, Error> {
        Self::attach_inner(db, true)
    }

    fn attach_inner(db: &mut Client, sessions_required: bool) -> Result<Self, Error> {
        let isolated: bool = db.query_one(
          "SELECT current_database()='qwiz_geo_stand' AND inet_server_addr() IS NOT DISTINCT FROM '127.0.0.1'::inet AND to_regclass('public.qwiz_rust_public_answer_fixture') IS NOT NULL AND (NOT $1::bool OR current_user='qwiz_fixture_answer_runtime')", &[&sessions_required]
        )?.get(0);
        if !isolated { return Err(Error::NotIsolated); }
        Ok(Self {
            lock: db.prepare(LOCK)?,
            context: db.prepare(CONTEXT)?,
            persist: db.prepare(PERSIST)?,
            grader: Grader::attach(db, NORM, false)?,
            sessions_required,
        })
    }

    /// The caller can only obtain Verified through the existing pinned JWT verifier.
    /// No client-provided player/team identity or correctness is consumed.
    pub fn submit(&self, db: &mut Client, who: &Verified, room: &str, payload: &Value) -> Result<Value, Error> {
        if !jwt::uuid(room) || !payload.is_object() { return Err(Error::Invalid); }
        let expiry = i64::try_from(who.exp).map_err(|_| Error::Denied)?;
        let mut tx = db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        let locked: bool = tx.query_one(&self.lock, &[&room])?.get(0);
        if !locked { return Err(Error::Closed); }
        // The extra check lives in the existing fresh context query. A share
        // lock serializes answer admission with revocation until commit.
        let sid = self.sessions_required.then_some(who.session_id.as_str());
        let rows = tx.query(&self.context, &[&room,&who.sub,&payload,&expiry,&sid])?;
        // Ambiguous device mapping must never pick an arbitrary player.
        if rows.len()!=1 { return Err(Error::Denied); }
        let row=&rows[0];
        if !row.get::<_,bool>(11) || !row.get::<_,bool>(13) {
            return Err(if self.sessions_required { Error::Session } else { Error::Denied });
        }
        if row.get::<_,i32>(10)>4096 { return Err(Error::Invalid); }
        if !row.get::<_,bool>(0) { return Err(Error::Closed); }
        let player: String = row.get::<_,Option<String>>(3).ok_or(Error::Denied)?;
        if !row.get::<_,bool>(6) { return Err(Error::Stale); }
        if !row.get::<_,bool>(5) { return Err(Error::Ineligible); }
        let team: String = row.get::<_,Option<String>>(4).ok_or(Error::Ineligible)?;
        if row.get::<_,bool>(7) { return Err(Error::FlagLocked); }
        if row.get::<_,bool>(8) { return Err(Error::TimeFog); }
        let q: Value = row.get::<_,Option<Value>>(2).ok_or(Error::Invalid)?;
        let blind = row.get::<_,Option<Value>>(9).map(|p| {
            p.as_array().ok_or(Error::Unsupported)?.iter()
                .map(|v| v.as_u64().and_then(|i|u32::try_from(i).ok()).ok_or(Error::Unsupported))
                .collect::<Result<Vec<_>,_>>()
        }).transpose()?;
        let verdict = self.grader.grade(&mut tx,&q,payload,blind.as_deref())?;
        let index: i32 = row.get(1);
        let persisted: bool = tx.query_one(&self.persist,&[&room,&player,&index,
            &(verdict.choice as i32),&verdict.correct,&(verdict.points as i32),
            &payload,&team,&row.get::<_,bool>(12)])?.get(0);
        if !persisted { return Err(Error::Duplicate); }
        tx.commit()?;
        Ok(json!({"accepted":true}))
    }
}

pub(super) struct LegacyOracle(Statement);

impl LegacyOracle {
    pub(super) fn attach(db: &mut Client) -> Result<Self, Error> {
        let isolated: bool = db.query_one(
          "SELECT current_database()='qwiz_geo_stand' AND inet_server_addr() IS NOT DISTINCT FROM '127.0.0.1'::inet
           AND to_regclass('public.qwiz_rust_public_answer_fixture') IS NOT NULL AND current_user='qwiz_fixture_answer_oracle'",
          &[])?.get(0);
        if !isolated { return Err(Error::NotIsolated); }
        Ok(Self(db.prepare("SELECT public.qwiz_fixture_legacy_answer($1::text::uuid,$2::jsonb,$3::text::uuid,$4::text::uuid,$5::bigint)")?))
    }

    pub(super) fn submit(&self, db: &mut Client, who: &Verified, room: &str, p: &Value) -> Result<Value, Error> {
        let expiry = i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let result = db.query_one(&self.0,&[&room,p,&who.session_id,&who.sub,&expiry]);
        match result {
            Ok(row) => Ok(row.get(0)),
            Err(e) => {
                if let Some(pg) = e.as_db_error() {
                    match pg.code().code() {
                        "28000" => return Err(Error::Session),
                        "22023" => return Err(Error::Stale),
                        _ => {}
                    }
                    match pg.message() {
                        "Время ответа завершено" => return Err(Error::Closed),
                        "Ответ уже принят" => return Err(Error::Duplicate),
                        "Участник не найден" => return Err(Error::Denied),
                        "Этот раунд вам недоступен" => return Err(Error::Ineligible),
                        _ => {}
                    }
                }
                Err(Error::Database)
            }
        }
    }
}
