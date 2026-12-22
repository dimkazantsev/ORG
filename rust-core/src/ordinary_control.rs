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
 md5(jsonb_build_array(l.id,l.phase,l.generation,l.question_index,l.deadline_us,l.paused,l.pause_remaining_us,l.control_epoch,l.cinema_wait_us,l.cinema_mode)::text),
 (extract(epoch FROM w.at)*1000000)::bigint,
 EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a WHERE a.room=l.id AND a.kind IN ('secret','blitz','captain','roulette','noise','geography')),
 (SELECT t.stage FROM qwiz_round_stand.ordinary_activity a JOIN qwiz_round_stand.geography_timeline t USING(room,card) WHERE a.room=l.id AND a.kind='geography' AND t.ordinary_generation=l.generation),l.cinema_mode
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
    geo_lock:Statement,geo_pause:Statement,geo_resume:Statement,geo_shift:Statement,geo_mark:Statement,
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
            geo_lock:db.prepare(r#"SELECT t.geo_room,t.card,t.geo_generation,t.paused_at_us,g.paused,g.deadline_us,g.pause_remaining_ms
             FROM qwiz_round_stand.geography_timeline t
             JOIN qwiz_geo_stand.rooms g ON (g.id,g.card,g.generation)=(t.geo_room,t.card,t.geo_generation)
             WHERE t.room=$1::text::uuid AND t.ordinary_generation=$2 AND t.stage='playing' AND g.accepting
             FOR UPDATE OF t,g"#)?,
            geo_pause:db.prepare("UPDATE qwiz_geo_stand.rooms SET paused=true,pause_remaining_ms=$2 WHERE id=$1 AND NOT paused")?,
            geo_resume:db.prepare("UPDATE qwiz_geo_stand.rooms SET paused=false,deadline_us=$2,pause_remaining_ms=NULL WHERE id=$1 AND paused")?,
            geo_shift:db.prepare("UPDATE qwiz_geo_stand.runs SET updated_us=updated_us+$4 WHERE (room,card,generation)=($1,$2,$3) AND current_index<jsonb_array_length(deck)")?,
            geo_mark:db.prepare("UPDATE qwiz_round_stand.geography_timeline SET paused_at_us=$3 WHERE (room,card)=($1::text::uuid,$2) AND stage='playing'")?,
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
        let mut now:i64=row.get(10);
        let geo_stage:Option<&str>=row.get(12);
        let cinema_wait:Option<i64>=row.get(7);
        let cinema_mode:Option<&str>=row.get(13);
        let cinema_active=phase=="question"&&crate::ordinary_clock::cinema_question(&q)&&cinema_wait.is_some()&&matches!(cinema_mode,Some("waiting"|"video"|"frame"));
        let waiting=cinema_active&&cinema_mode==Some("waiting");
        if !matches!(phase.as_str(),"question"|"result"|"countdown"|"intermission")||!basic(&q)
            ||cinema_wait.is_some()&&!cinema_active||row.get::<_,Option<i64>>(8).is_some()
            ||phase=="question"&&q["kind"]=="video"&&!cinema_active
            ||if paused{remaining.is_none()||deadline.is_some()}else{(!waiting&&deadline.is_none())||waiting&&deadline.is_some()||remaining.is_some()}{
            return Err(Error::LegacyDeck)
        }
        if row.get::<_,bool>(11) && geo_stage.is_none() && action!="next" {return Err(Error::LegacyDeck)}
        if geo_stage.is_some()&&!matches!(action,"pause"|"resume"|"next"|"finish"){return Err(Error::LegacyDeck)}
        // The ordinary lock precedes the geo lock. A fresh wall clock after
        // waiting for in-flight answers prevents their time from being lost.
        if geo_stage==Some("playing")&&matches!((action,paused),("pause",false)|("resume",true)|("next",true)){
            let g=tx.query_opt(&self.geo_lock,&[&room,&generation])?.ok_or(Error::LegacyDeck)?;
            now=tx.query_one("SELECT (extract(epoch FROM clock_timestamp())*1000000)::bigint",&[])?.get(0);
            let geo:i64=g.get(0);let card:i32=g.get(1);let visit:i64=g.get(2);
            let paused_at:Option<i64>=g.get(3);
            if g.get::<_,bool>(4)!=paused{return Err(Error::Conflict)}
            if action=="pause"{
                let old=deadline.ok_or(Error::LegacyDeck)?;
                if paused_at.is_some()||g.get::<_,i64>(5)!=old||g.get::<_,Option<i64>>(6).is_some(){return Err(Error::Conflict)}
                let ms=old.saturating_sub(now).max(0)/1000;
                if tx.execute(&self.geo_pause,&[&geo,&ms])?!=1||tx.execute(&self.geo_mark,&[&room,&card,&Some(now)])?!=1{return Err(Error::Conflict)}
            }else{
                let at=paused_at.ok_or(Error::Conflict)?;
                let left=remaining.ok_or(Error::LegacyDeck)?;
                if g.get::<_,Option<i64>>(6)!=Some(left/1000){return Err(Error::Conflict)}
                let shift=now.saturating_sub(at).max(0);
                let end=now.checked_add(left.max(1000)).ok_or(Error::InvalidInput)?;
                tx.execute(&self.geo_shift,&[&geo,&card,&visit,&shift])?;
                if tx.execute(&self.geo_resume,&[&geo,&end])?!=1||tx.execute(&self.geo_mark,&[&room,&card,&None::<i64>])?!=1{return Err(Error::Conflict)}
                // Next can skip a question without leaving the visit. Install
                // the resumed deadline before invoking the shared transition.
                if action=="next"{tx.execute(&self.resume,&[&room,&end])?;}
            }
        }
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
                let left=if waiting{cinema_wait}else{deadline}.ok_or(Error::LegacyDeck)?.saturating_sub(now).max(0)/1000*1000;
                tx.execute(&self.pause,&[&room])?;
                tx.execute(&self.revision,&[&room,&Some(left)])?;
                reply(&phase,true)
            }
            "resume"=>{
                let end=now.checked_add(remaining.ok_or(Error::LegacyDeck)?.max(1000)).ok_or(Error::InvalidInput)?;
                if waiting{
                    tx.execute("UPDATE qwiz_round_stand.rooms SET paused=false,cinema_wait_us=$2 WHERE id=$1::text::uuid",&[&room,&end])?;
                }else{tx.execute(&self.resume,&[&room,&end])?;}
                tx.execute(&self.revision,&[&room,&None::<i64>])?;
                reply(&phase,false)
            }
            "reveal"|"next"=>{
                if action=="reveal"&&(paused||phase!="question"){return Err(Error::LegacyDeck)}
                let step=if action=="next"&&cinema_active{
                    // Host Next skips the clip and its result dwell, as on
                    // the original cinema path. Both transitions are atomic.
                    if self.transitions.apply(&mut tx,room,"question",&generation,index,q.clone(),now,true)?!=Step::Revealed{return Err(Error::LegacyDeck)}
                    self.transitions.apply(&mut tx,room,"result",&generation,index,q,now,true)?
                }else{self.transitions.apply(&mut tx,room,&phase,&generation,index,q,now,action=="next")?};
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
