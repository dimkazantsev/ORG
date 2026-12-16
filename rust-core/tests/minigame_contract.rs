use qwiz_core::minigame::*;

#[test]
fn clock_and_secret_code_contracts(){
 assert_eq!(arcade_seconds(Mode::Secret,None),66);
 assert_eq!(arcade_seconds(Mode::Secret,Some(5)),26);
 assert_eq!(arcade_seconds(Mode::Captain,None),100);
 assert_eq!(geo_seconds(None,None,None,None),570);
 assert_eq!(geo_seconds(None,Some(100),Some(200),Some(100)),89*150);
 assert_eq!(secret_score(&["a","b","c","d"], &["a","b","c","a"], &["a","b","c","d"],21000,26),Ok((3,6)));
 assert_eq!(secret_score(&["a","b","c","d"], &["a","b","d","c"], &["a","b","c","d"],21000,26),Ok((2,3)));
 assert_eq!(secret_score(&["a","b","c","d"], &["a","b","c","d"], &["a","b","c","d"],20999,26),Err(SecretError::Showing));
 assert_eq!(secret_score(&["a","b","c","d"], &["a","b","c","d"], &["a","b","c","d"],26000,26),Err(SecretError::Expired));
 assert_eq!(secret_score(&["a","b","c","d"], &["a","b","c","x"], &["a","b","c","d"],22000,26),Err(SecretError::UnknownSymbol));
}
#[test]
fn runner_windows_exact(){
 assert_eq!(obstacle_ms(1),3345);assert_eq!(obstacle_ms(24),37500);
 assert_eq!(obstacle_ms(25),38350);assert_eq!(obstacle_ms(200),187100);
 let mut r=Runner::default();
 assert_eq!(r.jump(2624),Jump::Early);
 assert_eq!(r.jump(2625),Jump::Cleared(1));
 let mut r=Runner::default();
 assert_eq!(r.jump(3765),Jump::Cleared(1));
 let mut r=Runner::default();
 assert_eq!(r.jump(3766),Jump::Eliminated);
 assert_eq!(r.jump(0),Jump::Eliminated);
}
#[test]
fn captain_state_machine(){
 let mut m=Memory::new([0,0,1,1,2,2,3,3,4,4,5,5]).unwrap();
 assert_eq!(m.flip(12,0),Flip::Invalid);
 assert_eq!(m.flip(0,0),Flip::First(0));
 assert_eq!(m.flip(0,1),Flip::AlreadyOpen);
 assert_eq!(m.flip(2,2),Flip::Mismatch{first:0,second:1,hide_ms:640});
 assert_eq!(m.flip(1,641),Flip::Wait(1));
 assert_eq!(m.flip(0,642),Flip::First(0));
 assert_eq!(m.flip(1,643),Flip::Match{first:0,second:0,pairs:1,completed:false});
 assert_eq!(m.flip(1,644),Flip::AlreadyOpen);
 for i in 1..6{
  assert_eq!(m.flip(i*2,700+i as i64),Flip::First(i));
  assert_eq!(m.flip(i*2+1,800+i as i64),Flip::Match{first:i,second:i,pairs:i+1,completed:i==5});
 }
 assert_eq!(m.moves(),7);assert_eq!(m.flip(0,1000),Flip::Completed);
 assert!(Memory::new([0;12]).is_none());
}
#[test]
fn bonus_majority_shared_clock_and_revotes(){
 let mut b=BonusVote::new(4,60,true).unwrap();
 assert_eq!(b.stage(0),VoteStage::Strategy);assert_eq!(b.stage(28000),VoteStage::Option);
 assert_eq!(b.cast(0,Choice::Support,0),Ok(VoteStage::Strategy));
 assert_eq!(b.cast(1,Choice::Support,1),Ok(VoteStage::Strategy));
 assert_eq!(b.majority(),None);
 assert_eq!(b.cast(2,Choice::Support,2),Ok(VoteStage::Strategy));
 assert_eq!(b.majority(),Some(Strategy::Support));
 assert_eq!(b.cast(3,Choice::Sabotage,3),Ok(VoteStage::Strategy));
 assert_eq!(b.stage(4),VoteStage::Option);
 assert_eq!(b.cast(0,Choice::TimeFog,4),Err(VoteError::WrongChoice));
 for i in 0..4 {assert_eq!(b.cast(i,Choice::Momentum,5),Ok(VoteStage::Option));}
 assert!(b.complete(5));
 assert_eq!(b.cast(0,Choice::Teamwork,60000),Err(VoteError::Closed));
 let mut b=BonusVote::new(2,60,false).unwrap();
 assert_eq!(b.cast(0,Choice::Sabotage,0),Err(VoteError::NoRival));
 assert_eq!(b.cast(0,Choice::Support,0),Ok(VoteStage::Strategy));
 assert_eq!(b.cast(1,Choice::Support,0),Ok(VoteStage::Strategy));
 assert!(!b.complete(0));
 let mut tie=BonusVote::new(2,60,true).unwrap();
 tie.cast(0,Choice::Support,0).unwrap();tie.cast(1,Choice::Sabotage,0).unwrap();
 assert!(tie.complete(0));assert_eq!(tie.majority(),None);
 assert_eq!(vote_window(Some("00000000002")),60);
 assert_eq!(vote_window(Some("0000000002")),2);
}
#[test]
fn bonus_eligibility_and_tap_budget(){
 let winner=RankInput{points_tenths:300,active:7,members:10};
 assert!(bonus_eligible(Mode::Tug,true,Some(winner),Some(150),None,None,None));
 assert!(!bonus_eligible(Mode::Tug,true,Some(winner),Some(151),None,None,None));
 assert!(bonus_eligible(Mode::Captain,true,Some(RankInput{active:1,..winner}),None,None,None,None));
 assert!(!bonus_eligible(Mode::Tug,false,Some(winner),None,None,None,None));
 let mut t=TapBudget::new(0,18_000_000).unwrap();
 assert_eq!(t.accept(6,0),Ok(6));assert_eq!(t.accept(6,0),Ok(12));assert_eq!(t.accept(6,0),Ok(18));
 assert_eq!(t.accept(1,0),Err(TapError::RateLimit));
 assert_eq!(t.accept(1,62500),Ok(19));
 assert_eq!(t.accept(7,100000),Err(TapError::BadCount));
}
#[test]
fn roulette_settles_once_and_keeps_missing_picks_distinct(){
 let mut r=Roulette::new(3,0,20000,&[2,5],Some(9)).unwrap();
 assert_eq!(r.pick(0,2,9999),Err(RouletteError::Closed));
 assert_eq!(r.pick(0,2,10000),Ok(false));
 assert_eq!(r.pick(0,1,11000),Ok(false));
 assert_eq!(r.pick(1,5,12000),Ok(false));
 assert_eq!(r.pick(2,8,13000),Ok(true));
 assert_eq!(r.result_end(),19000);
 assert_eq!(r.outcome(0),Some(Outcome::Survived));
 assert_eq!(r.outcome(1),Some(Outcome::Eliminated(Some(9))));
 assert_eq!(r.pick(1,1,13001),Err(RouletteError::Closed));
 let mut r=Roulette::new(2,0,20000,&[1],None).unwrap();
 r.pick(0,1,10000).unwrap();assert!(r.settle(11000,true));
 assert_eq!(r.outcome(0),Some(Outcome::NoPick));assert_eq!(r.outcome(1),Some(Outcome::NoPick));
}
#[test]
fn consensus_ties_and_cutoff(){
 assert_eq!(consensus_choice(None,&[(2,20),(1,10),(2,30),(1,40)]),Some(1));
 assert_eq!(consensus_choice(Some(3),&[(1,10)]),Some(3));
 assert_eq!(consensus_cutoff(0,60000,&[Some(100),Some(200)]),3000);
 assert_eq!(consensus_cutoff(0,60000,&[Some(100),None]),60000);
 assert_eq!(consensus_cutoff(0,60000,&[]),60000);
}

