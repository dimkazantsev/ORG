// Render ingress is a transport contract, not an IP authentication claim.
// The operator grant is independent of scoped student and teacher sessions.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

const profiles=new WeakSet();
const hostname=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$/;
const serviceId=/^srv-[a-z0-9]{12,64}$/;
const decimal=/^[1-9][0-9]*$/;
const keyPattern=/^[A-Za-z0-9_-]{43}$/;
const reserved=new Set([18012,18013,19099]);
const mount='__Host-qwiz-release-preview';
const probePath='/__pilot_provider_health';
const gatePath='/__qwiz_release_access';
const guestMount='__Host-qwiz-first-group-entry';
const roomId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const roomCode=/^[A-F0-9]{8}$/;
const operatorMode='protected-v1',groupMode='first-group-v1',classroomMode='classroom-v1',ownerMode='owner-continuity-v1';
const publicPages=new Set(['/next/','/next/index.html']);
const wasmPath='/next/qwiz_core.wasm';
function classroomAsset(path){return path==='/next/noise-meter-worklet.js'||
 /^\/next\/assets\/music-v1\/m[a-f0-9]{16}\.mp3$/.test(path)||
 /^\/next\/assets\/flags-world\/[a-z]{2}\.svg$/.test(path)||
 /^\/next\/assets\/portraits-v1\/p(?:0[1-9]|[1-9][0-9]|1[0-9]{2}|200)\.webp$/.test(path);}
