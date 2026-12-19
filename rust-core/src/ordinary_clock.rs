//! One-shot ordinary-round timer on disposable PostgreSQL. Never polls from a browser.
use crate::geo_pg_stand::{guard_database, Error};
use postgres::{fallible_iterator::FallibleIterator, Client, Row, Statement};
use serde_json::{json,Map,Value};
use std::{
    collections::{BTreeSet, HashMap},
    time::{Duration, Instant},
};

const PLAN: &str = r#"
SELECT r.id::text,r.phase,r.generation,r.question_index,coalesce(r.deadline_us,r.cinema_wait_us),
       (extract(epoch FROM clock_timestamp())*1000000)::bigint,
       CASE WHEN r.cinema_mode='waiting' THEN r.cinema_wait_us
       ELSE qwiz_round_stand.timeline_wake_us(r.id,r.question_index,r.generation,r.deadline_us,r.phase) END
FROM qwiz_round_stand.clock_rooms c JOIN qwiz_round_stand.rooms r ON r.id=c.room
WHERE NOT r.paused AND r.flag_unlock_us IS NULL
  AND (r.deadline_us IS NOT NULL OR (r.phase='question' AND r.cinema_mode='waiting' AND r.cinema_wait_us IS NOT NULL))
  AND (r.cinema_wait_us IS NULL OR r.cinema_mode IS NOT NULL)
  AND r.phase IN ('question','result','countdown','intermission')
"#;
const LOCK: &str = r#"
WITH locked AS MATERIALIZED (
 SELECT r.* FROM qwiz_round_stand.rooms r JOIN qwiz_round_stand.clock_rooms c ON c.room=r.id
 WHERE r.id=$1::text::uuid AND r.phase=$2 AND r.generation=$3 AND r.question_index=$4
   AND coalesce(r.deadline_us,r.cinema_wait_us)=$5 AND NOT r.paused AND r.flag_unlock_us IS NULL
   AND (r.cinema_wait_us IS NULL OR r.cinema_mode IS NOT NULL)
 FOR UPDATE OF r SKIP LOCKED FOR SHARE OF c SKIP LOCKED
)
SELECT question,(extract(epoch FROM clock_timestamp())*1000000)::bigint,cinema_mode FROM locked
"#;
const REVEAL: &str = r#"
WITH moved AS (
 UPDATE qwiz_round_stand.rooms SET phase='result',deadline_us=$2
 WHERE id=$1::text::uuid RETURNING id,generation,question_index
), closed AS (
 UPDATE qwiz_round_stand.ordinary_runs v SET closed_us=$3
 FROM moved m WHERE (v.room,v.question_index,v.generation)=(m.id,m.question_index,m.generation)
 AND v.closed_us IS NULL
)
INSERT INTO qwiz_round_stand.phase_events(room,generation,question_index,entered_us)
SELECT id,generation,question_index,$3 FROM moved
"#;
const NEXT: &str = r#"
WITH scope AS MATERIALIZED (
 SELECT d.room, w.room IS NOT NULL AS rewind
 FROM qwiz_round_stand.display d LEFT JOIN qwiz_round_stand.rewind_rooms w ON w.room=d.room
 WHERE d.room=$1::text::uuid AND $3::int+1<d.total
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.players p WHERE p.room=d.room
    AND (p.cut_seconds<>0 OR p.blind_indices IS NOT NULL))
 AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE a.room=d.room
    AND a.question_index=$3::int+1)
 FOR SHARE OF d
), legacy AS (
 SELECT n.next_generation,n.question FROM scope s
 JOIN qwiz_round_stand.clock_next n ON n.room=s.room
 WHERE NOT s.rewind AND n.generation=$2 AND n.question_index=$3
 FOR SHARE OF n
), saved AS (
 SELECT gen_random_uuid()::text AS next_generation,n.question FROM scope s
 JOIN qwiz_round_stand.rewind_questions c ON c.room=s.room AND c.question_index=$3
 JOIN qwiz_round_stand.rewind_questions n ON n.room=s.room AND n.question_index=$3+1
 WHERE s.rewind AND c.question=$4::jsonb
 FOR SHARE OF c,n
)
SELECT * FROM legacy UNION ALL SELECT * FROM saved
"#;
const OPEN_COUNTDOWN: &str = r#"
WITH moved AS (
 UPDATE qwiz_round_stand.rooms SET phase='question',deadline_us=$2 WHERE id=$1::text::uuid
 RETURNING id,question_index,generation
), opened AS (
 INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds)
 SELECT m.id,m.question_index,m.generation,$3,$4 FROM moved m
 WHERE EXISTS(SELECT FROM qwiz_round_stand.ordinary_cards c WHERE c.room=m.id)
 RETURNING room,question_index
)
INSERT INTO qwiz_round_stand.ordinary_run_members(room,question_index,player,team)
SELECT o.room,o.question_index,p.player,p.team FROM opened o
 CROSS JOIN LATERAL qwiz_round_stand.ordinary_roster(o.room,o.question_index,
   (SELECT (q.question->>'round_index')::int FROM qwiz_round_stand.rewind_questions q WHERE (q.room,q.question_index)=(o.room,o.question_index))) p
