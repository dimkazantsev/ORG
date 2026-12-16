//! Pure plan for one invocation against a locked, previously validated run.
use super::{label, GeoError, Mode, Task};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Run {
    pub index: usize,
    pub score: i32,
    pub correct: u32,
    pub updated_us: i64,
}
#[derive(Clone, Copy)]
pub struct StepInput<'a> {
    pub now_us: i64,
    pub room_remaining_secs: u32,
    pub question_seconds: u32,
    pub paused: bool,
    pub answer: Option<&'a str>,
}
#[derive(Debug, PartialEq, Eq)]
pub struct Reveal<'a> {
    pub correct: Option<bool>,
    pub correct_text: &'a str,
    pub correct_region_id: Option<&'a str>,
    pub selected_region_id: Option<&'a str>,
}
#[derive(Debug, PartialEq, Eq)]
pub struct Step<'a> {
    pub next: Run,
    pub points_delta: i32,
    pub check_early_finish: bool,
    pub timed_out: bool,
    pub last_correct: Option<bool>,
    pub reveal: Option<Reveal<'a>>,
    pub was_open: bool,
    pub remaining_secs: u32,
    pub question_index: Option<usize>,
}
fn reveal<'a>(task: &Task<'a>, answer: Option<&'a str>, hit: Option<bool>) -> Reveal<'a> {
    let locate = task.mode == Mode::Locate;
    Reveal {
        correct: hit,
        correct_text: label(task.mode, task.answer_region),
        correct_region_id: locate.then_some(task.answer_region.id),
        selected_region_id: if locate { answer } else { None },
    }
}

/// The adapter checks session/room/role/roster, observes one trusted timestamp,
/// and writes this plan atomically. Do not accept state or answer keys from clients.
pub fn plan_step<'a>(
    tasks: &[Task<'a>],
    state: Run,
    input: StepInput<'a>,
) -> Result<Step<'a>, GeoError> {
    if input.question_seconds == 0 || state.index > tasks.len() {
        return Err(GeoError::InvalidRun);
    }
    let mut next = state;
    let mut answer = input.answer;
    let mut timed_out = false;
    let mut feedback = None;
    let mut last_correct = None;
    let mut points_delta = 0;
    let room_open = input.room_remaining_secs > 0;
    let elapsed = |start: i64| (i128::from(input.now_us) - i128::from(start)).max(0);
    if room_open && !input.paused && next.index < tasks.len() {
        let expired = elapsed(next.updated_us) / (i128::from(input.question_seconds) * 1_000_000);
        if expired > 0 {
            feedback = Some(reveal(&tasks[next.index], None, None));
            last_correct = Some(false);
            let expired = expired.min((tasks.len() - next.index) as i128) as usize;
            next.index += expired;
            next.updated_us = input.now_us;
            timed_out = true;
            answer = None; // The old answer must not reach a different question.
        }
    }
    let spent = (elapsed(next.updated_us) + 999_999) / 1_000_000;
    let remaining = i128::from(input.question_seconds)
        .saturating_sub(spent)
        .max(0) as u32;
    let remaining_secs = input.room_remaining_secs.min(remaining);
    let was_open = room_open && next.index < tasks.len();
    if let Some(given) = answer.filter(|_| was_open && !input.paused) {
        let task = &tasks[next.index];
        let hit = given == task.answer;
        points_delta = if hit { 10 } else { 0 };
        next.score = next
            .score
            .checked_add(points_delta)
            .ok_or(GeoError::ScoreOverflow)?;
        next.correct = next
            .correct
            .checked_add(u32::from(hit))
            .ok_or(GeoError::ScoreOverflow)?;
        next.index += 1;
        next.updated_us = input.now_us;
        last_correct = Some(hit);
        feedback = Some(reveal(task, Some(given), Some(hit)));
    }
    Ok(Step {
        next,
        points_delta,
        timed_out,
        last_correct,
        reveal: feedback,
        was_open,
        remaining_secs,
        question_index: (was_open && next.index < tasks.len()).then_some(next.index),
        check_early_finish: answer.is_some() && next.index >= tasks.len(),
    })
}
