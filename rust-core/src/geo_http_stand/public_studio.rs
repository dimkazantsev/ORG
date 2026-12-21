//! Signed original editor build RPCs on the isolated role stand.
use super::{
    jwt::{self, Verified},
    public_answer::Error,
    public_stock_media as stock_media,
};
use postgres::Client;
use serde_json::{json, Value};

fn editor_id(input: &Value, k: &str) -> Result<Option<String>, Error> {
    match input.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.is_empty() => Ok(None),
        Some(Value::String(s)) if jwt::uuid(s) => Ok(Some(s.clone())),
        _ => Err(Error::Invalid),
    }
}
fn editor_text<'a>(input: &'a Value, k: &str, default: &'a str) -> Result<&'a str, Error> {
    match input.get(k) {
        None | Some(Value::Null) => Ok(default),
        Some(Value::String(s)) => Ok(s),
        _ => Err(Error::Invalid),
    }
}
fn editor_integer(input: &Value, k: &str, default: i32) -> Result<i32, Error> {
    match input.get(k) {
        None | Some(Value::Null) => Ok(default),
        Some(v) => v
            .as_i64()
            .and_then(|n| i32::try_from(n).ok())
            .ok_or(Error::Invalid),
    }
}
fn ordered_labels(labels: &[Value]) -> bool {
    let mut seen = std::collections::HashSet::with_capacity(labels.len());
    (2..=12).contains(&labels.len()) && labels.iter().all(|v| {
        v.as_str().is_some_and(|s| !s.is_empty() && s.trim() == s &&
            s.encode_utf16().count()<=200 && seen.insert(s.to_lowercase()))
    })
}

// Stored match rows have the original editor's left=right format.
// SQL's split_part+trim uses ASCII spaces; do not strip other characters
// differently when translating a historical bank row into the public deck.
fn bank_match_pairs(options:&[Value])->Option<(Vec<Value>,Vec<Value>)>{
    let (left,right):(Vec<_>,Vec<_>)=options.iter().map(|value|{
        let (l,r)=value.as_str()?.split_once('=')?;
        if r.contains('=') {return None;}
        Some((json!(l.trim_matches(' ')),json!(r.trim_matches(' '))))
    }).collect::<Option<Vec<_>>>()?.into_iter().unzip();
    (ordered_labels(&left)&&ordered_labels(&right)).then_some((left,right))
}

const PORTRAIT_PATH:&str="/next/assets/portraits-v1/";
const PORTRAIT_CANONICAL_ORIGIN:&str="https://dimkazantsev.github.io/ORG";
const PORTRAIT_TOPIC:&str="Лица и портреты";

// This is the shipped historical pack, not a general media URL parser.
// Preserve the original bank URL and credits in the compiled record; only
// the pinned SDK maps the attested path to its own HTTPS origin for display.
fn portrait_path(sol:&Value)->Option<&str>{
    let original=sol["media_url"].as_str()?;
    if sol["illustration_url"].as_str()!=Some(original){return None;}
    let path=original.strip_prefix(PORTRAIT_CANONICAL_ORIGIN)?;
    let file=path.strip_prefix(PORTRAIT_PATH)?.strip_prefix('p')?.strip_suffix(".webp")?;
    let n=file.parse::<u16>().ok().filter(|n|(1..=200).contains(n))?;
    if format!("{n:02}")!=file {return None;}
    Some(path)
}
fn curated_portrait_shape<'a>(opts:&Value,sol:&'a Value)->Option<&'a str>{
    let values=sol.as_object()?;
    let valid=["correct","media_url","illustration_url","source_urls","attribution","license"];
    if values.len()!=valid.len()||!valid.iter().all(|k|values.contains_key(*k)) {return None;}
    for k in ["attribution","license"] {
       let s=sol[k].as_str()?;
       if s.trim().is_empty()||s.len()>512||s.chars().any(char::is_control){return None;}
    }
    const COMMONS:&str="https://commons.wikimedia.org/wiki/File:";
    let sources=sol["source_urls"].as_array()?;
    if sources.len()!=1||!sources.iter().all(|v|v.as_str().is_some_and(|s|
        s.starts_with(COMMONS)&&s.len()>COMMONS.len()&&s.len()<=1024
        &&!s.chars().any(|c|c.is_control()||c.is_whitespace()||c=='\\')
    )){return None;}
    let opts=opts.as_array()?;
    if !(2..=6).contains(&opts.len())||!opts.iter().all(|v|v.as_str().is_some_and(|s|!s.trim().is_empty()))
        ||!sol["correct"].as_u64().is_some_and(|i|i<opts.len() as u64){return None;}
    portrait_path(sol)
}
pub(super) fn compiled_curated_portrait(q:&Value)->bool{
    q["kind"]=="portrait"&&q["card_type"]=="round"&&q["topic"]==PORTRAIT_TOPIC
    &&q["task_key"].as_str().is_some_and(|s|s.len()==32&&s.bytes().all(|c|c.is_ascii_hexdigit()))
    &&["flag_visual","flag_assembly","flag_memory"].iter().all(|k|q[*k].is_null())
    &&q["media_url"]==q["solution"]["media_url"]&&q["illustration_url"]==q["solution"]["illustration_url"]
    &&q["correct"]==q["solution"]["correct"]
    &&curated_portrait_shape(&q["options"],&q["solution"]).is_some_and(|p|q["portrait_asset"]==p)
}