"#;
const START: &str = r#"
WITH moved AS (
 UPDATE qwiz_round_stand.rooms SET phase='question',generation=$2,
  question_index=question_index+1,question=$3,deadline_us=$4
 WHERE id=$1::text::uuid RETURNING id,question_index,generation
), opened AS (
 INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds)
 SELECT m.id,m.question_index,m.generation,$5,$6 FROM moved m
 WHERE EXISTS(SELECT FROM qwiz_round_stand.ordinary_cards c WHERE c.room=m.id)
 RETURNING room,question_index
)
INSERT INTO qwiz_round_stand.ordinary_run_members(room,question_index,player,team)
SELECT o.room,o.question_index,p.player,p.team FROM opened o
 CROSS JOIN LATERAL qwiz_round_stand.ordinary_roster(o.room,o.question_index,
   (SELECT (q.question->>'round_index')::int FROM qwiz_round_stand.rewind_questions q WHERE (q.room,q.question_index)=(o.room,o.question_index))) p
"#;

#[derive(Clone, PartialEq, Eq)]
struct Ticket {
    phase: String,
    generation: String,
    index: i32,
    deadline: i64,
    wake_us: i64,
}

fn ticket(row: &Row) -> (Ticket, Instant) {
    let t = Ticket {
        phase: row.get(1),
        generation: row.get(2),
        index: row.get(3),
        deadline: row.get(4),
        wake_us: row.get(6),
    };
    let remaining = t.wake_us.saturating_sub(row.get(5)).max(0) as u64;
    (t, Instant::now() + Duration::from_micros(remaining))
}

pub(crate) fn seconds(q: &Value, key: &str, default: i32, min: i32, max: i32) -> Option<i64> {
    let parsed = match q.get(key) {
        None | Some(Value::Null) => default,
        Some(Value::String(s)) => s.trim().parse().ok()?,
        Some(Value::Number(n)) => i32::try_from(n.as_i64()?).ok()?,
        _ => return None,
    };
    Some(i64::from(parsed.clamp(min, max)))
}

// Whitelist the original assembly renderer's ABI. Validate a complete
// palette/order permutation by displayed colour, including legacy aliases.
// A malformed imported question remains fail-closed instead of rendering a
// misleading grey stripe or disclosing arbitrary solution metadata.
pub(crate) fn assembly_view(q:&Value,kind:&str)->Option<(Value,Vec<String>)>{
    if !matches!(kind,"order"|"sequence"){return None}
    let assembly=q["flag_assembly"].as_object()?;
    let orientation=assembly.get("orientation").and_then(Value::as_str)
        .filter(|s|matches!(*s,"horizontal"|"vertical"))?;
    let colors=assembly.get("colors").and_then(Value::as_object)?;
    let hex=|name:&str|->Option<String>{
        let raw=colors.get(name).and_then(Value::as_str).unwrap_or(name);
        let value=raw.trim();
        if value.len()!=7||!value.starts_with('#')||!value.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit){
            return None
        }
        Some(value.to_ascii_lowercase())
    };
    let options=q["options"].as_array().filter(|v|(2..=8).contains(&v.len()))?;
    let expected=q["solution"]["order"].as_array().filter(|v|v.len()==options.len())?;
    let mut palette=Map::new();
    let mut available=Vec::new();
    for option in options{
        let name=option.as_str().filter(|n|!n.is_empty()&&n.chars().count()<=100)?;
        let value=hex(name)?;
        palette.insert(name.to_owned(),json!(value));
        available.push((name,value));
    }
    let mut order=Vec::new();
    for key in expected{
        let value=hex(key.as_str()?)?;
        let i=available.iter().position(|(_,color)|*color==value)?;
        order.push(available.remove(i).0.to_owned());
    }
    Some((json!({"orientation":orientation,"colors":palette}),order))
}

