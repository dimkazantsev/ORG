//! Durable phase router on the opt-in stand only. No network event source.
use crate::{
    geo_pg_stand::{guard_database, Error},
    geo_phase::{self, Activity, Card, Phase},
    geography::Mode,
};
use postgres::{Client, Statement};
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
SELECT phase->'Intermission', question_index,
  timeline->((phase#>>'{Intermission,card}')::int),
  CASE WHEN phase#>>'{Intermission,kind}'='round_stats'
       THEN timeline->((phase#>>'{Intermission,card}')::int+1) END
 , bound
FROM qwiz_geo_stand.runtime_rooms
WHERE id=$1 AND generation=$2 AND NOT paused AND phase ? 'Intermission'
  AND (CASE WHEN $3::boolean THEN phase#>>'{Intermission,settings,arcade_mode}'='russia_map'
              AND phase#>>'{Intermission,kind}' NOT IN ('card_intro','round_stats')
       ELSE deadline_us<=(extract(epoch FROM clock_timestamp())*1000000)::bigint END)
FOR UPDATE SKIP LOCKED
"#;

const APPLY: &str = r#"
WITH wall AS MATERIALIZED (
  SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint AS now_us
), moved AS (
  UPDATE qwiz_geo_stand.runtime_rooms
  SET generation=generation+1, phase=$3, entered_us=wall.now_us,
      deadline_us=wall.now_us+$4::bigint*1000000,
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
  SET generation=$3, accepting=$4::integer IS NOT NULL,
      card=coalesce($4,r.card), deadline_us=coalesce($5::bigint,0), pause_remaining_ms=NULL,
      question_seconds=coalesce($7,r.question_seconds), answer_seconds=coalesce($8,r.answer_seconds),
      modes=coalesce($9,r.modes)
  WHERE r.id=$1 AND r.generation=$2 AND (
    $4::integer IS NULL OR (EXISTS (SELECT FROM qwiz_geo_stand.memberships WHERE room=$1 AND eligible)
      AND NOT EXISTS (
        SELECT FROM qwiz_geo_stand.memberships m
        LEFT JOIN qwiz_geo_stand.runs n ON (n.room,n.card,n.generation,n.player)=($1,$4,$3,m.player)
        WHERE m.room=$1 AND m.eligible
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
    apply: Statement,
    bind_lock: Statement,
    sync: Statement,
}

impl<'a> Driver<'a> {
    pub fn attach(db: &'a mut Client) -> Result<Self, Error> {
        guard_database(db)?;
        Self::attach_validated(db)
    }

    pub(crate) fn attach_validated(db: &'a mut Client) -> Result<Self, Error> {
        let lock = db.prepare(LOCK)?;
        let apply = db.prepare(APPLY)?;
        let bind_lock = db.prepare(BIND_LOCK)?;
        let sync = db.prepare(SYNC)?;
        Ok(Self {
            db,
            lock,
            apply,
            bind_lock,
            sync,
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
        let active: Activity =
            serde_json::from_value(row.get(0)).map_err(|_| Error::InvalidInput)?;
        let card = |index| -> Result<Option<Card>, Error> {
            row.get::<_, Option<Value>>(index)
                .map(serde_json::from_value)
                .transpose()
                .map_err(|_| Error::InvalidInput)
        };
        let Some(next) =
            geo_phase::from_cards(&active, card(2)?.as_ref(), card(3)?.as_ref(), row.get(1))
                .map_err(|_| Error::InvalidInput)?
        else {
            tx.commit()?;
            return Ok(None);
        };
        let question = match &next.phase {
            Phase::Countdown { question } => Some(*question),
            _ => None,
        };
        let wire: Value = serde_json::to_value(&next.phase).map_err(|_| Error::InvalidInput)?;
        let seconds = next.seconds.map(i64::from);
        let reason = if completion { "complete" } else { "deadline" };
        let row = tx.query_one(
            &self.apply,
            &[&room, &generation, &wire, &seconds, &reason, &question],
        )?;
        if bound {
            let map = MapStart::for_phase(&next.phase)?;
            let phase = match next.phase {
                Phase::Intermission(_) => "intermission",
                Phase::Countdown { .. } => "countdown",
                Phase::Finished => "finished",
            };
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
                // A missing deck cannot publish an active geography phase.
                tx.rollback()?;
                return Ok(None);
            }
        }
        let applied = Applied {
            generation: row.get(0),
            deadline_us: row.get(1),
            phase: next.phase,
        };
        tx.commit()?;
        Ok(Some(applied))
    }
}