const playerAssets=new Set(('manifest.webmanifest theme.css app.css lobby.css vendor/qrcode.min.js stage.css stage.js room-read.js app.js motion.css teams.css avatar-art.js teams.js arcade.css arcade.js secret-code.js player-layout.css player-layout.js russia-geo.css russia-geo.js pwa.js qa-polish.css round-results.css noise-round.css noise-score.js noise-capture.js noise-mic.js noise-round.js assets/manrope-variable.woff2').split(' ').map(x=>'/next/'+x));
// Existing ordinary lobby uses these tracked assets. It still cannot fetch
// generalized media/flag/arcade paths, external URLs, or unknown fauna files.
for(const name of ['animal-portraits.webp','animals.svg','habitats.svg'])playerAssets.add('/next/assets/'+name);
for(let n=1;n<=50;n++)playerAssets.add('/next/assets/fauna/fauna-'+String(n).padStart(2,'0')+'.webp');
const playerRpc=new Set(['org_next_join','qwiz_join_team','qwiz_party_state_read','qwiz_lobby_action','qwiz_submit_answer','qwiz_my_question_result'].map(x=>'/rest/v1/rpc/'+x));
const classroomRpc=new Set(['qwiz_party_arcade_read','qwiz_roulette_pick','qwiz_arcade_tap_once','qwiz_vote_boost'].map(x=>'/rest/v1/rpc/'+x));
const nativeModeRpc=new Set(['qwiz_secret_code_state','qwiz_secret_code_submit','qwiz_arcade_play','qwiz_noise_snapshot','qwiz_noise_submit','qwiz_geo_read','qwiz_geo_play'].map(x=>'/rest/v1/rpc/'+x));
const groupNames=['QWIZ_RENDER_GROUP_ROOM_ID','QWIZ_RENDER_GROUP_ROOM_CODE','QWIZ_RENDER_GROUP_MAX_PLAYERS'];
const maxGroupBudget=32*1024*1024, maxClassroomBudget=256*1024*1024;
const realtimePath='/stand/room-events/ws';
const attestedDb='isolated-neon-v1';
const privateSeconds=600,classroomSessionSeconds=900;
const trustedRoom=Symbol("verified private native room");
const admitName='QWIZ_RENDER_CLASSROOM_ADMIT_UNTIL';
const idleName='QWIZ_RENDER_IDLE_AFTER_CLASSROOM';
const websiteTeacherName='QWIZ_RENDER_WEBSITE_TEACHER';
const status=n=>({status:n});
function failure(){return Error('Render release configuration rejected');}
// The page is public, not a room: no owner/guest/visitor grant, database,
// polling or room hint is created by a neutral visit.
function neutralGet(r){
 if(r.method!=='GET'||hasBody(r)||typeof r.url!=='string')return false;
 if(publicPages.has(r.url)||r.url==='/owner/client.js'||r.url===wasmPath)return true;
 const m=/^(\/next\/[a-zA-Z0-9._/-]+)(?:\?v=[a-zA-Z0-9._-]{1,70})?$/.exec(r.url);
 return !!m&&playerAssets.has(m[1]);
}
const exact=(req,name)=>{
 const values=req.headersDistinct[name];return values===undefined?undefined:values.length===1?values[0]:null;
};
const hasBody=r=>![undefined,'0'].includes(exact(r,'content-length'))||exact(r,'transfer-encoding')!==undefined;
const hash=x=>createHash('sha256').update(x).digest();
export const isReleaseSecret=v=>typeof v==='string'&&keyPattern.test(v)&&Buffer.from(v,'base64url').toString('base64url')===v;
const portAllowed=n=>Number.isSafeInteger(n)&&n>=1024&&n<=65535;
export function readRenderReleaseEnv(env,now=Date.now,scopeKey){
 const h=env.RENDER_EXTERNAL_HOSTNAME,s=env.RENDER_SERVICE_ID;
 const origin='https://'+h,port=Number(env.PORT);
 if(env.RENDER!=='true'||env.RENDER_SERVICE_TYPE!=='web'||env.IS_PULL_REQUEST!=='false'||
    typeof h!=='string'||!hostname.test(h)||env.RENDER_EXTERNAL_URL!==origin||
    env.QWIZ_RENDER_EXPECT_ORIGIN!==origin||typeof s!=='string'||!serviceId.test(s)||env.QWIZ_RENDER_EXPECT_SERVICE_ID!==s||
    typeof env.PORT!=='string'||!decimal.test(env.PORT)||!portAllowed(port)||reserved.has(port)||
    Object.keys(env).some(n=>/^(?:QWIZ_PILOT_|QWIZ_PREVIEW_TEST_)/.test(n))||
    ['QWIZ_PREVIEW_RUNTIME_DSN','QWIZ_PREVIEW_AUTH_DSN','QWIZ_PREVIEW_DB_PROOF','QWIZ_PREVIEW_ENABLE_PLAY'].some(n=>env[n]!==undefined))
   throw failure();
 const mode=env.QWIZ_RENDER_RELEASE_PROFILE??'probe';
 if(env[websiteTeacherName]!==undefined)throw failure(); // Private auth-worker reference, never a provider setting.
 const websiteTeacher=mode==='classroom-dynamic-v1';
 if(mode==='probe'){
   // No protected window or external-storage capability is loaded in probe.
   if(['QWIZ_RENDER_RELEASE_EXPIRES_AT','QWIZ_RENDER_DB_PROFILE','QWIZ_RENDER_RELEASE_ACCESS_FILE',admitName,idleName,...groupNames].some(n=>env[n]!==undefined))
     throw failure();
   return Object.freeze({mode,origin,hostname:h,port,serviceId:s,expiresAt:null});
 }
 if(mode===ownerMode||mode==='classroom-dynamic-v1'){
   if(env.QWIZ_RENDER_DB_PROFILE!==attestedDb||['QWIZ_RENDER_RELEASE_EXPIRES_AT',admitName,idleName,
      'QWIZ_RENDER_GROUP_EXPIRES_AT','QWIZ_RENDER_PRIVATE_LEASE_PIPE',...groupNames].some(n=>env[n]!==undefined))throw failure();
   return Object.freeze({mode,origin,hostname:h,port,serviceId:s,expiresAt:null,ownerContinuity:true,
     ...(mode===ownerMode?{}:{dynamic:true}),...(websiteTeacher?{websiteTeacher:true}:{})});
 }
 if(![operatorMode,groupMode,classroomMode].includes(mode)||env.QWIZ_RENDER_DB_PROFILE!==attestedDb||
    typeof env.QWIZ_RENDER_RELEASE_EXPIRES_AT!=='string'||!decimal.test(env.QWIZ_RENDER_RELEASE_EXPIRES_AT))throw failure();
 const expiresAt=Number(env.QWIZ_RENDER_RELEASE_EXPIRES_AT),seconds=Math.floor(now()/1000);
 const classroom=mode===classroomMode,group=mode===groupMode||classroom;
 const admitRaw=env[admitName],admitUntil=admitRaw===undefined?undefined:Number(admitRaw);
 if(admitRaw!==undefined&&(!classroom||typeof admitRaw!=='string'||!decimal.test(admitRaw)||
    !Number.isSafeInteger(admitUntil)||admitUntil>seconds+privateSeconds||admitUntil>=expiresAt))throw failure();
 const idleFlag=env[idleName],keepIdle=idleFlag==='1';
 if(idleFlag!==undefined&&(!keepIdle||!classroom||admitUntil===undefined))throw failure();
 if(!Number.isSafeInteger(expiresAt)||(!keepIdle&&expiresAt<=seconds)||
    expiresAt>seconds+(admitUntil===undefined?privateSeconds:scopeKey===trustedRoom?86400:classroomSessionSeconds))throw failure();
 if(!group&&groupNames.some(n=>env[n]!==undefined))throw failure();
 const groupRoom=env.QWIZ_RENDER_GROUP_ROOM_ID,groupCode=env.QWIZ_RENDER_GROUP_ROOM_CODE,
    seats=Number(env.QWIZ_RENDER_GROUP_MAX_PLAYERS);
 if(group&&(typeof groupRoom!=='string'||!roomId.test(groupRoom)||typeof groupCode!=='string'||!roomCode.test(groupCode)||
    typeof env.QWIZ_RENDER_GROUP_MAX_PLAYERS!=='string'||!decimal.test(env.QWIZ_RENDER_GROUP_MAX_PLAYERS)||
    !Number.isSafeInteger(seats)||seats<1||seats>(classroom?100:8)))throw failure();
 return Object.freeze({mode,origin,hostname:h,port,serviceId:s,expiresAt,
    ...(group?{groupRoom,groupCode,seats,classroom,...(admitUntil===undefined?{}:{admitUntil})}:{}),
    ...(keepIdle?{keepIdle:true,dormant:expiresAt<=seconds}:{})});
}

