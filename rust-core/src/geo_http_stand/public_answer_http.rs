//! Only for the disposable public-schema fixture. No fallback or public bind.
use super::{authenticate_with, body_json, enqueue_on, failure, jwt, public_answer, response, rpc,
    Call, Job, KeyCache, Problem, Reply, StartError, WorkerMode, MAX_QUEUE_SLOTS};
use axum::{extract::{Request, State, ws::WebSocketUpgrade}, http::{HeaderMap, StatusCode, Uri}, response::Response, routing::{get,post}, Router};
use postgres::{Client, Config};
use std::{future::Future, io, net::{Ipv4Addr, SocketAddr}, sync::{mpsc, Arc, Mutex}, time::Instant};
use tokio::net::TcpListener;

/// Only available in-process to the disposable benchmark harness; no HTTP
/// fields, request contents, player IDs or production metrics are exposed.
#[derive(Clone, Default)]
pub struct AnswerProfile(Arc<Mutex<Vec<AnswerSample>>>);

#[derive(Default, Clone, Copy)]
pub struct AnswerSample {
    pub queue_us: u64,
    pub execution_us: u64,
    pub begin_us: u64,
    pub context_us: u64,
    pub lock_us: u64,
    pub grade_us: u64,
    pub persist_us: u64,
    pub commit_us: u64,
}

impl AnswerProfile {
    pub(super) fn push(&self, sample: AnswerSample) {
        if let Ok(mut samples)=self.0.lock() {
            if samples.len()<1024 { samples.push(sample); }
        }
    }

    pub fn drain(&self) -> Vec<AnswerSample> {
        self.0.lock().map(|mut samples| std::mem::take(&mut *samples)).unwrap_or_default()
    }
}

pub(super) fn micros_between(start: Instant,end: Instant) -> u64 {
    u64::try_from(end.saturating_duration_since(start).as_micros()).unwrap_or(u64::MAX)
}

pub(super) fn micros(start: Instant) -> u64 {
    micros_between(start,Instant::now())
}

#[derive(Clone)]
struct Gate {
    verifier: Arc<KeyCache>,
    queue: mpsc::SyncSender<Job>,
    socket: Option<super::Gate>,
}

pub struct Bound {
    listener: TcpListener,
    router: Router,
    signal:Option<tokio::sync::watch::Sender<bool>>,
}

impl Bound {
    pub fn address(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
    }

    pub async fn serve(self, stop: impl Future<Output = ()> + Send + 'static) -> io::Result<()> {
        let signal=self.signal;
        axum::serve(self.listener, self.router).with_graceful_shutdown(async move {
            stop.await;
            if let Some(signal)=signal {let _=signal.send(true);}
        }).await
    }
}

/// Uses the existing RPC URL and JSON body on a separate IPv4 loopback listener.
/// A disposable PG database and explicit fixture marker are mandatory.
pub async fn bind(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize) -> Result<Bound, StartError> {
    bind_backend(verifier, cfg, port, workers, WorkerMode::RustAnswer, None,false).await
}

/// Comparison-only oracle: same TCP listener/decoder/queue, a distinct
/// fixture-only login, and the original SQL implementation.
pub async fn bind_legacy_oracle(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize) -> Result<Bound, StartError> {
    bind_backend(verifier, cfg, port, workers, WorkerMode::LegacyOracle, None,false).await
}

pub async fn bind_profiled(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize,
    oracle: bool, profile: AnswerProfile) -> Result<Bound, StartError> {
    let mode=if oracle { WorkerMode::LegacyOracle } else { WorkerMode::RustAnswer };
    bind_backend(verifier,cfg,port,workers,mode,Some(profile),false).await
}

/// Separate disposable listener with real PostgreSQL notifications and WebSockets.
pub async fn bind_realtime(verifier:Arc<KeyCache>,cfg:Config,port:u16,workers:usize)->Result<Bound,StartError>{
    bind_backend(verifier,cfg,port,workers,WorkerMode::RustAnswer,None,true).await
}

