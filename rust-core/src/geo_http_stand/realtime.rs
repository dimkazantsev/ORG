//! Stand-only WebSocket invalidations. No gameplay mutations or private state
//! on this transport. Every delivered cursor page rechecks authorization.
use super::{enqueue_on, failure, jwt, Call, Gate, Problem, StartError};
use axum::{
    extract::{State, ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade}},
    http::{header, HeaderMap, Uri},
    response::Response,
};
use postgres::{Config, NoTls, fallible_iterator::FallibleIterator};
use serde::Deserialize;
use std::{sync::{Arc, mpsc}, thread, time::{Duration, Instant}};
use tokio::sync::{broadcast, watch, Semaphore};
use tokio::time::{interval_at, timeout, MissedTickBehavior};

const CONNECTIONS:usize=128;
const MAX_CURSOR:i64=9_007_199_254_740_991;
const SEND:Duration=Duration::from_secs(2);
const AUTH:Duration=Duration::from_secs(5);
const REFRESH:Duration=Duration::from_secs(8);
const HEARTBEAT:Duration=Duration::from_secs(15);

#[derive(Clone)]
pub(super) struct Hub{
    hints:broadcast::Sender<Option<String>>,
    slots:Arc<Semaphore>,
    reads:Arc<Semaphore>,
    stop:watch::Receiver<bool>,
}
fn stopped(stop:&watch::Receiver<bool>)->bool{
    *stop.borrow()||stop.has_changed().is_err()
}
pub(super) fn start(mut cfg:Config,stop:watch::Receiver<bool>,port:u16)->Result<Hub,StartError>{
    cfg.application_name(&format!("qwiz-room-listen-{port}")).connect_timeout(Duration::from_secs(5))
        .options("-c statement_timeout=6000 -c lock_timeout=4000");
    let (hints,_)=broadcast::channel(256);
    let (sender,signal)=(hints.clone(),stop.clone());
    let (ready,started)=mpsc::sync_channel(1);
    thread::Builder::new().name("qwiz-room-listen".into()).spawn(move||{
        let mut ready=Some(ready);
        while !stopped(&signal){
            let connection=cfg.connect(NoTls).and_then(|mut c|{
                c.batch_execute("LISTEN qwiz_room_events_v1")?;
                Ok(c)
            });
            let mut c=match connection{
                Ok(c)=>c,
                Err(_)=>{
                    if let Some(ready)=ready.take(){let _=ready.send(false);return}
                    thread::sleep(Duration::from_millis(500));continue
                }
            };
            if let Some(ready)=ready.take(){
                if ready.send(true).is_err(){return}
            }else{
                // Notifications are only hints. A connection gap always
                // causes cursor recovery, even if no new writes arrive.
                let _=sender.send(None);
            }
            loop{
                if stopped(&signal){return}
                let next=c.notifications().timeout_iter(Duration::from_millis(100)).next();
                match next{
                    Ok(Some(n)) if jwt::uuid(n.payload())=>{let _=sender.send(Some(n.payload().to_owned()));},
                    Ok(_)=>{},
                    Err(_)=>break,
                }
            }
        }
    }).map_err(|_|StartError::Database)?;
    if started.recv_timeout(Duration::from_secs(10))!=Ok(true){return Err(StartError::Database)}
    Ok(Hub{hints,slots:Arc::new(Semaphore::new(CONNECTIONS)),reads:Arc::new(Semaphore::new(2)),stop})
}

