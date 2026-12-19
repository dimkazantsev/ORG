//! Stand-side delivery of committed phase hints. The room event journal is
//! authoritative; LISTEN is a wake signal and lost notifications recover by cursor.
use crate::{
    geo_pg_stand::{guard_database, Error},
    geo_phase::Phase,
};
use postgres::{fallible_iterator::FallibleIterator, Client, Statement};
use serde::Serialize;
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};

const TOPIC: &str = "qwiz_geo_commit_v1";
const BATCH: i64 = 32;
const READ: &str = r#"
SELECT e.generation,e.phase,p.code
FROM qwiz_geo_stand.runtime_phase_events e
JOIN qwiz_geo_stand.projection_meta p ON p.room=e.room
WHERE e.room=$1 AND e.generation>$2 ORDER BY e.generation LIMIT $3
"#;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct PhaseHint {
    pub generation: i64,
    pub code: String,
    pub phase: &'static str,
    pub activity: Option<String>,
    pub geography: bool,
}

pub struct PhaseFeed<'a> {
    db: &'a mut Client,
    read: Statement,
    room: i64,
    after: i64,
    pending: VecDeque<PhaseHint>,
    more: bool,
}

impl<'a> PhaseFeed<'a> {
    pub fn listen(db: &'a mut Client, room: i64, after: i64) -> Result<Self, Error> {
        guard_database(db)?;
        if room <= 0 || after < 0 {
            return Err(Error::InvalidInput);
        }
        let ready: bool = db
            .query_one(
                "SELECT EXISTS(SELECT FROM pg_catalog.pg_trigger
          WHERE tgrelid='qwiz_geo_stand.runtime_phase_events'::regclass
          AND tgname='wake_committed_phase' AND tgenabled IN ('O','A'))",
                &[],
            )?
            .get(0);
        if !ready {
            return Err(Error::WrongDatabase);
        }
        // LISTEN must commit before the cursor read.
        db.batch_execute("LISTEN qwiz_geo_commit_v1")?;
        let read = db.prepare(READ)?;
        let mut feed = Self {
            db,
            read,
            room,
            after,
            pending: VecDeque::new(),
            more: false,
        };
        feed.refill()?;
        Ok(feed)
    }

    fn refill(&mut self) -> Result<(), Error> {
        let rows = self
            .db
            .query(&self.read, &[&self.room, &self.after, &BATCH])?;
        self.more = rows.len() == BATCH as usize;
        for row in rows {
            let phase: Phase =
                serde_json::from_value(row.get(1)).map_err(|_| Error::InvalidInput)?;
            let (phase, activity, geography) = match phase {
                Phase::Intermission(a) => (
                    "intermission",
                    Some(a.kind),
                    a.settings["arcade_mode"] == "russia_map",
                ),
                Phase::Countdown { .. } => ("countdown", None, false),
                Phase::Finished => ("finished", None, false),
            };
            self.pending.push_back(PhaseHint {
                generation: row.get(0),
                code: row.get(2),
                phase,
                activity,
                geography,
            });
        }
        Ok(())
    }

    pub fn next(&mut self, wait: Duration) -> Result<Option<PhaseHint>, Error> {
        let begin = Instant::now();
        loop {
            if let Some(hint) = self.pending.pop_front() {
                self.after = hint.generation;
                return Ok(Some(hint));
            }
            if self.more {
                self.refill()?;
                continue;
            }
            let left = wait.saturating_sub(begin.elapsed());
            if left.is_zero() {
                return Ok(None);
            }
            let n = self.db.notifications().timeout_iter(left).next()?;
            let Some(event) = n else { return Ok(None) };
            if event.channel() == TOPIC && event.payload().parse::<i64>().ok() == Some(self.room) {
                self.refill()?;
            }
        }
    }
}
