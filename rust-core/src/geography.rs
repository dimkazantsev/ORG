//! Native geography contract for qwiz_geo_play. No RPC, authentication or writes.
use std::collections::{HashMap, HashSet};
mod restore;
mod state;
pub use restore::{RestoreError, RestoredDeck};
pub use state::{plan_step, Reveal, Run, Step, StepInput};

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Locate,
    Identify,
    Capital,
    Flag,
    Silhouette,
    Neighbour,
    Detective,
    District,
}
impl Mode {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "locate" => Self::Locate,
            "identify" => Self::Identify,
            "capital" => Self::Capital,
            "flag" => Self::Flag,
            "silhouette" => Self::Silhouette,
            "neighbour" => Self::Neighbour,
            "detective" => Self::Detective,
            "district" => Self::District,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy)]
pub struct Region<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub capital: &'a str,
    pub district: &'a str,
    pub kind: &'a str,
    pub flag: Option<&'a str>,
    pub neighbors: &'a [&'a str],
}

#[derive(Clone, Copy)]
pub struct History<'a> {
    pub region: &'a str,
    pub mode: Mode,
}
#[derive(Clone, Copy)]
pub struct PlanSeed {
    pub room: u128,
    pub player: u128,
    pub card_position: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum GeoError {
    InvalidCatalog,
    MissingModes,
    NoCandidates(Mode),
    InvalidRun,
    ScoreOverflow,
    EntropyUnavailable,
    RandomLimit,
    MissingLocateLabel,
}

pub struct TaskPlan<'a> {
    pub mode: Mode,
    pub region: &'a Region<'a>,
    pub answer_region: &'a Region<'a>,
    /// Private generation order: the correct choice is first. Never send to clients.
    pub options: Vec<&'a Region<'a>>,
}

pub struct Catalog<'a> {
    regions: &'a [Region<'a>],
    ids: HashMap<&'a str, usize>,
    capitals: Vec<usize>,
    districts: Vec<usize>,
}
fn uuid(seed: u128) -> String {
    format!(
        "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
        (seed >> 96) as u32,
        (seed >> 80) as u16,
        (seed >> 64) as u16,
        (seed >> 48) as u16,
        seed & 0xffff_ffff_ffff
    )
}
fn rank(id: &str, suffix: &str) -> [u8; 16] {
    let mut ctx = md5::Context::new();
    ctx.consume(id);
    ctx.consume(suffix);
    ctx.finalize().0
}

fn representatives<'a>(regions: &[Region<'a>], key: impl Fn(&Region<'a>) -> &'a str) -> Vec<usize> {
    let mut by_group = HashMap::new();
    for (i, r) in regions.iter().enumerate() {
        let kept: &mut usize = by_group.entry(key(r)).or_insert(i);
        if r.id < regions[*kept].id {
            *kept = i;
        }
    }
    by_group.into_values().collect()
}

