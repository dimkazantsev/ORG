//! Isolated public-schema answer adapter. Not registered on the HTTP router.
//! Reuses native grading and the shared legacy room transition primitives.
use super::{jwt::{self, Verified}, public_answer_http::{micros, AnswerSample}};
use std::time::Instant;
use crate::ordinary_pg_stand::{Error as GradeError, Grader};
use postgres::{Client, Statement};
use serde_json::{json, Value};

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    Database,
    NotIsolated,
    Denied,
    Closed,
    Stale,
    StaleControl,
    RequestConflict,
    Invalid,
    Session,
    Full,
    Ineligible,
    FlagLocked,
    TimeFog,
    TapRate,
    Duplicate,
    Unsupported,
}
impl From<postgres::Error> for Error {
    fn from(_: postgres::Error) -> Self { Self::Database }
}
impl From<GradeError> for Error {
    fn from(e: GradeError) -> Self {
        match e {
            GradeError::Database => Self::Database,
            GradeError::Legacy => Self::Unsupported,
            GradeError::FlagLocked => Self::FlagLocked,
            _ => Self::Invalid,
        }
    }
}

pub struct PublicAnswer {
    context: Statement,
    persist: Statement,
    view: Statement,
    verdict: Statement,
    cinema_ready: Statement,
    host_context: Statement,
    host_start: Statement,
    host_advance: Statement,
    join_context: Statement,
    join_save: Statement,
    lobby_context:Statement,
    lobby_apply:Statement,
    lobby_view:Statement,
    room_setup:Statement,
    create_context:Statement,
    create_apply:Statement,
    prepare_context:Statement,
    prepare_apply:Statement,
    intro_start:Statement,
    intro_open:Statement,
    prepared_tick:Statement,
    event_page:Statement,
    event_ticket:Statement,
    pub(super) captain:super::public_captain::Captain,
    pub(super) geo:super::public_geography::Geography,
    grader: Grader,
    sessions_required: bool,
}

// The fixture gets a fresh PostgreSQL snapshot after the room lock in a
// separate internal command, without spending a second socket round trip.
const CONTEXT: &str = r#"
SELECT * FROM public.qwiz_fixture_answer_context($1::text::uuid,$2::text::uuid,$3::jsonb,$4::bigint,$5::text::uuid,$6::bool)
"#;

// Only persistence is batched. Rust still validates the request and grades
// before passing typed values while the canonical room lock is held.
const PERSIST: &str = r#"
SELECT public.qwiz_fixture_persist_answer($1::text::uuid,$2::text::uuid,$3,$4,$5,$6,$7::jsonb,$8::text::uuid,$9)
"#;
const NORM: &str = r#"
SELECT coalesce(array_agg(CASE WHEN $2::bool THEN lower(btrim(item))
 ELSE public.qwiz_normalize_answer(item) END ORDER BY pos),'{}')
FROM unnest($1::text[]) WITH ORDINALITY AS s(item,pos)
"#;

fn bounded_seconds(duration:&Value)->Result<i32,Error> {
    let n=if duration.is_null(){30}else{
        duration.as_i64().or_else(||duration.as_str().and_then(|v|v.parse().ok())).ok_or(Error::Unsupported)?
    };
    Ok(n.clamp(10,120) as i32)
}

