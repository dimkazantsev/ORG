//! Loopback HTTP boundary for the experimental geography adapter.
mod jwt;
pub mod public_answer;
pub mod public_answer_http;
mod public_captain;
mod public_secret;
mod public_noise;
mod public_roulette;
mod public_tug;
mod public_stock_media;
mod public_studio;
mod public_wager_plan;
mod public_catalog_media;
mod teacher_slides;
mod public_geography;
mod rpc;
mod realtime;
#[cfg(feature="render-storage")]
mod render_store;
#[cfg(feature="render-storage")]
pub use render_store::{read_private_classroom_bootstrap, RenderClassroomLease, RenderConnectError, RenderGroup, RenderPostgres, RenderStoreRole};
use crate::geo_pg_stand::{Adapter, Error as DbError, QuestionContext, RpcPlay, Submission};
use crate::ordinary_pg_stand::{Error as RoundError, Submission as RoundSubmission};
use axum::{
    body::to_bytes,
    extract::{Request, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get,post},
    Json, Router,
};
pub use jwt::{AuthError, JwtVerifier, KeyCache};
use postgres::{Config, NoTls};
use serde::Deserialize;
use serde_json::json;
use std::{
    future::Future,
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::{mpsc, Arc, Mutex, atomic::{AtomicU64,Ordering}},
    thread,
    time::{Duration, Instant},
};
use tokio::{net::TcpListener, sync::oneshot, time::timeout};

#[derive(Clone,Copy)]
enum ProjectorMode { Arcade, Secret, Noise, Geography }

