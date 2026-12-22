//! Offline intake for one synthetic geography snapshot. No production export
//! or network endpoint belongs here. Empty rooms only; no in-place cutover.
use crate::{
    geo_pg_stand::{guard_database, Error},
    geo_phase::{self, Activity, Card, Phase},
    geography::{Mode, RestoredDeck},
};
use postgres::{Client, Config};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub const MAX_BYTES: usize = 16 * 1024 * 1024;
const MAX_PLAYERS: usize = 80;
const GEN: i64 = 1;
const MAX_US: i64 = 2_147_480_000_000_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    format: String,
    room_id: String,
    build_id: String,
    code: String,
    host: Session,
    generation_state: State,
    timeline: Vec<Value>,
    teams: Vec<Team>,
    players: Vec<Player>,
    decks: Vec<SavedDeck>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Session {
    user_id: String,
    session_id: String,
    ttl_seconds: i32,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum PhaseKind {
    Intro,
    Playing,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    card: usize,
    question_index: i32,
    phase: PhaseKind,
    paused: bool,
    remaining_us: i64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Team {
    id: i64,
    score: i32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Player {
    player_id: String,
    team: i64,
    eligible: bool,
    owner: Session,
    devices: Vec<Session>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedDeck {
    player_id: String,
    card: usize,
    tasks: Value,
    checkpoint: Option<Checkpoint>,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Checkpoint {
    index: i32,
    score: i32,
    correct: i32,
    question_age_us: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Imported {
    pub room: i64,
    pub players: usize,
    pub decks: usize,
}

fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_digit() || matches!(b, b'a'..=b'f'),
        })
        && s != "00000000-0000-0000-0000-000000000000"
}

pub fn validate_target(cfg: &Config) -> Result<(), Error> {
    if cfg.get_dbname() == Some("qwiz_geo_stand")
        && matches!(cfg.get_hosts(),[postgres::config::Host::Tcp(host)] if host=="127.0.0.1")
    {
        Ok(())
    } else {
        Err(Error::WrongDatabase)
    }
}

fn modes(settings: &Value) -> Result<Vec<&str>, Error> {
    settings["geo_modes"]
        .as_array()
        .filter(|m| !m.is_empty() && m.len() <= 8)
        .ok_or(Error::InvalidInput)?
        .iter()
        .map(|v| {
            v.as_str()
                .filter(|m| Mode::parse(m).is_some())
                .ok_or(Error::InvalidInput)
        })
        .collect()
}

struct Prepared<'a> {
    card: usize,
    allowed: Vec<String>,
    tasks: Vec<Value>,
    active: Vec<Value>,
    roster: Vec<Value>,
    sessions: Vec<&'a Session>,
    access: Vec<Value>,
    completed: bool,
    phase: Phase,
    question: i32,
    answer: i32,
    count: i32,
}

impl Snapshot {
    fn prepare<'a>(&'a self) -> Result<Prepared<'a>, Error> {
        let bad = Error::InvalidInput;
        if self.format != "qwiz-geography-synthetic-v1"
            || !uuid(&self.room_id)
            || !uuid(&self.build_id)
            || self.code.len() != 8
            || !self
                .code
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b))
            || self.timeline.is_empty()
            || self.timeline.len() > 64
            || self.players.is_empty()
            || self.players.len() > MAX_PLAYERS
            || self.teams.is_empty()
            || self.teams.len() > MAX_PLAYERS
            || self.decks.len() > self.players.len() * self.timeline.len()
            || self.generation_state.question_index < 0
            || !(0..=MAX_US).contains(&self.generation_state.remaining_us)
        {
            return Err(bad);
        }
        let state = &self.generation_state;
        let timeline = self
            .timeline
            .iter()
            .cloned()
            .map(serde_json::from_value::<Card>)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| Error::InvalidInput)?;
        let card = timeline.get(state.card).ok_or(Error::InvalidInput)?;
        if card.settings["arcade_mode"] != "russia_map" || card.title.is_empty() {
            return Err(bad);
        }
        let allowed = modes(&card.settings)?
            .into_iter()
            .map(str::to_owned)
            .collect();
        let question =
            geo_phase::geo_question_seconds(&card.settings).map_err(|_| Error::InvalidInput)?;
        let answer = geo_phase::int(&card.settings, "answer_seconds", 8)
            .map_err(|_| Error::InvalidInput)?
            .clamp(1, 30);
        let count = geo_phase::int(&card.settings, "geo_count", 15)
            .map_err(|_| Error::InvalidInput)?
            .clamp(1, 89);
        let activity = if state.phase == PhaseKind::Intro {
            if state.remaining_us > 10_000_000 {
                return Err(bad);
            }
            Activity {
                card: state.card,
                title: card.title.clone(),
                kind: "card_intro".into(),
                settings: json!({"queued_kind":card.kind,"queued_settings":card.settings,"queued_icon":card.icon,"lead_seconds":10}),
            }
        } else {
            Activity {
                card: state.card,
                title: card.title.clone(),
                kind: card.kind.clone(),
                settings: card.settings.clone(),
            }
        };
        if state.phase == PhaseKind::Playing {
            let intro = Activity {
                card: state.card,
                title: card.title.clone(),
                kind: "card_intro".into(),
                settings: json!({"queued_kind":card.kind,"queued_settings":card.settings}),
            };
            let duration = geo_phase::next(&intro, &timeline, state.question_index)
                .map_err(|_| Error::InvalidInput)?
                .and_then(|n| n.seconds)
                .ok_or(Error::InvalidInput)?;
            if state.remaining_us > i64::from(duration) * 1_000_000 {
                return Err(Error::InvalidInput);
            }
        }
        let mut teams = HashSet::new();
        if self
            .teams
            .iter()
            .any(|t| t.id <= 0 || t.score < 0 || !teams.insert(t.id))
        {
            return Err(bad);
        }
        let mut sessions = Vec::new();
        let mut users = HashSet::new();
        let mut sids = HashSet::new();
        let mut verify = |s: &'a Session| {
            if uuid(&s.user_id)
                && uuid(&s.session_id)
                && (1..=3600).contains(&s.ttl_seconds)
                && users.insert(s.user_id.as_str())
                && sids.insert(s.session_id.as_str())
            {
                sessions.push(s);
                Ok(())
            } else {
                Err(Error::InvalidInput)
            }
        };
        verify(&self.host)?;
        let mut roster = Vec::new();
        let mut players = HashMap::new();
        let mut access = Vec::new();
        for (i, p) in self.players.iter().enumerate() {
            let id = (i + 1) as i64;
            if !uuid(&p.player_id)
                || !teams.contains(&p.team)
                || p.devices.len() > 3
                || players
                    .insert(p.player_id.as_str(), (id, p.eligible))
                    .is_some()
            {
                return Err(bad);
            }
            roster
                .push(json!({"player":id,"uuid":p.player_id,"team":p.team,"eligible":p.eligible}));
            for (session, kind) in
                std::iter::once((&p.owner, "owner")).chain(p.devices.iter().map(|s| (s, "device")))
            {
                verify(session)?;
                access.push(json!({"player":id,"user_id":session.user_id,"kind":kind}));
            }
        }
        if !self.players.iter().any(|p| p.eligible) {
            return Err(bad);
        }
        let mut keys = HashSet::new();
        let mut tasks = Vec::new();
        let mut active = Vec::new();
        let mut completed = true;
        for deck in &self.decks {
            let &(id, eligible) = players
                .get(deck.player_id.as_str())
                .ok_or(Error::InvalidInput)?;
            let c = timeline
                .get(deck.card)
                .filter(|c| c.settings["arcade_mode"] == "russia_map")
                .ok_or(Error::InvalidInput)?;
            if !keys.insert((id, deck.card)) {
                return Err(bad);
            }
            let card_modes = modes(&c.settings)?
                .into_iter()
                .filter_map(Mode::parse)
                .collect::<Vec<_>>();
            let raw = deck.tasks.to_string();
            let check = RestoredDeck::decode(&raw, &card_modes).map_err(|_| Error::LegacyDeck)?;
            let length = check.len() as i32;
            tasks.push(json!({"card":deck.card,"player":id,"tasks":deck.tasks}));
            match deck.checkpoint {
                Some(v)
                    if deck.card == state.card && state.phase == PhaseKind::Playing && eligible =>
                {
                    if v.index < 0
                        || v.index > length
                        || v.correct < 0
                        || v.correct > v.index
                        || v.score != v.correct * 10
                        || !(0..=MAX_US).contains(&v.question_age_us)
                    {
                        return Err(bad);
                    }
                    completed &= v.index == length;
                    active.push(json!({"player":id,"tasks":deck.tasks,"progress":v}));
                }
                None => {}
                _ => return Err(bad),
            }
        }
        let eligible = roster.iter().filter(|p| p["eligible"] == true).count();
        if !players
            .values()
            .all(|(id, ok)| !*ok || keys.contains(&(*id, state.card)))
            || state.phase == PhaseKind::Playing && active.len() != eligible
        {
            return Err(bad);
        }
        Ok(Prepared {
            card: state.card,
            allowed,
            tasks,
            active,
            roster,
            sessions,
            access,
            completed: completed && state.phase == PhaseKind::Playing,
            phase: Phase::Intermission(activity),
            question,
            answer,
            count,
        })
    }
}

