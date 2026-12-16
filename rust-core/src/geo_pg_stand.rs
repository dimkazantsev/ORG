//! Experimental transaction adapter for the disposable geography PostgreSQL stand.
//! Not an HTTP endpoint and not compatible with the live Supabase schema.
use crate::geography::{Mode, RestoredDeck, Run, StepInput};
use postgres::{Client, Statement};
use serde_json::{json, Value};

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    WrongDatabase,
    Denied,
    InvalidInput,
    Stale,
    Conflict,
    Paused,
    Closed,
    LegacyDeck,
    Database,
}
impl From<postgres::Error> for Error {
    fn from(_: postgres::Error) -> Self {
        Self::Database
    }
}
#[derive(Clone, Copy)]
pub struct Submission<'a> {
    pub room: i64,
    pub card: i32,
    pub expected_index: i32,
    pub request_id: [u8; 16],
    pub answer: &'a str,
}
#[derive(Debug)]
pub struct Committed {
    pub replayed: bool,
    pub response: Value,
}
pub struct Adapter<'a> {
    db: &'a mut Client,
    authorize: Statement,
    receipt: Statement,
    #[cfg(feature = "http-stand")]
    verified: (Statement, Statement),
    write: Statement,
}

const AUTH_LOCK: &str = r#"
SELECT m.player,m.team,g.accepting,g.paused,g.deadline_us,g.question_seconds,g.answer_seconds,g.modes,
       r.deck::text,r.current_index,r.score,r.correct,r.updated_us,c.name
FROM qwiz_geo_stand.sessions s
JOIN qwiz_geo_stand.memberships m ON m.subject=s.subject AND m.room=$2 AND m.eligible
JOIN qwiz_geo_stand.rooms g ON g.id=m.room AND g.card=$3
JOIN qwiz_geo_stand.runs r ON (r.room,r.card,r.player)=(g.id,g.card,m.player)
LEFT JOIN qwiz_geo_stand.catalog c ON
   r.deck->r.current_index->>'mode'='locate' AND c.id=r.deck->r.current_index->>'answer'
WHERE s.digest=sha256($1::bytea) AND s.expires_at>clock_timestamp()
FOR SHARE OF s,m,g FOR UPDATE OF r
"#;

#[cfg(feature = "http-stand")]
const AUTH_VERIFIED: &str = r#"
SELECT m.player,m.team,g.accepting,g.paused,g.deadline_us,g.question_seconds,g.answer_seconds,g.modes,
       r.deck::text,r.current_index,r.score,r.correct,r.updated_us,c.name
FROM qwiz_geo_stand.auth_sessions s
JOIN qwiz_geo_stand.player_access a ON a.user_id=s.user_id AND a.room=$3
JOIN qwiz_geo_stand.memberships m ON (m.room,m.subject)=(a.room,a.player_subject) AND m.eligible
JOIN qwiz_geo_stand.rooms g ON g.id=m.room AND g.card=$4
JOIN qwiz_geo_stand.runs r ON (r.room,r.card,r.player)=(g.id,g.card,m.player)
LEFT JOIN qwiz_geo_stand.catalog c ON
   r.deck->r.current_index->>'mode'='locate' AND c.id=r.deck->r.current_index->>'answer'
WHERE s.id=$1 AND s.user_id=$2 AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
FOR SHARE OF s,a,m,g FOR UPDATE OF r
"#;

#[cfg(feature = "http-stand")]
const PEEK_VERIFIED: &str = r#"
WITH wall AS MATERIALIZED (SELECT clock_timestamp() AS at)
SELECT (extract(epoch FROM wall.at)*1000000)::bigint,
       p.expected_index,p.answer_digest=sha256(convert_to($6::text,'UTF8')) AS same_answer,p.payload
FROM wall CROSS JOIN qwiz_geo_stand.auth_sessions s
LEFT JOIN qwiz_geo_stand.receipts p ON
   (p.room,p.card,p.player,p.request_id)=($2,$3,$4,$5)
