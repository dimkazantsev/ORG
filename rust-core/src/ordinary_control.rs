//! Explicitly opted-in ordinary host controls on disposable PostgreSQL only.
use crate::{geo_pg_stand::Error, geo_phase_pg::Host, ordinary_clock::{basic, Step, Transitions}};
use postgres::{Client, Statement};
use serde_json::{json, Value};

const LOCK: &str = r#"
WITH locked AS MATERIALIZED (
 SELECT r.*,d.pause_remaining_us,d.control_epoch,s.not_after
 FROM qwiz_round_stand.rooms r
 JOIN qwiz_round_stand.display d ON d.room=r.id
 JOIN qwiz_round_stand.clock_rooms c ON c.room=r.id
 JOIN qwiz_geo_stand.host_admins a ON a.user_id=d.owner_id
 JOIN qwiz_geo_stand.auth_sessions s ON s.user_id=a.user_id AND s.id=$1
 WHERE r.id=$4::text::uuid AND d.owner_id=$2
 FOR UPDATE OF r,d FOR SHARE OF c,a,s
), wall AS MATERIALIZED (SELECT clock_timestamp() AS at FROM locked)
SELECT l.phase,l.generation,l.question_index,l.paused,l.deadline_us,l.question,l.pause_remaining_us,
 l.cinema_wait_us,l.flag_unlock_us,
 md5(jsonb_build_array(l.id,l.phase,l.generation,l.question_index,l.deadline_us,l.paused,l.pause_remaining_us,l.control_epoch)::text),
 (extract(epoch FROM w.at)*1000000)::bigint,
 EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a WHERE a.room=l.id AND a.kind IN ('secret','blitz','captain','roulette','noise','geography'))
FROM locked l CROSS JOIN wall w
WHERE (l.not_after IS NULL OR l.not_after>w.at) AND w.at<to_timestamp($3::bigint::double precision)
"#;
const PAUSE: &str = "UPDATE qwiz_round_stand.rooms SET paused=true,deadline_us=NULL WHERE id=$1::text::uuid";
const RESUME: &str = "UPDATE qwiz_round_stand.rooms SET paused=false,deadline_us=$2 WHERE id=$1::text::uuid";
const REVISION: &str = "UPDATE qwiz_round_stand.display SET pause_remaining_us=$2,control_epoch=control_epoch+1 WHERE room=$1::text::uuid";
pub(crate) struct Control {
    by_code:Statement, by_id:Statement, lock:Statement,
    pause:Statement,resume:Statement,revision:Statement,transitions:Transitions,
    rewind:crate::ordinary_rewind::Rewind,
}
impl Control {
    pub(crate) fn attach(db:&mut Client)->Result<Option<Self>,Error>{
        let available:bool=db.query_one("SELECT to_regclass('qwiz_round_stand.clock_rooms') IS NOT NULL AND to_regclass('qwiz_round_stand.display') IS NOT NULL",&[])?.get(0);
        if !available{return Ok(None)}
        Ok(Some(Self{
            by_code:db.prepare("SELECT EXISTS(SELECT FROM qwiz_round_stand.display WHERE code=$1)")?,
            by_id:db.prepare("SELECT EXISTS(SELECT FROM qwiz_round_stand.display WHERE room=$1::text::uuid)")?,
            lock:db.prepare(LOCK)?,pause:db.prepare(PAUSE)?,resume:db.prepare(RESUME)?,
            revision:db.prepare(REVISION)?,transitions:Transitions::attach(db)?,
            rewind:crate::ordinary_rewind::Rewind::attach(db)?,
        }))
    }
    pub(crate) fn owns(&self,db:&mut Client,selector:&str,by_id:bool)->Result<bool,Error>{
        Ok(db.query_one(if by_id{&self.by_id}else{&self.by_code},&[&selector])?.get(0))
    }
    pub(crate) fn apply(&self,db:&mut Client,who:Host<'_>,room:&str,action:&str,revision:&str)->Result<Value,Error>{
        let mut tx=db.transaction()?;
        let row=tx.query_opt(&self.lock,&[&who.sid,&who.sub,&who.expiry,&room])?.ok_or(Error::Denied)?;
        if revision!=row.get::<_,&str>(9){return Err(Error::StaleControl)}
        let phase:String=row.get(0);
        let generation:String=row.get(1);
        let index:i32=row.get(2);
        let paused:bool=row.get(3);
        let deadline:Option<i64>=row.get(4);
        let q:Value=row.get(5);
        let remaining:Option<i64>=row.get(6);
        let now:i64=row.get(10);
        if !matches!(phase.as_str(),"question"|"result"|"countdown"|"intermission")||!basic(&q)
            ||row.get::<_,Option<i64>>(7).is_some()||row.get::<_,Option<i64>>(8).is_some()
            ||if paused{remaining.is_none()||deadline.is_some()}else{deadline.is_none()||remaining.is_some()}{
            return Err(Error::LegacyDeck)
        }
        if row.get::<_,bool>(11) && action!="next" {return Err(Error::LegacyDeck)}
        let reply=|phase:&str,paused:bool|json!({"phase":phase,"paused":paused});
        let result=match action{
            "finish"=>{
                self.transitions.finish_early(&mut tx,room,&phase,index,&q,now)?;
                tx.execute(&self.revision,&[&room,&None::<i64>])?;
                reply("finished",false)
            }
            "back"=>{
                if phase=="intermission"{return Err(Error::LegacyDeck)}
                let result=self.rewind.apply(&mut tx,room,index,&q,now)?;
                tx.execute(&self.revision,&[&room,&None::<i64>])?;
                result
            }
            "pause" if paused=>return Ok(reply(&phase,true)),
            "resume" if !paused=>return Ok(reply(&phase,false)),
            "pause"=>{
                // Match the live pause resolution: floor to milliseconds.
                let left=deadline.ok_or(Error::LegacyDeck)?.saturating_sub(now).max(0)/1000*1000;
                tx.execute(&self.pause,&[&room])?;
                tx.execute(&self.revision,&[&room,&Some(left)])?;
                reply(&phase,true)
            }
            "resume"=>{
                let end=now.checked_add(remaining.ok_or(Error::LegacyDeck)?.max(1000)).ok_or(Error::InvalidInput)?;
                tx.execute(&self.resume,&[&room,&end])?;
                tx.execute(&self.revision,&[&room,&None::<i64>])?;
                reply(&phase,false)
            }
            "reveal"|"next"=>{
                if action=="reveal"&&(paused||phase!="question"){return Err(Error::LegacyDeck)}
                let step=self.transitions.apply(&mut tx,room,&phase,&generation,index,q,now,action=="next")?;
                let target=match step{Step::Revealed=>"result",Step::NextQuestion=>"question",Step::RoundStats|Step::Activity=>"intermission",Step::RoundIntro=>"countdown",Step::Finished=>"finished",_=>return Err(Error::LegacyDeck)};
                if paused{
                    // Transition already installed its deadline; only remove pause.
                    tx.execute("UPDATE qwiz_round_stand.rooms SET paused=false WHERE id=$1::text::uuid",&[&room])?;
                }
                tx.execute(&self.revision,&[&room,&None::<i64>])?;
                reply(target,false)
            }
            _=>return Err(Error::LegacyDeck),
        };
        tx.commit()?;
        Ok(result)
    }
}