async fn bind_backend(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize, mode: WorkerMode,
    profile: Option<AnswerProfile>, realtime:bool) -> Result<Bound, StartError> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await.map_err(|_| StartError::Listener)?;
    let queue = super::start_workers(cfg.clone(), workers, MAX_QUEUE_SLOTS, None, mode, profile)?;
    let mut router=Router::new().route("/rest/v1/rpc/qwiz_submit_answer",post(submit));
    if matches!(mode,WorkerMode::RustAnswer) {
        router=router.route("/rest/v1/rpc/qwiz_party_state_read",post(member_view))
            .route("/rest/v1/rpc/qwiz_party_projection_read",post(projector_view))
            .route("/rest/v1/rpc/qwiz_geo_projection",post(geo_projection))
            .route("/rest/v1/rpc/qwiz_geo_read",post(geo_read))
            .route("/rest/v1/rpc/qwiz_geo_play",post(geo_play))
            .route("/rest/v1/rpc/qwiz_cinema_ready",post(cinema_ready))
            .route("/rest/v1/rpc/qwiz_my_question_result",post(question_verdict))
            .route("/rest/v1/rpc/qwiz_party_arcade_read",post(captain_read))
            .route("/rest/v1/rpc/qwiz_arcade_tap_once",post(tug_tap))
            .route("/rest/v1/rpc/qwiz_roulette_pick",post(roulette_pick))
            .route("/rest/v1/rpc/qwiz_noise_snapshot",post(noise_snapshot))
            .route("/rest/v1/rpc/qwiz_noise_claim",post(noise_claim))
            .route("/rest/v1/rpc/qwiz_noise_submit",post(noise_submit))
            .route("/rest/v1/rpc/qwiz_secret_code_state",post(secret_read))
            .route("/rest/v1/rpc/qwiz_secret_code_submit",post(secret_submit))
            .route("/rest/v1/rpc/qwiz_arcade_play",post(captain_flip))
            .route("/rest/v1/rpc/qwiz_vote_boost",post(captain_vote))
            .route("/rest/v1/rpc/qwiz_party_control_checked",post(host_control))
            .route("/rest/v1/rpc/org_next_join",post(join_by_code))
            .route("/rest/v1/rpc/qwiz_join_team",post(join_team))
            .route("/rest/v1/rpc/qwiz_lobby_action",post(lobby_action))
            .route("/rest/v1/rpc/org_next_assign",post(assign_team))
            .route("/rest/v1/rpc/qwiz_team_admin",post(election_settings))
            .route("/rest/v1/rpc/org_next_create_room",post(create_room))
            .route("/rest/v1/rpc/qwiz_studio",post(studio))
            .route("/rest/v1/rpc/qwiz_prepare_room",post(prepare_room))
            .route("/rest/v1/rpc/qwiz_prepare_room_mode",post(prepare_mode));
    }
    let (signal,socket)=if realtime {
        let event_queue=super::start_workers(cfg.clone(),2,32,None,mode,None)?;
        let (signal,stop)=tokio::sync::watch::channel(false);
        let port=listener.local_addr().map_err(|_|StartError::Listener)?.port();
        let hub=super::realtime::start(cfg,stop,port)?;
        router=router.route("/stand/room-events/ws",get(upgrade))
            .route("/rest/v1/rpc/qwiz_room_projector_ticket",post(projector_ticket));
        (Some(signal),Some(super::Gate{verifier:verifier.clone(),queue:queue.clone(),realtime:hub,event_queue}))
    }else{(None,None)};
    Ok(Bound { listener, router:router.with_state(Gate { verifier,queue,socket }),signal })
}

