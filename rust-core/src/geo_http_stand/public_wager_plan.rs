//! Native-only repeated stock Roulette and Tug, with the original scopes.
use super::{
    public_answer::{native_source_question, native_source_settings, Error},
    public_roulette, public_tug,
};
use serde_json::{json, Map, Value};

fn wager(c: &Value) -> Option<&str> {
    (c["type"] == "bonus")
        .then(|| c["settings"]["arcade_mode"].as_str())
        .flatten()
        .filter(|m| matches!(*m, "blitz" | "tug"))
}

fn ordinary(c: &Value) -> bool {
    c["type"] == "round" && c["settings"]["arcade_mode"].is_null()
}

pub(super) fn requested(t: &[Value]) -> bool {
    let count = |m| t.iter().filter(|c| wager(c) == Some(m)).take(2).count();
    let first=usize::from(t.first().is_some_and(|c|c["type"]=="intro"));
    count("blitz") == 2 || count("tug") == 2 ||
        t.get(first).and_then(wager).is_some() ||
        t.len().checked_sub(2).and_then(|i|t.get(i)).and_then(wager).is_some()
}

pub(super) fn prepare(deck: &[Value], t: &[Value]) -> Result<(Option<Value>, Vec<Value>), Error> {
    if !(2..=60).contains(&t.len()) || !requested(t) || !deck.iter().all(native_source_question)
    {
        return Err(Error::Unsupported);
    }
    let mut cursor = 0;
    let first=usize::from(t.first().is_some_and(|c|c["type"]=="intro"));
    let terminal=t.len()-2;
    let mut roulette = Map::new();
    let mut tug = Map::new();
    for (i, c) in t.iter().enumerate() {
        if c["first_question"].as_u64() != Some(cursor as u64) || !c["settings"].is_object() {
            return Err(Error::Unsupported);
        }
        let following = t.get(i + 1);
        if let Some(mode) = wager(c) {
            // A stock wager may bracket the lesson. Only a genuinely playable
            // next card is a Roulette target; the finale is never a target.
            let previous=i.checked_sub(1).and_then(|j|t.get(j));
            let playable=|v:&Value|ordinary(v)||wager(v).is_some();
            if !(i==first||previous.is_some_and(playable))
                || !(i==terminal&&following.is_some_and(|n|n["type"]=="finale")||following.is_some_and(playable)){
                return Err(Error::Unsupported);
            }
            let mut cfg=if mode=="blitz" {
                let mut cfg=public_roulette::config(i,&c["settings"])?;
                cfg["skip_card"]=json!(following.filter(|v|playable(v)).map(|_|i+1));cfg
            }else{
                let mut cfg=public_tug::config(i,&c["settings"])?;
                if !t[i+1..].iter().any(ordinary){cfg["_no_bonus"]=json!(true);}
                cfg
            };
            if i==first{cfg["_opening"]=json!(true);}
            if i==terminal{cfg["_terminal"]=json!(true);}
            if deck.is_empty(){cfg["_zero_ordinary"]=json!(true);}
            if mode=="blitz"{roulette.insert(i.to_string(),cfg);}else{tug.insert(i.to_string(),cfg);}
        } else {
            if !native_source_settings(c) || !c["settings"]["arcade_mode"].is_null() {
                return Err(Error::Unsupported);
            }
            if ordinary(c) {
                let start = cursor;
                while deck
                    .get(cursor)
                    .is_some_and(|q| q["round_index"].as_u64() == Some(i as u64))
                {
                    cursor += 1;
                }
                if cursor == start {
                    return Err(Error::Unsupported);
                }
            } else if !(c["type"] == "intro" && i == 0 && following.is_some_and(|v|ordinary(v)||wager(v).is_some())
                || c["type"] == "finale" && following.is_none() && cursor == deck.len())
            {
                return Err(Error::Unsupported);
            }
        }
    }
    if cursor != deck.len() || t.last().is_none_or(|c| c["type"] != "finale") {
        return Err(Error::Unsupported);
    }
    let mut slots = Map::from_iter([("mode".to_owned(), json!("native_composed_v1"))]);
    if !roulette.is_empty() {
        slots.insert("roulette_by_card".to_owned(), Value::Object(roulette));
    }
    if !tug.is_empty() {
        slots.insert("arcade_by_card".to_owned(), Value::Object(tug));
    }
    Ok((Some(Value::Object(slots)), Vec::new()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_repeated_wagers_keep_current_settings_and_first_playable_skip() {
        let q = || json!({"type":"round","title":"Question","topic_id":"one","topic_name":"Original","settings":{"count":1}});
        let b = |m, s| json!({"type":"bonus","title":"Bonus","settings":{"arcade_mode":m,"arcade_seconds":s}});
        let fin = json!({"type":"finale","title":"End","settings":{}});
        let cards = json!([
            q(),
            b("blitz", 24),
            b("blitz", 39),
            q(),
            b("tug", 13),
            b("tug", 27),
            q(),
            fin
        ]);
        let bank = json!([{"id":"00000000-0000-4000-8000-000000000001","kind":"single","prompt":"Exact question",
          "topic_id":"one","task_key":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","options":["A","B"],"solution":{"correct":0}}]);
        let compiled =
            super::super::public_studio::compile(&json!({"cards":cards,"bank":bank})).unwrap();
        let deck = compiled["questions"].as_array().unwrap();
        let timeline = compiled["timeline"].as_array().unwrap();
        let (plan, geo) = prepare(deck, timeline).unwrap();
        let p = plan.unwrap();
        assert!(geo.is_empty());
        assert_eq!(
            p["roulette_by_card"]["1"],
            json!({"mode":"roulette","card":1,"seconds":24,"skip_card":2})
        );
        assert_eq!(
            p["roulette_by_card"]["2"],
            json!({"mode":"roulette","card":2,"seconds":39,"skip_card":3})
        );
        assert_eq!(p["arcade_by_card"]["4"]["duration_seconds"], 13);
        assert_eq!(p["arcade_by_card"]["5"]["duration_seconds"], 27);
        let mut bad = timeline.clone();
        bad[3]["settings"]["arcade_mode"] = json!("noise");
        assert!(prepare(deck, &bad).is_err());
        let mut bad = timeline.clone();
        bad[5]["first_question"] = json!(0);
        assert!(prepare(deck, &bad).is_err());
    }
}