#[derive(Debug, PartialEq, Eq)]
pub enum StartError {
    Configuration,
    Database,
    Listener,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    room: i64,
    card: i32,
    expected_index: i32,
    request_id: String,
    answer: String,
}
enum Call {
    BonusVote {room:String,choice:String},
    BlitzVote {room:String,choice:i32,phase:String},
    CaptainFlip {room:String,tile:u8},
    TugTap {room:String,batch:String,count:i32},
    RoulettePick {room:String,card:i32,slot:i32},
    NoiseRead {code:String},
    RoomEvents {room:String,after:i64},
    ProjectorTicket {room:String},
    ProjectorEvents {room:String,ticket:[u8;32],after:i64,preview:bool},
    PreviewProjectorView {code:String,ticket:[u8;32]},
    ClassroomProjectorArcade {code:String,ticket:[u8;32],kind:ProjectorMode},
    NoiseClaim {attempt:String,instance:String},
    NoiseSubmit {attempt:String,slot:i32,quiet:i32,observed:i32,instance:Option<String>},
    SecretRead {code:String,arcade:bool},
    SecretSubmit {room:String,answer:Vec<String>},
    Legacy {
        input: Input,
        id: [u8; 16],
    },
    Read {
        room: String,
    },
    Play {
        room: String,
        context: QuestionContext,
        id: [u8; 16],
        answer: Option<String>,
    },
    Host {
        selector: String,
        revision: Option<String>,
        action: Option<String>,
    },
    Ordinary {
        room: String,
        payload: serde_json::Value,
    },
    OrdinaryJoin {code:String,name:String,group:String,team:Option<String>,inviter:Option<String>},
    StandLobby {room:String,action:String,input:Option<String>},
    StandRoomSetup {room:String,player:Option<String>,team:Option<String>,count:Option<i32>},
    StandCreate {quiz:String,title:Option<String>,teams:i32},
    StandStudio {action:String,input:serde_json::Value},
    NativeGeoEditor {catalog:bool,search:String,mode:String,sort:String,offset:i32,limit:i32},
    StandRepeat {source:String},
    StandPrepare {build:String,title:Option<String>,teams:i32,force_new:bool},
    OrdinaryVerdict {room:String,index:i32},
    StudentIdentity {action:crate::student_identity::Action},
    AudienceActiveRoom,
    CinemaReady {code:String,index:i32,expected:String,mode:String,key:Option<String>},
    ClassroomProjectorCinema {code:String,index:i32,expected:String,mode:String,ticket:[u8;32]},
    HostDirectory {archive_preview:bool},
    ProjectorPreferences {room:String,enabled:Option<bool>,volume:Option<i16>,music:Option<bool>,music_only:bool},
    OrdinaryView {
        code: String,
        projector: bool,
    },
    Projection {
        code: String,
    },
}
struct Reply {
    value: serde_json::Value,
    replayed: Option<bool>,
    tag: Option<HeaderValue>,
}
struct Job {
    queued: Instant,
    call: Call,
    identity: Option<jwt::Verified>,
    done: oneshot::Sender<Result<Reply, Problem>>,
}
#[derive(Clone)]
struct Gate {
    verifier: Arc<KeyCache>,
    queue: mpsc::SyncSender<Job>,
    realtime:realtime::Hub,
    event_queue:mpsc::SyncSender<Job>,
    preview_play:bool,
}
#[derive(Clone, Copy)]
enum Problem {
    Token,
    Denied,
    Input,
    Large,
    MediaType,
    Precondition,
    Busy,
    RoundClosed,
    RoomFull,
    RoundFlag,
    RoundTimeFog,
    TapRate,
    RoundDuplicate,
    Stale,
    StaleControl,
    Conflict,
    Legacy,
    Database,
}
impl From<DbError> for Problem {
    fn from(e: DbError) -> Self {
        match e {
            DbError::Denied => Self::Denied,
            DbError::InvalidInput => Self::Input,
            DbError::Stale => Self::Stale,
            DbError::StaleControl => Self::StaleControl,
            DbError::Conflict => Self::Conflict,
            DbError::LegacyDeck | DbError::AdmissionClosed => Self::Legacy,
            DbError::Database | DbError::WrongDatabase => Self::Database,
        }
    }
}
impl From<RoundError> for Problem {
    fn from(e: RoundError) -> Self {
        match e {
            RoundError::Database => Self::Database,
            RoundError::Denied | RoundError::Ineligible => Self::Denied,
            RoundError::Closed => Self::RoundClosed,
            RoundError::Stale => Self::Stale,
            RoundError::Legacy => Self::Legacy,
            RoundError::Invalid => Self::Input,
            RoundError::FlagLocked => Self::RoundFlag,
            RoundError::TimeFog => Self::RoundTimeFog,
            RoundError::Duplicate => Self::RoundDuplicate,
        }
    }
}

fn response(status: StatusCode, value: serde_json::Value) -> Response {
    let mut r = (status, Json(value)).into_response();
    r.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}
fn failure(problem: Problem) -> Response {
    use Problem::*;
    let (status, code) = match problem {
        Token => (401, "invalid_session"),
        Denied => (403, "forbidden"),
        Input => (400, "invalid_request"),
        Large => (413, "payload_too_large"),
        MediaType => (415, "json_required"),
        Precondition => (428, "phase_context_required"),
        Busy => (503, "stand_busy"),
        TapRate => (429, "tap_rate_limit"),
        RoundClosed => (409, "round_closed"),
        RoomFull => (409,"room_full"),
        RoundFlag => (409, "flag_memory_opening"),
        RoundTimeFog => (409, "time_fog_expired"),
        RoundDuplicate => (409, "answer_already_accepted"),
        Stale => (409, "stale_question"),
        StaleControl => (409, "stale_control_revision"),
        Conflict => (409, "request_id_conflict"),
        Legacy => (409, "legacy_path_required"),
        Database => (503, "stand_unavailable"),
    };
    response(
        StatusCode::from_u16(status).expect("fixed status"),
        json!({"error":code}),
    )
}

// One queued request per target client; the four workers remain bounded.
const MAX_QUEUE_SLOTS: usize = 100;

