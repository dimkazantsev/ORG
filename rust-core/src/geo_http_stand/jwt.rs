//! Local Supabase-compatible ES256 verifier. Keys are pinned at startup.
use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use serde::Deserialize;
use std::{
    collections::HashMap,
    time::{SystemTime, UNIX_EPOCH},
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
}

pub struct Verified {
    pub(super) sub: String,
    pub(super) session_id: String,
    pub(super) exp: u64,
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
        {
            return Err(AuthError::Invalid);
        }
        Ok(Verified {
            sub: c.sub,
            session_id: c.session_id,
            exp: c.exp,
        })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Link {
    subject: String,
    session_id: String,
    stand_token: String,
}

/// Explicit test-only bridge. The server never returns stand credentials.
pub struct Links {
    entries: HashMap<(String, String), [u8; 32]>,
}
impl Links {
    pub fn from_json(data: &str) -> Result<Self, AuthError> {
        if data.len() > 1_048_576 {
            return Err(AuthError::Config);
        }
        let rows: Vec<Link> = serde_json::from_str(data).map_err(|_| AuthError::Config)?;
        if rows.is_empty() || rows.len() > 4096 {
            return Err(AuthError::Config);
        }
        let mut entries = HashMap::new();
        for row in rows {
            if !uuid(&row.subject) || !uuid(&row.session_id) {
                return Err(AuthError::Config);
            }
            let token = hex::<32>(&row.stand_token).ok_or(AuthError::Config)?;
            if entries
                .insert((row.subject, row.session_id), token)
                .is_some()
            {
                return Err(AuthError::Config);
            }
        }
        Ok(Self { entries })
    }
    pub(super) fn resolve(&self, id: Verified) -> Option<([u8; 32], u64)> {
        self.entries
            .get(&(id.sub, id.session_id))
            .copied()
            .map(|k| (k, id.exp))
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
