//! Interactive geography in the existing UUID room. No shadow room or score.
use super::{jwt::Verified,public_answer::Error,rpc,QuestionContext,Reply};
use crate::{geo_phase,geography::{Catalog,History,Mode,PlanSeed,Region,RestoredDeck,Run,StepInput}};
use postgres::{Client,Statement};
use serde::Deserialize;
use serde_json::{json,Value};

pub(super) fn config(index:usize,card:&Value)->Result<Value,Error>{
    let s=&card["settings"];
    let modes=s["geo_modes"].as_array().filter(|a|!a.is_empty()&&a.len()<=8).ok_or(Error::Unsupported)?;
    if modes.iter().any(|v|v.as_str().and_then(Mode::parse).is_none()){return Err(Error::Unsupported);}
    for k in ["team_cap","player_cap"]{
        if !s[k].is_null()&&s[k]!=""{geo_phase::int(s,k,0).map_err(|_|Error::Unsupported)?;}
    }
    let count=if s["geo_count"]==""{15}else{geo_phase::int(s,"geo_count",15).map_err(|_|Error::Unsupported)?.clamp(1,89)};
    let seconds=geo_phase::geo_question_seconds(s).map_err(|_|Error::Unsupported)?;
    let answer=geo_phase::int(s,"answer_seconds",8).map_err(|_|Error::Unsupported)?.clamp(1,30);
    let active=geo_phase::Activity{card:index,title:String::new(),kind:"card_intro".into(),settings:json!({"queued_kind":"round","queued_settings":s})};
    let card:geo_phase::Card=serde_json::from_value(card.clone()).map_err(|_|Error::Unsupported)?;
    let duration=geo_phase::from_cards(&active,Some(&card),None,0).map_err(|_|Error::Unsupported)?
        .and_then(|n|n.seconds).ok_or(Error::Unsupported)?;
    Ok(json!({"card":index,"geo_modes":modes,"count":count,"seconds":seconds,"answer":answer,"duration":duration}))
}

