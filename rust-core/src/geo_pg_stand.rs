//! Experimental transaction adapter for the disposable geography PostgreSQL stand.
//! Not an HTTP endpoint and not compatible with the live Supabase schema.
use crate::geo_phase_pg::{Driver, Trigger};
use crate::geography::{Mode, RestoredDeck, Run, StepInput};
use postgres::{Client, Statement};
use serde_json::{json, Value};

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    WrongDatabase,
    Denied,
    InvalidInput,
    AdmissionClosed,
    Stale,
    StaleControl,
    Conflict,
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
#[cfg(feature = "http-stand")]
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum ArcadeKind { Secret, Blitz, Captain, Roulette }
#[cfg(feature = "http-stand")]
impl ArcadeKind {
    fn parse(kind:&str)->Option<Self>{
        match kind{"secret"=>Some(Self::Secret),"blitz"=>Some(Self::Blitz),"captain"=>Some(Self::Captain),"roulette"=>Some(Self::Roulette),_=>None}
    }
}
// Worker-local bounded hints contain no private data or snapshots.
// Each selected reader independently checks live room, card and authorization.
#[cfg(feature = "http-stand")]
#[derive(Default)]
struct ArcadeHints(std::collections::HashMap<String,ArcadeKind>);
#[cfg(feature = "http-stand")]
impl ArcadeHints {
    fn get(&self,code:&str)->Option<ArcadeKind>{self.0.get(code).copied()}
    fn remember(&mut self,code:&str,kind:ArcadeKind){
        if self.0.len()>=64&&!self.0.contains_key(code){self.0.clear();}
        self.0.insert(code.to_owned(),kind);
    }
    fn forget(&mut self,code:&str){self.0.remove(code);}
}
pub struct Adapter<'a> {
    db: &'a mut Client,
    authorize: Statement,
    receipt: Statement,
    #[cfg(feature = "http-stand")]
    verified: (Statement, Statement, Statement, Statement, Statement),
    #[cfg(feature = "http-stand")]
    ordinary: Option<crate::ordinary_pg_stand::Ordinary>,
    #[cfg(feature = "http-stand")]
    ordinary_view: Option<crate::ordinary_view::View>,
    #[cfg(feature = "http-stand")]
    student_identity: Option<crate::student_identity::Identity>,
    #[cfg(feature = "http-stand")]
    ordinary_control: Option<crate::ordinary_control::Control>,
    #[cfg(feature = "http-stand")]
    secret: Option<crate::secret_pg_stand::Rpc>,
    #[cfg(feature = "http-stand")]
    bonus: Option<crate::bonus_pg_stand::Rpc>,
    #[cfg(feature = "http-stand")]
    blitz: Option<crate::blitz_pg_stand::Rpc>,
    #[cfg(feature = "http-stand")]
    captain: Option<crate::captain_pg_stand::Rpc>,
    #[cfg(feature = "http-stand")]
    roulette: Option<crate::roulette_pg_stand::Rpc>,
    #[cfg(feature = "http-stand")]
    noise: Option<crate::noise_pg_stand::Rpc>,
    #[cfg(feature = "http-stand")]
    arcade_kind: Option<Statement>,
    #[cfg(feature = "http-stand")]
    arcade_hints: ArcadeHints,
    #[cfg(feature = "http-stand")]
    room_events: Option<crate::room_events::Events>,
    write: Statement,
    write_finish: Statement,
    close_stage: Statement,
    advance: Statement,
}

const AUTH_LOCK: &str = r#"
WITH scope AS MATERIALIZED (
SELECT m.player,m.team,m.eligible,qwiz_geo_stand.card_skipped(g.id,g.card,m.player) AS card_excluded,g.id AS room,g.card,g.accepting,g.paused,
       g.deadline_us,g.question_seconds,g.answer_seconds,g.modes,g.pause_remaining_ms,g.generation
FROM qwiz_geo_stand.sessions s
JOIN qwiz_geo_stand.memberships m ON m.subject=s.subject AND m.room=$2
JOIN qwiz_geo_stand.rooms g ON g.id=m.room
WHERE s.digest=sha256($1::bytea) AND s.expires_at>clock_timestamp()
FOR SHARE OF s,m,g
)
SELECT y.player,y.team,y.accepting,y.paused,y.deadline_us,y.question_seconds,y.answer_seconds,y.modes,
       r.deck::text,r.current_index,r.score,r.correct,r.updated_us,c.name,y.eligible AND NOT y.card_excluded,y.pause_remaining_ms,y.card,y.generation,y.room,y.card_excluded
FROM scope y
LEFT JOIN LATERAL (
   SELECT * FROM qwiz_geo_stand.runs x
   WHERE (x.room,x.card,x.player)=(y.room,y.card,y.player) AND y.card=$3 AND x.generation=$4 AND y.generation=$4 AND y.eligible AND NOT y.card_excluded AND y.accepting
   FOR UPDATE OF x
) r ON true
LEFT JOIN qwiz_geo_stand.catalog c ON
   r.deck->r.current_index->>'mode'='locate' AND c.id=r.deck->r.current_index->>'answer'
"#;

#[cfg(feature = "http-stand")]
const AUTH_VERIFIED: &str = r#"
WITH scope AS MATERIALIZED (
SELECT m.player,m.team,m.eligible,qwiz_geo_stand.card_skipped(g.id,g.card,m.player) AS card_excluded,g.id AS room,g.card,g.accepting,g.paused,
       g.deadline_us,g.question_seconds,g.answer_seconds,g.modes,g.pause_remaining_ms,g.generation
FROM qwiz_geo_stand.auth_sessions s
JOIN qwiz_geo_stand.player_access a ON a.user_id=s.user_id AND a.room=$3
JOIN qwiz_geo_stand.memberships m ON (m.room,m.subject)=(a.room,a.player_subject)
JOIN qwiz_geo_stand.rooms g ON g.id=m.room
WHERE s.id=$1 AND s.user_id=$2 AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
FOR SHARE OF s,a,m,g
)
SELECT y.player,y.team,y.accepting,y.paused,y.deadline_us,y.question_seconds,y.answer_seconds,y.modes,
       r.deck::text,r.current_index,r.score,r.correct,r.updated_us,c.name,y.eligible AND NOT y.card_excluded,y.pause_remaining_ms,y.card,y.generation,y.room,y.card_excluded
