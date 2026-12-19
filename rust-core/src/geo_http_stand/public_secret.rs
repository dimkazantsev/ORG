//! Functional Secret Code rules for the isolated public-schema editor room.
//! PostgreSQL owns the shared room lock and receipts; it never scores an answer.
use super::public_answer::Error;
use crate::minigame::{self,Mode,RankInput,TeamScore};
use serde::Deserialize;
use serde_json::{json,Value};

pub(super) fn config(index:usize,settings:&serde_json::Map<String,Value>)->Result<Value,Error>{
    let setting=|key,default,min,max|match settings.get(key){
        None|Some(Value::Null)=>Ok(default),
        Some(v)=>v.as_i64().filter(|n|(min..=max).contains(n)).ok_or(Error::Unsupported),
    };
    let adaptive=match settings.get("adaptive_team_size"){None|Some(Value::Null)=>false,
        Some(v)=>v.as_bool().ok_or(Error::Unsupported)?};
    Ok(json!({"adaptive_team_size":adaptive,"mode":"sequence_memory","card":index,"challenge":setting("secret_challenge",0,0,30)?,
        "duration_seconds":setting("arcade_seconds",45,5,2147480000)?+21,
        "rating_points":setting("arcade_score_points",10,0,10)?,
        "bonus_percent":setting("bonus_percent",70,5,100)?,"bonus_gap":setting("bonus_lead",0,0,200)?,
        "bonus_min_points":setting("bonus_min_points",3,1,10)?,
        "bonus_vote_seconds":setting("bonus_vote_seconds",60,2,2147480000)?}))
}

#[derive(Deserialize)]
struct Memory {code:Vec<String>,choices:Vec<String>,template:String,level:i32,elapsed_ms:i64,
    answer_count:i64,my_points:Option<i32>,my_exact:Option<i32>,started_at:Value,server_now:Value,settled:bool}
pub(super) fn snapshot(raw:Value)->Result<Value,Error>{
    let m:Memory=serde_json::from_value(raw).map_err(|_|Error::Database)?;
    if !(4..=8).contains(&m.code.len()){return Err(Error::Database)}
    let elapsed=m.elapsed_ms.max(0);
    let phase=if m.settled{"result"}else if elapsed<5000{"prepare"}else if elapsed<21000{"show"}else{"answer"};
    let ix=(phase=="show").then(|| ((elapsed-5000)*m.code.len() as i64/16000) as usize);
    Ok(json!({"phase":phase,"template":m.template,"level":m.level,"length":m.code.len(),
      "index":ix.map(|i|i+1),"symbol":ix.and_then(|i|m.code.get(i)),"choices":m.choices,
      "show_ms":16000.0/m.code.len() as f64,"ready_ms":5000,"started_at":m.started_at,"server_now":m.server_now,
      "submitted":m.my_points.is_some(),"my_points":m.my_points.filter(|_|m.settled),"my_exact":m.my_exact.filter(|_|m.settled),
      "solution":m.settled.then_some(&m.code),"answer_count":m.answer_count}))
}

#[derive(Deserialize)]
struct SecretTeam{id:String,name:String,position:u32,scoring_members:u32,members:u32,active:u32,sum:u32}
#[derive(Deserialize)]
struct Settlement{teams:Vec<SecretTeam>,bonus_percent:i32,bonus_gap:i32,bonus_min_points:i32}
pub(super) fn outcome(raw:&Value)->Result<(Value,Option<String>,bool),Error>{
    let data:Settlement=serde_json::from_value(raw.clone()).map_err(|_|Error::Database)?;
    let scores=data.teams.iter().enumerate().map(|(i,t)|TeamScore{team:i as u32,position:t.position,
      score:minigame::secret_team_score(t.sum,t.scoring_members),moves:0,support:0,roster:t.members}).collect::<Vec<_>>();
    let ranks=minigame::rank_teams(Mode::Secret,true,&scores);
    let winner=ranks.first().filter(|r|r.points_tenths>0);
    let qualified=minigame::bonus_eligible(Mode::Secret,true,winner.map(|r|{let t=&data.teams[r.team as usize];
      RankInput{points_tenths:r.points_tenths,active:t.active,members:t.members}}),ranks.get(1).map(|r|r.points_tenths),
      Some(data.bonus_percent),Some(data.bonus_gap),Some(data.bonus_min_points));
    let winner=winner.map(|r|data.teams[r.team as usize].id.clone());
    let ranking=ranks.iter().map(|r|{let t=&data.teams[r.team as usize];json!({"id":t.id,"name":t.name,"place":r.place,
       "points":r.points_tenths as f64/10.0,"active":t.active,"members":t.members,"taps":0})}).collect::<Vec<_>>();
    Ok((json!(ranking),winner,qualified))
}

pub(super) fn grade(context:&Value,answer:&[String])->Result<(i32,i32),Error>{
    let strings=|key:&str|->Result<Vec<String>,Error>{serde_json::from_value(context[key].clone()).map_err(|_|Error::Database)};
    let code=strings("code")?;let choices=strings("choices")?;
    let elapsed=context["elapsed_ms"].as_i64().ok_or(Error::Database)?;
    let total=context["duration_seconds"].as_i64().and_then(|n|i32::try_from(n).ok()).ok_or(Error::Database)?;
    let (exact,points)=minigame::secret_score(&code.iter().map(String::as_str).collect::<Vec<_>>(),
        &answer.iter().map(String::as_str).collect::<Vec<_>>(),&choices.iter().map(String::as_str).collect::<Vec<_>>(),elapsed,total)
        .map_err(|e|match e{minigame::SecretError::Showing|minigame::SecretError::Expired=>Error::Closed,_=>Error::Invalid})?;
    Ok((exact as i32,i32::from(points)))
}