// Preserve the exact decimal wire representation. The JSON parser has
// arbitrary_precision enabled, so neither SQL keys nor browser coordinates
// are rounded through a binary float before fixed-point grading.
pub(crate) fn plain_json_decimal(v:&Value)->Result<String,crate::round::GradeError>{
    use crate::round::GradeError;
    let text=v.as_number().ok_or(GradeError::InvalidNumber)?.to_string();
    let Some((mantissa,exponent))=text.split_once(['e','E']) else{return Ok(text)};
    let exponent:i32=exponent.parse().map_err(|_|GradeError::NeedsSqlNumeric)?;
    if !(-16383..=16383).contains(&exponent){return Err(GradeError::NeedsSqlNumeric)}
    let (sign,body)=if let Some(s)=mantissa.strip_prefix('-'){("-",s)}else{("",mantissa)};
    let (whole,fraction)=body.split_once('.').unwrap_or((body,""));
    let digits=format!("{whole}{fraction}");
    let point=i32::try_from(whole.len()).map_err(|_|GradeError::NeedsSqlNumeric)?+exponent;
    let plain=if point<=0{format!("{sign}0.{}{digits}","0".repeat((-point) as usize))}
    else if point as usize>=digits.len(){format!("{sign}{digits}{}","0".repeat(point as usize-digits.len()))}
    else{format!("{sign}{}.{}",&digits[..point as usize],&digits[point as usize..])};
    Ok(plain)
}
#[cfg(test)]
pub(crate) fn json_decimal(v:&Value)->Result<crate::round::Decimal,crate::round::GradeError>{
    crate::round::Decimal::parse(&plain_json_decimal(v)?)
}

// A hotspot is an ordinary timed question, but its solution coordinates
// belong exclusively to the server until the result phase.
pub(crate) fn coordinate(v:&Value,radius:bool)->Option<String>{
    let s=plain_json_decimal(v).ok()?;
    // Exact lexical bound check: no rounding at 0, 0.1 or 100.
    let (negative,body)=s.strip_prefix('-').map_or((false,s.as_str()),|x|(true,x));
    let (whole,frac)=body.split_once('.').unwrap_or((body,""));
    let whole=whole.trim_start_matches('0');
    let fraction_nonzero=frac.bytes().any(|b|b!=b'0');
    if negative&&(!whole.is_empty()||fraction_nonzero){return None}
    if whole.len()>3||whole.len()==3&&(whole!="100"||fraction_nonzero){return None}
    if radius&&whole.is_empty()&&frac.as_bytes().first().is_none_or(|&b|b<b'1'){return None}
    Some(s)
}
pub(crate) fn hotspot_values(q:&Value)->Option<[String;3]>{
    cinema_url(&q["media_url"])?;
    let s=&q["solution"];
    Some([coordinate(&s["x"],false)?,coordinate(&s["y"],false)?,coordinate(&s["radius"],true)?])
}
#[cfg(test)]
fn hotspot_key(q:&Value)->Option<(crate::round::Decimal,crate::round::Decimal,crate::round::Decimal)>{
    let [x,y,r]=hotspot_values(q)?;
    use crate::round::Decimal;
    Some((Decimal::parse(&x).ok()?,Decimal::parse(&y).ok()?,Decimal::parse(&r).ok()?))
}

