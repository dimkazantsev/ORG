//! Only for the disposable public-schema fixture. No fallback or public bind.
use super::{authenticate_with, body_json, enqueue_on, failure, jwt, public_answer, response, rpc,
    Call, Job, KeyCache, Problem, Reply, StartError, WorkerMode, MAX_QUEUE_SLOTS};
use axum::{extract::{Request, State}, http::StatusCode, response::Response, routing::post, Router};
use postgres::{Client, Config};
use std::{future::Future, io, net::{Ipv4Addr, SocketAddr}, sync::{mpsc, Arc}};
use tokio::net::TcpListener;

#[derive(Clone)]
struct Gate {
    verifier: Arc<KeyCache>,
    queue: mpsc::SyncSender<Job>,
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
        axum::serve(self.listener, self.router).with_graceful_shutdown(stop).await
    }
}

/// Uses the existing RPC URL and JSON body on a separate IPv4 loopback listener.
/// A disposable PG database and explicit fixture marker are mandatory.
pub async fn bind(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize) -> Result<Bound, StartError> {
    bind_backend(verifier, cfg, port, workers, WorkerMode::RustAnswer).await
}

/// Comparison-only oracle: same TCP listener/decoder/queue, a distinct
/// fixture-only login, and the original SQL implementation.
pub async fn bind_legacy_oracle(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize) -> Result<Bound, StartError> {
    bind_backend(verifier, cfg, port, workers, WorkerMode::LegacyOracle).await
}

async fn bind_backend(verifier: Arc<KeyCache>, cfg: Config, port: u16, workers: usize, mode: WorkerMode) -> Result<Bound, StartError> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await.map_err(|_| StartError::Listener)?;
    let queue = super::start_workers(cfg, workers, MAX_QUEUE_SLOTS, None, mode)?;
    let router = Router::new()
        .route("/rest/v1/rpc/qwiz_submit_answer", post(submit))
        .with_state(Gate { verifier, queue });
    Ok(Bound { listener, router })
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

pub(super) fn dispatch(
    conn: &mut Client, identity: Option<&jwt::Verified>, call: Call,
    run: impl FnOnce(&mut Client, &jwt::Verified, &str, &serde_json::Value)
        -> Result<serde_json::Value, public_answer::Error>,
) -> Result<Reply, Problem> {
    use public_answer::Error;
    let identity = identity.ok_or(Problem::Token)?;
    let Call::Ordinary { room, payload } = call else { return Err(Problem::Input); };
    let value = run(conn, identity, &room, &payload).map_err(|e| match e {
        Error::Session => Problem::Token,
        Error::Denied | Error::Ineligible => Problem::Denied,
        Error::Invalid => Problem::Input,
        Error::Closed => Problem::RoundClosed,
        Error::Stale => Problem::Stale,
        Error::FlagLocked => Problem::RoundFlag,
        Error::TimeFog => Problem::RoundTimeFog,
        Error::Duplicate => Problem::RoundDuplicate,
        Error::Unsupported => Problem::Legacy,
        Error::Database | Error::NotIsolated => Problem::Database,
    })?;
    Ok(Reply { value, replayed: None, tag: None })
}
