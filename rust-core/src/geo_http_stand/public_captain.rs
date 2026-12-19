//! Public-schema fixture storage for the existing native Captain Duel engine.
use super::{jwt::Verified,public_answer::Error};
use crate::{bonus_pg_stand::{self,Tally},minigame::{Strategy,VoteStage}};
use crate::{captain_pg_stand::{flip_wire,icon},minigame::{self,Memory,MemorySnapshot,Mode,RankInput,TeamScore}};
use postgres::{Client,Statement};
use serde::Deserialize;
use serde_json::{json,Value};

pub(super) struct Captain {
    secret_material:Statement, secret_store:Statement, secret_lock:Statement, secret_save:Statement,
    open:Statement, read:Statement, lock:Statement, save:Statement,
    settlement:Statement, commit_settlement:Statement,
    lock_vote:Statement, save_vote:Statement, close_vote:Statement, next:Statement,
}

#[derive(Deserialize)]
struct Ballot {
    card:i32,
    winner:String,
    rival:Option<String>,
    target_name:Option<String>,
    viewer:Option<String>,
    members:i64,
    seconds:i32,
    elapsed:i64,
    counts:Value,
    my_strategy:Option<String>,
    my_effect:Option<String>,
    strategy_end:Value,
    full_end:Value,
}
impl Ballot {
    fn tally(&self)->Result<Tally,Error>{
        Tally::from_counts(self.members,self.counts.clone()).ok_or(Error::Database)
    }
    fn window(&self)->i64 {i64::from(self.seconds)*1_000_000}
    fn snapshot(&self)->Result<Value,Error>{
        let tally=self.tally()?;
        let stage=tally.stage(self.elapsed,self.window());
        let strategy=tally.strategy();
        let open=self.elapsed>=0&&self.elapsed<self.window()&&!tally.complete(self.elapsed,self.window());
        Ok(json!({"winner_team":self.winner,"team_members":self.members,"counts":tally.counts_for(stage),
            "my_choice":if stage==VoteStage::Strategy{&self.my_strategy}else{&self.my_effect},
            "stage":bonus_pg_stand::stage_name(stage),"strategy":strategy.map(bonus_pg_stand::strategy_name),
            "target_name":self.target_name,"open":open,"auto_vote_seconds":self.seconds,
            "can_vote":open&&self.viewer.is_some()&&(stage==VoteStage::Strategy||strategy.is_some()),
            "vote_ends_at":if stage==VoteStage::Strategy{&self.strategy_end}else{&self.full_end},"full_vote_ends_at":self.full_end}))
    }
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
            secret_material:db.prepare("SELECT public.qwiz_fixture_secret_material($1::text::uuid)")?,
            secret_store:db.prepare("SELECT public.qwiz_fixture_secret_store($1::text::uuid,$2::int,$3::jsonb)")?,
            secret_lock:db.prepare("SELECT public.qwiz_fixture_secret_lock($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            secret_save:db.prepare("SELECT public.qwiz_fixture_secret_save($1::text::uuid,$2::int,$3::text::uuid,$4::text::uuid,$5::jsonb,$6::int,$7::int)")?,
            open:db.prepare("SELECT public.qwiz_fixture_captain_open($1::text::uuid,$2::bool)")?,
            read:db.prepare("SELECT public.qwiz_fixture_captain_read($1::text,$2::text::uuid,$3::text::uuid,$4::bigint,$5::boolean)")?,
            lock:db.prepare("SELECT public.qwiz_fixture_captain_lock($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            save:db.prepare("SELECT public.qwiz_fixture_captain_save($1::text::uuid,$2::int,$3::text::uuid,$4::jsonb,$5::int,$6::int,$7::bigint,$8::int,$9::bigint)")?,
            settlement:db.prepare("SELECT public.qwiz_fixture_captain_settlement($1::text::uuid,$2::boolean)")?,
            commit_settlement:db.prepare("SELECT public.qwiz_fixture_captain_commit($1::text::uuid,$2::int,$3::text::uuid,$4::int,$5::jsonb,$6::bool)")?,
            lock_vote:db.prepare("SELECT public.qwiz_fixture_captain_vote_lock($1::text::uuid,$2::text::uuid,$3::text::uuid,$4::bigint)")?,
            save_vote:db.prepare("SELECT public.qwiz_fixture_captain_vote_save($1::text::uuid,$2::int,$3::text::uuid,$4,$5)")?,
            close_vote:db.prepare("SELECT public.qwiz_fixture_captain_vote_close($1::text::uuid,$2::int,$3,$4::text::uuid)")?,
            next:db.prepare("SELECT public.qwiz_fixture_captain_next($1::text::uuid)")?,
        })
    }

    pub(super) fn open(&self,db:&mut impl postgres::GenericClient,room:&str,manual:bool,secret:bool)->Result<bool,Error>{
        let opened:bool=db.query_one(&self.open,&[&room,&manual])?.get(0);
        // Both callers keep the Secret Code opener, roster and private session
        // inside the same transaction. Replayed intro reads never redraw.
        if opened && secret {
            let raw:Value=db.query_one(&self.secret_material,&[&room])?.get(0);
            let (n,code)=super::public_secret::draw(&raw)?;
            if !db.query_one(&self.secret_store,&[&room,&n,&code])?.get::<_,bool>(0){return Err(Error::Database);}
        }
        Ok(opened)
    }

    pub(super) fn secret_submit(&self,db:&mut Client,who:&Verified,room:&str,answer:&[String])->Result<Value,Error>{
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let mut tx=db.transaction()?;
        let data:Value=tx.query_one(&self.secret_lock,&[&room,&who.sub,&who.session_id,&expiry])?.get(0);
        check(&data)?;
        if data["already_submitted"]==true {tx.commit()?;return Ok(json!({"ok":true,"already_submitted":true}));}
        let (exact,points)=super::public_secret::grade(&data,answer)?;
        let card=data["card"].as_i64().and_then(|v|i32::try_from(v).ok()).ok_or(Error::Database)?;
        let player=data["player"].as_str().ok_or(Error::Denied)?;
        let team=data["team"].as_str().ok_or(Error::Denied)?;
        if !tx.query_one(&self.secret_save,&[&room,&card,&player,&team,&json!(answer),&exact,&points])?.get::<_,bool>(0){return Err(Error::Closed);}
        self.settle(&mut tx,room,false)?;
        tx.commit()?;Ok(json!({"ok":true,"submitted":true}))
    }

    fn settle(&self,tx:&mut postgres::Transaction<'_>,room:&str,manual_tug:bool)->Result<bool,Error>{
        let row:Option<Value>=tx.query_one(&self.settlement,&[&room,&manual_tug])?.get(0);
        let Some(row)=row else{return Ok(false);};
        let (card,points,ranking,winner,pending)=if row["mode"]=="sequence_memory" || row["mode"]=="tug" {
            let (ranking,winner,pending)=if row["mode"]=="tug"{super::public_tug::outcome(&row)?}else{super::public_secret::outcome(&row)?};
            let field=|key:&str|row[key].as_i64().and_then(|v|i32::try_from(v).ok()).ok_or(Error::Database);
            (field("card")?,field("rating_points")?,ranking,winner,pending)
        } else {
            let model:Settlement=serde_json::from_value(row).map_err(|_|Error::Database)?;
            let (ranking,winner,pending)=model.outcome();
            (model.card,model.rating_points,ranking,winner.map(str::to_owned),pending)
        };
        let applied:bool=tx.query_one(&self.commit_settlement,
            &[&room,&card,&winner,&points,&ranking,&pending])?.get(0);
        if !applied{return Err(Error::Database);}
        Ok(true)
    }

    pub(super) fn settle_due(&self,db:&mut Client,room:&str)->Result<(),Error>{
        let mut tx=db.transaction()?;
        self.settle(&mut tx,room,false)?;
        tx.commit()?;Ok(())
    }

    fn finish_vote(&self,tx:&mut postgres::Transaction<'_>,room:&str,ballot:&Ballot,tally:&Tally)->Result<(),Error>{
        let recipient=if tally.strategy()==Some(Strategy::Sabotage){ballot.rival.as_deref()}else{Some(ballot.winner.as_str())};
        let effect=tally.effect().filter(|_|recipient.is_some());
        let target=recipient.filter(|_|effect.is_some());
        let saved:bool=tx.query_one(&self.close_vote,&[&room,&ballot.card,&effect,&target])?.get(0);
        if !saved{return Err(Error::Closed);}
        Ok(())
    }

    fn resolve_due(&self,tx:&mut postgres::Transaction<'_>,room:&str,force_tug:bool)->Result<(),Error>{
        let raw:Value=tx.query_one(&self.lock_vote,&[&room,&None::<&str>,&None::<&str>,&None::<i64>])?.get(0);
        check(&raw)?;
        if raw["ballot"].is_null(){return Ok(());}
        let ballot:Ballot=serde_json::from_value(raw["ballot"].clone()).map_err(|_|Error::Database)?;
        let tally=ballot.tally()?;
        if force_tug||ballot.elapsed>=ballot.window()||tally.complete(ballot.elapsed,ballot.window()){
            self.finish_vote(tx,room,&ballot,&tally)?;
        }
        Ok(())
    }

    pub(super) fn manual_tug_next(&self,tx:&mut postgres::Transaction<'_>,room:&str)->Result<(),Error>{
        // The checked host control already locked the room and its revision.
        // Settle current taps first; an open ballot uses only existing votes.
        self.settle(tx,room,true)?;
        self.resolve_due(tx,room,true)
    }

    pub(super) fn vote_due(&self,db:&mut Client,room:&str)->Result<(),Error>{
        let mut tx=db.transaction()?;self.resolve_due(&mut tx,room,false)?;tx.commit()?;Ok(())
    }

    pub(super) fn next(&self,tx:&mut postgres::Transaction<'_>,room:&str)->Result<bool,Error>{
        self.resolve_due(tx,room,false)?;
        Ok(tx.query_one(&self.next,&[&room])?.get(0))
    }

    pub(super) fn vote(&self,db:&mut Client,who:&Verified,room:&str,choice:&str)->Result<Value,Error>{
        let selected=bonus_pg_stand::choice(choice).ok_or(Error::Invalid)?;
        let expiry=i64::try_from(who.exp).map_err(|_|Error::Session)?;
        let params:[&(dyn postgres::types::ToSql+Sync);4]=[&room,&who.sub,&who.session_id,&expiry];
        let mut tx=db.transaction()?;
        let raw:Value=tx.query_one(&self.lock_vote,&params)?.get(0);
        check(&raw)?;
        if raw["ballot"].is_null(){return Err(Error::Closed);}
        let ballot:Ballot=serde_json::from_value(raw["ballot"].clone()).map_err(|_|Error::Database)?;
        let player=ballot.viewer.as_deref().ok_or(Error::Denied)?;
        let tally=ballot.tally()?;
        if ballot.elapsed<0||ballot.elapsed>=ballot.window()||tally.complete(ballot.elapsed,ballot.window()){return Err(Error::Closed);}
        let stage=tally.stage(ballot.elapsed,ballot.window());
        if !tally.accepts(stage,selected,ballot.rival.is_some()){return Err(Error::Invalid);}
        let label=bonus_pg_stand::stage_name(stage);
        let fresh:Value=tx.query_one(&self.save_vote,&[&room,&ballot.card,&player,&label,&choice])?.get(0);
        let after:Ballot=serde_json::from_value(fresh).map_err(|_|Error::Database)?;
        let count=after.tally()?;
        if count.complete(after.elapsed,after.window())||after.elapsed>=after.window(){
            self.finish_vote(&mut tx,room,&after,&count)?;
        }
        tx.commit()?;Ok(json!({"ok":true,"stage":label,"choice":choice}))
    }

    pub(super) fn read(&self,db:&mut Client,code:&str,who:Option<&Verified>,arcade:bool)->Result<Value,Error>{
        let sub=who.map(|w|w.sub.as_str());
        let sid=who.map(|w|w.session_id.as_str());
        let expiry=who.map(|w|i64::try_from(w.exp).map_err(|_|Error::Session)).transpose()?;
        let mut raw:Value=db.query_one(&self.read,&[&code,&sub,&sid,&expiry,&!arcade])?.get(0);
        check(&raw)?;
        if raw["mode"]=="roulette_context" {
            if !arcade{return Ok(Value::Null);}
            if raw["settled"]!=true && raw["paused"]!=true && raw["now_us"].as_i64().ok_or(Error::Database)? >= raw["bet_us"].as_i64().ok_or(Error::Database)? {
                let room=raw["room_id"].as_str().ok_or(Error::Database)?;
                let card=i32::try_from(raw["card"].as_i64().ok_or(Error::Database)?).map_err(|_|Error::Database)?;
                super::public_roulette::settle_due(db,room,card)?;
                raw=db.query_one(&self.read,&[&code,&sub,&sid,&expiry,&!arcade])?.get(0);
                check(&raw)?;
            }
            return super::public_roulette::snapshot(&raw);
        }
        if raw["settlement_due"]==true {
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            self.settle_due(db,room)?;
            raw=db.query_one(&self.read,&[&code,&sub,&sid,&expiry,&!arcade])?.get(0);
            check(&raw)?;
        }
        if raw["vote_due"]==true{
            let room=raw["room_id"].as_str().ok_or(Error::Database)?;
            self.vote_due(db,room)?;
            raw=db.query_one(&self.read,&[&code,&sub,&sid,&expiry,&!arcade])?.get(0);
            check(&raw)?;
        }
        if !arcade {
            return if raw["mode"]=="sequence_memory" {super::public_secret::snapshot(raw["secret"].take())} else {Ok(Value::Null)};
        }
        let ballot:Option<Ballot>=serde_json::from_value(raw["ballot"].clone()).map_err(|_|Error::Database)?;
        let vote=ballot.map(|p|p.snapshot()).transpose()?;
        if raw["mode"]=="tug" {
            let teams=if raw["awarded_at"].is_null(){super::public_tug::outcome(&raw)?.0}else{raw["teams"].take()};
            return Ok(json!({"mode":"tug","running":raw["running"],"card_position":raw["card_position"],
                "started_at":raw["started_at"],"ends_at":raw["ends_at"],"server_now":raw["server_now"],
                "awarded_at":raw["awarded_at"],"teams":teams,"mine":raw["mine"],"vote":vote,
                "winner_team":raw["winner_team"],"awards":raw["awards"],"bonus_pending":raw["bonus_pending"],
                "question":null,"consensus":null,"extra":{}}));
        }
        if raw["mode"]=="sequence_memory" {
            let secret=super::public_secret::snapshot(raw["secret"].take())?;
            return Ok(json!({"mode":"sequence_memory","running":raw["running"],"card_position":raw["card_position"],
                "started_at":raw["started_at"],"ends_at":raw["ends_at"],"server_now":raw["server_now"],
                "awarded_at":raw["awarded_at"],"teams":raw["teams"],"mine":raw["mine"],"vote":vote,
                "winner_team":raw["winner_team"],"awards":raw["awards"],"bonus_pending":raw["bonus_pending"],
                "secret_code":secret,"question":null,"consensus":null,"extra":{}}));
        }
        let now=raw["now_us"].as_i64().ok_or(Error::Database)?;
        let board:Option<Board>=serde_json::from_value(raw["board"].clone()).map_err(|_|Error::Unsupported)?;
        let (tiles,pairs,moves,completed_ms)=if let Some(board)=board{
            let completed_ms=board.completed_us.zip(raw["start_us"].as_i64()).map(|(end,start)|(end-start).max(0)/1000);
            (board.tiles(now)?,board.matched.len()/2,board.moves,completed_ms)
        }else{(json!([]),0,0,None)};
        Ok(json!({"mode":"captain","running":raw["running"],"card_position":raw["card_position"],
            "started_at":raw["started_at"],"ends_at":raw["ends_at"],"server_now":raw["server_now"],
            "awarded_at":raw["awarded_at"],"teams":raw["teams"],"mine":raw["mine"],"vote":vote,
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
            self.settle(&mut tx,room,false)?;
        }
        tx.commit()?;
        Ok(reply)
    }
}
