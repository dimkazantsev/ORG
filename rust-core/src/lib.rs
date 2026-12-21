//! Pure game logic. Browser permissions, DOM, network and authority remain outside this crate.
#![deny(unsafe_code)]
use std::collections::{HashMap, HashSet};

pub const FRAME_MS: u32 = 200;

// Public client snapshot reconciliation. IDs and generation equality are
// checked exactly by JS; the server remains the sole answer authority.
// bit 0 = new question generation; bit 1 = rewind/countdown; bit 2 = ACK
// belongs to this question (caller must independently verify full scope).
pub fn room_reconcile_flags(same_room:bool,same_index:bool,generation_changed:bool,
                            old_phase:u32,new_phase:u32,old_index:f64,new_index:f64,
                            ack_matches:bool)->u32{
    let mut flags=0;
    if same_room&&same_index&&generation_changed&&old_phase==1&&new_phase==1{flags|=1;}
    if same_room&&(new_index<old_index||(new_phase==2&&old_phase!=2)){flags|=2;}
    if ack_matches&&new_phase==1{flags|=4;}
    flags
}
#[cfg(test)]
mod room_client_tests {
    use super::*;
    #[test]
    fn generation_rewind_and_ack_are_independent(){
        assert_eq!(room_reconcile_flags(true,true,true,1,1,2.0,2.0,true),5);
        assert_eq!(room_reconcile_flags(true,true,false,1,1,2.0,2.0,true),4);
        assert_eq!(room_reconcile_flags(true,false,false,1,1,2.0,1.0,false),2);
        assert_eq!(room_reconcile_flags(true,false,false,1,2,f64::NAN,f64::NAN,true),2);
        assert_eq!(room_reconcile_flags(false,true,true,1,1,2.0,1.0,false),0);
        assert_eq!(room_reconcile_flags(true,true,false,2,2,2.0,2.0,false),0);
    }
}

// Client display ordering only. The server still owns symbols and submission.
// 0 reject, 1 accept, 2 accept while preserving the acknowledged submission.
pub fn secret_decision(old_phase:u32,new_phase:u32,previous:f64,incoming:f64,
                       old_index:f64,new_index:f64,submitted:bool,new_submitted:bool)->u32{
    if old_phase>4||new_phase>4{return 3} // unsupported, use legacy adapter
    if previous.is_finite()&&incoming.is_finite()&&incoming<previous{return 0}
    if new_phase<old_phase{return 0}
    if old_phase==2&&new_phase==2&&new_index<old_index{return 0}
    if submitted&&!new_submitted&&new_phase==3{return 2}
    1
}
#[cfg(test)]
mod secret_display_tests {
    use super::*;
    #[test]
    fn stale_states_and_acknowledgements(){
        assert_eq!(secret_decision(2,2,10.0,9.0,1.0,2.0,false,false),0);
        assert_eq!(secret_decision(3,2,10.0,11.0,0.0,2.0,true,false),0);
        assert_eq!(secret_decision(2,2,10.0,10.0,2.0,1.0,false,false),0);
        assert_eq!(secret_decision(2,2,f64::NAN,10.0,2.0,f64::NAN,false,false),1);
        assert_eq!(secret_decision(3,3,10.0,11.0,0.0,0.0,true,false),2);
        assert_eq!(secret_decision(3,4,10.0,11.0,0.0,0.0,true,false),1);
        assert_eq!(secret_decision(5,3,10.0,11.0,0.0,0.0,true,false),3);
    }
}