const FLAG_TOPIC:&str="Флаги мира";
pub(super) fn base_flag_modes(v:&Value)->bool{
 v.as_array().is_some_and(|a|(1..=12).contains(&a.len())&&a.iter().all(|m|matches!(m.as_str(),Some("country"|"picker"))))
}
fn extra_flag_mode(m:&str)->bool{
 matches!(m,"colors"|"symbols"|"fragments"|"errors"|"similar"|"assemble"|"multiple"|"geo"|"history")
}
pub(super) fn stock_flag_modes(v:&Value)->bool{
 base_flag_modes(v)||v.as_array().is_some_and(|a|(1..=12).contains(&a.len())&&a.iter().all(|m|m.as_str().is_some_and(|s|matches!(s,"country"|"picker")||extra_flag_mode(s))))
}
fn extra_flag_row(key:&str)->Option<&'static Value>{
 static BANK:std::sync::OnceLock<Value>=std::sync::OnceLock::new();
 BANK.get_or_init(||serde_json::from_str(include_str!("flags-extra-source.json")).expect("stock flag modes")).get(key)
}
fn stock_flag_key(q:&Value)->Option<String>{
 let mode=q["solution"]["flag_mode"].as_str()?;
 if !extra_flag_mode(mode){return flag_base_key(q);}
 if !q["id"].as_str().is_some_and(jwt::uuid){return None}
 let tag=q["tags"].as_array()?.iter().filter_map(Value::as_str).find(|s|s.starts_with("iso:")||s.starts_with("fw:six:"))?;
 let key=format!("{mode}:{tag}");let known=extra_flag_row(&key)?;
 (q["prompt"]==known[0]&&q["options"]==known[1]&&q["solution"]==known[2]&&q["explanation"]==known[3]
  &&q["tags"]==known[4]&&q["difficulty"]==known[5]&&q["kind"]==known[6]&&(known[7].is_null()||q["id"]==known[7])).then_some(key)
}
pub(super) fn compiled_extra_flag(q:&Value)->bool{
 let Some(src)=q["flag_source"].as_str().and_then(extra_flag_row) else{return false};
 if q["kind"]!=src[6]||q["card_type"]!="round"||q["topic"]!=FLAG_TOPIC||q["prompt"]!=src[0]||q["explanation"]!=src[3]
    ||q["media_url"]!=src[2]["media_url"].as_str().unwrap_or("")||q["illustration_url"]!=src[2]["illustration_url"].as_str().unwrap_or("")
    ||q["flag_assembly"]!=src[2]["flag_assembly"]||q["flag_visual"]!=src[2]["flag_visual"]||!q["flag_memory"].is_null()
    ||q["task_key"].as_str().is_none_or(|s|s.len()!=32||!s.bytes().all(|c|c.is_ascii_hexdigit())){return false;}
 let orig=src[1].as_array().unwrap();let Some(opts)=q["options"].as_array().filter(|a|a.len()==orig.len()) else{return false};
 let mut order=Vec::with_capacity(orig.len());
 for option in opts{let Some(i)=orig.iter().position(|o|o==option) else{return false};if order.contains(&i){return false;}order.push(i);}
 let mut expected=src[2].clone();
 if let Some(labels)=src[2]["option_labels"].as_array(){expected["option_labels"]=json!(order.iter().map(|&i|&labels[i]).collect::<Vec<_>>());}
 if let Some(right)=src[2]["correct"].as_u64(){expected["correct"]=json!(order.iter().position(|&i|i==right as usize));}
 if let Some(right)=src[2]["correct_indices"].as_array(){
  expected["correct_indices"]=json!(order.iter().enumerate().filter(|(_,i)|right.iter().any(|v|v.as_u64()==Some(**i as u64))).map(|(i,_)|i).collect::<Vec<_>>());
 }
 if src[6]=="order"{expected["order"]=src[1].clone();}
 q["solution"]==expected&&q["correct"]==expected["correct"]
}
fn flag_base_row(key:&str)->Option<&'static Value>{
 static BANK:std::sync::OnceLock<Value>=std::sync::OnceLock::new();
 BANK.get_or_init(||serde_json::from_str(include_str!("flags-base-source.json")).expect("stock flag source")).get(key)
}
fn flag_base_key(q:&Value)->Option<String>{
 let tags=q["tags"].as_array()?;
 let iso=tags.iter().find_map(|x|x.as_str()?.strip_prefix("iso:"))?;
 let mode=q["solution"]["flag_mode"].as_str()?;
 if iso=="AF"||q["kind"]!="flag"||!q["id"].as_str().is_some_and(jwt::uuid){return None}
 let key=format!("{iso}:{mode}");let known=flag_base_row(&key)?;
 (q["prompt"]==known[0]&&q["options"]==known[1]&&q["solution"]==known[2]&&q["explanation"]==known[3]
  &&q["tags"]==known[4]&&q["difficulty"]==known[5]).then_some(key)
}
pub(super) fn compiled_base_flag(q:&Value)->bool{
 let Some(key)=q["flag_source"].as_str() else{return false};
 let Some(src)=flag_base_row(key) else{return false};
 let opts=&q["options"];let sol=&q["solution"];
 if key.starts_with("AF:")||q["kind"]!="flag"||q["topic"]!=FLAG_TOPIC||q["card_type"]!="round"||q["prompt"]!=src[0]||q["explanation"]!=src[3]
    ||!["flag_visual","flag_assembly","flag_memory"].iter().all(|k|q[*k].is_null())||q["illustration_url"]!=""
    ||q["task_key"].as_str().is_none_or(|s|s.len()!=32||!s.bytes().all(|c|c.is_ascii_hexdigit()))
    ||opts.as_array().is_none_or(|a|a.len()!=4)||q["correct"]!=sol["correct"]||sol["flag_mode"]!=src[2]["flag_mode"]
    ||sol.as_object().is_none_or(|o|o.len()!=3)||q["correct"].as_u64().is_none_or(|u|u>=4){return false;}
 let right=q["correct"].as_u64().unwrap() as usize;
 let orig=src[1].as_array().unwrap();let orig_sol=&src[2];let mut matched=0u8;
 let picker=sol["flag_mode"]=="picker";
 if picker{if q["media_url"]!=""||sol["option_labels"].as_array().is_none_or(|a|a.len()!=4){return false;}}
 else if sol["media_url"]!=orig_sol["media_url"]||q["media_url"]!=orig_sol["media_url"]{return false;}
 for (i,opt) in opts.as_array().unwrap().iter().enumerate(){
    let Some(j)=orig.iter().position(|o|o==opt) else{return false};
    if matched&(1<<j)!=0||(picker&&sol["option_labels"][i]!=orig_sol["option_labels"][j]){return false;}
    matched|=1<<j;
 }
 opts[right]==orig[orig_sol["correct"].as_u64().unwrap() as usize]
}