WHERE s.id=$1 AND (s.not_after IS NULL OR s.not_after>wall.at)
  AND wall.at<to_timestamp($7::bigint::double precision)
"#;

enum Identity<'a> {
    Opaque(&'a [u8]),
    #[cfg(feature = "http-stand")]
    Verified {
        sub: &'a str,
        sid: &'a str,
        expiry: i64,
    },
}

// Read the receipt after taking the run lock. Under READ COMMITTED this
// statement can see a duplicate committed just as the lock was released.
const PEEK: &str = r#"
SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint AS now_us,
       p.expected_index,p.answer_digest=sha256(convert_to($6::text,'UTF8')) AS same_answer,p.payload
FROM qwiz_geo_stand.sessions s
LEFT JOIN qwiz_geo_stand.receipts p ON
   (p.room,p.card,p.player,p.request_id)=($2,$3,$4,$5)
WHERE s.digest=sha256($1::bytea) AND s.expires_at>clock_timestamp()
"#;

const WRITE: &str = r#"
WITH r AS (
    UPDATE qwiz_geo_stand.runs SET current_index=$4,score=$5,correct=$6,updated_us=$7
    WHERE (room,card,player)=($1,$2,$3) RETURNING 1
), t AS (
    UPDATE qwiz_geo_stand.teams SET score=score+$9::integer
    WHERE (room,id)=($1,$8) AND $9::integer<>0 AND EXISTS(SELECT FROM r) RETURNING 1
), p AS (
    INSERT INTO qwiz_geo_stand.receipts(room,card,player,request_id,expected_index,answer_digest,payload)
    SELECT $1,$2,$3,$10,$11,sha256(convert_to($12::text,'UTF8')),$13
    WHERE EXISTS(SELECT FROM r) AND ($9::integer=0 OR EXISTS(SELECT FROM t))
    RETURNING 1
)
SELECT EXISTS(SELECT FROM p)
"#;

fn guard_database(db: &mut Client) -> Result<(), Error> {
    // Guard against accidentally using a general or live database. A test
    // runner creates the marker by explicit opt-in; this code never runs DDL.
    if db
        .query_one("SELECT current_database()", &[])?
        .get::<_, String>(0)
        != "qwiz_geo_stand"
    {
        return Err(Error::WrongDatabase);
    }
    let marker = db
        .query_opt(
            "SELECT version FROM qwiz_geo_stand.marker WHERE version='geo-stand-v1'",
            &[],
        )
        .map_err(|_| Error::WrongDatabase)?;
    if marker.is_none() {
        return Err(Error::WrongDatabase);
    }
    Ok(())
}

/// Isolated native equivalent of the projector read. Never wired to live traffic.
pub struct Projector<'a> {
    db: &'a mut Client,
    read: Statement,
}

const PROJECT: &str = r#"
SELECT m.title, m.configured_count, m.pause_remaining_ms, g.deadline_us,
       (extract(epoch FROM clock_timestamp())*1000000)::bigint,
       a.players, a.answered, a.correct
FROM qwiz_geo_stand.projection_meta m
JOIN qwiz_geo_stand.rooms g ON g.id=m.room
CROSS JOIN LATERAL (
   SELECT count(*) AS players,coalesce(sum(current_index),0) AS answered,
          coalesce(sum(correct),0) AS correct
   FROM qwiz_geo_stand.runs WHERE room=g.id AND card=g.card
) a
WHERE m.code=$1 AND m.phase='intermission' AND m.mode='russia_map'
"#;

impl<'a> Projector<'a> {
    pub fn attach(db: &'a mut Client) -> Result<Self, Error> {
        guard_database(db)?;
        let read = db.prepare(PROJECT)?;
        Ok(Self { db, read })
    }

