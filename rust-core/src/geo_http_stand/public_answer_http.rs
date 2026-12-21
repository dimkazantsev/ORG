//! Only for the disposable public-schema fixture. No fallback or public bind.
use super::{authenticate_with, body_json, enqueue_on, failure, jwt, public_answer, response, rpc,
    Call, Job, KeyCache, Problem, Reply, StartError, StoreTarget, WorkerMode, MAX_QUEUE_SLOTS};
use axum::{extract::{Request, State, ws::WebSocketUpgrade}, http::{header, HeaderMap, StatusCode, Uri}, response::Response, routing::{get,post}, Router};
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
    preview_play: bool,
}

fn native_identity(g:&Gate,headers:&HeaderMap)->Result<jwt::Verified,Problem>{
    let who=authenticate_with(&g.verifier,headers)?;
    if who.guest.is_some()&&!g.preview_play{return Err(Problem::Denied);}
    Ok(who)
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
    bind_backend(verifier, StoreTarget::Local(cfg), port, workers, WorkerMode::RustAnswer, None,false,false,None).await
}

/// Comparison-only oracle: same TCP listener/decoder/queue, a distinct
/// fixture-only login, and the original SQL implementation.
pub async fn bind_legacy_oracle(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize) -> Result<Bound, StartError> {
    bind_backend(verifier, StoreTarget::Local(cfg), port, workers, WorkerMode::LegacyOracle, None,false,false,None).await
}

pub async fn bind_profiled(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize,
    oracle: bool, profile: AnswerProfile) -> Result<Bound, StartError> {
    let mode=if oracle { WorkerMode::LegacyOracle } else { WorkerMode::RustAnswer };
    bind_backend(verifier,StoreTarget::Local(cfg),port,workers,mode,Some(profile),false,false,None).await
}

/// Separate disposable listener with real PostgreSQL notifications and WebSockets.
pub async fn bind_realtime(verifier:Arc<KeyCache>,cfg:Config,port:u16,workers:usize)->Result<Bound,StartError>{
    bind_backend(verifier,StoreTarget::Local(cfg),port,workers,WorkerMode::RustAnswer,None,true,false,None).await
}

/// Exercise a single policy in the disposable loopback database, never on a
/// Render service. Normal local and protected/legacy bindings keep their cap.
#[doc(hidden)]
pub async fn bind_classroom_rehearsal(verifier:Arc<KeyCache>,cfg:Config,port:u16,workers:usize,
    room:&str, code:&str, cap:i32, end:i64)->Result<Bound,StartError> {
    let policy=public_answer::ClassroomCapacity::checked(room,code,cap,end).ok_or(StartError::Configuration)?;
    bind_backend(verifier,StoreTarget::Local(cfg),port,workers,WorkerMode::RustAnswer,None,true,false,Some(policy)).await
}

/// Loopback transport for the scoped mixed-classroom acceptance harness. Use
/// the same preview routing and guest-assertion gates as the Render binding.
/// This constructor cannot open provider connections or a public listener.
#[doc(hidden)]
pub async fn bind_classroom_play_rehearsal(verifier:Arc<KeyCache>,cfg:Config,port:u16,workers:usize,
    room:&str, code:&str, cap:i32, end:i64)->Result<Bound,StartError> {
    let policy=public_answer::ClassroomCapacity::checked(room,code,cap,end).ok_or(StartError::Configuration)?;
    bind_backend(verifier,StoreTarget::Local(cfg),port,workers,WorkerMode::RustAnswer,None,true,true,Some(policy)).await
}

/// Opt-in local play uses the enrolled read-only projector capability.
pub async fn bind_persistent_play(verifier:Arc<KeyCache>,cfg:Config,port:u16,workers:usize)->Result<Bound,StartError>{
    bind_backend(verifier,StoreTarget::Local(cfg),port,workers,WorkerMode::RustAnswer,None,true,true,None).await
}

