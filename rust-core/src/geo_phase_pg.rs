//! Durable phase router on the opt-in stand only. No network event source.
use crate::{
    geo_pg_stand::{guard_database, Error},
    geo_phase::{self, Activity, Card, Phase},
    geography::{Mode, RestoredDeck},
};
use postgres::{Client, Row, Statement, Transaction};
use serde_json::Value;

/// A trusted signal tagged with the room's persisted phase generation.
/// GeographyComplete must only be delivered after all eligible runs finish.
#[derive(Debug, Clone, Copy)]
pub enum Trigger {
    Deadline,
    GeographyComplete,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Applied {
    pub generation: i64,
    pub phase: Phase,
    pub deadline_us: Option<i64>,
}

const LOCK: &str = r#"
SELECT a.phase->'Intermission', a.question_index,
  coalesce(b.timeline,a.timeline)->((a.phase#>>'{Intermission,card}')::int),
  CASE WHEN a.phase#>>'{Intermission,kind}'='round_stats'
       THEN coalesce(b.timeline,a.timeline)->((a.phase#>>'{Intermission,card}')::int+1) END,
  a.bound,b.room IS NOT NULL
FROM qwiz_geo_stand.runtime_rooms a
LEFT JOIN qwiz_geo_stand.room_build_snapshot b ON b.room=a.id AND a.bound
WHERE a.id=$1 AND a.generation=$2 AND NOT a.paused AND a.phase ? 'Intermission'
  AND (CASE WHEN $3::boolean THEN a.phase#>>'{Intermission,settings,arcade_mode}'='russia_map'
              AND a.phase#>>'{Intermission,kind}' NOT IN ('card_intro','round_stats')
       ELSE a.deadline_us<=(extract(epoch FROM clock_timestamp())*1000000)::bigint END)
FOR UPDATE OF a SKIP LOCKED
"#;

const APPLY: &str = r#"
WITH wall AS MATERIALIZED (
  SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint AS now_us
), moved AS (
  UPDATE qwiz_geo_stand.runtime_rooms
  SET generation=generation+1, phase=$3, entered_us=wall.now_us,
      deadline_us=wall.now_us+$4::bigint*1000000, paused=false, paused_at_us=NULL,
      question_index=coalesce($6,question_index)
  FROM wall WHERE id=$1 AND generation=$2
  RETURNING id,generation,phase,entered_us,deadline_us
)
INSERT INTO qwiz_geo_stand.runtime_phase_events(room,generation,phase,entered_us,deadline_us,reason)
SELECT id,generation,phase,entered_us,deadline_us,$5 FROM moved
RETURNING generation,deadline_us,entered_us
"#;

// Runtime room first, answer room second. Answer writes never lock the
// runtime row and attempt a handoff only after committing their receipt.
const BIND_LOCK: &str = r#"
SELECT 1 FROM qwiz_geo_stand.rooms r
WHERE r.id=$1 AND r.generation=$2 AND NOT r.paused
  AND (NOT $3::bool OR (r.accepting AND EXISTS (
    SELECT FROM qwiz_geo_stand.finish_gate f
    WHERE (f.room,f.card,f.generation)=(r.id,r.card,r.generation)
      AND f.advanced_us IS NOT NULL
  )))
FOR UPDATE SKIP LOCKED
"#;

const SYNC: &str = r#"
WITH mirrored AS (
  UPDATE qwiz_geo_stand.rooms r
  SET generation=$3, paused=false, accepting=$4::integer IS NOT NULL,
      card=coalesce($4,r.card), deadline_us=coalesce($5::bigint,0), pause_remaining_ms=NULL,
      question_seconds=coalesce($7,r.question_seconds), answer_seconds=coalesce($8,r.answer_seconds),
      modes=coalesce($9,r.modes)
  WHERE r.id=$1 AND r.generation=$2 AND (
    $4::integer IS NULL OR (EXISTS (SELECT FROM qwiz_geo_stand.memberships WHERE room=$1 AND eligible)
      AND NOT EXISTS (
        SELECT FROM qwiz_geo_stand.memberships m
        LEFT JOIN qwiz_geo_stand.runs n ON (n.room,n.card,n.generation,n.player)=($1,$4,$3,m.player)
        WHERE m.room=$1 AND m.eligible AND NOT qwiz_geo_stand.card_skipped($1,$4,m.player)
          AND NOT coalesce(CASE WHEN jsonb_typeof(n.deck)='array' THEN jsonb_array_length(n.deck)>0
              AND n.current_index=0 AND n.score=0 AND n.correct=0 ELSE false END,false)
      )
    )
  ) RETURNING r.id
), clocks AS (
  UPDATE qwiz_geo_stand.runs n SET updated_us=$6
  FROM mirrored m WHERE (n.room,n.card,n.generation)=(m.id,$4,$3)
), projector AS (
  UPDATE qwiz_geo_stand.projection_meta p
  SET phase=$10, mode=CASE WHEN $4::integer IS NULL THEN '' ELSE 'russia_map' END,
      title=$11, configured_count=$12
  FROM mirrored m WHERE p.room=m.id
)
SELECT EXISTS(SELECT FROM mirrored)
"#;

const ARCHIVED: &str = r#"
SELECT m.player,s.tasks::text
FROM qwiz_geo_stand.memberships m
LEFT JOIN qwiz_geo_stand.saved_geo_decks s ON (s.room,s.card,s.player)=(m.room,$2,m.player)
WHERE m.room=$1 AND m.eligible AND NOT qwiz_geo_stand.card_skipped($1,$2,m.player) AND NOT EXISTS (
  SELECT FROM qwiz_geo_stand.runs n WHERE (n.room,n.card,n.generation,n.player)=(m.room,$2,$3,m.player)
)
ORDER BY m.player LIMIT 101
"#;
const RESTORE: &str = r#"
INSERT INTO qwiz_geo_stand.runs(room,card,generation,player,deck,updated_us)
SELECT $1,$2,$3,x.player,x.tasks::jsonb,0
FROM unnest($4::bigint[],$5::text[]) AS x(player,tasks)
"#;

// Navigation revision deliberately excludes player indices: a player answer
// must not invalidate the current host control.
#[cfg(feature = "http-stand")]
const HOST_SELECT: &str = r#"
SELECT a.phase->'Intermission',a.question_index,
  b.timeline->((a.phase#>>'{Intermission,card}')::int),
  CASE WHEN a.phase#>>'{Intermission,kind}'='round_stats'
       THEN b.timeline->((a.phase#>>'{Intermission,card}')::int+1) END,
  a.id,a.generation, a.paused,a.host_steps,
  md5(concat_ws('|',z.public_id,a.generation,a.entered_us,a.deadline_us,a.paused,a.host_steps)) AS revision,a.phase
FROM qwiz_geo_stand.room_alias z
JOIN qwiz_geo_stand.runtime_rooms a ON a.id=z.room AND a.bound
JOIN qwiz_geo_stand.room_build_snapshot b ON b.room=a.id
JOIN qwiz_geo_stand.host_owners h ON h.room=a.id AND h.owner_id=$2
JOIN qwiz_geo_stand.host_admins d ON d.user_id=h.owner_id
JOIN qwiz_geo_stand.auth_sessions s ON s.user_id=d.user_id AND s.id=$1
WHERE (s.not_after IS NULL OR s.not_after>clock_timestamp())
  AND clock_timestamp()<to_timestamp($3::bigint::double precision)
"#;

#[cfg(feature = "http-stand")]
const HOST_SKIP: &str = r#"
WITH wall AS MATERIALIZED (SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint AS at),
stepped AS (
 UPDATE qwiz_geo_stand.runs n
 SET current_index=n.current_index+1, updated_us=wall.at
 FROM wall WHERE (n.room,n.card,n.generation)=($1,$2,$3)
   AND NOT qwiz_geo_stand.card_skipped($1,$2,n.player)
   AND n.current_index<jsonb_array_length(n.deck)
 RETURNING 1
), marker AS (
 UPDATE qwiz_geo_stand.runtime_rooms a SET host_steps=host_steps+1,paused=false,paused_at_us=NULL
 WHERE a.id=$1 AND EXISTS(SELECT FROM stepped) RETURNING a.deadline_us
), resumed AS (
 UPDATE qwiz_geo_stand.rooms r SET paused=false,pause_remaining_ms=NULL,
   deadline_us=coalesce(m.deadline_us,r.deadline_us)
 FROM marker m WHERE r.id=$1
)
SELECT EXISTS(SELECT FROM stepped)
"#;

fn next_from(row: &Row, archived: bool) -> Result<Option<geo_phase::Next>, Error> {
    let Some(state) = row.get::<_, Option<Value>>(0) else {
        return Ok(None);
    };
    let active: Activity = serde_json::from_value(state).map_err(|_| Error::InvalidInput)?;
    let card = |index| -> Result<Option<Card>, Error> {
        row.get::<_, Option<Value>>(index)
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| Error::InvalidInput)
    };
    let current = card(2)?;
    if archived
        && active.kind == "card_intro"
        && !current.as_ref().is_some_and(|c| {
            c.kind == active.settings["queued_kind"]
                && c.settings == active.settings["queued_settings"]
                && c.title == active.title
        })
    {
        return Err(Error::LegacyDeck);
    }
    geo_phase::from_cards(&active, current.as_ref(), card(3)?.as_ref(), row.get(1))
        .map_err(|_| Error::InvalidInput)
}

struct Writes {
    apply: Statement,
    sync: Statement,
    archive: Statement,
    restore: Statement,
}

impl Writes {
    fn attach(db: &mut impl postgres::GenericClient) -> Result<Self, Error> {
        Ok(Self {
            apply: db.prepare(APPLY)?,
            sync: db.prepare(SYNC)?,
            archive: db.prepare(ARCHIVED)?,
            restore: db.prepare(RESTORE)?,
        })
    }

    fn restore_decks(
        &self,
        tx: &mut Transaction<'_>,
        room: i64,
        generation: i64,
        map: &MapStart<'_>,
    ) -> Result<bool, Error> {
        let rows = tx.query(&self.archive, &[&room, &map.card, &generation])?;
        if rows.is_empty() {
            return Ok(true);
        }
        if rows.len() > 100 {
            return Ok(false);
        }
        let allowed = map
            .modes
            .iter()
            .filter_map(|m| Mode::parse(m))
            .collect::<Vec<_>>();
        let mut ids = Vec::with_capacity(rows.len());
        let mut decks = Vec::with_capacity(rows.len());
        for row in &rows {
            let Some(deck) = row.get::<_, Option<&str>>(1) else {
                return Ok(false);
            };
            if RestoredDeck::decode(deck, &allowed).is_err() {
                return Ok(false);
            }
            ids.push(row.get::<_, i64>(0));
            decks.push(deck);
        }
        // Copy all missing authoritative sets in one statement. No SQL on
        // the participant path, no regeneration and no partial activation.
        Ok(tx.execute(
            &self.restore,
            &[&room, &map.card, &generation, &ids, &decks],
        )? == rows.len() as u64)
    }

    fn apply(
        &self,
        tx: &mut Transaction<'_>,
        room: i64,
        generation: i64,
        bound: bool,
        reason: &str,
        next: geo_phase::Next,
    ) -> Result<Option<Applied>, Error> {
        let map = if bound {
            MapStart::for_phase(&next.phase)?
        } else {
            None
        };
        if let Some(ref m) = map {
            let next_generation = generation.checked_add(1).ok_or(Error::InvalidInput)?;
            if !self.restore_decks(tx, room, next_generation, m)? {
                return Ok(None);
            }
        }
        let question = match &next.phase {
            Phase::Countdown { question } => Some(*question),
            _ => None,
        };
        let wire: Value = serde_json::to_value(&next.phase).map_err(|_| Error::InvalidInput)?;
        let seconds = next.seconds.map(i64::from);
        let row = tx.query_one(
            &self.apply,
            &[&room, &generation, &wire, &seconds, &reason, &question],
        )?;
        if bound {
            let phase = phase_name(&next.phase);
            let moved: bool = tx
                .query_one(
                    &self.sync,
                    &[
                        &room,
                        &generation,
                        &row.get::<_, i64>(0),
                        &map.as_ref().map(|x| x.card),
                        &row.get::<_, Option<i64>>(1),
                        &row.get::<_, i64>(2),
                        &map.as_ref().map(|x| x.question_seconds),
                        &map.as_ref().map(|x| x.answer_seconds),
                        &map.as_ref().map(|x| &x.modes),
                        &phase,
                        &map.as_ref().map(|x| x.title),
                        &map.as_ref().map(|x| x.count),
                    ],
                )?
                .get(0);
            if !moved {
                return Ok(None);
            }
        }
        Ok(Some(Applied {
            generation: row.get(0),
            deadline_us: row.get(1),
            phase: next.phase,
        }))
    }
}

fn phase_name(phase: &Phase) -> &'static str {
    match phase {
        Phase::Intermission(_) => "intermission",
        Phase::Countdown { .. } => "countdown",
        Phase::Finished => "finished",
    }
}

struct MapStart<'a> {
    card: i32,
    question_seconds: i32,
    answer_seconds: i32,
    modes: Vec<&'a str>,
    title: &'a str,
    count: i32,
}

impl<'a> MapStart<'a> {
    fn for_phase(phase: &'a Phase) -> Result<Option<Self>, Error> {
        let Phase::Intermission(a) = phase else {
            return Ok(None);
        };
        if a.settings["arcade_mode"] != "russia_map" {
            return Ok(None);
        }
        let modes = a.settings["geo_modes"]
            .as_array()
            .filter(|m| !m.is_empty())
            .ok_or(Error::InvalidInput)?
            .iter()
            .map(|m| {
                m.as_str()
                    .filter(|s| Mode::parse(s).is_some())
                    .ok_or(Error::InvalidInput)
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Some(Self {
            card: i32::try_from(a.card).map_err(|_| Error::InvalidInput)?,
            question_seconds: geo_phase::geo_question_seconds(&a.settings)
                .map_err(|_| Error::InvalidInput)?,
            answer_seconds: geo_phase::int(&a.settings, "answer_seconds", 8)
                .map_err(|_| Error::InvalidInput)?
                .clamp(1, 30),
            modes,
            title: &a.title,
            count: geo_phase::int(&a.settings, "geo_count", 15)
                .map_err(|_| Error::InvalidInput)?
                .clamp(1, 89),
        }))
    }
}

pub struct Driver<'a> {
    db: &'a mut Client,
    lock: Statement,
    bind_lock: Statement,
    writes: Writes,
}

impl<'a> Driver<'a> {
    pub fn attach(db: &'a mut Client) -> Result<Self, Error> {
        guard_database(db)?;
        Self::attach_validated(db)
    }
    pub(crate) fn attach_validated(db: &'a mut Client) -> Result<Self, Error> {
        let lock = db.prepare(LOCK)?;
        let bind_lock = db.prepare(BIND_LOCK)?;
        let writes = Writes::attach(db)?;
        Ok(Self {
            db,
            lock,
            bind_lock,
            writes,
        })
    }
    pub fn advance(
        &mut self,
        room: i64,
        generation: i64,
        trigger: Trigger,
    ) -> Result<Option<Applied>, Error> {
        let completion = matches!(trigger, Trigger::GeographyComplete);
        let mut tx = self.db.transaction()?;
        let Some(row) = tx.query_opt(&self.lock, &[&room, &generation, &completion])? else {
            tx.commit()?;
            return Ok(None);
        };
        let bound = row.get::<_, bool>(4);
        if bound
            && tx
                .query_opt(&self.bind_lock, &[&room, &generation, &completion])?
                .is_none()
        {
            tx.commit()?;
            return Ok(None);
        }
        let Some(next) = next_from(&row, row.get(5))? else {
            tx.commit()?;
            return Ok(None);
        };
        let moved = self.writes.apply(
            &mut tx,
            room,
            generation,
            bound,
            if completion { "complete" } else { "deadline" },
            next,
        )?;
        if moved.is_some() {
            tx.commit()?;
        } else {
            tx.rollback()?;
        }
        Ok(moved)
    }
}

#[cfg(feature = "http-stand")]
pub(crate) struct Host<'a> {
    pub sub: &'a str,
    pub sid: &'a str,
    pub expiry: i64,
}

#[cfg(feature = "http-stand")]
pub(crate) fn host_state(db: &mut Client, who: Host<'_>, code: &str) -> Result<Value, Error> {
    let s=format!("{HOST_SELECT} AND EXISTS(SELECT FROM qwiz_geo_stand.projection_meta p WHERE p.room=a.id AND p.code=$4)");
    let row = db
        .query_opt(&s, &[&who.sid, &who.sub, &who.expiry, &code])?
        .ok_or(Error::Denied)?;
    let phase: Phase = serde_json::from_value(row.get(9)).map_err(|_| Error::InvalidInput)?;
    let activity = match &phase {
        Phase::Intermission(a) => {
            serde_json::json!({"title":a.title,"type":a.kind,"card_position":a.card,"settings":a.settings})
        }
        _ => Value::Null,
    };
    Ok(
        serde_json::json!({"host":true,"phase":phase_name(&phase),"activity":activity,
        "paused":row.get::<_,bool>(6),"control_revision":row.get::<_,String>(8)}),
    )
}

#[cfg(feature = "http-stand")]
pub(crate) fn host_next(
    db: &mut Client,
    who: Host<'_>,
    public_room: &str,
    revision: &str,
) -> Result<Value, Error> {
    let guard = format!(
        "{HOST_SELECT} AND z.public_id=$4::text::uuid FOR UPDATE OF a FOR SHARE OF b,z,h,d,s"
    );
    let mut tx = db.transaction()?;
    let row = tx
        .query_opt(&guard, &[&who.sid, &who.sub, &who.expiry, &public_room])?
        .ok_or(Error::Denied)?;
    if revision != row.get::<_, &str>(8) {
        return Err(Error::StaleControl);
    }
    let room: i64 = row.get(4);
    let generation: i64 = row.get(5);
    // Lock in the same order as the scheduler. A pending answer may commit
    // before this, but cannot write through the moderator's transition.
    let r=tx.query_opt("SELECT card,accepting FROM qwiz_geo_stand.rooms WHERE id=$1 AND generation=$2 FOR UPDATE",
        &[&room,&generation])?.ok_or(Error::StaleControl)?;
    if r.get::<_, bool>(1) {
        let shape: Option<Value> = row.get(0);
        let card: i32 = r.get(0);
        if !shape.is_some_and(|a| a["settings"]["arcade_mode"] == "russia_map" && a["card"] == card)
        {
            return Err(Error::LegacyDeck);
        }
        let step: bool = tx
            .query_one(HOST_SKIP, &[&room, &card, &generation])?
            .get(0);
        if step {
            tx.commit()?;
            return Ok(serde_json::json!({"phase":"intermission","geo_advanced":true}));
        }
    }
    let next = next_from(&row, true)?.ok_or(Error::LegacyDeck)?;
    let writes = Writes::attach(&mut tx)?;
    let applied = writes
        .apply(&mut tx, room, generation, true, "host", next)?
        .ok_or(Error::LegacyDeck)?;
    tx.commit()?;
    Ok(serde_json::json!({"phase":phase_name(&applied.phase),"paused":false}))
}