// Public TopoJSON geometry; preserve the original JS arithmetic order.
pub fn project_arc_chunk(points:&mut [f64],carry:&mut [f64;2],scale:[f64;2],translate:[f64;2]){
    for p in points.chunks_exact_mut(2){
        carry[0]+=p[0];carry[1]+=p[1];
        let lon=carry[0]*scale[0]+translate[0];
        let lat=carry[1]*scale[1]+translate[1];
        p[0]=(lon-19.5)*6.55;p[1]=(82.0-lat)*11.6;
    }
}
pub fn extend_geo_bounds(bounds:&mut [f64;4],points:&[f64]){
    for p in points.chunks_exact(2){
        // Coordinates were rounded by the browser's original toFixed before this call.
        bounds[0]=bounds[0].min(p[0]);bounds[1]=bounds[1].min(p[1]);
        bounds[2]=bounds[2].max(p[0]);bounds[3]=bounds[3].max(p[1]);
    }
}
#[cfg(test)]
mod public_geometry_tests {
    use super::*;
    #[test]
    fn chunks_keep_delta_carry_and_bounds(){
        let mut all=[1.0,2.0,3.0,-1.0,-2.0,8.0];
        let mut split=all;
        let scale=[0.02,0.03];let translate=[45.0,50.0];
        let mut carry=[0.0;2];project_arc_chunk(&mut all,&mut carry,scale,translate);
        assert_eq!(carry,[2.0,9.0]);
        let mut carry=[0.0;2];let (a,b)=split.split_at_mut(2);
        project_arc_chunk(a,&mut carry,scale,translate);
        project_arc_chunk(b,&mut carry,scale,translate);
        assert_eq!(all,split);
        let mut bounds=[f64::INFINITY,f64::INFINITY,f64::NEG_INFINITY,f64::NEG_INFINITY];
        extend_geo_bounds(&mut bounds,&[1.0,2.0,3.0,-1.0]);
        extend_geo_bounds(&mut bounds,&[-2.0,8.0]);
        assert_eq!(bounds,[-2.0,-1.0,3.0,8.0]);
    }
}

// Display-only rank bars. Scores and ordering remain server-owned.
// Input is the existing JS-normalized points array (Number(points) || 0).
pub fn rank_percentages(points:&mut [f64]){
    let max=points.iter().copied().fold(1.0_f64,|a,b|if a.is_nan()||b.is_nan(){f64::NAN}else{a.max(b)});
    for p in points{
        let value=100.0 * *p / max;
        *p=if value.is_nan(){f64::NAN}else{value.max(0.0)+0.0};
    }
}
#[cfg(test)]
mod rank_display_tests {
    use super::*;
    #[test]
    fn rank_bars_keep_server_order_and_clamp_negative_points(){
        let mut values=[-2.0,0.0,2.5,5.0,1.0,5.0];
        rank_percentages(&mut values);
        assert_eq!(values,[0.0,0.0,50.0,100.0,20.0,100.0]);
        let mut fractional=[0.5,0.25];rank_percentages(&mut fractional);
        assert_eq!(fractional,[50.0,25.0]);
        let mut inf=[f64::INFINITY,3.0];rank_percentages(&mut inf);
        assert!(inf[0].is_nan());assert_eq!(inf[1],0.0);
        rank_percentages(&mut []);
    }
}

