//! Public-schema editor Noise lane. SQL owns the frozen roster and durable
//! identities; Rust owns the live timing and aggregate rating contract.
use super::{jwt::Verified, public_answer::Error};
use crate::noise_authority::{rating, Window};
use postgres::{Client, GenericClient};
use serde_json::{json, Map, Value};

pub(super) fn config(card: usize, settings: &Map<String, Value>) -> Value {
    // Match the production activity trigger's default, lexical bounds and clamp.
    let seconds = settings
        .get("arcade_seconds")
        .map(|value| {
            value
                .as_str()
                .map_or_else(|| value.to_string(), str::to_owned)
        })
        .filter(|text| (1..=3).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|text| text.parse::<i32>().ok())
        .unwrap_or(20)
        .clamp(5, 120);
    let mode = if settings.get("noise_mode").and_then(Value::as_str) == Some("devices") {
        "devices"
    } else {
        "hall"
    };
    json!({"mode":"noise","card":card,"noise_mode":mode,"duration_seconds":seconds})
}

fn integer(raw: &Value, key: &str) -> Result<i64, Error> {
    raw[key].as_i64().ok_or(Error::Database)
}

fn number(raw: &Value, key: &str) -> Result<i32, Error> {
    i32::try_from(integer(raw, key)?).map_err(|_| Error::Database)
}

fn flag(raw: &Value, key: &str) -> Result<bool, Error> {
    raw[key].as_bool().ok_or(Error::Database)
}

fn hall(raw: &Value) -> Result<bool, Error> {
    match raw["mode"].as_str() {
        Some("hall") => Ok(true),
        Some("devices") => Ok(false),
        _ => Err(Error::Database),
    }
}

fn window(raw: &Value, slots: i32) -> Result<Window, Error> {
    Window::new(integer(raw, "start_us")?, number(raw, "seconds")?, slots).ok_or(Error::Database)
}

fn snapshot(raw: Option<Value>) -> Result<Value, Error> {
    let Some(raw) = raw.filter(|v| !v.is_null()) else {
        return Ok(Value::Null);
    };
    let roster = raw["roster"].as_array().ok_or(Error::Database)?;
    let hall = hall(&raw)?;
    let slots = if hall {
        i32::try_from(roster.len()).map_err(|_| Error::Database)?
    } else {
        1
    };
    let w = window(&raw, slots)?;
    let now = integer(&raw, "now_us")?;
    let cancelled = flag(&raw, "cancelled")?;
    let rank = if now >= w.results().ok_or(Error::Database)? {
        rating(w, hall, cancelled, roster).ok_or(Error::Database)?
    } else {
        Value::Null
    };
    let teams: Vec<_> = roster
        .iter()
        .map(|team| json!({"id":team["id"],"name":team["name"]}))
        .collect();
    // Never echo the context or raw roster, member IDs, private source, or
    // individual captures. Projector and participant use the same safe shape.
    Ok(json!({
        "attempt":raw["attempt"],"start":raw["start"],"now":raw["now"],
        "mode":raw["mode"],"seconds":raw["seconds"],"settle_ms":5000,
        "paused":flag(&raw, "paused")?,"cancelled":cancelled,"rating":rank,"teams":teams
    }))
}

pub(super) fn read(db: &mut Client, code: &str, who: Option<&Verified>) -> Result<Value, Error> {
    let sub = who.map(|v| v.sub.as_str());
    let sid = who.map(|v| v.session_id.as_str());
    let exp = who.map(expiry).transpose()?;
    let raw = db.query_one(
        "SELECT public.qwiz_fixture_noise_read($1::text,$2::text::uuid,$3::text::uuid,$4::bigint)",
        &[&code, &sub, &sid, &exp],
    )?.get(0);
    snapshot(raw)
}

fn expiry(who: &Verified) -> Result<i64, Error> {
    i64::try_from(who.exp).map_err(|_| Error::Session)
}

pub(super) fn claim(
    db: &mut Client,
    who: &Verified,
    attempt: &str,
    instance: &str,
) -> Result<Value, Error> {
    let expires = expiry(who)?;
    let mut tx = db.transaction()?;
    let raw: Option<Value> = tx.query_one(
        "SELECT public.qwiz_fixture_noise_claim_lock($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint,$5::text::uuid)",
        &[&attempt, &who.sub, &who.session_id, &expires, &instance],
    )?.get(0);
    let Some(raw) = raw.filter(|v| !v.is_null()) else {
        return Ok(json!(false));
    };
    if !hall(&raw)? || !window(&raw, number(&raw, "slots")?)?.claim_open(integer(&raw, "now_us")?) {
        return Ok(json!(false));
    }
    let accepted: bool = tx
        .query_one(
            "SELECT public.qwiz_fixture_noise_claim_save($1::text::uuid,$2::text::uuid)",
            &[&attempt, &instance],
        )?
        .get(0);
    tx.commit()?;
    Ok(json!(accepted))
}