const GEO_TOPIC:&str="География России";
pub(super) fn geo_bank_modes(v:&Value)->bool{
 v.as_array().is_some_and(|a|!a.is_empty()&&a.iter().all(|m|matches!(m.as_str(),Some("capital"|"district"))))
}
fn verified_geography_bank(q:&Value)->bool{
 static BANK:std::sync::OnceLock<Value>=std::sync::OnceLock::new();
 let sol=&q["solution"];let Some(region)=sol["geo_region_id"].as_str() else{return false};
 let Some(mode)=sol["geo_mode"].as_str() else{return false};
 q["kind"]=="single"&&q["id"].as_str().is_some_and(jwt::uuid)&&sol.as_object().is_some_and(|o|o.len()==3)
 &&BANK.get_or_init(||serde_json::from_str(include_str!("geography-bank-source.json")).expect("stock geography bank")).get(region)
 .and_then(|r|r.get(mode)).is_some_and(|known|known[0]==q["prompt"]&&known[1]==q["options"]&&known[2]==sol["correct"]&&known[3]==q["explanation"])
}

const CINEMA_TOPIC:&str="Кино и мультфильмы";
fn cinema_row(id:&Value)->Option<&'static Value>{
 static BANK:std::sync::OnceLock<Value>=std::sync::OnceLock::new();
 BANK.get_or_init(||serde_json::from_str(include_str!("cinema-source.json")).expect("checked built-in cinema corpus")).get(id.as_str()?)
}
// Match the reviewed bank id, clip, fallback, four original choices, answer
// and credits; a plausible URL prefix alone is not evidence.
fn cinema_source(q:&Value)->bool{
 matches!(q["kind"].as_str(),Some("video"|"single")) && cinema_row(&q["id"]).is_some_and(|r|q["kind"]==r[4]&&
   q["prompt"]==r[0]&&q["options"]==r[1]&&q["solution"]==r[2]&&q["explanation"]==r[3])
}
pub(super) fn compiled_cinema(q:&Value)->bool{
 matches!(q["kind"].as_str(),Some("video"|"single"))&&q["card_type"]=="round"&&q["topic"]==CINEMA_TOPIC
 &&q["task_key"].as_str().is_some_and(|s|s.len()==32&&s.bytes().all(|c|c.is_ascii_hexdigit()))
 &&["flag_visual","flag_assembly","flag_memory"].iter().all(|k|q[*k].is_null())
 &&cinema_row(&q["cinema_bank_id"]).is_some_and(|r|q["kind"]==r[4]&&q["prompt"]==r[0]
    &&q["options"].as_array().is_some_and(|a|a.len()==4&&a.iter().enumerate().all(|(i,v)|
       r[1].as_array().is_some_and(|orig|orig.contains(v))&&!a[..i].contains(v)))
    &&q["solution"].as_object().is_some_and(|sol|r[2].as_object().is_some_and(|orig|
       sol.len()==orig.len()&&orig.iter().all(|(k,v)|k=="correct"||sol.get(k)==Some(v))))
    &&q["explanation"]==r[3]&&q["correct"]==q["solution"]["correct"]
    &&q["correct"].as_u64().is_some_and(|i|i<4&&q["options"][i as usize]==r[1][r[2]["correct"].as_u64().unwrap() as usize])
    &&q["media_url"]==r[2]["media_url"]&&q["illustration_url"]==r[2]["illustration_url"])
}

fn ordering_kind(kind:&str)->bool{matches!(kind,"order"|"sequence"|"match")}
fn stock_plain_kind(kind:&str)->bool{matches!(kind,"boolean"|"poll"|"estimate"|"date"|"riddle"|"puzzle"|"blitz")}
fn plain_kind(kind:&str)->bool{matches!(kind,"single"|"multi"|"text"|"number")||ordering_kind(kind)||stock_plain_kind(kind)}

// Restrict this lane to plain bank entries. Rich media and catalog variants
// must pass their own full compiler/role gates, not silently lose metadata.
pub(super) fn plain_bank_shape(kind:&str, options:&Value,solution:&Value)->Result<(),Error>{
    use crate::round::{Decimal,GradeError};
    let opts=options.as_array().ok_or(Error::Invalid)?;
    let sol=solution.as_object().ok_or(Error::Invalid)?;
    let allow=|keys:&[&str]| if sol.keys().all(|k|keys.contains(&k.as_str())){Ok(())}else{Err(Error::Unsupported)};
    let valid_options=|| (2..=6).contains(&opts.len())&&opts.iter().all(|v|v.as_str().is_some_and(|s|!s.trim().is_empty()));
    let bounded=|s:&Value,lim:usize|s.as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=lim);
    match kind{
      "single"=>{allow(&["correct"])?;if valid_options()&&solution["correct"].as_u64().is_some_and(|n|n<opts.len() as u64){Ok(())}else{Err(Error::Invalid)}},
      "boolean"=>{allow(&["correct"])?;if opts.len()==2&&opts[0]=="Верно"&&opts[1]=="Неверно"&&solution["correct"].as_u64().is_some_and(|n|n<2){Ok(())}else{Err(Error::Invalid)}},
      "poll"=>{allow(&[])?;if valid_options()&&opts.iter().enumerate().all(|(i,v)|opts[..i].iter().all(|x|x.as_str().unwrap().trim().to_lowercase()!=v.as_str().unwrap().trim().to_lowercase())){Ok(())}else{Err(Error::Invalid)}},
      "multi"=>{allow(&["correct_indices"])?;let ids=solution["correct_indices"].as_array().ok_or(Error::Invalid)?;let mut bits=0_u8;
         if !valid_options()||!(2..=opts.len()).contains(&ids.len()){return Err(Error::Invalid);}
         for v in ids{let i=v.as_u64().filter(|n|*n<opts.len() as u64).ok_or(Error::Invalid)?;let b=1_u8<<i;if bits&b!=0{return Err(Error::Invalid);}bits|=b;}Ok(())},
      "text"|"date"|"riddle"|"puzzle"|"blitz"=>{allow(&["answer","alternatives"])?;
         let limit=if kind=="text"{3000}else{200};
         if opts.is_empty()&&bounded(&solution["answer"],limit)&&sol.get("alternatives").is_none_or(|a|a.as_array().is_some_and(|v|(kind=="text"||v.len()<=12)&&v.iter().all(|s|bounded(s,200)))) {Ok(())}else{Err(Error::Invalid)}},
      "number"|"estimate"=>{allow(&["answer","tolerance"])?;let num=|v:&Value| v.as_str().map(str::to_owned).or_else(||crate::ordinary_clock::plain_json_decimal(v).ok());
        let answer=num(&solution["answer"]).ok_or(Error::Invalid)?;
        if !opts.is_empty()||!matches!(Decimal::parse(&answer),Ok(_)|Err(GradeError::NeedsSqlNumeric)){return Err(Error::Invalid);}
        if let Some(t)=sol.get("tolerance"){let t=num(t).and_then(|v|Decimal::parse(&v).ok()).ok_or(Error::Invalid)?;
          if !(Decimal::parse("0").unwrap()..=Decimal::parse("1000000").unwrap()).contains(&t){return Err(Error::Invalid);}}
        Ok(())},
      "order"|"sequence"=>{allow(&["order"])?;
        if ordered_labels(opts) && sol.get("order").is_none_or(|v|v==options){Ok(())}else{Err(Error::Invalid)}},
      "match"=>{allow(&["matches"])?;
        let (_,right)=bank_match_pairs(opts).ok_or(Error::Invalid)?;
        if solution["matches"].as_array().is_some_and(|v|v==&right){Ok(())}else{Err(Error::Invalid)}},
      _=>Err(Error::Unsupported),
    }
}