#[derive(Clone, Copy)]
enum WorkerMode {
    Stand,
    RustAnswer,
    LegacyOracle,
}

#[derive(Clone)]
enum StoreTarget {
    Local(Config),
    #[cfg(feature="render-storage")]
    Render(RenderPostgres),
}
impl StoreTarget {
    fn worker_defaults(&mut self){
        match self {
            Self::Local(cfg)=>{cfg.connect_timeout(Duration::from_secs(5))
                .options("-c statement_timeout=6000 -c lock_timeout=4000");},
            #[cfg(feature="render-storage")]
            Self::Render(_)=>{},
        }
    }
    fn listener_defaults(&mut self,port:u16){
        match self {
            Self::Local(cfg)=>{cfg.application_name(&format!("qwiz-room-listen-{port}"))
                .connect_timeout(Duration::from_secs(5)).options("-c statement_timeout=6000 -c lock_timeout=4000");},
            #[cfg(feature="render-storage")]
            Self::Render(store)=>store.listener_label(port),
        }
    }
    fn connect(&self)->Result<postgres::Client,StartError>{
        match self {
            Self::Local(cfg)=>cfg.connect(NoTls).map_err(|_|StartError::Database),
            #[cfg(feature="render-storage")]
            Self::Render(store)=>store.connect().map_err(|_|StartError::Database),
        }
    }
    fn render(&self)->bool{
        match self {Self::Local(_)=>false,#[cfg(feature="render-storage")] Self::Render(_)=>true}
    }
    fn native_classroom_launch(&self)->bool{
        match self {Self::Local(_)=>false,#[cfg(feature="render-storage")] Self::Render(store)=>store.native_classroom_launch()}
    }
    fn matches_worker(&self,_mode:WorkerMode)->bool{
        match self {
            Self::Local(cfg)=>cfg.get_dbname()==Some("qwiz_geo_stand")
                &&matches!(cfg.get_hosts(),[postgres::config::Host::Tcp(s)] if s=="127.0.0.1")
                &&cfg.get_hostaddrs().is_empty(),
            #[cfg(feature="render-storage")]
            Self::Render(store)=>store.is_game()&&matches!(_mode,WorkerMode::RustAnswer),
        }
    }
}
fn refresh_render_connection(target:&StoreTarget,db:&mut postgres::Client,adapter:&mut public_answer::PublicAnswer)->Result<(),Problem>{
    if target.render()&&db.is_closed(){
        let mut next=target.connect().map_err(|_|Problem::Database)?;
        let mut rebuilt=public_answer::PublicAnswer::attach_preverified_render(&mut next).map_err(|_|Problem::Database)?;
        rebuilt.set_classroom(&mut next,adapter.classroom.clone()).map_err(|_|Problem::Database)?;
        rebuilt.set_native_classroom_launch(&mut next,target.native_classroom_launch()).map_err(|_|Problem::Database)?;
        *db=next;
        *adapter=rebuilt;
    }
    Ok(())
}
fn start_workers(cfg:Config,workers:usize,queue_slots:usize,started_reads:Option<Arc<AtomicU64>>,
    mode:WorkerMode,profile:Option<public_answer_http::AnswerProfile>)->Result<mpsc::SyncSender<Job>,StartError>{
    start_target_workers(StoreTarget::Local(cfg),workers,queue_slots,started_reads,mode,profile,None)
}
fn start_target_workers(
    mut cfg: StoreTarget,
    workers: usize,
    queue_slots: usize,
    started_reads:Option<Arc<AtomicU64>>,
    mode: WorkerMode,
    profile: Option<public_answer_http::AnswerProfile>,
    classroom: Option<public_answer::ClassroomCapacity>,
) -> Result<mpsc::SyncSender<Job>, StartError> {
    if !(1..=8).contains(&workers)
        || !(1..=MAX_QUEUE_SLOTS).contains(&queue_slots)
        || !cfg.matches_worker(mode)
    {
        return Err(StartError::Configuration);
    }
    cfg.worker_defaults();
    let (tx, rx) = mpsc::sync_channel::<Job>(queue_slots);
    let rx = Arc::new(Mutex::new(rx));
    let (ready, started) = mpsc::channel();
    for _ in 0..workers {
        let cfg = cfg.clone();
        let rx = rx.clone();
        let ready = ready.clone();
        let started_reads=started_reads.clone();
        let profile=profile.clone();
        let classroom=classroom.clone();
        thread::Builder::new()
            .name("qwiz-local-pg".into())
            .spawn(move || {
                enum Backend<'a> {
                    Public(public_answer::PublicAnswer, &'a mut postgres::Client),
                    Oracle(public_answer::LegacyOracle, &'a mut postgres::Client),
                    Stand(Adapter<'a>),
                }
                let Ok(mut conn) = cfg.connect() else {
                    let _ = ready.send(false);
                    return;
                };
                let mut backend = match mode {
                    WorkerMode::RustAnswer => match if cfg.render() {
                        public_answer::PublicAnswer::attach_preverified_render(&mut conn)
                    } else { public_answer::PublicAnswer::attach_sessions(&mut conn) } {
                        Ok(mut adapter) => {
                            if adapter.set_classroom(&mut conn,classroom).is_err()||adapter.set_native_classroom_launch(&mut conn,cfg.native_classroom_launch()).is_err(){
                                let _=ready.send(false);
                                return;
                            }
                            Backend::Public(adapter, &mut conn)
                        },
                        Err(_) => { let _ = ready.send(false); return; }
                    },
                    WorkerMode::LegacyOracle => match public_answer::LegacyOracle::attach(&mut conn) {
                        Ok(adapter) => Backend::Oracle(adapter, &mut conn),
                        Err(_) => { let _ = ready.send(false); return; }
                    },
                    WorkerMode::Stand => match Adapter::attach(&mut conn) {
                        Ok(adapter) => Backend::Stand(adapter),
                        Err(_) => { let _ = ready.send(false); return; }
                    },
                };
                if ready.send(true).is_err() {
                    return;
                }
                loop {
                    let job = match rx.lock() {
                        Ok(r) => r.recv(),
                        Err(_) => return,
                    };
                    let Ok(job) = job else {
                        return;
                    };
                    // Unstarted work need not race an existing browser timeout.
                    // Once execution begins, receipts still cover lost responses.
                    if job.done.is_closed() {
                        continue;
                    }
                    if job.queued.elapsed() >= Duration::from_secs(4) {
                        let _ = job.done.send(Err(Problem::Busy));
                        continue;
                    }
                    if let Some(count)=&started_reads{count.fetch_add(1,Ordering::Relaxed);}
                    let started = if matches!(&job.call,Call::Ordinary{..}) {
                        profile.as_ref().map(|_|Instant::now())
                    } else { None };
                    let mut sample = started.map(|start| public_answer_http::AnswerSample {
                        queue_us: public_answer_http::micros_between(job.queued,start),
                        ..Default::default()
                    });
                    let r = match &mut backend {
                        Backend::Stand(api) => dispatch(api, job.identity.as_ref(), job.call),
                        Backend::Public(adapter, conn) => {
                            // Recover lazily for a later request. Never retry a mutation after a
                            // lost database connection: its committed outcome may be unknown.
                            refresh_render_connection(&cfg,conn,adapter).and_then(|()|
                                public_answer_http::dispatch_rust(adapter,conn,job.identity.as_ref(),job.call,sample.as_mut()))
                        },
                        Backend::Oracle(adapter, conn) =>
                            public_answer_http::dispatch(conn, job.identity.as_ref(), job.call,
                                |conn, who, room, payload| adapter.submit(conn, who, room, payload)),
                    };
                    if r.is_ok() {
                        if let (Some(profile),Some(mut sample),Some(start)) = (&profile,sample,started) {
                            sample.execution_us=public_answer_http::micros(start);
                            profile.push(sample);
                        }
                    }
                    // Disconnecting the HTTP client does not undo a committed answer.
                    let _ = job.done.send(r);
                }
            })
            .map_err(|_| StartError::Database)?;
    }
    drop(ready);
    for _ in 0..workers {
        if started.recv_timeout(Duration::from_secs(10)) != Ok(true) {
            return Err(StartError::Database);
        }
    }
    Ok(tx)
}

fn dispatch(
    api: &mut Adapter<'_>,
    identity: Option<&jwt::Verified>,
    call: Call,
) -> Result<Reply, Problem> {
    if matches!(&call,Call::AudienceActiveRoom){
        return Ok(Reply{value:api.audience_active_room_rpc()?,replayed:None,tag:None});
    }
    if let Call::CinemaReady{ref code,index,ref expected,ref mode,ref key}=call{
        if identity.is_some_and(|who|jwt::clock().is_none_or(|t|t>=who.exp)){return Err(Problem::Token)}
        return Ok(Reply{value:api.cinema_ready_rpc(code,index,expected,mode,key.as_deref(),identity.map(|who|crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp}))?,replayed:None,tag:None});
    }
    if let Call::NoiseRead {ref code}=call {
        if identity.is_some_and(|who|jwt::clock().is_none_or(|t|t>=who.exp)){return Err(Problem::Token)}
        return Ok(Reply{value:api.noise_read_rpc(code,identity.map(|who|crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp}))?,replayed:None,tag:None});
    }
    if let Call::SecretRead {ref code,arcade}=call {
        if identity.is_some_and(|who|jwt::clock().is_none_or(|t|t>=who.exp)){return Err(Problem::Token)}
        return Ok(Reply{value:api.secret_read_rpc(code,identity.map(|who|crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp}),arcade)?,replayed:None,tag:None});
    }
    if let Call::Projection { code } = call {
        return Ok(Reply {
            value: api.projection_rpc(&code)?,
            replayed: None,
            tag: None,
        });
    }
    if let Call::OrdinaryView {
        ref code,
        projector: true,
    } = call
    {
        return Ok(Reply {
            value: api.ordinary_view_rpc(code, None)?,
            replayed: None,
            tag: None,
        });
    }
    if let Call::ProjectorEvents {ref room,ref ticket,after,..}=call{
        return Ok(Reply{value:api.projector_events_rpc(room,ticket,after)?,replayed:None,tag:None});
    }
    let who = identity.ok_or(Problem::Token)?;
    if jwt::clock().is_none_or(|t| t >= who.exp) {
        return Err(Problem::Token);
    }
    let ok = match call {
        Call::AudienceActiveRoom=>unreachable!("handled before auth"),
        Call::CinemaReady{..}=>unreachable!("handled before auth"),
        Call::HostDirectory{archive_preview}=>return Ok(Reply{value:api.host_directory_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},archive_preview)?,replayed:None,tag:None}),
        Call::ProjectorPreferences{room,enabled,volume,music,music_only}=>return Ok(Reply{value:api.projector_preferences_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room,enabled,volume,music,music_only)?,replayed:None,tag:None}),
        Call::NoiseRead{..}=>unreachable!("handled before auth"),
        Call::RoomEvents{room,after}=>return Ok(Reply{value:api.room_events_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room,after)?,replayed:None,tag:None}),
        Call::ProjectorTicket{room}=>return Ok(Reply{value:api.projector_ticket_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room)?,replayed:None,tag:None}),
        Call::ProjectorEvents{..}=>unreachable!("handled before member authentication"),
        Call::NoiseClaim{attempt,instance}=>return Ok(Reply{value:api.noise_claim_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&attempt,&instance)?,replayed:None,tag:None}),
        Call::NoiseSubmit{attempt,slot,quiet,observed,instance}=>return Ok(Reply{value:api.noise_submit_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&attempt,slot,quiet,observed,instance.as_deref())?,replayed:None,tag:None}),
        Call::TugTap{..}=>return Err(Problem::Legacy), // public-schema fixture only
        Call::RoulettePick{room,card,slot}=>return Ok(Reply{value:api.roulette_pick_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room,card,slot)?,replayed:None,tag:None}),
        Call::CaptainFlip{room,tile}=>return Ok(Reply{value:api.captain_flip_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room,tile)?,replayed:None,tag:None}),
        Call::BlitzVote{room,choice,phase}=>return Ok(Reply{value:api.blitz_vote_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room,choice,&phase)?,replayed:None,tag:None}),
        Call::BonusVote{room,choice}=>return Ok(Reply{value:api.bonus_vote_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room,&choice)?,replayed:None,tag:None}),
        Call::SecretRead{..}=>unreachable!("handled before auth"),
        Call::SecretSubmit{room,answer}=>return Ok(Reply{value:api.secret_submit_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&room,&answer)?,replayed:None,tag:None}),
        Call::Legacy { input, id } => api.submit_authenticated(
            &who.sub,
            &who.session_id,
            who.exp,
            Submission {
                room: input.room,
                card: input.card,
                expected_index: input.expected_index,
                request_id: id,
                answer: &input.answer,
            },
        )?,
        Call::Play {
            room,
            context,
            id,
            answer,
        } => {
            let ok = api.submit_rpc(
                &who.sub,
                &who.session_id,
                who.exp,
                RpcPlay {
                    room: &room,
                    context,
                    request_id: id,
                    answer: answer.as_deref(),
                },
            )?;
            // The renderer can immediately show the next question from
            // this response. Carry its context without adding a read.
            // A historical retry must never advertise an old visit.
            let tag = if !ok.replayed
                && ok.response["open"] == true
                && ok.response["finished"] == false
            {
                ok.response["index"]
                    .as_i64()
                    .and_then(|i| i32::try_from(i).ok())
                    .map(|index| rpc::tag(&room, QuestionContext { index, ..context }))
            } else {
                None
            };
            return Ok(Reply {
                value: ok.response,
                replayed: Some(ok.replayed),
                tag,
            });
        }
        Call::Read { room } => {
            let read = api.read_rpc(&who.sub, &who.session_id, who.exp, &room)?;
            return Ok(Reply {
                value: read.response,
                replayed: None,
                tag: read.context.map(|c| rpc::tag(&room, c)),
            });
        }
        Call::StandLobby {..} | Call::StandRoomSetup {..} | Call::StandCreate {..} | Call::StandRepeat {..} | Call::StandPrepare {..} | Call::StandStudio {..} | Call::NativeGeoEditor {..} => return Err(Problem::Legacy),
        Call::OrdinaryJoin {code,name,group,team,inviter} => return Ok(Reply{
            value:api.ordinary_join_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},&code,&name,&group,team.as_deref(),inviter.as_deref())?,
            replayed:None,tag:None
        }),
        Call::StudentIdentity {action} => return Ok(Reply{
            value:api.student_identity_rpc(crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp},action)?,
            replayed:None,tag:None
        }),
        Call::OrdinaryVerdict {room,index} => return Ok(Reply{
            value:api.ordinary_verdict_rpc(&room,index,crate::ordinary_view::Viewer{sid:&who.session_id,sub:&who.sub,expiry:who.exp})?,
            replayed:None,tag:None
        }),
        Call::OrdinaryView {
            code,
            projector: false,
        } => {
            return Ok(Reply {
                value: api.ordinary_view_rpc(
                    &code,
                    Some(crate::ordinary_view::Viewer {
                        sid: &who.session_id,
                        sub: &who.sub,
                        expiry: who.exp,
                    }),
                )?,
                replayed: None,
                tag: None,
            })
        }
        Call::OrdinaryView {
            projector: true, ..
        } => unreachable!("public read handled before auth"),
        Call::Ordinary { room, payload } => {
            return Ok(Reply {
                value: api.ordinary_rpc(RoundSubmission {
                    sub: &who.sub,
                    sid: &who.session_id,
                    expiry: who.exp,
                    public_room: &room,
                    answer: &payload,
                })?,
                replayed: None,
                tag: None,
            })
        }
        Call::Host { selector, revision, action } => {
            return Ok(Reply {
                value: api.host_rpc(
                    &who.sub,
                    &who.session_id,
                    who.exp,
                    &selector,
                    revision.as_deref(),
                    action.as_deref(),
                )?,
                replayed: None,
                tag: None,
            })
        }
        Call::Projection { .. } => unreachable!("handled before authentication"),
        Call::PreviewProjectorView { .. } | Call::ClassroomProjectorArcade { .. } | Call::ClassroomProjectorCinema { .. } => return Err(Problem::Denied),
    };
    Ok(Reply {
        value: ok.response,
        replayed: Some(ok.replayed),
        tag: None,
    })
}

