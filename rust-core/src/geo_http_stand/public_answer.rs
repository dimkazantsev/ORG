//! Isolated public-schema answer adapter. Not registered on the HTTP router.
//! Reuses native grading and the shared legacy room transition primitives.
use super::{jwt::{self, Verified}, public_answer_http::{micros, AnswerSample}};
use std::time::Instant;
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
    context: Statement,
    persist: Statement,
    grader: Grader,
    sessions_required: bool,
}

// The fixture gets a fresh PostgreSQL snapshot after the room lock in a
// separate internal command, without spending a second socket round trip.
const CONTEXT: &str = r#"
SELECT * FROM public.qwiz_fixture_answer_context($1::text::uuid,$2::text::uuid,$3::jsonb,$4::bigint,$5::text::uuid,$6::bool)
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
            context: db.prepare(CONTEXT)?,
            persist: db.prepare(PERSIST)?,
            grader: Grader::attach(db, NORM, false)?,
            sessions_required,
        })
    }

    /// The caller can only obtain Verified through the existing pinned JWT verifier.
    /// No client-provided player/team identity or correctness is consumed.
    pub fn submit(&self, db: &mut Client, who: &Verified, room: &str, payload: &Value) -> Result<Value, Error> {
        self.submit_measured(db,who,room,payload,None)
    }

    pub(super) fn submit_measured(&self, db: &mut Client, who: &Verified, room: &str,
        payload: &Value, mut trace: Option<&mut AnswerSample>) -> Result<Value, Error> {
        let measure = trace.is_some();
        let mut tick = measure.then(Instant::now);
        if !jwt::uuid(room) || !payload.is_object() { return Err(Error::Invalid); }
        let expiry = i64::try_from(who.exp).map_err(|_| Error::Denied)?;
        let mut tx = db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        if let Some(sample)=trace.as_deref_mut() { sample.begin_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        // The extra check lives in the existing fresh context query. A share
        // lock serializes answer admission with revocation until commit.
        let sid = self.sessions_required.then_some(who.session_id.as_str());
        let rows = tx.query(&self.context, &[&room,&who.sub,&payload,&expiry,&sid,&measure])?;
        if let Some(sample)=trace.as_deref_mut() { sample.context_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        if rows.is_empty() { return Err(Error::Closed); }
        // Ambiguous device mapping must never pick an arbitrary player.
        if rows.len()!=1 { return Err(Error::Denied); }
        let row=&rows[0];
        if let Some(sample)=trace.as_deref_mut() { sample.lock_us=row.get::<_,i64>(14).max(0) as u64; }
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
        if let Some(sample)=trace.as_deref_mut() { sample.grade_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        let index: i32 = row.get(1);
        let persisted: bool = tx.query_one(&self.persist,&[&room,&player,&index,
            &(verdict.choice as i32),&verdict.correct,&(verdict.points as i32),
            &payload,&team,&row.get::<_,bool>(12)])?.get(0);
        if !persisted { return Err(Error::Duplicate); }
        if let Some(sample)=trace.as_deref_mut() { sample.persist_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        tx.commit()?;
        if let Some(sample)=trace { sample.commit_us=micros(tick.unwrap()); }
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
