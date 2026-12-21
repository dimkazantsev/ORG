//! Explicit Render application → isolated direct Neon adapter. Never accepts
//! a DSN, local override, pooler, fallback trust store or setup credential.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use native_tls::{Certificate, Protocol, TlsConnector};
use postgres::{
    config::{ChannelBinding, SslMode},
    Client, Config,
};
use postgres_native_tls::MakeTlsConnector;
use std::{io::Read, path::PathBuf, time::Duration};

#[path = "render_store_pipe.inc.rs"]
mod lease_pipe;
pub use lease_pipe::read_private_classroom_bootstrap;

pub const PROFILE: &str = "isolated-neon-v1";
const STORE_DB: &str = "qwiz_priz_render_v1";

#[derive(Clone, Copy)]
pub enum RenderStoreRole {
    Game,
    Authority,
}

impl RenderStoreRole {
    const fn login(self) -> &'static str {
        match self {
            Self::Game => "qwiz_fixture_answer_runtime",
            Self::Authority => "qwiz_preview_authenticator",
        }
    }

    const fn password_file(self) -> &'static str {
        match self {
            Self::Game => "QWIZ_RENDER_RUNTIME_PASSWORD_FILE",
            Self::Authority => "QWIZ_RENDER_AUTH_PASSWORD_FILE",
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct RenderGroup {
    room: String,
    code: String,
    cap: i32,
    end: i64,
    classroom: bool,
    admit_until: Option<i64>,
}

impl RenderGroup {
    pub fn from_env() -> Result<Option<Self>, &'static str> {
        let fields = [
            "QWIZ_RENDER_GROUP_ROOM_ID",
            "QWIZ_RENDER_GROUP_ROOM_CODE",
            "QWIZ_RENDER_GROUP_MAX_PLAYERS",
            "QWIZ_RENDER_GROUP_EXPIRES_AT",
        ];
        let classroom = std::env::var("QWIZ_RENDER_RELEASE_PROFILE").as_deref() == Ok("classroom-v1");
        let admit_raw=std::env::var_os("QWIZ_RENDER_CLASSROOM_ADMIT_UNTIL");
        if admit_raw.is_some() && !classroom { return Err("unexpected classroom admission deadline"); }
        if fields.iter().all(|key| std::env::var_os(key).is_none()) {
            return if classroom { Err("missing classroom room pins") } else { Ok(None) };
        }
        let room = std::env::var(fields[0]).map_err(|_| "incomplete pinned initial group")?;
        let code = std::env::var(fields[1]).map_err(|_| "incomplete pinned initial group")?;
        let cap = std::env::var(fields[2])
            .ok()
            .and_then(|value| value.parse::<i32>().ok())
            .filter(|value| (1..=(if classroom { 100 } else { 8 })).contains(value))
            .ok_or("invalid initial group occupancy cap")?;
        let clock = super::jwt::clock().ok_or("initial group clock unavailable")? as i64;
        let admit_until=admit_raw.map(|raw| raw.to_str().filter(|v| !v.starts_with('0') && v.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|v| v.parse::<i64>().ok()).filter(|v| *v>0 && *v<=clock+600)
            .ok_or("invalid classroom admission deadline")).transpose()?;
        let end = std::env::var(fields[3])
            .ok()
            .and_then(|value| value.parse::<i64>().ok())
            .filter(|value| *value > clock && *value <= clock + if admit_until.is_some() { 900 } else { 600 })
            .filter(|value| admit_until.is_none_or(|admit| admit<*value))
            .ok_or("invalid initial group deadline")?;
        if !super::jwt::uuid(&room) || !super::jwt::room_code(&code) {
            return Err("invalid initial group room pin");
        }
        Ok(Some(Self {
            room,
            code,
            cap,
            end,
            classroom,
            admit_until,
        }))
    }
    pub fn room(&self) -> &str {
        &self.room
    }
    pub fn code(&self) -> &str {
        &self.code
    }
    pub fn cap(&self) -> i32 {
        self.cap
    }
    pub fn end(&self) -> i64 {
        self.end
    }

    pub fn admit_until(&self) -> Option<i64> {
        self.admit_until
    }

    pub fn is_classroom(&self) -> bool {
        self.classroom
    }

    pub fn guest_get_sql(&self) -> &'static str {
        if self.classroom {
            "SELECT user_id::text,session_id::text,room_id::text,code,extract(epoch from not_after)::bigint FROM qwiz_release.classroom_guest_get($1::text::uuid,$2::text::uuid,$3,$4,$5,$6,$7::bigint)"
        } else {
            "SELECT user_id::text,session_id::text,room_id::text,code,extract(epoch from not_after)::bigint FROM qwiz_release.group_guest_get($1::text::uuid,$2::text::uuid,$3,$4,$5,$6)"
        }
    }

    pub fn guest_open_sql(&self) -> &'static str {
        if self.classroom {
            "SELECT user_id::text,session_id::text,room_id::text,code,extract(epoch from not_after)::bigint FROM qwiz_release.classroom_guest_open($1::text::uuid,$2::text::uuid,$3,$4,$5,to_timestamp($6::bigint::float8),$7,$8::bigint)"
        } else {
            "SELECT user_id::text,session_id::text,room_id::text,code,extract(epoch from not_after)::bigint FROM qwiz_release.group_guest_open($1::text::uuid,$2::text::uuid,$3,$4,$5,to_timestamp($6::bigint::float8),$7)"
        }
    }

    pub fn verify(&self, db: &mut Client, owner: &str) -> bool {
        let pins: &[&(dyn postgres::types::ToSql+Sync)] = &[&owner,&self.room,&self.code,&self.cap,&self.end];
        if self.classroom {
            db.query_one("SELECT qwiz_release.classroom_accepts($1::text::uuid,$2::text::uuid,$3,$4,$5) AND qwiz_release.classroom_window_matches($2::text::uuid,$5,$6::bigint)",
                &[&owner,&self.room,&self.code,&self.cap,&self.end,&self.admit_until])
        } else {
            db.query_one("SELECT qwiz_release.group_accepts($1::text::uuid,$2::text::uuid,$3,$4,$5)", pins)
        }
        .ok()
        .and_then(|row| row.try_get::<_, bool>(0).ok())
        .unwrap_or(false)
    }
}