#[cfg(feature="render-storage")]
pub async fn bind_render_play(verifier:Arc<KeyCache>,store:super::RenderPostgres,port:u16,workers:usize)->Result<Bound,StartError>{
    let classroom=store.classroom_group().map(|g|
        public_answer::ClassroomCapacity::checked(g.room(),g.code(),g.cap(),g.end())
            .ok_or(StartError::Configuration)).transpose()?;
    bind_backend(verifier,StoreTarget::Render(store),port,workers,WorkerMode::RustAnswer,None,true,true,classroom).await
}

async fn bind_backend(verifier: Arc<KeyCache>, cfg: StoreTarget, port: u16, workers: usize, mode: WorkerMode,
    profile: Option<AnswerProfile>, realtime:bool, preview_play:bool,
    classroom: Option<public_answer::ClassroomCapacity>) -> Result<Bound, StartError> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await.map_err(|_| StartError::Listener)?;
    let mixed = preview_play && classroom.is_some();
    let queue = super::start_target_workers(cfg.clone(), workers, MAX_QUEUE_SLOTS, None, mode, profile,classroom)?;
    let mut router=Router::new().route("/rest/v1/rpc/qwiz_submit_answer",post(submit));
    if matches!(mode,WorkerMode::RustAnswer) {
        router=router.route("/rest/v1/rpc/qwiz_party_state_read",post(member_view))
            .route("/rest/v1/rpc/qwiz_party_projection_read",post(projector_view))
            .route("/rest/v1/rpc/qwiz_my_question_result",post(question_verdict))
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
        if preview_play && cfg.native_classroom_launch() {
            router=router.route("/rest/v1/rpc/qwiz_repeat_finished_room",post(repeat_finished))
                .route("/rest/v1/rpc/qwiz_geo_catalog",post(geo_catalog))
                .route("/rest/v1/rpc/qwiz_geo_questions",post(geo_questions));
        }
        if mixed {
            router=router.route("/rest/v1/rpc/qwiz_party_arcade_read",post(captain_read))
                .route("/rest/v1/rpc/qwiz_arcade_tap_once",post(tug_tap))
                .route("/rest/v1/rpc/qwiz_roulette_pick",post(roulette_pick))
                .route("/rest/v1/rpc/qwiz_vote_boost",post(captain_vote));
        }
        if mixed && cfg.native_classroom_launch() {
            router=router
              .route("/rest/v1/rpc/qwiz_geo_projection",post(geo_projection))
              .route("/rest/v1/rpc/qwiz_geo_read",post(geo_read))
              .route("/rest/v1/rpc/qwiz_geo_play",post(geo_play))
              .route("/rest/v1/rpc/qwiz_cinema_ready",post(cinema_ready))
              .route("/rest/v1/rpc/qwiz_noise_snapshot",post(noise_snapshot))
              .route("/rest/v1/rpc/qwiz_noise_claim",post(noise_claim))
              .route("/rest/v1/rpc/qwiz_noise_submit",post(noise_submit))
              .route("/rest/v1/rpc/qwiz_secret_code_state",post(secret_read))
              .route("/rest/v1/rpc/qwiz_secret_code_submit",post(secret_submit))
              .route("/rest/v1/rpc/qwiz_arcade_play",post(captain_flip));
        }
        if !preview_play {
            router=router
            .route("/rest/v1/rpc/qwiz_geo_projection",post(geo_projection))
            .route("/rest/v1/rpc/qwiz_geo_read",post(geo_read))
            .route("/rest/v1/rpc/qwiz_geo_play",post(geo_play))
            .route("/rest/v1/rpc/qwiz_cinema_ready",post(cinema_ready))
            .route("/rest/v1/rpc/qwiz_party_arcade_read",post(captain_read))
            .route("/rest/v1/rpc/qwiz_arcade_tap_once",post(tug_tap))
            .route("/rest/v1/rpc/qwiz_roulette_pick",post(roulette_pick))
            .route("/rest/v1/rpc/qwiz_noise_snapshot",post(noise_snapshot))
            .route("/rest/v1/rpc/qwiz_noise_claim",post(noise_claim))
            .route("/rest/v1/rpc/qwiz_noise_submit",post(noise_submit))
            .route("/rest/v1/rpc/qwiz_secret_code_state",post(secret_read))
            .route("/rest/v1/rpc/qwiz_secret_code_submit",post(secret_submit))
            .route("/rest/v1/rpc/qwiz_arcade_play",post(captain_flip))
            .route("/rest/v1/rpc/qwiz_vote_boost",post(captain_vote));
        }
    }
    if preview_play {
        router=router.route("/rest/v1/rpc/qwiz_host_rooms",post(preview_host_rooms))
            .route("/rest/v1/rpc/qwiz_clear_finished_rooms",post(preview_archive_count));
    }
    let (signal,socket)=if realtime {
        let event_queue=super::start_target_workers(cfg.clone(),2,32,None,mode,None,None)?;
        let (signal,stop)=tokio::sync::watch::channel(false);
        let port=listener.local_addr().map_err(|_|StartError::Listener)?.port();
        let hub=super::realtime::start_target(cfg,stop,port)?;
        router=router.route("/stand/room-events/ws",get(upgrade))
            .route("/rest/v1/rpc/qwiz_room_projector_ticket",post(projector_ticket));
        (Some(signal),Some(super::Gate{verifier:verifier.clone(),queue:queue.clone(),realtime:hub,event_queue,preview_play}))
    }else{(None,None)};
    Ok(Bound { listener, router:router.with_state(Gate { verifier,queue,socket,preview_play }),signal })
}