FROM scope y
LEFT JOIN LATERAL (
   SELECT * FROM qwiz_geo_stand.runs x
   WHERE (x.room,x.card,x.player)=(y.room,y.card,y.player) AND y.card=$4 AND x.generation=$5 AND y.generation=$5 AND y.eligible AND NOT y.card_excluded AND y.accepting
   FOR UPDATE OF x
) r ON true
LEFT JOIN qwiz_geo_stand.catalog c ON
   r.deck->r.current_index->>'mode'='locate' AND c.id=r.deck->r.current_index->>'answer'
"#;

#[cfg(feature = "http-stand")]
fn auth_for_uuid() -> String {
    AUTH_VERIFIED
        .replace(
            "JOIN qwiz_geo_stand.player_access a ON a.user_id=s.user_id AND a.room=$3",
            "JOIN qwiz_geo_stand.room_alias z ON z.public_id=$3::text::uuid
         JOIN qwiz_geo_stand.player_access a ON a.user_id=s.user_id AND a.room=z.room",
        )
        .replace("FOR SHARE OF s,a,m,g", "FOR SHARE OF s,a,m,g,z")
}

#[cfg(feature = "http-stand")]
fn read_for_uuid() -> String {
    // A single read statement, no FOR SHARE, run lock or write fallback.
    auth_for_uuid()
        .replace(
            "FOR SHARE OF s,a,m,g,z",
            "AND clock_timestamp()<to_timestamp($4::bigint::double precision)",
        )
        .replace(
            " AND y.card=$4 AND x.generation=$5 AND y.generation=$5",
            " AND x.generation=y.generation AND y.generation>0",
        )
        .replace("FOR UPDATE OF x", "")
        .replace(
            "y.generation,y.room",
            "y.generation,y.room,(extract(epoch FROM clock_timestamp())*1000000)::bigint",
        )
}

#[cfg(feature = "http-stand")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct QuestionContext {
    pub card: i32,
    pub generation: i64,
    pub index: i32,
}

#[cfg(feature = "http-stand")]
pub(super) struct RpcPlay<'a> {
    pub room: &'a str,
    pub context: QuestionContext,
    pub request_id: [u8; 16],
    pub answer: Option<&'a str>,
}

#[cfg(feature = "http-stand")]
pub(super) struct GeoRead {
    pub response: Value,
    pub context: Option<QuestionContext>,
}

#[cfg(feature = "http-stand")]
const PEEK_VERIFIED: &str = r#"
WITH wall AS MATERIALIZED (SELECT clock_timestamp() AS at)
SELECT (extract(epoch FROM wall.at)*1000000)::bigint,
       p.expected_index,p.answer_digest=sha256(convert_to($6::text,'UTF8')) AS same_answer,p.payload
FROM wall CROSS JOIN qwiz_geo_stand.auth_sessions s
LEFT JOIN qwiz_geo_stand.receipts p ON
   (p.room,p.card,p.player,p.request_id)=($2,$3,$4,$5) AND p.generation=$8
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
        public_room: Option<&'a str>,
    },
}

// Read the receipt after taking the run lock. Under READ COMMITTED this
// statement can see a duplicate committed just as the lock was released.
const PEEK: &str = r#"
SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint AS now_us,
       p.expected_index,p.answer_digest=sha256(convert_to($6::text,'UTF8')) AS same_answer,p.payload
FROM qwiz_geo_stand.sessions s
LEFT JOIN qwiz_geo_stand.receipts p ON
   (p.room,p.card,p.player,p.request_id)=($2,$3,$4,$5) AND p.generation=$7
WHERE s.digest=sha256($1::bytea) AND s.expires_at>clock_timestamp()
"#;

const WRITE: &str = r#"
WITH r AS (
    UPDATE qwiz_geo_stand.runs SET current_index=$4,score=$5,correct=$6,updated_us=$7
    WHERE (room,card,player,generation)=($1,$2,$3,$14) RETURNING 1
), t AS (
    UPDATE qwiz_geo_stand.teams SET score=score+$9::integer
    WHERE (room,id)=($1,$8) AND $9::integer<>0 AND EXISTS(SELECT FROM r) RETURNING 1
), p AS (
    INSERT INTO qwiz_geo_stand.receipts(room,card,player,request_id,expected_index,answer_digest,payload,generation)
    SELECT $1,$2,$3,$10,$11,sha256(convert_to($12::text,'UTF8')),$13,$14
    WHERE EXISTS(SELECT FROM r) AND ($9::integer=0 OR EXISTS(SELECT FROM t))
    RETURNING 1
)
SELECT EXISTS(SELECT FROM p)
"#;

// Appended only on a player's last accepted answer. Serialize finishers
// on a per-(room, card) marker, not by upgrading the shared room lock.
const FINISH_WRITE_TAIL: &str = r#"
, gate AS (
    INSERT INTO qwiz_geo_stand.finish_gate AS g(room,card,generation)
    SELECT $1,$2,$14 WHERE EXISTS(SELECT FROM p)
    ON CONFLICT (room,card,generation) DO UPDATE SET advanced_us=g.advanced_us
    RETURNING 1
)
SELECT EXISTS(SELECT FROM gate)
"#;

// This must follow the marker write as a new SQL statement. READ COMMITTED
// takes a fresh snapshot here, AFTER the previous finisher commits. A check in
// the upsert's statement could miss a simultaneous last answer on another team.
const CLOSE_STAGE: &str = r#"
UPDATE qwiz_geo_stand.finish_gate g
SET advanced_us=(extract(epoch FROM clock_timestamp())*1000000)::bigint
WHERE (g.room,g.card,g.generation)=($1,$2,$3) AND g.advanced_us IS NULL
  AND coalesce((
    SELECT bool_and(CASE WHEN jsonb_typeof(r.deck)='array'
      THEN jsonb_array_length(r.deck)>0 AND r.current_index>=jsonb_array_length(r.deck)
      ELSE false END)
    FROM qwiz_geo_stand.memberships m
    LEFT JOIN qwiz_geo_stand.runs r
      ON (r.room,r.card,r.player,r.generation)=(m.room,g.card,m.player,g.generation)
    WHERE m.room=g.room AND m.eligible AND NOT qwiz_geo_stand.card_skipped(g.room,g.card,m.player)
  ),false)
