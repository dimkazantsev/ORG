//! Native minigame primitives. Auth, locks, durable idempotency, and broadcasts remain adapter responsibilities.
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Mode { Secret, Captain, Rocket, Tug, Blitz, Other }
pub fn arcade_seconds(mode:Mode,configured:Option<i32>)->i32{
 let default=match mode{Mode::Captain=>100,Mode::Blitz=>60,_=>45};
 configured.unwrap_or(default).clamp(5,2147480000)+if mode==Mode::Secret{21}else{0}
}
pub fn geo_seconds(configured:Option<i32>,count:Option<i32>,question:Option<i32>,answer:Option<i32>)->i32{
 configured.map(|n|n.clamp(5,2147480000)).unwrap_or_else(||count.unwrap_or(15).clamp(1,89)*(question.unwrap_or(30).clamp(1,120)+answer.unwrap_or(8).clamp(1,30)))
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum SecretError { Length,Showing,Expired,UnknownSymbol }
pub fn secret_score(code:&[&str],answer:&[&str],choices:&[&str],elapsed:i64,total_seconds:i32)->Result<(usize,u8),SecretError>{
 if code.is_empty()||code.len()!=answer.len(){return Err(SecretError::Length)}
 if elapsed<21000{return Err(SecretError::Showing)}
 if elapsed>=i64::from(total_seconds)*1000{return Err(SecretError::Expired)}
 let mut exact=0;
 for (a,b) in answer.iter().zip(code){if !choices.contains(a){return Err(SecretError::UnknownSymbol)}exact+=usize::from(a==b);}
 let n=code.len();Ok((exact,if exact==n{10}else if exact==n-1{6}else if exact>=n.div_ceil(2){3}else{0}))
}
// Arithmetic-series sum, preserving exact millisecond PostgreSQL values.
pub fn obstacle_ms(index:i32)->i64{
 let n=i64::from(index.clamp(1,200));let k=n.min(24);
 1200+2200*k-55*k*(k+1)/2+(n-k)*850
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Jump { Early,Cleared(i32),Eliminated }
#[derive(Default,Debug,Clone,Copy)]
pub struct Runner { cleared:i32, eliminated:bool }
impl Runner{
 pub fn jump(&mut self,elapsed:i64)->Jump{
  if self.eliminated{return Jump::Eliminated}
  let target=obstacle_ms(self.cleared.saturating_add(1));
  if elapsed>target+420{self.eliminated=true;Jump::Eliminated}
  else if elapsed<target-720{Jump::Early}
  else{self.cleared=self.cleared.saturating_add(1);Jump::Cleared(self.cleared)}
 }
 pub fn done(&self,elapsed:i64)->bool{self.eliminated||elapsed>obstacle_ms(self.cleared.saturating_add(1))+420}
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Flip { Invalid,Completed,AlreadyOpen,Wait(i64),First(u8),Match{first:u8,second:u8,pairs:u8,completed:bool},Mismatch{first:u8,second:u8,hide_ms:i64} }
pub struct Memory{deck:[u8;12],matched:u16,first:Option<u8>,second:Option<u8>,hide_until:Option<i64>,moves:u32}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub struct MemorySnapshot{
 pub matched:u16,pub first:Option<u8>,pub second:Option<u8>,pub hide_until:Option<i64>,pub moves:u32,
}
impl Memory{
 pub fn new(deck:[u8;12])->Option<Self>{
  let mut count=[0u8;256];for id in deck{count[id as usize]+=1;}
  if count.iter().any(|&n|n!=0&&n!=2){return None}
  Some(Self{deck,matched:0,first:None,second:None,hide_until:None,moves:0})
 }
 pub fn moves(&self)->u32{self.moves}
 pub fn snapshot(&self)->MemorySnapshot{MemorySnapshot{matched:self.matched,first:self.first,second:self.second,hide_until:self.hide_until,moves:self.moves}}
 /// Validate persisted private board state before processing a request.
 /// Timestamps use the unit selected by the caller (milliseconds or microseconds).
 pub fn restore(deck:[u8;12],s:MemorySnapshot)->Option<Self>{
  let mut m=Self::new(deck)?;
  if s.matched&!0xfff!=0||s.moves<s.matched.count_ones()/2{return None}
  for i in 0..12{
   if s.matched&(1<<i)!=0 && !(0..12).any(|j|i!=j&&deck[i]==deck[j]&&s.matched&(1<<j)!=0){return None}
  }
  if [s.first,s.second].into_iter().flatten().any(|i|i>=12||s.matched&(1<<i)!=0){return None}
  if s.second.is_some()!=s.hide_until.is_some(){return None}
  if let Some(j)=s.second{
   let i=s.first?;
   if i==j||deck[i as usize]==deck[j as usize]||s.moves==0{return None}
  }
  m.matched=s.matched;m.first=s.first;m.second=s.second;m.hide_until=s.hide_until;m.moves=s.moves;
  Some(m)
 }
 pub fn flip(&mut self,tile:u8,now:i64)->Flip{self.flip_units(tile,now,1)}
 /// Exact microsecond authority for PostgreSQL; replies remain milliseconds.
 pub fn flip_us(&mut self,tile:u8,now:i64)->Flip{self.flip_units(tile,now,1000)}
 fn flip_units(&mut self,tile:u8,now:i64,unit:i64)->Flip{
  if tile>=12{return Flip::Invalid}
  if self.matched==0xfff{return Flip::Completed}
  if let Some(end)=self.hide_until{
   if now<end{return Flip::Wait((end.saturating_sub(now)/unit+i64::from(end.saturating_sub(now)%unit!=0)).clamp(1,700))}
   self.hide_until=None;self.first=None;self.second=None;
  }
  if self.matched&(1<<tile)!=0||self.first==Some(tile){return Flip::AlreadyOpen}
  let icon=self.deck[tile as usize];
  if let Some(first)=self.first{
   self.moves=self.moves.saturating_add(1);let previous=self.deck[first as usize];
   if icon==previous{
    self.matched|=(1<<first)|(1<<tile);self.first=None;
    Flip::Match{first:previous,second:icon,pairs:(self.matched.count_ones()/2) as u8,completed:self.matched==0xfff}
   }else{self.second=Some(tile);self.hide_until=Some(now.saturating_add(640*unit));Flip::Mismatch{first:previous,second:icon,hide_ms:640}}
  }else{self.first=Some(tile);Flip::First(icon)}
 }
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Strategy { Support,Sabotage }
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Choice { Support,Sabotage,Headstart,Teamwork,Momentum,TimeFog,BlindZone,ResourceIntercept }
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum VoteStage { Strategy,Option }
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum VoteError { Closed,Ineligible,WrongChoice,NoRival }
pub fn vote_window(raw:Option<&str>)->i32{
 raw.filter(|s|!s.is_empty()&&s.len()<=10&&s.bytes().all(|b|b.is_ascii_digit()))
 .and_then(|s|s.parse::<i32>().ok()).filter(|n|(2..=2147480000).contains(n)).unwrap_or(60)
}
pub struct BonusVote{
 strategies:Vec<Option<Strategy>>,options:Vec<Option<Choice>>,support:usize,sabotage:usize,option_count:usize,
 window_ms:i64,first_ms:i64,rival:bool,
}
impl BonusVote{
 pub fn new(members:usize,seconds:i32,rival:bool)->Option<Self>{
  if members>10000||!(2..=2147480000).contains(&seconds){return None}
  Some(Self{strategies:vec![None;members],options:vec![None;members],support:0,sabotage:0,option_count:0,
   window_ms:i64::from(seconds)*1000,first_ms:((i64::from(seconds)*46+99)/100)*1000,rival})
 }
 pub fn majority(&self)->Option<Strategy>{
  let half=self.strategies.len()/2;
  if self.support>half{Some(Strategy::Support)}else if self.sabotage>half{Some(Strategy::Sabotage)}else{None}
 }
 pub fn stage(&self,elapsed:i64)->VoteStage{
  if elapsed>=self.first_ms||(self.majority().is_some()&&self.support+self.sabotage==self.strategies.len()&&!self.strategies.is_empty()){VoteStage::Option}else{VoteStage::Strategy}
 }
 pub fn complete(&self,elapsed:i64)->bool{
  let n=self.strategies.len();let count=self.support+self.sabotage;
  n==0||if self.majority().is_none(){count==n}else{self.option_count==n&&(count==n||elapsed>=self.first_ms)}
 }
 pub fn cast(&mut self,player:usize,choice:Choice,elapsed:i64)->Result<VoteStage,VoteError>{
  if elapsed<0||elapsed>=self.window_ms{return Err(VoteError::Closed)}
  if player>=self.strategies.len(){return Err(VoteError::Ineligible)}
  let stage=self.stage(elapsed);
  match stage{
   VoteStage::Strategy=>{
    let choice=match choice{Choice::Support=>Strategy::Support,Choice::Sabotage if self.rival=>Strategy::Sabotage,Choice::Sabotage=>return Err(VoteError::NoRival),_=>return Err(VoteError::WrongChoice)};
    match self.strategies[player].replace(choice){Some(Strategy::Support)=>self.support-=1,Some(Strategy::Sabotage)=>self.sabotage-=1,None=>{}}
    match choice{Strategy::Support=>self.support+=1,Strategy::Sabotage=>self.sabotage+=1}
   }
   VoteStage::Option=>{
    let valid=match self.majority(){Some(Strategy::Support)=>matches!(choice,Choice::Headstart|Choice::Teamwork|Choice::Momentum),
     Some(Strategy::Sabotage)=>matches!(choice,Choice::TimeFog|Choice::BlindZone|Choice::ResourceIntercept),None=>false};
    if !valid{return Err(VoteError::WrongChoice)}
    if self.options[player].replace(choice).is_none(){self.option_count+=1;}
   }
  }
  Ok(stage)
 }
}
#[derive(Debug,Clone,Copy)]
pub struct RankInput{pub points_tenths:i64,pub active:u32,pub members:u32}
pub fn bonus_eligible(mode:Mode,awarded:bool,winner:Option<RankInput>,other:Option<i64>,pct:Option<i32>,gap:Option<i32>,min:Option<i32>)->bool{
 let Some(w)=winner.filter(|_|awarded)else{return false};
 let minimum=i64::from(min.unwrap_or(1).clamp(1,200))*10;
 let lead=i64::from(gap.unwrap_or(15).clamp(0,200))*10;
 if w.points_tenths<minimum||other.is_some_and(|o|i128::from(w.points_tenths)-i128::from(o)<i128::from(if mode==Mode::Blitz{0}else{lead})){return false}
 match mode{Mode::Blitz|Mode::Captain=>w.active>=1,Mode::Rocket|Mode::Tug|Mode::Secret=>u64::from(w.active)*100>=u64::from(w.members.max(1))*pct.unwrap_or(70).clamp(5,100) as u64,_=>false}
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum TapError{BadCount,RateLimit,Overflow}
pub struct TapBudget{touched_us:i64,tokens_micro:u64,total:u64,cap:u64,refill:u64}
impl TapBudget{
 pub fn new(touched_us:i64,tokens_micro:u64)->Option<Self>{
  (tokens_micro<=18_000_000).then_some(Self{touched_us,tokens_micro,total:0,cap:18_000_000,refill:16})
 }
 pub fn editor(touched_us:i64,tokens_micro:u64)->Option<Self>{
  (tokens_micro<=12_000_000).then_some(Self{touched_us,tokens_micro,total:0,cap:12_000_000,refill:8})
 }
 pub fn remaining_micro(&self)->u64{self.tokens_micro}
 pub fn accept(&mut self,count:u32,now_us:i64)->Result<u64,TapError>{
  if !(1..=6).contains(&count){return Err(TapError::BadCount)}
  let elapsed=now_us.saturating_sub(self.touched_us).max(0) as u64;
  let tokens=self.tokens_micro.saturating_add(elapsed.saturating_mul(self.refill)).min(self.cap);
  let cost=u64::from(count)*1_000_000;
  if tokens<cost{return Err(TapError::RateLimit)}
  let total=self.total.checked_add(u64::from(count)).ok_or(TapError::Overflow)?;
  self.tokens_micro=tokens-cost;self.touched_us=now_us;self.total=total;Ok(total)
 }
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum RouletteError{Closed,Ineligible,BadSlot}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Outcome{NoPick,Survived,Eliminated(Option<i32>)}
/// Only eligible participants are indexed here. Persist the trusted blocked
/// slots, eligible roster, picks and deadlines transactionally on the server.
pub struct Roulette{picks:Vec<Option<u8>>,remaining:usize,start:i64,bet_end:i64,result_end:i64,blocked:u8,next:Option<i32>,settled:bool,cancelled:bool}
impl Roulette{
 pub fn new(members:usize,start:i64,bet_end:i64,blocked:&[u8],next:Option<i32>)->Option<Self>{
  if members>10000||!(1..=7).contains(&blocked.len())||bet_end<start.saturating_add(10000){return None}
  let mut mask=0u8;
  for &slot in blocked{if !(1..=8).contains(&slot)||mask&(1<<(slot-1))!=0{return None}mask|=1<<(slot-1);}
  Some(Self{picks:vec![None;members],remaining:members,start,bet_end,result_end:bet_end.saturating_add(6000),blocked:mask,next,settled:false,cancelled:false})
 }
 pub fn pick(&mut self,player:usize,slot:u8,now:i64)->Result<bool,RouletteError>{
  if !(1..=8).contains(&slot){return Err(RouletteError::BadSlot)}
  if self.settled||now<self.start.saturating_add(10000)||now>=self.bet_end{return Err(RouletteError::Closed)}
  let pick=self.picks.get_mut(player).ok_or(RouletteError::Ineligible)?;
  if pick.replace(slot).is_none(){self.remaining-=1;}
  if self.remaining==0{self.bet_end=now;self.result_end=now.saturating_add(6000);self.settle(now,false);return Ok(true)}
  Ok(false)
 }
 pub fn settle(&mut self,now:i64,force:bool)->bool{
  if self.settled{return true}
  if now<self.bet_end&&!force{return false}
  self.cancelled=now<self.bet_end;self.settled=true;true
 }
 pub fn result_end(&self)->i64{self.result_end}
 pub fn outcome(&self,player:usize)->Option<Outcome>{
  if !self.settled{return None}
  let slot=*self.picks.get(player)?;
  Some(match slot{Some(s) if !self.cancelled=>if self.blocked&(1<<(s-1))!=0{Outcome::Eliminated(self.next)}else{Outcome::Survived},_=>Outcome::NoPick})
 }
}
pub fn consensus_choice(decision:Option<i32>,votes:&[(i32,i64)])->Option<i32>{
 if decision.is_some(){return decision}
 // Linear aggregation with a tiny ordered table; one row per unique choice.
 let mut counts=std::collections::BTreeMap::<i32,(usize,i64)>::new();
 for &(choice,time) in votes{let entry=counts.entry(choice).or_insert((0,time));entry.0+=1;entry.1=entry.1.min(time);}
 counts.into_iter().min_by_key(|(choice,(count,time))|(std::cmp::Reverse(*count),*time,*choice)).map(|(choice,_)|choice)
}
pub fn consensus_cutoff(start:i64,deadline:i64,votes:&[Option<i64>])->i64{
 consensus_cutoff_units(start,deadline,votes,3000)
}
fn consensus_cutoff_units(start:i64,deadline:i64,votes:&[Option<i64>],reading:i64)->i64{
 if votes.is_empty()||votes.iter().any(Option::is_none){deadline}
 else{deadline.min(start.saturating_add(reading).max(votes.iter().flatten().copied().max().unwrap_or(start)))}
}

/// Server phase contract for a trusted persisted Blitz run. All timestamps
/// are microseconds, unlike the existing browser parity cutoff helper.
/// The adapter must freeze the eligible roster and elected captains, hold
/// the room lock and persist each authorized ballot before recomputing cutoff.
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum BlitzStage{Reading,Voting,Captain,Completed}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum BlitzAction{Vote,Final}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum BlitzReject{Choice,Ineligible,Closed,WrongPhase,NotCaptain}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub struct BlitzWindow{
 pub reading_until_us:i64,
 pub vote_until_us:i64,
 pub ends_us:i64,
}
impl BlitzWindow{
 pub fn from_votes(start_us:i64,configured:Option<i32>,votes:&[Option<i64>])->Option<Self>{
  let seconds=i64::from(arcade_seconds(Mode::Blitz,configured));
  let reading_until_us=start_us.checked_add(3_000_000)?;
  let normal_cutoff=start_us.checked_add(((seconds*65+99)/100).max(7)*1_000_000)?;
  let ends_us=start_us.checked_add(seconds*1_000_000)?;
  let vote_until_us=consensus_cutoff_units(start_us,normal_cutoff,votes,3_000_000);
  Some(Self{reading_until_us,vote_until_us,ends_us})
 }
 /// Match the legacy projection order, including short configured rounds
 /// where the nominal voting cutoff exceeds the overall deadline.
 pub fn stage(self,now_us:i64)->BlitzStage{
  if now_us<self.reading_until_us{BlitzStage::Reading}
  else if now_us<self.vote_until_us{BlitzStage::Voting}
  else if now_us<self.ends_us{BlitzStage::Captain}
  else{BlitzStage::Completed}
 }
 /// Unlike the legacy display stage, write authority always closes at
 /// the overall deadline. Caller must also validate room phase/generation.
 pub fn admit(self,now_us:i64,action:BlitzAction,choice:i32,eligible:bool,captain:bool,paused:bool,settled:bool)->Result<(),BlitzReject>{
  if !(0..=3).contains(&choice){return Err(BlitzReject::Choice)}
  if !eligible{return Err(BlitzReject::Ineligible)}
  if paused||settled||now_us<self.reading_until_us||now_us>=self.ends_us{return Err(BlitzReject::Closed)}
  match (action,self.stage(now_us)){
   (BlitzAction::Vote,BlitzStage::Voting)=>Ok(()),
   (BlitzAction::Final,BlitzStage::Captain) if captain=>Ok(()),
   (BlitzAction::Final,BlitzStage::Captain)=>Err(BlitzReject::NotCaptain),
   _=>Err(BlitzReject::WrongPhase),
  }
 }
}

#[cfg(test)]
mod blitz_window_tests{
 use super::*;
 #[test]
 fn exact_server_cutoff_and_captain_authority(){
  let start=10_000_000;
  let partial=BlitzWindow::from_votes(start,None,&[Some(start+4_000_001),None]).unwrap();
  assert_eq!(partial.vote_until_us,start+39_000_000);
  assert_eq!(partial.stage(start+2_999_999),BlitzStage::Reading);
  assert_eq!(partial.admit(start+3_000_000,BlitzAction::Vote,3,true,false,false,false),Ok(()));
  assert_eq!(partial.admit(start+3_000_000,BlitzAction::Final,3,true,true,false,false),Err(BlitzReject::WrongPhase));
  let complete=BlitzWindow::from_votes(start,None,&[Some(start+4_000_001),Some(start+5_000_003)]).unwrap();
  assert_eq!(complete.vote_until_us,start+5_000_003);
  let now=complete.vote_until_us;
  assert_eq!(complete.stage(now),BlitzStage::Captain);
  assert_eq!(complete.admit(now,BlitzAction::Vote,0,true,true,false,false),Err(BlitzReject::WrongPhase));
  assert_eq!(complete.admit(now,BlitzAction::Final,0,true,false,false,false),Err(BlitzReject::NotCaptain));
  assert_eq!(complete.admit(now,BlitzAction::Final,0,true,true,false,false),Ok(()));
  assert_eq!(complete.admit(now,BlitzAction::Final,4,true,true,false,false),Err(BlitzReject::Choice));
  assert_eq!(complete.admit(now,BlitzAction::Final,0,false,true,false,false),Err(BlitzReject::Ineligible));
  assert_eq!(complete.admit(now,BlitzAction::Final,0,true,true,true,false),Err(BlitzReject::Closed));
  assert_eq!(complete.admit(now,BlitzAction::Final,0,true,true,false,true),Err(BlitzReject::Closed));
  assert_eq!(complete.admit(complete.ends_us,BlitzAction::Final,0,true,true,false,false),Err(BlitzReject::Closed));
 }
 #[test]
 fn no_votes_short_windows_and_checked_clock(){
  let w=BlitzWindow::from_votes(0,Some(5),&[]).unwrap();
  assert_eq!((w.vote_until_us,w.ends_us),(7_000_000,5_000_000));
  assert_eq!(w.stage(w.ends_us),BlitzStage::Voting);
  assert_eq!(w.admit(w.ends_us,BlitzAction::Vote,0,true,false,false,false),Err(BlitzReject::Closed));
  assert!(BlitzWindow::from_votes(i64::MAX,None,&[]).is_none());
  let w=BlitzWindow::from_votes(0,Some(61),&[Some(1),Some(2)]).unwrap();
  assert_eq!(w.vote_until_us,3_000_000);
  assert_eq!(BlitzWindow::from_votes(0,Some(61),&[]).unwrap().vote_until_us,40_000_000);
 }
}



/// Exact rational rank score, prior to display rounding. The server adapter
/// supplies roster counts and trusted elapsed timestamps; no client scores.
#[derive(Clone,Copy,Debug)]
pub struct Score { numerator:i128, denominator:i128 }
impl Score{
 fn new(n:i128,d:i128)->Self{Self{numerator:n,denominator:d}}
 fn whole(n:i128)->Self{Self::new(n,1)}
 fn compare(self,other:Self)->std::cmp::Ordering{(self.numerator*other.denominator).cmp(&(other.numerator*self.denominator))}
 fn rounded(self,scale:i128)->i64{
  let n=self.numerator*scale;
  let magnitude=n.abs();let d=self.denominator;
  let result=(magnitude+d/2)/d*if n<0{-1}else{1};
  i64::try_from(result).expect("bounded rank score")
 }
 pub fn display_tenths(self,one_decimal:bool)->i64{if one_decimal{self.rounded(10)}else{self.rounded(1)*10}}
}
pub fn captain_score(pairs:u8,completed_elapsed_us:Option<i64>)->Score{
 let points=match completed_elapsed_us{
  None=>i128::from(pairs)*10,
  Some(us)=>{let us=i128::from(us);let seconds=-(-us).div_euclid(1_000_000);60+(40-seconds.min(40)).max(0)}
 };
 Score::whole(points)
}
pub fn tug_score(taps:u32,members:u32,adaptive:bool)->Score{
 if adaptive{let score=Score::new(i128::from(taps),i128::from(members.max(1)));Score::new(i128::from(score.rounded(10)),10)}
 else{Score::whole(i128::from(taps))}
}
pub fn rocket_score(cleared:u32,elapsed_us:i64)->Score{
 if cleared==0{Score::whole(0)}
 else{Score::new(i128::from(cleared)*200_000_000+i128::from(elapsed_us.clamp(0,198_000_000)),200_000_000)}
}
/// The denominator is the complete frozen roster, including missing answers.
pub fn secret_team_score(sum_points:u32,members:u32)->Score{
 if members==0{Score::whole(0)}else{Score::new(i128::from(sum_points),i128::from(members))}
}
#[derive(Clone,Copy,Debug)]
pub struct TeamScore{
 pub team:u32,pub position:u32,pub score:Score,pub moves:u32,
 /// Only meaningful for legacy adaptive consensus; numerator counts support
 /// from the frozen roster and denominator is its size.
 pub support:u32,pub roster:u32,
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub struct Placement{pub team:u32,pub place:usize,pub points_tenths:i64}
pub fn rank_teams(mode:Mode,adaptive:bool,teams:&[TeamScore])->Vec<Placement>{
 let mut rows=teams.to_vec();
 rows.sort_by(|a,b|{
  let score=b.score.compare(a.score);
  if !score.is_eq(){return score}
  if adaptive&&mode==Mode::Blitz&&a.score.numerator>0{
   let a_support=Score::new(i128::from(a.support),i128::from(a.roster.max(1)));
   let b_support=Score::new(i128::from(b.support),i128::from(b.roster.max(1)));
   let order=b_support.compare(a_support);if !order.is_eq(){return order}
  }
  if mode==Mode::Captain{let order=a.moves.cmp(&b.moves);if !order.is_eq(){return order}}
  a.position.cmp(&b.position)
 });
 // SQL adapt is true only for the four configured modes.
 let adapt=adaptive&&matches!(mode,Mode::Tug|Mode::Secret|Mode::Captain|Mode::Blitz);
 rows.into_iter().enumerate().map(|(i,t)|Placement{team:t.team,place:i+1,points_tenths:t.score.display_tenths(adapt||mode==Mode::Secret)}).collect()
}

// Blitz's public rank and its actual reward winner are intentionally
// distinct in the legacy contract. The latter breaks correct-answer ties
// by support (fraction for adaptive rooms, raw count otherwise), earliest
// vote, then team position. Never use floating-point fractions.
pub fn blitz_score(correct:bool)->Score{Score::whole(if correct{10}else{0})}
#[derive(Clone,Copy,Debug)]
pub struct BlitzTeamResult{
 pub team:u32,pub position:u32,pub decision:Option<i32>,pub correct:bool,
 pub support:u32,pub roster:u32,pub active:u32,pub earliest:Option<i64>,
}
pub fn blitz_team_result(team:u32,position:u32,roster:u32,correct:i32,final_choice:Option<i32>,votes:&[(i32,i64)])->BlitzTeamResult{
 let decision=consensus_choice(final_choice,votes);
 BlitzTeamResult{team,position,decision,correct:decision==Some(correct),
  support:votes.iter().filter(|v|Some(v.0)==decision).count() as u32,
  roster,active:votes.len() as u32+u32::from(final_choice.is_some()),
  earliest:votes.iter().map(|v|v.1).min()}
}
pub fn blitz_reward_winner(adaptive:bool,teams:&[BlitzTeamResult])->Option<u32>{
 teams.iter().filter(|t|t.correct).min_by(|a,b|{
  let score=|t:&BlitzTeamResult|Score::new(i128::from(t.support),if adaptive{i128::from(t.roster.max(1))}else{1});
  score(b).compare(score(a)).then_with(||(a.earliest.is_none(),a.earliest).cmp(&(b.earliest.is_none(),b.earliest)))
   .then_with(||a.position.cmp(&b.position))
 }).map(|t|t.team)
}
#[cfg(test)]
mod blitz_reward_tests{
 use super::*;
 #[test]
 fn consensus_reward_separate_from_rank_and_rating_points(){
  let a=blitz_team_result(0,1,4,1,Some(1),&[(1,20),(1,30),(0,10)]);
  let b=blitz_team_result(1,2,1,1,None,&[(1,40)]);
  assert_eq!(blitz_reward_winner(false,&[a,b]),Some(0));
  assert_eq!(blitz_reward_winner(true,&[a,b]),Some(1));
  let c=blitz_team_result(2,3,1,1,Some(1),&[]);
  assert_eq!(blitz_reward_winner(false,&[c,b]),Some(1));
  let wrong=blitz_team_result(3,4,1,1,Some(0),&[(1,0)]);
  assert_eq!(blitz_reward_winner(true,&[wrong]),None);
  assert_eq!(wrong.decision,Some(0));
  let tied=blitz_team_result(4,5,2,1,None,&[(1,1),(0,2)]);
  assert_eq!(tied.decision,Some(1));
 }
}

#[cfg(test)]
mod memory_durable_tests{
 use super::*;
 #[test]
 fn durable_board_preserves_microsecond_mismatch_and_private_state(){
  let deck=[0,1,0,1,2,2,3,3,4,4,5,5];
  let mut m=Memory::new(deck).unwrap();
  assert_eq!(m.flip_us(0,1_000_001),Flip::First(0));
  assert!(matches!(m.flip_us(1,1_001_003),Flip::Mismatch{hide_ms:640,..}));
  let state=m.snapshot();assert_eq!(state.second,Some(1));assert_eq!(state.hide_until,Some(1_641_003));
  let mut m=Memory::restore(deck,state).unwrap();
  assert_eq!(m.flip_us(2,1_641_002),Flip::Wait(1));
  assert_eq!(m.flip_us(2,1_641_003),Flip::First(0));
  assert_eq!(m.flip_us(0,1_641_004),Flip::Match{first:0,second:0,pairs:1,completed:false});
  let s=m.snapshot();assert_eq!(s.matched,5);assert_eq!(s.moves,2);assert_eq!(s.second,None);
  assert!(Memory::restore(deck,MemorySnapshot{matched:1,..s}).is_none());
  assert!(Memory::restore(deck,MemorySnapshot{first:Some(12),..s}).is_none());
  assert!(Memory::restore(deck,MemorySnapshot{second:Some(1),..s}).is_none());
  let mut m=Memory::restore(deck,s).unwrap();
  assert_eq!(m.flip_us(2,2_000_000),Flip::AlreadyOpen);
  for (a,b) in [(1,3),(4,5),(6,7),(8,9),(10,11)] {
   assert!(matches!(m.flip_us(a,2_000_000),Flip::First(_)));
   assert!(matches!(m.flip_us(b,2_000_001),Flip::Match{..}));
   m=Memory::restore(deck,m.snapshot()).unwrap();
  }
  assert_eq!(m.flip_us(11,2_000_002),Flip::Completed);
  assert_eq!(m.moves(),7);
 }
}
