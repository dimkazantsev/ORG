//! Server-side, typed scoring contract extracted from public.qwiz_submit_answer.
//! Do not expose keys to clients. Authentication, SQL JSON validation/normalization,
//! locking, and durable writes remain the responsibility of the server adapter.
use std::cmp::Ordering;

const SCALE: i128 = 1_000_000_000_000_000_000;
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Decimal(i128);
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GradeError { WrongType, InvalidIndex, InvalidCount, FrozenOption, EmptyText, InvalidNumber, InvalidCoordinate, NeedsSqlNumeric }
impl Decimal {
    pub fn parse(text: &str) -> Result<Self, GradeError> {
        let (negative, text) = match text.strip_prefix('-') { Some(s)=>(true,s),None=>(false,text) };
        let mut parts = text.split(['.', ',']);
        let whole = parts.next().unwrap_or("");
        let fraction = parts.next();
        if whole.is_empty() || !whole.bytes().all(|b| b.is_ascii_digit()) || parts.next().is_some()
            || fraction.is_some_and(|s|s.is_empty()||!s.bytes().all(|b|b.is_ascii_digit())) {
            return Err(GradeError::InvalidNumber);
        }
        let frac=fraction.unwrap_or("").trim_end_matches('0');
        if frac.len()>18 { return Err(GradeError::NeedsSqlNumeric); }
        let whole=whole.trim_start_matches('0');
        let w=if whole.is_empty(){0}else{whole.parse::<i128>().map_err(|_|GradeError::NeedsSqlNumeric)?};
        let f=if frac.is_empty(){0}else{frac.parse::<i128>().map_err(|_|GradeError::NeedsSqlNumeric)?*10_i128.pow((18-frac.len()) as u32)};
        let v=w.checked_mul(SCALE).and_then(|w|w.checked_add(f)).ok_or(GradeError::NeedsSqlNumeric)?;
        Ok(Self(if negative{-v}else{v}))
    }
    fn int(n:i128)->Self { Self(n*SCALE) }
    fn distance(self, other:Self)->u128 { self.0.abs_diff(other.0) }
}

// Full unsigned 256-bit square/add for exact fixed-point hotspot boundaries.
// Big-endian comparison is performed explicitly; no floating-point tolerance.
#[derive(Clone,Copy)]
struct Wide([u64;4]);
impl Wide {
    fn add_word(&mut self,mut i:usize,mut word:u64)->bool {
        while word!=0 && i<4 {
            let (next,carry)=self.0[i].overflowing_add(word);
            self.0[i]=next;word=u64::from(carry);i+=1;
        }
        word==0
    }
    fn square(x:u128)->Self {
        let a=[x as u64,(x>>64) as u64];
        let mut result=Self([0;4]);
        for i in 0..2 { for j in 0..2 {
            let p=u128::from(a[i])*u128::from(a[j]);
            let lo=result.add_word(i+j,p as u64);
            let hi=result.add_word(i+j+1,(p>>64) as u64);
            debug_assert!(lo&&hi);
        }}
        result
    }
    fn add(mut self,other:Self)->Option<Self> {
        for (i,w) in other.0.into_iter().enumerate() { if !self.add_word(i,w){return None;} }
        Some(self)
    }
    fn le(self,other:Self)->bool {
        for i in (0..4).rev(){match self.0[i].cmp(&other.0[i]){Ordering::Less=>return true,Ordering::Greater=>return false,_=>{}}}
        true
    }
}