// The original projector plays the clip; players receive only the still.
// The compiler must supply a verified still if fallback is desired.
pub(crate) fn cinema_url(v:&Value)->Option<&str>{
    v.as_str().filter(|s|s.starts_with("https://")&&s.len()>8&&!s.chars().any(|c|c.is_whitespace()||c.is_control()))
}
pub(crate) fn cinema_question(q:&Value)->bool{
    q["kind"]=="video"&&cinema_url(&q["media_url"]).is_some()&&
      q["options"].as_array().is_some_and(|a|(2..=6).contains(&a.len())&&
        q["correct"].as_u64().is_some_and(|i|i<a.len() as u64))
}
fn enter_cinema(tx:&mut postgres::Transaction<'_>,room:&str,q:&Value,now:i64)->Result<(),Error>{
    if cinema_question(q){
        tx.execute("UPDATE qwiz_round_stand.rooms SET cinema_mode='waiting',cinema_wait_us=$2,deadline_us=NULL WHERE id=$1::text::uuid AND phase='question'",
          &[&room,&(now+35_000_000)])?;
    }
    Ok(())
}
// Shared media readiness and timeout transition. Caller owns the room lock.
// The initial wait is never credited as answer time. A late frame fallback
// changes presentation only and never extends an already running deadline.
pub(crate) fn cinema_release(tx:&mut postgres::Transaction<'_>,room:&str,q:&Value,mode:&str,current:&str,deadline:Option<i64>,now:i64)->Result<bool,Error>{
    if !cinema_question(q){return Ok(false)}
    let Some(duration)=seconds(q,"duration",30,10,120)else{return Ok(false)};
    match mode{
        "skip" if deadline.is_none()=>{
            let Some(s)=seconds(q,"answer_duration",8,5,30)else{return Ok(false)};
            tx.execute(REVEAL,&[&room,&(now+s*1_000_000),&now])?;
        }
        "video" if current=="waiting"&&deadline.is_none()=>{
            tx.execute("UPDATE qwiz_round_stand.rooms SET cinema_mode='video',deadline_us=$2 WHERE id=$1::text::uuid",&[&room,&(now+duration*1_000_000)])?;
            tx.execute("UPDATE qwiz_round_stand.ordinary_runs v SET started_us=$2,duration_seconds=$3 FROM qwiz_round_stand.rooms r WHERE r.id=$1::text::uuid AND (v.room,v.question_index,v.generation)=(r.id,r.question_index,r.generation) AND v.closed_us IS NULL",&[&room,&now,&(duration as i32)])?;
        }
        "frame" if current!="frame"&&cinema_url(&q["illustration_url"]).is_some()=>{
            tx.execute("UPDATE qwiz_round_stand.rooms SET cinema_mode='frame',deadline_us=coalesce(deadline_us,$2) WHERE id=$1::text::uuid",&[&room,&(now+duration*1_000_000)])?;
            if deadline.is_none(){
                tx.execute("UPDATE qwiz_round_stand.ordinary_runs v SET started_us=$2,duration_seconds=$3 FROM qwiz_round_stand.rooms r WHERE r.id=$1::text::uuid AND (v.room,v.question_index,v.generation)=(r.id,r.question_index,r.generation) AND v.closed_us IS NULL",&[&room,&now,&(duration as i32)])?;
            }
        }
        _=>return Ok(false),
    }
    if mode!="skip"{
        // A successful release must notify clients even if a running
        // video's deadline was preserved during the switch to its still.
        tx.query_one("SELECT qwiz_round_stand.mark_room_dirty($1::text::uuid,'ordinary')",&[&room])?;
        if deadline.is_none(){
            let done:bool=tx.query_one(r#"SELECT EXISTS(SELECT FROM qwiz_round_stand.answers a
              WHERE (a.room,a.question_index,a.generation)=(r.id,r.question_index,r.generation))
              AND NOT EXISTS(SELECT FROM qwiz_round_stand.players p
                WHERE p.room=r.id AND p.eligible
                AND (NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v WHERE v.room=r.id AND v.question_index=r.question_index)
                OR EXISTS(SELECT FROM qwiz_round_stand.ordinary_run_members m WHERE (m.room,m.question_index,m.player)=(r.id,r.question_index,p.id)))
                AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE (a.room,a.question_index,a.generation,a.player)=(r.id,r.question_index,r.generation,p.id)))
              FROM qwiz_round_stand.rooms r WHERE r.id=$1::text::uuid"#,&[&room])?.get(0);
            if done{
                let Some(s)=seconds(q,"answer_duration",8,5,30)else{return Ok(false)};
                tx.execute(REVEAL,&[&room,&(now+s*1_000_000),&now])?;
            }
        }
    }
    Ok(true)
}