pub(super) fn submit(
    db: &mut Client,
    who: &Verified,
    attempt: &str,
    slot: i32,
    quiet: i32,
    observed: i32,
    instance: Option<&str>,
) -> Result<Value, Error> {
    if !(0..15).contains(&slot)
        || !(0..=600).contains(&observed)
        || !(0..=observed).contains(&quiet)
    {
        return Ok(json!(false));
    }
    let expires = expiry(who)?;
    let mut tx = db.transaction()?;
    let raw: Option<Value> = tx.query_one(
        "SELECT public.qwiz_fixture_noise_submit_lock($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint,$5::text::uuid,$6::int)",
        &[&attempt, &who.sub, &who.session_id, &expires, &instance, &slot],
    )?.get(0);
    let Some(raw) = raw.filter(|v| !v.is_null()) else {
        return Ok(json!(false));
    };
    let slots = if hall(&raw)? {
        number(&raw, "slots")?
    } else {
        1
    };
    let w = window(&raw, slots)?;
    if !w.valid_counts(quiet, observed) || !w.submit_open(slot, integer(&raw, "now_us")?) {
        return Ok(json!(false));
    }
    let subject = raw["subject"].as_str().ok_or(Error::Database)?;
    let team = raw["team"].as_str().ok_or(Error::Database)?;
    let accepted: bool = tx.query_one(
        "SELECT public.qwiz_fixture_noise_submit_save($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::int,$5::int)",
        &[&attempt, &subject, &team, &quiet, &observed],
    )?.get(0);
    tx.commit()?;
    Ok(json!(accepted))
}

/// Recheck the automatic edge under the same room lock held through the
/// transition. The role-view SQL deadline is only a wake/read hint.
pub(super) fn next_due(db: &mut Client, room: &str) -> Result<bool, Error> {
    let mut tx = db.transaction()?;
    let raw: Option<Value> = tx
        .query_one(
            "SELECT public.qwiz_fixture_noise_next_lock($1::text::uuid)",
            &[&room],
        )?
        .get(0);
    let Some(raw) = raw.filter(|v| !v.is_null()) else {
        return Ok(false);
    };
    let w = window(&raw, number(&raw, "slots")?)?;
    if integer(&raw, "now_us")? < w.done().ok_or(Error::Database)? {
        return Ok(false);
    }
    let advanced = next(&mut tx, room, true)?;
    tx.commit()?;
    Ok(advanced)
}

/// Mutation helper also used by the moderator's explicit override.
pub(super) fn next(db: &mut impl GenericClient, room: &str, force: bool) -> Result<bool, Error> {
    Ok(db
        .query_one(
            "SELECT public.qwiz_fixture_noise_next($1::text::uuid,$2::bool)",
            &[&room, &force],
        )?
        .get(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editor_noise_uses_legacy_defaults_and_lexical_clamps() {
        let c = |v: Value| config(1, v.as_object().unwrap());
        assert_eq!(
            c(json!({})),
            json!({"card":1,"duration_seconds":20,"mode":"noise","noise_mode":"hall"})
        );
        assert_eq!(
            c(json!({"arcade_seconds":"001","noise_mode":"devices"}))["duration_seconds"],
            5
        );
        assert_eq!(
            c(json!({"arcade_seconds":999,"noise_mode":"other"}))["duration_seconds"],
            120
        );
        assert_eq!(c(json!({"arcade_seconds":1000}))["duration_seconds"], 20);
        assert_eq!(c(json!({"arcade_seconds":null}))["duration_seconds"], 20);
        assert_eq!(
            c(json!({"arcade_seconds":5,"noise_mode":"devices"}))["noise_mode"],
            "devices"
        );
    }

    #[test]
    fn editor_noise_snapshot_exposes_aggregate_at_the_exact_edge_only() {
        let raw = json!({
            "attempt":"attempt","start":"start","now":"now","start_us":10,"now_us":30_000_009,
            "mode":"devices","seconds":5,"paused":false,"cancelled":false,"hall_source":"private",
            "roster":[{"id":"a","name":"One","members":5,"valid":4,"quiet_sum":81,"players":["private"]},
                      {"id":"b","name":"Two","members":5,"valid":3,"quiet_sum":75}]
        });
        let early = snapshot(Some(raw.clone())).unwrap();
        assert_eq!(early["rating"], Value::Null);
        assert_eq!(
            early["teams"],
            json!([{"id":"a","name":"One"},{"id":"b","name":"Two"}])
        );
        assert!(early.get("roster").is_none());
        assert!(early.get("hall_source").is_none());
        let mut edge = raw;
        edge["now_us"] = json!(30_000_010);
        let visible = snapshot(Some(edge.clone())).unwrap();
        assert_eq!(
            visible["rating"],
            json!([
                {"id":"a","name":"One","score":81.0,"valid":4,"total":5},
                {"id":"b","name":"Two","score":null,"valid":3,"total":5}
            ])
        );
        edge["cancelled"] = json!(true);
        assert!(snapshot(Some(edge)).unwrap()["rating"][0]["score"].is_null());
        assert_eq!(snapshot(None).unwrap(), Value::Null);
    }
}
