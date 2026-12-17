//! Rewind for an explicitly admitted, complete basic-round synthetic snapshot.
//! The caller owns the room lock; all changes commit or roll back together.
use crate::{geo_pg_stand::Error, ordinary_clock::basic};
use postgres::{Client, Statement, Transaction};
use serde_json::{json, Value};

const TARGET: &str = r#"
SELECT prev.question
FROM qwiz_round_stand.rewind_rooms w
JOIN qwiz_round_stand.rewind_questions cur ON cur.room=w.room AND cur.question_index=$2
JOIN qwiz_round_stand.rewind_questions prev ON prev.room=w.room AND prev.question_index=$2-1
WHERE w.room=$1::text::uuid AND w.external_effects_absent AND cur.question=$3
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.roulette_runs b WHERE b.room=w.room AND b.card>(prev.question->>'round_index')::int AND b.card<(cur.question->>'round_index')::int AND b.settled_us IS NOT NULL)
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.players p WHERE p.room=w.room
                 AND (p.cut_seconds<>0 OR p.blind_indices IS NOT NULL))
FOR SHARE OF w,cur,prev
"#;
const REVERSE: &str = r#"
WITH removed AS (
 DELETE FROM qwiz_round_stand.answers WHERE room=$1::text::uuid AND question_index >= $2
 RETURNING player,points
), totals AS (
 SELECT p.team,sum(a.points) AS points FROM removed a
 JOIN qwiz_round_stand.players p ON p.room=$1::text::uuid AND p.id=a.player
 GROUP BY p.team
)
UPDATE qwiz_round_stand.teams t SET score=greatest(0,t.score-totals.points)::int
FROM totals WHERE t.room=$1::text::uuid AND t.id=totals.team
"#;
const MILESTONES: &str = r#"
WITH knowledge AS MATERIALIZED (
 SELECT p.team,count(DISTINCT a.question_index) AS known
 FROM qwiz_round_stand.answers a JOIN qwiz_round_stand.players p
 ON (p.room,p.id)=(a.room,a.player)
 WHERE a.room=$1::text::uuid AND a.correct GROUP BY p.team
), revoked AS MATERIALIZED (
 SELECT a.team,a.code,a.credits FROM qwiz_round_stand.rewind_achievements a
 LEFT JOIN knowledge k ON k.team=a.team
 WHERE a.room=$1::text::uuid AND a.code IN ('knowledge_3','knowledge_7','knowledge_12')
 AND coalesce(k.known,0)<CASE a.code WHEN 'knowledge_3' THEN 3 WHEN 'knowledge_7' THEN 7 ELSE 12 END
 FOR UPDATE OF a
), totals AS (
 SELECT team,sum(credits) AS credits FROM revoked GROUP BY team
), paid AS (
 UPDATE qwiz_round_stand.rewind_wallets w SET credits=(w.credits-t.credits)::int
 FROM totals t WHERE w.room=$1::text::uuid AND w.team=t.team AND w.credits>=t.credits
 RETURNING w.team
), cleared AS (
 DELETE FROM qwiz_round_stand.rewind_achievements a USING revoked r,paid p
 WHERE a.room=$1::text::uuid AND (a.team,a.code)=(r.team,r.code) AND p.team=r.team
 RETURNING a.team
)
SELECT (SELECT count(*) FROM revoked)=(SELECT count(*) FROM cleared)
"#;
const REOPEN: &str = r#"
UPDATE qwiz_round_stand.rooms SET phase='countdown',question_index=$2,question=$3,
 generation=gen_random_uuid()::text,paused=false,deadline_us=$4,cinema_wait_us=NULL,flag_unlock_us=NULL,countdown_seconds=5
WHERE id=$1::text::uuid
"#;

pub(crate) struct Rewind {
    target: Statement,
    reverse: Statement,
    milestones: Statement,
    reopen: Statement,
}
impl Rewind {
    pub(crate) fn attach(db: &mut Client) -> Result<Self, Error> {
        Ok(Self {
            target: db.prepare(TARGET)?,
            reverse: db.prepare(REVERSE)?,
            milestones: db.prepare(MILESTONES)?,
            reopen: db.prepare(REOPEN)?,
        })
    }

    pub(crate) fn apply(&self, tx: &mut Transaction<'_>, room: &str, index: i32, current: &Value, now: i64) -> Result<Value, Error> {
        if index < 1 || !basic(current) { return Err(Error::LegacyDeck); }
        let target: Value = tx.query_opt(&self.target, &[&room, &index, current])?
            .ok_or(Error::LegacyDeck)?.get(0);
        // Explicit same-round evidence is required; a missing card id cannot
        // establish parity across a potentially irreversible bonus boundary.
        if current["round_index"].as_i64().is_none()
            || current["round_index"] != target["round_index"] || !basic(&target) {
            return Err(Error::LegacyDeck);
        }
        let target_index = index - 1;
        tx.execute(&self.reverse, &[&room, &target_index])?;
        tx.execute("DELETE FROM qwiz_round_stand.ordinary_runs WHERE room=$1::text::uuid AND question_index >= $2", &[&room,&target_index])?;
        if !tx.query_one(&self.milestones, &[&room])?.get::<_, bool>(0) {
            // An already spent reward must prevent the *whole* operation.
            return Err(Error::LegacyDeck);
        }
        let deadline = now.checked_add(5_000_000).ok_or(Error::InvalidInput)?;
        tx.execute(&self.reopen, &[&room, &target_index, &target, &deadline])?;
        Ok(json!({"phase":"countdown","index":target_index,"paused":false}))
    }
}