fn media_location(value: &Value) -> Option<&str> {
    let url = value.as_str()?;
    let address = url.strip_prefix("https://")?;
    let host = address.split(['/', '?', '#']).next()?;
    (!host.is_empty() && !host.contains('@') && !url.contains('\\')
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())).then_some(url)
}
fn image_option_flag(q: &Value) -> bool {
    q["kind"] == "flag" && matches!(q["solution"]["flag_mode"].as_str(),Some("picker"|"similar"|"geo"))
}
fn geo_flag(q: &Value) -> bool {
    q["kind"]=="flag" && q["solution"]["flag_mode"]=="geo"
}
fn valid_distinct_flag_options<'a>(
    options: &'a [Value], mut get_label: impl FnMut(usize,&'a Value)->Option<&'a str>,
) -> bool {
    if options.len()!=4 {return false;}
    let mut urls=["";4];
    let mut names: [String;4]=std::array::from_fn(|_|String::new());
    for (i,option) in options.iter().enumerate() {
        let Some(url)=media_location(&option["image_url"]) else{return false;};
        let path=url.split_once('?').map_or(url,|(path,_)|path);
        let Some(label)=get_label(i,option).map(str::trim) else{return false;};
        let len=label.chars().count();
        let name=label.to_lowercase();
        if !path.ends_with(".svg") || !(2..=110).contains(&len)
            || urls[..i].contains(&url) || names[..i].contains(&name)
        {return false;}
        urls[i]=url;
        names[i]=name;
    }
    true
}
fn mislabeled_flag(q: &Value) -> bool {
    q["kind"]=="flag" && q["solution"]["flag_mode"]=="errors"
}
fn valid_mislabeled_flag(q: &Value, options: &[Value]) -> bool {
    q["solution"]["error_kind"]=="mislabeled"
        && q["solution"]["option_labels"].is_null()
        && options.iter().all(|v|v.as_object().is_some_and(|o|o.len()==2))
        && valid_distinct_flag_options(options,|_,option|option["label"].as_str())
}
fn stripe_option_flag(q: &Value) -> bool {
    q["kind"]=="flag" && q["solution"]["flag_mode"]=="colors"
}
fn valid_color_options(options: &[Value], labels: &[Value]) -> bool {
    if options.len()!=4 || labels.len()!=4 {return false;}
    let orientation=&options[0]["orientation"];
    let mut names=["";4];
    for (i,(option,label)) in options.iter().zip(labels).enumerate() {
        let Some(label)=label.as_str().map(str::trim).filter(|s|!s.is_empty()) else{return false;};
        if names[..i].contains(&label)
            || option.as_object().is_none_or(|o|o.len()!=2)
            || &option["orientation"]!=orientation
            || crate::ordinary_clock::stripe_parts(option).is_none()
            || options[..i].contains(option)
        {return false;}
        names[i]=label;
    }
    true
}
fn masked_flag(q: &Value) -> bool {
    q["kind"]=="flag" && matches!(q["solution"]["flag_mode"].as_str(),Some("symbols"|"fragments"))
}
fn valid_masked_flag(q: &Value) -> bool {
    let Some(url)=media_location(&q["media_url"]) else{return false;};
    let path=url.split_once('?').map_or(url,|(path,_)|path);
    let visual_mode_is_valid=matches!(
        (q["solution"]["flag_mode"].as_str(),q["flag_visual"]["type"].as_str()),
        (Some("symbols"),Some("symbol")) | (Some("fragments"),Some("crop"|"pixel"))
    );
    path.ends_with(".svg")
        && visual_mode_is_valid
        && crate::ordinary_clock::flag_visual(q).is_some()
        && (q["solution"]["flag_visual"].is_null() || q["solution"]["flag_visual"]==q["flag_visual"])
}
fn history_flag(q: &Value) -> bool {
    q["kind"]=="flag" && q["solution"]["flag_mode"]=="history"
}
fn valid_flag_history(q: &Value, options: &[Value]) -> bool {
    let Some(sources)=q["solution"]["source_urls"].as_array() else{return false;};
    if options.len()!=4 || !(1..=3).contains(&sources.len())
        || !sources.iter().all(|v|media_location(v).is_some_and(|url|
            url.strip_prefix("https://").and_then(|u|u.split_once('/')).is_some_and(|(_,path)|!path.is_empty())))
    {return false;}
    let mut names: [String;4]=std::array::from_fn(|_|String::new());
    for (i,option) in options.iter().enumerate() {
        let Some(label)=option.as_str().map(str::trim) else{return false;};
        let name=label.to_lowercase();
        if !(1..=120).contains(&label.chars().count()) || names[..i].contains(&name) {return false;}
        names[i]=name;
    }
    true
}
fn multi_flag(q: &Value) -> bool {
    q["kind"]=="multi" && q["solution"]["flag_mode"]=="multiple"
}
fn choice_indices(q:&Value)->Option<([usize;6],usize)> {
    let options=q["options"].as_array()?;
    let kind=q["kind"].as_str()?;
    let images=image_option_flag(q);
    let multi_flag=multi_flag(q);
    let geo=geo_flag(q);
    let history=history_flag(q);
    let stripes=stripe_option_flag(q);
    let masked=masked_flag(q);
    let mislabeled=mislabeled_flag(q);
    if images || multi_flag {
        let labels=q["solution"]["option_labels"].as_array()?;
        if options.len()!=4 || labels.len()!=options.len()
            || !options.iter().all(|v|v.as_object().is_some_and(|o|
                o.len()==1 && media_location(&v["image_url"]).is_some()))
            || !labels.iter().all(|v|v.as_str().is_some_and(|s|!s.trim().is_empty()))
            || ((geo || multi_flag || q["solution"]["flag_mode"]=="similar") && !valid_distinct_flag_options(options,|i,_|labels[i].as_str()))
        {return None;}
    } else if mislabeled {
        if !valid_mislabeled_flag(q,options) {return None;}
    } else if stripes {
        if !valid_color_options(options,q["solution"]["option_labels"].as_array()?) {return None;}
    } else if options.is_empty() || !options.iter().all(Value::is_string) {return None;}
    if kind=="flag" {
        // Ordinary country, image, symbol and stripe choices share the same
        // indexed key. The compiler emits null optional
        // flag fields, an empty illustration URL and a normal round sound.
        if !(2..=6).contains(&options.len())
            || (!images && !mislabeled && !stripes && options.iter().any(|v|v.as_str().is_none_or(|s|s.trim().is_empty())))
            || ["flag_memory","flag_assembly"].iter().any(|key|
                !q[*key].is_null() || !q["solution"][*key].is_null())
            || (if masked { options.len()!=4 || !valid_masked_flag(q) }
                else { !q["flag_visual"].is_null() || !q["solution"]["flag_visual"].is_null() })
            || (history && !valid_flag_history(q,options))
            || q["solution"]["cinema"]==true
            || !(q["solution"]["flag_mode"].is_null() || q["solution"]["flag_mode"]=="country" || images || mislabeled || stripes || masked || history)
            || !(q["flag_mode"].is_null() || q["flag_mode"]==q["solution"]["flag_mode"] || (!images && !mislabeled && !stripes && !masked && !history && q["flag_mode"]=="country"))
            || (if geo {
                !media_location(&q["media_url"]).is_some_and(|url|url.split('?').next().is_some_and(|path|path.ends_with(".svg")))
            } else if history {
                !q["media_url"].is_null() && q["media_url"]!="" && media_location(&q["media_url"]).is_none()
            } else if images || mislabeled || stripes {
                !q["media_url"].is_null() && q["media_url"]!=""
            } else { media_location(&q["media_url"]).is_none() })
            || !q["illustration_url"].is_null() && q["illustration_url"]!="" && media_location(&q["illustration_url"]).is_none()
        {return None;}
    } else if multi_flag {
        // The prepared compiler emits optional null fields and a normal sound.
        if ["flag_memory","flag_assembly","flag_visual"].iter().any(|key|
                !q[*key].is_null() || !q["solution"][*key].is_null())
            || q["solution"]["cinema"]==true
            || !(q["flag_mode"].is_null() || q["flag_mode"]=="multiple")
            || (!q["media_url"].is_null() && q["media_url"]!="")
            || (!q["illustration_url"].is_null() && q["illustration_url"]!="" && media_location(&q["illustration_url"]).is_none())
        {return None;}
    } else if kind=="single" && q["card_type"]=="round" && q["task_key"].as_str().is_some_and(|k|k.len()==32&&k.bytes().all(|c|c.is_ascii_hexdigit())) {
        // Original compiled plain single: optional media/flag fields are explicit
        // null/empty, and round_sound is presentation metadata, not a game mode.
        if ["flag_memory","flag_assembly","flag_visual"].iter().any(|k|!q[*k].is_null())
            || q["media_url"]!="" || q["illustration_url"]!="" || q["solution"].as_object().is_none_or(|s|s.len()!=1)
            || q["solution"]["correct"]!=q["correct"]{return None;}
    } else {
        if ["flag_memory","flag_assembly","flag_visual","round_sound"].iter().any(|field|q.get(*field).is_some()){
            return None;
        }
        if matches!(kind,"image"|"portrait"|"map"|"audio") {
            if q["solution"]["cinema"]==true || media_location(&q["media_url"]).is_none()
                || q["illustration_url"].as_str().is_some_and(|url| !url.is_empty())
            {return None;}
        } else if kind=="video" {
            if media_location(&q["media_url"]).is_none() || !(2..=6).contains(&options.len())
                || (!q["illustration_url"].is_null() && media_location(&q["illustration_url"]).is_none()) {return None;}
        } else if q.get("media_url").is_some() {return None;}
    }
    let index=|i:&Value|i.as_u64().filter(|n|*n<=5 && *n<options.len() as u64).map(|n|n as usize);
    match kind {
        "single" | "image" | "portrait" | "map" | "audio" | "video" | "flag"=>Some(([index(&q["correct"])?,0,0,0,0,0],1)),
        "boolean" if options.len()==2=>Some(([index(&q["correct"])?,0,0,0,0,0],1)),
        "multi"=>{
            if options.len()>6 {return None;}
            let key=q["solution"]["correct_indices"].as_array()?;
            if key.len()<2 || key.len()>6 || (multi_flag && key.len()>3) {return None;}
            let mut used=0u8;
            let mut indices=[0;6];
            for (position,raw) in key.iter().enumerate(){
                let i=index(raw)?;
                let bit=1u8<<i;
                if used&bit!=0 {return None;}
                used|=bit;
                indices[position]=i;
            }
            Some((indices,key.len()))
        },
        _=>None,
    }
}
fn numeric_value(value:&Value)->Option<std::borrow::Cow<'_,str>> {
    value.as_str().map(std::borrow::Cow::Borrowed).or_else(||
        crate::ordinary_clock::plain_json_decimal(value).ok().map(std::borrow::Cow::Owned))
}
fn supported_question(q:&Value)->bool {
    let kind=q["kind"].as_str().unwrap_or("");
    if !q["flag_assembly"].is_null() {
        return q["flag_memory"].is_null() && q["flag_visual"].is_null()
            && matches!(q["media_url"].as_str(),None|Some(""))
            && q["solution"]["cinema"]!=true
            && crate::ordinary_clock::active_flag_shape(q)
            && crate::ordinary_clock::assembly_view(q,kind).is_some();
    }
    if kind=="hotspot" {
        return !["flag_memory","flag_assembly","flag_visual","round_sound"].iter().any(|field|q.get(*field).is_some())
            && q["solution"]["cinema"]!=true
            && media_location(&q["media_url"]).is_some()
            && crate::ordinary_clock::hotspot_values(q).is_some();
    }
    if !matches!(kind,"text"|"date"|"riddle"|"puzzle"|"blitz"|"number"|"estimate"|"order"|"sequence"|"match"|"poll") {return choice_indices(q).is_some();}
    if ["flag_memory","flag_assembly","media_url","round_sound"].iter().any(|field|q.get(*field).is_some()) {
        return false;
    }
    if kind=="poll" {
        return q["options"].as_array().is_some_and(|options|
            (2..=6).contains(&options.len()) && options.iter().all(|v|v.as_str().is_some_and(|s|!s.trim().is_empty())));
    }
    let solution=&q["solution"];
    if kind=="match" {
        let (Some(left),Some(choices),Some(matches))=(q["options"].as_array(),
            q["match_choices"].as_array(),solution["matches"].as_array()) else{return false;};
        let valid=|v:&Value|v.as_str().is_some_and(|s|!s.trim().is_empty());
        return !left.is_empty() && !choices.is_empty() && left.len()==matches.len() &&
            left.iter().chain(choices).chain(matches).all(valid);
    }
    if matches!(kind,"order"|"sequence") {
        let (Some(options),Some(order))=(q["options"].as_array(),solution["order"].as_array()) else{return false;};
        let valid=|v:&Value|v.as_str().is_some_and(|s|!s.trim().is_empty());
        return !options.is_empty() && options.len()==order.len() &&
            options.iter().all(valid) && order.iter().all(valid);
    }
    if matches!(kind,"number"|"estimate") {
        use crate::round::{Decimal,GradeError};
        let valid=|v:&Value|numeric_value(v).is_some_and(|n|
            matches!(Decimal::parse(&n),Ok(_)|Err(GradeError::NeedsSqlNumeric)));
        let tolerance=&solution["tolerance"];
        return valid(&solution["answer"]) && (tolerance.is_null() || tolerance=="" || valid(tolerance));
    }
    let valid=|answer:&Value|answer.as_str().is_some_and(|s|!s.trim().is_empty());
    valid(&solution["answer"]) && (solution["alternatives"].is_null() ||
        solution["alternatives"].as_array().is_some_and(|a|a.iter().all(valid)))
}