async fn upgrade(State(g):State<Gate>,uri:Uri,headers:HeaderMap,ws:WebSocketUpgrade)->Response{
    let Some(socket)=g.socket else{return failure(Problem::Denied);};
    super::realtime::upgrade(State(socket),uri,headers,ws).await
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PreviewArchive {p_confirm:Option<bool>}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PreviewEmpty {}
async fn preview_host_rooms(State(g):State<Gate>,r:Request)->Response{preview_host_directory(g,r,false).await}
async fn preview_archive_count(State(g):State<Gate>,r:Request)->Response{preview_host_directory(g,r,true).await}
async fn preview_host_directory(g:Gate,r:Request,archive_preview:bool)->Response{
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){Ok(v)=>v,Err(e)=>return failure(e)};
    if archive_preview {
        let p:PreviewArchive=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if p.p_confirm==Some(true){return failure(Problem::Legacy);}
    }else if let Err(e)=body_json::<PreviewEmpty>(&parts.headers,body).await{return failure(e);}
    noise_reply(&g,Call::HostDirectory{archive_preview},Some(who)).await
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct GeoBankInput {p_search:Option<String>,p_mode:Option<String>,p_sort:Option<String>,p_offset:Option<i32>,p_limit:Option<i32>}
async fn geo_catalog(State(g):State<Gate>,r:Request)->Response{geo_owner_bank(g,r,true).await}
async fn geo_questions(State(g):State<Gate>,r:Request)->Response{geo_owner_bank(g,r,false).await}
async fn geo_owner_bank(g:Gate,r:Request,catalog:bool)->Response{
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){Ok(who) if who.guest.is_none()=>who,Ok(_)=>return failure(Problem::Denied),Err(error)=>return failure(error)};
    let (search,mode,sort,offset,limit)=if catalog{
        if let Err(problem)=body_json::<PreviewEmpty>(&parts.headers,body).await{return failure(problem);}
        (String::new(),String::new(),String::new(),0,1)
    }else{
        let form:GeoBankInput=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        let mode=form.p_mode.unwrap_or_default();let sort=form.p_sort.unwrap_or_else(||"newest".into());
        if !matches!(mode.as_str(),""|"capital"|"district"|"locate"|"identify"|"flag"|"silhouette"|"neighbour"|"detective")
            ||!matches!(sort.as_str(),"newest"|"oldest"|"difficulty"){return failure(Problem::Input);}
        (form.p_search.as_deref().unwrap_or("").trim().chars().take(90).collect(),mode,sort,
          form.p_offset.unwrap_or(0).clamp(0,100000),form.p_limit.unwrap_or(25).clamp(1,100))
    };
    noise_reply(&g,Call::NativeGeoEditor{catalog,search,mode,sort,offset,limit},Some(who)).await
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct TicketRoom {p_room:String}
async fn projector_ticket(State(g):State<Gate>,r:Request)->Response{
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){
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
    let (call,who)=if g.preview_play{
        if parts.headers.contains_key(header::AUTHORIZATION){
            let who=match native_identity(&g,&parts.headers){Ok(who) if who.guest.is_none()=>who,Ok(_)=>return failure(Problem::Denied),Err(e)=>return failure(e)};
            (Call::Projection{code:p.p_code},Some(who))
        }else{
            let Some(ticket)=rpc::one(&parts.headers,"x-qwiz-projector-ticket").and_then(jwt::hex::<32>) else{return failure(Problem::Token);};
            (Call::ClassroomProjectorArcade{code:p.p_code,ticket,kind:super::ProjectorMode::Geography},None)
        }
    }else{(Call::Projection{code:p.p_code},None)};
    match enqueue_on(&g.queue,call,who).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e)
    }
}
async fn geo_read(State(g):State<Gate>,r:Request)->Response{geo_request(g,r,false).await}
async fn geo_play(State(g):State<Gate>,r:Request)->Response{geo_request(g,r,true).await}
async fn geo_request(g:Gate,r:Request,write:bool)->Response{
    use axum::http::{header,HeaderValue};
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){Ok(w)=>w,Err(e)=>return failure(e)};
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
    let identity = match native_identity(&g, &parts.headers) {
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
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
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
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:RoulettePick=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if !jwt::uuid(&p.p_room)||p.p_card<0||!(1..=8).contains(&p.p_slot){return failure(Problem::Input);}
    noise_reply(&g,Call::RoulettePick{room:p.p_room,card:p.p_card,slot:p.p_slot},Some(who)).await
}
async fn noise_snapshot(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=if parts.headers.contains_key(axum::http::header::AUTHORIZATION) {
        match native_identity(&g,&parts.headers){Ok(who)=>Some(who),Err(e)=>return failure(e)}
    }else{None};
    let p:NoiseSnapshot=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    let Some(code)=p.p_code.filter(|code|code.len()==8&&code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F'))) else {
        return response(StatusCode::OK,serde_json::Value::Null);
    };
    if g.preview_play && who.is_none(){
        let Some(ticket)=rpc::one(&parts.headers,"x-qwiz-projector-ticket").and_then(jwt::hex::<32>) else{return failure(Problem::Token);};
        return noise_reply(&g,Call::ClassroomProjectorArcade{code,ticket,kind:super::ProjectorMode::Noise},None).await;
    }
    noise_reply(&g,Call::NoiseRead{code},who).await
}