    pub fn read(&mut self, code: &str) -> Result<Value, Error> {
        if code.len() != 8
            || !code
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
        {
            return Ok(json!({"active":false}));
        }
        let Some(row) = self.db.query_opt(&self.read, &[&code])? else {
            return Ok(json!({"active":false}));
        };
        let paused: Option<i64> = row.get(2);
        let remaining_us = paused
            .map(|ms| i128::from(ms) * 1_000)
            .unwrap_or_else(|| i128::from(row.get::<_, i64>(3)) - i128::from(row.get::<_, i64>(4)));
        let remaining =
            ((remaining_us.max(0) + 999_999) / 1_000_000).min(i128::from(i32::MAX)) as i32;
        Ok(json!({
            "active": true, "title":row.get::<_,Option<&str>>(0),
            "count":row.get::<_,Option<i32>>(1).unwrap_or(15).clamp(1,89),
            "paused":paused.is_some(), "remaining":remaining,
            "players":row.get::<_,i64>(5), "answered":row.get::<_,i64>(6), "correct":row.get::<_,i64>(7)
        }))
    }
}

impl<'a> Adapter<'a> {
    pub fn attach(db: &'a mut Client) -> Result<Self, Error> {
        guard_database(db)?;
        let authorize = db.prepare(AUTH_LOCK)?;
        let receipt = db.prepare(PEEK)?;
        #[cfg(feature = "http-stand")]
        let verified = (db.prepare(AUTH_VERIFIED)?, db.prepare(PEEK_VERIFIED)?);
        let write = db.prepare(WRITE)?;
        Ok(Self {
            db,
            authorize,
            receipt,
            write,
            #[cfg(feature = "http-stand")]
            verified,
        })
    }

    /// Session material belongs to the authorization transport, not the
    /// body. The player and team IDs are selected from locked DB membership.
    pub fn submit(&mut self, session: &[u8; 32], cmd: Submission<'_>) -> Result<Committed, Error> {
        self.submit_as(Identity::Opaque(session), cmd)
    }

    #[cfg(feature = "http-stand")]
    pub(super) fn submit_authenticated(
        &mut self,
        sub: &str,
        sid: &str,
        expiry: u64,
        cmd: Submission<'_>,
    ) -> Result<Committed, Error> {
        let expiry = i64::try_from(expiry).map_err(|_| Error::Denied)?;
        self.submit_as(Identity::Verified { sub, sid, expiry }, cmd)
    }

