//! Browser-safe measurement state. No audio capture, identities, network or
//! authority. Numeric schedule comes from the existing public round snapshot.
use crate::personal;

const FRAME:f64=200.0;
const CALIBRATION:usize=15;
const MAX_SLOTS:usize=15;
// Match the original JavaScript 10 ** (3 / 10), including the threshold edge.
const QUIET_RATIO:f64=1.9952623149688795;

#[derive(Clone,Copy,Debug)]
pub struct Window{pub start:f64,pub end:f64,pub expected:u32}
#[derive(Default)]
struct Total{bins:[u64;10],quiet:u32,observed:u32,invalid:bool}
pub struct Capture{
    calibration:f64,measurement:f64,windows:Vec<Window>,totals:Vec<Total>,
    samples:[Option<f64>;CALIBRATION],baseline:Option<f64>,frozen:bool,
    last_window:usize,
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum Diagnostic{Interrupted,NoBaseline,Insufficient,Ready}
impl Capture{
    pub fn new(calibration:f64,measurement:f64,windows:Vec<Window>)->Option<Self>{
        let safe=|v:f64|v.is_finite()&&v.fract()==0.0&&v.abs()<=9_007_199_254_740_991.0;
        if !safe(calibration)||!safe(measurement)||measurement-calibration!=3000.0||windows.len()>MAX_SLOTS{return None}
        let mut next=measurement;
        for w in &windows{
            if !safe(w.start)||!safe(w.end)||w.start!=next||!(25..=600).contains(&w.expected)
                ||w.end-w.start!=f64::from(w.expected)*FRAME{return None}
            next=w.end+2000.0;
        }
        let totals=(0..windows.len()).map(|_|Total::default()).collect();
        Some(Self{calibration,measurement,windows,totals,samples:[None;CALIBRATION],baseline:None,frozen:false,last_window:0})
    }
    /// None for a non-counted frame; Some(loud) for exactly one counted bin.
    pub fn add(&mut self,power:f64,peak:f64,now:f64)->Option<bool>{
        if !power.is_finite()||!peak.is_finite()||!now.is_finite()||power<0.0||peak<0.0{return None}
        let mid=now-FRAME/2.0;
        if mid>=self.calibration&&mid<self.measurement&&!self.frozen{
            if peak>0.0&&peak<0.97&&power>1e-10{
                let i=((mid-self.calibration)/FRAME).floor() as usize;
                if let Some(slot)=self.samples.get_mut(i){*slot=Some(power)}
            }
            return None
        }
        if mid<self.measurement{return None}
        if !self.frozen{
            let samples:Vec<_>=self.samples.iter().flatten().copied().collect();
            self.baseline=crate::calibrate(&samples).map(|(base,_)|base);
            self.samples.fill(None);self.frozen=true;
        }
        let base=self.baseline?;
        // Most frames stay inside the same window. The hint is never an
        // authority: gaps, jumps and backwards clock corrections still use
        // the original complete search and the same half-open boundaries.
        let i=if self.windows.get(self.last_window).is_some_and(|w|mid>=w.start&&mid<w.end){
            self.last_window
        }else{
            let i=self.windows.iter().position(|w|mid>=w.start&&mid<w.end)?;
            self.last_window=i;i
        };
        let window=self.windows[i];let total=&mut self.totals[i];
        let bin=((mid-window.start)/FRAME).floor() as usize;
        if total.invalid||bin>=window.expected as usize{return None}
        let bit=1u64<<(bin%64);let word=&mut total.bins[bin/64];
        if *word&bit!=0{return None}
        *word|=bit;total.observed+=1;
        let loud=peak>=0.97||power>base*QUIET_RATIO;
        if !loud{total.quiet+=1}
        Some(loud)
    }
    pub fn baseline(&self)->Option<f64>{self.baseline}
    pub fn snapshot(&self,index:usize)->Option<(u32,u32)>{
        let t=self.totals.get(index)?;let w=self.windows.get(index)?;
        if t.invalid{return None}
        personal(f64::from(t.quiet),f64::from(t.observed),f64::from(w.expected))?;
        Some((t.quiet,t.observed))
    }
    pub fn diagnostic(&self,index:usize)->(Diagnostic,u32){
        let Some(t)=self.totals.get(index)else{return (Diagnostic::Interrupted,0)};
        if t.invalid{return (Diagnostic::Interrupted,t.observed)}
        let status=if self.baseline.is_none(){Diagnostic::NoBaseline}
            else if t.observed*10<self.windows[index].expected*9{Diagnostic::Insufficient}
            else{Diagnostic::Ready};
        (status,t.observed)
    }
    pub fn invalidate(&mut self,now:f64){
        if now<self.measurement{self.samples.fill(None);self.baseline=None;self.frozen=true;}
        for (w,t) in self.windows.iter().zip(&mut self.totals){if now<w.end{t.invalid=true}}
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn fixture()->Capture{Capture::new(17000.0,20000.0,vec![Window{start:20000.0,end:25000.0,expected:25},Window{start:27000.0,end:32000.0,expected:25}]).unwrap()}
    #[test]
    fn bins_threshold_and_invalidated_future_slot(){
        let mut c=fixture();
        for i in 0..15{assert_eq!(c.add(0.0001,0.04,17200.0+200.0*f64::from(i)),None);}
        for i in 0..25{
            let now=20200.0+200.0*f64::from(i);
            let p=if i<20{0.0001*QUIET_RATIO}else{0.0004};
            assert_eq!(c.add(p,0.04,now),Some(i>=20));
            assert_eq!(c.add(0.0,0.0,now),None);
        }
        assert_eq!(c.snapshot(0),Some((20,25)));
        assert_eq!(c.diagnostic(0),(Diagnostic::Ready,25));
        c.invalidate(26000.0);
        for i in 0..25{assert_eq!(c.add(0.0001,0.04,27200.0+200.0*f64::from(i)),None);}
        assert_eq!(c.snapshot(1),None);
        assert_eq!(c.diagnostic(1).0,Diagnostic::Interrupted);
        assert_eq!(c.snapshot(0),Some((20,25)));
    }
    #[test]
    fn window_hint_preserves_backwards_jumps_gaps_and_invalidation(){
        let mut c=fixture();
        for i in 0..15{c.add(0.0001,0.04,17200.0+200.0*f64::from(i));}
        assert_eq!(c.add(0.0001,0.04,27200.0),Some(false));
        assert_eq!(c.add(0.0004,0.04,20200.0),Some(true));
        assert_eq!(c.add(0.0001,0.04,27200.0),None);
        assert_eq!(c.add(0.0001,0.04,25100.0),None);
        assert_eq!(c.add(0.0001,0.04,27099.0),None);
        assert_eq!(c.add(0.0001,0.04,27000.0),None);
        // At exactly the second window's start midpoint this is the same bin.
        assert_eq!(c.add(0.0001,0.04,27100.0),None);
        assert_eq!(c.add(f64::NAN,0.04,20400.0),None);
        assert_eq!(c.add(0.0001,-0.04,20400.0),None);
        assert_eq!(c.add(0.0001,0.04,20400.0),Some(false));
        assert_eq!(c.diagnostic(0),(Diagnostic::Insufficient,2));
        assert_eq!(c.diagnostic(1),(Diagnostic::Insufficient,1));
        c.invalidate(26000.0);
        assert_eq!(c.add(0.0001,0.04,27400.0),None);
        assert_eq!(c.add(0.0001,0.04,20600.0),Some(false));
        c.invalidate(19000.0);
        assert_eq!(c.baseline(),None);
        assert_eq!(c.add(0.0001,0.04,20800.0),None);
        assert_eq!(c.diagnostic(0).0,Diagnostic::Interrupted);
    }
    #[test]
    fn blank_or_interrupted_calibration_never_scores(){
        let mut c=fixture();
        for i in 0..15{c.add(0.0,0.0,17200.0+200.0*f64::from(i));}
        assert_eq!(c.add(0.0,0.0,20200.0),None);
        assert_eq!(c.diagnostic(0),(Diagnostic::NoBaseline,0));
        let mut c=fixture();c.invalidate(18000.0);
        assert_eq!(c.snapshot(0),None);
        assert_eq!(c.diagnostic(0).0,Diagnostic::Interrupted);
    }
}