async fn noise_claim(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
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
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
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
        match native_identity(&g,&parts.headers){Ok(who)=>Some(who),Err(e)=>return failure(e)}
    }else{None};
    let p:ReadLane=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if p.p_code.len()!=8 || !p.p_code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F')){
        return failure(Problem::Input);
    }
    let call=if g.preview_play && who.is_none(){
        let mut values=parts.headers.get_all("x-qwiz-projector-ticket").iter();
        let Some(ticket)=values.next().and_then(|v|v.to_str().ok()).and_then(jwt::hex::<32>).filter(|_|values.next().is_none()) else{return failure(Problem::Token);};
        Call::ClassroomProjectorArcade{code:p.p_code,ticket,kind:if arcade{super::ProjectorMode::Arcade}else{super::ProjectorMode::Secret}}
    }else{
        if g.preview_play && parts.headers.contains_key("x-qwiz-projector-ticket"){return failure(Problem::Denied);}
        Call::SecretRead{code:p.p_code,arcade}
    };
    match enqueue_on(&g.queue,call,who).await {
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretAnswer{p_room:String,p_answer:Vec<String>}
async fn secret_submit(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:SecretAnswer=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if !jwt::uuid(&p.p_room)||!(4..=8).contains(&p.p_answer.len())||p.p_answer.iter().any(|s|s.is_empty()||s.len()>64){return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::SecretSubmit{room:p.p_room,answer:p.p_answer},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}
async fn captain_flip(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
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
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
    let p:CaptainVote=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(e)=>return failure(e)};
    if !jwt::uuid(&p.p_room)||p.p_choice.len()>32 {return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::BonusVote{room:p.p_room,choice:p.p_choice},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e),
    }
}