// Editor card positions and ordinary question indexes are independent.
// Each admitted special card must have an ordinary round on both sides.
// One geography visit and one captain duel may run in either order.
// Without a duel, at most two geography visits are supported.
fn prepared_timeline(deck:&[Value],timeline:&[Value])->Result<(Option<Value>,Vec<Value>),Error> {
    if timeline.is_empty() || timeline.len()>60 {return Err(Error::Unsupported);}
    let mixed=timeline.iter().any(|c|matches!(c["settings"]["arcade_mode"].as_str(),Some("captain"|"russia_map"|"sequence_memory"|"noise"|"blitz"|"tug")));
    let mut geo=Vec::with_capacity(2);
    let mut last_special_after_questions=None;
    let mut next=0;
    let mut captain:Option<Value>=None;
    let mut single_bonus:Option<Value>=None;
    for (index,card) in timeline.iter().enumerate() {
        let settings=card["settings"].as_object().ok_or(Error::Unsupported)?;
        if card["first_question"].as_u64()!=Some(next as u64) {return Err(Error::Unsupported);}
        let mode=settings.get("arcade_mode").filter(|v|!v.is_null());
        match card["type"].as_str() {
            Some("intro") if index==0 && mode.is_none() && timeline.len()==6 &&
                timeline[1]["type"]=="round" && timeline[1]["settings"]["arcade_mode"].is_null() &&
                timeline[2]["type"]=="bonus" && timeline[2]["settings"]["arcade_mode"]=="blitz" &&
                timeline[3]["type"]=="bonus" && timeline[3]["settings"]["arcade_mode"]=="tug" &&
                timeline[4]["type"]=="round" && timeline[4]["settings"]["arcade_mode"].is_null() && timeline[5]["type"]=="finale"=>{}
            Some("round") if mode.is_none() && (mixed||settings.is_empty())=>{
                let start=next;
                while let Some(question)=deck.get(next) {
                    let round=&question["round_index"];
                    if round.as_u64()!=Some(index as u64) && !(index==0&&round.is_null()) {break;}
                    next+=1;
                }
                if next==start {return Err(Error::Unsupported);}
            }
            Some("round") if mode.is_some_and(|v|v=="russia_map")=>{
                if single_bonus.is_some() || captain.as_ref().is_some_and(|c|c["mode"]=="sequence_memory") || (captain.is_some() && !geo.is_empty()) || geo.len()>=2 || last_special_after_questions==Some(next) || next==0 || next>=deck.len(){
                    return Err(Error::Unsupported);
                }
                geo.push(super::public_geography::config(index,card)?);
                last_special_after_questions=Some(next);
            }
            Some("bonus") if mode.is_some_and(|v|v=="blitz")=>{
                if single_bonus.is_some() || captain.is_some() || !geo.is_empty() || next==0 || next>=deck.len(){return Err(Error::Unsupported);}
                // Resolve the next playable editor card while the original timeline is
                // already in memory. Persist that position for both settlement and role reads.
                let following=timeline.get(index+1).ok_or(Error::Unsupported)?;
                let target_mode=&following["settings"]["arcade_mode"];
                if !((following["type"]=="round"&&target_mode.is_null()) ||
                     (following["type"]=="bonus"&&target_mode=="tug")) {return Err(Error::Unsupported);}
                let mut roulette=super::public_roulette::config(index,&card["settings"])?;
                roulette["skip_card"]=json!(index+1);
                single_bonus=Some(roulette);
                last_special_after_questions=Some(next);
            }
            Some("bonus") if mode.is_some_and(|v|v=="tug")=>{
                if captain.is_some() || !geo.is_empty() || next==0 || next>=deck.len(){return Err(Error::Unsupported);}
                let tug=super::public_tug::config(index,&card["settings"])?;
                single_bonus=Some(match single_bonus.take(){
                    None=>tug,
                    Some(roulette) if roulette["mode"]=="roulette" && roulette["skip_card"].as_u64()==Some(index as u64)=>
                        json!({"mode":"roulette_then_tug","roulette":roulette,"tug":tug}),
                    Some(_)=>return Err(Error::Unsupported),
                });
                last_special_after_questions=Some(next);
            }
            Some("bonus") if mode.is_some_and(|v|v=="noise")=>{
                if single_bonus.is_some() || captain.is_some() || !geo.is_empty() || next==0 || next>=deck.len(){return Err(Error::Unsupported);}
                single_bonus=Some(super::public_noise::config(index,settings));
                last_special_after_questions=Some(next);
            }
            Some("bonus") if mode.is_some_and(|v|v=="sequence_memory")=>{
                if single_bonus.is_some() || captain.is_some() || !geo.is_empty() || next==0 || next>=deck.len(){return Err(Error::Unsupported);}
                captain=Some(super::public_secret::config(index,settings)?);
                last_special_after_questions=Some(next);
            }
            Some("duel"|"bonus") if mode.is_some_and(|v|v=="captain")=>{
                if single_bonus.is_some() || captain.is_some() || geo.len()>1 || last_special_after_questions==Some(next) || next==0 || next>=deck.len() {
                    return Err(Error::Unsupported);
                }
                let setting=|key,default,min,max|match settings.get(key){
                    None|Some(Value::Null)=>Ok(default),
                    Some(v)=>v.as_i64().filter(|n|(min..=max).contains(n)).ok_or(Error::Unsupported),
                };
                captain=Some(json!({"card":index,
                    "duration_seconds":setting("arcade_seconds",100,5,2147480000)?,
                    "rating_points":setting("arcade_score_points",15,0,200)?,
                    "bonus_gap":setting("bonus_lead",15,0,200)?,
                    "bonus_min_points":setting("bonus_min_points",1,1,200)?,
                    "bonus_vote_seconds":setting("bonus_vote_seconds",60,2,2147480000)?}));
                last_special_after_questions=Some(next);
            }
            Some("finale") if mixed && mode.is_none() && index+1==timeline.len() && next==deck.len()=>{},
            _=>return Err(Error::Unsupported),
        }
    }
    if next!=deck.len() || (mixed && ((single_bonus.is_none()&&captain.is_none()&&geo.is_empty())||timeline.last().is_none_or(|c|c["type"]!="finale"))) {
        return Err(Error::Unsupported);
    }
    // The existing fixture function groups single special cards in this
    // parameter and persists Noise independently of Captain/Secret Code.
    Ok((single_bonus.or(captain),geo))
}

impl PublicAnswer {
    /// Deliberately refuse attachment outside the dedicated disposable fixture.
    pub fn attach(db: &mut Client) -> Result<Self, Error> {
        Self::attach_inner(db, false)
    }

