//! Signed original editor build RPCs on the isolated role stand.
use super::{
    jwt::{self, Verified},
    public_answer::Error,
};
use postgres::Client;
use serde_json::{json, Value};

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
                if !matches!(
                    c["type"].as_str(),
                    Some("round" | "intro" | "bonus" | "finale")
                ) {
                    return Err(Error::Unsupported);
                }
                if c["type"] == "bonus"
                    && !matches!(c["settings"]["arcade_mode"].as_str(), Some("blitz" | "tug"))
                {
                    return Err(Error::Unsupported);
                }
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

pub(super) fn compile(source: &Value) -> Result<Value, Error> {
    use std::collections::{BTreeMap, HashMap};
    let cards = source["cards"].as_array().ok_or(Error::Unsupported)?;
    let rows = source["bank"].as_array().ok_or(Error::Unsupported)?;
    let mut local: HashMap<&str, i64> = HashMap::new();
    let mut deck = Vec::new();
    let mut timeline = Vec::new();
    for (pos, card) in cards.iter().enumerate() {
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
        if kind != "round" {
            continue;
        }
        let topic = topic
            .filter(|t| !matches!(*t, "География России" | "Флаги мира" | "Кино и мультфильмы"))
            .ok_or(Error::Unsupported)?;
        if !settings["arcade_mode"].is_null() || !settings["cinema_mode"].is_null() {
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
            let solution = &q["solution"];
            if q["kind"] != "single"
                || solution
                    .as_object()
                    .is_none_or(|s| s.len() != 1 || !s.contains_key("correct"))
            {
                return Err(Error::Unsupported);
            }
            let key = q["task_key"].as_str().ok_or(Error::Unsupported)?;
            unique.entry(key).or_insert(q);
        }
        let mut candidates = unique.into_iter().collect::<Vec<_>>();
        if candidates.is_empty() {
            return Err(Error::Unsupported);
        }
        shuffle(&mut candidates)?;
        candidates.sort_by_key(|(key, _)| {
            let a = *local.get(key).unwrap_or(&0);
            (
                a,
                a.saturating_add(source["usage"][key].as_i64().unwrap_or(0)),
            )
        });
        for (key, q) in candidates.into_iter().take(limit) {
            *local.entry(key).or_default() += 1;
            let source_opts = q["options"]
                .as_array()
                .filter(|v| (2..=6).contains(&v.len()) && v.iter().all(Value::is_string))
                .ok_or(Error::Unsupported)?;
            let right = q["solution"]["correct"]
                .as_u64()
                .filter(|v| *v < source_opts.len() as u64)
                .ok_or(Error::Unsupported)? as usize;
            let mut permutation = (0..source_opts.len()).collect::<Vec<_>>();
            shuffle(&mut permutation)?;
            let correct = permutation
                .iter()
                .position(|&i| i == right)
                .ok_or(Error::Unsupported)?;
            let options = permutation
                .into_iter()
                .map(|i| &source_opts[i])
                .collect::<Vec<_>>();
            deck.push(json!({"task_key":key,"prompt":q["prompt"],"options":options,"match_choices":[],"solution":{"correct":correct},
              "correct":correct,"explanation":q["explanation"],"flag_visual":null,"flag_assembly":null,"flag_memory":null,"media_url":"",
              "illustration_url":"","answer_duration":answer,"duration":seconds,"topic":topic,"round_title":title,
              "round_sound":settings["sound"].as_str().unwrap_or("fanfare"),"card_type":kind,"round_index":pos,"kind":"single"}));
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
    fn actual_source_compile_prefers_unused_content_and_remaps_correct_option() {
        let round = json!({"type":"round","title":"Old title","icon":"layers","topic_id":"topic","topic_name":"Политология","settings":{"count":1}});
        let question = |prompt: &str, key: &str| json!({"topic_id":"topic","kind":"single","task_key":key,"prompt":prompt,"options":["wrong","right"],"solution":{"correct":1},"explanation":"why"});
        let src = json!({"title":"Build","cards":[{"type":"intro","title":"Вступление","settings":{}},round.clone(),round,{"type":"finale","title":"Финал","settings":{}}],
         "bank":[question("Seen","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),question("New","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")],"usage":{"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa":3}});
        let c = compile(&src).unwrap();
        let qs = c["questions"].as_array().unwrap();
        assert_eq!(qs.len(), 2);
        assert_eq!(qs[0]["prompt"], "New");
        assert_eq!(qs[1]["prompt"], "Seen");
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
        "bank":[{"topic_id":"id","kind":"multi","task_key":"a","options":["A","B"],"solution":{"correct_indices":[0,1]}}]});
        assert!(matches!(compile(&v), Err(Error::Unsupported)));
    }
}