async fn upgrade(State(g):State<Gate>,uri:Uri,headers:HeaderMap,ws:WebSocketUpgrade)->Response{
    let Some(socket)=g.socket else{return failure(Problem::Denied);};
    super::realtime::upgrade(State(socket),uri,headers,ws).await
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct TicketRoom {p_room:String}
async fn projector_ticket(State(g):State<Gate>,r:Request)->Response{
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let p:TicketRoom=match body_json(&parts.headers,body).await{
        Ok(p)=>p,Err(error)=>return failure(error),
    };
    if !jwt::uuid(&p.p_room){return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::ProjectorTicket{room:p.p_room},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct GeoPlay {p_room:String,p_answer:Option<String>}
async fn geo_projection(State(g):State<Gate>,r:Request)->Response{
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let p:ReadLane=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
    if p.p_code.len()!=8 || !p.p_code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F')){return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::Projection{code:p.p_code},None).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e)
    }
}
async fn geo_read(State(g):State<Gate>,r:Request)->Response{geo_request(g,r,false).await}
async fn geo_play(State(g):State<Gate>,r:Request)->Response{geo_request(g,r,true).await}
async fn geo_request(g:Gate,r:Request,write:bool)->Response{
    use axum::http::{header,HeaderValue};
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(w)=>w,Err(e)=>return failure(e)};
    let call=if write{
        let p:GeoPlay=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||p.p_answer.as_ref().is_some_and(|a|a.is_empty()||a.len()>800){return failure(Problem::Input);}
        let Some(context)=rpc::one(&parts.headers,header::IF_MATCH).and_then(|v|rpc::context(&p.p_room,v)) else{return failure(Problem::Precondition)};
        let Some(id)=rpc::one(&parts.headers,"idempotency-key").and_then(jwt::hex::<16>) else{return failure(Problem::Precondition)};
        Call::Play{room:p.p_room,context,id,answer:p.p_answer}
    }else{
        let p:TicketRoom=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room){return failure(Problem::Input);} Call::Read{room:p.p_room}
    };
    match enqueue_on(&g.queue,call,Some(who)).await{
        Err(e)=>failure(e),Ok(ok)=>{
            let mut r=response(StatusCode::OK,ok.value);
            if let Some(tag)=ok.tag{r.headers_mut().insert(header::ETAG,tag);}
            if let Some(b)=ok.replayed{r.headers_mut().insert("x-qwiz-replayed",HeaderValue::from_static(if b{"true"}else{"false"}));}
            r
        }
    }
}

async fn submit(State(g): State<Gate>, r: Request) -> Response {
    let (parts, body) = r.into_parts();
    if parts.uri.query().is_some() { return failure(Problem::Input); }
    let identity = match authenticate_with(&g.verifier, &parts.headers) {
        Ok(identity) => identity,
        Err(error) => return failure(error),
    };
    let p: rpc::Ordinary = match body_json(&parts.headers, body).await {
        Ok(p) => p,
        Err(error) => return failure(error),
    };
    if !jwt::uuid(&p.p_room) { return failure(Problem::Input); }
    let call = Call::Ordinary { room: p.p_room, payload: p.p_payload };
    match enqueue_on(&g.queue, call, Some(identity)).await {
        Ok(reply) => response(StatusCode::OK, reply.value),
        Err(error) => failure(error),
    }
}


#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadLane { p_code: String }

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct CaptainFlip {p_room:String,p_action:String,p_tile:Option<u8>}