#[cfg(feature="http-stand")]
pub(crate) fn cinema_ready(db:&mut Client,code:&str,index:i32,expected:&str,mode:&str,key:Option<&str>,viewer:Option<(&str,&str,u64)>)->Result<bool,Error>{
    let sid=viewer.map(|v|v.0);let sub=viewer.map(|v|v.1);
    let expiry=viewer.and_then(|v|i64::try_from(v.2).ok());
    let mut tx=db.transaction()?;
    // Filter unauthorized requests before locking the room. Keep the display
    // locked against hiding or key rotation throughout the transition.
    let Some(r)=tx.query_opt(r#"SELECT r.id::text,r.question,r.question_index,r.phase,r.paused,r.deadline_us,
      r.cinema_mode,r.cinema_wait_us,to_jsonb(to_timestamp(r.cinema_wait_us::double precision/1000000))#>>'{}',
      d.owner_id,(d.show_projector AND d.cinema_key::text=$2) IS TRUE
      FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
      JOIN qwiz_round_stand.clock_rooms c ON c.room=r.id
      WHERE d.code=$1 AND ((d.show_projector AND d.cinema_key::text=$2)
       OR EXISTS(SELECT FROM qwiz_geo_stand.auth_sessions s JOIN qwiz_geo_stand.host_admins a USING(user_id)
         WHERE s.id=$3 AND s.user_id=$4 AND d.owner_id=s.user_id AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
           AND clock_timestamp()<to_timestamp($5::bigint::double precision)))
      FOR UPDATE OF r FOR SHARE OF d,c"#,&[&code,&key,&sid,&sub,&expiry])? else{return Ok(false)};
    if !r.get::<_,bool>(10){
        let owner:&str=r.get(9);
        if tx.query_opt("SELECT s.id FROM qwiz_geo_stand.auth_sessions s JOIN qwiz_geo_stand.host_admins a USING(user_id) WHERE s.id=$1 AND s.user_id=$2 AND s.user_id=$3 AND (s.not_after IS NULL OR s.not_after>clock_timestamp()) AND clock_timestamp()<to_timestamp($4::bigint::double precision) FOR SHARE OF s,a",&[&sid,&sub,&owner,&expiry])?.is_none(){return Ok(false)}
    }
    let now:i64=tx.query_one("SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint",&[])?.get(0);
    let deadline:Option<i64>=r.get(5);let wait:Option<i64>=r.get(7);
    if r.get::<_,i32>(2)!=index||r.get::<_,&str>(3)!="question"||r.get::<_,bool>(4)
      ||r.get::<_,Option<&str>>(8)!=Some(expected)||!deadline.or(wait).is_some_and(|t|t>now){return Ok(false)}
    let Some(current)=r.get::<_,Option<&str>>(6)else{return Ok(false)};
    let room:&str=r.get(0);let q:Value=r.get(1);
    if !cinema_release(&mut tx,room,&q,mode,current,deadline,now)?{return Ok(false)}
    tx.commit()?;Ok(true)
}

// Visual flag metadata is public presentation data, not a solution.
pub(crate) fn stripe_parts(v:&Value)->Option<(&str,&[Value])>{
    let orientation=v["orientation"].as_str().filter(|x|matches!(*x,"horizontal"|"vertical"))?;
    let stripes=v["stripes"].as_array().filter(|v|(2..=4).contains(&v.len()))?;
    if !stripes.iter().all(|v|v.as_str().is_some_and(|s|s.len()==7&&s.starts_with('#')&&s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit))){return None}
    Some((orientation,stripes.as_slice()))
}
pub(crate) fn stripe_option(v:&Value)->Option<Value>{
    let (orientation,stripes)=stripe_parts(v)?;
    Some(json!({"orientation":orientation,"stripes":stripes}))
}
pub(crate) fn flag_visual(q:&Value)->Option<Value>{
    if q["kind"]!="flag"||cinema_url(&q["media_url"]).is_none(){return None}
    let v=&q["flag_visual"];
    let mode=v["type"].as_str().filter(|x|matches!(*x,"symbol"|"crop"|"pixel"))?;
    let x=v["x"].as_i64().filter(|x|(10..=90).contains(x))?;
    let y=v["y"].as_i64().filter(|x|(10..=90).contains(x))?;
    let zoom=v["zoom"].as_f64().filter(|x|(1.5..=4.0).contains(x))?;
    let mut result=json!({"type":mode,"x":x,"y":y,"zoom":zoom});
    if mode!="symbol"{result["pixels"]=json!(v["pixels"].as_i64().filter(|x|(14..=48).contains(x))?);}
    Some(result)
}
pub(crate) fn active_flag_shape(q:&Value)->bool{
    q["flag_memory"].is_null()&&q["solution"]["flag_mode"]!="memory"&&q["flag_mode"]!="memory"
      &&(q["flag_visual"].is_null()||flag_visual(q).is_some())
      &&q["options"].as_array().is_none_or(|a|a.iter().all(|v|
        v["stripes"].is_null()&&v["orientation"].is_null()||stripe_option(v).is_some()))
}