fn authenticate(g: &Gate, headers: &axum::http::HeaderMap) -> Result<jwt::Verified, Problem> {
    let who=authenticate_with(&g.verifier, headers)?;
    if who.guest.is_some()&&!g.preview_play{return Err(Problem::Denied);}
    Ok(who)
}

fn authenticate_with(verifier: &KeyCache, headers: &axum::http::HeaderMap) -> Result<jwt::Verified, Problem> {
    let mut auth = headers.get_all(header::AUTHORIZATION).iter();
    let value = auth.next().and_then(|v| v.to_str().ok());
    if auth.next().is_some() {
        return Err(Problem::Token);
    }
    let Some((scheme, bearer)) = value.and_then(|s| s.split_once(' ')) else {
        return Err(Problem::Token);
    };
    if !scheme.eq_ignore_ascii_case("Bearer") {
        return Err(Problem::Token);
    }
    verifier.verify(bearer).map_err(|_| Problem::Token)
}

async fn body_json<T: serde::de::DeserializeOwned>(
    headers: &axum::http::HeaderMap,
    body: axum::body::Body,
) -> Result<T, Problem> {
    let is_json = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"));
    if !is_json {
        return Err(Problem::MediaType);
    }
    let bytes = match timeout(Duration::from_secs(2), to_bytes(body, 8192)).await {
        Ok(Ok(b)) => b,
        Ok(Err(_)) => return Err(Problem::Large),
        Err(_) => return Err(Problem::Input),
    };
    serde_json::from_slice(&bytes).map_err(|_| Problem::Input)
}

