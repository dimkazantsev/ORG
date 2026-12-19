//! Restore only from an authenticated, authoritative JSONB row, never request JSON.
use super::{
    state::{plan_from, AuthorityTask},
    GeoError, Mode, Run, Step, StepInput,
};
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, collections::HashSet};

const MAX_BYTES: usize = 1 << 20;
const MAX_TASKS: usize = 89;

#[derive(Debug, PartialEq, Eq)]
pub enum RestoreError {
    MissingModes,
    SizeLimit,
    Malformed,
    InvalidCount,
    DisallowedMode { task: usize },
    InvalidChoice { task: usize },
    InvalidAnswer { task: usize },
    DuplicateToken { task: usize },
    SnapshotEncoding,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Choice<'a> {
    #[serde(borrow)]
    id: Cow<'a, str>,
    #[serde(borrow)]
    text: Cow<'a, str>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Row<'a> {
    #[serde(borrow)]
    mode: Cow<'a, str>,
    #[serde(borrow)]
    region: Cow<'a, str>,
    #[serde(borrow)]
    answer: Cow<'a, str>,
    #[serde(borrow)]
    name: Cow<'a, str>,
    #[serde(borrow)]
    capital: Cow<'a, str>,
    #[serde(borrow)]
    district: Cow<'a, str>,
    #[serde(borrow)]
    region_type: Cow<'a, str>,
    #[serde(borrow)]
    flag: Option<Cow<'a, str>>,
    #[serde(borrow)]
    options: Vec<Choice<'a>>,
    #[serde(skip)]
    correct_index: usize,
}
fn token(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|x| x.is_ascii_digit() || matches!(x, b'a'..=b'f'))
}

#[derive(Serialize)]
struct Public<'a, 'data> {
    mode: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    region: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    capital: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    district: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    region_type: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    flag: Option<Option<&'a str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    options: Option<&'a [Choice<'data>]>,
}

/// Borrows plain fields and retains escaped strings without normalizing them.
/// This owner is deliberately not serializable and not Debug.
pub struct RestoredDeck<'a> {
    rows: Vec<Row<'a>>,
}
impl<'a> RestoredDeck<'a> {
    /// Validated storage contract. Keep unsupported rows on the existing path;
    /// this function does not regenerate, mutate or repair a persisted deck.
    pub fn decode(json: &'a str, allowed_modes: &[Mode]) -> Result<Self, RestoreError> {
        if allowed_modes.is_empty() {
            return Err(RestoreError::MissingModes);
        }
        if json.len() > MAX_BYTES {
            return Err(RestoreError::SizeLimit);
        }
        let mut rows: Vec<Row<'a>> =
            serde_json::from_str(json).map_err(|_| RestoreError::Malformed)?;
        if rows.is_empty() || rows.len() > MAX_TASKS {
            return Err(RestoreError::InvalidCount);
        }
        let mut tokens = HashSet::with_capacity(rows.len() * 4);
        for (task, r) in rows.iter_mut().enumerate() {
            let mode = Mode::parse(&r.mode)
                .filter(|m| allowed_modes.contains(m))
                .ok_or(RestoreError::DisallowedMode { task })?;
            let locate = mode == Mode::Locate;
            if r.region.is_empty() || !r.region.is_ascii() || !(1..=4).contains(&r.options.len()) {
                return Err(RestoreError::InvalidChoice { task });
            }
            if locate && r.answer != r.region || !locate && !token(&r.answer) {
                return Err(RestoreError::InvalidAnswer { task });
            }
            for (i, o) in r.options.iter().enumerate() {
                if locate {
                    if o.id.is_empty()
                        || !o.id.is_ascii()
                        || r.options[..i].iter().any(|previous| previous.id == o.id)
                    {
                        return Err(RestoreError::InvalidChoice { task });
                    }
                } else if !token(&o.id) {
                    return Err(RestoreError::InvalidChoice { task });
                } else if !tokens.insert(o.id.as_ref()) {
                    return Err(RestoreError::DuplicateToken { task });
                }
            }
            r.correct_index = r
                .options
                .iter()
                .position(|o| o.id == r.answer)
                .ok_or(RestoreError::InvalidAnswer { task })?;
        }
        Ok(Self { rows })
    }

    pub fn len(&self) -> usize {
        self.rows.len()
    }
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    /// Only the existing player-question allowlist; no answer key, storage id,
    /// or other tasks are in the result. Use only for the authorized current index.
    pub fn public_json(&self, index: usize) -> Result<Option<String>, RestoreError> {
        self.rows
            .get(index)
            .map(|r| {
                let m = Mode::parse(&r.mode).expect("validated mode");
                let detective = m == Mode::Detective;
                let view = Public {
                    mode: &r.mode,
                    region: matches!(m, Mode::Identify | Mode::Silhouette)
                        .then_some(r.region.as_ref()),
                    name: (!matches!(
                        m,
                        Mode::Identify | Mode::Silhouette | Mode::Flag | Mode::Detective
                    ))
                    .then_some(r.name.as_ref()),
                    capital: detective.then_some(r.capital.as_ref()),
                    district: detective.then_some(r.district.as_ref()),
                    region_type: detective.then_some(r.region_type.as_ref()),
                    flag: (m == Mode::Flag).then_some(r.flag.as_deref()),
                    options: (m != Mode::Locate).then_some(r.options.as_slice()),
                };
                serde_json::to_string(&view).map_err(|_| RestoreError::SnapshotEncoding)
            })
            .transpose()
    }

    /// Reuse the existing rule engine. Supply locate labels from a trusted
    /// catalog snapshot; no extra lookup on read-only/paused paths.
    pub fn plan_step<'b>(
        &'b self,
        run: Run,
        input: StepInput<'b>,
        locate_name: impl Fn(&str) -> Option<&'b str>,
    ) -> Result<Step<'b>, GeoError> {
        plan_from(self.rows.len(), run, input, |i| {
            let r = &self.rows[i];
            let locate = r.mode == "locate";
            let correct_text = if locate {
                locate_name(&r.answer).ok_or(GeoError::MissingLocateLabel)?
            } else {
                r.options[r.correct_index].text.as_ref()
            };
            Ok(AuthorityTask {
                answer: &r.answer,
                correct_text,
                locate_id: locate.then_some(r.answer.as_ref()),
            })
        })
    }
}