async fn question_verdict(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some() {return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){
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
        match native_identity(&g,&parts.headers) {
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
    let call=if projector&&g.preview_play {
        let mut values=parts.headers.get_all("x-qwiz-projector-ticket").iter();
        let Some(ticket)=values.next().and_then(|v|v.to_str().ok()).and_then(jwt::hex::<32>)
            .filter(|_|values.next().is_none()&&!parts.headers.contains_key(header::AUTHORIZATION))
        else{return failure(Problem::Token);};
        Call::PreviewProjectorView{code,ticket}
    }else{Call::OrdinaryView{code,projector}};
    match enqueue_on(&g.queue,call,identity).await {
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
    if g.preview_play{
        if parts.headers.contains_key(header::AUTHORIZATION){return failure(Problem::Denied);}
        let Some(ticket)=rpc::one(&parts.headers,"x-qwiz-projector-ticket").and_then(jwt::hex::<32>) else{return failure(Problem::Token);};
        return noise_reply(&g,Call::ClassroomProjectorCinema{code:p.p_code,index:p.p_index,expected:p.p_expected,mode:p.p_mode,ticket},None).await;
    }
    let identity=if parts.headers.contains_key(axum::http::header::AUTHORIZATION) {
        match native_identity(&g,&parts.headers) {Ok(who)=>Some(who),Err(e)=>return failure(e)}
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
    let who=match native_identity(&g,&parts.headers) {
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
    let who=match native_identity(&g,&parts.headers) {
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
    let who=match native_identity(&g,&parts.headers){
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
    let who=match native_identity(&g,&parts.headers){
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
    let who=match native_identity(&g,&parts.headers){Ok(w)=>w,Err(e)=>return failure(e)};
    let p:StudioInput=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
    if !matches!(p.p_action.as_str(),"overview"|"build_get"|"build_save"|"topic_save"|"question_save"|"questions"){return failure(Problem::Legacy);}
    if !p.p_input.is_object(){return failure(Problem::Input);}
    match enqueue_on(&g.queue,Call::StandStudio{action:p.p_action,input:p.p_input},Some(who)).await{
        Ok(reply)=>response(StatusCode::OK,reply.value),Err(e)=>failure(e)
    }
}
async fn prepare_room(State(g):State<Gate>,r:Request)->Response {prepare(g,r,false).await}
async fn repeat_finished(State(g):State<Gate>,r:Request)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){Ok(who)=>who,Err(error)=>return failure(error)};
    if who.guest.is_some(){return failure(Problem::Denied);}
    let p:TicketRoom=match body_json(&parts.headers,body).await{Ok(p)=>p,Err(error)=>return failure(error)};
    if !jwt::uuid(&p.p_room){return failure(Problem::Input);}
    noise_reply(&g,Call::StandRepeat{source:p.p_room},Some(who)).await
}
async fn prepare_mode(State(g):State<Gate>,r:Request)->Response {prepare(g,r,true).await}
async fn prepare(g:Gate,r:Request,mode:bool)->Response {
    let (parts,body)=r.into_parts();
    if parts.uri.query().is_some(){return failure(Problem::Input);}
    let who=match native_identity(&g,&parts.headers){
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
    let who=match native_identity(&g,&parts.headers) {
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
    // Each classroom mode still needs a room-bound durable role; enabling
    // a path in the router is never authority to access another room.
    // The durable authority attests the precise profile, room, active session,
    // enrolled source and role; other bindings retain their previous policy.
    let mut scoped_mixed=false;
    let native=adapter.native_classroom_launch();
    let attempt=match &call{
        Call::NoiseClaim{attempt,..}|Call::NoiseSubmit{attempt,..} if native=>Some(attempt.as_str()),
        _=>None,
    };
    if native&&matches!(call,Call::NoiseClaim{..})&&identity.is_some_and(|x|x.guest.is_some()){return Err(Problem::Denied);}
    if let Some(policy)=adapter.classroom.as_ref() {
        let (room,code,write,ticket)=match &call {
            Call::RoulettePick{room,..}|Call::TugTap{room,..}|Call::BonusVote{room,..}=>(Some(room.as_str()),None,true,None),
            Call::SecretRead{code,arcade:true}=>(None,Some(code.as_str()),false,None),
            Call::ClassroomProjectorArcade{code,ticket,..}=>(None,Some(code.as_str()),false,Some(ticket)),
            Call::NoiseRead{code}|Call::SecretRead{code,arcade:false}|Call::Projection{code} if native=>(None,Some(code.as_str()),false,None),
            Call::Read{room} if native=>(Some(room.as_str()),None,false,None),
            Call::Play{room,..} if native=>(Some(room.as_str()),None,true,None),
            Call::CaptainFlip{room,..}|Call::SecretSubmit{room,..} if native=>(Some(room.as_str()),None,true,None),
            Call::NoiseClaim{..}|Call::NoiseSubmit{..} if native=>(Some(policy.room.as_str()),None,false,None),
            _=>(None,None,false,None),
        };
        if room.is_some()||code.is_some() {
            if room.is_some_and(|id|id!=policy.room)||code.is_some_and(|v|v!=policy.code){return Err(Problem::Denied);}
            let lane=match (identity,ticket) {
                (Some(w),None) if w.guest.is_some()=> "player",
                (Some(_),None) if !write=> "host",
                (None,Some(_)) if !write=> "projector",
                _=>return Err(Problem::Denied),
            };
            let sub=identity.map(|w|w.sub.as_str());
            let sid=identity.map(|w|w.session_id.as_str());
            let mac=ticket.map(|t|t.as_slice());
            let cap=i32::try_from(policy.cap).map_err(|_|Problem::Denied)?;
            let end=i64::try_from(policy.deadline).map_err(|_|Problem::Denied)?;
            let valid=if let Some(attempt)=attempt {
                conn.query_one("SELECT qwiz_release.classroom_mixed_access($1::text::uuid,$2::text,$3::int,$4::bigint,$5::text,$6::text::uuid,$7::text::uuid,$8::bytea) AND qwiz_release.native_noise_attempt_scope($1::text::uuid,$9::text::uuid)",
                    &[&policy.room,&policy.code,&cap,&end,&lane,&sub,&sid,&mac,&attempt])
            }else{
                conn.query_one("SELECT qwiz_release.classroom_mixed_access($1::text::uuid,$2::text,$3::int,$4::bigint,$5::text,$6::text::uuid,$7::text::uuid,$8::bytea)",
                    &[&policy.room,&policy.code,&cap,&end,&lane,&sub,&sid,&mac])
            }.map_err(|_|Problem::Database)?.get::<_,bool>(0);
            if !valid{return Err(Problem::Denied);}
            scoped_mixed=true;
        }
    }
    if let Some(scope)=identity.and_then(|who|who.guest.as_ref()) {
        let allowed=match &call {
            Call::RoulettePick{room,..}|Call::TugTap{room,..}|Call::BonusVote{room,..}=>scoped_mixed&&room==&scope.room,
            Call::SecretRead{code,arcade:true}=>scoped_mixed&&code==&scope.code,
            Call::NoiseRead{code}|Call::SecretRead{code,arcade:false}=>native&&scoped_mixed&&code==&scope.code,
            Call::CaptainFlip{room,..}|Call::SecretSubmit{room,..}|Call::Read{room}|Call::Play{room,..}=>native&&scoped_mixed&&room==&scope.room,
            Call::NoiseSubmit{..}=>native&&scoped_mixed&&adapter.classroom.as_ref().is_some_and(|p|scope.room==p.room),
            Call::OrdinaryJoin{code,team:None,inviter:None,..} | Call::OrdinaryView{code,projector:false} => code==&scope.code,
            Call::Ordinary{room,..}|Call::OrdinaryVerdict{room,..}|Call::RoomEvents{room,..}=>room==&scope.room,
            Call::StandLobby{room,action,..}=>room==&scope.room&&matches!(action.as_str(),"rename"|"transfer"),
            _=>false,
        };
        if !allowed{return Err(Problem::Denied);}
    }
    if let Call::NativeGeoEditor{catalog,ref search,ref mode,ref sort,offset,limit}=call {
        let who=identity.filter(|v|native&&v.guest.is_none()).ok_or(Problem::Denied)?;
        let expiry=i64::try_from(who.exp).map_err(|_|Problem::Token)?;
        let value:serde_json::Value=conn.query_one("SELECT qwiz_release.native_geo_editor($1::text::uuid,$2::text::uuid,$3::bigint,$4::bool,$5::text,$6::text,$7::text,$8::int,$9::int)",
            &[&who.sub,&who.session_id,&expiry,&catalog,&search,&mode,&sort,&offset,&limit]).map_err(|_|Problem::Database)?.get(0);
        return match value["error"].as_str(){
            Some("session")=>Err(Problem::Token),Some("denied")=>Err(Problem::Denied),Some("invalid")=>Err(Problem::Input),
            Some(_)=>Err(Problem::Database),None=>Ok(Reply{value,replayed:None,tag:None}),
        };
    }
    if let Call::HostDirectory{archive_preview}=call {
        let who=identity.ok_or(Problem::Token)?;
        let expiry=i64::try_from(who.exp).map_err(|_|Problem::Token)?;
        let value:serde_json::Value=conn.query_one("SELECT qwiz_preview.host_directory($1::text::uuid,$2::text::uuid,$3,$4)",
            &[&who.sub,&who.session_id,&expiry,&archive_preview]).map_err(|_|Problem::Database)?.get(0);
        if let Some(error)=value["error"].as_str(){return Err(if error=="session"{Problem::Token}else{Problem::Denied});}
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::ClassroomProjectorArcade{ref code,kind,..}=call {
        if !scoped_mixed||identity.is_some(){return Err(Problem::Denied);}
        let value=match kind {
            super::ProjectorMode::Arcade=>adapter.captain.read(conn,code,None,true),
            super::ProjectorMode::Secret if native=>adapter.captain.read(conn,code,None,false),
            super::ProjectorMode::Noise if native=>super::public_noise::read(conn,code,None),
            super::ProjectorMode::Geography if native=>adapter.geo.projection(conn,code),
            _=>return Err(Problem::Denied),
        }.map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
    if let Call::PreviewProjectorView{ref code,ref ticket}=call {
        let value=adapter.role_view(conn,code,true,None,Some(ticket)).map_err(answer_problem)?;
        return Ok(Reply{value,replayed:None,tag:None});
    }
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
    if let Call::ClassroomProjectorCinema{ref code,index,ref expected,ref mode,ref ticket}=call {
        let policy=adapter.classroom.as_ref().filter(|p|&p.code==code&&native&&identity.is_none()).ok_or(Problem::Denied)?;
        let cap=i32::try_from(policy.cap).map_err(|_|Problem::Denied)?;
        let end=i64::try_from(policy.deadline).map_err(|_|Problem::Denied)?;
        let accepted:bool=conn.query_one("SELECT qwiz_release.native_projector_cinema_ready($1::text::uuid,$2::text,$3::int,$4::bigint,$5::bytea,$6::int,$7::text,$8::text)",
            &[&policy.room,&policy.code,&cap,&end,&ticket.as_slice(),&index,&expected,&mode]).map_err(|_|Problem::Database)?.get(0);
        return Ok(Reply{value:serde_json::json!(accepted),replayed:None,tag:None});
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
        let value=adapter.role_view(conn,code,projector,identity,None).map_err(answer_problem)?;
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
    if let Call::StandRepeat{ref source}=call {
        let who=identity.ok_or(Problem::Token)?;
        let value=adapter.repeat_finished(conn,who,source).map_err(answer_problem)?;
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
    if let Call::ProjectorEvents{ref room,ref ticket,after,preview}=call {
        let value=if preview {
            conn.query_opt("SELECT qwiz_preview.projector_events($1::text::uuid,$2,$3)",&[room,&after,&ticket.as_slice()])
                .map_err(|_|Problem::Database)?.and_then(|r|r.get::<_,Option<serde_json::Value>>(0)).ok_or(Problem::Denied)?
        }else{adapter.events(conn,room,after,None,Some(ticket)).map_err(answer_problem)?};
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
