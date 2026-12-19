//! Public-schema fixture storage for the existing native Captain Duel engine.
use super::{jwt::Verified,public_answer::Error};
use crate::{captain_pg_stand::{flip_wire,icon},minigame::{self,Memory,MemorySnapshot,Mode,RankInput,TeamScore}};
use postgres::{Client,Statement};
use serde::Deserialize;
use serde_json::{json,Value};

pub(super) struct Captain {
    open:Statement, read:Statement, lock:Statement, save:Statement,
    settlement:Statement, commit_settlement:Statement,
}

#[derive(Deserialize)]
struct Settlement {
    card:i32,
    start_us:i64,
    rating_points:i32,
    bonus_gap:i32,
    bonus_min_points:i32,
    teams:Vec<TeamResult>,
}
#[derive(Deserialize)]
struct TeamResult {
    id:String,
    name:String,
    position:u32,
    members:u32,
    pairs:u8,
    moves:u32,
    completed_us:Option<i64>,
}
impl Settlement {
    fn outcome(&self)->(Value,Option<&str>,bool) {
        let scores=self.teams.iter().enumerate().map(|(i,team)|TeamScore{
            team:i as u32,position:team.position,
            score:minigame::captain_score(team.pairs,team.completed_us.map(|end|end.saturating_sub(self.start_us).max(0))),
            moves:team.moves,support:0,roster:team.members,
        }).collect::<Vec<_>>();
        let ranked=minigame::rank_teams(Mode::Captain,false,&scores);
        let winner=ranked.first().filter(|row|row.points_tenths>0);
        let winner_id=winner.map(|row|self.teams[row.team as usize].id.as_str());
        let rank_input=winner.map(|r|{
            let team=&self.teams[r.team as usize];
            RankInput{points_tenths:r.points_tenths,active:u32::from(team.moves>0),members:team.members}
        });
        let bonus_pending=minigame::bonus_eligible(Mode::Captain,true,rank_input,ranked.get(1).map(|p|p.points_tenths),
            None,Some(self.bonus_gap),Some(self.bonus_min_points));
        let ranking=ranked.iter().map(|row|{
            let team=&self.teams[row.team as usize];
            json!({"id":team.id,"name":team.name,"place":row.place,"points":row.points_tenths as f64/10.0,
                "active":u32::from(team.moves>0),"members":team.members})
        }).collect::<Vec<_>>();
        (json!(ranking),winner_id,bonus_pending)
    }
}

#[derive(Deserialize)]
struct Board {
    deck:[u8;12],
    matched:Vec<u8>,
    first_tile:Option<u8>,
    second_tile:Option<u8>,
    hide_us:Option<i64>,
    moves:u32,
    completed_us:Option<i64>,
}
impl Board {
    fn memory(&self)->Result<Memory,Error>{
        let mut matched=0;
        for &i in &self.matched {
            if i>=12 || matched&(1<<i)!=0{return Err(Error::Unsupported);}
            matched|=1<<i;
        }
        if self.completed_us.is_some()!=(matched==4095){return Err(Error::Unsupported);}
        Memory::restore(self.deck,MemorySnapshot{matched,first:self.first_tile,second:self.second_tile,
            hide_until:self.hide_us,moves:self.moves}).ok_or(Error::Unsupported)
    }

