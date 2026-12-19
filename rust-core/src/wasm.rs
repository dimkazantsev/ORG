//! Single-instance browser ABI. JavaScript writes input into fixed, bounded buffers
//! in linear memory between calls. No DOM, imports, network, or unsafe Rust.
use std::cell::RefCell;
use super::{Meter, Sample, calibrate, power, personal};
const FRAME_CAP: usize = 4096;
const BLOCK_CAP: usize = 128;
thread_local! {
    static FRAME: RefCell<[f64;FRAME_CAP]> = const { RefCell::new([0.0;FRAME_CAP]) };
    static BLOCK: RefCell<[f32;BLOCK_CAP]> = const { RefCell::new([0.0;BLOCK_CAP]) };
    static METER: RefCell<Meter> = RefCell::new(Meter::new(9600));
    static OUTPUT: RefCell<Sample> = RefCell::new(Sample::default());
}

#[no_mangle]
pub extern "C" fn qwiz_frame_ptr() -> usize { FRAME.with(|f| f.borrow_mut().as_mut_ptr() as usize) }
#[no_mangle]
pub extern "C" fn qwiz_power(len: usize) -> f64 {
    if len > FRAME_CAP { return f64::NAN; }
    FRAME.with(|f| power(&f.borrow()[..len]))
}
#[no_mangle]
pub extern "C" fn qwiz_calibrate(len: usize) -> f64 {
    if len > FRAME_CAP { return f64::NAN; }
    FRAME.with(|f| calibrate(&f.borrow()[..len]).map_or(f64::NAN, |(base,_)| base))
}
#[no_mangle]
pub extern "C" fn qwiz_personal(quiet: f64, observed: f64, expected: f64) -> f64 {
    personal(quiet, observed, expected).unwrap_or(f64::NAN)
}
#[no_mangle]
pub extern "C" fn qwiz_block_ptr() -> usize { BLOCK.with(|f| f.borrow_mut().as_mut_ptr() as usize) }
#[no_mangle]
pub extern "C" fn qwiz_meter_reset(capacity: usize) -> u32 {
    if !(BLOCK_CAP..=192000).contains(&capacity) { return 0; }
    METER.with(|m| *m.borrow_mut() = Meter::new(capacity));
    OUTPUT.with(|o| *o.borrow_mut() = Sample::default());
    1
}
#[no_mangle]
pub extern "C" fn qwiz_meter_push(len: usize) -> i32 {
    if len > BLOCK_CAP { return -1; }
    let mut output = None;
    BLOCK.with(|b| METER.with(|m| m.borrow_mut().push(&b.borrow()[..len], |s| output=Some(s))));
    if let Some(sample) = output {
        OUTPUT.with(|o| *o.borrow_mut() = sample);
        sample.end_offset as i32
    } else { 0 }
}
#[no_mangle]
pub extern "C" fn qwiz_meter_power() -> f64 { OUTPUT.with(|o| o.borrow().power) }
#[no_mangle]
pub extern "C" fn qwiz_meter_peak() -> f64 { OUTPUT.with(|o| o.borrow().peak) }

use crate::client_noise::{Capture,Window,Diagnostic};
thread_local! {
    static CAPTURE: RefCell<Option<Capture>> = const { RefCell::new(None) };
}
// The existing frame buffer holds three f64 values per window during init.
#[no_mangle]
pub extern "C" fn qwiz_capture_init(calibration:f64,measurement:f64,count:usize)->u32{
    let candidate=if count>15{None}else{
        FRAME.with(|f|{
            let f=f.borrow();
            let mut windows=Vec::with_capacity(count);
            for row in f[..count*3].chunks_exact(3){
                if !row[2].is_finite()||row[2].fract()!=0.0||!(25.0..=600.0).contains(&row[2]){return None}
                windows.push(Window{start:row[0],end:row[1],expected:row[2] as u32});
            }
            Capture::new(calibration,measurement,windows)
        })
    };
    let ok=candidate.is_some();
    CAPTURE.with(|c|*c.borrow_mut()=candidate);
    u32::from(ok)
}
#[no_mangle]
pub extern "C" fn qwiz_capture_add(power:f64,peak:f64,now:f64)->u32{
    CAPTURE.with(|c|match c.borrow_mut().as_mut().and_then(|c|c.add(power,peak,now)){
        Some(false)=>1,Some(true)=>2,None=>0
    })
}
#[no_mangle]
pub extern "C" fn qwiz_capture_base()->f64{
    CAPTURE.with(|c|c.borrow().as_ref().and_then(Capture::baseline).unwrap_or(f64::NAN))
}
#[no_mangle]
pub extern "C" fn qwiz_capture_snapshot(index:usize)->u32{
    CAPTURE.with(|c|c.borrow().as_ref().and_then(|c|c.snapshot(index))
        .map_or(u32::MAX,|(quiet,observed)|(observed<<10)|quiet))
}
#[no_mangle]
pub extern "C" fn qwiz_capture_diagnostic(index:usize)->u32{
    CAPTURE.with(|c|{
        let (status,observed)=c.borrow().as_ref().map_or((Diagnostic::Interrupted,0),|c|c.diagnostic(index));
        let status=match status{Diagnostic::Interrupted=>0,Diagnostic::NoBaseline=>1,Diagnostic::Insufficient=>2,Diagnostic::Ready=>3};
        (observed<<2)|status
    })
}
#[no_mangle]
pub extern "C" fn qwiz_capture_invalidate(now:f64){
    CAPTURE.with(|c|{if let Some(c)=c.borrow_mut().as_mut(){c.invalidate(now)}});
}