/// A compiled match has separate public columns, not "left=right" strings.
/// Check the native representation and exact legacy display policy, without
/// reusing authoring validation on that different representation.
pub(super) fn plain_compiled_shape(q:&Value)->bool{
    let Some(kind)=q["kind"].as_str() else{return false};
    if kind=="boolean" {
        return q["options"].as_array().is_some_and(|a|a.len()==2 && ((a[0]=="Верно"&&a[1]=="Неверно")||(a[1]=="Верно"&&a[0]=="Неверно")))
            &&q["solution"].as_object().is_some_and(|s|s.len()==1)&&q["solution"]["correct"].as_u64().is_some_and(|n|n<2);
    }
    if !ordering_kind(kind){return plain_bank_shape(kind,&q["options"],&q["solution"]).is_ok();}
    let (Some(opts),Some(choices),Some(sol))=(q["options"].as_array(),q["match_choices"].as_array(),
        q["solution"].as_object()) else{return false;};
    if !(2..=12).contains(&opts.len())||sol.len()!=1{return false;}
    if kind=="match" {
        return sol.get("matches").and_then(Value::as_array).is_some_and(|right|
            right.len()==opts.len() && right.iter().rev().eq(choices));
    }
    choices.is_empty() && sol.get("order").and_then(Value::as_array).is_some_and(|order|
        opts.iter().rev().eq(order))
}

fn author_input(action: &str, input: &Value) -> Result<Value, Error> {
    let id = editor_id(input, "id")?;
    match action {
        "topic_save" => {
            let name = editor_text(input, "name", "")?.trim_matches(' ');
            if !(2..=90).contains(&name.chars().count()) {
                return Err(Error::Invalid);
            }
            let category: String = editor_text(input, "category", "Общие знания")?
                .chars()
                .take(80)
                .collect();
            Ok(json!({"id":id,"name":name,"category":category}))
        }
        "question_save" => {
            let topic = editor_id(input, "topic_id")?;
            let kind=editor_text(input,"kind","single")?;
            let media=stock_media::kind(kind);
            if !plain_kind(kind)&&!media{return Err(Error::Unsupported);}
            let prompt = editor_text(input, "prompt", "")?.trim_matches(' ');
            if !(4..=3000).contains(&prompt.chars().count()) {
                return Err(Error::Invalid);
            }
            let opts=&input["options"];let sol=&input["solution"];
            if media{stock_media::media_fields(kind,opts,sol).ok_or(Error::Invalid)?;}
            else{plain_bank_shape(kind,opts,sol)?;}
            let explanation: String = editor_text(input, "explanation", "")?
                .chars()
                .take(3000)
                .collect();
            let difficulty = editor_integer(input, "difficulty", 2)?.clamp(1, 5);
            Ok(
                json!({"id":id,"topic_id":topic,"prompt":prompt,"kind":kind,"options":opts,"solution":sol,"difficulty":difficulty,"explanation":explanation}),
            )
        }
        "questions" => {
            let topic = editor_id(input, "topic_id")?;
            let kind = editor_text(input, "kind", "")?;
            let sort = editor_text(input, "sort", "newest")?;
            let cinema = editor_text(input,"cinema_mode","")?;
            let mode=editor_text(input,"mode","")?;
            if (!kind.is_empty() && kind!="flag" && !plain_kind(kind) && !stock_media::kind(kind))
                || !(mode.is_empty() || kind=="flag" && (matches!(mode,"country"|"picker")||extra_flag_mode(mode))) || kind=="flag"&&(!cinema.is_empty()||topic.is_none())
                || !matches!(cinema,""|"clips"|"frames")
                || !matches!(sort, "" | "newest" | "oldest" | "difficulty")
            {
                return Err(Error::Unsupported);
            }
            let search = editor_text(input, "search", "")?;
            let limit = editor_integer(input, "limit", 25)?.clamp(1, 100);
            let offset = editor_integer(input, "offset", 0)?.clamp(0, 100000);
            Ok(
                json!({"topic_id":topic,"kind":kind,"sort":sort,"search":search,"limit":limit,"offset":offset,"cinema_mode":cinema,"mode":mode}),
            )
        }
        _ => Err(Error::Invalid),
    }
}