    fn tiles(&self,now:i64)->Result<Value,Error>{
        let snap=self.memory()?.snapshot();
        let hidden=snap.hide_until.is_some_and(|until|now>=until);
        let tiles=(0..12).map(|i|{
            let matched=snap.matched&(1<<i)!=0;
            let open=!hidden&&(snap.first==Some(i)||snap.second==Some(i));
            let face=if matched||open{icon(self.deck[i as usize])}else{None};
            json!({"index":i,"icon":face,"matched":matched,"open":open})
        }).collect::<Vec<_>>();
        Ok(json!(tiles))
    }
}
fn check(raw:&Value)->Result<(),Error>{
    match raw["error"].as_str(){
        Some("session")=>Err(Error::Session),Some("denied")=>Err(Error::Denied),
        Some("closed")=>Err(Error::Closed),Some(_)=>Err(Error::Unsupported),None=>Ok(()),
    }
}
impl Captain {
    pub(super) fn attach(db:&mut Client)->Result<Self,Error>{
        Ok(Self {
            open:db.prepare("SELECT public.qwiz_fixture_captain_open($1::text::uuid)")?,
            read:db.prepare("SELECT public.qwiz_fixture_captain_read($1::text,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            lock:db.prepare("SELECT public.qwiz_fixture_captain_lock($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            save:db.prepare("SELECT public.qwiz_fixture_captain_save($1::text::uuid,$2::int,$3::text::uuid,$4::jsonb,$5::int,$6::int,$7::bigint,$8::int,$9::bigint)")?,
            settlement:db.prepare("SELECT public.qwiz_fixture_captain_settlement($1::text::uuid)")?,
            commit_settlement:db.prepare("SELECT public.qwiz_fixture_captain_commit($1::text::uuid,$2::int,$3::text::uuid,$4::int,$5::jsonb,$6::bool)")?,
        })
    }

    pub(super) fn open(&self,tx:&mut postgres::Transaction<'_>,room:&str)->Result<bool,Error>{
        Ok(tx.query_one(&self.open,&[&room])?.get(0))
    }

    fn settle(&self,tx:&mut postgres::Transaction<'_>,room:&str)->Result<bool,Error>{
        let row:Option<Value>=tx.query_one(&self.settlement,&[&room])?.get(0);
        let Some(row)=row else{return Ok(false);};
        let model:Settlement=serde_json::from_value(row).map_err(|_|Error::Database)?;
        let (ranking,winner,pending)=model.outcome();
        let applied:bool=tx.query_one(&self.commit_settlement,
            &[&room,&model.card,&winner,&model.rating_points,&ranking,&pending])?.get(0);
        if !applied{return Err(Error::Database);}
        Ok(true)
    }

    pub(super) fn settle_due(&self,db:&mut Client,room:&str)->Result<(),Error>{
        let mut tx=db.transaction()?;
        self.settle(&mut tx,room)?;
        tx.commit()?;Ok(())
    }

    pub(super) fn read(&self,db:&mut Client,code:&str,who:Option<&Verified>)->Result<Value,Error>{
        let sub=who.map(|w|w.sub.as_str());
        let sid=who.map(|w|w.session_id.as_str());
        let expiry=who.map(|w|i64::try_from(w.exp).map_err(|_|Error::Session)).transpose()?;
        let mut raw:Value=db.query_one(&self.read,&[&code,&sub,&sid,&expiry])?.get(0);
        check(&raw)?;
        if raw["settlement_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            self.settle_due(db,room)?;
            raw=db.query_one(&self.read,&[&code,&sub,&sid,&expiry])?.get(0);
            check(&raw)?;
        }
        let now=raw["now_us"].as_i64().ok_or(Error::Database)?;
        let board:Option<Board>=serde_json::from_value(raw["board"].clone()).map_err(|_|Error::Unsupported)?;
        let (tiles,pairs,moves,completed_ms)=if let Some(board)=board{
            let completed_ms=board.completed_us.zip(raw["start_us"].as_i64()).map(|(end,start)|(end-start).max(0)/1000);
            (board.tiles(now)?,board.matched.len()/2,board.moves,completed_ms)
        }else{(json!([]),0,0,None)};
        Ok(json!({"mode":"captain","running":raw["running"],"card_position":raw["card_position"],
            "started_at":raw["started_at"],"ends_at":raw["ends_at"],"server_now":raw["server_now"],
            "awarded_at":raw["awarded_at"],"teams":raw["teams"],"mine":raw["mine"],"vote":null,
            "winner_team":raw["winner_team"],"awards":raw["awards"],"bonus_pending":raw["bonus_pending"],
            "extra":{"kind":"memory","captain":!raw["board"].is_null(),"tiles":tiles,"pairs":pairs,
                "moves":moves,"completed_ms":completed_ms,"players":raw["players"]}}))
    }

    pub(super) fn flip(&self,db:&mut Client,who:&Verified,room:&str,tile:u8)->Result<Value,Error>{
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.transaction()?;
        let row:Value=tx.query_one(&self.lock,&[&room,&who.sub,&who.session_id,&expiry])?.get(0);
        check(&row)?;
        let now=row["now_us"].as_i64().ok_or(Error::Database)?;
        let model:Board=serde_json::from_value(row["board"].clone()).map_err(|_|Error::Unsupported)?;
        let mut board=model.memory()?;
        let before=board.snapshot();
        let mut completed=model.completed_us;
        let reply=flip_wire(&mut board,tile,now,&mut completed).map_err(|_|Error::Invalid)?;
        let after=board.snapshot();
        if before!=after {
            let card=i32::try_from(row["card_position"].as_u64().ok_or(Error::Database)?).map_err(|_|Error::Database)?;
            let player=row["player_id"].as_str().ok_or(Error::Database)?;
            let matched=json!((0..12).filter(|i|after.matched&(1<<i)!=0).collect::<Vec<_>>());
            let moves=i32::try_from(after.moves).map_err(|_|Error::Invalid)?;
            let saved:bool=tx.query_one(&self.save,&[&room,&card,&player,&matched,&after.first.map(i32::from),
                &after.second.map(i32::from),&after.hide_until,&moves,&completed])?.get(0);
            if !saved{return Err(Error::Closed);}
        }
        if model.completed_us.is_none()&&completed.is_some(){
            self.settle(&mut tx,room)?;
        }
        tx.commit()?;
        Ok(reply)
    }
}
