//! Local Supabase-compatible ES256 verifier. Key snapshots are pinned to one issuer.
use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use serde::Deserialize;
use std::{
    collections::HashMap,
    sync::{Arc, RwLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Debug, PartialEq, Eq)]
pub enum AuthError {
    Config,
    Invalid,
}
#[derive(Deserialize)]
struct Keys {
    keys: Vec<Jwk>,
}
#[derive(Deserialize)]
struct Jwk {
    kid: String,
    kty: String,
    crv: Option<String>,
    alg: Option<String>,
    x: Option<String>,
    y: Option<String>,
    #[serde(rename = "use")]
    usage: Option<String>,
    key_ops: Option<Vec<String>>,
}
#[derive(Deserialize)]
struct Claims {
    exp: u64,
    iat: u64,
    sub: String,
    session_id: String,
    role: String,
    guest: Option<GuestScope>,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct GuestScope {
    pub room: String,
    pub code: String,
}

#[derive(Clone)]
pub struct Verified {
    pub(super) sub: String,
    pub(super) session_id: String,
    pub(super) exp: u64,
    pub(super) guest: Option<GuestScope>,
}
pub struct JwtVerifier {
    keys: HashMap<String, DecodingKey>,
    policy: Validation,
}
pub(super) fn clock() -> Option<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
}
pub(super) fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, x)| match i {
            8 | 13 | 18 | 23 => x == b'-',
            _ => x.is_ascii_digit() || matches!(x, b'a'..=b'f'),
        })
        && s != "00000000-0000-0000-0000-000000000000"
}
pub(super) fn room_code(s: &str) -> bool {
    s.len() == 8 && s.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
}

impl JwtVerifier {
    pub fn new(issuer: &str, jwks: &str) -> Result<Self, AuthError> {
        if issuer.len() > 200
            || !issuer.starts_with("https://")
            || !issuer.ends_with("/auth/v1")
            || issuer
                .chars()
                .any(|c| c.is_whitespace() || matches!(c, '?' | '#' | '@'))
            || jwks.len() > 65536
        {
            return Err(AuthError::Config);
        }
        let raw: Keys = serde_json::from_str(jwks).map_err(|_| AuthError::Config)?;
        if raw.keys.is_empty() || raw.keys.len() > 16 {
            return Err(AuthError::Config);
        }
        let mut keys = HashMap::new();
        for j in raw.keys {
            // A public key in a mixed JWKS is not automatically usable for this route.
            if j.kty != "EC"
                || j.crv.as_deref() != Some("P-256")
                || j.alg.as_deref() != Some("ES256")
            {
                continue;
            }
            if j.kid.is_empty()
                || j.kid.len() > 128
                || j.usage.as_deref().is_some_and(|u| u != "sig")
                || j.key_ops
                    .as_ref()
                    .is_some_and(|xs| !xs.iter().any(|s| s == "verify"))
            {
                return Err(AuthError::Config);
            }
            let k = DecodingKey::from_ec_components(
                j.x.as_deref().ok_or(AuthError::Config)?,
                j.y.as_deref().ok_or(AuthError::Config)?,
            )
            .map_err(|_| AuthError::Config)?;
            if keys.insert(j.kid, k).is_some() {
                return Err(AuthError::Config);
            }
        }
        if keys.is_empty() {
            return Err(AuthError::Config);
        }
        let mut policy = Validation::new(Algorithm::ES256);
        policy.set_issuer(&[issuer]);
        policy.set_audience(&["authenticated"]);
        policy.set_required_spec_claims(&["iss", "aud", "sub", "exp"]);
        policy.leeway = 0;
        policy.validate_nbf = true;
        Ok(Self { keys, policy })
    }
    pub fn verify(&self, jwt: &str) -> Result<Verified, AuthError> {
        if jwt.len() > 4096 {
            return Err(AuthError::Invalid);
        }
        let h = decode_header(jwt).map_err(|_| AuthError::Invalid)?;
        if h.alg != Algorithm::ES256 {
            return Err(AuthError::Invalid);
        }
        let id = h.kid.ok_or(AuthError::Invalid)?;
        let key = self.keys.get(&id).ok_or(AuthError::Invalid)?;
        let c = decode::<Claims>(jwt, key, &self.policy)
            .map_err(|_| AuthError::Invalid)?
            .claims;
        let now = clock().ok_or(AuthError::Invalid)?;
        if c.role != "authenticated"
            || !uuid(&c.sub)
            || !uuid(&c.session_id)
            || c.exp <= now
            || c.iat > now
            || c.iat >= c.exp
            || c.guest.as_ref().is_some_and(|scope| !uuid(&scope.room) || !room_code(&scope.code))
        {
            return Err(AuthError::Invalid);
        }
        Ok(Verified {
            sub: c.sub,
            session_id: c.session_id,
            exp: c.exp,
            guest: c.guest,
        })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    issuer: String,
    fetched_at: u64,
    jwks: serde_json::Value,
}
struct Generation {
    fetched_at: u64,
    valid_until: u64,
    deadline: Instant,
    verifier: JwtVerifier,
}
/// Bounded last-good snapshot, advanced only by a trusted out-of-band updater.
pub struct KeyCache {
    issuer: String,
    lifetime: Duration,
    active: RwLock<Arc<Generation>>,
}
impl KeyCache {
    pub fn new(issuer: &str, snapshot: &str, lifetime: Duration) -> Result<Self, AuthError> {
        if !(Duration::from_secs(1)..=Duration::from_secs(900)).contains(&lifetime)
            || lifetime.subsec_nanos() != 0
        {
            return Err(AuthError::Config);
        }
        let active = Self::parse(issuer, snapshot, lifetime)?;
        Ok(Self {
            issuer: issuer.into(),
            lifetime,
            active: RwLock::new(Arc::new(active)),
        })
    }