/// An independently attested database lease, not a browser-controlled pin.
#[derive(Clone, PartialEq, Eq)]
pub struct RenderClassroomLease {
    pub generation:String,
    pub mixed_editor:bool,
    pub group:RenderGroup,
}

impl RenderClassroomLease {
    fn live_at(&self, now: i64) -> bool {
        let room = &self.group;
        let Some(admit) = room.admit_until else { return false; };
        super::jwt::uuid(&self.generation) && super::jwt::uuid(&room.room)
            && super::jwt::room_code(&room.code) && room.classroom && room.cap == 100
            && now < room.end && room.end<=now.saturating_add(86400)
            && (room.end<=now.saturating_add(900) || room.end.saturating_sub(admit)>=2160)
            && admit > 0 && admit < room.end && admit <= now.saturating_add(600)
    }
}

#[derive(Clone)]
pub struct RenderPostgres {
    config: Config,
    tls: MakeTlsConnector,
    host: String,
    service: String,
    storage: String,
    proof_digest: [u8; 32],
    role: RenderStoreRole,
    classroom_group: Option<RenderGroup>,
    native_classroom_launch: bool,
}

// This error intentionally never encloses a DSN, hostname, driver stack,
// credential or other environment data.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderConnectError {
    Transport,
    Enrollment,
}