    pub(super) fn cinema_ready(&self,db:&mut Client,code:&str,index:i32,expected:&str,mode:&str,
        key:Option<&str>,who:Option<&Verified>)->Result<Value,Error> {
        if !matches!(mode,"video"|"frame"|"skip") || (who.is_none() && key.is_none()) {return Ok(json!(false));}
        let sub=who.map(|w|w.sub.as_str());
        let sid=who.map(|w|w.session_id.as_str());
        let exp=who.and_then(|w|i64::try_from(w.exp).ok());
        let accepted:bool=db.query_one(&self.cinema_ready,&[&code,&index,&expected,&mode,&key,&sub,&sid,&exp])?.get(0);
        Ok(json!(accepted))
    }

    pub(super) fn attach_sessions(db: &mut Client) -> Result<Self, Error> {
        Self::attach_inner(db, true)
    }

    fn attach_inner(db: &mut Client, sessions_required: bool) -> Result<Self, Error> {
        let isolated: bool = db.query_one(
          "SELECT current_database()='qwiz_geo_stand' AND inet_server_addr() IS NOT DISTINCT FROM '127.0.0.1'::inet AND to_regclass('public.qwiz_rust_public_answer_fixture') IS NOT NULL AND (NOT $1::bool OR current_user='qwiz_fixture_answer_runtime')", &[&sessions_required]
        )?.get(0);
        if !isolated { return Err(Error::NotIsolated); }
        Ok(Self {
            context: db.prepare(CONTEXT)?,
            persist: db.prepare(PERSIST)?,
            view: db.prepare("SELECT public.qwiz_fixture_role_lane($1::text,$2::bool,$3::text::uuid,$4::text::uuid,$5::bigint)")?,
            verdict: db.prepare("SELECT public.qwiz_fixture_question_verdict($1::text::uuid,$2::int,$3::text::uuid,$4::text::uuid,$5::bigint)")?,
            cinema_ready: db.prepare("SELECT public.qwiz_fixture_cinema_ready($1::text,$2::int,$3::text,$4::text,$5::text::uuid,$6::text::uuid,$7::text::uuid,$8::bigint)")?,
            host_context:db.prepare("SELECT public.qwiz_fixture_host_context($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            host_start:db.prepare("SELECT public.qwiz_fixture_host_start($1::text::uuid,$2::integer)")?,
            host_advance:db.prepare("SELECT public.qwiz_fixture_host_advance($1::text::uuid,$2::text)")?,
            join_context:db.prepare("SELECT public.qwiz_fixture_join_context($1::text,$2::text::uuid,$3::text::uuid,$4::bigint,$5::text::uuid,$6::text::uuid)")?,
            join_save:db.prepare("SELECT public.qwiz_fixture_join_save($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::text::uuid,$5::text,$6::text,$7::int)")?,
            lobby_context:db.prepare("SELECT public.qwiz_fixture_lobby_context($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint,$5::text,$6::text::uuid)")?,
            lobby_apply:db.prepare("SELECT public.qwiz_fixture_lobby_apply($1::text::uuid,$2::text,$3::text::uuid,$4::text::uuid,$5::text,$6::text::uuid)")?,
            lobby_view:db.prepare("SELECT public.qwiz_fixture_lobby_state($1::text::uuid,$2::text::uuid,$3::bool)")?,
            room_setup:db.prepare("SELECT public.qwiz_fixture_room_setup($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::int)")?,
            create_context:db.prepare("SELECT public.qwiz_fixture_create_context($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            create_apply:db.prepare("SELECT public.qwiz_fixture_create_apply($1::text::uuid,$2::text::uuid,$3::text,$4::integer)")?,
            prepare_context:db.prepare("SELECT public.qwiz_fixture_prepare_context($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            prepare_apply:db.prepare("SELECT public.qwiz_fixture_prepare_apply($1::text::uuid,$2::text::uuid,$3::text,$4::integer,$5::boolean,$6::jsonb,$7::jsonb,$8::jsonb)")?,
            intro_start:db.prepare("SELECT public.qwiz_fixture_intro_start($1::text::uuid)")?,
            intro_open:db.prepare("SELECT public.qwiz_fixture_intro_open($1::text::uuid,$2::integer,$3::boolean)")?,
            prepared_tick:db.prepare("SELECT public.qwiz_fixture_prepared_tick($1::text::uuid,$2::text,$3::integer)")?,
            event_page:db.prepare("SELECT public.qwiz_fixture_event_page($1::text::uuid,$2::bigint,$3::text::uuid,$4::text::uuid,$5::bigint,$6::bytea)")?,
            event_ticket:db.prepare("SELECT public.qwiz_fixture_event_ticket($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            captain:super::public_captain::Captain::attach(db)?,
            geo:super::public_geography::Geography::attach(db)?,
            grader: Grader::attach(db, NORM, false)?,
            sessions_required,
        })
    }

    pub(super) fn question_verdict(&self,db:&mut Client,who:&Verified,room:&str,index:i32)->Result<Value,Error> {
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let row:Value=db.query_one(&self.verdict,&[&room,&index,&who.sub,&who.session_id,&expiry])?.get(0);
        match row["status"].as_str() {
            Some("session")=>Err(Error::Session),
            Some("denied")=>Err(Error::Denied),
            Some("invalid")=>Err(Error::Invalid),
            Some("closed")=>Err(Error::Closed),
            Some("open")=>{
                let correct=row["correct"].as_bool();
                Ok(json!({"answered":correct.is_some(),"correct":correct.unwrap_or(false)}))
            }
            _=>Err(Error::Database),
        }
    }

    pub(super) fn role_view(&self, db: &mut Client, code: &str, projector: bool,
        who: Option<&Verified>) -> Result<Value, Error> {
        let subject=who.map(|w|w.sub.as_str());
        let session=who.map(|w|w.session_id.as_str());
        let expiry=who.map(|w|i64::try_from(w.exp).map_err(|_|Error::Session)).transpose()?;
        if !projector && subject.is_none() { return Err(Error::Session); }
        let mut raw: Value=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        // Existing clients already reread at the intro deadline. All roles see
        // the same guarded transition without adding a browser request or timer.
        if raw["editor_intro_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            db.query_one("SELECT public.qwiz_fixture_editor_intro_open($1::text::uuid,false)",&[&room])?;
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        } else if raw["intro_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            let seconds=bounded_seconds(&raw["intro_question_duration"])?;
            db.query_one(&self.intro_open,&[&room,&seconds,&false])?;
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        } else if raw["captain_intro_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            if raw["secret_intro"]==true {
                let mut tx=db.transaction()?;
                self.captain.open(&mut tx,room,false,true)?;
                tx.commit()?;
            } else {self.captain.open(db,room,false,false)?;}
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        } else if raw["captain_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            self.captain.settle_due(db,room)?;
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        } else if raw["captain_vote_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            self.captain.vote_due(db,room)?;
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        } else if raw["roulette_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            let card=i32::try_from(raw["roulette_card"].as_i64().ok_or(Error::Database)?).map_err(|_|Error::Database)?;
            super::public_roulette::step_due(db,room,card)?;
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        } else if raw["noise_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            super::public_noise::next_due(db,room)?;
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        } else if raw["prepared_due"]==true {
            if matches!(raw["phase"].as_str(),Some("question"|"result")) && !supported_question(&raw["raw_question"]){
                return Err(Error::Unsupported);
            }
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            let phase=raw["phase"].as_str().ok_or(Error::Database)?;
            let index=i32::try_from(raw["index"].as_i64().ok_or(Error::Database)?).map_err(|_|Error::Database)?;
            db.query_one(&self.prepared_tick,&[&room,&phase,&index])?;
            raw=db.query_one(&self.view,&[&code,&projector,&subject,&session,&expiry])?.get(0);
        }
        if let Some(error)=raw["error"].as_str() {
            return Err(match error {
                "session"=>Error::Session,
                "unsupported"=>Error::Unsupported,
                _=>Error::Denied,
            });
        }
        let role=raw["role"].as_str().ok_or(Error::Database)?;
        let phase=raw["phase"].as_str().ok_or(Error::Database)?;
        let host=role=="host";
        let source=&raw["raw_question"];
        if !source.is_null() && !supported_question(source) {return Err(Error::Unsupported);}
        // Explicit allowlist: participants and projector never receive the
        // solution object, only the separately assembled revealed display.
        let prompt=source["prompt"].as_str().or_else(||source["text"].as_str()).unwrap_or("");
        let question=if source.is_null() || host {
            let mut shown=source.clone();
            if shown.is_object() && !shown["prompt"].is_string(){shown["prompt"]=json!(prompt);}
            shown
        }else{
            let mut shown=json!({"kind":source["kind"],"text":source["text"],"prompt":prompt,
                "options":if matches!(source["kind"].as_str(),Some("text"|"date"|"riddle"|"puzzle"|"blitz"|"number"|"estimate"|"hotspot")) { json!([]) } else {source["options"].clone()},
                "duration":raw["duration"]});
            if matches!(source["kind"].as_str(),Some("image"|"portrait"|"map"|"audio"|"hotspot")) {shown["media_url"]=source["media_url"].clone();}
            if source["kind"]=="flag" || multi_flag(source) {
                shown["media_url"]=source["media_url"].clone();
                if masked_flag(source) {
                    if let Some(visual)=crate::ordinary_clock::flag_visual(source) {shown["flag_visual"]=visual;}
                }
                if let Some(url)=media_location(&source["illustration_url"]) {shown["illustration_url"]=json!(url);}
                for field in ["topic","round_title","round_sound"] {
                    if let Some(value)=source[field].as_str() {shown[field]=json!(value);}
                }
            }
            if source["kind"]=="video" {
                if projector && media_location(&source["media_url"]).is_some() {shown["media_url"]=source["media_url"].clone();}
                let still=media_location(&raw["cinema_frame_url"]).or_else(||media_location(&source["illustration_url"]));
                if let Some(still)=still {shown["illustration_url"]=json!(still);}
            }
            if !source["flag_assembly"].is_null() {
                let (palette,order)=crate::ordinary_clock::assembly_view(source,
                    source["kind"].as_str().ok_or(Error::Unsupported)?).ok_or(Error::Unsupported)?;
                shown["flag_assembly"]=palette;
                if phase=="result" {shown["solution"]=json!({"order":order});}
            }
            if source["kind"]=="match" {shown["match_choices"]=source["match_choices"].clone();}
            shown
        };
        let answer=if phase=="result" {
            let explanation=source["explanation"].as_str().unwrap_or("");
            if source["kind"]=="hotspot" {
                let key=&source["solution"];
                json!({"indices":[],"text":"Правильная область отмечена на иллюстрации","explanation":explanation,
                    "image_url":null,"sources":[],"hotspot":{"x":key["x"],"y":key["y"],"radius":key["radius"]}})
            }else if source["kind"]=="poll" {
                json!({"indices":[],"text":"Голосование завершено","explanation":explanation,"image_url":null,"sources":[],"hotspot":null})
            }else if source["kind"]=="match" {
                let left=source["options"].as_array().ok_or(Error::Unsupported)?;
                let matches=source["solution"]["matches"].as_array().ok_or(Error::Unsupported)?;
                let mut label=String::new();
                for (i,(a,b)) in left.iter().zip(matches).enumerate() {
                    if i!=0 {label.push_str("; ");}
                    label.push_str(a.as_str().ok_or(Error::Unsupported)?);
                    label.push_str(" → ");
                    label.push_str(b.as_str().ok_or(Error::Unsupported)?);
                }
                json!({"indices":[],"text":label,"explanation":explanation,"image_url":null,"sources":[],"hotspot":null})
            }else if matches!(source["kind"].as_str(),Some("order"|"sequence")) {
                let order=source["solution"]["order"].as_array().ok_or(Error::Unsupported)?;
                let label=if source["flag_assembly"].is_null() {
                    order.iter().map(Value::as_str).collect::<Option<Vec<_>>>().ok_or(Error::Unsupported)?.join(" → ")
                }else{
                    crate::ordinary_clock::assembly_view(source,source["kind"].as_str().ok_or(Error::Unsupported)?)
                        .ok_or(Error::Unsupported)?.1.join(" → ")
                };
                json!({"indices":[],"text":label,"explanation":explanation,"image_url":null,"sources":[],"hotspot":null})
            }else if matches!(source["kind"].as_str(),Some("text"|"date"|"riddle"|"puzzle"|"blitz"|"number"|"estimate")) {
                let canonical=numeric_value(&source["solution"]["answer"]).ok_or(Error::Unsupported)?;
                json!({"indices":[],"text":canonical.as_ref(),"explanation":explanation,"image_url":null,"sources":[],"hotspot":null})
            }else{
                let (storage,len)=choice_indices(source).ok_or(Error::Unsupported)?;
                let indices=&storage[..len];
                let label=indices.iter().map(|&i|{
                    if source["kind"]=="multi" || image_option_flag(source) || stripe_option_flag(source) {
                        source["solution"]["option_labels"][i].as_str().or_else(||source["options"][i].as_str())
                    } else if mislabeled_flag(source) {
                        source["options"][i]["label"].as_str()
                    } else {source["options"][i].as_str()}
                }).collect::<Option<Vec<_>>>().ok_or(Error::Unsupported)?.join(" · ");
                let image=if image_option_flag(source) || mislabeled_flag(source) {media_location(&source["options"][indices[0]]["image_url"])} else {None};
                let sources=if geo_flag(source) || history_flag(source) || multi_flag(source) {
                    source["solution"]["source_urls"].as_array().into_iter().flatten().filter_map(media_location).collect::<Vec<_>>()
                }else{Vec::new()};
                json!({"indices":indices,"text":label,"explanation":explanation,"image_url":image,"sources":sources,"hotspot":null})
            }
        } else { Value::Null };
        let mut response=json!({
            "code":raw["code"],"title":raw["title"],"phase":phase,"index":raw["index"],"total":raw["total"],
            "server_now":raw["server_now"],"ends_at":raw["ends_at"],"duration":raw["duration"],
            "answers_count":raw["answers_count"],"question":question,
            "answer":answer,"teams":raw["teams"],"paused":raw["paused"],"activity":raw["activity"],
            "question_stats":raw["question_stats"],"_transition":{"action":"none"}
        });
        if phase=="question" && source["kind"]=="video" && !raw["cinema_wait_until"].is_null() {
            response["cinema_wait_until"]=raw["cinema_wait_until"].clone();
            response["cinema_mode"]=raw["cinema_mode"].clone();
            if host {
                if let Some(still)=media_location(&raw["cinema_frame_url"]) {
                    response["question"]["illustration_url"]=json!(still);
                }
            }
        }
        if !raw["team_lobby"].is_null() {response["team_lobby"]=raw["team_lobby"].clone();}
        if !raw["round_results"].is_null() {response["round_results"]=raw["round_results"].clone();}
        if projector {
            response["player_count"]=raw["player_count"].clone();
        } else {
            response["room_id"]=raw["room_id"].clone();
            response["host"]=json!(host);
            response["me"]=raw["me"].clone();
            response["has_answer"]=raw["has_answer"].clone();
            response["eligible"]=raw["eligible"].clone();
            if raw["roulette_skip"]==true {response["roulette_skip"]=json!(true);}
            if host {
                response["control_revision"]=raw["revision"].clone();
                response["players"]=raw["players"].clone();
            }
            if !host && phase=="question" {
                response["question_generation"]=raw["generation"].clone();
            }
        }
        Ok(response)
    }

    pub(super) fn enroll(&self, db:&mut Client, who:&Verified, code:&str, name:&str, group:&str,
        invited_team:Option<&str>, inviter:Option<&str>)->Result<Value,Error> {
        let name=name.trim_matches(' ');
        if !(2..=100).contains(&name.chars().count()) {return Err(Error::Invalid);}
        let group:String=group.trim_matches(' ').chars().take(50).collect();
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        let ctx:Value=tx.query_one(&self.join_context,&[&code,&who.sub,&who.session_id,&expiry,&invited_team,&inviter])?.get(0);
        if let Some(error)=ctx["error"].as_str() {
            return Err(match error {"session"=>Error::Session,"unsupported"=>Error::Unsupported,_=>Error::Denied});
        }
        let room=ctx["room"].as_str().ok_or(Error::Database)?;
        if invited_team.is_some() {
            if ctx["invitation_valid"].as_bool()!=Some(true) {return Err(Error::Denied);}
            if ctx["player"].is_string() && !ctx["team"].is_null() && ctx["team"]!=ctx["requested_team"] {
                return Err(Error::Denied); // no reassignment in this migration lane
            }
        }
        let entry=match ctx["phase"].as_str() {
            Some("lobby")=>0,
            Some("question"|"result") if supported_question(&ctx["question"])=>{
                let index=ctx["index"].as_i64().ok_or(Error::Database)?;
                i32::try_from(index).map_err(|_|Error::Unsupported)?.checked_add(1)
                    .ok_or(Error::Unsupported)?.max(0)
            }
            _=>return Err(Error::Unsupported),
        };
        let player=ctx["player"].as_str();
        let team=if invited_team.is_some() {ctx["requested_team"].as_str()} else {ctx["team"].as_str()};
        if player.is_none() {
            if ctx["count"].as_i64().ok_or(Error::Database)? >=80 {return Err(Error::Full);}
            if team.is_none() && ctx["pending_lane"]!=true {return Err(Error::Unsupported);}
        }
        let reply:Value=tx.query_one(&self.join_save,&[&room,&who.sub,&player,&team,&name,&group,&entry])?.get(0);
        tx.commit()?;
        Ok(reply)
    }

    pub(super) fn lobby_action(&self,db:&mut Client,who:&Verified,room:&str,action:&str,input:Option<&str>)->Result<Value,Error> {
        let (name,target)=match action {
            "claim"|"confirm"|"restart_election"=>(None,None),
            "rename"=>{
                let name=input.ok_or(Error::Invalid)?.trim_matches(' ');
                if !(3..=40).contains(&name.chars().count()) || name.chars().any(char::is_control) {
                    return Err(Error::Invalid);
                }
                (Some(name),None)
            },
            "transfer"|"elect"=>(None,Some(input.filter(|p|jwt::uuid(p)).ok_or(Error::Invalid)?)),
            _=>return Err(Error::Unsupported),
        };
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        let ctx:Value=tx.query_one(&self.lobby_context,&[&room,&who.sub,&who.session_id,&expiry,&action,&target])?.get(0);
        if let Some(error)=ctx["error"].as_str() {
            return Err(match error {"session"=>Error::Session,"unsupported"=>Error::Unsupported,_=>Error::Denied});
        }
        let host=ctx["host"]==true;
        let player=ctx["player"].as_str();
        let occupied=ctx["my_team"].as_str();
        let existing=ctx["already_captain"]==true;
        let mut team=None;
        let write=match (action,ctx["mode"].as_str(),host) {
            ("claim",Some("captain"),false) if player.is_some() && existing=>false,
            ("claim",Some("captain"),false) if player.is_some() && occupied.is_none() && ctx["can_claim"]==true=>{
                team=ctx["next_team"].as_str();
                if team.is_none(){return Err(Error::Denied);}
                true
            },
            ("confirm",Some("election"),true) if ctx["confirmed"]==true=>false,
            ("confirm",Some("election"),true) if ctx["enough_voters"]==true=>true,
            ("elect",Some("election"),false) if player.is_some() && ctx["confirmed"]==true=>true,
            ("restart_election",Some("election"),true) if ctx["confirmed"]==true=>true,
            ("confirm",Some("random"),true) if ctx["has_players"]==true=>ctx["confirmed"]!=true,
            ("rename"|"transfer",Some("captain"|"random"),false)
                if existing && occupied.is_some() && (action=="rename" || ctx["target_on_team"]==true)=>{
                team=occupied;
                true
            },
            _=>return Err(Error::Denied),
        };
        if write && !tx.query_one(&self.lobby_apply,&[&room,&action,&player,&team,&name,&target])?.get::<_,bool>(0) {
            return Err(Error::Denied);
        }
        let reply:Value=tx.query_one(&self.lobby_view,&[&room,&player,&host])?.get(0);
        tx.commit()?;
        Ok(reply)
    }
    pub(super) fn room_setup(&self, db:&mut Client,who:&Verified,room:&str,player:Option<&str>,team:Option<&str>,count:Option<i32>)->Result<Value,Error> {
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        let ctx:Value=tx.query_one(&self.host_context,&[&room,&who.sub,&who.session_id,&expiry])?.get(0);
        if let Some(error)=ctx["error"].as_str(){
            return Err(match error {"session"=>Error::Session,"unsupported"=>Error::Unsupported,_=>Error::Denied});
        }
        if ctx["phase"]!="lobby" {return Err(Error::Denied);}
        let result:String=tx.query_one(&self.room_setup,&[&room,&player,&team,&count])?.get(0);
        match result.as_str(){
            "ok"=>{tx.commit()?;Ok(if player.is_some(){json!(true)}else{json!({"ok":true})})},
            "unsupported"=>Err(Error::Unsupported),
            "denied"=>Err(Error::Denied),
            _=>Err(Error::Database),
        }
    }
    pub(super) fn create_room(&self,db:&mut Client,who:&Verified,quiz:&str,title:Option<&str>,teams:i32)->Result<Value,Error> {
        if !(1..=15).contains(&teams) {return Err(Error::Invalid);}
        let title:String=title.filter(|t|!t.is_empty()).unwrap_or("Новая игра").trim_matches(' ').chars().take(140).collect();
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        let ctx:Value=tx.query_one(&self.create_context,&[&quiz,&who.sub,&who.session_id,&expiry])?.get(0);
        if let Some(error)=ctx["error"].as_str(){
            return Err(match error {"session"=>Error::Session,"unsupported"=>Error::Unsupported,_=>Error::Denied});
        }
        let native=ctx.get("source").map(super::public_studio::compile).transpose()?;
        let ctx=native.as_ref().unwrap_or(&ctx);
        let deck=ctx["questions"].as_array().ok_or(Error::Unsupported)?;
        if deck.is_empty() || !deck.iter().all(supported_question) {return Err(Error::Unsupported);}
        let code:String=tx.query_one(&self.create_apply,&[&quiz,&who.sub,&title,&teams])?.get(0);
        tx.commit()?;
        Ok(json!(code))
    }
    pub(super) fn prepare_room(&self,db:&mut Client,who:&Verified,build:&str,title:Option<&str>,teams:i32,force_new:bool)->Result<Value,Error> {
        if !(1..=15).contains(&teams) {return Err(Error::Invalid);}
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        let ctx:Value=tx.query_one(&self.prepare_context,&[&build,&who.sub,&who.session_id,&expiry])?.get(0);
        if let Some(error)=ctx["error"].as_str(){
            return Err(match error {"session"=>Error::Session,"unsupported"=>Error::Unsupported,_=>Error::Denied});
        }
        let native=ctx.get("source").map(super::public_studio::compile).transpose()?;
        let ctx=native.as_ref().unwrap_or(&ctx);
        let deck=ctx["questions"].as_array().ok_or(Error::Unsupported)?;
        if deck.is_empty() || !deck.iter().all(supported_question) || ctx["issues"]!=json!([]) {
            return Err(Error::Unsupported);
        }
        let timeline=ctx["timeline"].as_array().ok_or(Error::Unsupported)?;
        let (special,geo)=prepared_timeline(deck,timeline)?;
        let geo=Value::Array(geo);
        let title=title.map(|t|t.trim_matches(' ')).filter(|t|!t.is_empty())
            .or_else(||ctx["title"].as_str()).ok_or(Error::Unsupported)?;
        let title:String=title.chars().take(140).collect();
        let reply:Value=tx.query_one(&self.prepare_apply,&[&build,&who.sub,&title,&teams,&force_new,&special,&geo,&native])?.get(0);
        tx.commit()?;
        Ok(reply)
    }
    pub(super) fn events(&self,db:&mut Client,room:&str,after:i64,who:Option<&Verified>,ticket:Option<&[u8;32]>)->Result<Value,Error> {
        let subject=who.map(|w|w.sub.as_str());
        let session=who.map(|w|w.session_id.as_str());
        let expiry=who.map(|w|i64::try_from(w.exp).map_err(|_|Error::Session)).transpose()?;
        let ticket=ticket.map(|t|t.as_slice());
        let value:Option<Value>=db.query_one(&self.event_page,&[&room,&after,&subject,&session,&expiry,&ticket])?.get(0);
        value.ok_or(Error::Denied)
    }
    pub(super) fn projector_ticket(&self,db:&mut Client,room:&str,who:&Verified)->Result<Value,Error> {
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let value:Option<Value>=db.query_one(&self.event_ticket,&[&room,&who.sub,&who.session_id,&expiry])?.get(0);
        value.ok_or(Error::Denied)
    }
    pub(super) fn host_control(&self, db:&mut Client, who:&Verified, room:&str,
        revision:&str, requested:&str)->Result<Value,Error> {
        if !matches!(requested,"start"|"next"|"reveal"|"pause"|"resume"|"finish") {return Err(Error::Unsupported);}
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        let ctx: Value=tx.query_one(&self.host_context,&[&room,&who.sub,&who.session_id,&expiry])?.get(0);
        if let Some(error)=ctx["error"].as_str() {
            return Err(match error {"session"=>Error::Session,"unsupported"=>Error::Unsupported,_=>Error::Denied});
        }
        if ctx["revision"].as_str()!=Some(revision) {return Err(Error::StaleControl);}
        let current=ctx["phase"].as_str().ok_or(Error::Unsupported)?;
        let paused=ctx["paused"].as_bool().ok_or(Error::Database)?;
        let prepared=ctx["prepared_intro"]==true;
        if current!="lobby" && !supported_question(&ctx["current"]) {return Err(Error::Unsupported);}
        let (action,expected)=match (current,requested,paused) {
            ("lobby","start",false) if supported_question(&ctx["first"]) && ctx["participants"].as_u64().unwrap_or(0)>0 && ctx["lobby_ready"]==true =>
                if ctx["editor_starts"]==true {("editor_intro_start","intermission")} else if prepared {("intro_start","countdown")} else {("start","question")},
            ("countdown","next",false) if prepared=>("intro_next","question"),
            ("countdown","pause"|"resume",_) if prepared=>(requested,current),
            ("question","next"|"reveal",false)=>("reveal","result"),
            ("result","next",false) if prepared && ctx["round_boundary"]==true=>("next","intermission"),
            ("result","next",false) if supported_question(&ctx["successor"])=>("next","question"),
            ("result","next",false) if prepared && ctx["successor"].is_null()=>("next","intermission"),
            ("result","next",false) if !prepared && ctx["successor"].is_null()=>("next","finished"),
            ("intermission","next",false) if ctx["editor_intro"]==true=>("editor_intro_next","countdown"),
            ("intermission","next",false) if ctx["roulette_active"]==true=>("roulette_next","intermission"),
            ("intermission","next",false) if ctx["noise_active"]==true=>("noise_next","countdown"),
            ("intermission","next",false) if ctx["tug_active"]==true=>("tug_next","intermission"),
            ("intermission","next",false) if ctx["captain_settled"]==true=>("captain_next","countdown"),
            ("intermission","next",false) if ctx["captain_intro"]==true=>("captain_open","intermission"),
            ("intermission","next",false) if ctx["geo_active"]==true || ctx["geo_intro"]==true || (ctx["round_stats"]==true && (ctx["next_is_geo"]==true || ctx["next_is_captain"]==true || ctx["next_is_noise"]==true || ctx["next_is_roulette"]==true))=>("next","intermission"),
            ("intermission","next",false) if prepared && ctx["round_stats"]==true && ctx["successor"].is_object()=>("next","countdown"),
            ("intermission","next",false) if prepared && ctx["round_stats"]==true=>("next","finished"),
            ("intermission","pause"|"resume",_) if prepared && (ctx["editor_intro"]==true || ctx["round_stats"]==true || ctx["geo_active"]==true || ctx["geo_intro"]==true || ctx["noise_active"]==true || ctx["roulette_active"]==true)=>(requested,current),
            ("question"|"result","finish",false) if !prepared=>("finish","finished"),
            ("question"|"result","pause"|"resume",_)=>(requested,current),
            _=>return Err(Error::Unsupported),
        };
        let phase:String=if action=="start" {
            let seconds=bounded_seconds(&ctx["first"]["duration"])?;
            tx.query_one(&self.host_start,&[&room,&seconds])?.get(0)
        } else if action=="editor_intro_start" {
            tx.query_one("SELECT public.qwiz_fixture_editor_intro_start($1::text::uuid)",&[&room])?.get(0)
        } else if action=="intro_start" {
            tx.query_one(&self.intro_start,&[&room])?.get(0)
        } else if action=="editor_intro_next"{
            if !tx.query_one("SELECT public.qwiz_fixture_editor_intro_open($1::text::uuid,true)",&[&room])?.get::<_,bool>(0){return Err(Error::StaleControl);}
            "countdown".to_owned()
        } else if action=="roulette_next"{
            let card=i32::try_from(ctx["roulette_card"].as_i64().ok_or(Error::Database)?).map_err(|_|Error::Database)?;
            if !super::public_roulette::step(&mut tx,room,card,true)? {return Err(Error::StaleControl);}
            "intermission".to_owned()
        } else if action=="noise_next"{
            if !super::public_noise::next(&mut tx,room,true)? {return Err(Error::StaleControl);}
            "countdown".to_owned()
        } else if action=="tug_next"{
            self.captain.manual_tug_next(&mut tx,room)?;
            "intermission".to_string()
        } else if action=="captain_next"{
            if !self.captain.next(&mut tx,room)? {return Err(Error::Closed);}
            "countdown".to_owned()
        } else if action=="captain_open"{
            if !self.captain.open(&mut tx,room,true,ctx["secret_intro"]==true)? {return Err(Error::StaleControl);}
            "intermission".to_owned()
        } else if action=="intro_next" {
            let seconds=bounded_seconds(&ctx["current"]["duration"])?;
            let opened:bool=tx.query_one(&self.intro_open,&[&room,&seconds,&true])?.get(0);
            if !opened {return Err(Error::StaleControl);}
            "question".to_owned()
        } else {
            tx.query_one(&self.host_advance,&[&room,&action])?.get(0)
        };
        if phase!=expected {return Err(Error::Database);}
        tx.commit()?;
        Ok(json!({"phase":phase,"paused":action=="pause"}))
    }

    /// The caller can only obtain Verified through the existing pinned JWT verifier.
    /// No client-provided player/team identity or correctness is consumed.
    pub fn submit(&self, db: &mut Client, who: &Verified, room: &str, payload: &Value) -> Result<Value, Error> {
        self.submit_measured(db,who,room,payload,None)
    }

    pub(super) fn submit_measured(&self, db: &mut Client, who: &Verified, room: &str,
        payload: &Value, mut trace: Option<&mut AnswerSample>) -> Result<Value, Error> {
        let measure = trace.is_some();
        let mut tick = measure.then(Instant::now);
        if !jwt::uuid(room) || !payload.is_object() { return Err(Error::Invalid); }
        let expiry = i64::try_from(who.exp).map_err(|_| Error::Denied)?;
        let mut tx = db.build_transaction().isolation_level(postgres::IsolationLevel::ReadCommitted).start()?;
        if let Some(sample)=trace.as_deref_mut() { sample.begin_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        // The extra check lives in the existing fresh context query. A share
        // lock serializes answer admission with revocation until commit.
        let sid = self.sessions_required.then_some(who.session_id.as_str());
        let rows = tx.query(&self.context, &[&room,&who.sub,&payload,&expiry,&sid,&measure])?;
        if let Some(sample)=trace.as_deref_mut() { sample.context_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        if rows.is_empty() { return Err(Error::Closed); }
        // Ambiguous device mapping must never pick an arbitrary player.
        if rows.len()!=1 { return Err(Error::Denied); }
        let row=&rows[0];
        if let Some(sample)=trace.as_deref_mut() { sample.lock_us=row.get::<_,i64>(14).max(0) as u64; }
        if !row.get::<_,bool>(11) || !row.get::<_,bool>(13) {
            return Err(if self.sessions_required { Error::Session } else { Error::Denied });
        }
        if row.get::<_,i32>(10)>4096 { return Err(Error::Invalid); }
        if !row.get::<_,bool>(0) { return Err(Error::Closed); }
        let player: String = row.get::<_,Option<String>>(3).ok_or(Error::Denied)?;
        if !row.get::<_,bool>(6) { return Err(Error::Stale); }
        if !row.get::<_,bool>(5) { return Err(Error::Ineligible); }
        let team: String = row.get::<_,Option<String>>(4).ok_or(Error::Ineligible)?;
        if row.get::<_,bool>(7) { return Err(Error::FlagLocked); }
        if row.get::<_,bool>(8) { return Err(Error::TimeFog); }
        let q: Value = row.get::<_,Option<Value>>(2).ok_or(Error::Invalid)?;
        let blind = row.get::<_,Option<Value>>(9).map(|p| {
            p.as_array().ok_or(Error::Unsupported)?.iter()
                .map(|v| v.as_u64().and_then(|i|u32::try_from(i).ok()).ok_or(Error::Unsupported))
                .collect::<Result<Vec<_>,_>>()
        }).transpose()?;
        let verdict = self.grader.grade(&mut tx,&q,payload,blind.as_deref())?;
        if let Some(sample)=trace.as_deref_mut() { sample.grade_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        let index: i32 = row.get(1);
        let persisted: bool = tx.query_one(&self.persist,&[&room,&player,&index,
            &(verdict.choice as i32),&verdict.correct,&(verdict.points as i32),
            &payload,&team,&row.get::<_,bool>(12)])?.get(0);
        if !persisted { return Err(Error::Duplicate); }
        if let Some(sample)=trace.as_deref_mut() { sample.persist_us=micros(tick.take().unwrap()); tick=Some(Instant::now()); }
        tx.commit()?;
        if let Some(sample)=trace { sample.commit_us=micros(tick.unwrap()); }
        Ok(json!({"accepted":true}))
    }
}

pub(super) struct LegacyOracle(Statement);

impl LegacyOracle {
    pub(super) fn attach(db: &mut Client) -> Result<Self, Error> {
        let isolated: bool = db.query_one(
          "SELECT current_database()='qwiz_geo_stand' AND inet_server_addr() IS NOT DISTINCT FROM '127.0.0.1'::inet
           AND to_regclass('public.qwiz_rust_public_answer_fixture') IS NOT NULL AND current_user='qwiz_fixture_answer_oracle'",
          &[])?.get(0);
        if !isolated { return Err(Error::NotIsolated); }
        Ok(Self(db.prepare("SELECT public.qwiz_fixture_legacy_answer($1::text::uuid,$2::jsonb,$3::text::uuid,$4::text::uuid,$5::bigint)")?))
    }

    pub(super) fn submit(&self, db: &mut Client, who: &Verified, room: &str, p: &Value) -> Result<Value, Error> {
        let expiry = i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let result = db.query_one(&self.0,&[&room,p,&who.session_id,&who.sub,&expiry]);
        match result {
            Ok(row) => Ok(row.get(0)),
            Err(e) => {
                if let Some(pg) = e.as_db_error() {
                    match pg.code().code() {
                        "28000" => return Err(Error::Session),
                        "22023" => return Err(Error::Stale),
                        _ => {}
                    }
                    match pg.message() {
                        "Время ответа завершено" => return Err(Error::Closed),
                        "Ответ уже принят" => return Err(Error::Duplicate),
                        "Участник не найден" => return Err(Error::Denied),
                        "Этот раунд вам недоступен" => return Err(Error::Ineligible),
                        _ => {}
                    }
                }
                Err(Error::Database)
            }
        }
    }
}


#[cfg(test)]
mod editor_noise_timeline_tests {
    use super::*;

    #[test]
    fn adjacent_roulette_then_tug_resolves_skip_to_the_bonus_not_the_following_question() {
        let q=json!([{"round_index":0},{"round_index":3}]);
        let mut cards=json!([{"type":"round","first_question":0,"settings":{}},
          {"type":"bonus","first_question":1,"settings":{"arcade_mode":"blitz"}},
          {"type":"bonus","first_question":1,"settings":{"arcade_mode":"tug","adaptive_team_size":true}},
          {"type":"round","first_question":1,"settings":{}},{"type":"finale","first_question":2,"settings":{}}]);
        let (config,geo)=prepared_timeline(q.as_array().unwrap(),cards.as_array().unwrap()).unwrap();
        let c=config.unwrap(); assert!(geo.is_empty()); assert_eq!(c["mode"],"roulette_then_tug");
        assert_eq!(c["roulette"]["skip_card"],2);assert_eq!(c["tug"]["card"],2);assert_eq!(c["tug"]["adaptive"],true);
        cards[2]["settings"]["arcade_mode"]=json!("noise");
        assert!(matches!(prepared_timeline(q.as_array().unwrap(),cards.as_array().unwrap()),Err(Error::Unsupported)));
    }
    #[test]
    fn single_prepared_tug_does_not_admit_mixed_or_repeated_bonuses() {
        let q=json!([{"round_index":0},{"round_index":2}]);
        let mut cards=json!([{"type":"round","first_question":0,"settings":{}},
          {"type":"bonus","first_question":1,"settings":{"arcade_mode":"tug","arcade_score_points":15}},
          {"type":"round","first_question":1,"settings":{}},{"type":"finale","first_question":2,"settings":{}}]);
        let good=prepared_timeline(q.as_array().unwrap(),cards.as_array().unwrap()).unwrap();
        assert_eq!(good.0.unwrap()["rating_points"],15);
        let q=json!([{"round_index":0},{"round_index":3}]);
        let extra=cards[1].clone();cards.as_array_mut().unwrap().insert(2,extra);
        for mode in ["tug","blitz","noise","sequence_memory","captain"]{
            cards[2]["settings"]["arcade_mode"]=json!(mode);
            assert!(matches!(prepared_timeline(q.as_array().unwrap(),cards.as_array().unwrap()),Err(Error::Unsupported)));
        }
    }
    #[test]
    fn one_original_noise_bonus_between_ordinary_rounds_only() {
        let q = json!([{"round_index":0},{"round_index":2}]);
        let mut cards = json!([
            {"type":"round","first_question":0,"settings":{"lead_seconds":5}},
            {"type":"bonus","first_question":1,"settings":{"arcade_mode":"noise","noise_mode":"devices","arcade_seconds":7}},
            {"type":"round","first_question":1,"settings":{}},
            {"type":"finale","first_question":2,"settings":{}}
        ]).as_array().unwrap().clone();
        let questions = q.as_array().unwrap();
        let (special, geo) = prepared_timeline(questions,&cards).unwrap();
        assert_eq!(special,Some(json!({"mode":"noise","card":1,"noise_mode":"devices","duration_seconds":7})));
        assert!(geo.is_empty());
        assert!(matches!(prepared_timeline(questions,&cards[..3]),Err(Error::Unsupported)));
        cards[1]["type"]=json!("round");
        assert!(matches!(prepared_timeline(questions,&cards),Err(Error::Unsupported)));
        cards[1]["type"]=json!("bonus");
        let later_question=json!([{"round_index":0},{"round_index":3}]);
        let extra=cards[1].clone();
        cards.insert(2,extra);
        assert!(matches!(prepared_timeline(later_question.as_array().unwrap(),&cards),Err(Error::Unsupported)));
        cards[2]["settings"]["arcade_mode"]=json!("sequence_memory");
        assert!(matches!(prepared_timeline(later_question.as_array().unwrap(),&cards),Err(Error::Unsupported)));
    }
}
