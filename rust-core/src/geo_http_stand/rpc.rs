//! Stand-only RPC shapes; do not redirect live browser calls here.
use super::{authenticate, body_json, failure, jwt, queue, Call, Gate, Problem, QuestionContext};
use axum::{
    extract::{Path, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::Response,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    p_room: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ArchivePreview {p_confirm:Option<bool>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CinemaReady {p_code:String,p_index:i32,p_expected:String,p_mode:String,p_key:Option<String>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectorSettings {p_room:String,p_enabled:Option<bool>,p_volume:Option<i16>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectorMusic {p_room:String,p_enable:Option<bool>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct VerdictRead {pub(super) p_room:String,pub(super) p_index:i32}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StudentIdentityRequest {p_action:String,#[serde(default="empty_data")] p_data:serde_json::Value}
fn empty_data()->serde_json::Value{serde_json::json!({})}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct JoinRoom {
    pub(super) p_code:String,pub(super) p_name:String,#[serde(default)] pub(super) p_group:String,
    #[serde(default)] pub(super) p_team:Option<String>,#[serde(default)] pub(super) p_inviter:Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Play {
    p_room: String,
    p_answer: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Projection {
    p_code: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Control {
    pub(super) p_room: String,
    pub(super) p_action: String,
    pub(super) p_revision: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BonusVote {p_room:String,p_choice:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BlitzVote {p_room:String,p_choice:i32,p_phase:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CaptainFlip {p_room:String,p_action:String,p_tile:Option<u8>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RoulettePick {p_room:String,p_card:i32,p_slot:i32}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoiseClaim {p_attempt:String,p_instance:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RoomEvents {p_room:String,p_after:i64}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoiseSubmit {p_attempt:String,p_slot:i32,p_quiet:i32,p_observed:i32,p_instance:Option<String>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretSubmit {
    p_room:String,
    p_answer:Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Ordinary {
    pub(super) p_room: String,
    pub(super) p_payload: serde_json::Value,
}

pub(super) fn tag(room: &str, c: QuestionContext) -> HeaderValue {
    HeaderValue::from_str(&format!(
        "\"qg:{room}:{}:{}:{}\"",
        c.generation, c.card, c.index
    ))
    .expect("validated UUID and integers")
}

pub(super) fn one(h: &HeaderMap, name: impl axum::http::header::AsHeaderName) -> Option<&str> {
    let mut v = h.get_all(name).iter();
    match (v.next(), v.next()) {
        (Some(x), None) => x.to_str().ok(),
        _ => None,
    }
}

pub(super) fn context(room: &str, raw: &str) -> Option<QuestionContext> {
    if raw.len() > 90 {
        return None;
    }
    let mut parts = raw.strip_prefix("\"qg:")?.strip_suffix('"')?.split(':');
    if parts.next()? != room {
        return None;
    }
    let c = QuestionContext {
        generation: parts.next()?.parse().ok()?,
        card: parts.next()?.parse().ok()?,
        index: parts.next()?.parse().ok()?,
    };
    (parts.next().is_none()
        && c.generation > 0
        && c.card >= 0
        && c.index >= 0
        && tag(room, c).to_str().ok()? == raw)
        .then_some(c)
}

pub(super) async fn handle(
    State(g): State<Gate>,
    Path(method): Path<String>,
    r: Request,
) -> Response {
    let (parts, body) = r.into_parts();
    if parts.uri.query().is_some() {
        return failure(Problem::Input);
    }
    if method=="qwiz_host_rooms"||method=="qwiz_clear_finished_rooms"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let archive_preview=method=="qwiz_clear_finished_rooms";
        if archive_preview{
            let p:ArchivePreview=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
            // Hard purge needs the complete room dependency graph and history.
            // Never report successful deletion, silently hide data or fall back.
            if p.p_confirm==Some(true){return failure(Problem::Legacy)}
        }else{
            let _:Empty=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        }
        return queue(&g,Call::HostDirectory{archive_preview},Some(identity)).await;
    }
    if method=="qwiz_cinema_ready"{
        let identity=if parts.headers.contains_key(header::AUTHORIZATION){match authenticate(&g,&parts.headers){Ok(who)=>Some(who),Err(e)=>return failure(e)}}else{None};
        let p:CinemaReady=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if p.p_code.len()!=8||!p.p_code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F'))||p.p_index<0
           ||p.p_expected.len()>48||p.p_expected.is_empty()||!matches!(p.p_mode.as_str(),"video"|"frame"|"skip")||p.p_key.as_ref().is_some_and(|k|!jwt::uuid(k)){return failure(Problem::Input)}
        return queue(&g,Call::CinemaReady{code:p.p_code,index:p.p_index,expected:p.p_expected,mode:p.p_mode,key:p.p_key},identity).await;
    }
    if method=="qwiz_audience_active_room"{
        let _:Empty=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        return queue(&g,Call::AudienceActiveRoom,None).await;
    }
    if method=="qwiz_projector_settings"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:ProjectorSettings=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||p.p_volume.is_some_and(|v|!(0..=100).contains(&v)){return failure(Problem::Input)}
        return queue(&g,Call::ProjectorPreferences{room:p.p_room,enabled:p.p_enabled,volume:p.p_volume,music:None,music_only:false},Some(identity)).await;
    }
    if method=="qwiz_projector_music"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:ProjectorMusic=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room){return failure(Problem::Input)}
        return queue(&g,Call::ProjectorPreferences{room:p.p_room,enabled:None,volume:None,music:p.p_enable,music_only:true},Some(identity)).await;
    }
    if matches!(method.as_str(),"qwiz_secret_code_state"|"qwiz_party_arcade_read"|"qwiz_noise_snapshot"){
        let identity=if parts.headers.contains_key(header::AUTHORIZATION){
            match authenticate(&g,&parts.headers){Ok(who)=>Some(who),Err(e)=>return failure(e)}
        }else{None};
        let p:Projection=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if p.p_code.len()!=8||!p.p_code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F')){return failure(Problem::Input)}
        let call=if method=="qwiz_noise_snapshot"{Call::NoiseRead{code:p.p_code}}else{Call::SecretRead{code:p.p_code,arcade:method=="qwiz_party_arcade_read"}};
        return queue(&g,call,identity).await;
    }
    if matches!(method.as_str(),"org_next_join"|"qwiz_join_team"){
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:JoinRoom=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        let code=p.p_code.trim().to_ascii_uppercase();
        if code.len()!=8||!code.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'A'..=b'F'))
          ||p.p_team.as_ref().is_some_and(|v|!jwt::uuid(v))||p.p_inviter.as_ref().is_some_and(|v|!jwt::uuid(v))
          ||method=="org_next_join"&&(p.p_team.is_some()||p.p_inviter.is_some()){return failure(Problem::Input)}
        return queue(&g,Call::OrdinaryJoin{code,name:p.p_name,group:p.p_group,team:p.p_team,inviter:p.p_inviter},Some(identity)).await;
    }
    if method=="qwiz_student_identity"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:StudentIdentityRequest=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        let action=match p.p_action.as_str(){
            "me" if p.p_data.as_object().is_some_and(|o|o.is_empty())=>crate::student_identity::Action::Me,
            "me"=>return failure(Problem::Input),
            "update"=>match serde_json::from_value(p.p_data){Ok(v)=>crate::student_identity::Action::Update(v),Err(_)=>return failure(Problem::Input)},
            "register"=>match serde_json::from_value(p.p_data){Ok(v)=>crate::student_identity::Action::Register(v),Err(_)=>return failure(Problem::Input)},
            "login"=>match serde_json::from_value(p.p_data){Ok(v)=>crate::student_identity::Action::Login(v),Err(_)=>return failure(Problem::Input)},
            "change_password"=>match serde_json::from_value(p.p_data){Ok(v)=>crate::student_identity::Action::ChangePassword(v),Err(_)=>return failure(Problem::Input)},
            "pair_create" if p.p_data.as_object().is_some_and(|o|o.is_empty())=>crate::student_identity::Action::PairCreate,
            "pair_create"=>return failure(Problem::Input),
            "pair_claim"=>match serde_json::from_value(p.p_data){Ok(v)=>crate::student_identity::Action::PairClaim(v),Err(_)=>return failure(Problem::Input)},
            _=>return failure(Problem::Legacy)
        };
        return queue(&g,Call::StudentIdentity{action},Some(identity)).await;
    }
    if method=="qwiz_my_question_result"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:VerdictRead=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||p.p_index<0{return failure(Problem::Input)}
        return queue(&g,Call::OrdinaryVerdict{room:p.p_room,index:p.p_index},Some(identity)).await;
    }
    if method=="qwiz_room_projector_ticket"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:Read=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room){return failure(Problem::Input)}
        return queue(&g,Call::ProjectorTicket{room:p.p_room},Some(identity)).await;
    }
    if method=="qwiz_room_projector_events"{
        let Some(ticket)=one(&parts.headers,header::AUTHORIZATION)
            .and_then(|v|v.split_once(' ')).filter(|(s,_)|s.eq_ignore_ascii_case("Projector"))
            .and_then(|(_,v)|jwt::hex::<32>(v))else{return failure(Problem::Token)};
        let p:RoomEvents=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||!(0..=9007199254740991).contains(&p.p_after){return failure(Problem::Input)}
        return queue(&g,Call::ProjectorEvents{room:p.p_room,ticket,after:p.p_after,preview:false},None).await;
    }
    if method=="qwiz_room_events"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:RoomEvents=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||!(0..=9007199254740991).contains(&p.p_after){return failure(Problem::Input)}
        return queue(&g,Call::RoomEvents{room:p.p_room,after:p.p_after},Some(identity)).await;
    }
    if method=="qwiz_noise_claim"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:NoiseClaim=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_attempt)||!jwt::uuid(&p.p_instance){return failure(Problem::Input)}
        return queue(&g,Call::NoiseClaim{attempt:p.p_attempt,instance:p.p_instance},Some(identity)).await;
    }
    if method=="qwiz_noise_submit"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:NoiseSubmit=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_attempt)||p.p_instance.as_ref().is_some_and(|id|!jwt::uuid(id)){return failure(Problem::Input)}
        return queue(&g,Call::NoiseSubmit{attempt:p.p_attempt,slot:p.p_slot,quiet:p.p_quiet,observed:p.p_observed,instance:p.p_instance},Some(identity)).await;
    }
    if method=="qwiz_roulette_pick"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:RoulettePick=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||p.p_card<0||!(1..=8).contains(&p.p_slot){return failure(Problem::Input)}
        return queue(&g,Call::RoulettePick{room:p.p_room,card:p.p_card,slot:p.p_slot},Some(identity)).await;
    }
    if method=="qwiz_arcade_play"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:CaptainFlip=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||p.p_action!="flip"{return failure(Problem::Input)}
        let Some(tile)=p.p_tile.filter(|&t|t<12) else{return failure(Problem::Input)};
        return queue(&g,Call::CaptainFlip{room:p.p_room,tile},Some(identity)).await;
    }
    if method=="qwiz_consensus_vote"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:BlitzVote=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||!(0..=3).contains(&p.p_choice)||!matches!(p.p_phase.as_str(),"vote"|"final"){return failure(Problem::Input)}
        return queue(&g,Call::BlitzVote{room:p.p_room,choice:p.p_choice,phase:p.p_phase},Some(identity)).await;
    }
    if method=="qwiz_vote_boost"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:BonusVote=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||p.p_choice.len()>32{return failure(Problem::Input)}
        return queue(&g,Call::BonusVote{room:p.p_room,choice:p.p_choice},Some(identity)).await;
    }
    if method=="qwiz_secret_code_submit"{
        let identity=match authenticate(&g,&parts.headers){Ok(who)=>who,Err(e)=>return failure(e)};
        let p:SecretSubmit=match body_json(&parts.headers,body).await{Ok(v)=>v,Err(e)=>return failure(e)};
        if !jwt::uuid(&p.p_room)||p.p_answer.len()>12||p.p_answer.iter().any(|s|s.is_empty()||s.len()>64){return failure(Problem::Input)}
        return queue(&g,Call::SecretSubmit{room:p.p_room,answer:p.p_answer},Some(identity)).await;
    }
    if method == "qwiz_geo_projection" {
        let v: Projection = match body_json(&parts.headers, body).await {
            Ok(v) => v,
            Err(e) => return failure(e),
        };
        // Public projector code resolves aggregated data only, never a member or an answer key.
        return queue(&g, Call::Projection { code: v.p_code }, None).await;
    }
    if method == "qwiz_party_state" || method == "qwiz_party_control_checked" {
        let identity = match authenticate(&g, &parts.headers) {
            Ok(v) => v,
            Err(e) => return failure(e),
        };
        let call = if method == "qwiz_party_state" {
            let p: Projection = match body_json(&parts.headers, body).await {
                Ok(v) => v,
                Err(e) => return failure(e),
            };
            if p.p_code.len() != 8
                || !p
                    .p_code
                    .bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
            {
                return failure(Problem::Input);
            }
            Call::Host {
                selector: p.p_code,
                revision: None,
                action: None,
            }
        } else {
            let p: Control = match body_json(&parts.headers, body).await {
                Ok(v) => v,
                Err(e) => return failure(e),
            };
            if !jwt::uuid(&p.p_room) || jwt::hex::<16>(&p.p_revision).is_none() {
                return failure(Problem::Input);
            }
            if !matches!(p.p_action.as_str(), "next" | "reveal" | "pause" | "resume" | "back" | "finish") {
                return failure(Problem::Legacy);
            }
            Call::Host {
                selector: p.p_room,
                revision: Some(p.p_revision),
                action: Some(p.p_action),
            }
        };
        return queue(&g, call, Some(identity)).await;
    }
    if method == "qwiz_party_state_read" || method == "qwiz_party_projection_read" {
        let projector = method == "qwiz_party_projection_read";
        let identity = if projector {
            None
        } else {
            match authenticate(&g, &parts.headers) {
                Ok(v) => Some(v),
                Err(e) => return failure(e),
            }
        };
        let p: Projection = match body_json(&parts.headers, body).await {
            Ok(v) => v,
            Err(e) => return failure(e),
        };
        let code = if projector {
            p.p_code
        } else {
            p.p_code.trim().to_ascii_uppercase()
        };
        if code.len() != 8
            || !code
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
        {
            return failure(Problem::Input);
        }
        return queue(&g, Call::OrdinaryView { code, projector }, identity).await;
    }
    if method == "qwiz_submit_answer" {
        let identity = match authenticate(&g, &parts.headers) {
            Ok(v) => v,
            Err(e) => return failure(e),
        };
        let input: Ordinary = match body_json(&parts.headers, body).await {
            Ok(v) => v,
            Err(e) => return failure(e),
        };
        if !jwt::uuid(&input.p_room) {
            return failure(Problem::Input);
        }
        return queue(
            &g,
            Call::Ordinary {
                room: input.p_room,
                payload: input.p_payload,
            },
            Some(identity),
        )
        .await;
    }
    if method != "qwiz_geo_read" && method != "qwiz_geo_play" {
        return super::response(
            StatusCode::NOT_FOUND,
            serde_json::json!({"error":"unknown_rpc"}),
        );
    }
    let identity = match authenticate(&g, &parts.headers) {
        Ok(v) => v,
        Err(e) => return failure(e),
    };
    if method == "qwiz_geo_read" {
        let v: Read = match body_json(&parts.headers, body).await {
            Ok(v) => v,
            Err(e) => return failure(e),
        };
        if !jwt::uuid(&v.p_room) {
            return failure(Problem::Input);
        }
        return queue(&g, Call::Read { room: v.p_room }, Some(identity)).await;
    }
    let v: Play = match body_json(&parts.headers, body).await {
        Ok(v) => v,
        Err(e) => return failure(e),
    };
    if !jwt::uuid(&v.p_room)
        || v.p_answer
            .as_ref()
            .is_some_and(|a| a.is_empty() || a.len() > 800)
    {
        return failure(Problem::Input);
    }
    let Some(c) = one(&parts.headers, header::IF_MATCH).and_then(|v0| context(&v.p_room, v0))
    else {
        return failure(Problem::Precondition);
    };
    let Some(id) = one(&parts.headers, "idempotency-key").and_then(jwt::hex::<16>) else {
        return failure(Problem::Precondition);
    };
    queue(
        &g,
        Call::Play {
            room: v.p_room,
            context: c,
            id,
            answer: v.p_answer,
        },
        Some(identity),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phase_tag_is_strong_canonical_and_bound_to_room() {
        let room = "a1111111-1111-4111-8111-111111111111";
        let c = QuestionContext {
            generation: 21,
            card: 6,
            index: 1,
        };
        let h = tag(room, c);
        assert_eq!(context(room, h.to_str().unwrap()), Some(c));
        for wrong in [
            "*",
            "W/",
            "",
            "\"qg:a1111111-1111-4111-8111-111111111111:0:6:1\"",
            "\"qg:a1111111-1111-4111-8111-111111111111:21:6:-1\"",
        ] {
            assert_eq!(context(room, wrong), None);
        }
        assert_eq!(
            context("a1111111-1111-4111-8111-111111111112", h.to_str().unwrap()),
            None
        );
    }
}