fn direct_neon_host(host: &str) -> bool {
    if host.len() > 200 {
        return false;
    }
    let labels: Vec<_> = host.split('.').collect();
    let (endpoint, region, cloud) = match labels.as_slice() {
        [endpoint, region, cloud, "neon", "tech"] => (endpoint, region, cloud),
        [endpoint, shard, region, cloud, "neon", "tech"]
            if shard.strip_prefix("c-").is_some_and(|tail| {
                (1..=3).contains(&tail.len())
                    && !tail.starts_with('0')
                    && tail.bytes().all(|b| b.is_ascii_digit())
            }) =>
        {
            (endpoint, region, cloud)
        }
        _ => return false,
    };
    let label = |s: &str| {
        !s.is_empty()
            && s.len() <= 63
            && !s.starts_with('-')
            && !s.ends_with('-')
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    endpoint.starts_with("ep-")
        && endpoint.len() >= 10
        && !endpoint.ends_with("-pooler")
        && label(endpoint)
        && label(region)
        && matches!(*cloud, "aws" | "azure" | "gcp")
}

fn service_id(id: &str) -> bool {
    (12..=80).contains(&id.len())
        && id.strip_prefix("srv-").is_some_and(|s| {
            s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

fn fixed_file(name: &str, cap: u64) -> Result<Vec<u8>, &'static str> {
    let path = PathBuf::from(std::env::var_os(name).ok_or("missing isolated storage secret file")?);
    if !path.is_absolute() {
        return Err("isolated storage requires an absolute secret file");
    }
    if !std::fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= cap) {
        return Err("invalid isolated storage secret file");
    }
    let file = std::fs::File::open(path).map_err(|_| "isolated storage secret unavailable")?;
    let mut value = Vec::new();
    file.take(cap + 1)
        .read_to_end(&mut value)
        .map_err(|_| "isolated storage secret unavailable")?;
    if value.is_empty() || value.len() as u64 > cap {
        return Err("invalid isolated storage secret file");
    }
    Ok(value)
}

fn canonical_32(raw: &str) -> bool {
    B64.decode(raw)
        .is_ok_and(|bytes| bytes.len() == 32 && B64.encode(&bytes) == raw)
}

fn role_password(raw: &str) -> bool {
    // Neon-managed resets return npg_ followed by twelve ASCII alphanumerics.
    // These are exact password bytes, never URI components or storage proofs.
    canonical_32(raw)
        || raw.strip_prefix("npg_").is_some_and(|suffix| {
            suffix.len() == 12 && suffix.bytes().all(|b| b.is_ascii_alphanumeric())
        })
}

fn secret_line(bytes: &[u8], valid: fn(&str) -> bool) -> Result<&str, &'static str> {
    if !(1..=45).contains(&bytes.len()) {
        return Err("invalid isolated storage secret");
    }
    let raw = std::str::from_utf8(bytes).map_err(|_| "invalid isolated storage secret")?;
    let raw = raw
        .strip_suffix("\r\n")
        .or_else(|| raw.strip_suffix('\n'))
        .unwrap_or(raw);
    if !valid(raw) {
        return Err("invalid isolated storage secret");
    }
    Ok(raw)
}

fn opaque_file(name: &str) -> Result<String, &'static str> {
    secret_line(&fixed_file(name, 45)?, canonical_32).map(str::to_owned)
}

fn password_file(name: &str) -> Result<String, &'static str> {
    secret_line(&fixed_file(name, 45)?, role_password).map(str::to_owned)
}

fn trusted_connector(root: &[u8]) -> Result<MakeTlsConnector, &'static str> {
    let certificate =
        Certificate::from_pem(root).map_err(|_| "invalid isolated storage trust root")?;
    let tls = TlsConnector::builder()
        .min_protocol_version(Some(Protocol::Tlsv12))
        .disable_built_in_roots(true)
        .add_root_certificate(certificate)
        .build()
        .map_err(|_| "isolated storage TLS unavailable")?;
    Ok(MakeTlsConnector::new(tls))
}