    fn submit_as(
        &mut self,
        identity: Identity<'_>,
        cmd: Submission<'_>,
    ) -> Result<Committed, Error> {
        if cmd.card < 0 || cmd.expected_index < 0 || cmd.answer.is_empty() || cmd.answer.len() > 800
        {
            return Err(Error::InvalidInput);
        }
        let request: &[u8] = &cmd.request_id;
        let mut tx = self
            .db
            .build_transaction()
            .isolation_level(postgres::IsolationLevel::ReadCommitted)
            .start()?;
        let row = match identity {
            Identity::Opaque(session) => {
                tx.query_opt(&self.authorize, &[&session, &cmd.room, &cmd.card])
            }
            #[cfg(feature = "http-stand")]
            Identity::Verified { sub, sid, .. } => {
                tx.query_opt(&self.verified.0, &[&sid, &sub, &cmd.room, &cmd.card])
            }
        }?
        .ok_or(Error::Denied)?;
        let player: i64 = row.get(0);
        let team: i64 = row.get(1);
        let old = match identity {
            Identity::Opaque(session) => tx.query_opt(
                &self.receipt,
                &[
                    &session,
                    &cmd.room,
                    &cmd.card,
                    &player,
                    &request,
                    &cmd.answer,
                ],
            ),
            #[cfg(feature = "http-stand")]
            Identity::Verified { sid, expiry, .. } => tx.query_opt(
                &self.verified.1,
                &[
                    &sid,
                    &cmd.room,
                    &cmd.card,
                    &player,
                    &request,
                    &cmd.answer,
                    &expiry,
                ],
            ),
        }?
        .ok_or(Error::Denied)?;
        if let Some(index) = old.get::<_, Option<i32>>(1) {
            if index != cmd.expected_index || old.get::<_, Option<bool>>(2) != Some(true) {
                return Err(Error::Conflict);
            }
            let response: Value = old.get(3);
            tx.commit()?;
            return Ok(Committed {
                replayed: true,
                response,
            });
        }
        if !row.get::<_, bool>(2) {
            return Err(Error::Closed);
        }
        if row.get::<_, bool>(3) {
            return Err(Error::Paused);
        }
        let now_us: i64 = old.get(0);
        let deadline: i64 = row.get(4);
        let left = (i128::from(deadline) - i128::from(now_us)).max(0);
        let remaining_secs = ((left + 999_999) / 1_000_000).min(i128::from(u32::MAX)) as u32;
        if remaining_secs == 0 {
            return Err(Error::Closed);
        }
        let index: i32 = row.get(9);
        if index != cmd.expected_index {
            return Err(Error::Stale);
        }
        let modes: Vec<String> = row.get(7);
        let modes = modes
            .iter()
            .map(|s| Mode::parse(s))
            .collect::<Option<Vec<_>>>()
            .ok_or(Error::LegacyDeck)?;
        let deck = RestoredDeck::decode(row.get(8), &modes).map_err(|_| Error::LegacyDeck)?;
        if index as usize >= deck.len() {
            return Err(Error::Closed);
        }
        let question_seconds = row.get::<_, i32>(5) as u32;
        let answer_seconds: i32 = row.get(6);
        let state = Run {
            index: index as usize,
            score: row.get(10),
            correct: row.get::<_, i32>(11) as u32,
            updated_us: row.get(12),
        };
        let catalog_label: Option<&str> = row.get(13);
        // AUTH_LOCK joined the current Locate answer by key. The core can
        // reveal only that question, including when multiple have expired.
        let plan = deck
            .plan_step(
                state,
                StepInput {
                    now_us,
                    room_remaining_secs: remaining_secs,
                    question_seconds,
                    paused: false,
                    answer: Some(cmd.answer),
                },
                |_| catalog_label,
            )
            .map_err(|_| Error::LegacyDeck)?;
        let question = match plan.question_index {
            Some(i) => deck
                .public_json(i)
                .map_err(|_| Error::LegacyDeck)?
                .map(|s| serde_json::from_str::<Value>(&s))
                .transpose()
                .map_err(|_| Error::LegacyDeck)?,
            None => None,
        };
        let last = plan.reveal.as_ref().map(|a| {
            json!({"correct":a.correct,"correct_text":a.correct_text,
            "correct_region_id":a.correct_region_id,"selected_region_id":a.selected_region_id})
        });
        let payload = json!({"active":true,"open":plan.was_open,"paused":false,"remaining":plan.remaining_secs,
            "index":plan.next.index,"total":deck.len(),"question_seconds":question_seconds,"answer_seconds":answer_seconds,
            "score":plan.next.score,"correct":plan.next.correct,"finished":plan.next.index>=deck.len(),
            "last_correct":plan.last_correct,"timed_out":plan.timed_out,"last_award":plan.points_delta,
            "last_answer":last,"question":question});
        let next_index = i32::try_from(plan.next.index).map_err(|_| Error::LegacyDeck)?;
        let next_correct = i32::try_from(plan.next.correct).map_err(|_| Error::LegacyDeck)?;
        let ok: bool = tx
            .query_one(
                &self.write,
                &[
                    &cmd.room,
                    &cmd.card,
                    &player,
                    &next_index,
                    &plan.next.score,
                    &next_correct,
                    &plan.next.updated_us,
                    &team,
                    &plan.points_delta,
                    &request,
                    &cmd.expected_index,
                    &cmd.answer,
                    &payload,
                ],
            )?
            .get(0);
        if !ok {
            return Err(Error::Database);
        }
        tx.commit()?;
        Ok(Committed {
            replayed: false,
            response: payload,
        })
    }
}