export function createRenderRelease(env,{accessKey,now=Date.now,monotonic=()=>performance.now()}={},scopeKey){
 const config=readRenderReleaseEnv(env,now,scopeKey),probe=config.mode==='probe';
 const longRoom=scopeKey===trustedRoom&&config.expiresAt-config.admitUntil>=2160;
 const noCredentials=probe||config.dormant===true;
 if(noCredentials?accessKey!==undefined:!isReleaseSecret(accessKey))throw failure();
 const secret=noCredentials?null:hash(accessKey),firstGroup=config.groupRoom!==undefined;
 const guestKey=firstGroup&&!noCredentials?createHmac('sha256',accessKey)
   .update(config.classroom?'qwiz-classroom-visitor-v1':'qwiz-first-group-visitor-v1').digest():null;
 let idle=config.dormant===true;
 let backends=null,disabled=idle,left=config.classroom?maxClassroomBudget:maxGroupBudget;
 const withinRelease=()=>config.ownerContinuity||now()<config.expiresAt*1000;
 const active=()=>!disabled&&!probe&&backends!==null&&withinRelease()&&(!firstGroup||left>0);
 const admissionOpen=()=>config.admitUntil===undefined||now()<config.admitUntil*1000;
 const grants=new Map();
 const readCookie=r=>{
   const v=exact(r,'cookie'); if(typeof v!=='string')return null;
   const values=v.split(';').map(x=>x.trim()).filter(x=>x.startsWith(mount+'=')).map(x=>x.slice(mount.length+1));
   return values.length===1&&isReleaseSecret(values[0])?values[0]:null;
 };
 // Host grants are still finite. A longer-lived process is not a longer-
 // lived grant (nor a renewable guest or owner database session).
 const grantClock=config.ownerContinuity?monotonic:now;
 const operatorRemaining=r=>{
   const c=readCookie(r);if(c===null)return 0;
   const end=grants.get(hash(c).toString('hex'));
   return end===undefined?0:Math.max(0,end-grantClock());
 };
 const signedIn=r=>operatorRemaining(r)>0;
 const guestHmac=nonce=>createHmac('sha256',guestKey)
   .update(JSON.stringify([config.groupRoom,config.groupCode,config.expiresAt,...(config.admitUntil===undefined?[]:[config.admitUntil]),nonce])).digest();
 function guestVisitor(r,nearExpiry=false){
   if(!guestKey)return false;
   const header=exact(r,'cookie');if(typeof header!=='string')return false;
   const found=header.split(';').map(x=>x.trim()).filter(x=>x.startsWith(guestMount+'=')).map(x=>x.slice(guestMount.length+1));
   if(found.length!==1)return false;
   const parts=found[0].split('.');
   if(longRoom){
     if(parts.length!==3||!isReleaseSecret(parts[0])||!isReleaseSecret(parts[2])||!decimal.test(parts[1]))return false;
     const at=Math.floor(now()/1000),end=Number(parts[1]);
     return Number.isSafeInteger(end)&&end>at&&end<=config.expiresAt&&end<=at+900&&(!nearExpiry||end-at<=300)&&timingSafeEqual(guestHmac(parts[0]+'.'+parts[1]),Buffer.from(parts[2],'base64url'));
   }
   const [nonce,mac,extra]=parts;
   return extra===undefined&&isReleaseSecret(nonce)&&isReleaseSecret(mac)&&timingSafeEqual(guestHmac(nonce),Buffer.from(mac,'base64url'));
 }
 function guestEntry(r){
   if(!firstGroup||r.method!=='GET'||hasBody(r)||typeof r.url!=='string'||!r.url.startsWith('/next/'))return false;
   // Exact existing URL form, no alternate aliases/query transforms.
   return r.url==='/next/?room='+config.groupCode||r.url==='/next/index.html?room='+config.groupCode;
 }
 function visitorCookie(r){
   return issueVisitor(r,admissionOpen()&&guestEntry(r));
 }
 function issueVisitor(r,permitted){
   if(!permitted||!active()||signedIn(r)||guestVisitor(r))return undefined;
   return mintVisitor();
 }
 function mintVisitor(){
   const at=Math.floor(now()/1000),end=longRoom?Math.min(config.expiresAt,at+900):config.expiresAt;
   const nonce=randomBytes(32).toString('base64url')+(longRoom?'.'+end:'');
   const value=nonce+'.'+guestHmac(nonce).toString('base64url');
   const remaining=Math.max(0,end-Math.ceil(now()/1000));
   // Signed visitor GET is stateless and reserves no player seat.
   return guestMount+'='+value+'; Path=/; Max-Age='+remaining+'; Secure; HttpOnly; SameSite=Strict';
 }
 function permittedGuestHttp(r){
   if(!firstGroup)return false;
   if(guestEntry(r))return admissionOpen()||guestVisitor(r);
   if(!guestVisitor(r))return false;
   const path=(r.url??'').split('?')[0];
   if(r.method==='GET'&&!hasBody(r))return (publicPages.has(path)&&r.url===path)||playerAssets.has(path)||
     ['/owner/client.js','/owner/entry-session','/owner/guest-session'].includes(r.url);
   return r.method==='POST'&& (r.url==='/owner/guest'||
      (exact(r,'x-qwiz-preview-role')==='player'&&(playerRpc.has(r.url)||(config.classroom&&classroomRpc.has(r.url)))));
 }
 function reserve(bytes){
   if(!firstGroup)return true;
   if(!active()||!Number.isSafeInteger(bytes)||bytes<0||bytes>left){left=0;return false;}
   left-=bytes;return true;
 }
 const transport=(r,needOrigin)=>{
   const origin=exact(r,'origin'),h=exact(r,'x-forwarded-host'),p=exact(r,'x-forwarded-port');
   return exact(r,'host')===config.hostname&&exact(r,'x-forwarded-proto')==='https'&&
     (origin===config.origin||!needOrigin&&origin===undefined)&&
     (h===undefined||h===config.hostname)&&(p===undefined||p==='443');
 };
 function inspectHttp(r){
   if(exact(r,'host')!==config.hostname)return status(403);
   // Render health checks are internal HTTP; they need not carry Origin/TLS
   // forwarding headers and this exact path never accepts a body or token.
   if(r.url===probePath&&r.method==='GET'&&!hasBody(r))return status(probe||idle||active()?204:503);
   if(!active())return status(503);
   if(!transport(r,r.method!=='GET'))return status(403);
   if(r.url===gatePath){
     if(r.method!=='POST'||hasBody(r))return status(404);
     const value=exact(r,'authorization');
     if(typeof value!=='string'||!value.startsWith('Bearer '))return status(401);
     const token=value.slice(7);
     if(!isReleaseSecret(token)||!timingSafeEqual(hash(token),secret))return status(401);
     if(signedIn(r))return status(204);
     const at=grantClock();
     if(config.ownerContinuity){for(const [id,end] of grants)if(at>=end)grants.delete(id);}
     if(grants.size>=8)return status(429);
     const session=randomBytes(32).toString('base64url');
     const end=config.ownerContinuity?at+privateSeconds*1000:config.expiresAt*1000;
     grants.set(hash(session).toString('hex'),end);
     const remaining=Math.max(0,Math.floor((end-at)/1000));
     return {status:204,cookie:mount+'='+session+'; Path=/; Max-Age='+remaining+'; Secure; HttpOnly; SameSite=Strict'};
   }
   if(!signedIn(r)&&!permittedGuestHttp(r))return status(401);
   return null;
 }
 function inspectUpgrade(r){
   if(r.url!==realtimePath)return status(404);
   if(!active())return status(503);
   if(r.method!=='GET'||hasBody(r))return status(400);
   if(!transport(r,true))return status(403);
   if(!signedIn(r)&&!guestVisitor(r))return status(401);
   return null;
 }
 // A persistent teacher session is not a guest grant. The existing bounded
 // classroom policy is enabled only for the pair verified by the supervisor.
 let scoped=null;
 const liveScope=()=>scoped&&now()<scoped.lease.expiresAt*1000&&monotonic()<scoped.until?scoped:null;
 const withdrawScope=()=>{scoped?.gate.invalidate();scoped=null;};
 const gate=Object.freeze({
   config,active,operator:signedIn,operatorRemaining,
   inspectHttp(r,websiteRoute=false){
     const result=inspectHttp(r);
     // Only a private edge classification, after top-level transport and
     // readiness. Never allow the separate operator gate through this lane.
     if(config.websiteTeacher&&websiteRoute===true&&result?.status===401&&r.url!==gatePath)return null;
     if(config.dynamic&&result?.status===401&&r.url!==gatePath){
       if(neutralGet(r))return null;
       if(r.method==='POST'&&nativeModeRpc.has(r.url)&&exact(r,'x-qwiz-preview-role')==='player'&&liveScope()?.gate.hasVisitor(r))return null;
       if(r.method==='GET'&&!hasBody(r)&&liveScope()?.gate.hasVisitor(r)&&classroomAsset((r.url??'').split('?')[0]))return null;
       // Only the existing same-origin admission POST is reachable without a
       // QR visitor cookie. Its body and active code are checked at the edge,
       // then the DB checks the same generation, cutoff and available seats.
       if(r.method==='POST'&&r.url==='/owner/guest'&&liveScope()&&now()<scoped.lease.admitUntil*1000)return null;
     }
     if(config.dynamic&&result?.status===401&&r.url!==gatePath&&liveScope())
       return scoped.gate.inspectHttp(r);
     return result;
   },
   inspectUpgrade(r,websiteRoute=false){
     const result=inspectUpgrade(r);
     if(config.websiteTeacher&&websiteRoute===true&&result?.status===401)return null;
     return config.dynamic&&result?.status===401&&liveScope()?scoped.gate.inspectUpgrade(r):result;
   },
   neutralShell:r=>config.dynamic&&neutralGet(r)&&!signedIn(r)&&!(liveScope()?.gate.hasVisitor(r)),
   manualAttempt:r=>config.dynamic&&r.method==='POST'&&r.url==='/owner/guest'&&!signedIn(r)&&!(liveScope()?.gate.hasVisitor(r)),
   hasVisitor:guestVisitor,
   issueManualVisitor(r,approvedCode){return firstGroup&&r.method==='POST'&&r.url==='/owner/guest'&&approvedCode===config.groupCode&&transport(r,true)?issueVisitor(r,true):undefined;},
   admittedVisitor(r,lease,approvedCode){const x=liveScope();return config.dynamic&&x&&lease===x.lease.generation?x.gate.issueManualVisitor(r,approvedCode):undefined;},
   visitorCookie:r=>config.dynamic?(signedIn(r)?undefined:liveScope()?.gate.visitorCookie(r)):visitorCookie(r),
   reserve:n=>config.dynamic?(liveScope()?.gate.reserve(n)??false):reserve(n),
   scope:()=>liveScope()?.lease??null,
   withdrawScope,
   renewVisitor(r){if(config.dynamic)return liveScope()?.gate.renewVisitor(r);return longRoom&&active()&&guestVisitor(r,true)?mintVisitor():undefined;},
   detachBackends(){if(!config.dynamic)throw failure();withdrawScope();backends=null;},
   openScope(lease,ports){
     if(!config.dynamic||disabled||scoped||!backends||ports.authPort!==backends.authPort||ports.upstreamPort!==backends.upstreamPort||
        !roomId.test(lease.generation)||lease.capacity!==100)throw failure();
     const roomGate=createRenderRelease({...env,QWIZ_RENDER_RELEASE_PROFILE:classroomMode,
       QWIZ_RENDER_RELEASE_EXPIRES_AT:String(lease.expiresAt),QWIZ_RENDER_CLASSROOM_ADMIT_UNTIL:String(lease.admitUntil),
       QWIZ_RENDER_GROUP_ROOM_ID:lease.room,QWIZ_RENDER_GROUP_ROOM_CODE:lease.code,QWIZ_RENDER_GROUP_MAX_PLAYERS:'100'},
       {accessKey:createHmac('sha256',accessKey).update('dynamic-guest-v1:'+lease.generation).digest('base64url'),now,monotonic},trustedRoom);
     roomGate.setBackends(ports);
     scoped={gate:roomGate,lease:Object.freeze({...lease}),until:monotonic()+Math.max(0,lease.expiresAt*1000-now())};
   },
   backend:()=>active()?backends:null,
   setBackends({authPort,upstreamPort}){
     if(probe||disabled||backends!==null||!portAllowed(authPort)||!portAllowed(upstreamPort)||authPort===upstreamPort||
        [authPort,upstreamPort].includes(config.port)||!withinRelease())throw failure();
     backends=Object.freeze({authPort,upstreamPort});
   },
   invalidate(){withdrawScope();disabled=true;backends=null;grants.clear();},
   retireRoom(){
     if(!config.keepIdle||disabled||now()<config.expiresAt*1000)throw failure();
     // Deadline is already enforced in inspectHttp/inspectUpgrade, even when
     // the cleanup timer is delayed. There is no transition from idle to live.
     idle=true;disabled=true;backends=null;grants.clear();
     secret?.fill(0);guestKey?.fill(0);
   }
 });
 profiles.add(gate);
 return gate;
}

export const isRenderReleaseGate=object=>object!==null&&profiles.has(object);