#[derive(Deserialize)]
#[serde(tag="kind",deny_unknown_fields)]
enum Auth{
    #[serde(rename="member")] Member{token:String},
    #[serde(rename="projector")] Projector{ticket:String},
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Subscribe{
    room:String,after:i64,auth:Auth,
}
enum Credential{
    Member(jwt::Verified),Projector([u8;32]),
}
impl Credential{
    fn call(&self,room:&str,after:i64)->(Call,Option<jwt::Verified>){
        match self{
            Self::Member(who)=>(Call::RoomEvents{room:room.to_owned(),after},Some(jwt::Verified{
                sub:who.sub.clone(),session_id:who.session_id.clone(),exp:who.exp,
            })),
            Self::Projector(ticket)=>(Call::ProjectorEvents{room:room.to_owned(),ticket:*ticket,after},None),
        }
    }
}
// The disposable server accepts local browser origins only. Non-browser
// clients without Origin still need a valid first-message credential.
fn origin_ok(headers:&HeaderMap)->bool{
    let mut values=headers.get_all(header::ORIGIN).iter();
    let Some(first)=values.next()else{return true};
    if values.next().is_some(){return false}
    first.to_str().ok().and_then(|s|s.parse::<Uri>().ok()).is_some_and(|u|
        matches!(u.scheme_str(),Some("http"|"https"))&&matches!(u.host(),Some("127.0.0.1"|"localhost"))
        &&u.authority().is_some_and(|a|!a.as_str().contains('@'))
        &&u.path()=="/"&&u.query().is_none())
}
pub(super) async fn upgrade(State(g):State<Gate>,uri:Uri,headers:HeaderMap,ws:WebSocketUpgrade)->Response{
    if uri.query().is_some()||!origin_ok(&headers){return failure(Problem::Denied)}
    let Ok(permit)=g.realtime.slots.clone().try_acquire_owned()else{return failure(Problem::Busy)};
    ws.max_message_size(8192).max_frame_size(8192)
        .write_buffer_size(0).max_write_buffer_size(65536)
        .on_upgrade(move|socket|async move{
            let _permit=permit;
            serve(g,socket).await;
        })
}
async fn close(socket:&mut WebSocket,code:u16,reason:&'static str){
    let _=timeout(SEND,socket.send(Message::Close(Some(CloseFrame{code,reason:reason.into()})))).await;
}
async fn refresh(g:&Gate,socket:&mut WebSocket,credential:&Credential,room:&str,cursor:&mut i64,initial:bool)->Result<(),Problem>{
    for index in 0..8{
        let (call,identity)=credential.call(room,*cursor);
        // Fair asynchronous admission, release before writing to the socket.
        // A slow client must never hold a DB permit while sending a frame.
        let page={
            let _permit=g.realtime.reads.acquire().await.map_err(|_|Problem::Busy)?;
            enqueue_on(&g.event_queue,call,identity).await?.value
        };
        let next=page["next"].as_i64().filter(|v|(0..=MAX_CURSOR).contains(v)).ok_or(Problem::Database)?;
        let more=page["more"].as_bool().ok_or(Problem::Database)?;
        let reset=page["reset"].as_bool().ok_or(Problem::Database)?;
        if (initial&&index==0)||reset||next!=*cursor{
            timeout(SEND,socket.send(Message::Text(page.to_string().into()))).await
                .map_err(|_|Problem::Busy)?.map_err(|_|Problem::Busy)?;
        }
        *cursor=next;
        if !more{return Ok(())}
    }
    // Bounded replay; a continuously advancing or slow connection reconnects
    // from its last received cursor rather than accumulating a write queue.
    Err(Problem::Busy)
}
async fn send_pages(g:&Gate,socket:&mut WebSocket,credential:&Credential,room:&str,cursor:&mut i64,initial:bool)->bool{
    match timeout(REFRESH,refresh(g,socket,credential,room,cursor,initial)).await{
        Ok(Ok(()))=>true,
        Ok(Err(Problem::Denied|Problem::Token))=>{close(socket,1008,"unauthorized").await;false},
        _=>{close(socket,1013,"resync required").await;false},
    }
}
async fn serve(g:Gate,mut socket:WebSocket){
    let mut stop=g.realtime.stop.clone();
    let mut hints=g.realtime.hints.subscribe();
    let first=tokio::select!{
        _=stop.changed()=>return,
        v=timeout(AUTH,socket.recv())=>v,
    };
    let Ok(Some(Ok(Message::Text(raw))))=first else{
        close(&mut socket,1008,"subscription required").await;return
    };
    let Ok(sub)=serde_json::from_str::<Subscribe>(&raw)else{
        close(&mut socket,1008,"invalid subscription").await;return
    };
    if !jwt::uuid(&sub.room)||!(0..=MAX_CURSOR).contains(&sub.after){
        close(&mut socket,1008,"invalid subscription").await;return
    }
    let credential=match sub.auth{
        Auth::Member{token}=>g.verifier.verify(&token).ok().map(Credential::Member),
        Auth::Projector{ticket}=>jwt::hex::<32>(&ticket).map(Credential::Projector),
    };
    let Some(credential)=credential else{close(&mut socket,1008,"unauthorized").await;return};
    let room=sub.room;let mut cursor=sub.after;
    if !send_pages(&g,&mut socket,&credential,&room,&mut cursor,true).await{return}
    let mut heartbeat=interval_at(tokio::time::Instant::now()+HEARTBEAT,HEARTBEAT);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut pong=Instant::now();
    loop{
        if stopped(&stop){close(&mut socket,1001,"server stopping").await;return}
        tokio::select!{
            _=stop.changed()=>{close(&mut socket,1001,"server stopping").await;return}
            inbound=socket.recv()=>match inbound{
                Some(Ok(Message::Pong(p))) if p.as_ref()==b"qwiz"=>pong=Instant::now(),
                Some(Ok(Message::Ping(_)|Message::Pong(_)))=>{},
                Some(Ok(Message::Close(_)))|None|Some(Err(_))=>return,
                _=>{close(&mut socket,1008,"read only").await;return}
            },
            _=heartbeat.tick()=>{
                if pong.elapsed()>HEARTBEAT*2+Duration::from_secs(5){close(&mut socket,1001,"heartbeat timeout").await;return}
                // Recheck access even when the room is idle; also covers a
                // lost notification or disconnected LISTEN session.
                if !send_pages(&g,&mut socket,&credential,&room,&mut cursor,false).await{return}
                if !matches!(timeout(SEND,socket.send(Message::Ping(Vec::from(&b"qwiz"[..]).into()))).await,Ok(Ok(()))){return}
            },
            event=hints.recv()=>{
                match event{
                    Ok(Some(id)) if id!=room=>continue,
                    Err(broadcast::error::RecvError::Closed)=>return,
                    _=>{},
                }
                // Coalesce bursts; the durable journal, not notifications,
                // is authoritative. Subscribe before reading to avoid a gap.
                tokio::time::sleep(Duration::from_millis(40)).await;
                for _ in 0..256{
                    match hints.try_recv(){
                        Ok(_)|Err(broadcast::error::TryRecvError::Lagged(_))=>{},
                        _=>break,
                    }
                }
                if !send_pages(&g,&mut socket,&credential,&room,&mut cursor,false).await{return}
            },
        }
    }
}
