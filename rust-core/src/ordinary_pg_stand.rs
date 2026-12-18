//! First ordinary-round write path on the disposable stand. The browser
//! response exposes acceptance, never the stored key or early verdict.
use crate::{
    geo_pg_stand::Error as StandError,
    round::{grade, Answer, Decimal, GradeError, Key, Verdict},
};
use postgres::{Client, Statement, Transaction};
use serde_json::{json, Value};
use std::borrow::Cow;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Error {
    Database,
    Denied,
    Closed,
    Stale,
    Legacy,
    Invalid,
    Ineligible,
    FlagLocked,
    TimeFog,
    Duplicate,
}
impl From<postgres::Error> for Error {
    fn from(_: postgres::Error) -> Self {
        Self::Database
    }
}
impl From<GradeError> for Error {
    fn from(e: GradeError) -> Self {
        if e == GradeError::NeedsSqlNumeric {
            Self::Legacy
        } else {
            Self::Invalid
        }
    }
}

pub(crate) struct Submission<'a> {
    pub sub: &'a str,
    pub sid: &'a str,
    pub expiry: u64,
    pub public_room: &'a str,
    pub answer: &'a Value,
}
pub(crate) struct Ordinary {
    lock: Statement,
    write: Statement,
    grader: Grader,
}

pub(crate) struct Grader {
    norm: Statement,
    strict_prepared: bool,
}

const LOCK: &str = r#"
WITH scope AS MATERIALIZED (
 SELECT r.*,p.id AS player,p.team,p.eligible,p.entry_question,coalesce(m.cut_micros,p.cut_seconds::bigint*1000000) AS cut_micros,coalesce(m.blind_indices,p.blind_indices) AS blind_indices,s.not_after
 FROM qwiz_geo_stand.auth_sessions s
 JOIN qwiz_round_stand.access a ON a.user_id=s.user_id AND a.room=$3::text::uuid
 JOIN qwiz_round_stand.players p ON (p.room,p.id)=(a.room,a.player)
 JOIN qwiz_round_stand.rooms r ON r.id=a.room
 LEFT JOIN qwiz_round_stand.ordinary_run_members m ON (m.room,m.question_index,m.player)=(r.id,r.question_index,p.id)
 WHERE s.id=$1 AND s.user_id=$2
 FOR UPDATE OF r FOR SHARE OF s,a,p
), clock AS MATERIALIZED (
 SELECT clock_timestamp() AS at FROM scope
)
SELECT phase,generation,question_index,paused,deadline_us,cinema_wait_us,flag_unlock_us,question,
 player,team,eligible AND scope.entry_question<=greatest(question_index,0) AND NOT qwiz_round_stand.roulette_skipped(scope.id,scope.player,(scope.question->>'round_index')::int),cut_micros,blind_indices,
 (extract(epoch FROM clock.at)*1000000)::bigint,
 pg_column_size($5::jsonb),
 (NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_cards c WHERE c.room=scope.id)
 OR EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v JOIN qwiz_round_stand.ordinary_run_members m USING(room,question_index)
 WHERE v.room=scope.id AND v.question_index=scope.question_index AND v.generation=scope.generation AND v.closed_us IS NULL AND m.player=scope.player)),cinema_mode
FROM scope CROSS JOIN clock
WHERE (not_after IS NULL OR not_after>clock.at)
  AND clock.at<to_timestamp($4::bigint::double precision)
"#;

const WRITE: &str = r#"
WITH accepted AS (
 INSERT INTO qwiz_round_stand.answers(room,player,question_index,generation,choice,correct,points,response,answered_us)
 VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7,$8::jsonb-'expected_question_generation'-'expected_question_index',(extract(epoch FROM clock_timestamp())*1000000)::bigint)
 ON CONFLICT(room,player,question_index) DO NOTHING RETURNING room,answered_us
), awarded AS (
 UPDATE qwiz_round_stand.teams t SET score=t.score+$7
 FROM accepted a WHERE (t.room,t.id)=(a.room,$9) AND $7>0
), clk AS MATERIALIZED (
 SELECT answered_us AS at FROM accepted
), revealed AS (
 UPDATE qwiz_round_stand.rooms r SET phase='result',deadline_us=clk.at+$10::bigint*1000000
 FROM accepted a,clk WHERE r.id=a.room AND r.deadline_us IS NOT NULL AND NOT EXISTS(
   SELECT FROM qwiz_round_stand.players p LEFT JOIN qwiz_round_stand.ordinary_run_members m ON (m.room,m.question_index,m.player)=(p.room,$3,p.id) WHERE p.room=r.id AND p.id<>$2 AND p.eligible AND p.entry_question<=greatest($3,0)
   AND (NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v WHERE v.room=r.id AND v.question_index=$3)
    OR m.player IS NOT NULL)
   AND (coalesce(m.cut_micros,p.cut_seconds::bigint*1000000)=0 OR clk.at<r.deadline_us-coalesce(m.cut_micros,p.cut_seconds::bigint*1000000))
   AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers x WHERE (x.room,x.player,x.question_index)=(r.id,p.id,$3))
 )
 RETURNING r.id,clk.at
), closed AS (
 UPDATE qwiz_round_stand.ordinary_runs v SET closed_us=r.at
 FROM revealed r WHERE v.room=r.id AND v.question_index=$3 AND v.generation=$4 AND v.closed_us IS NULL
), event AS (
 INSERT INTO qwiz_round_stand.phase_events(room,generation,question_index,entered_us)
 SELECT id,$4,$3,at FROM revealed
)
SELECT EXISTS(SELECT FROM accepted)
"#;