// Only basic prepared cards are driven here; media gates and bonus effects stay outside.
pub(crate) fn basic(q: &Value) -> bool {
    q.is_object()
        && active_flag_shape(q)
        && (q["kind"]!="video"||cinema_question(q))
        && (q["kind"]!="hotspot"||hotspot_values(q).is_some())
        && (q["flag_assembly"].is_null()||assembly_view(q,q["kind"].as_str().unwrap_or("single")).is_some())
        && match q.get("kind") {
            None => true,
            Some(kind) => matches!(
                kind.as_str(),
                Some(
                    "single"
                        | "boolean"
                        | "flag"
                        | "portrait"
                        | "image"
                        | "audio"
                        | "video"
                        | "map"
                        | "poll"
                        | "multi"
                        | "order"
                        | "sequence"
                        | "match"
                        | "text"
                        | "date"
                        | "riddle"
                        | "blitz"
                        | "number"
                        | "estimate"
                        | "puzzle"
                        | "hotspot"
                )
            ),
        }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Idle,
    Wake,
    Revealed,
    NextQuestion,
    RoundStats,
    RoundIntro,
    Activity,
    Finished,
    Retry,
    Parked,
}


/// Shared ordinary-question transition authority. The caller must hold the
/// room row lock and validate the current generation and authorization.
pub(crate) struct Transitions { reveal: Statement, next: Statement, start: Statement, open_countdown: Statement, boundary: crate::ordinary_results::Boundary, boost:crate::bonus_pg_stand::Apply }
impl Transitions {
    pub(crate) fn attach(db: &mut Client) -> Result<Self, Error> {
        Ok(Self { reveal: db.prepare(REVEAL)?, next: db.prepare(NEXT)?, start: db.prepare(START)?, open_countdown: db.prepare(OPEN_COUNTDOWN)?, boundary: crate::ordinary_results::Boundary::attach(db)?, boost:crate::bonus_pg_stand::Apply::attach(db)? })
    }
    pub(crate) fn finish_early(&self, tx: &mut postgres::Transaction<'_>, room:&str,phase:&str,index:i32,q:&Value,now:i64)->Result<(),Error>{
        self.boundary.finish_early(tx,room,phase,index,q,now)
    }
    pub(crate) fn apply(&self, tx: &mut postgres::Transaction<'_>, room: &str, phase: &str,
        generation: &str, index: i32, q: Value, now: i64, manual_next:bool) -> Result<Step, Error> {
        if !basic(&q) {
            return Ok(Step::Parked);
        }
        if phase == "intermission" { return self.boundary.apply(tx,room,phase,index,&q,now,manual_next); }
        if phase == "countdown" {
            let Some(s) = seconds(&q, "duration", 30, 10, 120) else { return Ok(Step::Parked); };
            if !self.boost.on_open(tx,room,index,&q)?{return Ok(Step::Parked)}
            tx.execute(&self.open_countdown, &[&room, &(now + s * 1_000_000), &now, &(s as i32)])?;
            self.boost.project(tx,room,index)?;
            enter_cinema(tx,room,&q,now)?;
            return Ok(Step::NextQuestion);
        }
        if phase == "question" {
            let Some(s) = seconds(&q, "answer_duration", 8, 5, 30) else {
                return Ok(Step::Parked);
            };
            tx.execute(&self.reveal, &[&room, &(now + s * 1_000_000), &now])?;
            return Ok(Step::Revealed);
        }
        let Some(row) = tx.query_opt(&self.next, &[&room, &generation, &index, &q])? else {
            return self.boundary.apply(tx,room,phase,index,&q,now,manual_next);
        };
        let next: Value = row.get(1);
        if q.get("round_index") != next.get("round_index") { return self.boundary.apply(tx,room,phase,index,&q,now,manual_next); }
        let q = next;
        let Some(s) = seconds(&q, "duration", 30, 10, 120).filter(|_| basic(&q)) else {
            return Ok(Step::Parked);
        };
        tx.execute(
            &self.start,
            &[&room, &row.get::<_, String>(0), &q, &(now + s * 1_000_000), &now, &(s as i32)],
        )?;
        self.boost.project(tx,room,index.checked_add(1).ok_or(Error::InvalidInput)?)?;
        enter_cinema(tx,room,&q,now)?;
        Ok(Step::NextQuestion)
    }
}

