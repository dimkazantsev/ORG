//! Durable phase router on the opt-in stand only. No network event source.
use crate::{
    geo_pg_stand::{guard_database, Error},
    geo_phase::{self, Activity, Card, Phase},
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
RETURNING generation,deadline_us
"#;

pub struct Driver<'a> {
    db: &'a mut Client,
    lock: Statement,
    apply: Statement,
}

impl<'a> Driver<'a> {
    pub fn attach(db: &'a mut Client) -> Result<Self, Error> {
        guard_database(db)?;
        let lock = db.prepare(LOCK)?;
        let apply = db.prepare(APPLY)?;
        Ok(Self { db, lock, apply })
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
        let applied = Applied {
            generation: row.get(0),
            deadline_us: row.get(1),
            phase: next.phase,
        };
        tx.commit()?;
        Ok(Some(applied))
    }
}
