//! Dedicated synchronous stand worker: LISTEN wakes a room, one local timer
//! drives its deadline, and PostgreSQL remains the authority for every move.
use crate::{
    geo_pg_stand::{guard_database, Error},
    geo_phase_pg::{Driver, Trigger},
};
use postgres::{fallible_iterator::FallibleIterator, Client, Row, Statement};
use std::{
    collections::{BTreeSet, HashMap},
    time::{Duration, Instant},
};

const CHANNEL: &str = "qwiz_geo_phase_v1";
const MAX_RETRIES: u8 = 7;
const PLAN: &str = r#"
SELECT a.id,a.generation,a.deadline_us,
       f.advanced_us IS NOT NULL AS complete,
       (extract(epoch FROM clock_timestamp())*1000000)::bigint AS now_us
FROM qwiz_geo_stand.runtime_rooms a
JOIN qwiz_geo_stand.rooms r ON r.id=a.id AND r.generation=a.generation
LEFT JOIN qwiz_geo_stand.finish_gate f
  ON r.accepting AND (f.room,f.card,f.generation)=(r.id,r.card,r.generation)
WHERE a.bound AND NOT a.paused AND NOT r.paused
  AND (a.phase#>>'{Intermission,kind}' IN ('card_intro','round_stats')
       OR a.phase#>>'{Intermission,settings,arcade_mode}'='russia_map')
  AND (a.deadline_us IS NOT NULL OR f.advanced_us IS NOT NULL)
"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Ticket {
    generation: i64,
    deadline: Option<i64>,
    complete: bool,
}

impl Ticket {
    fn read(row: &Row) -> (Self, Instant) {
        let ticket = Self {
            generation: row.get(1),
            deadline: row.get(2),
            complete: row.get(3),
        };
        let now: i64 = row.get(4);
        let delay = if ticket.complete {
            0
        } else {
            ticket.deadline.unwrap_or(now).saturating_sub(now).max(0) as u64
        };
        // Use one monotonic wait. The driver independently rechecks PG time.
        (ticket, Instant::now() + Duration::from_micros(delay))
    }

    fn trigger(self) -> Trigger {
        if self.complete {
            Trigger::GeographyComplete
        } else {
            Trigger::Deadline
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Idle,
    Wake,
    Applied,
    Retry,
    Parked,
}

#[derive(Clone, Copy)]
struct Entry {
    ticket: Ticket,
    at: Instant,
    retry: u8,
}

pub struct Worker<'a> {
    wake: &'a mut Client,
    driver: Driver<'a>,
    room_plan: Statement,
    by_room: HashMap<i64, Entry>,
    timers: BTreeSet<(Instant, i64)>,
}

impl<'a> Worker<'a> {
    /// Call with two dedicated connections to the same disposable PostgreSQL.
    /// Subscribe before reading durable state so commits during startup are not lost.
    pub fn attach(wake: &'a mut Client, db: &'a mut Client) -> Result<Self, Error> {
        guard_database(wake)?;
        // Without the opt-in triggers, startup recovery alone would silently
        // miss deadlines armed after startup.
        let available: i64 = wake
            .query_one(
                "SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgenabled IN ('O','A') AND
              (tgrelid,tgname) IN (('qwiz_geo_stand.runtime_rooms'::regclass,'wake_runtime_phase'),
                ('qwiz_geo_stand.finish_gate'::regclass,'wake_geo_complete'),
                ('qwiz_geo_stand.runs'::regclass,'wake_geo_decks'),
                ('qwiz_geo_stand.saved_geo_decks'::regclass,'wake_archived_geo_decks'))",
                &[],
            )?
            .get(0);
        if available != 4 {
            return Err(Error::WrongDatabase);
        }
        let driver = Driver::attach(db)?;
        wake.batch_execute("LISTEN qwiz_geo_phase_v1")?;
        let room_plan = wake.prepare(&format!("{PLAN} AND a.id=$1"))?;
        let rows = wake.query(PLAN, &[])?;
        let mut w = Self {
            wake,
            driver,
            room_plan,
            by_room: HashMap::new(),
            timers: BTreeSet::new(),
        };
        for row in rows {
            let (ticket, at) = Ticket::read(&row);
            w.install(
                row.get(0),
                Entry {
                    ticket,
                    at,
                    retry: 0,
                },
            );
        }
        Ok(w)
    }

    fn cancel(&mut self, room: i64) {
        if let Some(e) = self.by_room.remove(&room) {
            self.timers.remove(&(e.at, room));
        }
    }

    fn install(&mut self, room: i64, e: Entry) {
        self.cancel(room);
        self.timers.insert((e.at, room));
        self.by_room.insert(room, e);
    }

    fn read_room(&mut self, room: i64) -> Result<Option<(Ticket, Instant)>, Error> {
        Ok(self
            .wake
            .query_opt(&self.room_plan, &[&room])?
            .as_ref()
            .map(Ticket::read))
    }

    fn refresh(&mut self, room: i64) -> Result<(), Error> {
        if let Some((ticket, at)) = self.read_room(room)? {
            if self
                .by_room
                .get(&room)
                .is_none_or(|old| old.ticket != ticket)
            {
                self.install(
                    room,
                    Entry {
                        ticket,
                        at,
                        retry: 0,
                    },
                );
            }
        } else {
            self.cancel(room);
        }
        Ok(())
    }

