//! Single private parent-owned stdin frame. Never reads room env vars or
//! leaves a scope descriptor on disk.
use super::{RenderClassroomLease, RenderGroup, PROFILE};
use serde::Deserialize;
use std::io::{self, Read};

const PIPE: &str = "QWIZ_RENDER_PRIVATE_LEASE_PIPE";
const REFUSED: &str = "private classroom bootstrap refused";
const MAX: usize = 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Frame {
    version: u8,
    generation: String,
    room: String,
    code: String,
    capacity: i32,
    admit_until: i64,
    expires_at: i64,
    mixed_editor: bool,
}

fn frame(mut input: impl Read, now: i64) -> Result<RenderClassroomLease, &'static str> {
    // Do not buffer even one byte after the delimiting LF; the existing
    // runtime shutdown reader still owns anything sent after this frame.
    let mut buffer = Vec::new();
    loop {
        let mut byte = [0];
        input.read_exact(&mut byte).map_err(|_| REFUSED)?;
        if byte == [b'\n'] { break; }
        if buffer.len() >= MAX || byte == [b'\r'] { return Err(REFUSED); }
        buffer.push(byte[0]);
    }
    let f: Frame = serde_json::from_slice(&buffer).map_err(|_| REFUSED)?;
    let lease = RenderClassroomLease {
        generation: f.generation, mixed_editor: f.mixed_editor,
        group: RenderGroup { room: f.room, code: f.code, cap: f.capacity,
            end: f.expires_at, classroom: true, admit_until: Some(f.admit_until) },
    };
    if f.version != 1 || !lease.live_at(now) { return Err(REFUSED); }
    Ok(lease)
}

pub fn read_private_classroom_bootstrap() -> Result<Option<RenderClassroomLease>, &'static str> {
    if std::env::var_os(PIPE).is_none() { return Ok(None); }
    if std::env::var(PIPE).as_deref() != Ok("1")
        || std::env::var("QWIZ_RENDER_RELEASE_PROFILE").as_deref() != Ok("classroom-dynamic-v1")
        || std::env::var("QWIZ_RENDER_DB_PROFILE").as_deref() != Ok(PROFILE)
        || std::env::var("RENDER").as_deref() != Ok("true")
        || std::env::var("QWIZ_PREVIEW_ENABLE_PLAY").as_deref() != Ok("1") {
        return Err(REFUSED);
    }
    let now = super::super::jwt::clock().ok_or(REFUSED)? as i64;
    frame(io::stdin().lock(), now).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{Cursor, Write}, process::{Command, Stdio}};

    const GEN: &str = "a1111111-1111-4111-8111-111111111111";
    const ROOM: &str = "b2222222-2222-4222-8222-222222222222";
    fn bits(now: i64) -> serde_json::Value {
        serde_json::json!({"version":1,"generation":GEN,"room":ROOM,"code":"ABCD1234","capacity":100,
            "admitUntil":now+100,"expiresAt":now+200,"mixedEditor":true})
    }
    #[test]
    fn private_pipe_only_consumes_the_bounded_exact_descriptor() {
        let value = bits(1_000);
        let mut input = Cursor::new(format!("{value}\n!"));
        let lease = frame(&mut input, 1_000).unwrap();
        assert_eq!(lease.generation, GEN);
        assert_eq!(lease.group.room(), ROOM);
        assert!(lease.mixed_editor);
        let mut after = [0]; input.read_exact(&mut after).unwrap(); assert_eq!(&after,b"!");
        assert!(frame(value.to_string().as_bytes(), 1_000).is_err());
        assert!(frame(format!("{}\n", "x".repeat(MAX+1)).as_bytes(), 1_000).is_err());
        for (field, bad) in [("version",serde_json::json!(2)),("code",serde_json::json!("bad")),
            ("capacity",serde_json::json!(99)),("expiresAt",serde_json::json!(1_000)),
            ("owner",serde_json::json!(ROOM)),("generation",serde_json::json!("wrong"))] {
            let mut altered=value.clone(); altered[field]=bad;
            assert!(frame(format!("{altered}\n").as_bytes(),1_000).is_err(),"{field}");
        }
    }
    #[test]
    fn private_pipe_inherited_child_rehearsal() {
        // This special case exists only in the Cargo test binary. It does not
        // exist in either production worker's route or executable.
        if std::env::var_os("QWIZ_TEST_PRIVATE_PIPE_CHILD").is_some() {
            let lease=read_private_classroom_bootstrap().unwrap().unwrap();
            assert_eq!(lease.generation, GEN); assert_eq!(lease.group.room(), ROOM);
            assert!(lease.mixed_editor);
            let mut tail=[0];io::stdin().lock().read_exact(&mut tail).unwrap();assert_eq!(&tail,b"!");
            return;
        }
        let now=super::super::super::jwt::clock().unwrap() as i64;
        let mut child=Command::new(std::env::current_exe().unwrap())
            .args(["--exact","geo_http_stand::render_store::lease_pipe::tests::private_pipe_inherited_child_rehearsal"])
            .env("QWIZ_TEST_PRIVATE_PIPE_CHILD","1").env(PIPE,"1").env("RENDER","true")
            .env("QWIZ_RENDER_RELEASE_PROFILE","classroom-dynamic-v1").env("QWIZ_RENDER_DB_PROFILE",PROFILE)
            .env("QWIZ_PREVIEW_ENABLE_PLAY","1").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let mut input=child.stdin.take().unwrap();
        write!(input,"{}\n!",bits(now)).unwrap();drop(input);
        let result=child.wait_with_output().unwrap();assert!(result.status.success());
        assert!(String::from_utf8_lossy(&result.stdout).contains("1 passed"));
    }
}