impl<'a> Catalog<'a> {
    /// Canonical catalog region IDs are ASCII. Persisted missing/invalid references
    /// must fall back to the authoritative legacy decoder rather than guessing.
    pub fn new(regions: &'a [Region<'a>]) -> Result<Self, GeoError> {
        if regions.is_empty() {
            return Err(GeoError::InvalidCatalog);
        }
        let mut ids = HashMap::with_capacity(regions.len());
        for (i, r) in regions.iter().enumerate() {
            if r.id.is_empty() || !r.id.is_ascii() || ids.insert(r.id, i).is_some() {
                return Err(GeoError::InvalidCatalog);
            }
        }
        if regions
            .iter()
            .any(|r| r.neighbors.iter().any(|n| !ids.contains_key(n)))
        {
            return Err(GeoError::InvalidCatalog);
        }
        Ok(Self {
            regions,
            ids,
            capitals: representatives(regions, |r| r.capital),
            districts: representatives(regions, |r| r.district),
        })
    }

    /// Typed history must be for the same player in this room, and exclude the
    /// new run. Load existing runs before calling this function, never redraw.
    pub fn plan(
        &self,
        modes: &[Mode],
        count: Option<i32>,
        history: &[History<'_>],
        seed: PlanSeed,
    ) -> Result<Vec<TaskPlan<'a>>, GeoError> {
        if modes.is_empty() {
            return Err(GeoError::MissingModes);
        }
        let count = count.unwrap_or(15).clamp(1, 89) as usize;
        let mut usage = vec![[0usize; 9]; self.regions.len()];
        for h in history {
            if let Some(&i) = self.ids.get(h.region) {
                usage[i][h.mode as usize] += 1;
                usage[i][8] += 1;
            }
        }
        let room = uuid(seed.room);
        let player = uuid(seed.player);
        let mut tasks = Vec::with_capacity(count);
        for i in 1..=count {
            let mode = modes[(i - 1) % modes.len()];
            let suffix = format!(":{player}:{room}:{}:{i}", seed.card_position);
            let selected = self
                .regions
                .iter()
                .enumerate()
                .filter(|(_, r)| {
                    (mode != Mode::Flag || r.flag.is_some())
                        && (mode != Mode::Neighbour || !r.neighbors.is_empty())
                })
                .min_by_key(|&(k, r)| {
                    let uses = &usage[k];
                    (
                        uses[8] > 0,
                        uses[mode as usize],
                        uses[8],
                        rank(r.id, &suffix),
                        r.id,
                    )
                })
                .map(|(k, _)| k)
                .ok_or(GeoError::NoCandidates(mode))?;
            let region = &self.regions[selected];
            let answer = if mode == Mode::Neighbour {
                region.neighbors[(i + player.len()) % region.neighbors.len()]
            } else {
                region.id
            };
            let answer_region = &self.regions[self.ids[answer]];
            let suffix = format!(":{player}:{i}");
            let mut best = [None; 3];
            let mut consider = |k: usize| {
                let r = &self.regions[k];
                let allowed = match mode {
                    Mode::Capital => r.capital != region.capital,
                    Mode::District => r.district != region.district,
                    Mode::Neighbour => r.id != answer && !region.neighbors.contains(&r.id),
                    _ => r.id != answer,
                };
                if allowed {
                    let key = (rank(r.id, &suffix), r.id, k);
                    for pos in 0..best.len() {
                        if best[pos].is_none_or(|old| key < old) {
                            for j in (pos + 1..best.len()).rev() {
                                best[j] = best[j - 1];
                            }
                            best[pos] = Some(key);
                            break;
                        }
                    }
                }
            };
            match mode {
                Mode::Capital => self.capitals.iter().copied().for_each(&mut consider),
                Mode::District => self.districts.iter().copied().for_each(&mut consider),
                _ => (0..self.regions.len()).for_each(&mut consider),
            }
            let mut options = Vec::with_capacity(4);
            options.push(answer_region);
            options.extend(best.into_iter().flatten().map(|(_, _, k)| &self.regions[k]));
            tasks.push(TaskPlan {
                mode,
                region,
                answer_region,
                options,
            });
            usage[selected][mode as usize] += 1;
            usage[selected][8] += 1;
        }
        Ok(tasks)
    }

    pub fn seal(&self, plans: &[TaskPlan<'a>]) -> Result<Vec<Task<'a>>, GeoError> {
        let mut random = Entropy::new();
        let mut seen = HashSet::new();
        plans
            .iter()
            .map(|p| seal(p, &mut random, &mut seen))
            .collect()
    }
}

pub struct OptionView<'a> {
    pub id: String,
    pub text: &'a str,
}
pub struct Task<'a> {
    mode: Mode,
    region: &'a Region<'a>,
    answer_region: &'a Region<'a>,
    answer: String,
    options: Vec<OptionView<'a>>,
}
pub struct PublicQuestion<'a> {
    pub mode: Mode,
    pub region: Option<&'a str>,
    pub name: Option<&'a str>,
    pub capital: Option<&'a str>,
    pub district: Option<&'a str>,
    pub kind: Option<&'a str>,
    pub flag: Option<&'a str>,
    pub options: Option<&'a [OptionView<'a>]>,
}
pub struct StoredTask<'a> {
    pub region_id: &'a str,
    pub answer_region_id: &'a str,
    pub answer: &'a str,
    pub mode: Mode,
    pub options: &'a [OptionView<'a>],
}
impl Task<'_> {
    /// Storage/authority only. Never serialize this into a game snapshot.
    pub fn stored(&self) -> StoredTask<'_> {
        StoredTask {
            region_id: self.region.id,
            answer_region_id: self.answer_region.id,
            answer: &self.answer,
            mode: self.mode,
            options: &self.options,
        }
    }
    /// The adapter must omit unavailable fields rather than emit answer data.
    pub fn public_question(&self) -> PublicQuestion<'_> {
        let r = self.region;
        let mode = self.mode;
        PublicQuestion {
            mode,
            region: matches!(mode, Mode::Identify | Mode::Silhouette).then_some(r.id),
            name: (!matches!(
                mode,
                Mode::Identify | Mode::Silhouette | Mode::Flag | Mode::Detective
            ))
            .then_some(r.name),
            capital: (mode == Mode::Detective).then_some(r.capital),
            district: (mode == Mode::Detective).then_some(r.district),
            kind: (mode == Mode::Detective).then_some(r.kind),
            flag: if mode == Mode::Flag { r.flag } else { None },
            options: (mode != Mode::Locate).then_some(&self.options),
        }
    }
}

