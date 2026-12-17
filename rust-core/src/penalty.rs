//! Native-only projection of the existing question-penalty contract.
//! The caller supplies applied rows for one room/team from the trusted store.

#[derive(Clone, Copy)]
pub enum Kind {
    TimeFog,
    BlindZone { seed: u128 },
}
#[derive(Clone, Copy)]
pub struct Applied {
    pub card_position: u32,
    pub first_question: u32,
    pub kind: Kind,
}
#[derive(Clone, Copy)]
pub struct Question {
    eligible_option_count: Option<u32>,
    duration_micros: i64,
    flag_memory_micros: i64,
}

impl Question {
    /// Missing kind defaults to single, as in SQL. Only use exact microsecond
    /// inputs; delegate finer PostgreSQL NUMERIC input to the existing SQL path.
    pub fn from_fields(
        kind: Option<&str>,
        option_array_length: Option<u32>,
        duration_micros: Option<i64>,
        flag_memory_micros: Option<i64>,
    ) -> Self {
        let compatible = matches!(
            kind.unwrap_or("single"),
            "single"
                | "boolean"
                | "flag"
                | "portrait"
                | "image"
                | "audio"
                | "video"
                | "map"
                | "poll"
                | "multi"
        );
        Self {
            eligible_option_count: option_array_length.filter(|n| compatible && *n >= 2),
            duration_micros: duration_micros.unwrap_or(30_000_000),
            flag_memory_micros: flag_memory_micros.unwrap_or(0),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Penalty {
    /// Exact numerator in units of 1/4 of a microsecond.
    TimeFog {
        cut_quarter_micros: u64,
        remaining: u8,
    },
    BlindZone {
        allowed_indices: [u32; 2],
        remaining: u8,
    },
}

pub struct QuizPenalties<'a> {
    questions: &'a [Question],
    eligible_prefix: Vec<usize>,
}
impl<'a> QuizPenalties<'a> {
    pub fn new(questions: &'a [Question]) -> Self {
        let mut eligible_prefix = Vec::with_capacity(questions.len() + 1);
        let mut count = 0;
        eligible_prefix.push(0);
        for q in questions {
            count += usize::from(q.eligible_option_count.is_some());
            eligible_prefix.push(count);
        }
        Self {
            questions,
            eligible_prefix,
        }
    }

    /// Pick the newest applicable card, regardless of input order.
    /// Excludes future, inapplicable and spent awards without masking older ones.
    pub fn at(&self, question: u32, awards: &[Applied]) -> Option<Penalty> {
        let i = question as usize;
        let q = self.questions.get(i)?;
        project(*q, question, awards, |first| {
            self.eligible_prefix[i + 1] - self.eligible_prefix[first as usize]
        })
    }
}

/// A bounded database projection needs only the four most recent eligible
/// question indices (including the current question when eligible).
/// Four distinguishes a spent three-question award from a live one.
pub fn at_recent(q: Question, question: u32, awards: &[Applied], recent: &[u32]) -> Option<Penalty> {
    project(q, question, awards, |first| {
        recent.iter().filter(|&&i| first <= i && i <= question).count()
    })
}

fn project(q: Question, question: u32, awards: &[Applied], eligible_since: impl Fn(u32) -> usize) -> Option<Penalty> {
        let i = question as usize;
        let (chosen, elapsed) = awards
            .iter()
            .filter_map(|a| {
                let first = a.first_question as usize;
                if first > i {
                    return None;
                }
                let elapsed = match a.kind {
                    Kind::TimeFog => i - first + 1,
                    Kind::BlindZone { .. } => {
                        q.eligible_option_count?;
                        eligible_since(a.first_question)
                    }
                };
                (1..=3).contains(&elapsed).then_some((a, elapsed))
            })
            .max_by_key(|(a, _)| a.card_position)?;
        let remaining = (4 - elapsed) as u8;
        Some(match chosen.kind {
            Kind::TimeFog => {
                let available = i128::from(q.duration_micros) - i128::from(q.flag_memory_micros);
                Penalty::TimeFog {
                    cut_quarter_micros: available.max(0) as u64,
                    remaining,
                }
            }
            Kind::BlindZone { seed } => Penalty::BlindZone {
                allowed_indices: blind_pair(seed, question, q.eligible_option_count?),
                remaining,
            },
        })
}

#[cfg(test)]
mod bounded_projection {
    use super::*;

    #[test]
    fn four_recent_indices_match_full_prefix_for_overlaps_and_expiry() {
        let deck: Vec<_> = (0..80).map(|i| Question::from_fields(
            Some(if i % 5 < 2 {"text"} else {"single"}), Some(4),
            Some(31_000_000), None)).collect();
        let full=QuizPenalties::new(&deck);
        for question in 0..deck.len() as u32 {
            let recent:Vec<_>=(0..=question).rev().filter(|&i|deck[i as usize].eligible_option_count.is_some()).take(4).collect();
            for first in 0..80 {
                let awards=[
                    Applied{card_position:1,first_question:first,kind:Kind::BlindZone{seed:123}},
                    Applied{card_position:2,first_question:first.saturating_add(2),kind:Kind::TimeFog},
                    Applied{card_position:3,first_question:first.saturating_add(4),kind:Kind::BlindZone{seed:456}},
                ];
                assert_eq!(at_recent(deck[question as usize],question,&awards,&recent),full.at(question,&awards));
            }
        }
    }
}

fn blind_pair(seed: u128, question: u32, options: u32) -> [u32; 2] {
    // MD5 is compatibility with PostgreSQL's stable ordering for an existing
    // private seed, NOT a random-byte generator or a security primitive here.
    let prefix = format!(
        "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}:{question}:",
        (seed >> 96) as u32,
        (seed >> 80) as u16,
        (seed >> 64) as u16,
        (seed >> 48) as u16,
        seed & 0xffff_ffff_ffff
    );
    let mut preimage = md5::Context::new();
    preimage.consume(prefix);
    let mut first = ([u8::MAX; 16], u32::MAX);
    let mut second = first;
    for i in 0..options {
        let mut digits = [b'0'; 10];
        let mut start = digits.len();
        let mut value = i;
        loop {
            start -= 1;
            digits[start] = b'0' + (value % 10) as u8;
            value /= 10;
            if value == 0 {
                break;
            }
        }
        let mut digest = preimage.clone();
        digest.consume(&digits[start..]);
        let key = (digest.finalize().0, i);
        if key < first {
            second = first;
            first = key;
        } else if key < second {
            second = key;
        }
    }
    [first.1.min(second.1), first.1.max(second.1)]
}

#[derive(Debug)]
pub enum DrawError {
    Entropy(getrandom::Error),
    RejectionLimit,
}

/// Secret result: do not serialize into a pre-result response.
pub struct RouletteDraw {
    slots: [u8; 8],
    len: usize,
}
impl RouletteDraw {
    pub fn blocked_slots(&self) -> &[u8] {
        &self.slots[..self.len]
    }
}

/// A native secure draw. Generate once inside the authoritative round creation
/// path, retain the same draw on retry, and persist it before exposing the round.
pub fn draw_roulette() -> Result<RouletteDraw, DrawError> {
    draw_with(getrandom::fill)
}

fn draw_with(
    mut fill: impl FnMut(&mut [u8]) -> Result<(), getrandom::Error>,
) -> Result<RouletteDraw, DrawError> {
    let mut buffer = [0; 32];
    let mut cursor = buffer.len();
    let mut refills_left = 64;
    let mut below = |bound: u8| -> Result<u8, DrawError> {
        let limit = 256 - 256 % u16::from(bound);
        loop {
            if cursor == buffer.len() {
                if refills_left == 0 {
                    return Err(DrawError::RejectionLimit);
                }
                refills_left -= 1;
                fill(&mut buffer).map_err(DrawError::Entropy)?;
                cursor = 0;
            }
            let byte = buffer[cursor];
            cursor += 1;
            if u16::from(byte) < limit {
                return Ok(byte % bound);
            }
        }
    };
    let len = usize::from(below(7)?) + 1;
    let mut slots = [1, 2, 3, 4, 5, 6, 7, 8];
    // Partial Fisher-Yates: every sorted subset of a given size is equally likely.
    for i in 0..len {
        let j = i + usize::from(below((slots.len() - i) as u8)?);
        slots.swap(i, j);
    }
    slots[..len].sort_unstable();
    Ok(RouletteDraw { slots, len })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sampler_rejects_biased_tail_and_uses_unbiased_cardinality() {
        let mut counts = [0; 7];
        for byte in 0..252 {
            let draw = draw_with(|buf| {
                buf.fill(0);
                buf[0] = 255;
                buf[1] = byte;
                Ok(())
            })
            .unwrap();
            counts[draw.blocked_slots().len() - 1] += 1;
        }
        assert_eq!(counts, [36; 7]);
        assert!(matches!(
            draw_with(|buf| {
                buf.fill(255);
                Ok(())
            }),
            Err(DrawError::RejectionLimit)
        ));
    }
}

#[cfg(test)]
mod subset_contract {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn all_roulette_subsets_of_each_size_have_equal_multiplicity() {
        fn visit(len: usize, at: usize, bytes: &mut [u8; 8], seen: &mut BTreeMap<u16, usize>) {
            if at == len {
                let draw = draw_with(|buf| {
                    buf.fill(0);
                    buf[..=len].copy_from_slice(&bytes[..=len]);
                    Ok(())
                })
                .unwrap();
                let mask = draw
                    .blocked_slots()
                    .iter()
                    .fold(0u16, |m, d| m | (1 << (d - 1)));
                *seen.entry(mask).or_default() += 1;
            } else {
                for d in 0..(8 - at) as u8 {
                    bytes[at + 1] = d;
                    visit(len, at + 1, bytes, seen);
                }
            }
        }
        for (len, combinations) in [8, 28, 56, 70, 56, 28, 8].into_iter().enumerate() {
            let len = len + 1;
            let mut seen = BTreeMap::new();
            let mut bytes = [0; 8];
            bytes[0] = len as u8 - 1;
            visit(len, 0, &mut bytes, &mut seen);
            assert_eq!(seen.len(), combinations);
            assert!(seen.values().all(|n| *n == (1..=len).product::<usize>()));
        }
    }
}