impl RenderPostgres {
    pub fn from_env(role: RenderStoreRole) -> Result<Option<Self>, &'static str> {
        let render_web = std::env::var("RENDER").as_deref() == Ok("true")
            && std::env::var("RENDER_SERVICE_TYPE").as_deref() == Ok("web")
            && std::env::var("IS_PULL_REQUEST").as_deref() == Ok("false");
        let Some(profile) = std::env::var_os("QWIZ_RENDER_DB_PROFILE") else {
            if std::env::var_os("RENDER").is_some() {
                return Err("explicit isolated storage required on Render");
            }
            return Ok(None);
        };
        if !render_web
            || profile != PROFILE
            || std::env::var("QWIZ_PREVIEW_ENABLE_PLAY").as_deref() != Ok("1")
        {
            return Err("isolated storage requires the pinned Render play profile");
        }
        // Never read standard or loopback connection strings in this mode.
        if [
            "DATABASE_URL",
            "PGHOST",
            "PGHOSTADDR",
            "QWIZ_GEO_STAND_URL",
            "QWIZ_TARGET_DB_URL",
            "QWIZ_PREVIEW_RUNTIME_DSN",
            "QWIZ_PREVIEW_AUTH_DSN",
            "QWIZ_PILOT_PG_SETUP",
            "QWIZ_PREVIEW_DB_PROOF",
        ]
        .iter()
        .any(|key| std::env::var_os(key).is_some())
        {
            return Err("conflicting PostgreSQL configuration refused");
        }
        let service = std::env::var("QWIZ_RENDER_EXPECT_SERVICE_ID")
            .map_err(|_| "missing isolated storage service pin")?;
        if !service_id(&service)
            || std::env::var("RENDER_SERVICE_ID").as_deref() != Ok(service.as_str())
        {
            return Err("isolated storage service pin refused");
        }
        let host = std::env::var("QWIZ_RENDER_DB_HOST")
            .map_err(|_| "missing isolated storage host pin")?;
        if !direct_neon_host(&host) {
            return Err("isolated storage requires a direct Neon DNS host");
        }
        let storage = std::env::var("QWIZ_RENDER_STORAGE_ID")
            .map_err(|_| "missing isolated storage identifier")?;
        if !super::jwt::uuid(&storage) {
            return Err("invalid isolated storage identifier");
        }
        let proof = opaque_file("QWIZ_RENDER_DB_PROOF_FILE")?;
        let password = password_file(role.password_file())?;
        let tls = trusted_connector(&fixed_file("QWIZ_RENDER_DB_ROOT_PEM_FILE", 32_768)?)?;
        let digest = ring::digest::digest(&ring::digest::SHA256, proof.as_bytes());
        let proof_digest = digest.as_ref().try_into().expect("SHA256 digest length");
        let config = Self::driver_config(&host, 5432, role, &password);
        // Compiled exclusively into the Cargo test binary: keep production
        // attestation, TLS, SCRAM channel binding, and role separation. Only
        // the connection address/certificate name and ephemeral port differ.
        #[cfg(test)]
        let config = if std::env::var("QWIZ_RENDER_TLS_DRIVER_FIXTURE").as_deref()==Ok("1"){
            if host!="ep-quiz-store-1234.c-5.us-west-2.aws.neon.tech" || service!="srv-releasefixture01" ||
                storage!="7829d050-98ca-49cd-b374-aa6d841be670"{return Err("disposable fixture pins required");}
            let port=std::env::var("QWIZ_RENDER_TLS_FIXTURE_PORT").ok().and_then(|v|v.parse::<u16>().ok())
                .filter(|p|*p>=1024).ok_or("disposable fixture port required")?;
            let mut cfg=Self::driver_config("localhost",port,role,&password);
            cfg.hostaddr(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));cfg
        }else{config};
        let classroom_group = if matches!(role, RenderStoreRole::Game)
            && std::env::var("QWIZ_RENDER_RELEASE_PROFILE").as_deref() == Ok("classroom-v1")
        {
            RenderGroup::from_env()?
        } else {
            None
        };
        // The supervisor owns this opt-in profile; public requests cannot
        // select it. Deployments without migration or the corresponding
        // private edge stay on their previous owner-only or pinned modes.
        let native_classroom_launch=std::env::var("QWIZ_RENDER_RELEASE_PROFILE").as_deref()==Ok("classroom-dynamic-v1");
        if native_classroom_launch&&["QWIZ_RENDER_GROUP_ROOM_ID","QWIZ_RENDER_GROUP_ROOM_CODE",
            "QWIZ_RENDER_GROUP_MAX_PLAYERS","QWIZ_RENDER_GROUP_EXPIRES_AT","QWIZ_RENDER_CLASSROOM_ADMIT_UNTIL"]
            .iter().any(|key|std::env::var_os(key).is_some()){
            return Err("dynamic classroom cannot use room environment pins");
        }
        Ok(Some(Self {
            config,
            tls,
            host,
            service,
            storage,
            proof_digest,
            role,
            classroom_group,
            native_classroom_launch,
        }))
    }

    fn driver_config(host: &str, port: u16, role: RenderStoreRole, password: &str) -> Config {
        let mut cfg = Config::new();
        cfg.host(host)
            .port(port)
            .dbname(STORE_DB)
            .user(role.login())
            .password(password)
            .ssl_mode(SslMode::Require)
            .channel_binding(ChannelBinding::Require)
            .connect_timeout(Duration::from_secs(5))
            .options("-c statement_timeout=6000 -c lock_timeout=4000")
            .application_name(match role {
                RenderStoreRole::Game => "qwiz-ci-answer-worker",
                RenderStoreRole::Authority => "qwiz-render-owner-authority",
            });
        cfg
    }

    pub(super) fn listener_label(&mut self, port: u16) {
        self.config
            .application_name(&format!("qwiz-room-listen-{port}"));
    }

    pub(super) fn is_game(&self) -> bool {
        matches!(self.role, RenderStoreRole::Game)
    }

    pub(super) fn native_classroom_launch(&self)->bool {
        self.native_classroom_launch && self.is_game()
    }

    /// Private descriptor read for the authority/supervisor, never reachable
    /// via the browser RPC. Same strict DB role/proof as guest issuance.
    pub fn current_classroom_lease(&self, owner:&str)->Result<Option<RenderClassroomLease>, RenderConnectError> {
        if self.is_game()||!self.native_classroom_launch||!super::jwt::uuid(owner){
            return Err(RenderConnectError::Enrollment);
        }
        let mut conn=self.connect()?;
        let row=conn.query_opt("SELECT generation::text,room_id::text,room_code,capacity,admit_until,expires_at,mixed_editor FROM qwiz_release.native_classroom_lease($1::text::uuid)",&[&owner]).map_err(|_|RenderConnectError::Enrollment)?;
        let Some(row)=row else{return Ok(None)};
        let generation:String=row.try_get(0).map_err(|_|RenderConnectError::Enrollment)?;
        let room:String=row.try_get(1).map_err(|_|RenderConnectError::Enrollment)?;
        let code:String=row.try_get(2).map_err(|_|RenderConnectError::Enrollment)?;
        let cap:i32=row.try_get(3).map_err(|_|RenderConnectError::Enrollment)?;
        let admit:i64=row.try_get(4).map_err(|_|RenderConnectError::Enrollment)?;
        let end:i64=row.try_get(5).map_err(|_|RenderConnectError::Enrollment)?;
        let mixed_editor:bool=row.try_get(6).map_err(|_|RenderConnectError::Enrollment)?;
        let now=super::jwt::clock().ok_or(RenderConnectError::Enrollment)? as i64;
        let lease = RenderClassroomLease { generation, mixed_editor,
            group: RenderGroup { room, code, cap, end, classroom: true, admit_until: Some(admit) } };
        if !lease.live_at(now) {
            return Err(RenderConnectError::Enrollment);
        }
        Ok(Some(lease))
    }

    /// For an inherited private bootstrap only. This does not read a new DB
    /// role or descriptor. The authority must independently attest the same
    /// generation before the parent can attach the pair to any public edge.
    pub fn bind_private_classroom_game(&mut self, lease: &RenderClassroomLease) -> Result<(), &'static str> {
        let now = super::jwt::clock().ok_or("private classroom bootstrap refused")? as i64;
        if !self.is_game() || !self.native_classroom_launch || self.classroom_group.is_some() || !lease.live_at(now) {
            return Err("private classroom bootstrap refused");
        }
        self.classroom_group = Some(lease.group.clone());
        Ok(())
    }

    pub fn classroom_group(&self) -> Option<&RenderGroup> {
        self.classroom_group.as_ref()
    }

    pub fn connect(&self) -> Result<Client, RenderConnectError> {
        let mut db = self
            .config
            .connect(self.tls.clone())
            .map_err(|_| RenderConnectError::Transport)?;
        let verified = db.query_one(
            "SELECT current_user=$1 AND current_database()='qwiz_priz_render_v1'
              AND qwiz_release.accepts($2::text::uuid,$3,$4,$5)
              AND NOT pg_catalog.has_database_privilege(current_user,current_database(),'CREATE,TEMP')
              AND NOT pg_catalog.has_schema_privilege(current_user,'public','CREATE')
              AND NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=current_user AND
                 (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
              AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members m
                 JOIN pg_catalog.pg_roles r ON r.oid=m.member WHERE r.rolname=current_user)",
            &[&self.role.login(), &self.storage, &self.host, &self.service, &self.proof_digest.as_slice()],
        ).ok().and_then(|row|row.try_get::<_,bool>(0).ok()).unwrap_or(false);
        if !verified {
            return Err(RenderConnectError::Enrollment);
        }
        Ok(db)
    }
}