RETURNING g.generation>0 OR EXISTS(SELECT FROM qwiz_geo_stand.stage_links l WHERE (l.room,l.from_card)=(g.room,g.card))
"#;

// One guarded server event. No polling and no client-facing endpoint.
const ADVANCE: &str = r#"
WITH locked AS MATERIALIZED (
    SELECT id,card,deadline_us FROM qwiz_geo_stand.rooms
    WHERE (id,card)=($1,$2) AND accepting AND NOT paused AND generation=0
    FOR UPDATE SKIP LOCKED
), candidate AS MATERIALIZED (
    SELECT r.id,r.card,l.next_card,l.duration_seconds,l.next_title,l.next_count,
           (extract(epoch FROM clock_timestamp())*1000000)::bigint AS opened,
           g.advanced_us IS NOT NULL AS complete,r.deadline_us
    FROM locked r
    JOIN qwiz_geo_stand.stage_links l ON (l.room,l.from_card)=(r.id,r.card)
    LEFT JOIN qwiz_geo_stand.finish_gate g ON (g.room,g.card)=(r.id,r.card) AND g.generation=0
    WHERE NOT EXISTS (
      SELECT FROM qwiz_geo_stand.memberships m
      LEFT JOIN qwiz_geo_stand.runs n ON (n.room,n.card,n.player)=(r.id,l.next_card,m.player) AND n.generation=0
      WHERE m.room=r.id AND m.eligible AND NOT qwiz_geo_stand.card_skipped(r.id,l.next_card,m.player)
        AND NOT coalesce(CASE WHEN jsonb_typeof(n.deck)='array'
          THEN jsonb_array_length(n.deck)>0 AND n.current_index=0
          ELSE false END,false)
    )
), moved AS (
    UPDATE qwiz_geo_stand.rooms r
    SET card=c.next_card, deadline_us=c.opened+c.duration_seconds::bigint*1000000,
        pause_remaining_ms=NULL
    FROM candidate c WHERE r.id=c.id AND r.card=c.card
       AND (c.complete OR c.deadline_us<=c.opened)
    RETURNING c.*
), clocks AS (
    UPDATE qwiz_geo_stand.runs n SET updated_us=m.opened
    FROM moved m WHERE (n.room,n.card)=(m.id,m.next_card) AND n.generation=0
), projector AS (
    UPDATE qwiz_geo_stand.projection_meta p SET title=m.next_title,configured_count=m.next_count
    FROM moved m WHERE p.room=m.id AND p.mode='russia_map'
)
INSERT INTO qwiz_geo_stand.stage_transitions(room,from_card,next_card,opened_us,reason)
SELECT id,card,next_card,opened,CASE WHEN complete THEN 'complete' ELSE 'deadline' END
FROM moved
RETURNING next_card
"#;

#[derive(Debug, PartialEq, Eq)]
pub struct StageOpened {
    pub next_card: i32,
}

/// Trusted server-side event handler on the disposable stand.
/// A busy, stale, paused or not-ready stage produces no change.
pub struct StageDriver<'a> {
    db: &'a mut Client,
    advance: Statement,
}
impl<'a> StageDriver<'a> {
    pub fn attach(db: &'a mut Client) -> Result<Self, Error> {
        guard_database(db)?;
        let advance = db.prepare(ADVANCE)?;
        Ok(Self { db, advance })
    }
    pub fn advance(&mut self, room: i64, current_card: i32) -> Result<Option<StageOpened>, Error> {
        Ok(self
            .db
            .query_opt(&self.advance, &[&room, &current_card])?
            .map(|row| StageOpened {
                next_card: row.get(0),
            }))
    }
}

pub(crate) fn guard_database(db: &mut Client) -> Result<(), Error> {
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
SELECT m.title, m.configured_count, g.pause_remaining_ms, g.deadline_us,
       (extract(epoch FROM clock_timestamp())*1000000)::bigint,
       a.players, a.answered, a.correct, g.paused
FROM qwiz_geo_stand.projection_meta m
JOIN qwiz_geo_stand.rooms g ON g.id=m.room
CROSS JOIN LATERAL (
   SELECT count(*) AS players,coalesce(sum(current_index),0) AS answered,
          coalesce(sum(correct),0) AS correct
   FROM qwiz_geo_stand.runs n WHERE room=g.id AND card=g.card AND generation=g.generation
     AND NOT qwiz_geo_stand.card_skipped(g.id,g.card,n.player)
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
        read_projection(self.db, &self.read, code)
    }
}

fn read_projection(db: &mut Client, statement: &Statement, code: &str) -> Result<Value, Error> {
    if code.len() != 8
        || !code
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
    {
        return Ok(json!({"active":false}));
    }
    let Some(row) = db.query_opt(statement, &[&code])? else {
        return Ok(json!({"active":false}));
    };
    let paused: bool = row.get(8);
    let pause_ms: Option<i64> = row.get(2);
    let remaining_us = pause_ms
        .filter(|_| paused)
        .map(|ms| i128::from(ms) * 1_000)
        .unwrap_or_else(|| i128::from(row.get::<_, i64>(3)) - i128::from(row.get::<_, i64>(4)));
    let remaining = ((remaining_us.max(0) + 999_999) / 1_000_000).min(i128::from(i32::MAX)) as i32;
    Ok(json!({
        "active": true, "title":row.get::<_,Option<&str>>(0),
        "count":row.get::<_,Option<i32>>(1).unwrap_or(15).clamp(1,89),
        "paused":paused, "remaining":remaining,
        "players":row.get::<_,i64>(5), "answered":row.get::<_,i64>(6), "correct":row.get::<_,i64>(7)
    }))
}