#[test]
fn minigame_clocks_match_postgres_oracle(){
 fn num(s:&str)->i32{s.parse().unwrap()}
 fn opt(s:&str)->Option<i32>{if s=="null"{None}else{Some(num(s))}}
 let mut count=0;
 for line in include_str!("fixtures/postgres_minigame.tsv").lines(){
  let row:Vec<_>=line.split('\t').collect();
  let (actual,expected)=match row.as_slice(){
   ["obstacle",i,e]=>(obstacle_ms(num(i)),e.parse::<i64>().unwrap()),
   ["duration",m,n,e]=>{
    let mode=match *m{"sequence_memory"=>Mode::Secret,"captain"=>Mode::Captain,"rocket"=>Mode::Rocket,"tug"=>Mode::Tug,"blitz"=>Mode::Blitz,_=>Mode::Other};
    (i64::from(arcade_seconds(mode,opt(n))),i64::from(num(e)))
   },
   ["geo",a,c,s,r,e]=>(i64::from(geo_seconds(opt(a),opt(c),opt(s),opt(r))),i64::from(num(e))),
   _=>panic!("invalid fixture {line}"),
  };
  assert_eq!(actual,expected,"{line}");count+=1;
 }
 assert_eq!(count,348);
}

#[test]
fn vote_counters_match_independent_roster_scan(){
 let mut seed=0x54b3_u64;
 let mut random=||{seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);(seed>>32) as usize};
 for n in [6,15,30,40,60,80,100]{
  for _ in 0..50{
   let mut v=BonusVote::new(n,60,true).unwrap();
   let mut s=vec![None;n];let mut o=vec![false;n];
   for tick in 0..200{
    let elapsed=tick*300;
    let a=s.iter().filter(|x|**x==Some(Strategy::Support)).count();
    let b=s.iter().filter(|x|**x==Some(Strategy::Sabotage)).count();
    let majority=if a>n/2{Some(Strategy::Support)}else if b>n/2{Some(Strategy::Sabotage)}else{None};
    let stage=if elapsed>=28000||(majority.is_some()&&a+b==n){VoteStage::Option}else{VoteStage::Strategy};
    assert_eq!(v.majority(),majority);assert_eq!(v.stage(elapsed),stage);
    assert_eq!(v.complete(elapsed),if majority.is_none(){a+b==n}else{o.iter().all(|&x|x)&&(a+b==n||elapsed>=28000)});
    let i=random()%n;
    if stage==VoteStage::Strategy{
     let (strategy,choice)=if random()%2==0{(Strategy::Support,Choice::Support)}else{(Strategy::Sabotage,Choice::Sabotage)};
     assert_eq!(v.cast(i,choice,elapsed),Ok(stage));s[i]=Some(strategy);
    }else if let Some(strategy)=majority{
     let choice=if strategy==Strategy::Support{Choice::Headstart}else{Choice::BlindZone};
     assert_eq!(v.cast(i,choice,elapsed),Ok(stage));o[i]=true;
    }
   }
  }
 }
}

