//! Isolated public UUID adapter for the editor's existing blitz alias.
use super::{jwt::Verified, public_answer::Error};
use crate::roulette_lifecycle::settlement_edges;
use postgres::{Client, Transaction};
use serde_json::{json, Value};

fn i(v: &Value, k: &str) -> Result<i64, Error> {
    v[k].as_i64().ok_or(Error::Database)
}
fn card(v: &Value, k: &str) -> Result<i32, Error> {
    i32::try_from(i(v, k)?).map_err(|_| Error::Database)
}
pub(super) fn config(index: usize, v: &Value) -> Result<Value, Error> {
    let seconds = match v.get("arcade_seconds") {
        None | Some(Value::Null) => 60,
        Some(Value::String(s)) if s.is_empty() => 60,
        Some(Value::String(s)) => s.trim().parse::<i32>().map_err(|_| Error::Unsupported)?,
        Some(n) => {
            i32::try_from(n.as_i64().ok_or(Error::Unsupported)?).map_err(|_| Error::Unsupported)?
        }
    }
    .clamp(1, 120);
    Ok(json!({"mode":"roulette","card":index,"seconds":seconds}))
}
fn locked(
    tx: &mut Transaction<'_>,
    room: &str,
    card: i32,
    who: Option<&Verified>,
) -> Result<Option<Value>, Error> {
    let sub = who.map(|w| w.sub.as_str());
    let sid = who.map(|w| w.session_id.as_str());
    let exp = who
        .map(|w| i64::try_from(w.exp).map_err(|_| Error::Session))
        .transpose()?;
    Ok(tx.query_one("SELECT public.qwiz_fixture_roulette_lock($1::text::uuid,$2,$3::text::uuid,$4::text::uuid,$5,$6)",
      &[&room,&card,&sub,&sid,&exp,&who.is_some()])?.get::<_,Option<Value>>(0).filter(|v|!v.is_null()))
}
fn settle(
    tx: &mut Transaction<'_>,
    room: &str,
    card: i32,
    c: &Value,
    all: bool,
    cancel: bool,
) -> Result<bool, Error> {
    let now = i(c, "now")?;
    let old_b = i(c, "bet")?;
    let old_e = i(c, "end")?;
    let (b, e) = if cancel {
        (old_b, old_e)
    } else {
        let mask: Vec<i32> =
            serde_json::from_value(c["blocked"].clone()).map_err(|_| Error::Database)?;
        let Some(edges) = settlement_edges(i(c, "start")?, old_b, old_e, now, all, &mask)
            .map_err(|_| Error::Database)?
        else {
            return Ok(false);
        };
        edges
    };
    Ok(tx
        .query_one(
            "SELECT public.qwiz_fixture_roulette_settle($1::text::uuid,$2,$3,$4,$5,$6)",
            &[&room, &card, &now, &b, &e, &cancel],
        )?
        .get(0))
}
pub(super) fn pick(
    db: &mut Client,
    who: &Verified,
    room: &str,
    card: i32,
    slot: i32,
) -> Result<Value, Error> {
    if !(1..=8).contains(&slot) || card < 0 {
        return Err(Error::Invalid);
    }
    let mut tx = db.transaction()?;
    let c = locked(&mut tx, room, card, Some(who))?.ok_or(Error::Ineligible)?;
    let now = i(&c, "now")?;
    if c["settled"] == true
        || now
            < i(&c, "start")?
                .checked_add(10_000_000)
                .ok_or(Error::Database)?
        || now >= i(&c, "bet")?
    {
        return Err(Error::Closed);
    }
    let player = c["player"].as_str().ok_or(Error::Ineligible)?;
    let all: bool = tx
        .query_one(
            "SELECT public.qwiz_fixture_roulette_save($1::text::uuid,$2,$3::text::uuid,$4)",
            &[&room, &card, &player, &slot],
        )?
        .get(0);
    if all && !settle(&mut tx, room, card, &c, true, false)? {
        return Err(Error::Closed);
    }
    tx.commit()?;
    Ok(json!({"ok":true,"slot":slot,"card_position":card}))
}
pub(super) fn step(
    tx: &mut Transaction<'_>,
    room: &str,
    card: i32,
    manual: bool,
) -> Result<bool, Error> {
    let Some(c) = locked(tx, room, card, None)? else {
        return Ok(false);
    };
    let now = i(&c, "now")?;
    if c["settled"] != true {
        let cancel = manual && now < i(&c, "bet")?;
        if !settle(tx, room, card, &c, false, cancel)? {
            return Ok(false);
        }
    }
    if manual || now >= i(&c, "end")? {
        return Ok(tx
            .query_one(
                "SELECT public.qwiz_fixture_roulette_advance($1::text::uuid,$2)",
                &[&room, &card],
            )?
            .get(0));
    }
    Ok(true)
}
/// The existing arcade read may finalize expired picks, but only the room
/// clock (or the moderator) is allowed to leave this activity.
pub(super) fn settle_due(db: &mut Client, room: &str, card: i32) -> Result<(), Error> {
    let mut tx = db.transaction()?;
    if let Some(c) = locked(&mut tx, room, card, None)? {
        if c["settled"] != true {
            settle(&mut tx, room, card, &c, false, false)?;
        }
    }
    tx.commit()?;
    Ok(())
}
pub(super) fn step_due(db: &mut Client, room: &str, card: i32) -> Result<(), Error> {
    let mut tx = db.transaction()?;
    step(&mut tx, room, card, false)?;
    tx.commit()?;
    Ok(())
}
pub(super) fn snapshot(raw: &Value) -> Result<Value, Error> {
    let now = i(raw, "now_us")?;
    let intro = i(raw, "start_us")?
        .checked_add(10_000_000)
        .ok_or(Error::Database)?;
    let settled = raw["settled"] == true;
    let cancelled = raw["cancelled"] == true;
    let (stage, deadline) = if cancelled {
        ("cancelled", "end")
    } else if settled {
        ("result", "end")
    } else if now < intro {
        ("intro", "intro_end")
    } else {
        ("betting", "bet")
    };
    let own = raw["own"].as_i64();
    let result = if settled && !cancelled && raw["eligible"] == true {
        Some(match own {
            None => "no_pick",
            Some(slot)
                if raw["blocked"]
                    .as_array()
                    .ok_or(Error::Database)?
                    .iter()
                    .any(|b| b.as_i64() == Some(slot)) =>
            {
                "eliminated"
            }
            _ => "survived",
        })
    } else {
        None
    };
    Ok(
        json!({"mode":"blitz","running":true,"card_position":card(raw,"card")?,"server_now":raw["now"],"started_at":raw["start"],
        "ends_at":raw[deadline],"vote":null,"teams":[],"awards":[],"roulette":{"stage":stage,"blocked_count":raw["count"],"accepted":raw["accepted"],
        "eligible_count":raw["total"],"can_pick":raw["eligible"]==true&&raw["paused"]!=true&&!settled&&now>=intro&&now<i(raw,"bet_us")?,"my_pick":own,
        "betting_ends_at":raw["bet"],"result_ends_at":raw["end"],"blocked_slots":if settled&&!cancelled{Some(&raw["blocked"])}else{None},
        "survived":if settled&&!cancelled{Some(&raw["survived"])}else{None},"eliminated":if settled&&!cancelled{Some(&raw["eliminated"])}else{None},"my_result":result}}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_editor_alias_and_duration_bounds() {
        for (setting, secs) in [
            (json!({}), 60),
            (json!({"arcade_seconds":0}), 1),
            (json!({"arcade_seconds":"180"}), 120),
        ] {
            assert_eq!(
                config(1, &setting).unwrap(),
                json!({"mode":"roulette","card":1,"seconds":secs})
            );
        }
        assert_eq!(
            config(1, &json!({"arcade_seconds":true})),
            Err(Error::Unsupported)
        );
    }
    #[test]
    fn wire_reveals_only_own_pick_until_native_settlement() {
        let mut r = json!({"card":1,"settled":false,"cancelled":false,"paused":false,"eligible":true,
          "now_us":10000009,"start_us":10,"bet_us":20000010,"start":"S","now":"T","intro_end":"I","bet":"B","end":"E",
          "blocked":[3,7],"count":2,"accepted":1,"total":2,"own":3,"eliminated":1,"survived":1});
        let v = snapshot(&r).unwrap();
        assert_eq!(v["ends_at"], "I");
        assert_eq!(v["roulette"]["my_pick"], 3);
        assert!(v["roulette"]["blocked_slots"].is_null());
        assert!(v["roulette"]["survived"].is_null());
        r["now_us"] = json!(10000010);
        assert_eq!(snapshot(&r).unwrap()["roulette"]["can_pick"], true);
        r["paused"] = json!(true);
        assert_eq!(snapshot(&r).unwrap()["roulette"]["can_pick"], false);
        r["settled"] = json!(true);
        assert_eq!(snapshot(&r).unwrap()["roulette"]["my_result"], "eliminated");
        r["eligible"] = json!(false);
        r["own"] = Value::Null;
        assert!(snapshot(&r).unwrap()["roulette"]["my_result"].is_null());
        r["cancelled"] = json!(true);
        assert!(snapshot(&r).unwrap()["roulette"]["blocked_slots"].is_null());
    }
}
