//! Prepared editor Tug: native game rules with short transactional persistence.
use super::{jwt::Verified, public_answer::Error};
use crate::minigame::{self, Mode, RankInput, TapBudget, TapError, TeamScore};
use postgres::Client;
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) fn config(index: usize, v: &Value) -> Result<Value, Error> {
    let number = |k: &str, d: i64, lo, hi| match v.get(k) {
        None | Some(Value::Null) => Ok(d),
        Some(n) => n
            .as_i64()
            .filter(|x| (lo..=hi).contains(x))
            .ok_or(Error::Unsupported),
    };
    Ok(
        json!({"mode":"tug","card":index,"duration_seconds":number("arcade_seconds",45,5,2147480000)?,
  "rating_points":number("arcade_score_points",0,0,200)?,"adaptive":v["adaptive_team_size"]==true,
  "bonus_percent":number("bonus_percent",70,5,100)?,"bonus_gap":number("bonus_lead",15,0,200)?,
  "bonus_min_points":number("bonus_min_points",1,1,200)?,"bonus_vote_seconds":number("bonus_vote_seconds",60,2,2147480000)?}),
    )
}
fn int(v: &Value, key: &str) -> Result<i64, Error> {
    v[key].as_i64().ok_or(Error::Database)
}

pub(super) fn tap(
    db: &mut Client,
    who: &Verified,
    room: &str,
    batch: &str,
    count: i32,
) -> Result<Value, Error> {
    let exp = i64::try_from(who.exp).map_err(|_| Error::Session)?;
    let mut tx = db.transaction()?;
    let c:Value=tx.query_one("SELECT public.qwiz_fixture_tug_lock($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5::text::uuid,$6)",
    &[&room,&who.sub,&who.session_id,&exp,&batch,&count])?.get(0);
    match c["error"].as_str() {
        Some("session") => return Err(Error::Session),
        Some("denied") => return Err(Error::Denied),
        Some("closed") => return Err(Error::Closed),
        Some("conflict") => return Err(Error::RequestConflict),
        Some(_) => return Err(Error::Database),
        None => {}
    }
    let dup = c.get("replay").is_some();
    let mut out = if let Some(replay) = c.get("replay") {
        replay.clone()
    } else {
        let now = int(&c, "now_us")?;
        let player = c["player"].as_str().ok_or(Error::Database)?;
        let card = i32::try_from(int(&c, "card")?).map_err(|_| Error::Database)?;
        let mut budget = TapBudget::editor(
            int(&c, "touched_us")?,
            c["micro_tokens"].as_u64().ok_or(Error::Database)?,
        )
        .ok_or(Error::Database)?;
        budget
            .accept(u32::try_from(count).map_err(|_| Error::Invalid)?, now)
            .map_err(|e| match e {
                TapError::RateLimit => Error::TapRate,
                TapError::BadCount => Error::Invalid,
                _ => Error::Database,
            })?;
        let tokens = i64::try_from(budget.remaining_micro()).map_err(|_| Error::Database)?;
        let ok:bool=tx.query_one("SELECT public.qwiz_fixture_tug_save($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5::text::uuid,$6,$7,$8)",
   &[&room,&who.sub,&batch,&card,&player,&count,&tokens,&now])?.get(0);
        if !ok {
            return Err(Error::Database);
        }
        json!({"ok":true,"action":"tap","count":count})
    };
    out["batch_id"] = json!(batch.to_ascii_lowercase());
    out["duplicate"] = json!(dup);
    tx.commit()?;
    Ok(out)
}
#[derive(Deserialize)]
struct Team {
    id: String,
    name: String,
    position: u32,
    members: u32,
    active: u32,
    taps: u32,
}

pub(super) fn outcome(row: &Value) -> Result<(Value, Option<String>, bool), Error> {
    let teams: Vec<Team> =
        serde_json::from_value(row["teams"].clone()).map_err(|_| Error::Database)?;
    let adaptive = row["adaptive"] == true;
    let scores = teams
        .iter()
        .enumerate()
        .map(|(i, t)| TeamScore {
            team: i as u32,
            position: t.position,
            score: minigame::tug_score(t.taps, t.members, adaptive),
            moves: 0,
            support: 0,
            roster: t.members,
        })
        .collect::<Vec<_>>();
    let ranks = minigame::rank_teams(Mode::Tug, adaptive, &scores);
    let first = ranks.first().filter(|t| t.points_tenths > 0);
    let winner = first.map(|p| teams[p.team as usize].id.clone());
    let rank_input = first.map(|p| RankInput {
        points_tenths: p.points_tenths,
        active: teams[p.team as usize].active,
        members: teams[p.team as usize].members,
    });
    let get = |k: &str| row[k].as_i64().and_then(|v| i32::try_from(v).ok());
    let pending = minigame::bonus_eligible(
        Mode::Tug,
        true,
        rank_input,
        ranks.get(1).map(|p| p.points_tenths),
        get("bonus_percent"),
        get("bonus_gap"),
        get("bonus_min_points"),
    );
    let list = ranks
        .iter()
        .map(|p| {
            let t = &teams[p.team as usize];
            let points = if adaptive {
                json!(p.points_tenths as f64 / 10.0)
            } else {
                json!(p.points_tenths / 10)
            };
            json!({"id":t.id,"name":t.name,"place":p.place,
   "points":points,"taps":t.taps,"active":t.active,"members":t.members})
        })
        .collect::<Vec<_>>();
    Ok((json!(list), winner, pending))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalized_score_changes_winner_and_keeps_raw_taps() {
        let mut cfg = config(1, &json!({"bonus_lead":0})).unwrap();
        cfg["teams"] = json!([{"id":"a","name":"A","position":1,"members":3,"active":1,"taps":8},{"id":"b","name":"B","position":2,"members":1,"active":1,"taps":4}]);
        let (_, w, p) = outcome(&cfg).unwrap();
        assert_eq!(w.as_deref(), Some("a"));
        assert!(!p);
        cfg["adaptive"] = json!(true);
        let (r, w, p) = outcome(&cfg).unwrap();
        assert_eq!(w.as_deref(), Some("b"));
        assert!(p);
        assert_eq!(r[1]["points"], 2.7);
        assert_eq!(r[1]["taps"], 8);
    }
    #[test]
    fn editor_budget_is_not_the_generic_legacy_bucket() {
        let mut b = TapBudget::editor(0, 12_000_000).unwrap();
        assert_eq!(b.accept(6, 0), Ok(6));
        assert_eq!(b.accept(6, 0), Ok(12));
        assert_eq!(b.accept(1, 124_999), Err(TapError::RateLimit));
        assert_eq!(b.accept(1, 125_000), Ok(13));
        assert_eq!(b.remaining_micro(), 0);
    }
}