async fn enqueue(g: &Gate, call: Call, identity: Option<jwt::Verified>) -> Result<Reply,Problem> {
    enqueue_on(&g.queue,call,identity).await
}
async fn enqueue_on(queue:&mpsc::SyncSender<Job>,call:Call,identity:Option<jwt::Verified>)->Result<Reply,Problem>{
    let (done, rx) = oneshot::channel();
    if queue
        .try_send(Job {
            queued: Instant::now(),
            call,
            identity,
            done,
        })
        .is_err()
    {
        return Err(Problem::Busy);
    }
    rx.await.map_err(|_|Problem::Database)?
}
async fn queue(g: &Gate, call: Call, identity: Option<jwt::Verified>) -> Response {
    match enqueue(g,call,identity).await {
        Ok(ok) => {
            let mut r = response(StatusCode::OK, ok.value);
            if let Some(replayed) = ok.replayed {
                r.headers_mut().insert(
                    "x-qwiz-replayed",
                    HeaderValue::from_static(if replayed { "true" } else { "false" }),
                );
            }
            if let Some(tag) = ok.tag {
                r.headers_mut().insert(header::ETAG, tag);
            }
            r
        }
        Err(e) => failure(e),
    }
}

async fn answer(State(g): State<Gate>, r: Request) -> Response {
    let (parts, body) = r.into_parts();
    if parts.uri.query().is_some() {
        return failure(Problem::Input);
    }
    let identity = match authenticate(&g, &parts.headers) {
        Ok(v) => v,
        Err(e) => return failure(e),
    };
    let input: Input = match body_json(&parts.headers, body).await {
        Ok(v) => v,
        Err(e) => return failure(e),
    };
    let Some(id) = jwt::hex::<16>(&input.request_id) else {
        return failure(Problem::Input);
    };
    if input.room <= 0
        || input.card < 0
        || input.expected_index < 0
        || input.answer.is_empty()
        || input.answer.len() > 800
    {
        return failure(Problem::Input);
    }
    queue(&g, Call::Legacy { input, id }, Some(identity)).await
}
/// Local diagnostics; never exposed through an HTTP endpoint.
#[derive(Clone)]
pub struct RealtimeDiagnostics{started:Arc<AtomicU64>,slots:Arc<tokio::sync::Semaphore>}
impl RealtimeDiagnostics{
    pub fn reads_started(&self)->u64{self.started.load(Ordering::Relaxed)}
    pub fn available_slots(&self)->usize{self.slots.available_permits()}
}
pub struct Bound {
    diagnostics:RealtimeDiagnostics,
    listener: TcpListener,
    router: Router,
    stop:tokio::sync::watch::Sender<bool>,
}
impl Bound {
    pub fn realtime_diagnostics(&self)->RealtimeDiagnostics{self.diagnostics.clone()}
    pub fn address(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
    }
    pub async fn serve(self, stop: impl Future<Output = ()> + Send + 'static) -> io::Result<()> {
        let signal=self.stop;
        axum::serve(self.listener, self.router)
            .with_graceful_shutdown(async move{stop.await;let _=signal.send(true);})
            .await
    }
}
/// Binds IPv4 loopback only. The production API and browser are untouched.
pub async fn bind(
    verifier: Arc<KeyCache>,
    cfg: Config,
    port: u16,
    workers: usize,
) -> Result<Bound, StartError> {
    bind_with_queue(verifier, cfg, port, workers, MAX_QUEUE_SLOTS).await
}

