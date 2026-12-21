//! Stand-only WebSocket invalidations. No gameplay mutations or private state
//! on this transport. Every delivered cursor page rechecks authorization.
use super::{enqueue_on, failure, jwt, Call, Gate, Problem, StartError, StoreTarget};
use axum::{
    extract::{State, ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade}},
    http::{header, HeaderMap, Uri},
    response::Response,
};
use postgres::{Config, fallible_iterator::FallibleIterator};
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
impl Hub{
    pub(super) fn connection_slots(&self)->Arc<Semaphore>{self.slots.clone()}
}
fn stopped(stop:&watch::Receiver<bool>)->bool{
    *stop.borrow()||stop.has_changed().is_err()
}
pub(super) fn start(cfg:Config,stop:watch::Receiver<bool>,port:u16)->Result<Hub,StartError>{
    start_target(StoreTarget::Local(cfg),stop,port)
}
pub(super) fn start_target(mut cfg:StoreTarget,stop:watch::Receiver<bool>,port:u16)->Result<Hub,StartError>{
    cfg.listener_defaults(port);
    let (hints,_)=broadcast::channel(256);
    let (sender,signal)=(hints.clone(),stop.clone());
    let (ready,started)=mpsc::sync_channel(1);
    thread::Builder::new().name("qwiz-room-listen".into()).spawn(move||{
        let mut ready=Some(ready);
        while !stopped(&signal){
            let connection=cfg.connect().and_then(|mut c|{
                c.batch_execute("LISTEN qwiz_room_events_v1").map_err(|_|StartError::Database)?;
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
    fn call(&self,room:&str,after:i64,preview:bool)->(Call,Option<jwt::Verified>){
        match self{
            Self::Member(who)=>(Call::RoomEvents{room:room.to_owned(),after},Some(who.clone())),
            Self::Projector(ticket)=>(Call::ProjectorEvents{room:room.to_owned(),ticket:*ticket,after,preview},None),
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
// The loopback ingress constructs this header only when opening a public
// first-group socket. It is not proof by itself: the first frame still must
// carry a valid Rust-signed guest credential for the exact same room.
fn admitted_guest(headers:&HeaderMap,preview_play:bool)->Result<Option<String>,()>{
    let mut values=headers.get_all("x-qwiz-admitted-guest-room").iter();
    let Some(value)=values.next()else{return Ok(None)};
    if !preview_play||values.next().is_some(){return Err(())}
    let room=value.to_str().ok().filter(|s|jwt::uuid(s)).ok_or(())?;
    Ok(Some(room.to_owned()))
}
pub(super) async fn upgrade(State(g):State<Gate>,uri:Uri,headers:HeaderMap,ws:WebSocketUpgrade)->Response{
    if uri.query().is_some()||!origin_ok(&headers){return failure(Problem::Denied)}
    let Ok(group_room)=admitted_guest(&headers,g.preview_play)else{return failure(Problem::Denied)};
    let Ok(permit)=g.realtime.slots.clone().try_acquire_owned()else{return failure(Problem::Busy)};
    ws.max_message_size(8192).max_frame_size(8192)
        .write_buffer_size(0).max_write_buffer_size(65536)
        .on_upgrade(move|socket|async move{
            let _permit=permit;
            serve(g,socket,group_room).await;
        })
}
async fn close(socket:&mut WebSocket,code:u16,reason:&'static str){
    let _=timeout(SEND,socket.send(Message::Close(Some(CloseFrame{code,reason:reason.into()})))).await;
}
enum RefreshError{Problem(Problem),Disconnected,Stopping,ReadOnly}
impl From<Problem> for RefreshError{fn from(p:Problem)->Self{Self::Problem(p)}}

// Do not leave disconnected sockets waiting for a DB permit. Dropping this
// future also drops the queued job's reply receiver; workers skip unstarted
// cancelled jobs. Already-running read-only SQL remains bounded by DB timeout.
async fn read_page(g:&Gate,socket:&mut WebSocket,credential:&Credential,room:&str,cursor:i64,
    stop:&mut watch::Receiver<bool>,pong:&mut Instant)->Result<serde_json::Value,RefreshError>{
    let (call,identity)=credential.call(room,cursor,g.preview_play);
    let read=async{
        let _permit=g.realtime.reads.acquire().await.map_err(|_|Problem::Busy)?;
        enqueue_on(&g.event_queue,call,identity).await.map(|reply|reply.value)
    };
    tokio::pin!(read);
    loop{
        if stopped(stop){return Err(RefreshError::Stopping)}
        tokio::select!{
            biased;
            _=stop.changed()=>return Err(RefreshError::Stopping),
            inbound=socket.recv()=>match inbound{
                Some(Ok(Message::Pong(p))) if p.as_ref()==b"qwiz"=>*pong=Instant::now(),
                Some(Ok(Message::Ping(_)|Message::Pong(_)))=>{},
                Some(Ok(Message::Close(_)))|None|Some(Err(_))=>return Err(RefreshError::Disconnected),
                _=>return Err(RefreshError::ReadOnly),
            },
            page=&mut read=>return page.map_err(Into::into),
        }
    }
}
async fn refresh(g:&Gate,socket:&mut WebSocket,credential:&Credential,room:&str,cursor:&mut i64,initial:bool,
    stop:&mut watch::Receiver<bool>,pong:&mut Instant)->Result<(),RefreshError>{
    for index in 0..8{
        // Fair async admission; the permit is released before socket writes.
        let page=read_page(g,socket,credential,room,*cursor,stop,pong).await?;
        let next=page["next"].as_i64().filter(|v|(0..=MAX_CURSOR).contains(v)).ok_or(Problem::Database)?;
        let more=page["more"].as_bool().ok_or(Problem::Database)?;
        let reset=page["reset"].as_bool().ok_or(Problem::Database)?;
        if (initial&&index==0)||reset||next!=*cursor{
            tokio::select!{
                _=stop.changed()=>return Err(RefreshError::Stopping),
                sent=timeout(SEND,socket.send(Message::Text(page.to_string().into())))=>{
                    sent.map_err(|_|Problem::Busy)?.map_err(|_|Problem::Busy)?;
                }
            }
        }
        *cursor=next;
        if !more{return Ok(())}
    }
    // Bounded replay; a continuously advancing or slow connection reconnects
    // from its last received cursor rather than accumulating a write queue.
    Err(Problem::Busy.into())
}
async fn send_pages(g:&Gate,socket:&mut WebSocket,credential:&Credential,room:&str,cursor:&mut i64,initial:bool,
    stop:&mut watch::Receiver<bool>,pong:&mut Instant)->bool{
    match timeout(REFRESH,refresh(g,socket,credential,room,cursor,initial,stop,pong)).await{
        Ok(Ok(()))=>true,
        Ok(Err(RefreshError::Disconnected))=>false,
        Ok(Err(RefreshError::Stopping))=>{close(socket,1001,"server stopping").await;false},
        Ok(Err(RefreshError::ReadOnly))=>{close(socket,1008,"read only").await;false},
        Ok(Err(RefreshError::Problem(Problem::Denied|Problem::Token)))=>{close(socket,1008,"unauthorized").await;false},
        _=>{close(socket,1013,"resync required").await;false},
    }
}
fn member_allowed(who:&jwt::Verified,room:&str,preview:bool,group:Option<&str>)->bool {
    match group {
        Some(approved)=>preview&&room==approved&&who.guest.as_ref().is_some_and(|scope|scope.room==approved),
        None=>who.guest.as_ref().is_none_or(|scope|preview&&scope.room==room),
    }
}
async fn serve(g:Gate,mut socket:WebSocket,group_room:Option<String>){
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
        Auth::Member{token}=>g.verifier.verify(&token).ok()
            .filter(|who| member_allowed(who,&sub.room,g.preview_play,group_room.as_deref()))
            .map(Credential::Member),
        Auth::Projector{ticket}=>if group_room.is_none(){jwt::hex::<32>(&ticket).map(Credential::Projector)}else{None},
    };
    let Some(credential)=credential else{close(&mut socket,1008,"unauthorized").await;return};
    let room=sub.room;let mut cursor=sub.after;
    let mut pong=Instant::now();
    if !send_pages(&g,&mut socket,&credential,&room,&mut cursor,true,&mut stop,&mut pong).await{return}
    let mut heartbeat=interval_at(tokio::time::Instant::now()+HEARTBEAT,HEARTBEAT);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Delay);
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
                if !send_pages(&g,&mut socket,&credential,&room,&mut cursor,false,&mut stop,&mut pong).await{return}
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
                if !send_pages(&g,&mut socket,&credential,&room,&mut cursor,false,&mut stop,&mut pong).await{return}
            },
        }
    }
}


#[cfg(test)]
mod public_guest_scope_tests {
    use super::*;
    const ROOM:&str="00000000-0000-4000-8000-000000000001";
    const WRONG:&str="00000000-0000-4000-8000-000000000002";
    const H:&str="x-qwiz-admitted-guest-room";
    #[test]
    fn first_group_socket_requires_exact_signed_guest_scope() {
        let owner=jwt::Verified {sub:ROOM.to_owned(),session_id:WRONG.to_owned(),exp:1,guest:None};
        let guest=jwt::Verified {guest:Some(jwt::GuestScope {room:ROOM.to_owned(),code:"AA22EF19".to_owned()}),..owner.clone()};
        assert!(member_allowed(&owner,ROOM,true,None));
        assert!(!member_allowed(&owner,ROOM,true,Some(ROOM)));
        assert!(member_allowed(&guest,ROOM,true,Some(ROOM)));
        assert!(!member_allowed(&guest,WRONG,true,Some(ROOM)));
        assert!(!member_allowed(&guest,ROOM,true,Some(WRONG)));
        assert!(!member_allowed(&guest,ROOM,false,Some(ROOM)));
    }
    #[test]
    fn first_group_socket_header_is_exact_and_opt_in() {
        let mut headers=HeaderMap::new();
        assert_eq!(admitted_guest(&headers,false),Ok(None));
        headers.append(H,axum::http::HeaderValue::from_static(ROOM));
        assert!(admitted_guest(&headers,false).is_err());
        assert_eq!(admitted_guest(&headers,true),Ok(Some(ROOM.to_owned())));
        headers.append(H,axum::http::HeaderValue::from_static(ROOM));
        assert!(admitted_guest(&headers,true).is_err());
        headers.insert(H,axum::http::HeaderValue::from_static("malformed"));
        assert!(admitted_guest(&headers,true).is_err());
    }
}