fn guard_local(db: &mut Client) -> Result<(), Error> {
    guard_database(db)?;
    let loopback: bool = db
        .query_one(
            "SELECT coalesce(inet_server_addr()=inet '127.0.0.1',false)",
            &[],
        )?
        .get(0);
    if !loopback {
        return Err(Error::WrongDatabase);
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
pub struct Admission {
    pub accepting: bool,
    pub revision: i64,
}

pub fn read_admission(db: &mut Client) -> Result<Admission, Error> {
    guard_local(db)?;
    let row = db.query_one(
        "SELECT accepting,revision FROM qwiz_geo_stand.import_admission WHERE singleton",
        &[],
    )?;
    Ok(Admission {
        accepting: row.get(0),
        revision: row.get(1),
    })
}

/// Reversible staging switch for future imports only. Never forwards an
/// already-started answer to a different storage backend.
pub fn set_admission(db: &mut Client, expected: i64, accepting: bool) -> Result<Admission, Error> {
    guard_local(db)?;
    let row = db
        .query_opt(
            "UPDATE qwiz_geo_stand.import_admission SET accepting=$1,
      revision=revision+CASE WHEN accepting<>$1 THEN 1 ELSE 0 END
      WHERE singleton AND revision=$2 RETURNING accepting,revision",
            &[&accepting, &expected],
        )?
        .ok_or(Error::StaleControl)?;
    Ok(Admission {
        accepting: row.get(0),
        revision: row.get(1),
    })
}

pub fn import(db: &mut Client, bytes: &[u8]) -> Result<Imported, Error> {
    guard_local(db)?;
    if bytes.len() > MAX_BYTES {
        return Err(Error::InvalidInput);
    }
    let snapshot: Snapshot = serde_json::from_slice(bytes).map_err(|_| Error::InvalidInput)?;
    let p = snapshot.prepare()?;
    let card = i32::try_from(p.card).map_err(|_| Error::InvalidInput)?;
    let state = &snapshot.generation_state;
    let playing = state.phase == PhaseKind::Playing;
    let mut tx = db.transaction()?;
    // Hold the shared gate until the entire binding commits. After the
    // switch transaction commits, no delayed importer can enroll a new room.
    let allowed: bool = tx
        .query_one(
            "SELECT accepting FROM qwiz_geo_stand.import_admission
          WHERE singleton FOR SHARE",
            &[],
        )?
        .get(0);
    if !allowed {
        return Err(Error::AdmissionClosed);
    }

    let now: i64 = tx
        .query_one(
            "SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint",
            &[],
        )?
        .get(0);
    let due = now + state.remaining_us;
    let pause_ms = state.paused.then_some((state.remaining_us + 999) / 1000);
    let paused_at = state.paused.then_some(now);
    let args: &[&(dyn postgres::types::ToSql + Sync)] = &[
        &card,
        &playing,
        &state.paused,
        &due,
        &p.question,
        &p.answer,
        &p.allowed,
        &GEN,
        &pause_ms,
    ];
    let room:i64=tx.query_one("INSERT INTO qwiz_geo_stand.rooms(id,card,accepting,paused,deadline_us,question_seconds,answer_seconds,modes,generation,pause_remaining_ms)
        VALUES(nextval('qwiz_geo_stand.import_room_seq'),$1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",args)?.get(0);
    tx.execute(
        "INSERT INTO qwiz_geo_stand.room_alias VALUES($1::text::uuid,$2)",
        &[&snapshot.room_id, &room],
    )?;
    tx.execute(
        "INSERT INTO qwiz_geo_stand.teams(room,id,score)
        SELECT $1,e.id,e.score FROM jsonb_to_recordset($2) e(id bigint,score int)",
        &[&room, &json!(snapshot.teams)],
    )?;
    tx.execute("WITH s AS (INSERT INTO qwiz_geo_stand.memberships(room,subject,player,team,eligible)
        SELECT $1,p.player,p.player,p.team,p.eligible FROM jsonb_to_recordset($2)
         p(player bigint,uuid text,team bigint,eligible bool) RETURNING player)
        INSERT INTO qwiz_geo_stand.import_player_alias(room,player,public_id)
        SELECT $1,s.player,p.uuid::uuid FROM s JOIN jsonb_to_recordset($2) p(player bigint,uuid text) USING(player)",
        &[&room,&json!(p.roster)])?;
    tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions(id,user_id,not_after)
        SELECT s.session_id,s.user_id,to_timestamp($1::bigint::double precision/1000000)+make_interval(secs=>s.ttl_seconds)
        FROM jsonb_to_recordset($2) s(session_id text,user_id text,ttl_seconds int)",&[&now,&json!(p.sessions)])?;
    tx.execute("INSERT INTO qwiz_geo_stand.player_access(room,user_id,player_subject,kind)
        SELECT $1,s.user_id,s.player,s.kind FROM jsonb_to_recordset($2) s(player bigint,user_id text,kind text)",
        &[&room,&json!(p.access)])?;
    tx.execute(
        "INSERT INTO qwiz_geo_stand.host_admins VALUES($1) ON CONFLICT DO NOTHING",
        &[&snapshot.host.user_id],
    )?;
    tx.execute(
        "INSERT INTO qwiz_geo_stand.host_owners VALUES($1,$2)",
        &[&room, &snapshot.host.user_id],
    )?;
    tx.execute("INSERT INTO qwiz_geo_stand.saved_geo_decks
        SELECT $1,s.card,s.player,s.tasks FROM jsonb_to_recordset($2) s(card int,player bigint,tasks jsonb)",&[&room,&json!(p.tasks)])?;
    if playing {
        tx.execute("INSERT INTO qwiz_geo_stand.runs(room,card,generation,player,deck,current_index,score,correct,updated_us)
            SELECT $1,$2,$3,s.player,s.tasks,c.index,c.score,c.correct,$4::bigint-c.question_age_us
            FROM jsonb_to_recordset($5) s(player bigint,tasks jsonb,progress jsonb)
            CROSS JOIN LATERAL jsonb_to_record(s.progress) c(index int,score int,correct int,question_age_us bigint)",
            &[&room,&card,&GEN,&now,&json!(p.active)])?;
        if p.completed {
            tx.execute("INSERT INTO qwiz_geo_stand.finish_gate(room,card,generation,advanced_us) VALUES($1,$2,$3,$4)",&[&room,&card,&GEN,&now])?;
        }
    }
    tx.execute(
        "INSERT INTO qwiz_geo_stand.room_build_snapshot VALUES($1,$2::text::uuid,$3)",
        &[&room, &snapshot.build_id, &json!(snapshot.timeline)],
    )?;
    let mode = if playing { "russia_map" } else { "" };
    tx.execute(
        "INSERT INTO qwiz_geo_stand.projection_meta VALUES($1,$2,'intermission',$3,$4,$5)",
        &[
            &snapshot.code,
            &room,
            &mode,
            &snapshot.timeline[p.card]["title"]
                .as_str()
                .ok_or(Error::InvalidInput)?,
            &p.count,
        ],
    )?;
    tx.execute("INSERT INTO qwiz_geo_stand.runtime_rooms(id,generation,phase,timeline,question_index,entered_us,deadline_us,bound,paused,paused_at_us)
        VALUES($1,$2,$3,'[]'::jsonb,$4,$5,$6,true,$7,$8)",
        &[&room,&GEN,&json!(p.phase),&state.question_index,&now,&due,&state.paused,&paused_at])?;
    tx.commit()?;
    Ok(Imported {
        room,
        players: p.roster.len(),
        decks: p.tasks.len(),
    })
}