// A public schedule is independent of capture and has no server authority.
// The team identifiers remain in JS; Rust receives only their unique count.
use crate::{Mode,Phase,Schedule};
thread_local! {
    static CLOCK: RefCell<Option<Schedule>> = const { RefCell::new(None) };
}
#[no_mangle]
pub extern "C" fn qwiz_noise_clock_init(start:f64,mode:u32,teams:usize,seconds:f64,settle:f64)->u32{
    let ids=["0","1","2","3","4","5","6","7","8","9","10","11","12","13","14"];
    let candidate=if teams<=ids.len()&&mode<=1&&start.is_finite()&&start.fract()==0.0&&start.abs()<9_007_199_250_000_000.0{
        crate::timeline(start,if mode==0{Mode::Devices}else{Mode::Hall},&ids[..teams],seconds,settle)
    }else{None};
    if let Some(s)=candidate.as_ref(){
        FRAME.with(|f|{
            let mut f=f.borrow_mut();
            f[..6].copy_from_slice(&[s.permission,s.calibration,s.measurement,s.settle,s.results,s.done]);
            for slot in &s.slots{
                let i=6+slot.index*3;
                f[i..i+3].copy_from_slice(&[slot.start,slot.end,f64::from(slot.expected)]);
            }
        });
    }
    let ok=candidate.is_some();
    CLOCK.with(|c|*c.borrow_mut()=candidate);
    u32::from(ok)
}
// Low four bits: phase. Remaining bits: 0 for no slot, index+1 otherwise.
// End timestamp is returned in the first f64 of the shared frame buffer.
#[no_mangle]
pub extern "C" fn qwiz_noise_clock_phase(now:f64)->u32{
    CLOCK.with(|c|{
        let c=c.borrow();
        let Some(s)=c.as_ref()else{return u32::MAX};
        let (p,end,slot)=crate::phase_at(s,now);
        FRAME.with(|f|f.borrow_mut()[0]=end);
        let p=match p{Phase::Waiting=>0,Phase::Rules=>1,Phase::Permission=>2,Phase::Calibration=>3,
            Phase::Change=>4,Phase::Measure=>5,Phase::Settle=>6,Phase::Results=>7,Phase::Done=>8};
        p|((slot.map_or(0,|i|i+1) as u32)<<4)
    })
}

 // Stateless browser countdown, no access to server state or authority.
#[no_mangle]
pub extern "C" fn qwiz_countdown_ms(end:f64,now:f64,offset:f64)->f64{
    crate::countdown_ms(end,now,offset)
}
#[no_mangle]
pub extern "C" fn qwiz_countdown_seconds(end:f64,now:f64,offset:f64)->f64{
    crate::countdown_seconds(end,now,offset)
}

 // One bounded in-place call per visible leaderboard rather than one
 // JS/WASM crossing per team. Only public scores enter linear memory.
#[no_mangle]
pub extern "C" fn qwiz_rank_percentages(count:usize)->u32{
    if count>15{return 0}
    FRAME.with(|f|crate::rank_percentages(&mut f.borrow_mut()[..count]));
    1
}

 // Buffer layout: carry x/y then count pairs. Carries remain in the
 // first two slots, permitting arbitrarily long arcs in bounded chunks.
#[no_mangle]
pub extern "C" fn qwiz_geo_project(count:usize,sx:f64,sy:f64,tx:f64,ty:f64)->u32{
    if count>(FRAME_CAP-2)/2{return 0}
    FRAME.with(|f|{
        let mut f=f.borrow_mut();
        let mut carry=[f[0],f[1]];
        crate::project_arc_chunk(&mut f[2..2+count*2],&mut carry,[sx,sy],[tx,ty]);
        f[..2].copy_from_slice(&carry);
    });1
}
// Buffer layout: running bounds then count rounded coordinate pairs.
#[no_mangle]
pub extern "C" fn qwiz_geo_bounds(count:usize)->u32{
    if count>(FRAME_CAP-4)/2{return 0}
    FRAME.with(|f|{
        let mut f=f.borrow_mut();
        let mut bounds=[f[0],f[1],f[2],f[3]];
        crate::extend_geo_bounds(&mut bounds,&f[4..4+count*2]);
        f[..4].copy_from_slice(&bounds);
    });1
}

 // No state, no private answer data, no authorization at this boundary.
#[no_mangle]
pub extern "C" fn qwiz_secret_decision(old_phase:u32,new_phase:u32,previous:f64,incoming:f64,
                                       old_index:f64,new_index:f64,submitted:u32,new_submitted:u32)->u32{
    crate::secret_decision(old_phase,new_phase,previous,incoming,old_index,new_index,submitted!=0,new_submitted!=0)
}

#[no_mangle]
pub extern "C" fn qwiz_room_reconcile_flags(same_room:u32,same_index:u32,generation_changed:u32,
    old_phase:u32,new_phase:u32,old_index:f64,new_index:f64,ack_matches:u32)->u32{
    crate::room_reconcile_flags(same_room!=0,same_index!=0,generation_changed!=0,
        old_phase,new_phase,old_index,new_index,ack_matches!=0)
}