#[cfg(test)]
mod tests {
    include!("render_store_handoff.inc.rs");
    use super::*;

    #[test]
    fn render_neon_generated_password_is_not_a_proof_or_generic_secret() {
        // Documentation-shaped synthetic credential. Never use live credentials in tests.
        const GENERATED: &str = "npg_A0b1C2d3E4f5";
        let local = B64.encode([137u8; 32]);
        assert_eq!(
            secret_line(local.as_bytes(), role_password),
            Ok(local.as_str())
        );
        assert_eq!(
            secret_line(local.as_bytes(), canonical_32),
            Ok(local.as_str())
        );
        assert_eq!(
            secret_line(GENERATED.as_bytes(), role_password),
            Ok(GENERATED)
        );
        let with_line = format!("{GENERATED}\r\n");
        assert_eq!(
            secret_line(with_line.as_bytes(), role_password),
            Ok(GENERATED)
        );
        assert!(secret_line(GENERATED.as_bytes(), canonical_32).is_err());
        for invalid in [
            b"npg_A0b1C2d3E4f".as_slice(),
            b"npg_A0b1C2d3E4f56",
            b"NPg_A0b1C2d3E4f5",
            b"npg_A0b1C2d3E4_5",
            b"npg_A0b1C2d3E4;5",
            b"npg_A0b1C2d3E4f5\n\n",
            b"npg_A0b1C2d3E4f5 ",
            b"npg_A0b1C2d3E4\0f5",
            b"npg_A0b1C2d3E4\xff5",
            b"ab12",
        ] {
            assert!(secret_line(invalid, role_password).is_err());
        }
        assert!(secret_line(&[b'A'; 46], role_password).is_err());
    }
    #[test]
    fn only_direct_provider_names_are_eligible() {
        assert!(direct_neon_host(
            "ep-quiz-store-1234.c-5.us-west-2.aws.neon.tech"
        ));
        assert!(direct_neon_host(
            "ep-quiz-store-1234.us-east-2.aws.neon.tech"
        ));
        for host in [
            "ep-quiz-store-1234-pooler.us-east-2.aws.neon.tech",
            "ep-quiz-store-1234-pooler.c-5.us-west-2.aws.neon.tech",
            "ep-quiz-store-1234.c-05.us-west-2.aws.neon.tech",
            "ep-quiz-store-1234.other.us-west-2.aws.neon.tech",
            "ep-quiz-store-1234.us-east-2.aws.neon.tech.example.org",
            "ep-quiz-store-1234.us-east-2.aws.neon.tech.",
            "db.shared.supabase.co",
            "localhost",
            "127.0.0.1",
            "postgresql://ep-quiz-store-1234.us-east-2.aws.neon.tech",
            "ep-quiz-store-1234.us-east-2.aws.neon.tech:5432",
            "ep-quiz-store-1234.us-east-2.aws.neon.tech,localhost",
            "ep-quiz-store-1234.us-east-2.amazonaws.com",
        ] {
            assert!(!direct_neon_host(host));
        }
    }