/// Sample the least-used set offered by storage; repeated symbols within a
/// challenge are legitimate. The private code is generated only once per run.
pub(super) fn draw(material:&Value)->Result<(i32,Value),Error>{
    fn pick(n:usize)->Result<usize,Error>{
        if n==0||n>255{return Err(Error::Database)}
        let bound=256/n*n;
        loop{let mut b=[0u8;1];getrandom::fill(&mut b).map_err(|_|Error::Database)?;
            if usize::from(b[0])<bound{return Ok(usize::from(b[0])%n)}}
    }
    let choices=material.as_array().ok_or(Error::Database)?;
    let c=&choices[pick(choices.len())?];
    let num=c["n"].as_i64().and_then(|n|i32::try_from(n).ok()).filter(|n|(1..=30).contains(n)).ok_or(Error::Database)?;
    let length=c["length"].as_u64().filter(|n|(4..=8).contains(n)).ok_or(Error::Database)?;
    let palette=c["palette"].as_array().filter(|p|p.iter().all(Value::is_string)).ok_or(Error::Database)?;
    let code=(0..length).map(|_|pick(palette.len()).map(|i|palette[i].clone())).collect::<Result<Vec<_>,_>>()?;
    Ok((num,json!(code)))
}

#[cfg(test)]
mod tests{
    use super::*;
    fn raw(elapsed:i64,settled:bool)->Value{
        json!({"code":["red","blue","blue","green"],"choices":["green","blue","red","yellow"],
            "template":"Красный сигнал","level":1,"elapsed_ms":elapsed,"answer_count":1,"my_points":10,"my_exact":4,
            "started_at":"2026-01-01T00:00:00Z","server_now":"2026-01-01T00:00:05Z","settled":settled,"duration_seconds":66})
    }
    #[test] fn editor_limits_match_the_real_secret_card(){
        let mut s=json!({"bonus_percent":5,"arcade_score_points":10,"bonus_min_points":10,"adaptive_team_size":true});
        let c=config(2,s.as_object().unwrap()).unwrap();
        assert_eq!((c["bonus_percent"].as_i64(),c["rating_points"].as_i64(),c["bonus_min_points"].as_i64()),(Some(5),Some(10),Some(10)));
        assert_eq!(c["adaptive_team_size"],true);
        for (k,v) in [("bonus_percent",4),("arcade_score_points",11),("bonus_min_points",11)] {
            let old=s[k].take();s[k]=json!(v);
            assert_eq!(config(2,s.as_object().unwrap()),Err(Error::Unsupported));s[k]=old;
        }
    }
    #[test] fn late_members_affect_only_the_nonadaptive_participation_quorum(){
        let mut s=json!({"bonus_gap":0,"bonus_min_points":1,"bonus_percent":70,
          "teams":[{"id":"a","name":"A","position":1,"scoring_members":1,"members":2,"active":1,"sum":10}]});
        let (r,_,eligible)=outcome(&s).unwrap();
        assert_eq!(r[0]["points"],10.0);assert!(!eligible);
        s["teams"][0]["members"]=json!(1);
        assert!(outcome(&s).unwrap().2);
    }
    #[test] fn only_current_frame_is_returned(){
        for (elapsed,phase,index,symbol) in [(0,"prepare",Value::Null,Value::Null),(4999,"prepare",Value::Null,Value::Null),
            (5000,"show",json!(1),json!("red")),(9000,"show",json!(2),json!("blue")),
            (20999,"show",json!(4),json!("green")),(21000,"answer",Value::Null,Value::Null)]{
            let view=snapshot(raw(elapsed,false)).unwrap();
            assert_eq!(view["phase"],phase);assert_eq!(view["index"],index);assert_eq!(view["symbol"],symbol);
            assert!(view["solution"].is_null());assert!(view["my_points"].is_null());
        }
        let view=snapshot(raw(22000,true)).unwrap();assert_eq!(view["phase"],"result");
        assert_eq!(view["solution"],json!(["red","blue","blue","green"]));assert_eq!(view["my_points"],10);
    }
    #[test] fn grade_uses_native_time_window_and_exact_match(){
        let a=["red","blue","blue","green"].map(String::from);
        assert!(matches!(grade(&raw(20999,false),&a),Err(Error::Closed)));
        assert_eq!(grade(&raw(21000,false),&a).unwrap(),(4,10));
        assert!(matches!(grade(&raw(66000,false),&a),Err(Error::Closed)));
    }
    #[test] fn standings_use_all_frozen_members(){
        let mut v=json!({"bonus_gap":0,"bonus_min_points":3,"bonus_percent":70,
          "teams":[{"id":"a","name":"A","position":1,"scoring_members":2,"members":2,"active":1,"sum":10},
                   {"id":"b","name":"B","position":2,"scoring_members":1,"members":1,"active":1,"sum":6}]});
        let (r,w,eligible)=outcome(&v).unwrap();
        assert_eq!(w.as_deref(),Some("b"));assert_eq!(r[0]["points"],6.0);assert_eq!(r[1]["points"],5.0);assert!(eligible);
        v["teams"].as_array_mut().unwrap().remove(1);
        assert!(!outcome(&v).unwrap().2);
    }
}