    fn parse(issuer: &str, input: &str, lifetime: Duration) -> Result<Generation, AuthError> {
        if input.len() > 66_560 {
            return Err(AuthError::Config);
        }
        let snap: Snapshot = serde_json::from_str(input).map_err(|_| AuthError::Config)?;
        let now = clock().ok_or(AuthError::Config)?;
        let valid_until = snap
            .fetched_at
            .checked_add(lifetime.as_secs())
            .ok_or(AuthError::Config)?;
        if snap.issuer != issuer || snap.fetched_at > now || valid_until <= now {
            return Err(AuthError::Config);
        }
        let deadline = Instant::now() + Duration::from_secs(valid_until - now);
        Ok(Generation {
            fetched_at: snap.fetched_at,
            valid_until,
            deadline,
            verifier: JwtVerifier::new(issuer, &snap.jwks.to_string())?,
        })
    }

    pub fn refresh(&self, input: &str) -> Result<(), AuthError> {
        let next = Self::parse(&self.issuer, input, self.lifetime)?;
        let mut active = self.active.write().map_err(|_| AuthError::Config)?;
        if next.fetched_at <= active.fetched_at {
            return Err(AuthError::Config);
        }
        *active = Arc::new(next);
        Ok(())
    }

    pub fn verify(&self, jwt: &str) -> Result<Verified, AuthError> {
        let active = self.active.read().map_err(|_| AuthError::Invalid)?.clone();
        if Instant::now() >= active.deadline || clock().is_none_or(|t| t >= active.valid_until) {
            return Err(AuthError::Invalid);
        }
        let mut id = active.verifier.verify(jwt)?;
        id.exp = id.exp.min(active.valid_until);
        Ok(id)
    }
}
pub(super) fn hex<const N: usize>(s: &str) -> Option<[u8; N]> {
    fn half(b: u8) -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            _ => None,
        }
    }
    if s.len() != N * 2 {
        return None;
    }
    let mut out = [0; N];
    for (i, p) in s.as_bytes().chunks_exact(2).enumerate() {
        out[i] = (half(p[0])? << 4) | half(p[1])?;
    }
    Some(out)
}