#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct NoiseSnapshot {p_code:Option<String>}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct NoiseClaim {p_attempt:Option<String>,p_instance:Option<String>}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct NoiseSubmit {p_attempt:Option<String>,p_slot:Option<i32>,p_quiet:Option<i32>,p_observed:Option<i32>,p_instance:Option<String>}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct TugTap {p_room:String,p_batch:String,p_count:i32}
async fn tug_tap(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:TugTap=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if !jwt::uuid(&p.p_room)||!jwt::uuid(&p.p_batch)||!(1..=6).contains(&p.p_count){return tug_failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::TugTap{room:p.p_room,batch:p.p_batch,count:p.p_count},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>tug_failure(e)
    }
}
fn tug_failure(e:Problem)->Response{
    // The existing client uses these SQL error messages to distinguish a
    // permanent rejection from a lost acknowledgement (which it must retry).
    let (status,code,message)=match e{
        Problem::Input=>(StatusCode::BAD_REQUEST,"invalid_request","Неверный пакет нажатий"),
        Problem::TapRate=>(StatusCode::TOO_MANY_REQUESTS,"tap_rate_limit","Слишком быстрые нажатия: часть не засчитана"),
        Problem::RoundClosed=>(StatusCode::CONFLICT,"round_closed","Время нажатий истекло"),
        Problem::Conflict=>(StatusCode::CONFLICT,"request_id_conflict","Пакет нажатий не удалось подтвердить"),
        _=>return failure(e),
    };
    response(status,serde_json::json!({"error":code,"message":message}))
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct RoulettePick {p_room:String,p_card:i32,p_slot:i32}
async fn roulette_pick(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:RoulettePick=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if !jwt::uuid(&p.p_room)||p.p_card<0||!(1..=8).contains(&p.p_slot){return failure(Problem::Input);}
    noise_reply(&g,Call::RoulettePick{room:p.p_room,card:p.p_card,slot:p.p_slot},Some(who)).await
}
async fn noise_snapshot(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=if parts.headers.contains_key(axum::http::header::AUTHORIZATION) {
        match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>Some(who),Err(e)=>return failure(e)}
    }else{None};
    let p:NoiseSnapshot=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    let Some(code)=p.p_code.filter(|code|code.len()==8&&code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F'))) else {
        return response(StatusCode::OK,serde_json::Value::Null);
    };
    noise_reply(&g,Call::NoiseRead{code},who).await
}

async fn noise_claim(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:NoiseClaim=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if p.p_attempt.as_deref().is_some_and(|x|!jwt::uuid(x))||p.p_instance.as_deref().is_some_and(|x|!jwt::uuid(x)){return failure(Problem::Input);}
    let (Some(attempt),Some(instance))=(p.p_attempt,p.p_instance) else {
        return response(StatusCode::OK,serde_json::Value::Bool(false));
    };
    noise_reply(&g,Call::NoiseClaim{attempt,instance},Some(who)).await
}

async fn noise_submit(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:NoiseSubmit=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if p.p_attempt.as_deref().is_some_and(|x|!jwt::uuid(x))||p.p_instance.as_deref().is_some_and(|x|!jwt::uuid(x)){return failure(Problem::Input);}
    let (Some(attempt),Some(slot),Some(quiet),Some(observed))=(p.p_attempt,p.p_slot,p.p_quiet,p.p_observed) else {
        return response(StatusCode::OK,serde_json::Value::Bool(false));
    };
    noise_reply(&g,Call::NoiseSubmit{attempt,slot,quiet,observed,instance:p.p_instance},Some(who)).await
}

async fn noise_reply(g:&Gate,call:Call,who:Option<jwt::Verified>)->Response {
    match enqueue_on(&g.queue,call,who).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}

async fn captain_read(State(g):State<Gate>,r:Request)->Response { arcade_read(g,r,true).await }
async fn secret_read(State(g):State<Gate>,r:Request)->Response { arcade_read(g,r,false).await }
async fn arcade_read(g:Gate,r:Request,arcade:bool)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=if parts.headers.contains_key(axum::http::header::AUTHORIZATION) {
        match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>Some(who),Err(e)=>return failure(e)}
    }else{None};
    let p:ReadLane=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if p.p_code.len()!=8 || !p.p_code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F')){
        return failure(Problem::Input);
    }
    match enqueue_on(&g.queue,Call::SecretRead{code:p.p_code,arcade},who).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretAnswer{p_room:String,p_answer:Vec<String>}