// Public display arithmetic only: never authorizes an answer or transition.
// Match JS Math.max(0, end - now - offset), including NaN and positive zero.
pub fn countdown_ms(end:f64, now:f64, offset:f64)->f64 {
    let delta=end-now-offset;
    if delta.is_nan(){f64::NAN}else{delta.max(0.0)+0.0}
}
pub fn countdown_seconds(end:f64, now:f64, offset:f64)->f64 {
    (countdown_ms(end,now,offset)/1000.0).ceil()
}
#[cfg(test)]
mod client_clock_tests {
    use super::*;
    #[test]
    fn public_countdown_edges() {
        for (end,now,offset,ms,seconds) in [
            (2000.0,1000.0,0.0,1000.0,1.0),
            (2000.0,1000.0,-0.001,1000.001,2.0),
            (2000.0,2000.0,0.1,0.0,0.0),
            (0.0,-0.0,0.0,0.0,0.0),
            (1000.0,2000.0,-2000.0,1000.0,1.0),
            (f64::INFINITY,0.0,0.0,f64::INFINITY,f64::INFINITY),
            (f64::NEG_INFINITY,0.0,0.0,0.0,0.0),
        ] {
            assert_eq!(countdown_ms(end,now,offset),ms);
            assert_eq!(countdown_seconds(end,now,offset),seconds);
        }
        assert!(countdown_ms(f64::NAN,0.0,0.0).is_nan());
        assert!(countdown_seconds(f64::INFINITY,f64::INFINITY,0.0).is_nan());
        assert_eq!(countdown_ms(-0.0,0.0,0.0).to_bits(),0.0f64.to_bits());
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode { Devices, Hall }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase { Waiting, Rules, Permission, Calibration, Change, Measure, Settle, Results, Done }
#[derive(Debug, Clone, PartialEq)]
pub struct Slot {
    pub team: Option<String>, pub index: usize, pub start: f64, pub end: f64, pub expected: u32,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Schedule {
    pub start: f64, pub mode: Mode, pub permission: f64, pub calibration: f64,
    pub measurement: f64, pub slots: Vec<Slot>, pub settle: f64, pub results: f64, pub done: f64,
}

pub fn timeline(start: f64, mode: Mode, team_ids: &[&str], seconds: f64, server_settle: f64) -> Option<Schedule> {
    if !start.is_finite() { return None; }
    let seconds = if seconds.is_finite() { seconds.round().clamp(5.0, 120.0) } else { 20.0 };
    let duration = seconds * 1000.0;
    let permission = start + 10000.0;
    let calibration = permission + 7000.0;
    let measurement = calibration + 3000.0;
    let mut seen = HashSet::new();
    let teams: Vec<Option<&str>> = match mode {
        Mode::Devices => vec![None],
        Mode::Hall => team_ids.iter().copied().filter(|id| seen.insert(*id)).map(Some).collect(),
    };
    let slots: Vec<Slot> = teams.into_iter().enumerate().map(|(index, team)| {
        let start = measurement + index as f64 * (duration + 2000.0);
        Slot { team: team.map(str::to_owned), index, start, end: start + duration, expected: (duration / FRAME_MS as f64) as u32 }
    }).collect();
    let settle = slots.last().map_or(measurement, |slot| slot.end);
    let results = settle + if server_settle == 5000.0 { 5000.0 } else { 2000.0 };
    Some(Schedule { start, mode, permission, calibration, measurement, slots, settle, results, done: results + 8000.0 })
}

pub fn phase_at(s: &Schedule, now: f64) -> (Phase, f64, Option<usize>) {
    for (end, phase) in [(s.start, Phase::Waiting),(s.permission, Phase::Rules),
        (s.calibration, Phase::Permission),(s.measurement, Phase::Calibration)] {
        if now < end { return (phase, end, None); }
    }
    for slot in &s.slots {
        if now < slot.start { return (Phase::Change, slot.start, Some(slot.index)); }
        if now < slot.end { return (Phase::Measure, slot.end, Some(slot.index)); }
    }
    if now < s.results { (Phase::Settle, s.results, None) }
    else if now < s.done { (Phase::Results, s.done, None) }
    else { (Phase::Done, s.done, None) }
}

pub fn power(frame: &[f64]) -> f64 {
    if frame.is_empty() { return f64::NAN; }
    let (mut sum, mut squares) = (0.0, 0.0);
    for &x in frame {
        if !x.is_finite() { return f64::NAN; }
        sum += x; squares += x*x;
    }
    variance(sum, squares, frame.len())
}

fn variance(sum: f64, squares: f64, n: usize) -> f64 {
    let mean = sum / n as f64;
    let v = squares / n as f64 - mean * mean;
    if v.is_nan() { v } else { v.max(0.0) }
}

pub fn calibrate(frames: &[f64]) -> Option<(f64, f64)> {
    let mut valid: Vec<f64> = frames.iter().copied().filter(|x| x.is_finite() && *x > 1e-10 && *x < 0.25).collect();
    if valid.len() < 10 { return None; }
    let index = (0.4 * (valid.len()-1) as f64).round() as usize;
    // Only the requested percentile is needed; avoid sorting the entire sample.
    let (_, base, _) = valid.select_nth_unstable_by(index, f64::total_cmp);
    Some((*base, *base * 10_f64.powf(3.0/10.0)))
}

pub fn personal(quiet: f64, observed: f64, expected: f64) -> Option<f64> {
    let safe_integer = |x: f64| x.is_finite() && x.fract() == 0.0 && x.abs() <= 9007199254740991.0;
    if ![quiet, observed, expected].into_iter().all(safe_integer) || expected <= 0.0 || quiet < 0.0
        || quiet > observed || observed > expected || observed * 10.0 < expected * 9.0 { return None; }
    Some(quiet * 100.0 / expected)
}

#[derive(Debug, Clone, Copy)]
pub struct Team<'a> { pub id: &'a str, pub members: &'a [&'a str] }
#[derive(Debug, Clone, PartialEq)]
pub struct Standing {
    pub id: String, pub total: usize, pub measured: usize, pub score: Option<f64>, pub place: Option<usize>,
}
pub fn standings(teams: &[Team<'_>], scores: &[(&str, f64)]) -> Vec<Standing> {
    let scores: HashMap<_,_> = scores.iter().copied().collect();
    let mut rows: Vec<(usize, Standing)> = teams.iter().enumerate().map(|(order, team)| {
        let mut seen = HashSet::new();
        let (mut total, mut measured, mut sum) = (0, 0, 0.0);
        // Preserve the original member order for floating-point summation.
        for &member in team.members {
            if !seen.insert(member) { continue; }
            total += 1;
            if let Some(&v) = scores.get(member) {
                if v.is_finite() && (0.0..=100.0).contains(&v) { measured += 1; sum += v; }
            }
        }
        let score = if total > 0 && measured * 5 >= total * 4 {
            Some((10.0 * sum / measured as f64).round() / 10.0)
        } else { None };
        (order, Standing { id: team.id.to_owned(), total, measured, score, place: None })
    }).collect();
    rows.sort_by(|(a,x),(b,y)| y.score.unwrap_or(-1.0).total_cmp(&x.score.unwrap_or(-1.0)).then(a.cmp(b)));
    let mut prior = None;
    let mut place = None;
    rows.into_iter().enumerate().map(|(index,(_,mut row))| {
        if row.score != prior { place = row.score.map(|_| index+1); }
        prior = row.score; row.place = place; row
    }).collect()
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Sample { pub power: f64, pub peak: f64, pub end_offset: usize }
#[derive(Debug)]
pub struct Meter { capacity: usize, samples: usize, sum: f64, squares: f64, peak: f64 }
impl Meter {
    pub fn new(capacity: usize) -> Self { Self {capacity:capacity.max(1),samples:0,sum:0.0,squares:0.0,peak:0.0} }
    pub fn reset(&mut self) { self.samples=0; self.sum=0.0; self.squares=0.0; self.peak=0.0; }
    pub fn pending(&self) -> usize { self.samples }
    pub fn push(&mut self, input: &[f32], mut emit: impl FnMut(Sample)) {
        if input.is_empty() { self.reset(); return; }
        for (i,&sample) in input.iter().enumerate() {
            let x = f64::from(sample);
            self.samples += 1; self.sum += x; self.squares += x*x;
            self.peak = if x.is_nan() || self.peak.is_nan() { f64::NAN } else { self.peak.max(x.abs()) };
            if self.samples == self.capacity {
                emit(Sample { power: variance(self.sum,self.squares,self.samples), peak:self.peak, end_offset:i+1 });
                self.reset();
            }
        }
    }
}

pub mod client_noise;

// The exported symbol attributes require a lint exception; the ABI contains no unsafe blocks.
#[cfg(target_arch = "wasm32")]
#[allow(unsafe_code)]
mod wasm;

// Server-only answer keys must never be linked into the browser WASM module.
#[cfg(not(target_arch = "wasm32"))]
pub mod round;

#[cfg(not(target_arch = "wasm32"))]
pub mod minigame;

// Stored score effects and penalty activations remain server-only.
#[cfg(not(target_arch = "wasm32"))]
pub mod effects;

#[cfg(not(target_arch = "wasm32"))]
pub mod penalty;

#[cfg(not(target_arch = "wasm32"))]
pub mod geography;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
pub mod geo_pg_stand;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
pub mod geo_http_stand;

#[cfg(not(target_arch = "wasm32"))]
pub mod geo_phase;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
pub mod geo_phase_pg;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
pub mod geo_phase_worker;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
pub mod ordinary_clock;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
pub mod geo_stage_import;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
pub mod geo_phase_feed;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod ordinary_pg_stand;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod ordinary_view;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod student_identity;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod ordinary_control;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod ordinary_rewind;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
mod ordinary_results;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
mod secret_pg_stand;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
mod bonus_pg_stand;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod blitz_pg_stand;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
mod blitz_lifecycle;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod captain_pg_stand;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
mod captain_lifecycle;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
mod roulette_lifecycle;
#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod roulette_pg_stand;

#[cfg(not(target_arch = "wasm32"))]
pub mod noise_authority;
#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod noise_pg_stand;

#[cfg(all(not(target_arch = "wasm32"), feature = "pg-stand"))]
mod noise_lifecycle;

#[cfg(all(not(target_arch = "wasm32"), feature = "http-stand"))]
mod room_events;

// Test-binary-only paths to exercise the two actual native process entrypoints.
#[cfg(all(test,feature="render-storage"))]
extern crate self as qwiz_core;
#[cfg(all(test,feature="render-storage"))]
#[path="../examples/durable_owner_auth.rs"]
mod qa_render_auth;
#[cfg(all(test,feature="render-storage"))]
#[path="../examples/persistent_preview.rs"]
mod qa_render_game;