impl<'a> Adapter<'a> {
    pub fn attach(db: &'a mut Client) -> Result<Self, Error> {
        guard_database(db)?;
        // Only the explicitly linked experimental rooms require both scopes.
        // Independent geography fixtures retain their original contracts.
        let linked:bool=db.query_one("SELECT to_regclass('qwiz_round_stand.geography_timeline') IS NOT NULL",&[])?.get(0);
        let legacy_guard="AND NOT EXISTS(SELECT FROM qwiz_round_stand.geography_timeline l WHERE l.geo_room=g.id)";
        let authorize_sql=if linked{AUTH_LOCK.replace("FOR SHARE OF s,m,g",&format!("{legacy_guard} FOR SHARE OF s,m,g"))}else{AUTH_LOCK.to_owned()};
        let authorize = db.prepare(&authorize_sql)?;
        let receipt = db.prepare(PEEK)?;
        #[cfg(feature = "http-stand")]
        let verified = {
            let scope=r#"AND NOT EXISTS(SELECT FROM qwiz_round_stand.geography_timeline l WHERE l.geo_room=g.id
                AND NOT EXISTS(SELECT FROM qwiz_round_stand.access oa
                JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(oa.room,oa.player)
                JOIN qwiz_geo_stand.import_player_alias ia ON ia.room=g.id AND ia.public_id=pd.public_id
                WHERE oa.room=l.room AND oa.user_id=s.user_id AND ia.player=m.player))"#;
            let auth=if linked{AUTH_VERIFIED.replace("FOR SHARE OF s,a,m,g",&format!("{legacy_guard} FOR SHARE OF s,a,m,g"))}else{AUTH_VERIFIED.to_owned()};
            let uuid=auth_for_uuid();
            let frozen="CASE WHEN y.paused THEN (SELECT l.paused_at_us FROM qwiz_round_stand.geography_timeline l WHERE (l.geo_room,l.card,l.geo_generation)=(y.room,y.card,y.generation) AND l.stage='playing') END";
            // Hold canonical identity/access rows through the write transaction.
            // Read-only projections retain the non-locking MVCC scope.
            let write_scope=scope.replace("AND ia.player=m.player))","AND ia.player=m.player FOR SHARE OF oa,pd,ia))");
            let uuid=if linked{uuid.replace("FOR SHARE OF s,a,m,g,z",&format!("{write_scope} FOR SHARE OF s,a,m,g,z"))
                .replace("y.card_excluded\nFROM scope y",&format!("y.card_excluded,{frozen}\nFROM scope y"))}else{uuid};
            let read=read_for_uuid();
            let read=if linked{read.replace("AND clock_timestamp()<to_timestamp($4::bigint::double precision)",&format!("{scope} AND clock_timestamp()<to_timestamp($4::bigint::double precision)"))
                .replace("y.generation,y.room,(extract(epoch FROM clock_timestamp())*1000000)::bigint",&format!("y.generation,y.room,coalesce({frozen},(extract(epoch FROM clock_timestamp())*1000000)::bigint)"))}else{read};
            let visibility=if linked{"  AND (NOT EXISTS(SELECT FROM qwiz_round_stand.geography_timeline l WHERE l.geo_room=g.id) OR EXISTS(SELECT FROM qwiz_round_stand.geography_timeline l JOIN qwiz_round_stand.display d ON d.room=l.room AND d.show_projector JOIN qwiz_round_stand.rooms o ON (o.id,o.generation)=(l.room,l.ordinary_generation) WHERE (l.geo_room,l.card,l.geo_generation)=(g.id,g.card,g.generation) AND l.stage='playing' AND o.phase='intermission'))"}else{""};
            (db.prepare(&auth)?,db.prepare(PEEK_VERIFIED)?,db.prepare(&uuid)?,db.prepare(&read)?,
             db.prepare(&format!("{PROJECT} AND g.generation>0 AND EXISTS (SELECT FROM qwiz_geo_stand.room_alias z WHERE z.room=g.id){visibility}"))?)
        };
        #[cfg(feature = "http-stand")]
        let ordinary = crate::ordinary_pg_stand::Ordinary::attach(db)?;
        #[cfg(feature = "http-stand")]
        let ordinary_view = crate::ordinary_view::View::attach(db)?;
        #[cfg(feature = "http-stand")]
        let student_identity = crate::student_identity::Identity::attach(db)?;
        #[cfg(feature = "http-stand")]
        let ordinary_control = crate::ordinary_control::Control::attach(db)?;
        #[cfg(feature = "http-stand")]
        let secret = crate::secret_pg_stand::Rpc::attach(db)?;
        #[cfg(feature = "http-stand")]
        let bonus = if secret.is_some(){Some(crate::bonus_pg_stand::Rpc::attach(db)?)}else{None};
        #[cfg(feature = "http-stand")]
        let blitz = crate::blitz_pg_stand::Rpc::attach(db)?;
        #[cfg(feature = "http-stand")]
        let captain = crate::captain_pg_stand::Rpc::attach(db)?;
        #[cfg(feature = "http-stand")]
        let roulette = crate::roulette_pg_stand::Rpc::attach(db)?;
        #[cfg(feature = "http-stand")]
        let noise = crate::noise_pg_stand::Rpc::attach(db)?;
        #[cfg(feature = "http-stand")]
        let room_events=crate::room_events::Events::attach(db)?;
        #[cfg(feature = "http-stand")]
        let arcade_kind=if secret.is_some(){Some(db.prepare("SELECT a.kind FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room JOIN qwiz_round_stand.ordinary_activity a ON a.room=r.id WHERE d.code=$1 AND r.phase='intermission'")?)}else{None};
        let write = db.prepare(WRITE)?;
        let write_finish = db.prepare(&format!(
            "{}{FINISH_WRITE_TAIL}",
            WRITE
                .strip_suffix("SELECT EXISTS(SELECT FROM p)\n")
                .ok_or(Error::Database)?
        ))?;
        let close_stage = db.prepare(CLOSE_STAGE)?;
        let advance = db.prepare(ADVANCE)?;
        Ok(Self {
            db,
            authorize,
            receipt,
            write,
            write_finish,
            close_stage,
            advance,
            #[cfg(feature = "http-stand")]
            verified,
            #[cfg(feature = "http-stand")]
            ordinary,
            #[cfg(feature = "http-stand")]
            ordinary_view,
            #[cfg(feature = "http-stand")]
            student_identity,
            #[cfg(feature = "http-stand")]
            ordinary_control,
            #[cfg(feature = "http-stand")]
            secret,
            #[cfg(feature = "http-stand")]
            bonus,
            #[cfg(feature = "http-stand")]
            blitz,
            #[cfg(feature = "http-stand")]
            captain,
            #[cfg(feature = "http-stand")]
            roulette,
            #[cfg(feature = "http-stand")]
            noise,
            #[cfg(feature = "http-stand")]
            arcade_kind,
            #[cfg(feature = "http-stand")]
            arcade_hints: ArcadeHints::default(),
            #[cfg(feature = "http-stand")]
            room_events,
        })
    }

    /// Session material belongs to the authorization transport, not the
    /// body. The player and team IDs are selected from locked DB membership.
    pub fn submit(&mut self, session: &[u8; 32], cmd: Submission<'_>) -> Result<Committed, Error> {
        self.submit_as(Identity::Opaque(session), cmd, 0)
    }

    /// Explicit stand-only authorization context for the currently displayed visit.
    /// Existing HTTP payloads stay on generation zero until their contract is migrated.
    pub fn submit_activation(
        &mut self,
        session: &[u8; 32],
        cmd: Submission<'_>,
        generation: i64,
    ) -> Result<Committed, Error> {
        if generation <= 0 {
            return Err(Error::InvalidInput);
        }
        self.submit_as(Identity::Opaque(session), cmd, generation)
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
        self.submit_as(
            Identity::Verified {
                sub,
                sid,
                expiry,
                public_room: None,
            },
            cmd,
            0,
        )
    }

    #[cfg(feature = "http-stand")]
    pub(super) fn submit_rpc(
        &mut self,
        sub: &str,
        sid: &str,
        expiry: u64,
        play: RpcPlay<'_>,
    ) -> Result<Committed, Error> {
        let RpcPlay {
            room: public_room,
            context,
            request_id,
            answer,
        } = play;
        let expiry = i64::try_from(expiry).map_err(|_| Error::Denied)?;
        if context.generation <= 0 || answer == Some("") {
            return Err(Error::InvalidInput);
        }
        self.submit_as(
            Identity::Verified {
                sub,
                sid,
                expiry,
                public_room: Some(public_room),
            },
            Submission {
                room: 0,
                card: context.card,
                expected_index: context.index,
                request_id,
                answer: answer.unwrap_or_default(),
            },
            context.generation,
        )
    }

    #[cfg(feature = "http-stand")]
    fn arcade_read_kind(&mut self,kind:ArcadeKind,code:&str,viewer:Option<&crate::ordinary_view::Viewer<'_>>)->Result<Option<Value>,Error>{
        match kind{
            ArcadeKind::Blitz=>self.blitz.as_ref().ok_or(Error::LegacyDeck)?.read(self.db,code,viewer),
            ArcadeKind::Captain=>self.captain.as_ref().ok_or(Error::LegacyDeck)?.read(self.db,code,viewer),
            ArcadeKind::Roulette=>self.roulette.as_ref().ok_or(Error::LegacyDeck)?.read(self.db,code,viewer),
            ArcadeKind::Secret=>{
                let identity=viewer.map(|v|crate::ordinary_view::Viewer{sid:v.sid,sub:v.sub,expiry:v.expiry});
                let value=self.secret.as_ref().ok_or(Error::LegacyDeck)?.read(self.db,code,identity,true)?;
                Ok((value["mode"]=="sequence_memory").then_some(value))
            }
        }
    }
    #[cfg(feature = "http-stand")]
    fn arcade_add_bonus(&mut self,code:&str,viewer:Option<&crate::ordinary_view::Viewer<'_>>,mut value:Value)->Result<Value,Error>{
        if value["bonus_pending"]==true{
            value["vote"]=self.bonus.as_ref().ok_or(Error::LegacyDeck)?.view(self.db,code,viewer)?;
        }
        Ok(value)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn secret_read_rpc(&mut self,code:&str,viewer:Option<crate::ordinary_view::Viewer<'_>>,arcade:bool)->Result<Value,Error>{
        if arcade {
            if let Some(kind)=self.arcade_hints.get(code){
                if let Some(value)=self.arcade_read_kind(kind,code,viewer.as_ref())?{
                    return self.arcade_add_bonus(code,viewer.as_ref(),value)
                }
                self.arcade_hints.forget(code);
            }
            if let Some(select)=self.arcade_kind.as_ref(){
                let kind=self.db.query_opt(select,&[&code])?.and_then(|r|ArcadeKind::parse(r.get::<_,&str>(0)));
                if let Some(kind)=kind{
                    if let Some(value)=self.arcade_read_kind(kind,code,viewer.as_ref())?{
                        self.arcade_hints.remember(code,kind);
                        return self.arcade_add_bonus(code,viewer.as_ref(),value)
                    }
                }
            }
        }
        // Preserve inactive/intro response and denial. Never cache absence.
        let identity=viewer.as_ref().map(|v|crate::ordinary_view::Viewer{sid:v.sid,sub:v.sub,expiry:v.expiry});
        let result=self.secret.as_ref().ok_or(Error::LegacyDeck)?.read(self.db,code,viewer,arcade)?;
        if arcade{
            if result["mode"]=="sequence_memory"{self.arcade_hints.remember(code,ArcadeKind::Secret);}
            self.arcade_add_bonus(code,identity.as_ref(),result)
        }else{Ok(result)}
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn room_events_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,room:&str,after:i64)->Result<Value,Error>{
        self.room_events.as_ref().ok_or(Error::LegacyDeck)?.read(self.db,who,room,after)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn projector_ticket_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,room:&str)->Result<Value,Error>{
        self.room_events.as_ref().ok_or(Error::LegacyDeck)?.issue(self.db,who,room)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn projector_events_rpc(&mut self,room:&str,ticket:&[u8;32],after:i64)->Result<Value,Error>{
        self.room_events.as_ref().ok_or(Error::LegacyDeck)?.read_projector(self.db,room,ticket,after)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn noise_read_rpc(&mut self,code:&str,viewer:Option<crate::ordinary_view::Viewer<'_>>)->Result<Value,Error>{
        self.noise.as_ref().ok_or(Error::LegacyDeck)?.read(self.db,code,viewer.as_ref())
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn noise_claim_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,attempt:&str,instance:&str)->Result<Value,Error>{
        self.noise.as_ref().ok_or(Error::LegacyDeck)?.claim(self.db,who,attempt,instance)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn noise_submit_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,attempt:&str,slot:i32,quiet:i32,observed:i32,instance:Option<&str>)->Result<Value,Error>{
        self.noise.as_ref().ok_or(Error::LegacyDeck)?.submit(self.db,who,attempt,slot,quiet,observed,instance)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn roulette_pick_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,room:&str,card:i32,slot:i32)->Result<Value,Error>{
        self.roulette.as_ref().ok_or(Error::LegacyDeck)?.pick(self.db,who,room,card,slot)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn captain_flip_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,room:&str,tile:u8)->Result<Value,Error>{
        self.captain.as_ref().ok_or(Error::LegacyDeck)?.flip(self.db,who,room,tile)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn blitz_vote_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,room:&str,choice:i32,phase:&str)->Result<Value,Error>{
        self.blitz.as_ref().ok_or(Error::LegacyDeck)?.vote(self.db,who,room,choice,phase)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn bonus_vote_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,room:&str,choice:&str)->Result<Value,Error>{self.bonus.as_ref().ok_or(Error::LegacyDeck)?.vote(self.db,who,room,choice)}
    #[cfg(feature = "http-stand")]
    pub(super) fn secret_submit_rpc(&mut self,who:crate::ordinary_view::Viewer<'_>,room:&str,answer:&[String])->Result<Value,Error>{
        self.secret.as_ref().ok_or(Error::LegacyDeck)?.submit(self.db,who,room,answer)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn ordinary_join_rpc(&mut self,viewer:crate::ordinary_view::Viewer<'_>,code:&str,name:&str,group:&str,team:Option<&str>,inviter:Option<&str>)->Result<Value,crate::ordinary_pg_stand::Error>{
        self.ordinary_view.as_ref().ok_or(crate::ordinary_pg_stand::Error::Legacy)?.join(self.db,viewer,code,name,group,team,inviter)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn student_identity_rpc(&mut self,viewer:crate::ordinary_view::Viewer<'_>,action:crate::student_identity::Action)->Result<Value,crate::ordinary_pg_stand::Error>{
        self.student_identity.as_ref().ok_or(crate::ordinary_pg_stand::Error::Legacy)?.execute(self.db,viewer,action)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn ordinary_verdict_rpc(&mut self,room:&str,index:i32,viewer:crate::ordinary_view::Viewer<'_>)->Result<Value,crate::ordinary_pg_stand::Error>{
        self.ordinary_view.as_ref().ok_or(crate::ordinary_pg_stand::Error::Legacy)?.verdict(self.db,room,index,viewer)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn host_directory_rpc(&mut self,viewer:crate::ordinary_view::Viewer<'_>,archive_preview:bool)->Result<Value,crate::ordinary_pg_stand::Error>{
        self.ordinary_view.as_ref().ok_or(crate::ordinary_pg_stand::Error::Legacy)?.host_directory(self.db,viewer,archive_preview)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn audience_active_room_rpc(&mut self)->Result<Value,crate::ordinary_pg_stand::Error>{
        self.ordinary_view.as_ref().ok_or(crate::ordinary_pg_stand::Error::Legacy)?.audience_active_room(self.db)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn projector_preferences_rpc(&mut self,viewer:crate::ordinary_view::Viewer<'_>,room:&str,enabled:Option<bool>,volume:Option<i16>,music:Option<bool>,music_only:bool)->Result<Value,crate::ordinary_pg_stand::Error>{
        self.ordinary_view.as_ref().ok_or(crate::ordinary_pg_stand::Error::Legacy)?.projector_preferences(self.db,viewer,room,enabled,volume,music,music_only)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn cinema_ready_rpc(&mut self,code:&str,index:i32,expected:&str,mode:&str,key:Option<&str>,viewer:Option<crate::ordinary_view::Viewer<'_>>)->Result<Value,Error>{
        if self.ordinary_view.is_none(){return Err(Error::LegacyDeck)}
        crate::ordinary_clock::cinema_ready(self.db,code,index,expected,mode,key,viewer.map(|v|(v.sid,v.sub,v.expiry))).map(Value::Bool)
    }
    #[cfg(feature = "http-stand")]
    pub(super) fn ordinary_view_rpc(
        &mut self,
        code: &str,
        viewer: Option<crate::ordinary_view::Viewer<'_>>,
    ) -> Result<Value, crate::ordinary_pg_stand::Error> {
        self.ordinary_view
            .as_ref()
            .ok_or(crate::ordinary_pg_stand::Error::Legacy)?
            .read(self.db, code, viewer)
    }

    #[cfg(feature = "http-stand")]
    pub(super) fn ordinary_rpc(
        &mut self,
        a: crate::ordinary_pg_stand::Submission<'_>,
    ) -> Result<Value, crate::ordinary_pg_stand::Error> {
        self.ordinary
            .as_ref()
            .ok_or(crate::ordinary_pg_stand::Error::Legacy)?
            .submit(self.db, a)
    }

    #[cfg(feature = "http-stand")]
    pub(super) fn host_rpc(
        &mut self,
        sub: &str,
        sid: &str,
        expiry: u64,
        selector: &str,
        revision: Option<&str>,
        action: Option<&str>,
    ) -> Result<Value, Error> {
        let who = crate::geo_phase_pg::Host {
            sub,
            sid,
            expiry: i64::try_from(expiry).map_err(|_| Error::Denied)?,
        };
        if let Some(control) = &self.ordinary_control {
            if control.owns(self.db, selector, revision.is_some())? {
                if let Some(revision) = revision {
                    return control.apply(self.db, who, selector, action.ok_or(Error::InvalidInput)?, revision);
                }
                let view = self.ordinary_view.as_ref().ok_or(Error::LegacyDeck)?
                    .read(self.db, selector, Some(crate::ordinary_view::Viewer{sid, sub, expiry}))
                    .map_err(|e| match e {
                        crate::ordinary_pg_stand::Error::Denied => Error::Denied,
                        crate::ordinary_pg_stand::Error::Database => Error::Database,
                        _ => Error::LegacyDeck,
                    })?;
                if view["host"] != true {return Err(Error::Denied)}
                return Ok(view);
            }
        }
        match (revision,action) {
            (Some(revision),Some("next")) => crate::geo_phase_pg::host_next(self.db, who, selector, revision),
            (None,None) => crate::geo_phase_pg::host_state(self.db, who, selector),
            _ => Err(Error::LegacyDeck),
        }
    }

    #[cfg(feature = "http-stand")]
    pub(super) fn projection_rpc(&mut self, code: &str) -> Result<Value, Error> {
        read_projection(self.db, &self.verified.4, code)
    }

    #[cfg(feature = "http-stand")]
    pub(super) fn read_rpc(
        &mut self,
        sub: &str,
        sid: &str,
        expiry: u64,
        public_room: &str,
    ) -> Result<GeoRead, Error> {
        let expiry = i64::try_from(expiry).map_err(|_| Error::Denied)?;
        let row = self
            .db
            .query_opt(&self.verified.3, &[&sid, &sub, &public_room, &expiry])?
            .ok_or(Error::Denied)?;
        let generation: i64 = row.get(17);
        if generation == 0 {
            return Err(Error::LegacyDeck);
        }
        let without_context = |response| {
            Ok(GeoRead {
                response,
                context: None,
            })
        };
        if !row.get::<_, bool>(2) {
            return without_context(json!({"active":false}));
        }
        if !row.get::<_, bool>(14) {
            return without_context(json!({"active":false,"eligible":false}));
        }
        // An activation with no prepared deck remains on the fallback, never initializes implicitly.
        let index = row.get::<_, Option<i32>>(9).ok_or(Error::LegacyDeck)?;
        let now: i64 = row.get(19);
        let paused: bool = row.get(3);
        let whole = room_remaining(now, row.get(4), row.get(15), paused);
        let modes: Vec<String> = row.get(7);
        let modes = modes
            .iter()
            .map(|s| Mode::parse(s))
            .collect::<Option<Vec<_>>>()
            .ok_or(Error::LegacyDeck)?;
        let deck = RestoredDeck::decode(row.get(8), &modes).map_err(|_| Error::LegacyDeck)?;
        if index < 0 || index as usize > deck.len() {
            return Err(Error::LegacyDeck);
        }
        let ctx = QuestionContext {
            card: row.get(16),
            generation,
            index,
        };
        let start: i64 = row.get(12);
        let seconds: i32 = row.get(5);
        let elapsed = (i128::from(now) - i128::from(start)).max(0);
        let finished = index as usize == deck.len();
        if whole > 0 && !paused && !finished && elapsed >= i128::from(seconds) * 1_000_000 {
            return Ok(GeoRead {
                response: json!({"active":true,"_write_required":true}),
                context: Some(ctx),
            });
        }
        let open = whole > 0 && !finished;
        let remaining =
            i128::from(whole).min((i128::from(seconds) - (elapsed + 999_999) / 1_000_000).max(0));
        let question = public_question(&deck, open.then_some(index as usize))?;
        Ok(GeoRead {
            response: json!({"active":true,"open":open,"paused":paused,"remaining":remaining as u32,
            "index":index,"total":deck.len(),"question_seconds":seconds,"answer_seconds":row.get::<_,i32>(6),
            "score":row.get::<_,i32>(10),"correct":row.get::<_,i32>(11),"finished":finished,
            "last_correct":null,"timed_out":false,"last_award":0,"last_answer":null,"question":question}),
            context: Some(ctx),
        })
    }

    fn submit_as(
        &mut self,
        identity: Identity<'_>,
        cmd: Submission<'_>,
        generation: i64,
    ) -> Result<Committed, Error> {
        #[cfg(feature = "http-stand")]
        let adjustment = cmd.answer.is_empty()
            && matches!(
                identity,
                Identity::Verified {
                    public_room: Some(_),
                    ..
                }
            );
        #[cfg(not(feature = "http-stand"))]
        let adjustment = false;
        if cmd.card < 0
            || cmd.expected_index < 0
            || (!adjustment && cmd.answer.is_empty())
            || cmd.answer.len() > 800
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
            Identity::Opaque(session) => tx.query_opt(
                &self.authorize,
                &[&session, &cmd.room, &cmd.card, &generation],
            ),
            #[cfg(feature = "http-stand")]
            Identity::Verified {
                sub,
                sid,
                public_room: Some(uuid),
                ..
            } => tx.query_opt(
                &self.verified.2,
                &[&sid, &sub, &uuid, &cmd.card, &generation],
            ),
            #[cfg(feature = "http-stand")]
            Identity::Verified { sub, sid, .. } => tx.query_opt(
                &self.verified.0,
                &[&sid, &sub, &cmd.room, &cmd.card, &generation],
            ),
        }?
        .ok_or(Error::Denied)?;
        let room: i64 = row.get(18);
        let player: i64 = row.get(0);
        let team: i64 = row.get(1);
        let old = match identity {
            Identity::Opaque(session) => tx.query_opt(
                &self.receipt,
                &[
                    &session,
                    &room,
                    &cmd.card,
                    &player,
                    &request,
                    &cmd.answer,
                    &generation,
                ],
            ),
            #[cfg(feature = "http-stand")]
            Identity::Verified { sid, expiry, .. } => tx.query_opt(
                &self.verified.1,
                &[
                    &sid,
                    &room,
                    &cmd.card,
                    &player,
                    &request,
                    &cmd.answer,
                    &expiry,
                    &generation,
                ],
            ),
        }?
        .ok_or(Error::Denied)?;
        let accepting: bool = row.get(2);
        let eligible: bool = row.get(14);
        // A card-scoped penalty denies mutations, unlike legacy global
        // ineligibility (which retains its inactive response contract).
        if row.get::<_, bool>(19) {
            return Err(Error::Denied);
        }
        // The legacy inactive response is kept at generation zero. For
        // versioned visits an eligible member can still replay the exact receipt.
        if (generation == 0 && !accepting) || !eligible {
            let response = if !accepting {
                json!({"active":false})
            } else {
                json!({"active":false,"eligible":false})
            };
            tx.commit()?;
            return Ok(Committed {
                replayed: false,
                response,
            });
        }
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
        if row.get::<_, i32>(16) != cmd.card || row.get::<_, i64>(17) != generation {
            // An authorized matching receipt remains replayable after handoff.
            // A new submission to the previous card is still denied.
            return Err(Error::Denied);
        }
        if !accepting {
            tx.commit()?;
            return Ok(Committed {
                replayed: false,
                response: json!({"active":false}),
            });
        }
        let paused: bool = row.get(3);
        let now_us: i64 = if paused && row.len()>20 {row.get::<_,Option<i64>>(20).unwrap_or_else(||old.get(0))}else{old.get(0)};
        let remaining_secs = room_remaining(now_us, row.get(4), row.get(15), paused);
        let index = row.get::<_, Option<i32>>(9).ok_or(Error::LegacyDeck)?;
        let modes: Vec<String> = row.get(7);
        let modes = modes
            .iter()
            .map(|s| Mode::parse(s))
            .collect::<Option<Vec<_>>>()
            .ok_or(Error::LegacyDeck)?;
        let deck = RestoredDeck::decode(row.get(8), &modes).map_err(|_| Error::LegacyDeck)?;
        if index as usize > deck.len() {
            return Err(Error::LegacyDeck);
        }
        let can_progress = !paused && remaining_secs != 0 && (index as usize) < deck.len();
        if can_progress && index != cmd.expected_index {
            return Err(Error::Stale);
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
                    paused,
                    answer: (can_progress && !adjustment).then_some(cmd.answer),
                },
                |_| catalog_label,
            )
            .map_err(|_| Error::LegacyDeck)?;
        let question = public_question(&deck, plan.question_index)?;
        let last = plan.reveal.as_ref().map(|a| {
            json!({"correct":a.correct,"correct_text":a.correct_text,
            "correct_region_id":a.correct_region_id,"selected_region_id":a.selected_region_id})
        });
        // SQL rounds elapsed time upward just after resetting a timed-out
        // question. Keep that first visible second on the wire; the durable
        // start of the next question and the pure timer stay unchanged.
        let remaining = if plan.timed_out {
            plan.remaining_secs.min(question_seconds.saturating_sub(1))
        } else {
            plan.remaining_secs
        };
        let payload = json!({"active":true,"open":plan.was_open,"paused":paused,"remaining":remaining,
            "index":plan.next.index,"total":deck.len(),"question_seconds":question_seconds,"answer_seconds":answer_seconds,
            "score":plan.next.score,"correct":plan.next.correct,"finished":plan.next.index>=deck.len(),
            "last_correct":plan.last_correct,"timed_out":plan.timed_out,"last_award":plan.points_delta,
            "last_answer":last,"question":question});
        if !can_progress || adjustment && !plan.timed_out {
            tx.commit()?;
            return Ok(Committed {
                replayed: false,
                response: payload,
            });
        }
        let next_index = i32::try_from(plan.next.index).map_err(|_| Error::LegacyDeck)?;
        let next_correct = i32::try_from(plan.next.correct).map_err(|_| Error::LegacyDeck)?;
        let write = if plan.check_early_finish {
            &self.write_finish
        } else {
            &self.write
        };
        let ok: bool = tx
            .query_one(
                write,
                &[
                    &room,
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
                    &generation,
                ],
            )?
            .get(0);
        if !ok {
            return Err(Error::Database);
        }
        let advance = plan.check_early_finish
            && tx
                .query_opt(&self.close_stage, &[&room, &cmd.card, &generation])?
                .is_some_and(|r| r.get::<_, bool>(0));
        tx.commit()?;
        // No shared-to-exclusive lock upgrade in the answer transaction.
        // The durable marker remains if the immediate attempt is busy or fails.
        if advance {
            let result = if generation > 0 {
                Driver::attach_validated(self.db)
                    .and_then(|mut driver| {
                        driver.advance(room, generation, Trigger::GeographyComplete)
                    })
                    .map(|_| ())
            } else {
                self.db
                    .query_opt(&self.advance, &[&room, &cmd.card])
                    .map(|_| ())
                    .map_err(Error::from)
            };
            if result.is_err() {
                eprintln!("Geography stand successor attempt failed; completion remains durable.");
            }
        }
        Ok(Committed {
            replayed: false,
            response: payload,
        })
    }
}

fn room_remaining(now_us: i64, deadline: i64, pause_ms: Option<i64>, paused: bool) -> u32 {
    let left = pause_ms
        .filter(|_| paused)
        .map_or_else(
            || i128::from(deadline) - i128::from(now_us),
            |ms| i128::from(ms) * 1_000,
        )
        .max(0);
    ((left + 999_999) / 1_000_000).min(i128::from(u32::MAX)) as u32
}

fn public_question(deck: &RestoredDeck<'_>, index: Option<usize>) -> Result<Option<Value>, Error> {
    let Some(i) = index else { return Ok(None) };
    deck.public_json(i)
        .map_err(|_| Error::LegacyDeck)?
        .map(|s| serde_json::from_str::<Value>(&s))
        .transpose()
        .map_err(|_| Error::LegacyDeck)
}

#[cfg(all(test,feature="http-stand"))]
mod arcade_hint_tests{
 use super::*;
 #[test]
 fn bounded_hints_and_explicit_invalidation(){
  let mut h=ArcadeHints::default();
  h.remember("ROOM",ArcadeKind::Blitz);assert_eq!(h.get("ROOM"),Some(ArcadeKind::Blitz));
  h.forget("ROOM");assert_eq!(h.get("ROOM"),None);
  for i in 0..64{h.remember(&format!("room-{i}"),ArcadeKind::Captain);}
  h.remember("new",ArcadeKind::Roulette);
  assert_eq!(h.0.len(),1);assert_eq!(h.get("new"),Some(ArcadeKind::Roulette));
  assert_eq!(ArcadeKind::parse("secret"),Some(ArcadeKind::Secret));
  assert_eq!(ArcadeKind::parse("noise"),None);
 }
}