/// Stand-only comparison knob. Connection count is independent of the
/// bounded admission queue; a 100-client burst does not create 100 DB sessions.
pub async fn bind_with_queue(
    verifier: Arc<KeyCache>,
    cfg: Config,
    port: u16,
    workers: usize,
    queue_slots: usize,
) -> Result<Bound, StartError> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .await
        .map_err(|_| StartError::Listener)?;
    let queue = start_workers(cfg.clone(), workers, queue_slots, None, WorkerMode::Stand, None)?;
    // Separate bounded read admission: socket fanout cannot occupy mutation slots.
    let mut event_cfg=cfg.clone();
    event_cfg.application_name(&format!("qwiz-room-read-{}",listener.local_addr().map_err(|_|StartError::Listener)?.port()));
    let started=Arc::new(AtomicU64::new(0));
    let event_queue=start_workers(event_cfg, 2, 4, Some(started.clone()), WorkerMode::Stand, None)?;
    let (stop,signal)=tokio::sync::watch::channel(false);
    let realtime=realtime::start(cfg,signal,listener.local_addr().map_err(|_|StartError::Listener)?.port())?;
    let diagnostics=RealtimeDiagnostics{started,slots:realtime.connection_slots()};
    let router = Router::new()
        .route("/stand/geography/answer", post(answer))
        .route("/rest/v1/rpc/{method}", post(rpc::handle))
        .route("/stand/room-events/ws",get(realtime::upgrade))
        .with_state(Gate { verifier, queue, realtime, event_queue, preview_play:false });
    Ok(Bound { listener, router, stop,diagnostics })
}
