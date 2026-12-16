//! Loopback HTTP boundary for the experimental geography adapter.
mod jwt;
use crate::geo_pg_stand::{Adapter, Committed, Error as DbError, Submission};
use axum::{
    body::to_bytes,
    extract::{Request, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
pub use jwt::{AuthError, JwtVerifier, Links};
use postgres::{Config, NoTls};
use serde::Deserialize;
use serde_json::json;
use std::{
    future::Future,
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::Duration,
};
use tokio::{net::TcpListener, sync::oneshot, time::timeout};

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
struct Job {
    input: Input,
    id: [u8; 16],
    token: [u8; 32],
    exp: u64,
    done: oneshot::Sender<Result<Committed, Problem>>,
}
#[derive(Clone)]
struct Gate {
    verifier: Arc<JwtVerifier>,
    bindings: Arc<Links>,
    queue: mpsc::SyncSender<Job>,
}
#[derive(Clone, Copy)]
enum Problem {
    Token,
    Denied,
    Input,
    Large,
    MediaType,
    Busy,
    Stale,
    Conflict,
    Closed,
    Paused,
    Legacy,
    Database,
}
impl From<DbError> for Problem {
    fn from(e: DbError) -> Self {
        match e {
            DbError::Denied => Self::Denied,
            DbError::InvalidInput => Self::Input,
            DbError::Stale => Self::Stale,
            DbError::Conflict => Self::Conflict,
            DbError::Closed => Self::Closed,
            DbError::Paused => Self::Paused,
            DbError::LegacyDeck => Self::Legacy,
            DbError::Database | DbError::WrongDatabase => Self::Database,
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
        Busy => (503, "stand_busy"),
        Stale => (409, "stale_question"),
        Conflict => (409, "request_id_conflict"),
        Closed => (409, "closed"),
        Paused => (409, "paused"),
        Legacy => (409, "legacy_path_required"),
        Database => (503, "stand_unavailable"),
    };
    response(
        StatusCode::from_u16(status).expect("fixed status"),
        json!({"error":code}),
    )
}

fn start_workers(mut cfg: Config, workers: usize) -> Result<mpsc::SyncSender<Job>, StartError> {
    if !(1..=8).contains(&workers)
        || cfg.get_dbname() != Some("qwiz_geo_stand")
        || !matches!(cfg.get_hosts(),[postgres::config::Host::Tcp(s)] if s=="127.0.0.1")
    {
        return Err(StartError::Configuration);
    }
    cfg.connect_timeout(Duration::from_secs(5))
        .options("-c statement_timeout=6000 -c lock_timeout=4000");
    let (tx, rx) = mpsc::sync_channel::<Job>(workers * 2);
    let rx = Arc::new(Mutex::new(rx));
    let (ready, started) = mpsc::channel();
    for _ in 0..workers {
        let cfg = cfg.clone();
        let rx = rx.clone();
        let ready = ready.clone();
        thread::Builder::new()
            .name("qwiz-local-pg".into())
            .spawn(move || {
                let Ok(mut conn) = cfg.connect(NoTls) else {
                    let _ = ready.send(false);
                    return;
                };
                let Ok(mut api) = Adapter::attach(&mut conn) else {
                    let _ = ready.send(false);
                    return;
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
                    let r = if jwt::clock().is_none_or(|t| t >= job.exp) {
                        Err(Problem::Token)
                    } else {
                        api.submit(
                            &job.token,
                            Submission {
                                room: job.input.room,
                                card: job.input.card,
                                expected_index: job.input.expected_index,
                                request_id: job.id,
                                answer: &job.input.answer,
                            },
                        )
                        .map_err(Problem::from)
                    };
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

async fn answer(State(g): State<Gate>, r: Request) -> Response {
    let (parts, body) = r.into_parts();
    if parts.uri.query().is_some() {
        return failure(Problem::Input);
    }
    let mut auth = parts.headers.get_all(header::AUTHORIZATION).iter();
    let value = auth.next().and_then(|v| v.to_str().ok());
    if auth.next().is_some() {
        return failure(Problem::Token);
    }
    let Some((scheme, bearer)) = value.and_then(|s| s.split_once(' ')) else {
        return failure(Problem::Token);
    };
    if !scheme.eq_ignore_ascii_case("Bearer") {
        return failure(Problem::Token);
    }
    let Ok(identity) = g.verifier.verify(bearer) else {
        return failure(Problem::Token);
    };
    let Some((token, exp)) = g.bindings.resolve(identity) else {
        return failure(Problem::Denied);
    };
    let is_json = parts
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"));
    if !is_json {
        return failure(Problem::MediaType);
    }
    let bytes = match timeout(Duration::from_secs(2), to_bytes(body, 8192)).await {
        Ok(Ok(b)) => b,
        Ok(Err(_)) => return failure(Problem::Large),
        Err(_) => return failure(Problem::Input),
    };
    let Ok(input) = serde_json::from_slice::<Input>(&bytes) else {
        return failure(Problem::Input);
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
    let (done, rx) = oneshot::channel();
    if g.queue
        .try_send(Job {
            input,
            id,
            token,
            exp,
            done,
        })
        .is_err()
    {
        return failure(Problem::Busy);
    }
    match rx.await {
        Ok(Ok(ok)) => {
            let mut r = response(StatusCode::OK, ok.response);
            r.headers_mut().insert(
                "x-qwiz-replayed",
                HeaderValue::from_static(if ok.replayed { "true" } else { "false" }),
            );
            r
        }
        Ok(Err(e)) => failure(e),
        Err(_) => failure(Problem::Database),
    }
}
pub struct Bound {
    listener: TcpListener,
    router: Router,
}
impl Bound {
    pub fn address(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
    }
    pub async fn serve(self, stop: impl Future<Output = ()> + Send + 'static) -> io::Result<()> {
        axum::serve(self.listener, self.router)
            .with_graceful_shutdown(stop)
            .await
    }
}
/// Binds IPv4 loopback only. The production API and browser are untouched.
pub async fn bind(
    verifier: JwtVerifier,
    bindings: Links,
    cfg: Config,
    port: u16,
    workers: usize,
) -> Result<Bound, StartError> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .await
        .map_err(|_| StartError::Listener)?;
    let queue = start_workers(cfg, workers)?;
    let router = Router::new()
        .route("/stand/geography/answer", post(answer))
        .with_state(Gate {
            verifier: Arc::new(verifier),
            bindings: Arc::new(bindings),
            queue,
        });
    Ok(Bound { listener, router })
}