/// Text and ordered values are already normalized by the trusted SQL adapter.
/// Raw JSON, locale-dependent normalization and unsupported NUMERIC precision
/// must never be silently accepted by this module.
#[derive(Debug, Clone, Copy)]
pub enum Key<'a> {
    Choice{count:u32,correct:Option<u32>,poll:bool},
    Multi{count:u32,correct:&'a [u32]},
    Ordered{expected:&'a [&'a str]},
    Text{expected:&'a str,alternatives:&'a [&'a str]},
    Numeric{target:Decimal,tolerance:Decimal},
    Hotspot{x:Decimal,y:Decimal,radius:Decimal},
}
#[derive(Debug, Clone, Copy)]
pub enum Answer<'a> { Choice(u32),Multi(&'a [u32]),Ordered(&'a [&'a str]),Text(&'a str),Numeric(Decimal),Hotspot(Decimal,Decimal) }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Verdict { pub correct:bool,pub points:u32,pub choice:u32 }

pub fn grade(key:&Key<'_>, answer:Answer<'_>, allowed:Option<&[u32]>)->Result<Verdict,GradeError>{
    let permitted=|i|allowed.is_none_or(|a|a.contains(&i));
    let (correct,choice)=match (*key,answer) {
        (Key::Choice{count,correct,poll},Answer::Choice(i))=>{
            if i>=count{return Err(GradeError::InvalidIndex)}
            if !permitted(i){return Err(GradeError::FrozenOption)}
            (!poll&&correct==Some(i),i)
        }
        (Key::Multi{count,correct},Answer::Multi(indices))=>{
            if indices.is_empty()||indices.len()>6{return Err(GradeError::InvalidCount)}
            if indices.iter().any(|&i|i>=count){return Err(GradeError::InvalidIndex)}
            if indices.iter().any(|&i|!permitted(i)){return Err(GradeError::FrozenOption)}
            // The supplied array is bounded at six; set comparison is allocation-free.
            (indices.iter().all(|i|correct.contains(i))&&correct.iter().all(|i|indices.contains(i)),0)
        }
        (Key::Ordered{expected},Answer::Ordered(items))=>{
            if items.len()!=expected.len(){return Err(GradeError::InvalidCount)}
            (items==expected,0)
        }
        (Key::Text{expected,alternatives},Answer::Text(value))=>{
            if value.is_empty(){return Err(GradeError::EmptyText)}
            (value==expected||alternatives.contains(&value),0)
        }
        (Key::Numeric{target,tolerance},Answer::Numeric(actual))=>{
            let tolerance=tolerance.0.clamp(0,Decimal::int(1_000_000).0) as u128;
            (actual.distance(target)<=tolerance,0)
        }
        (Key::Hotspot{x,y,radius},Answer::Hotspot(a,b))=>{
            if a<Decimal::int(0)||a>Decimal::int(100)||b<Decimal::int(0)||b>Decimal::int(100){return Err(GradeError::InvalidCoordinate)}
            let sum=Wide::square(a.distance(x)).add(Wide::square(b.distance(y)));
            (sum.is_some_and(|sum|sum.le(Wide::square(radius.0.unsigned_abs()))),0)
        }
        _=>return Err(GradeError::WrongType),
    };
    Ok(Verdict{correct,points:if correct{10}else{0},choice})
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase { Question, Other }
#[derive(Debug, Clone, Copy)]
pub struct Participant { pub eligible:bool,pub answered:bool,pub cut_seconds:u32 }
#[derive(Debug, Clone, Copy)]
pub struct RoundGate<'a> {
    pub phase:Phase,pub paused:bool,pub index:i32,pub generation:&'a str,
    pub ends_at_ms:Option<i64>,pub cinema_wait_until_ms:Option<i64>,pub flag_unlock_ms:Option<i64>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubmissionError { Closed,StaleQuestion,Ineligible,FlagLocked,TimeFog,Duplicate }
impl RoundGate<'_> {
    /// Called only after trusted identity/membership resolution. Both generation
    /// fields must be validated together by the wire decoder; None is legacy.
    pub fn check(&self,p:Participant,now:i64,expected:Option<(i32,&str)>)->Result<(),SubmissionError>{
        let open=match self.ends_at_ms{Some(end)=>now<end,None=>self.cinema_wait_until_ms.is_some_and(|end|now<end)};
        if self.phase!=Phase::Question||self.paused||!open{return Err(SubmissionError::Closed)}
        if expected.is_some_and(|(index,generation)|index!=self.index||generation!=self.generation){return Err(SubmissionError::StaleQuestion)}
        if !p.eligible{return Err(SubmissionError::Ineligible)}
        if self.flag_unlock_ms.is_some_and(|end|now<end){return Err(SubmissionError::FlagLocked)}
        if p.cut_seconds>0&&self.ends_at_ms.is_some_and(|end|now>=end.saturating_sub(i64::from(p.cut_seconds)*1000)){return Err(SubmissionError::TimeFog)}
        if p.answered{return Err(SubmissionError::Duplicate)}
        Ok(())
    }
}

#[derive(Default,Clone,Copy)]
struct Slot { eligible:bool,answered:bool,deadline:Option<i64> }
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum ProgressError { TooManyPlayers,UnknownPlayer }
/// In-memory projection of a trusted room generation. A future server adapter
/// must rebuild it from authoritative rows after reconnect/rollback.
pub struct RoundProgress {
    slots:Vec<Slot>,eligible:usize,answered:usize,pending:usize,untimed:usize,
    ends_at:Option<i64>,paused:bool,
}
impl RoundProgress {
    pub fn new(size:usize,ends_at:Option<i64>)->Result<Self,ProgressError>{
        if size>10000{return Err(ProgressError::TooManyPlayers)}
        Ok(Self{slots:vec![Slot::default();size],eligible:0,answered:0,pending:0,untimed:0,ends_at,paused:false})
    }
    fn update(&mut self,index:usize,change:impl FnOnce(&mut Slot))->Result<(),ProgressError>{
        let s=self.slots.get_mut(index).ok_or(ProgressError::UnknownPlayer)?;
        let before=*s;change(s);
        let count=|s:Slot| (usize::from(s.eligible),usize::from(s.answered),usize::from(s.eligible&&!s.answered),usize::from(s.eligible&&!s.answered&&(s.deadline.is_none()||self.ends_at.is_none())));
        let (a,b,c,d)=count(before);let (e,f,g,h)=count(*s);
        self.eligible=self.eligible-a+e;self.answered=self.answered-b+f;self.pending=self.pending-c+g;self.untimed=self.untimed-d+h;
        Ok(())
    }
    pub fn set_eligible(&mut self,index:usize,value:bool)->Result<(),ProgressError>{self.update(index,|s|s.eligible=value)}
    pub fn set_deadline(&mut self,index:usize,value:Option<i64>)->Result<(),ProgressError>{self.update(index,|s|s.deadline=value)}
    pub fn record(&mut self,index:usize)->Result<bool,ProgressError>{
        let already=self.slots.get(index).ok_or(ProgressError::UnknownPlayer)?.answered;
        self.update(index,|s|s.answered=true)?;Ok(!already)
    }
    pub fn set_paused(&mut self,value:bool){self.paused=value}
    pub fn everyone_done(&self,now:i64)->bool{
        if self.paused||self.answered==0||self.eligible==0{return false}
        if self.pending==0{return true}
        if self.untimed>0{return false}
        self.slots.iter().all(|s|!s.eligible||s.answered||s.deadline.is_some_and(|end|now>=end))
    }
    pub fn can_reveal(&self,now:i64)->bool{self.ends_at.is_some()&&self.everyone_done(now)}
}