pub(super) fn action(
    db: &mut Client,
    who: &Verified,
    action: &str,
    input: &Value,
) -> Result<Value, Error> {
    let id = input
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    if id.is_some_and(|s| !jwt::uuid(s)) {
        return Err(Error::Invalid);
    }
    let request = match action {
        "overview" => json!({}),
        "topic_save" | "question_save" | "questions" => author_input(action, input)?,
        "build_get" if id.is_some() => json!({"id":id}),
        "build_save" => {
            let title = input["title"]
                .as_str()
                .ok_or(Error::Invalid)?
                .trim_matches(' ');
            if !(2..=140).contains(&title.chars().count()) {
                return Err(Error::Invalid);
            }
            let cards = input["cards"]
                .as_array()
                .filter(|v| (1..=60).contains(&v.len()))
                .ok_or(Error::Invalid)?;
            if cards.last().is_none_or(|c| c["type"] != "finale") {
                return Err(Error::Invalid);
            }
            if input.get("common_settings").is_some_and(|v| !v.is_object()) {
                return Err(Error::Invalid);
            }
            for c in cards {
                if c["settings"].as_object().is_none() {
                    return Err(Error::Invalid);
                }
                if !known_source_card(c) { return Err(Error::Unsupported); }
                if c["topic_id"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .is_some_and(|s| !jwt::uuid(s))
                {
                    return Err(Error::Invalid);
                }
            }
            input.clone()
        }
        _ => return Err(Error::Invalid),
    };
    let exp = i64::try_from(who.exp).map_err(|_| Error::Session)?;
    // Never send a new format to an older write opcode. An enrolled store
    // without the additive function update must reject it, not coerce it.
    let action=match (action,request["kind"].as_str()){
        ("questions",Some("flag")) if request["mode"].as_str().is_some_and(extra_flag_mode)=>"questions_flags_full",
        ("questions",Some("flag"))=>"questions_flags_base",
        ("questions",_) if matches!(request["cinema_mode"].as_str(),Some("clips"|"frames"))=>"questions_cinema_v3",
        ("question_save",Some(kind)) if stock_plain_kind(kind)||stock_media::kind(kind)=>"question_save_stock_v4",
        ("question_save",Some(kind)) if ordering_kind(kind)=>"question_save_order_v3",
        ("question_save",Some(kind)) if kind!="single"=>"question_save_plain_v2",
        _=>action,
    };
    let value: Value = db
        .query_one(
            "SELECT public.qwiz_fixture_studio_records($1::text::uuid,$2::text::uuid,$3,$4,$5)",
            &[&who.sub, &who.session_id, &exp, &action, &request],
        )?
        .get(0);
    match value["error"].as_str() {
        Some("denied") => Err(Error::Denied),
        Some("session") => Err(Error::Session),
        Some("invalid") => Err(Error::Invalid),
        Some(_) => Err(Error::Database),
        None => Ok(value),
    }
}

/// Uniform selection among remaining items, without weighting duplicate task content.
fn shuffle<T>(values: &mut [T]) -> Result<(), Error> {
    for n in (2..=values.len()).rev() {
        let bound = n as u64;
        let cutoff = bound.wrapping_neg() % bound;
        let r = loop {
            let r = getrandom::u64().map_err(|_| Error::Database)?;
            if r >= cutoff {
                break r;
            }
        };
        values.swap(n - 1, (r % bound) as usize);
    }
    Ok(())
}

// The original card controls persist these literal cues. Round caps restrict
// eligibility later; they are not room capacity or admission permissions.
pub(super) fn native_sound(v:&Value)->bool {
    matches!(v.as_str(),Some("fanfare"|"synth"|"funny"|"victory"|"sparkle"|"arcade"|"mystery"|"cosmic"|"retro"|
        "triumphant"|"heartbeat"|"bells"|"sprint"|"sunrise"|"jazz"|"suspense"|"none"))
}
pub(super) fn native_round_cap(key:&str,v:&Value)->bool {
    v.is_null() || v.as_i64().is_some_and(|n| n>=1 && n<=if key=="team_cap"{15}else{i64::from(i32::MAX)})
}

// Stock editor source cards: none of these identifiers is a generic fallback.
// Mode configuration is validated again with the same typed authority used for play.
fn known_source_card(c:&Value)->bool {
    let Some(s)=c["settings"].as_object() else{return false};
    if s.get("sound").is_some_and(|v|!native_sound(v))||["team_cap","player_cap"].iter().any(|key|
        s.get(*key).is_some_and(|v|!native_round_cap(key,v))){return false;}
    let mode=match s.get("arcade_mode") {
        None|Some(Value::Null)=>None, Some(Value::String(v)) if !v.is_empty()=>Some(v.as_str()),
        _=>return false,
    };
    match (c["type"].as_str(),mode) {
        (Some("round"),None|Some("russia_map"))=>true,
        (Some("intro"|"finale"),None)=>true,
        (Some("duel"),Some("captain"))=>true,
        (Some("bonus"),Some("blitz"|"tug"|"captain"|"noise"|"sequence_memory"))=>true,
        _=>false,
    }
}

pub(super) fn compile(source: &Value) -> Result<Value, Error> {
    use std::collections::{BTreeMap, HashMap};
    let cards = source["cards"].as_array().ok_or(Error::Unsupported)?;
    let rows = source["bank"].as_array().ok_or(Error::Unsupported)?;
    let mut local: HashMap<&str, i64> = HashMap::new();
    let mut deck = Vec::new();
    let mut timeline = Vec::new();
    for (pos, card) in cards.iter().enumerate() {
        if !known_source_card(card){return Err(Error::Unsupported);}
        let kind = card["type"].as_str().ok_or(Error::Unsupported)?;
        let settings = &card["settings"];
        let topic = card["topic_name"].as_str();
        let title = if kind == "round" {
            topic.or(card["title"].as_str())
        } else {
            card["title"].as_str()
        }
        .ok_or(Error::Unsupported)?;
        timeline.push(
            json!({"type":kind,"title":title,"icon":card["icon"],"topic_id":card["topic_id"],
            "topic_name":topic,"settings":settings,"first_question":deck.len()}),
        );
        if kind=="round" && settings["arcade_mode"]=="russia_map" {
            if topic!=Some("География России") || !settings["cinema_mode"].is_null() {
                return Err(Error::Unsupported);
            }
            // Geography generates per-player tasks only in the actual game.
            // No synthetic bank question and no consumed global question cursor.
            super::public_geography::config(pos,timeline.last().ok_or(Error::Unsupported)?)?;
            continue;
        }
        if kind != "round" {
            continue;
        }
        let topic=topic.ok_or(Error::Unsupported)?;
        let flags=topic==FLAG_TOPIC;
        if flags&&!stock_flag_modes(&settings["flag_modes"]){return Err(Error::Unsupported);}
        let geo_bank=topic==GEO_TOPIC;
        if geo_bank && !geo_bank_modes(&settings["geo_modes"]){return Err(Error::Unsupported);}
        let cinema = topic==CINEMA_TOPIC;
        let clips=settings["cinema_mode"]=="clips"; let frames=settings["cinema_mode"]=="frames";
        if !settings["arcade_mode"].is_null() || !(settings["cinema_mode"].is_null() || cinema&&(clips||frames||settings["cinema_mode"]=="")) {
            return Err(Error::Unsupported);
        }
        let setting = |k: &str, d: i64, lo: i64, hi: i64| -> Result<i64, Error> {
            match settings.get(k) {
                None | Some(Value::Null) => Ok(d),
                Some(v) => v
                    .as_i64()
                    .map(|n| n.clamp(lo, hi))
                    .ok_or(Error::Unsupported),
            }
        };
        let limit = setting("count", 5, 1, 100)? as usize;
        let seconds = setting("seconds", 30, 10, 120)?;
        let answer = setting("answer_seconds", 10, 5, 30)?;
        // Storage orders IDs, matching DISTINCT ON (task_key) ORDER BY task_key,id.
        let mut unique = BTreeMap::new();
        for q in rows.iter().filter(|q| q["topic_id"] == card["topic_id"]) {
            let q_kind=q["kind"].as_str().ok_or(Error::Unsupported)?;
            if flags {
                if stock_flag_key(q).is_none(){return Err(Error::Unsupported);}
                if !settings["flag_modes"].as_array().unwrap().contains(&q["solution"]["flag_mode"]){continue;}
            }else if geo_bank {
                if !verified_geography_bank(q){return Err(Error::Unsupported);}
                if !settings["geo_modes"].as_array().unwrap().contains(&q["solution"]["geo_mode"]){continue;}
            }else if cinema {
                let sol=if q["cinema_ref"]==true{
                    let r=cinema_row(&q["id"]).filter(|r|q_kind==r[4].as_str().unwrap_or("")).ok_or(Error::Unsupported)?;&r[2]
                }else{if !cinema_source(q){return Err(Error::Unsupported);}&q["solution"]};
                if clips && sol["cinema_media"]!="rutube"{continue;}
                if frames && !(q_kind=="single"&&(matches!(sol["cinema_media"].as_str(),Some("still"|"frame"))||
                   sol["illustration_url"].as_str().and_then(|u|u.rsplit('/').next()).is_some_and(|f|f.len()==12&&f.starts_with("frame-")&&f.ends_with(".jpg")&&f.as_bytes()[6..8].iter().all(u8::is_ascii_digit)))){continue;}
            }else if q.get("catalog_media_ref").is_some(){
                if super::public_catalog_media::attested(q,topic).is_none(){return Err(Error::Unsupported);}
            }else if q_kind=="portrait" && q["reviewed_portrait"]==true {
                if topic!=PORTRAIT_TOPIC
                    ||curated_portrait_shape(&q["options"],&q["solution"]).is_none(){return Err(Error::Unsupported);}
            }else if stock_media::kind(q_kind){
                stock_media::media_fields(q_kind,&q["options"],&q["solution"]).ok_or(Error::Unsupported)?;
            }else{
                plain_bank_shape(q_kind,&q["options"],&q["solution"]).map_err(|_|Error::Unsupported)?;
            }
            let key = q["task_key"].as_str().ok_or(Error::Unsupported)?;
            unique.entry(key).or_insert(q);
        }
        let mut candidates = unique.into_iter().collect::<Vec<_>>();
        if candidates.is_empty() {
            return Err(Error::Unsupported);
        }
        shuffle(&mut candidates)?;
        // Preserve unbiased shuffle inside each current-game bucket.
        // The stock sampler expressly ignores history from older games.
        candidates.sort_by_key(|(key,_)|*local.get(key).unwrap_or(&0));
        for (key, q) in candidates.into_iter().take(limit) {
            *local.entry(key).or_default() += 1;
            // The previous guarded SQL SELECT matched the complete original row.
            // Expand only drawn refs, not all questions in a teacher's category.
            let expanded; let q=if q.get("catalog_media_ref").is_some(){
                let r=super::public_catalog_media::attested(q,topic).ok_or(Error::Unsupported)?;
                expanded=json!({"id":q["id"],"kind":r[1],"prompt":r[2],"options":r[3],"solution":r[4],"explanation":r[5],"catalog_media_ref":q["catalog_media_ref"]});&expanded
            }else if cinema && q["cinema_ref"]==true{
                let r=cinema_row(&q["id"]).ok_or(Error::Unsupported)?;
                expanded=json!({"id":q["id"],"kind":r[4],"prompt":r[0],"options":r[1],"solution":r[2],"explanation":r[3]});&expanded
            }else{q};
            let source_opts=q["options"].as_array().ok_or(Error::Unsupported)?;
            let q_kind=q["kind"].as_str().ok_or(Error::Unsupported)?;
            let mut permutation=(0..source_opts.len()).collect::<Vec<_>>();
            if q.get("catalog_media_ref").is_some()||matches!(q_kind,"single"|"multi"|"portrait"|"video"|"flag"|"boolean"|"image"|"audio"|"map")||flags&&q_kind=="order"{shuffle(&mut permutation)?;}
            let mut solution=if geo_bank{json!({"correct":q["solution"]["correct"]})}else{q["solution"].clone()};
            if flags&&q["solution"]["option_labels"].is_array(){solution["option_labels"]=json!(permutation.iter().map(|&i|q["solution"]["option_labels"][i].clone()).collect::<Vec<_>>());}
            if q.get("catalog_media_ref").is_some()||matches!(q_kind,"single"|"portrait"|"video"|"flag"|"boolean"|"image"|"audio"|"map"){let right=solution["correct"].as_u64().ok_or(Error::Unsupported)? as usize;
                solution["correct"]=json!(permutation.iter().position(|&i|i==right).ok_or(Error::Unsupported)?);}
            if q_kind=="multi"{let indices=solution["correct_indices"].as_array().ok_or(Error::Unsupported)?;
                let remapped=permutation.iter().enumerate().filter(|(_,old)|indices.iter().any(|v|v.as_u64()==Some(**old as u64))).map(|(i,_)|i).collect::<Vec<_>>();solution["correct_indices"]=json!(remapped);}
            let (options,match_choices)=match q_kind{
                "order"|"sequence"=>{
                    if solution.get("order").is_none(){solution["order"]=q["options"].clone();}
                    (if flags{permutation.iter().map(|&i|source_opts[i].clone()).collect()}else{source_opts.iter().rev().cloned().collect()},Vec::new())
                },
                "match"=>{
                    let (left,mut right)=bank_match_pairs(source_opts).ok_or(Error::Unsupported)?;
                    solution=json!({"matches":right});
                    right.reverse();
                    (left,right)
                },
                _=>(permutation.iter().map(|&i|source_opts[i].clone()).collect(),Vec::new()),
            };
            let mut compiled=json!({"task_key":key,"prompt":q["prompt"],"options":options,"match_choices":match_choices,"correct":solution["correct"],"solution":solution,
              "explanation":q["explanation"],"flag_visual":null,"flag_assembly":null,"flag_memory":null,"media_url":"",
              "illustration_url":"","answer_duration":answer,"duration":seconds,"topic":topic,"round_title":title,
              "round_sound":settings["sound"].as_str().unwrap_or("fanfare"),"card_type":kind,"round_index":pos,"kind":q_kind});
            if q.get("catalog_media_ref").is_some(){
                compiled["catalog_media_ref"]=q["catalog_media_ref"].clone();
                compiled["media_url"]=solution["media_url"].clone();
                compiled["illustration_url"]=json!(solution["illustration_url"].as_str().unwrap_or(""));
                if q_kind=="portrait"{compiled["portrait_asset"]=json!(portrait_path(&solution).ok_or(Error::Unsupported)?);}
            }else if flags {
                compiled["flag_source"]=json!(stock_flag_key(q).ok_or(Error::Unsupported)?);
                compiled["flag_assembly"]=solution["flag_assembly"].clone();compiled["flag_visual"]=solution["flag_visual"].clone();
                if let Some(u)=solution["illustration_url"].as_str(){compiled["illustration_url"]=json!(u);}
                if let Some(u)=solution["media_url"].as_str(){compiled["media_url"]=json!(u);}
            }else if cinema {
                compiled["cinema_bank_id"]=q["id"].clone();
                compiled["media_url"]=solution["media_url"].clone();
                compiled["illustration_url"]=solution["illustration_url"].clone();
            }else if q_kind=="portrait" && q["reviewed_portrait"]==true {
                let asset=portrait_path(&solution).ok_or(Error::Unsupported)?;
                compiled["portrait_asset"]=json!(asset);
                compiled["media_url"]=solution["media_url"].clone();
                compiled["illustration_url"]=solution["illustration_url"].clone();
            }else if stock_media::kind(q_kind){
                let (media,still)=stock_media::media_fields(q_kind,&compiled["options"],&solution).ok_or(Error::Unsupported)?;
                compiled["stock_media"]=json!(true);
                compiled["media_url"]=json!(media);
                compiled["illustration_url"]=json!(still);
                if q_kind=="portrait" {compiled["portrait_asset"]=json!(stock_media::portrait_asset(media).ok_or(Error::Unsupported)?);}
            }
            deck.push(compiled);
            if deck.len() > 100 {
                return Err(Error::Unsupported);
            }
        }
    }
    Ok(json!({"title":source["title"],"questions":deck,"timeline":timeline,"issues":[]}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_source_compile_draws_without_game_repeats_and_remaps_correct_option() {
        let round = json!({"type":"round","title":"Old title","icon":"layers","topic_id":"topic","topic_name":"Политология","settings":{"count":1}});
        let question = |prompt: &str, key: &str| json!({"topic_id":"topic","kind":"single","task_key":key,"prompt":prompt,"options":["wrong","right"],"solution":{"correct":1},"explanation":"why"});
        let src = json!({"title":"Build","cards":[{"type":"intro","title":"Вступление","settings":{}},round.clone(),round,{"type":"finale","title":"Финал","settings":{}}],
         "bank":[question("Seen","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),question("New","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")],"usage":{"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa":3}});
        let c = compile(&src).unwrap();
        let qs = c["questions"].as_array().unwrap();
        assert_eq!(qs.len(), 2);
        assert_ne!(qs[0]["task_key"],qs[1]["task_key"]);
        assert!(qs.iter().all(|q|q["prompt"]=="New"||q["prompt"]=="Seen"));
        assert_eq!(qs[0]["round_index"], 1);
        assert_eq!(qs[1]["round_index"], 2);
        for q in qs {
            assert_eq!(
                q["options"][q["correct"].as_u64().unwrap() as usize],
                "right"
            );
            assert_eq!(q["correct"], q["solution"]["correct"]);
            assert_eq!(q["round_title"], "Политология");
        }
        assert_eq!(c["timeline"][3]["first_question"], 2);
    }
    #[test]
    fn unsupported_bank_content_never_silently_disappears_or_degrades() {
        let v = json!({"cards":[{"type":"round","title":"t","topic_id":"id","topic_name":"topic","settings":{}}],
        "bank":[{"topic_id":"id","kind":"multi","task_key":"a","options":["A","B"],"solution":{"correct_indices":[0,1],"flag_mode":"multiple"}}]});
        assert!(matches!(compile(&v), Err(Error::Unsupported)));
    }
    #[test]
    fn all_original_extra_flag_seed_rows_compile_without_changing_answers_or_restoring_old_memory(){
        let src:Value=serde_json::from_str(include_str!("flags-extra-source.json")).unwrap();
        let rows=src.as_object().unwrap();assert_eq!(rows.len(),148);
        for (key,k) in rows{
            let mode=k[2]["flag_mode"].as_str().unwrap();
            let id=k[7].as_str().unwrap_or("00000000-0000-4000-8000-000000000001");
            let q=json!({"topic_id":"id","task_key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","id":id,
                "kind":k[6],"prompt":k[0],"options":k[1],"solution":k[2],"explanation":k[3],"tags":k[4],"difficulty":k[5]});
            assert_eq!(stock_flag_key(&q).as_ref(),Some(key));
            assert_ne!(mode,"memory");let c=compile(&json!({"cards":[{"type":"round","title":"r","topic_name":FLAG_TOPIC,"topic_id":"id","settings":{"flag_modes":[mode]}}],"bank":[q]})).unwrap();
            let compiled=&c["questions"][0];assert!(compiled_extra_flag(compiled),"{key}");
            let mut changed=compiled.clone();changed["solution"]["flag_mode"]=json!("memory");assert!(!compiled_extra_flag(&changed));
        }
        assert!(!stock_flag_modes(&json!(["memory"])));
    }
    #[test]
    fn current_base_flags_validate_original_rows_choices_labels_and_review_status(){
        let make=|key:&str|{
            let k=flag_base_row(key).unwrap();
            json!({"topic_id":"id","task_key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","id":"00000000-0000-4000-8000-000000000001",
                "kind":"flag","prompt":k[0],"options":k[1],"solution":k[2],"explanation":k[3],"tags":k[4],"difficulty":k[5]})};
        for key in ["PS:picker","VA:country","RU:picker"]{
            let q=make(key);assert_eq!(flag_base_key(&q).as_deref(),Some(key));
            let c=compile(&json!({"cards":[{"type":"round","title":"r","topic_name":FLAG_TOPIC,"topic_id":"id","settings":{"flag_modes":[q["solution"]["flag_mode"]]}}],"bank":[q]})).unwrap();
            let compiled=&c["questions"][0];assert!(compiled_base_flag(compiled));
            let mut bad=compiled.clone();bad["correct"]=json!(5);assert!(!compiled_base_flag(&bad));
            if key.ends_with("picker"){let mut bad=compiled.clone();bad["solution"]["option_labels"][0]=json!("changed");assert!(!compiled_base_flag(&bad));}
        }
        let mut edited=make("RU:country");edited["prompt"]=json!("changed");assert!(flag_base_key(&edited).is_none());
        assert!(flag_base_key(&make("AF:picker")).is_none());assert!(flag_base_key(&make("AF:country")).is_none());
        assert!(!base_flag_modes(&json!([])));assert!(!base_flag_modes(&json!(["similar"])));
    }
    #[test]
    fn geo_source_requires_the_original_prompt_four_choice_set_and_selected_mode(){
        let refs:Value=serde_json::from_str(include_str!("geography-bank-source.json")).unwrap();
        let k=&refs["karachay-cherkessia"]["capital"];
        let q=json!({"id":"00000000-0000-4000-8000-000000000001","kind":"single","prompt":k[0],"options":k[1],"explanation":k[3],
            "solution":{"geo_region_id":"karachay-cherkessia","geo_mode":"capital","correct":k[2]}});
        assert!(verified_geography_bank(&q));
        for (field,val) in [("prompt",json!("Different")),("options",json!(["A","B","C","D"])),("id",json!("anonymous"))]{
            let mut bad=q.clone();bad[field]=val;assert!(!verified_geography_bank(&bad));
        }
        let mut bad=q.clone();bad["solution"]["geo_mode"]=json!("district");assert!(!verified_geography_bank(&bad));
        assert!(geo_bank_modes(&json!(["capital","district"])));assert!(!geo_bank_modes(&json!([])));assert!(!geo_bank_modes(&json!(["locate"])));
    }

    #[test]
    fn stock_plain_authoring_and_drawing_preserve_original_question_kinds() {
        let cases = [
            ("boolean", json!(["Верно", "Неверно"]), json!({"correct":1})),
            ("poll", json!(["Да", "Иногда", "Нет"]), json!({})),
            ("estimate", json!([]), json!({"answer":"42.5","tolerance":0.5})),
            ("date", json!([]), json!({"answer":"12.04.1961","alternatives":["12 апреля 1961"]})),
            ("riddle", json!([]), json!({"answer":"ответ"})),
            ("puzzle", json!([]), json!({"answer":"решение"})),
            ("blitz", json!([]), json!({"answer":"Блиц-ответ"})),
        ];
        for (kind, options, solution) in cases {
            let input=json!({"topic_id":"00000000-0000-4000-8000-000000000001","kind":kind,
              "task_key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","prompt":"Обычное задание","options":options,"solution":solution});
            let saved=author_input("question_save",&input).unwrap();
            assert_eq!(saved["kind"],kind);
            assert_eq!(saved["solution"],solution);
            let cards=json!([{"type":"round","title":"Раунд","topic_name":"Обычная тема",
              "topic_id":input["topic_id"],"settings":{"count":1}},{"type":"finale","title":"Финал","settings":{}}]);
            let compiled=compile(&json!({"cards":cards,"bank":[input]})).unwrap();
            let q=&compiled["questions"][0];
            assert_eq!(q["kind"],kind);
            assert!(plain_compiled_shape(q));
            if kind=="boolean" { assert_eq!(q["options"][q["correct"].as_u64().unwrap() as usize],"Неверно"); }
            if kind=="poll" { assert!(q["correct"].is_null());assert_eq!(q["options"],options); }
        }
        assert!(plain_bank_shape("poll",&json!(["A","B"]),&json!({"correct":0})).is_err());
        assert!(plain_bank_shape("boolean",&json!(["Произвольный","выбор"]),&json!({"correct":0})).is_err());
        assert!(plain_bank_shape("estimate",&json!([]),&json!({"answer":"42","tolerance":-1})).is_err());
        assert!(plain_bank_shape("riddle",&json!([]),&json!({"answer":"Ответ","secret":"no"})).is_err());
    }

    #[test]
    fn plain_ordering_checks_editor_bounds_and_refuses_rich_metadata() {
        let options=json!((1..=12).map(|i|format!("Item {i}")).collect::<Vec<_>>());
        assert!(plain_bank_shape("order",&options,&json!({})).is_ok());
        let mut too_many=options.as_array().unwrap().clone();
        too_many.push(json!("Thirteen"));
        assert!(matches!(plain_bank_shape("sequence",&json!(too_many),&json!({})),Err(Error::Invalid)));
        assert!(matches!(plain_bank_shape("order",&options,&json!({"order":options,"flag_mode":"assemble"})),Err(Error::Unsupported)));
        let forged=json!({"kind":"match","options":["A","C"],"match_choices":["B","D"],"solution":{"matches":["B","D"]}});
        assert!(!plain_compiled_shape(&forged));
    }

}