struct Entry {
    ticket: Ticket,
    at: Instant,
    retry: u8,
}
pub struct Worker<'a> {
    wake: &'a mut Client,
    db: &'a mut Client,
    plan: Statement,
    lock: Statement,
    effective_deadline: Statement,
    transitions: Transitions,
    pending: HashMap<String, Entry>,
    deadlines: BTreeSet<(Instant, String)>,
}

impl<'a> Worker<'a> {
    /// Two dedicated connections. After a connection error, reconnect and attach
    /// again to rebuild pending timers from committed state.
    pub fn attach(wake: &'a mut Client, db: &'a mut Client) -> Result<Self, Error> {
        guard_database(wake)?;
        guard_database(db)?;
        let registered:i64=wake.query_one(
            "SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgenabled IN ('O','A') AND (tgrelid,tgname) IN (
              ('qwiz_round_stand.rooms'::regclass,'wake_ordinary_room'),
              ('qwiz_round_stand.clock_rooms'::regclass,'wake_ordinary_binding'),
              ('qwiz_round_stand.clock_next'::regclass,'wake_ordinary_next'),
              ('qwiz_round_stand.answers'::regclass,'wake_native_fog_answer'),
              ('qwiz_round_stand.players'::regclass,'wake_native_fog_eligibility'),
              ('qwiz_geo_stand.finish_gate'::regclass,'wake_linked_geography'))",&[])?.get(0);
        if registered != 6 {
            return Err(Error::WrongDatabase);
        }
        wake.batch_execute("LISTEN qwiz_ordinary_clock_v1")?;
        let plan = wake.prepare(&format!("{PLAN} AND r.id=$1::text::uuid"))?;
        let rows = wake.query(PLAN, &[])?;
        let lock = db.prepare(LOCK)?;
        let effective_deadline=db.prepare("SELECT qwiz_round_stand.timeline_wake_us($1::text::uuid,$2,$3,$4,$5)")?;
        let transitions = Transitions::attach(db)?;
        let mut w = Self {
            wake,
            db,
            plan,
            lock,
            effective_deadline,
            transitions,
            pending: HashMap::new(),
            deadlines: BTreeSet::new(),
        };
        for row in rows {
            let (ticket, at) = ticket(&row);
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

    fn cancel(&mut self, room: &str) -> Option<Entry> {
        let old = self.pending.remove(room)?;
        self.deadlines.remove(&(old.at, room.to_owned()));
        Some(old)
    }
    fn install(&mut self, room: String, e: Entry) {
        self.cancel(&room);
        self.deadlines.insert((e.at, room.clone()));
        self.pending.insert(room, e);
    }
    fn refresh(&mut self, room: String) -> Result<(), Error> {
        match self.wake.query_opt(&self.plan, &[&room])? {
            Some(r) => {
                let (ticket, at) = ticket(&r);
                if self.pending.get(&room).is_none_or(|e| e.ticket != ticket) {
                    self.install(
                        room,
                        Entry {
                            ticket,
                            at,
                            retry: 0,
                        },
                    );
                }
            }
            None => {
                self.cancel(&room);
            }
        }
        Ok(())
    }

    fn advance(&mut self, room: &str, t: &Ticket) -> Result<Step, Error> {
        let mut tx = self.db.transaction()?;
        let Some(row) = tx.query_opt(
            &self.lock,
            &[&room, &t.phase, &t.generation, &t.index, &t.deadline],
        )?
        else {
            return Ok(Step::Retry);
        };
        let q: Value = row.get(0);
        let now: i64 = row.get(1);
        let mode:Option<&str>=row.get(2);
        if mode==Some("waiting"){
            if now<t.deadline{return Ok(Step::Retry)}
            let fallback=if cinema_url(&q["illustration_url"]).is_some(){"frame"}else{"skip"};
            if !cinema_release(&mut tx,room,&q,fallback,"waiting",None,now)?{return Ok(Step::Parked)}
            let phase:String=tx.query_one("SELECT phase FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",&[&room])?.get(0);
            tx.commit()?;
            return Ok(if phase=="result"{Step::Revealed}else{Step::NextQuestion});
        }
        if now < t.deadline {
            // A stale early timer cannot reveal a newer generation or an
            // unexpired eligible player. Recompute in a fresh statement
            // under the same room lock as answers and host transitions.
            if !matches!(t.phase.as_str(),"question"|"intermission") || now<t.wake_us {return Ok(Step::Retry)}
            let current:i64=tx.query_one(&self.effective_deadline,&[&room,&t.index,&t.generation,&t.deadline,&t.phase])?.get(0);
            if now<current{return Ok(Step::Retry)}
        }
        let step = self.transitions.apply(&mut tx, room, &t.phase, &t.generation, t.index, q, now,false)?;
        if matches!(step, Step::Revealed | Step::NextQuestion | Step::RoundStats | Step::RoundIntro | Step::Activity | Step::Finished) { tx.commit()?; }
        Ok(step)
    }

    fn fire(&mut self, room: String) -> Result<Step, Error> {
        let Some(mut e) = self.cancel(&room) else {
            return Ok(Step::Idle);
        };
        let step = self.advance(&room, &e.ticket)?;
        if step != Step::Retry {
            return Ok(step);
        } // Commit notification arms the next timer.
        let Some(row) = self.wake.query_opt(&self.plan, &[&room])? else {
            return Ok(Step::Wake);
        };
        let (ticket, at) = ticket(&row);
        if ticket != e.ticket {
            self.install(
                room,
                Entry {
                    ticket,
                    at,
                    retry: 0,
                },
            );
            return Ok(Step::Wake);
        }
        if e.retry >= 7 {
            return Ok(Step::Parked);
        }
        e.at = at.max(Instant::now() + Duration::from_millis((25u64 << e.retry).min(1000)));
        e.retry += 1;
        self.install(room, e);
        Ok(Step::Retry)
    }

    fn due(&self) -> Option<String> {
        self.deadlines
            .first()
            .filter(|(at, _)| *at <= Instant::now())
            .map(|(_, r)| r.clone())
    }
    /// An idle interval makes no SQL query. One step handles one committed wake or timer.
    pub fn step(&mut self, max_wait: Duration) -> Result<Step, Error> {
        if let Some(room) = self.due() {
            return self.fire(room);
        }
        let wait = self.deadlines.first().map_or(max_wait, |(at, _)| {
            max_wait.min(at.saturating_duration_since(Instant::now()))
        });
        let event = self.wake.notifications().timeout_iter(wait).next()?;
        if let Some(event) = event {
            let room = event.payload();
            if event.channel() == "qwiz_ordinary_clock_v1"
                && room.len() == 36
                && room.bytes().enumerate().all(|(i, b)| {
                    if [8, 13, 18, 23].contains(&i) {
                        b == b'-'
                    } else {
                        b.is_ascii_hexdigit()
                    }
                })
            {
                self.refresh(room.to_owned())?;
            }
            return Ok(Step::Wake);
        }
        self.due().map_or(Ok(Step::Idle), |room| self.fire(room))
    }
}

#[cfg(test)]
mod hotspot_wire_tests {
    use super::*;
    use crate::round::{grade,Answer,Decimal,GradeError,Key};
    #[test]
    fn exact_json_decimal_and_hotspot_bounds() {
        let read=|s:&str|serde_json::from_str::<Value>(s).unwrap();
        for (wire,plain) in [("5.5e1","55"),("1e-1","0.1"),("1.234e-2","0.01234"),("-5E+1","-50"),("55.000000000000000001","55.000000000000000001")]{
            assert_eq!(json_decimal(&read(wire)).unwrap(),Decimal::parse(plain).unwrap());
        }
        assert_eq!(json_decimal(&read("1e-19")),Err(GradeError::NeedsSqlNumeric));
        assert_eq!(json_decimal(&json!("55")),Err(GradeError::InvalidNumber));
        let q=json!({"kind":"hotspot","media_url":"https://example.invalid/a.png","solution":{"x":50,"y":50,"radius":5}});
        let (x,y,radius)=hotspot_key(&q).unwrap();
        assert!(basic(&q));
        let key=Key::Hotspot{x,y,radius};
        assert!(grade(&key,Answer::Hotspot(json_decimal(&read("55")).unwrap(),y),None).unwrap().correct);
        assert!(!grade(&key,Answer::Hotspot(json_decimal(&read("55.000000000000000001")).unwrap(),y),None).unwrap().correct);
        for (field,value) in [("x",json!(-1)),("y",json!(101)),("radius",json!(0)),("radius",json!("5"))]{
            let mut bad=q.clone();bad["solution"][field]=value;
            assert!(hotspot_key(&bad).is_none());
            assert!(!basic(&bad));
        }
    }
}
