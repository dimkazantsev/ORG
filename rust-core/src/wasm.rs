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