    #[test]
    #[ignore = "fixture-only PostgreSQL TLS negotiated on 127.0.0.1"]
    fn enrolled_disposable_tls_boundary() {
        use super::super::{public_answer_http, KeyCache};
        use ring::{
            rand::SystemRandom,
            signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
        };
        use std::{
            net::{IpAddr, Ipv4Addr},
            sync::Arc,
            time::{SystemTime, UNIX_EPOCH},
        };
        let port = std::env::var("QWIZ_RENDER_TLS_FIXTURE_PORT")
            .unwrap()
            .parse::<u16>()
            .unwrap();
        assert!(port >= 1024);
        let host = "ep-quiz-store-1234.c-5.us-west-2.aws.neon.tech".to_owned();
        let storage = "7829d050-98ca-49cd-b374-aa6d841be670".to_owned();
        let service = "srv-releasefixture01".to_owned();
        let proof = opaque_file("QWIZ_RENDER_TLS_FIXTURE_PROOF").unwrap();
        let proof_digest = ring::digest::digest(&ring::digest::SHA256, proof.as_bytes())
            .as_ref()
            .try_into()
            .unwrap();
        let root = fixed_file("QWIZ_RENDER_TLS_FIXTURE_CA", 32_768).unwrap();
        let wrong_root = fixed_file("QWIZ_RENDER_TLS_FIXTURE_OTHER_CA", 32_768).unwrap();
        let target = |role, server, ca: &[u8]| {
            let password = password_file(match role {
                RenderStoreRole::Game => "QWIZ_RENDER_TLS_FIXTURE_GAME",
                RenderStoreRole::Authority => "QWIZ_RENDER_TLS_FIXTURE_AUTH",
            })
            .unwrap();
            let mut config = RenderPostgres::driver_config(server, port, role, &password);
            // Test-only route, cannot be chosen by the executable/provider configuration.
            config.hostaddr(IpAddr::V4(Ipv4Addr::LOCALHOST));
            RenderPostgres {
                role,
                classroom_group: None,
                native_classroom_launch:false,
                config,
                tls: trusted_connector(ca).unwrap(),
                host: host.clone(),
                storage: storage.clone(),
                service: service.clone(),
                proof_digest,
            }
        };

        let game = target(RenderStoreRole::Game, "localhost", &root);
        let authority = target(RenderStoreRole::Authority, "localhost", &root);
        let mut game_db = game.connect().expect("verified TLS game role required");
        let mut auth_db = authority
            .connect()
            .expect("verified TLS authority role required");
        assert_eq!(
            game_db
                .query_one("SELECT current_database()", &[])
                .unwrap()
                .get::<_, String>(0),
            STORE_DB
        );
        for db in [&mut game_db, &mut auth_db] {
            let e = db
                .batch_execute("CREATE TEMP TABLE not_allowed(id int)")
                .unwrap_err();
            assert_eq!(
                e.code(),
                Some(&postgres::error::SqlState::INSUFFICIENT_PRIVILEGE)
            );
            let e = db
                .batch_execute("CREATE TABLE public.not_allowed(id int)")
                .unwrap_err();
            assert_eq!(
                e.code(),
                Some(&postgres::error::SqlState::INSUFFICIENT_PRIVILEGE)
            );
        }
        let no_acl = auth_db
            .query("SELECT * FROM public.qwiz_fixture_host_acl", &[])
            .unwrap_err();
        assert_eq!(
            no_acl.code(),
            Some(&postgres::error::SqlState::INSUFFICIENT_PRIVILEGE)
        );
        let no_passport = game_db
            .query("SELECT * FROM qwiz_release.enrollment", &[])
            .unwrap_err();
        assert_eq!(
            no_passport.code(),
            Some(&postgres::error::SqlState::INSUFFICIENT_PRIVILEGE)
        );

        let owner = std::env::var("QWIZ_RENDER_TLS_FIXTURE_GROUP_OWNER").unwrap();
        let group = RenderGroup {
            room: std::env::var("QWIZ_RENDER_TLS_FIXTURE_GROUP_ROOM").unwrap(),
            code: std::env::var("QWIZ_RENDER_TLS_FIXTURE_GROUP_CODE").unwrap(),
            end: std::env::var("QWIZ_RENDER_TLS_FIXTURE_GROUP_END")
                .unwrap()
                .parse()
                .unwrap(),
            cap: 2,
            classroom: false,
            admit_until: None,
        };
        assert!(group.verify(&mut auth_db, &owner));
        for wrong in [
            RenderGroup {
                cap: 3,
                ..group.clone()
            },
            RenderGroup {
                end: group.end - 1,
                ..group.clone()
            },
            RenderGroup {
                room: "0404debb-01ae-4a46-9eaa-afef63787031".into(),
                ..group.clone()
            },
        ] {
            assert!(!wrong.verify(&mut auth_db, &owner));
        }
        let no_unscoped = auth_db
            .query(
                "SELECT * FROM auth.qwiz_preview_guest_get($1::text::uuid,$2)",
                &[&owner, &[5u8; 32].as_slice()],
            )
            .unwrap_err();
        assert_eq!(
            no_unscoped.code(),
            Some(&postgres::error::SqlState::INSUFFICIENT_PRIVILEGE)
        );
        let barrier = Arc::new(std::sync::Barrier::new(3));
        let handles=(1..=3u8).map(|id|{
            let (authority,barrier,group,owner)=(authority.clone(),barrier.clone(),group.clone(),owner.clone());
            std::thread::spawn(move||{
                barrier.wait();
                let mut db=authority.connect().expect("role TLS mutual verification");
                let digest=[id;32];
                let expiry=group.end+30;
                let row=db.query_opt(
                    "SELECT user_id::text,extract(epoch from not_after)::bigint FROM qwiz_release.group_guest_open($1::text::uuid,$2::text::uuid,$3,$4,$5,to_timestamp($6::bigint::float8),$7)",
                    &[&owner,&group.room,&group.code,&group.cap,&group.end,&expiry,&digest.as_slice()],
                ).unwrap();
                row.map(|r|{
                    let user=r.get::<_,String>(0);
                    assert_eq!(r.get::<_,i64>(1),group.end);
                    let same=db.query_one("SELECT user_id::text FROM qwiz_release.group_guest_get($1::text::uuid,$2::text::uuid,$3,$4,$5,$6)",
                        &[&owner,&group.room,&group.code,&group.cap,&group.end,&digest.as_slice()]).unwrap();
                    assert_eq!(same.get::<_,String>(0),user);
                    user
                })
            })
        }).collect::<Vec<_>>();
        let mut users = handles
            .into_iter()
            .filter_map(|run| run.join().unwrap())
            .collect::<Vec<_>>();
        users.sort();
        users.dedup();
        assert_eq!(users.len(), 2);
        drop(auth_db);
        let old_pid = game_db
            .query_one("SELECT pg_backend_pid()", &[])
            .unwrap()
            .get::<_, i32>(0);
        let mut adapter =
            super::super::public_answer::PublicAnswer::attach_preverified_render(&mut game_db)
                .unwrap();
        // Terminate only this test-owned TLS session on the disposable local PostgreSQL.
        assert!(game_db
            .simple_query("SELECT pg_terminate_backend(pg_backend_pid())")
            .is_err());
        if !game_db.is_closed() {
            let _ = game_db.simple_query("SELECT 1");
        }
        assert!(game_db.is_closed());
        super::super::refresh_render_connection(
            &super::super::StoreTarget::Render(game.clone()),
            &mut game_db,
            &mut adapter,
        )
        .ok()
        .unwrap();
        let new_pid = game_db
            .query_one("SELECT pg_backend_pid()", &[])
            .unwrap()
            .get::<_, i32>(0);
        assert_ne!(old_pid, new_pid);
        drop(game_db);

        for bad in [
            target(RenderStoreRole::Game, "wrong-host.invalid", &root),
            target(RenderStoreRole::Game, "localhost", &wrong_root),
        ] {
            assert!(matches!(bad.connect(), Err(RenderConnectError::Transport)));
        }
        let mut bad = game.clone();
        bad.proof_digest = [0; 32];
        assert!(matches!(bad.connect(), Err(RenderConnectError::Enrollment)));
        let mut bad = game.clone();
        bad.service = "srv-otherfixture01".to_owned();
        assert!(matches!(bad.connect(), Err(RenderConnectError::Enrollment)));
        let mut bad = game.clone();
        bad.storage = "66d22850-7890-40cf-9918-bbbc36f44651".to_owned();
        assert!(matches!(bad.connect(), Err(RenderConnectError::Enrollment)));

        let rng = SystemRandom::new();
        let pkt = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let key =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkt.as_ref(), &rng).unwrap();
        let point = key.public_key().as_ref();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let iss = "https://qwiz-persistent-preview.invalid/auth/v1";
        let snapshot = serde_json::json!({"issuer":iss,"fetched_at":now,"jwks":{"keys":[
            {"kty":"EC","crv":"P-256","alg":"ES256","kid":"fixture","x":B64.encode(&point[1..33]),"y":B64.encode(&point[33..65])}
        ]}});
        let cache =
            Arc::new(KeyCache::new(iss, &snapshot.to_string(), Duration::from_secs(900)).unwrap());
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async {
                let bound = public_answer_http::bind_render_play(cache.clone(), game, 0, 2)
                    .await
                    .expect("verified TLS game, event readers and listener required");
                assert!(bound.address().unwrap().ip().is_loopback());
                assert!(public_answer_http::bind_render_play(cache, authority, 0, 2)
                    .await
                    .is_err());
            });
        println!("RENDER_STORE_TLS fixture_pg=1 verified_role=2 worker_listen=1 demand_reconnect=1 group_capacity=2 wrong_name_root_denied=2 wrong_marker_denied=3 no_ddl=1");
    }
}