async fn secret_submit(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:SecretAnswer=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if !jwt::uuid(&p.p_room)||!(4..=8).contains(&p.p_answer.len())||p.p_answer.iter().any(|s|s.is_empty()||s.len()>64){return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::SecretSubmit{room:p.p_room,answer:p.p_answer},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}
async fn captain_flip(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:CaptainFlip=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    let Some(tile)=p.p_tile.filter(|&t|t<12) else{return failure(Problem::Input);};
    if !jwt::uuid(&p.p_room)||p.p_action!="flip" {return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::CaptainFlip{room:p.p_room,tile},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct CaptainVote {p_room:String,p_choice:String}

async fn captain_vote(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:CaptainVote=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if !jwt::uuid(&p.p_room)||p.p_choice.len()>32 {return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::BonusVote{room:p.p_room,choice:p.p_choice},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}

async fn question_verdict(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some() {return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let p:rpc::VerdictRead=match body_json(&parts.headers,body).await{
        Ok(p)=>p,Err(error)=>return failure(error),
    };
    if !jwt::uuid(&p.p_room) || p.p_index<0 {return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::OrdinaryVerdict{room:p.p_room,index:p.p_index},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}

async fn member_view(State(g):State<Gate>,r:Request)->Response {
    read_view(g,r,false).await
}

async fn projector_view(State(g):State<Gate>,r:Request)->Response {
    read_view(g,r,true).await
}

async fn read_view(g:Gate,r:Request,projector:bool)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some() { return failure(Problem::Input); }
    let identity=if projector {None} else {
        match authenticate_with(&g.verifier,&parts.headers) {
            Ok(identity)=>Some(identity),
            Err(error)=>return failure(error),
        }
    };
    let p: ReadLane=match body_json(&parts.headers,body).await {
        Ok(p)=>p,
        Err(error)=>return failure(error),
    };
    let code=if projector {p.p_code} else {p.p_code.trim().to_ascii_uppercase()};
    if code.len()!=8 || !code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F')) {
        return failure(Problem::Input);
    }
    match enqueue_on(&g.queue,Call::OrdinaryView{code,projector},identity).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct CinemaReadyLane {p_code:String,p_index:i32,p_expected:String,p_mode:String,p_key:Option<String>}
async fn cinema_ready(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some() {return failure(Problem::Input);}
    let p:CinemaReadyLane=match body_json(&parts.headers,body).await {
        Ok(p)=>p,Err(e)=>return failure(e),
    };
    if p.p_code.len()!=8 || !p.p_code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F'))
        || p.p_index<0 || p.p_expected.is_empty() || p.p_expected.len()>64
        || !matches!(p.p_mode.as_str(),"video"|"frame"|"skip")
        || p.p_key.as_deref().is_some_and(|k|!jwt::uuid(k)) {return failure(Problem::Input);}
    let identity=if parts.headers.contains_key(axum::http::header::AUTHORIZATION) {
        match authenticate_with(&g.verifier,&parts.headers) {Ok(who)=>Some(who),Err(e)=>return failure(e)}
    }else{None};
    let call=Call::CinemaReady{code:p.p_code,index:p.p_index,expected:p.p_expected,mode:p.p_mode,key:p.p_key};
    match enqueue_on(&g.queue,call,identity).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}

async fn join_by_code(State(g):State<Gate>,r:Request)->Response { enroll(g,r,false).await }
async fn join_team(State(g):State<Gate>,r:Request)->Response { enroll(g,r,true).await }
async fn enroll(g:Gate,r:Request,invitation:bool)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some() {return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers) {
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let p:rpc::JoinRoom=match body_json(&parts.headers,body).await {
        Ok(p)=>p,Err(error)=>return failure(error),
    };
    let code=p.p_code.trim().to_ascii_uppercase();
    if code.len()!=8||!code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F'))
        || (invitation && !p.p_team.as_deref().is_some_and(jwt::uuid))
        || (!invitation && (p.p_team.is_some()||p.p_inviter.is_some()))
        || p.p_inviter.as_deref().is_some_and(|p|!jwt::uuid(p))
    {return failure(Problem::Input);}
    let call=Call::OrdinaryJoin{code,name:p.p_name,group:p.p_group,team:p.p_team,inviter:p.p_inviter};
    match enqueue_on(&g.queue,call,Some(who)).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct LobbyAction { p_room:String,p_action:String,#[serde(default="empty_input")] p_input:serde_json::Value }
fn empty_input()->serde_json::Value { serde_json::json!({}) }
async fn lobby_action(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some() {return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers) {
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let p:LobbyAction=match body_json(&parts.headers,body).await {
        Ok(p)=>p,Err(error)=>return failure(error),
    };
    if !jwt::uuid(&p.p_room) {return failure(Problem::Input);}
    let Some(fields)=p.p_input.as_object() else {return failure(Problem::Input);};
    let input=match p.p_action.as_str() {
        "rename" if fields.len()==1=>match fields.get("name").and_then(serde_json::Value::as_str) {
            Some(name)=>Some(name.to_owned()),None=>return failure(Problem::Input),
        },
        "transfer"|"elect" if fields.len()==1=>match fields.get("player_id").and_then(serde_json::Value::as_str) {
            Some(id) if jwt::uuid(id)=>Some(id.to_owned()),_=>return failure(Problem::Input),
        },
        "rename"|"transfer"|"elect"=>return failure(Problem::Input),
        _ if fields.is_empty()=>None,
        _=>return failure(Problem::Input),
    };
    let call=Call::StandLobby{room:p.p_room,action:p.p_action,input};
    match enqueue_on(&g.queue,call,Some(who)).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct AssignTeam {p_room:String,p_player:String,p_team:serde_json::Value}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ElectionSettings {p_room:String,p_action:String,p_input:ElectionInput}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ElectionInput {mode:String,count:Option<i32>}
async fn assign_team(State(g):State<Gate>,r:Request)->Response {room_setup(g,r,false).await}
async fn election_settings(State(g):State<Gate>,r:Request)->Response {room_setup(g,r,true).await}
async fn room_setup(g:Gate,r:Request,settings:bool)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let call=if settings {
        let p:ElectionSettings=match body_json(&parts.headers,body).await{
            Ok(p)=>p,Err(error)=>return failure(error),
        };
        if !jwt::uuid(&p.p_room) {return failure(Problem::Input);}
        if p.p_action!="settings" || p.p_input.mode!="election" {return failure(Problem::Legacy);}
        if p.p_input.count.is_some_and(|n|!(1..=15).contains(&n)) {return failure(Problem::Input);}
        Call::StandRoomSetup{room:p.p_room,player:None,team:None,count:p.p_input.count}
    }else{
        let p:AssignTeam=match body_json(&parts.headers,body).await{
            Ok(p)=>p,Err(error)=>return failure(error),
        };
        if !jwt::uuid(&p.p_room)||!jwt::uuid(&p.p_player)||
            (!p.p_team.is_null() && !p.p_team.as_str().is_some_and(jwt::uuid)) {
            return failure(Problem::Input);
        }
        let team=p.p_team.as_str().map(str::to_owned);
        Call::StandRoomSetup{room:p.p_room,player:Some(p.p_player),team,count:None}
    };
    match enqueue_on(&g.queue,call,Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateRoom {p_quiz:String,p_title:serde_json::Value,#[serde(default="default_team_count")] p_teams:i32}
fn default_team_count()->i32 {4}
async fn create_room(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let p:CreateRoom=match body_json(&parts.headers,body).await{
        Ok(p)=>p,Err(error)=>return failure(error),
    };
    if !jwt::uuid(&p.p_quiz)||!(1..=15).contains(&p.p_teams)||(!p.p_title.is_null()&&!p.p_title.is_string()){
        return failure(Problem::Input);
    }
    let call=Call::StandCreate{quiz:p.p_quiz,title:p.p_title.as_str().map(str::to_owned),teams:p.p_teams};
    match enqueue_on(&g.queue,call,Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PrepareRoom {p_build:String,p_title:Option<String>,#[serde(default="default_team_count")] p_teams:i32}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PrepareMode {p_build:String,p_title:Option<String>,p_teams:i32,p_force_new:Option<bool>}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct StudioInput { p_action:String, #[serde(default="empty_studio_input")] p_input:serde_json::Value }
fn empty_studio_input()->serde_json::Value{serde_json::json!({})}
async fn studio(State(g):State<Gate>,r:Request)->Response{
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){Ok(w)=>w,Err(e)=>return failure(e)};
    let p:StudioInput=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
    if !matches!(p.p_action.as_str(),"overview"|"build_get"|"build_save"){return failure(Problem::Legacy);}
    if !p.p_input.is_object(){return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::StandStudio{action:p.p_action,input:p.p_input},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e)
    }
}
async fn prepare_room(State(g):State<Gate>,r:Request)->Response {prepare(g,r,false).await}
async fn prepare_mode(State(g):State<Gate>,r:Request)->Response {prepare(g,r,true).await}
async fn prepare(g:Gate,r:Request,mode:bool)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers){
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let (build,title,teams,force_new)=if mode {
        let p:PrepareMode=match body_json(&parts.headers,body).await{
            Ok(p)=>p,Err(error)=>return failure(error),
        };
        (p.p_build,p.p_title,p.p_teams,p.p_force_new.unwrap_or(false))
    }else{
        let p:PrepareRoom=match body_json(&parts.headers,body).await{
            Ok(p)=>p,Err(error)=>return failure(error),
        };
        (p.p_build,p.p_title,p.p_teams,false)
    };
    if !jwt::uuid(&build)||!(1..=15).contains(&teams){return failure(Problem::Input);}
    let call=Call::StandPrepare{build,title,teams,force_new};
    match enqueue_on(&g.queue,call,Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}
async fn host_control(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some() {return failure(Problem::Input);}
    let who=match authenticate_with(&g.verifier,&parts.headers) {
        Ok(who)=>who,Err(error)=>return failure(error),
    };
    let p:rpc::Control=match body_json(&parts.headers,body).await {
        Ok(p)=>p,Err(error)=>return failure(error),
    };
    if !jwt::uuid(&p.p_room)||jwt::hex::<16>(&p.p_revision).is_none() {
        return failure(Problem::Input);
    }
    let call=Call::Host{selector:p.p_room,revision:Some(p.p_revision),action:Some(p.p_action)};
    match enqueue_on(&g.queue,call,Some(who)).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),
        Err(error)=>failure(error),
    }
}

pub(super) fn dispatch_rust(adapter:&public_answer::PublicAnswer, conn:&mut Client,
    identity:Option<&jwt::Verified>,call:Call, sample:Option<&mut AnswerSample>)->Result<Reply,Problem> {
    if let Call::Projection{ref code}=call{
        let value=adapter.geo.projection(conn,code).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::Read{ref room}=call{
        return adapter.geo.call(conn,identity.ok_or(Problem::Token)?,room,None).map_err(answer_problem);
    }
    if let Call::Play{ref room,context,id,ref answer}=call{
        return adapter.geo.call(conn,identity.ok_or(Problem::Token)?,room,Some((context,id,answer.as_deref()))).map_err(answer_problem);
    }
    if let Call::TugTap{ref room,ref batch,count}=call{
        let value=super::public_tug::tap(conn,identity.ok_or(Problem::Token)?,room,batch,count).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::RoulettePick{ref room,card,slot}=call{
        let value=super::public_roulette::pick(conn,identity.ok_or(Problem::Token)?,room,card,slot).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::NoiseRead {ref code}=call {
        let value=super::public_noise::read(conn,code,identity).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::NoiseClaim {ref attempt,ref instance}=call {
        let value=super::public_noise::claim(conn,identity.ok_or(Problem::Token)?,attempt,instance).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::NoiseSubmit {ref attempt,slot,quiet,observed,ref instance}=call {
        let value=super::public_noise::submit(conn,identity.ok_or(Problem::Token)?,attempt,slot,quiet,observed,instance.as_deref()).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::SecretRead{ref code,arcade}=call {
        let value=adapter.captain.read(conn,code,identity,arcade).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::SecretSubmit{ref room,ref answer}=call{
        let value=adapter.captain.secret_submit(conn,identity.ok_or(Problem::Token)?,room,answer).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::BonusVote{ref room,ref choice}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.captain.vote(conn,who,room,choice).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::CaptainFlip{ref room,tile}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.captain.flip(conn,who,room,tile).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::CinemaReady{ref code,index,ref expected,ref mode,ref key}=call {
        let value=adapter.cinema_ready(conn,code,index,expected,mode,key.as_deref(),identity).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::OrdinaryVerdict{ref room,index}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.question_verdict(conn,who,room,index).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::OrdinaryView { ref code, projector }=call {
        let value=adapter.role_view(conn,code,projector,identity).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::OrdinaryJoin{ref code,ref name,ref group,ref team,ref inviter}=call {
        let who=identity.ok_or(Problem::Token)?;
        return match adapter.enroll(conn,who,code,name,group,team.as_deref(),inviter.as_deref()) {
            Ok(value)=>Ok(Reply{value,replayed:None,tag:None}),
            Err(error)=>Err(answer_problem(error)),
        };
    }
    if let Call::StandLobby { ref room,ref action,ref input }=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.lobby_action(conn,who,room,action,input.as_deref()).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::StandRoomSetup{ref room,ref player,ref team,count}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.room_setup(conn,who,room,player.as_deref(),team.as_deref(),count).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::StandCreate{ref quiz,ref title,teams}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.create_room(conn,who,quiz,title.as_deref(),teams).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::StandStudio{ref action,ref input}=call{
        let who=identity.ok_or(Problem::Token)?;
        let value=super::public_studio::action(conn,who,action,input).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::StandPrepare{ref build,ref title,teams,force_new}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.prepare_room(conn,who,build,title.as_deref(),teams,force_new).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::RoomEvents{ref room,after}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.events(conn,room,after,Some(who),None).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::ProjectorEvents{ref room,ref ticket,after}=call {
        let value=adapter.events(conn,room,after,None,Some(ticket)).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::ProjectorTicket{ref room}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.projector_ticket(conn,room,who).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::Host { ref selector, revision:Some(ref revision),action:Some(ref action) }=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.host_control(conn,who,selector,revision,action).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    dispatch(conn,identity,call,|conn,who,room,payload|adapter.submit_measured(conn,who,room,payload,sample))
}

pub(super) fn dispatch(
    conn: &mut Client, identity: Option<&jwt::Verified>, call: Call,
    run: impl FnOnce(&mut Client, &jwt::Verified, &str, &serde_json::Value)
        -> Result<serde_json::Value, public_answer::Error>,
) -> Result<Reply, Problem> {
    let identity = identity.ok_or(Problem::Token)?;
    let Call::Ordinary { room, payload } = call else { return Err(Problem::Input); };
    let value = run(conn,identity,&room,&payload).map_err(answer_problem)?;
    Ok(Reply { value, replayed:None, tag:None })
}

fn answer_problem(e:public_answer::Error)->Problem {
    use public_answer::Error;
    match e {
        Error::Session => Problem::Token,
        Error::Full => Problem::RoomFull,
        Error::Denied | Error::Ineligible => Problem::Denied,
        Error::Invalid => Problem::Input,
        Error::Closed => Problem::RoundClosed,
        Error::Stale => Problem::Stale,
        Error::StaleControl => Problem::StaleControl,
        Error::RequestConflict => Problem::Conflict,
        Error::FlagLocked => Problem::RoundFlag,
        Error::TimeFog => Problem::RoundTimeFog,
        Error::TapRate => Problem::TapRate,
        Error::Duplicate => Problem::RoundDuplicate,
        Error::Unsupported => Problem::Legacy,
        Error::Database | Error::NotIsolated => Problem::Database,
    }
}
