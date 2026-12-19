//! Native-only planning for the stored round-boost trigger.
//! Persist under the existing room/team locks. Apply one row at a time in the
//! authoritative order and re-read scores between rows. This is not a writer.

use crate::minigame::Choice;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    Headstart,
    Teamwork,
    Momentum,
    Fog,
    Storm,
    Drain,
    TimeFog,
    BlindZone,
    ResourceIntercept,
}

impl Effect {
    pub fn from_choice(choice: Choice) -> Option<Self> {
        Some(match choice {
            Choice::Headstart => Self::Headstart,
            Choice::Teamwork => Self::Teamwork,
            Choice::Momentum => Self::Momentum,
            Choice::TimeFog => Self::TimeFog,
            Choice::BlindZone => Self::BlindZone,
            Choice::ResourceIntercept => Self::ResourceIntercept,
            Choice::Support | Choice::Sabotage => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Entry {
    pub was_question: bool,
    pub is_question: bool,
    pub previous_question: u32,
    pub question: u32,
    pub current_round: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Team {
    pub id: u128,
    pub score: i32,
    pub members: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Outcome {
    pub points_awarded: i32,
    /// None means no score UPDATE, not a zero score.
    pub target_score: Option<i32>,
    pub winner_score: Option<i32>,
    /// None means leave first_question as-is; Some means store the index.
    pub start_question: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlanError {
    ScoreOverflow,
    RosterOverflow,
}

/// Plan one locked boost row. The caller must provide the authoritative
/// same-room target and, if present, same-room winner for this exact card.
/// A successful Some marks the boost applied, even when all scores are unchanged.
pub fn plan(
    entry: Entry,
    award_round: i32,
    already_applied: bool,
    effect: Effect,
    target: Team,
    winner: Option<Team>,
) -> Result<Option<Outcome>, PlanError> {
    if !entry.is_question
        || (entry.was_question && entry.previous_question == entry.question)
        || entry.current_round != award_round
        || already_applied
    {
        return Ok(None);
    }
    let mut out = Outcome {
        points_awarded: 0,
        target_score: None,
        winner_score: None,
        start_question: None,
    };
    let points = match effect {
        Effect::TimeFog | Effect::BlindZone => {
            out.start_question = Some(entry.question);
            return Ok(Some(out));
        }
        Effect::ResourceIntercept => {
            if let Some(w) = winner.filter(|w| w.id != target.id) {
                let moved = (target.score / 10).clamp(0, 10);
                out.target_score = Some(target.score - moved);
                out.winner_score =
                    Some(w.score.checked_add(moved).ok_or(PlanError::ScoreOverflow)?);
                out.points_awarded = -moved;
                out.start_question = Some(entry.question);
            }
            return Ok(Some(out));
        }
        Effect::Headstart => 12,
        Effect::Teamwork => i32::try_from(target.members)
            .ok()
            .and_then(|n| n.checked_mul(3))
            .ok_or(PlanError::RosterOverflow)?
            .min(24),
        Effect::Momentum => {
            let hundredths = i64::from(target.score) * 15;
            let nearest = (hundredths + 50 * hundredths.signum()) / 100;
            nearest.clamp(5, 30) as i32
        }
        Effect::Fog => -5,
        Effect::Storm => -8,
        Effect::Drain => -12,
    };
    out.target_score = Some(
        target
            .score
            .checked_add(points)
            .ok_or(PlanError::ScoreOverflow)?
            .max(0),
    );
    out.points_awarded = if points < 0 {
        (-points)
            .min(target.score)
            .checked_neg()
            .ok_or(PlanError::ScoreOverflow)?
    } else {
        points
    };
    Ok(Some(out))
}