#[test]
fn arcade_scores_match_postgres_oracle(){
 let mut count=0;
 for line in include_str!("fixtures/postgres_arcade_scores.tsv").lines(){
  let row:Vec<_>=line.split('\t').collect();
  let (actual,expected)=match row.as_slice(){
   ["captain",pairs,us,e]=>{
    let elapsed=if *us=="null"{None}else{Some(us.parse::<i64>().unwrap())};
    (captain_score(pairs.parse().unwrap(),elapsed).display_tenths(false)/10,e.parse::<i64>().unwrap())
   },
   ["tug",t,m,e]=>{
    let expected=e.split('.').next().unwrap().parse::<i64>().unwrap();
    (tug_score(t.parse().unwrap(),m.parse().unwrap(),true).display_tenths(true),expected)
   },
   ["rocket",n,us,e]=>(rocket_score(n.parse().unwrap(),us.parse().unwrap()).display_tenths(false)/10,e.parse::<i64>().unwrap()),
   _=>panic!("invalid fixture {line}"),
  };
  assert_eq!(actual,expected,"{line}");count+=1;
 }
 assert_eq!(count,21);
}
#[test]
fn arcade_rank_preserves_unrounded_order_and_sql_ties(){
 let team=|id,position,score,moves,support,roster|TeamScore{team:id,position,score,moves,support,roster};
 let rows=[team(1,0,rocket_score(4,20_000_000),0,0,0),team(2,1,rocket_score(4,90_000_000),0,0,0)];
 let rank=rank_teams(Mode::Rocket,false,&rows);
 assert_eq!(rank.iter().map(|r|(r.team,r.points_tenths)).collect::<Vec<_>>(),vec![(2,40),(1,40)]);
 let rows=[team(1,0,captain_score(6,Some(10_000_000)),8,0,0),team(2,1,captain_score(6,Some(10_000_000)),7,0,0),team(3,2,captain_score(6,Some(10_000_000)),7,0,0)];
 assert_eq!(rank_teams(Mode::Captain,false,&rows).iter().map(|r|r.team).collect::<Vec<_>>(),vec![2,3,1]);
 let rows=[team(1,0,secret_team_score(20,4),0,2,10),team(2,1,secret_team_score(15,3),0,2,3)];
 assert_eq!(rank_teams(Mode::Blitz,true,&rows)[0].team,2);
 assert_eq!(rank_teams(Mode::Blitz,false,&rows)[0].team,1);
 assert_eq!(secret_team_score(10,3).display_tenths(true),33);
 assert_eq!(secret_team_score(0,0).display_tenths(true),0);
}
