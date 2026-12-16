//! Server-only transition rules for the geography segment of a room timeline.
//! The destination handler still owns its own gameplay rules.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Card {
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub settings: Value,
    #[serde(default)]
    pub icon: Value,
    #[serde(default)]
    pub first_question: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Activity {
    pub card: usize,
    pub title: String,
    pub kind: String,
    pub settings: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Phase {
    Intermission(Activity),
    Countdown { question: i32 },
    Finished,
}

pub struct Next {
    pub phase: Phase,
    /// None means the destination is terminal or is owned by another handler.
    pub seconds: Option<i32>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct InvalidTimeline;

fn mode(settings: &Value) -> Option<&str> {
    settings.get("arcade_mode").and_then(Value::as_str)
}

pub(crate) fn int(settings: &Value, key: &str, default: i32) -> Result<i32, InvalidTimeline> {
    match settings.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(Value::String(s)) => s.trim().parse().map_err(|_| InvalidTimeline),
        Some(Value::Number(n)) => {
            i32::try_from(n.as_i64().ok_or(InvalidTimeline)?).map_err(|_| InvalidTimeline)
        }
        _ => Err(InvalidTimeline),
    }
}

fn queued(kind: &str, settings: &Value) -> bool {
    kind == "card_intro" || mode(settings) == Some("russia_map") || kind == "round_stats"
}

pub fn owns(activity: &Activity) -> bool {
    queued(&activity.kind, &activity.settings)
}

fn activity(card: usize, title: String, kind: String, settings: Value) -> Phase {
    Phase::Intermission(Activity {
        card,
        title,
        kind,
        settings,
    })
}

pub fn next(
    active: &Activity,
    timeline: &[Card],
    question: i32,
) -> Result<Option<Next>, InvalidTimeline> {
    from_cards(
        active,
        timeline.get(active.card),
        active.card.checked_add(1).and_then(|i| timeline.get(i)),
        question,
    )
}
pub(crate) fn from_cards(
    active: &Activity,
    current: Option<&Card>,
    following: Option<&Card>,
    question: i32,
) -> Result<Option<Next>, InvalidTimeline> {
    if !owns(active) {
        return Ok(None);
    }
    let current = current.ok_or(InvalidTimeline)?;
    if active.kind == "card_intro" {
        let kind = active.settings["queued_kind"]
            .as_str()
            .ok_or(InvalidTimeline)?;
        let settings = active.settings["queued_settings"].clone();
        let seconds = if mode(&settings) == Some("russia_map") {
            let get_optional = |key, default| {
                if settings[key] == "" {
                    Ok(default)
                } else {
                    int(&settings, key, default)
                }
            };
            let seconds = get_optional("arcade_seconds", 0)?;
            let by_questions =
                settings["arcade_seconds"].is_null() || settings["arcade_seconds"] == "";
            Some(if by_questions {
                get_optional("geo_count", 15)?.clamp(1, 89)
                    * (geo_question_seconds(&settings)?
                        + int(&settings, "answer_seconds", 8)?.clamp(1, 30))
            } else {
                seconds.clamp(5, 2_147_480_000)
            })
        } else {
            None
        };
        return Ok(Some(Next {
            phase: activity(active.card, active.title.clone(), kind.into(), settings),
            seconds,
        }));
    }
    if active.kind != "round_stats" {
        let seconds = int(&current.settings, "stats_seconds", 7)?.clamp(5, 10);
        return Ok(Some(Next {
            phase: activity(
                active.card,
                "Итоги раунда".into(),
                "round_stats".into(),
                json!({"stats_seconds": seconds, "round_card": active.card}),
            ),
            seconds: Some(seconds),
        }));
    }
    let index = active.card.checked_add(1).ok_or(InvalidTimeline)?;
    let Some(card) = following.filter(|card| card.kind != "finale") else {
        return Ok(Some(Next {
            phase: Phase::Finished,
            seconds: None,
        }));
    };
    if card.kind == "round" && mode(&card.settings) != Some("russia_map") {
        let question = match card.first_question {
            Some(q) => q,
            None => question.checked_add(1).ok_or(InvalidTimeline)?,
        };
        return Ok(Some(Next {
            phase: Phase::Countdown { question },
            seconds: Some(int(&card.settings, "lead_seconds", 5)?.clamp(1, 5)),
        }));
    }
    let (kind, settings, seconds) = if matches!(
        mode(&card.settings),
        Some("rocket" | "tug" | "captain" | "russia_map" | "sequence_memory")
    ) {
        (
            "card_intro",
            json!({
                "queued_kind": card.kind, "queued_settings": card.settings,
                "queued_icon": card.icon, "lead_seconds": 10,
            }),
            Some(10),
        )
    } else {
        (card.kind.as_str(), card.settings.clone(), None)
    };
    Ok(Some(Next {
        phase: activity(index, card.title.clone(), kind.into(), settings),
        seconds,
    }))
}

pub(crate) fn geo_question_seconds(settings: &Value) -> Result<i32, InvalidTimeline> {
    if settings["seconds"] == "" {
        return Ok(30);
    }
    Ok(int(settings, "seconds", 30)?.clamp(1, 120))
}