const NORM: &str = r#"
SELECT coalesce(array_agg(CASE WHEN $2::bool THEN lower(btrim(item) COLLATE qwiz_round_stand.answer_text)
 ELSE qwiz_round_stand.normalize(item) END ORDER BY pos),'{}')
FROM unnest($1::text[]) WITH ORDINALITY AS s(item,pos)
"#;

fn items(value: &Value) -> Result<Vec<&str>, Error> {
    value
        .as_array()
        .ok_or(Error::Invalid)?
        .iter()
        .map(|v| v.as_str().ok_or(Error::Legacy))
        .collect()
}

impl Ordinary {
    pub(crate) fn attach(db: &mut Client) -> Result<Option<Self>, StandError> {
        let present: bool = db
            .query_one(
                "SELECT to_regnamespace('qwiz_round_stand') IS NOT NULL",
                &[],
            )?
            .get(0);
        if !present {
            return Ok(None);
        }
        Ok(Some(Self {
            lock: db.prepare(LOCK)?,
            write: db.prepare(WRITE)?,
            grader: Grader::attach(db, NORM, true)?,
        }))
    }

    pub(crate) fn submit(&self, db: &mut Client, a: Submission<'_>) -> Result<Value, Error> {
        if !a.answer.is_object() {
            return Err(Error::Invalid);
        }
        let generation = a.answer["expected_question_generation"]
            .as_str()
            .ok_or(Error::Legacy)?;
        if generation.is_empty() || generation.len() > 80 {
            return Err(Error::Invalid);
        }
        let index = a.answer["expected_question_index"]
            .as_i64()
            .and_then(|i| i32::try_from(i).ok())
            .filter(|i| *i >= 0)
            .ok_or(Error::Legacy)?;
        let expires = i64::try_from(a.expiry).map_err(|_| Error::Denied)?;
        let mut tx = db.transaction()?;
        let row = tx
            .query_opt(
                &self.lock,
                &[&a.sid, &a.sub, &a.public_room, &expires, &a.answer],
            )?
            .ok_or(Error::Denied)?;
        let paused: bool = row.get(3);
        let deadline: Option<i64> = row.get(4);
        let cinema_wait: Option<i64> = row.get(5);
        let now: i64 = row.get(13);
        if row.get::<_, i32>(14) > 4096 {
            return Err(Error::Invalid);
        }
        if row.get::<_, &str>(0) != "question"
            || paused
            || !deadline.or(cinema_wait).is_some_and(|d| now < d)
        {
            return Err(Error::Closed);
        }
        if row.get::<_, &str>(1) != generation || row.get::<_, i32>(2) != index {
            return Err(Error::Stale);
        }
        if !row.get::<_, bool>(10) || !row.get::<_, bool>(15) {
            return Err(Error::Ineligible);
        }
        if deadline.is_some() && row.get::<_, Option<i64>>(6).is_some_and(|f| now < f) {
            return Err(Error::FlagLocked);
        }
        let cut: i64 = row.get(11);
        if cut > 0 && deadline.is_some_and(|d| now >= d.saturating_sub(cut))
        {
            return Err(Error::TimeFog);
        }
        let q: Value = row.get(7);
        if deadline.is_none()&&(row.get::<_,Option<&str>>(16)!=Some("waiting")||!crate::ordinary_clock::cinema_question(&q)){return Err(Error::Closed)}
        let blind = row
            .get::<_, Option<Vec<i32>>>(12)
            .map(|v| {
                v.into_iter()
                    .map(|i| u32::try_from(i).map_err(|_| Error::Legacy))
                    .collect::<Result<Vec<_>, _>>()
            })
            .transpose()?;
        let verdict = self.grader.grade(&mut tx, &q, a.answer, blind.as_deref())?;
        let seconds = match q.get("answer_duration") {
            None | Some(Value::Null) => 8,
            Some(Value::Number(_)) => q["answer_duration"].as_i64().ok_or(Error::Legacy)?,
            Some(Value::String(s)) => s.parse().map_err(|_| Error::Legacy)?,
            _ => return Err(Error::Legacy),
        }
        .clamp(5, 30);
        let ok: bool = tx
            .query_one(
                &self.write,
                &[
                    &a.public_room,
                    &row.get::<_, i64>(8),
                    &index,
                    &generation,
                    &(verdict.choice as i32),
                    &verdict.correct,
                    &(verdict.points as i32),
                    &a.answer,
                    &row.get::<_, i64>(9),
                    &seconds,
                ],
            )?
            .get(0);
        if !ok {
            return Err(Error::Duplicate);
        }
        tx.commit()?;
        Ok(json!({"accepted":true}))
    }

}