    fn fire(&mut self, room: i64) -> Result<Step, Error> {
        let old = self.by_room[&room];
        self.cancel(room);
        let result = self
            .driver
            .advance(room, old.ticket.generation, old.ticket.trigger());
        let applied = match result {
            Ok(moved) => moved.is_some(),
            // Invalid configuration is local to this room; don't stop timers
            // for all other rooms. A later state/deck change can wake it again.
            Err(Error::InvalidInput | Error::LegacyDeck) => return Ok(Step::Parked),
            Err(e) => return Err(e),
        };
        if let Some((ticket, at)) = self.read_room(room)? {
            if applied || ticket != old.ticket {
                self.install(
                    room,
                    Entry {
                        ticket,
                        at,
                        retry: 0,
                    },
                );
            } else if old.retry >= MAX_RETRIES {
                // Persisted room and marker are untouched. Re-read on a
                // notification (e.g. a prepared deck insert) or reconnect.
                return Ok(Step::Parked);
            } else {
                let delay = Duration::from_millis((25u64 << old.retry).min(1_000));
                self.install(
                    room,
                    Entry {
                        ticket,
                        at: at.max(Instant::now() + delay),
                        retry: old.retry + 1,
                    },
                );
                return Ok(Step::Retry);
            }
        }
        Ok(if applied { Step::Applied } else { Step::Wake })
    }

    /// At most one targeted wake or deadline. An idle timeout does not
    /// query PostgreSQL. Run this on a dedicated thread, not an async executor.
    pub fn step(&mut self, max_wait: Duration) -> Result<Step, Error> {
        let now = Instant::now();
        if let Some(&(at, room)) = self.timers.first() {
            if at <= now {
                return self.fire(room);
            }
        }
        let wait = self.timers.first().map_or(max_wait, |(at, _)| {
            max_wait.min(at.saturating_duration_since(now))
        });
        let event = self.wake.notifications().timeout_iter(wait).next()?;
        if let Some(event) = event {
            if event.channel() == CHANNEL {
                if let Ok(room) = event.payload().parse::<i64>() {
                    self.refresh(room)?;
                }
            }
            return Ok(Step::Wake);
        }
        if let Some(&(at, room)) = self.timers.first() {
            if at <= Instant::now() {
                return self.fire(room);
            }
        }
        Ok(Step::Idle)
    }
}

const PAUSE: &str = r#"
WITH phase_lock AS MATERIALIZED (
  SELECT id,generation,deadline_us,paused_at_us
  FROM qwiz_geo_stand.runtime_rooms
  WHERE id=$1 AND generation=$2 AND bound AND paused<>$3::bool AND deadline_us IS NOT NULL
    AND ($3 OR paused_at_us IS NOT NULL)
    AND (phase#>>'{Intermission,kind}' IN ('card_intro','round_stats')
         OR phase#>>'{Intermission,settings,arcade_mode}'='russia_map')
  FOR UPDATE
), locked_room AS MATERIALIZED (
  SELECT a.* FROM phase_lock a JOIN qwiz_geo_stand.rooms r
    ON (r.id,r.generation)=(a.id,a.generation) WHERE r.paused<>$3
  FOR UPDATE OF r
), wall AS MATERIALIZED (
  SELECT b.*, (extract(epoch FROM clock_timestamp())*1000000)::bigint AS at FROM locked_room b
), moved AS (
  UPDATE qwiz_geo_stand.runtime_rooms a
  SET paused=$3, paused_at_us=CASE WHEN $3 THEN w.at ELSE NULL END,
      deadline_us=w.deadline_us+CASE WHEN $3 THEN 0 ELSE greatest(0,w.at-w.paused_at_us) END
  FROM wall w WHERE a.id=w.id
  RETURNING a.id,a.generation,a.deadline_us,w.at,w.paused_at_us
), mirrored AS (
  UPDATE qwiz_geo_stand.rooms r
  SET paused=$3, deadline_us=m.deadline_us,
      pause_remaining_ms=CASE WHEN $3 THEN (greatest(0,m.deadline_us-m.at)+999)/1000 ELSE NULL END
  FROM moved m WHERE (r.id,r.generation)=(m.id,m.generation)
  RETURNING r.id,r.generation,r.card,r.accepting,m.at,m.paused_at_us
), clocks AS (
  UPDATE qwiz_geo_stand.runs n SET updated_us=n.updated_us+greatest(0,r.at-r.paused_at_us)
  FROM mirrored r WHERE NOT $3 AND r.accepting AND
    (n.room,n.card,n.generation)=(r.id,r.card,r.generation)
)
SELECT EXISTS(SELECT FROM mirrored)
"#;

/// Trusted control on the disposable stand. Keep both room clocks and
/// active player clocks in sync; the committed change wakes the worker.
pub fn set_paused(
    db: &mut Client,
    room: i64,
    generation: i64,
    paused: bool,
) -> Result<bool, Error> {
    guard_database(db)?;
    Ok(db.query_one(PAUSE, &[&room, &generation, &paused])?.get(0))
}