fn label<'a>(mode: Mode, r: &Region<'a>) -> &'a str {
    match mode {
        Mode::Capital => r.capital,
        Mode::District => r.district,
        _ => r.name,
    }
}
struct Entropy {
    bytes: [u8; 128],
    at: usize,
}
impl Entropy {
    fn new() -> Self {
        Self {
            bytes: [0; 128],
            at: 128,
        }
    }
    fn get(&mut self) -> Result<u8, GeoError> {
        if self.at == self.bytes.len() {
            getrandom::fill(&mut self.bytes).map_err(|_| GeoError::EntropyUnavailable)?;
            self.at = 0;
        }
        let b = self.bytes[self.at];
        self.at += 1;
        Ok(b)
    }
    fn below(&mut self, n: u8) -> Result<usize, GeoError> {
        let limit = 256 - 256 % u16::from(n);
        for _ in 0..1024 {
            let b = self.get()?;
            if u16::from(b) < limit {
                return Ok(usize::from(b % n));
            }
        }
        Err(GeoError::RandomLimit)
    }
    fn token(&mut self) -> Result<u128, GeoError> {
        let mut out = [0; 16];
        for b in &mut out {
            *b = self.get()?;
        }
        Ok(u128::from_be_bytes(out))
    }
}
fn seal<'a>(
    p: &TaskPlan<'a>,
    random: &mut Entropy,
    seen: &mut HashSet<u128>,
) -> Result<Task<'a>, GeoError> {
    let mut options = Vec::with_capacity(p.options.len());
    let mut answer = None;
    if p.options.is_empty() || p.options.len() > 4 {
        return Err(GeoError::InvalidCatalog);
    }
    for region in &p.options {
        let id = if p.mode == Mode::Locate {
            region.id.to_owned()
        } else {
            let mut fresh = None;
            for _ in 0..32 {
                let token = random.token()?;
                if seen.insert(token) {
                    fresh = Some(token);
                    break;
                }
            }
            format!("{:032x}", fresh.ok_or(GeoError::RandomLimit)?)
        };
        if region.id == p.answer_region.id {
            answer = Some(id.clone());
        }
        options.push(OptionView {
            id,
            text: label(p.mode, region),
        });
    }
    for i in (1..options.len()).rev() {
        let j = random.below((i + 1) as u8)?;
        options.swap(i, j);
    }
    Ok(Task {
        mode: p.mode,
        region: p.region,
        answer_region: p.answer_region,
        answer: answer.ok_or(GeoError::InvalidCatalog)?,
        options,
    })
}