impl Grader {
    fn numeric_text<'a>(&self, value: &'a Value, error: Error) -> Result<Cow<'a, str>, Error> {
        if let Some(text) = value.as_str() {
            return Ok(Cow::Borrowed(text));
        }
        // Public JSONB ->> also accepts JSON numbers on older numeric cards.
        // Keep the prepared-stand contract and exact decimal parsing unchanged.
        if !self.strict_prepared && value.is_number() {
            return crate::ordinary_clock::plain_json_decimal(value)
                .map(Cow::Owned)
                .map_err(|_| error);
        }
        Err(error)
    }

    pub(crate) fn attach(db: &mut Client, norm: &str, strict_prepared: bool) -> Result<Self, postgres::Error> {
        Ok(Self { norm: db.prepare(norm)?, strict_prepared })
    }

    fn normalized(
        &self,
        tx: &mut Transaction<'_>,
        values: &[&str],
        color: bool,
    ) -> Result<Vec<String>, Error> {
        Ok(tx.query_one(&self.norm, &[&values, &color])?.get(0))
    }

    pub(crate) fn grade(
        &self,
        tx: &mut Transaction<'_>,
        q: &Value,
        p: &Value,
        blind: Option<&[u32]>,
    ) -> Result<Verdict, Error> {
        let kind = q["kind"].as_str().unwrap_or("single");
        let sol = &q["solution"];
        if self.strict_prepared && (!crate::ordinary_clock::active_flag_shape(q)||!q["flag_assembly"].is_null()&&crate::ordinary_clock::assembly_view(q,kind).is_none()){
            return Err(Error::Legacy)
        }
        let count = || {
            q["options"]
                .as_array()
                .and_then(|a| u32::try_from(a.len()).ok())
                .ok_or(Error::Legacy)
        };
        let index = |v: &Value| {
            v.as_u64()
                .and_then(|i| u32::try_from(i).ok())
                .ok_or(Error::Invalid)
        };
        match kind {
            "single" | "boolean" | "flag" | "portrait" | "image" | "audio" | "video" | "map"
            | "poll" => {
                let poll = kind == "poll";
                let correct = if poll {
                    None
                } else {
                    Some(index(&q["correct"]).map_err(|_| Error::Legacy)?)
                };
                if correct.is_some_and(|i|i>=count().unwrap_or(0)){return Err(Error::Legacy)}
                Ok(grade(
                    &Key::Choice {
                        count: count()?,
                        correct,
                        poll,
                    },
                    Answer::Choice(index(&p["index"])?),
                    blind,
                )?)
            }
            "multi" => {
                let indices = p["indices"].as_array().ok_or(Error::Invalid)?;
                if indices.is_empty() || indices.len() > 6 {
                    return Err(Error::Invalid);
                }
                let actual = indices.iter().map(index).collect::<Result<Vec<_>, _>>()?;
                let wanted = sol["correct_indices"]
                    .as_array()
                    .ok_or(Error::Legacy)?
                    .iter()
                    .map(index)
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|_| Error::Legacy)?;
                if wanted.is_empty()||wanted.iter().any(|&i|i>=count().unwrap_or(0)){return Err(Error::Legacy)}
                Ok(grade(
                    &Key::Multi {
                        count: count()?,
                        correct: &wanted,
                    },
                    Answer::Multi(&actual),
                    blind,
                )?)
            }
            "order" | "sequence" | "match" => {
                let want = if kind == "match" { "matches" } else { "order" };
                let actual = items(&p["items"])?;
                let expected = items(&sol[want]).map_err(|_| Error::Legacy)?;
                if actual.len() != count()? as usize {
                    return Err(Error::Invalid);
                }
                if expected.len() != actual.len() {
                    return Err(Error::Legacy);
                }
                let color = kind != "match" && q["flag_assembly"].is_object();
                let alias = |source: Vec<&str>| {
                    source
                        .into_iter()
                        .map(|v| {
                            if color {
                                q["flag_assembly"]["colors"][v]
                                    .as_str()
                                    .unwrap_or(v)
                                    .to_owned()
                            } else {
                                v.to_owned()
                            }
                        })
                        .collect::<Vec<_>>()
                };
                let combined = alias(actual)
                    .into_iter()
                    .chain(alias(expected))
                    .collect::<Vec<_>>();
                let borrowed = combined.iter().map(String::as_str).collect::<Vec<_>>();
                let norm = self.normalized(tx, &borrowed, color)?;
                let split = norm.len() / 2;
                let both = norm.iter().map(String::as_str).collect::<Vec<_>>();
                Ok(grade(
                    &Key::Ordered {
                        expected: &both[split..],
                    },
                    Answer::Ordered(&both[..split]),
                    None,
                )?)
            }
            "text" | "riddle" | "puzzle" | "blitz" | "date" => {
                let input = p["text"]
                    .as_str()
                    .ok_or(Error::Invalid)?
                    .chars()
                    .take(200)
                    .collect::<String>();
                let mut v = vec![input.as_str(), sol["answer"].as_str().ok_or(Error::Legacy)?];
                if sol["alternatives"].is_array() {
                    v.extend(items(&sol["alternatives"])?);
                }
                let norm = self.normalized(tx, &v, false)?;
                let alternatives = norm[2..].iter().map(String::as_str).collect::<Vec<_>>();
                Ok(grade(
                    &Key::Text {
                        expected: &norm[1],
                        alternatives: &alternatives,
                    },
                    Answer::Text(&norm[0]),
                    None,
                )?)
            }
            "number" | "estimate" => {
                let target_text = self.numeric_text(&sol["answer"], Error::Legacy)?;
                let t = &sol["tolerance"];
                let tol = if t.is_null() || t == "" {
                    "0".to_owned()
                } else {
                    if t.is_number(){crate::ordinary_clock::plain_json_decimal(t).map_err(|_|Error::Legacy)?}
                    else{t.as_str().ok_or(Error::Legacy)?.to_owned()}
                };
                let actual_text = self.numeric_text(&p["text"], Error::Invalid)?;
                let actual = Decimal::parse(&actual_text);
                let target = Decimal::parse(&target_text);
                let tolerance=Decimal::parse(&tol);
                if matches!(actual,Err(GradeError::InvalidNumber)){return Err(Error::Invalid)}
                if matches!(target,Err(GradeError::InvalidNumber))||matches!(tolerance,Err(GradeError::InvalidNumber)){return Err(Error::Legacy)}
                if let (Ok(actual),Ok(target),Ok(tolerance))=(actual,target,tolerance){
                    return Ok(grade(&Key::Numeric{target,tolerance},Answer::Numeric(actual),None)?)
                }
                // The original API accepts long exact decimals. Use native
                // PostgreSQL NUMERIC only for values outside the Rust fast
                // fixed-point range, never a legacy RPC or floating point.
                let correct:bool=tx.query_one("SELECT abs(replace($1::text,',','.')::numeric-replace($2::text,',','.')::numeric)<=greatest(0,least(1000000,replace($3::text,',','.')::numeric))",
                    &[&actual_text.as_ref(), &target_text.as_ref(), &tol])?.get(0);
                Ok(Verdict{correct,points:if correct{10}else{0},choice:0})
            }
            "hotspot" => {
                let [x,y,r]=crate::ordinary_clock::hotspot_values(q).ok_or(Error::Legacy)?;
                let a=crate::ordinary_clock::coordinate(&p["x"],false).ok_or(Error::Invalid)?;
                let b=crate::ordinary_clock::coordinate(&p["y"],false).ok_or(Error::Invalid)?;
                if let (Ok(x),Ok(y),Ok(radius),Ok(a),Ok(b))=(Decimal::parse(&x),Decimal::parse(&y),Decimal::parse(&r),Decimal::parse(&a),Decimal::parse(&b)){
                    return Ok(grade(&Key::Hotspot{x,y,radius},Answer::Hotspot(a,b),None)?)
                }
                // Exact NUMERIC multiplication on the exceptional long-decimal path.
                let correct:bool=tx.query_one("SELECT dx*dx+dy*dy<=radius*radius FROM (SELECT $1::text::numeric-$3::text::numeric AS dx,$2::text::numeric-$4::text::numeric AS dy,$5::text::numeric AS radius) q",
                    &[&a,&b,&x,&y,&r])?.get(0);
                Ok(Verdict{correct,points:if correct{10}else{0},choice:0})
            }
            _ => Err(Error::Legacy),
        }
    }
}