#[derive(Deserialize)]
struct Entry{id:String,name:String,capital:String,fd:String,kind:String,flag:Option<String>,neighbors:Vec<String>}
pub(super) struct Geography{
    catalog:Vec<Entry>,context:Statement,save:Statement,receipt:Statement,projection:Statement,
}
impl Geography{
    pub(super) fn attach(db:&mut Client)->Result<Self,Error>{
        let catalog:Value=db.query_one("SELECT public.qwiz_fixture_geo_catalog()",&[])?.get(0);
        let catalog=serde_json::from_value(catalog).map_err(|_|Error::Database)?;
        Ok(Self{catalog,context:db.prepare("SELECT public.qwiz_fixture_geo_context($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint,$5::boolean,$6::bytea)")?,
            save:db.prepare("SELECT public.qwiz_fixture_geo_save($1::text::uuid,$2::text::uuid,$3::int,$4::jsonb,$5::int,$6::int,$7::int,$8::bigint,$9::int,$10::boolean)")?,
            receipt:db.prepare("SELECT public.qwiz_fixture_geo_record($1::text::uuid,$2::text::uuid,$3::bytea,$4::jsonb,$5::jsonb)")?,
            projection:db.prepare("SELECT public.qwiz_fixture_geo_projection($1::text)")?})
    }
    pub(super) fn projection(&self,db:&mut Client,code:&str)->Result<Value,Error>{
        Ok(db.query_one(&self.projection,&[&code])?.get(0))
    }
    fn generate(&self,modes:&[Mode],n:i32,room:&str,player:&str,card:i32,prior:&Value)->Result<Value,Error>{
        let neighbors=self.catalog.iter().map(|r|r.neighbors.iter().map(String::as_str).collect::<Vec<_>>()).collect::<Vec<_>>();
        let rows=self.catalog.iter().zip(&neighbors).map(|(r,neighbors)|Region{id:&r.id,name:&r.name,capital:&r.capital,
            district:&r.fd,kind:&r.kind,flag:r.flag.as_deref(),neighbors}).collect::<Vec<_>>();
        let catalog=Catalog::new(&rows).map_err(|_|Error::Unsupported)?;
        let uuid=|s:&str|u128::from_str_radix(&s.replace('-',""),16).map_err(|_|Error::Database);
        let history=prior.as_array().ok_or(Error::Database)?.iter().map(|row|{
            Ok(History{region:row["region"].as_str().ok_or(Error::Database)?,
                mode:row["mode"].as_str().and_then(Mode::parse).ok_or(Error::Unsupported)?})
        }).collect::<Result<Vec<_>,Error>>()?;
        let plans=catalog.plan(modes,Some(n),&history,PlanSeed{room:uuid(room)?,player:uuid(player)?,card_position:card as u32}).map_err(|_|Error::Unsupported)?;
        let tasks=catalog.seal(&plans).map_err(|_|Error::Database)?;
        Ok(Value::Array(tasks.iter().zip(&plans).map(|(task,p)|{
            let s=task.stored();let r=p.region;
            let name=match s.mode{Mode::Locate=>"locate",Mode::Identify=>"identify",Mode::Capital=>"capital",Mode::Flag=>"flag",
                Mode::Silhouette=>"silhouette",Mode::Neighbour=>"neighbour",Mode::Detective=>"detective",Mode::District=>"district"};
            json!({"region":r.id,"name":r.name,"capital":r.capital,"district":r.district,"region_type":r.kind,"flag":r.flag,
                "mode":name,"answer":s.answer,"options":s.options.iter().map(|o|json!({"id":o.id,"text":o.text})).collect::<Vec<_>>()})
        }).collect()))
    }
    pub(super) fn call(&self,db:&mut Client,who:&Verified,room:&str,write:Option<(QuestionContext,[u8;16],Option<&str>)>)->Result<Reply,Error>{
        let mut tx=db.transaction()?;
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let id=write.as_ref().map(|(_,i,_)|i.as_slice());
        let src:Value=tx.query_one(&self.context,&[&room,&who.sub,&who.session_id,&expiry,&write.is_some(),&id])?.get(0);
        if let Some(e)=src["error"].as_str(){return Err(match e{"session"=>Error::Session,"unsupported"=>Error::Unsupported,_=>Error::Denied});}
        let request=write.map(|(c,_,ans)|json!([c.generation,c.card,c.index,ans]));
        if let Some(v)=src.get("receipt").filter(|v|!v.is_null()){
            if Some(&v["request"])!=request.as_ref(){return Err(Error::RequestConflict);}
            let reply=v["response"].clone();
            let tag=write.as_ref().and_then(|(prior,_,_)|
                if reply["finished"]==false&&reply["open"]==true{
                    reply["index"].as_i64().and_then(|ix|i32::try_from(ix).ok()).map(|index|rpc::tag(room,QuestionContext{index,..*prior}))
                }else{None});
            return Ok(Reply{value:reply,replayed:Some(true),tag});
        }
        let no_tag=|value|Ok(Reply{value,replayed:None,tag:None});
        if src["active"]!=true{
            if src["eligible"]==false{return Ok(Reply{value:src,replayed:write.map(|_|false),tag:None});}
            return if write.is_some(){Err(Error::Stale)}else{no_tag(src)};
        }
        let num=|key:&str|src[key].as_i64().ok_or(Error::Database);
        let i32v=|v:&Value|i32::try_from(v.as_i64().ok_or(Error::Database)?).map_err(|_|Error::Database);
        let cfg=&src["cfg"];let card=i32v(&cfg["card"])?;let player=src["player"].as_str().ok_or(Error::Database)?;
        let index=i32v(&src["index"])?;
        let ctx=QuestionContext{generation:num("generation")?,card,index};
        if write.is_some_and(|(c,_,_)|c!=ctx){return Err(Error::Stale);}
        let now=num("now_us")?;let seconds=i32v(&cfg["seconds"])? as u32;
        let remaining=i32v(&src["remaining"])? as u32;let paused=src["paused"]==true;
        let new=src["tasks"].is_null();
        let needs_write=||Ok(Reply{value:json!({"active":true,"_write_required":true}),replayed:None,tag:Some(rpc::tag(room,ctx))});
        if new && write.is_none(){return needs_write();}
        let modes=cfg["geo_modes"].as_array().ok_or(Error::Database)?.iter()
           .map(|v|v.as_str().and_then(Mode::parse).ok_or(Error::Unsupported)).collect::<Result<Vec<_>,_>>()?;
        let tasks=if new{self.generate(&modes,i32v(&cfg["count"])?,room,player,card,&src["history"])?}else{src["tasks"].clone()};
        let json=tasks.to_string();let deck=RestoredDeck::decode(&json,&modes).map_err(|_|Error::Unsupported)?;
        let run=Run{index:index as usize,score:i32v(&src["score"])?,correct:i32v(&src["correct"])? as u32,updated_us:num("updated_us")?};
        let answer=write.and_then(|(_,_,a)|a);
        let plan=deck.plan_step(run,StepInput{now_us:now,room_remaining_secs:remaining,question_seconds:seconds,paused,answer},
            |id|self.catalog.iter().find(|r|r.id==id).map(|r|r.name.as_str())).map_err(|_|Error::Unsupported)?;
        if plan.timed_out && write.is_none(){return needs_write();}
        let next=plan.next;let next_index=next.index as i32;
        let reveal=plan.reveal.map(|r|json!({"correct":r.correct,"correct_text":r.correct_text,"correct_region_id":r.correct_region_id,"selected_region_id":r.selected_region_id}));
        let question=plan.question_index.map(|i|{
            let value=deck.public_json(i).map_err(|_|Error::Unsupported)?.ok_or(Error::Database)?;
            serde_json::from_str::<Value>(&value).map_err(|_|Error::Database)
        }).transpose()?;
        let finished=next.index==deck.len();
        let reply=json!({"active":true,"open":plan.was_open,"paused":paused,"remaining":plan.remaining_secs,"index":next_index,
            "total":deck.len(),"question_seconds":seconds,"answer_seconds":cfg["answer"],"score":next.score,"correct":next.correct,
            "finished":finished,"last_correct":plan.last_correct,"timed_out":plan.timed_out,"last_award":plan.points_delta,
            "last_answer":reveal,"question":question});
        if let (Some(key),Some(req))=(id,request){
            if new || next!=run{
                tx.query_one(&self.save,&[&room,&player,&card,&new.then_some(&tasks),&next_index,&next.score,&(next.correct as i32),
                    &next.updated_us,&plan.points_delta,&(finished&&(plan.check_early_finish||plan.timed_out))])?;
            }
            tx.query_one(&self.receipt,&[&room,&player,&key,&req,&reply])?;
        }
        tx.commit()?;
        let tag=(!finished&&plan.was_open).then(||rpc::tag(room,QuestionContext{index:next_index,..ctx}));
        Ok(Reply{value:reply,replayed:write.map(|_|false),tag})
    }
}
