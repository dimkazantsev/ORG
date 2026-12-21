// Separate IPv4 localhost owner/play preview, never activated by pilot flags.
import {createHash,timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:https';
import {request,createServer as createPrivateHttp} from 'node:http';
import {readFile,realpath} from 'node:fs/promises';
import {basename,extname,relative,resolve,isAbsolute,sep} from 'node:path';
import {once} from 'node:events';
import {Transform} from 'node:stream';
import {isRenderReleaseGate} from '../render-release/provider.mjs';

const sdk='<script defer src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>';
const localSdk='<script defer src="/owner/client.js"></script>';
const ownerCookie='__Host-qwiz-preview-owner',guestCookie='__Host-qwiz-preview-guest';
const opaque=/^[A-Za-z0-9_-]{43}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const code=/^[A-F0-9]{8}$/;
const projector=/^[a-f0-9]{64}$/;
const jwt=/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/;
const authBodyType='application/json';
const websiteEmail=/^[A-Za-z0-9._+-]+@[A-Za-z0-9._+-]*\.[A-Za-z0-9._+-]*$/;
const websiteWaitMs=8000,websiteScopeCap=8;
const bankPreviewPath='/next/question-preview.html';
const bankPreviewTarget=bankPreviewPath+'?v=bank-two-actions-20261206-v1';
const bankPreviewAssets=new Set(['/next/question-preview.css?v=preview-fit-20261208-v2','/next/question-preview.js?v=universal-editor-20261208-v2']);
const websiteStocks=new Set(('manifest.webmanifest theme.css app.css lobby.css workspace.css workspace.js workspace-teams.js team-lab.css team-lab.js team-lab-bonuses.js bonus-rules.js card-geo-preview.js card-sandbox.js presenter.css presenter.js vendor/qrcode.min.js stage.css stage.js room-read.js app.js motion.css teams.css avatar-art.js teams.js arcade.css arcade.js secret-code.js player-layout.css player-layout.js russia-geo.css russia-geo.js pwa.js qa-polish.css round-results.css noise-round.css noise-score.js noise-capture.js noise-mic.js noise-round.js noise-meter-worklet.js qwiz_core.wasm').split(' ').map(x=>'/next/'+x));
const nonce=s=>opaque.test(s??'')&&Buffer.from(s,'base64url').toString('base64url')===s;
const fillCookie=(name,token,max)=>name+'='+token+'; Path=/; Max-Age='+max+'; Secure; HttpOnly; SameSite=Strict';
const sig=v=>createHash('sha256').update(v).digest();
const bindPort=p=>Number.isInteger(p)&&p>=1024&&p<=65535;
const exact=(req,name)=>{const a=req.headersDistinct[name];return a===undefined?undefined:a.length===1?a[0]:null;};
const hasBody=req=>![undefined,'0'].includes(exact(req,'content-length'))||exact(req,'transfer-encoding')!==undefined;
const cookie=(req,name)=>{
 const h=exact(req,'cookie');if(typeof h!=='string')return null;
 const matches=h.split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'=')).map(x=>x.slice(name.length+1));
 return matches.length===1&&nonce(matches[0])?matches[0]:null;
};
const kindBySuffix=new Map(Object.entries({
 '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8',
 '.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png',
 '.webp':'image/webp','.jpeg':'image/jpeg','.jpg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2',
 '.woff':'font/woff','.ogg':'audio/ogg','.mp3':'audio/mpeg','.wav':'audio/wav'
}));
const authoring=new Set(['org_quiz_is_admin_check','qwiz_studio','qwiz_prepare_room']);
const playHost=new Set([...authoring,'qwiz_prepare_room_mode','qwiz_host_rooms','qwiz_clear_finished_rooms',
  'qwiz_party_state_read','qwiz_party_control_checked','qwiz_lobby_action','qwiz_room_projector_ticket','qwiz_projector_settings']);
const playGuest=new Set(['org_next_join','qwiz_join_team','qwiz_party_state_read','qwiz_lobby_action','qwiz_submit_answer','qwiz_my_question_result']);
const classRead='qwiz_party_arcade_read';
const classPlayer=new Set([classRead,'qwiz_roulette_pick','qwiz_arcade_tap_once','qwiz_vote_boost']);
const dynamicOwnerEditor=new Set(['qwiz_geo_catalog','qwiz_geo_questions']);
const nativeProjector=new Set(['qwiz_secret_code_state','qwiz_noise_snapshot','qwiz_geo_projection','qwiz_cinema_ready']);
const nativeHost=new Set(['qwiz_secret_code_state','qwiz_noise_snapshot','qwiz_noise_claim','qwiz_noise_submit','qwiz_geo_projection']);
const nativePlayer=new Set(['qwiz_secret_code_state','qwiz_secret_code_submit','qwiz_arcade_play','qwiz_noise_snapshot','qwiz_noise_submit','qwiz_geo_read','qwiz_geo_play']);
const nativeAttempt=new Set(['qwiz_noise_claim','qwiz_noise_submit']);
const wsPath='/stand/room-events/ws';
// Matching a public request's shape is only a candidate, never authorization.
function websiteTeacherRoute(req){
 const t=req.url??'';
 if(req.method==='GET'&&!hasBody(req)){
   if(t===bankPreviewTarget||bankPreviewAssets.has(t))return true;
   if(['/owner/session','/owner/entry-session','/next/workspace.html','/next/presenter.html'].includes(t))return true;
   if(/^\/next\/presenter\.html\?room=[A-F0-9]{8}$/.test(t)||
      /^\/next\/(?:index|presenter)\.html\?card-preview=1(?:&v=[a-zA-Z0-9._-]{1,70})?$/.test(t))return true;
   const path=/^(\/next\/[a-zA-Z0-9._/-]+)(?:\?v=[a-zA-Z0-9._-]{1,70})?$/.exec(t)?.[1];
   if(!path||path.includes('//')||/(?:^|\/)\.{1,2}(?:\/|$)/.test(path))return false;
   return websiteStocks.has(path)||/^\/next\/(?:assets|media)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:png|webp|svg|jpe?g|woff2?|mp3|ogg|wav)$/.test(path);
 }
 if(req.method!=='POST'||exact(req,'x-qwiz-preview-role')==='player')return false;
 if(t==='/owner/logout')return true;
 const rpc=/^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(t)?.[1];
 return playHost.has(rpc)||nativeHost.has(rpc)||nativeProjector.has(rpc)||dynamicOwnerEditor.has(rpc)||
   rpc==='qwiz_repeat_finished_room'||rpc==='qwiz_party_projection_read'||rpc===classRead;
}
const geoMap='https://raw.githubusercontent.com/prokopenkoad42-creator/karta-rossii/ea0c39727c406603402ce35121cc5f52dcdc9e3a/data/regions.topojson';
const geoFlags='https://raw.githubusercontent.com/russian-flags/regions/3c411c7b305c678c49798cc610538c66108adbde/assets/';
const publicMedia='https://dimkazantsev.github.io/ORG/next/';
  // Generated from the pinned original catalogue by anthem-media-csp-source.mjs.
  // Only the dynamic stock HTML routes can play these assets; the SDK/Rust
  // continue to emit exactly the verified recording URL, never a free URL.
const originalAnthemMedia=[
 "https://raw.githubusercontent.com/open-assets-hub/national-anthems/eac7550d2cac432ee875aa442dc68895eaa2b4ee/anthems/",
 "https://upload.wikimedia.org/wikipedia/commons/0/05/IstiklalMarsi-2013_%28version_2%29.oga",
 "https://upload.wikimedia.org/wikipedia/commons/2/25/%22The_Star-Spangled_Banner%22_performed_by_the_United_States_Navy_Band.mp3",
 "https://upload.wikimedia.org/wikipedia/commons/3/35/National_Anthem_of_the_Republic_of_Yemen.oga",
 "https://upload.wikimedia.org/wikipedia/commons/7/76/HailGrenada.ogg",
 "https://upload.wikimedia.org/wikipedia/commons/7/77/Desteapta-te%2C_romane%21.ogg",
 "https://upload.wikimedia.org/wikipedia/commons/7/7c/United_States_Navy_Band_-_Amhr%C3%A1n_na_bhFiann.ogg",
 "https://upload.wikimedia.org/wikipedia/commons/7/7f/United_States_Navy_Band_-_Yumi%2C_Yumi%2C_Yumi.ogg",
 "https://upload.wikimedia.org/wikipedia/commons/8/8a/As_Salam_Al_Amiri_instrumental.ogg",
 "https://upload.wikimedia.org/wikipedia/commons/8/8c/Sri_Lankan_national_anthem%2C_performed_by_the_United_States_Navy_Band.oga",
 "https://upload.wikimedia.org/wikipedia/commons/8/8e/Serbian_national_anthem%2C_instrumental.oga",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/0/03/United_States_Navy_Band_-_God_Save_the_Queen.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/0/0d/Hino-Nacional-Brasil-instrumental-mec.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/10/THE_HONOR_OF_THE_FATHERLAND.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/18/Ko_e_fasi_%CA%BBo_e_tu%CA%BBi_%CA%BBo_e_%CA%BBOtu_Tonga.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/1f/Hymne_du_Togo_-_salut_a_toi.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/2/20/Kiribati_Anthem_Performed_by_US_Navy_Band.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/2/22/Anthem-belarus-2002-instr-standard_2004.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/2/23/Humat_al-Hima.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/2/26/Nigeria_We_Hail_Thee.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/2/2c/%22O_Canada%22%2C_performed_by_the_United_States_Third_Marine_Aircraft_Wing_Band.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/3/3f/United_States_Navy_Band_-_O_Land_of_Beauty.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/4/40/Namibia%2C_Land_of_the_Brave_%28OGG%29.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/4/41/Cuban_national_anthem_%28abridged_version%29%2C_performed_by_the_U.S._Navy_Band.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/4/47/Canto_degli_Italiani_-_Marina_Militare_%28strumentale%29.wav/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/4/4f/National_Anthem_of_Eritrea_by_US_Navy_Band.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/5/55/Latvian_National_Anthem.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/5/5a/Peace_to_the_Sultan_%28%D9%86%D8%B4%D9%8A%D8%AF_%D8%A7%D9%84%D8%B3%D9%84%D8%A7%D9%85_%D8%A7%D9%84%D8%B3%D9%84%D8%B7%D8%A7%D9%86%D9%8A%29.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/5/5b/El_Gran_Carlemany.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/61/United_States_Navy_Band_-_Maamme.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/62/National_anthem_of_the_Bahamas.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/67/United_States_Navy_Band_-_National_Anthem_of_C%C3%B4te_D%27Ivoire_%22L%27Abidjanaise%22.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/69/National_Anthem_of_Solomon_Islands_%28instrumental%29.wav/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/69/Sierra_Leone%27s_national_anthem.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/6d/Saudi_Arabian_national_anthem%2C_performed_by_the_United_States_Navy_Band.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/6d/Tuvalu_mo_te_Atua.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/6e/Czech_anthem.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/6/6f/Anthem_of_Guinea_Bissau.webm/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/7/71/Burundi_Bwacu_instrumental.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/7/75/Motherland_%28instrumental%29.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/7/77/National_anthem_of_Pakistan%2C_instrumental.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/8/81/Koste_Seselwa_%28instrumental%29.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/8/83/Wedefit_Gesgeshi_Widd_Innat_Ittyoppya.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/8/8a/Debout_Congolais.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/8/8f/National_anthem_of_Guatemala%2C_by_the_U.S._Navy_Band.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/8/8f/North_Macedonia%27s_National_Anthem.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/9/92/UAE_national_anthem.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/9/93/United_States_Navy_Band_-_Bil%C4%81da_l-%CA%BEub%C4%81ti_l-hud%C4%81ti_l-kir%C4%81m.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/9/97/National_Anthem_of_Zimbabwe.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/9/9a/National_Anthem_of_Dominica_by_US_Navy_Band.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/9/9f/Mozambican_national_anthem%2C_performed_by_the_United_States_Navy_Band.wav/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/a0/Quoc_ca_Viet_Nam.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/a5/Independ%C3%AAncia_total_%28instrumental%29.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/a6/Samoa_Tula%CA%BBi.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/ab/Tauti%C5%A1ka_giesme_instrumental.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/af/United_States_Navy_Band_-_Nokoreach.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/af/Uzbekistan_anthem.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/b/b2/United_States_Navy_Band_-_Allah_Peliharakan_Sultan.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/b/b5/Himno_Nacional_de_Chile.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/b/bb/Dominican_Republic_National_Anthem.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/c/c0/Nauru_Bwiema.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/c/cb/National_anthem_of_Germany_-_U.S._Army_1st_Armored_Division_Band.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/c/cc/United_States_Navy_Band_-_Marcha_Nacional_del_Per%C3%BA.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/d/d4/National_Anthem_of_Bhutan_%E2%80%9CDruk_tsendhen%E2%80%9D.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/d/d9/Inno_Nazionale_della_Repubblica.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/d/db/Hymn_to_liberty_instrumental.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/d/dd/Angolan-National-Anthem-_US-Navy-Band.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/e/ee/Swiss_Psalm_%28official_instrumental%29.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Central_African_Republic_Anthem_played_by_the_US_Navy_Band.ogg/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f2/Sorud-e_Mell%C3%AD-e_Yomhur%C3%AD-e_Eslam%C3%AD-e_Ir%C3%A1n_%28instrumental%29.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f6/Zambian_national_anthem.oga/",
 "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/fc/Hungarian_national_anthem%2C_performed_by_the_United_States_Navy_Band_%28May_1997_arrangement%29.oga/",
 "https://web.archive.org/web/20190531235324id_/https://www.navyband.navy.mil/anthems/anthems/cameroon.mp3",
 "https://web.archive.org/web/20200727130523id_/https://www.navyband.navy.mil/anthems/anthems/mongolia.mp3",
 "https://www.culture.gov.sk/storage/2025/01/Statna-hymna-Slovenskej-republiky-v-instrumentalnej-podobe-.wav",
 "https://www.parlament.ba/Content/media/himna_bosne_i_hercegovine.mp3",
 "https://www.primeminister.am/u_files/file/Haytararutyunner/The%20Anthem%20-%201%20(2).wav"
].join(' ');
const headersPolicy=(connect,{geo=false,frame=false,wasm=false,anthem=false,bankChild=false,bankFrameSource=''}={})=>[
 "default-src 'none'", "script-src 'self'"+(bankChild?'':" 'unsafe-inline'")+(wasm?" 'wasm-unsafe-eval'":''), "style-src 'self' 'unsafe-inline'",
 "img-src 'self' data: blob:"+(geo?' '+geoFlags+' '+publicMedia+'media/cinema/ '+publicMedia+'assets/flags-world/ '+publicMedia+'assets/paintings-v1/ '+publicMedia+'assets/landmarks-v1/ '+publicMedia+'assets/flag-maps/':''),
 "font-src 'self' data:", "media-src 'self' blob:"+(geo?' '+publicMedia+'assets/music-v1/':'')+(frame?' '+publicMedia+'media/cinema/':'')+(anthem?' '+originalAnthemMedia:''),
 bankChild?"connect-src 'none'":connect+(geo?' '+geoMap+' '+publicMedia+'assets/flag-maps/':''), "manifest-src 'self'", "worker-src 'none'",
 bankChild?"frame-ancestors 'self'":"frame-ancestors 'none'",
 frame?'frame-src https://rutube.ru/play/embed/'+(bankFrameSource?' '+bankFrameSource:''):"frame-src 'none'", "form-action 'self'", "base-uri 'none'"
].join('; ');
async function bytes(stream,cap){
 const a=[];let n=0;
 for await(const data of stream){n+=data.length;if(n>cap)throw new RangeError();a.push(data);}
 return Buffer.concat(a,n);
}
const budgets=new WeakMap();
function output(res,status,headers,body){
 const count=body===undefined?0:Buffer.byteLength(body);
 if(budgets.has(res)&&!budgets.get(res)(count+1024))return res.writeHead(429,{'cache-control':'no-store'}).end();
 return res.writeHead(status,headers).end(body);
}
function send(res,status,value,add={}){
 const b=value===undefined?undefined:JSON.stringify(value);
 return output(res,status,{...(b===undefined?{}:{'content-type':authBodyType}),...add},b);
}
function upstream(port,path,body,headers={}){
 return new Promise((ok,no)=>{
   const data=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
   const a=request({hostname:'127.0.0.1',port,path,method:'POST',timeout:8500,
      headers:{'content-type':authBodyType,'content-length':data.length,...headers}},async r=>{
     try{ok({status:r.statusCode,body:await bytes(r,512*1024),etag:r.headers.etag});}catch(e){no(e);}
   });
   a.on('timeout',()=>a.destroy());a.on('error',no);a.end(data);
 });
}
const parsed=reply=>JSON.parse(reply.body.toString('utf8'));
const valid=v=>v&&uuid.test(v.user??'')&&typeof v.token==='string'&&v.token.length<=6000&&jwt.test(v.token);
const unavailable={error:'owner_access_unavailable'};
const upStatus=n=>[400,401,403,404,409,413,415,428,429,503].includes(n)?n:503;
const keyOf=(actor,role)=>role+':'+sig(actor).toString('hex');
const memberValue=(v,role)=>({role,user:v.user,token:v.token,...(role==='player'?{room:v.room,code:v.code}:{})});
function checkScope(v,session){
 const r=Object.hasOwn(v,'p_room'),c=Object.hasOwn(v,'p_code');
 return (r||c)&&(!r||v.p_room===session.room)&&(!c||v.p_code===session.code);
}
export async function launchDurableOwnerPreview({repo,key,cert,authPort,upstreamPort,edgeSecret,enablePlay=false,listenPort=0,renderGate=null,committedPrepare=null,loopbackOnly=false}){
 const provider=renderGate!==null;
 if(provider&&(!isRenderReleaseGate(renderGate)||key!==undefined||cert!==undefined||authPort!==undefined||upstreamPort!==undefined||listenPort!==0||
    enablePlay!==(renderGate.config.mode!=='probe'&&!renderGate.config.dormant)))throw Error('local provider preview configuration rejected');
 const dynamic=renderGate?.config.dynamic===true;
 const websiteTeacher=dynamic&&renderGate.config.websiteTeacher===true;
 if(dynamic!== (typeof committedPrepare==='function'))throw Error('classroom activation contract unavailable');
 const probe=provider&&!enablePlay;
 if(typeof enablePlay!=='boolean'||(!probe&&!nonce(edgeSecret))||(probe&&edgeSecret!==undefined)||
    !provider&&(!key||!cert||!bindPort(authPort)||!bindPort(upstreamPort)||authPort===upstreamPort||
    (listenPort!==0&&!bindPort(listenPort))))throw Error('local owner preview configuration rejected');
 const ports=()=>{
   if(!provider)return {authPort,upstreamPort};
   const ready=renderGate.backend();if(!ready)throw Error('provider backend unavailable');return ready;
 };
 const root=probe?null:await realpath(resolve(repo,'next'));
 const wasm=dynamic?await readFile(resolve(root,'qwiz_core.wasm')).then(v=>v.length<=256*1024&&WebAssembly.validate(v)?v:null,e=>e.code==='ENOENT'?null:Promise.reject(e)):null;
 const wasmConfig=wasm?'Object.defineProperty(globalThis,"QwizRustClient",{value:Object.freeze({enabled:true,noiseSha256:'+JSON.stringify(createHash('sha256').update(wasm).digest('hex'))+'})});\n':'';
 let bundle=null;
 if(!probe){
   const source=(await readFile(resolve(repo,'rust-core/browser/durable-owner-client.js'))).toString('utf8');
   const flag='const LOCAL_DURABLE_PARTY=false;',stub='const PINNED_RELEASE_ORIGIN=null;';
   if(source.split(flag).length!==2||source.split(stub).length!==2)throw Error('local preview play option unavailable');
   let served=enablePlay?source.replace(flag,'const LOCAL_DURABLE_PARTY=true;'):source;
   if(dynamic)served=served.replace("const CLASSROOM_REPEAT=false;","const CLASSROOM_REPEAT=true;")
     .replace("const CLASSROOM_CATALOG=false;","const CLASSROOM_CATALOG=true;");
   if(renderGate?.config.classroom||dynamic)served=served.replace('const CLASSROOM_MIXED=false;','const CLASSROOM_MIXED=true;');
   if(provider)served=served.replace(stub,'const PINNED_RELEASE_ORIGIN='+JSON.stringify(renderGate.config.origin)+';');
   bundle=Buffer.from(wasmConfig+served);
 }
 const routePages=new Map([['/next/','index.html'],['/next/index.html','index.html'],['/next/workspace.html','workspace.html'],
  ...(enablePlay?[['/next/presenter.html','presenter.html']]:[])]);
 const docs=new Map();
 for(const path of probe?[]:new Set(routePages.values())){
   const source=await readFile(resolve(root,path),'utf8');
   if(source.split(sdk).length!==2)throw Error('original page SDK seam missing');
   docs.set(path,Buffer.from(source.replace(sdk,localSdk)));
 }
 // Static original child; no SDK bootstrap, room lookup or question response.
 const bankPreviewDoc=websiteTeacher?await readFile(resolve(root,'question-preview.html')):null;
 const details=()=>{
   if(!dynamic)return renderGate?.config.groupRoom?renderGate.config:null;
   const l=renderGate.scope();return l?{groupRoom:l.room,groupCode:l.code,expiresAt:l.expiresAt,admitUntil:l.admitUntil,generation:l.generation,classroom:true}:null;
 };
 const roomCapable=dynamic||!!details()?.classroom;
 const sessionCap=roomCapable?128:80;
 const loginCookieSecs=(guest=false)=>{const d=details();return !d?.admitUntil||(dynamic&&!guest)?600:
   Math.max(0,Math.min(dynamic&&d.expiresAt-d.admitUntil>=2160?900:Infinity,d.expiresAt-Math.ceil(Date.now()/1000)));};
 // Renew the short coarse visitor + HttpOnly identity cookies only after an
 // already-requested, authoritative guest session lookup for this generation.
 const renewedPlayerCookies=(req,identity)=>{const reader=dynamic&&identity?renderGate.renewVisitor(req):null;
   return reader?{'set-cookie':[reader,fillCookie(guestCookie,identity,loginCookieSecs(true))]}:{};};
 const tunnels=new Set(),guestTunnels=new Set(),guestHttp=new Set();
 const charge=bytes=>{
   if(!details()||renderGate.reserve(bytes))return true;
   for(const socket of (dynamic?guestTunnels:tunnels))socket.destroy();
   return false;
 };
 const issued=new Map();let authority=provider?renderGate.config.hostname:undefined,origin=provider?renderGate.config.origin:undefined;
 const remember=(value,role,response)=>{
   const key=keyOf(value,role),at=Date.now();
   const tokenHash=sig(response.token);
   const list=(issued.get(key)?.tokens??[]).filter(v=>at<v.ends&&!timingSafeEqual(v.hash,tokenHash));
   list.push({hash:tokenHash,ends:at+180000});
   if(issued.size>=sessionCap){for(const [k,v] of issued)if(v.tokens.every(t=>at>=t.ends))issued.delete(k);}
   if(issued.size>=sessionCap&&!issued.has(key)){
      if(roomCapable)throw Error('classroom session limit');
      issued.delete(issued.keys().next().value);
   }
   issued.set(key,{room:response.room,code:response.code,tokens:list.slice(-16)});
 };
 const known=(c,r)=>c?issued.get(keyOf(c,r)):null;
 const websiteOwners=new Map();let websiteLoginBusy=false,websiteLoginNext=0;
 function forgetWebsite(key){
   const previous=websiteOwners.get(key);if(!previous)return;
   websiteOwners.delete(key);issued.delete(key);
   for(const socket of previous.sockets)socket.destroy();
 }
 function websiteOwner(c){
   if(!websiteTeacher||!c)return null;
   const key=keyOf(c,'host'),session=websiteOwners.get(key);
   if(!session)return null;
   if(performance.now()>=session.end){forgetWebsite(key);return null;}
   return session;
 }
 function websiteOwnerSpace(){
   for(const [key,session] of websiteOwners)if(performance.now()>=session.end)forgetWebsite(key);
   return websiteOwners.size<websiteScopeCap;
 }
 const auth=(sub,body)=>upstream(ports().authPort,'/__owner/'+sub,body,{'x-qwiz-owner-edge':edgeSecret});
 const resolveSession=async (c,role,rememberToken=true)=>{
   const scope=details();
   if(!c||role==='player'&&dynamic&&!scope)return {status:401};const r=await auth(role==='player'?'guest-session':'session',{cookie:c});
   if(r.status!==200){if(role==='host'&&[401,403].includes(r.status))forgetWebsite(keyOf(c,'host'));return {status:upStatus(r.status)};}
   const v=parsed(r);if(!valid(v)||(role==='player'&&(!uuid.test(v.room??'')||!code.test(v.code??'')||
      scope&&(v.room!==scope.groupRoom||v.code!==scope.groupCode||dynamic&&scope.generation!==details()?.generation))))return {status:503};
   if(rememberToken)remember(c,role,v);
   return {status:200,...memberValue(v,role)};
 };
 // Unauthenticated shell assets and bad admission attempts cannot drain the
 // active room response budget. Each path gets bounded capacity.
 let shellUntil=0,shellLeft=0,attemptTokens=240,attemptAt=performance.now();
 const allowAttempt=()=>{const at=performance.now();attemptTokens=Math.min(240,attemptTokens+(at-attemptAt)/250);attemptAt=at;
   if(attemptTokens<1)return false;attemptTokens--;return true;};
 const shellCharge=n=>{const at=performance.now();if(at>=shellUntil){shellUntil=at+60000;shellLeft=128*1024*1024;}
   if(n>shellLeft)return false;shellLeft-=n;return true;};
 const handle=async(req,res)=>{
  const scope=details(),group=!!scope,classroom=!!scope?.classroom;
  const guestLane=enablePlay&&(!renderGate?.config.ownerContinuity||dynamic&&group);
  const operator=!provider||renderGate.operator(req),rawOwner=cookie(req,ownerCookie),web=websiteOwner(rawOwner);
  const webPath=!!web&&websiteTeacherRoute(req);
  const webLogin=websiteTeacher&&!operator&&req.method==='POST'&&req.url==='/owner/login';
  let scopedRequest=false,manualAttempt=false;
  if(provider){
    const v=renderGate.inspectHttp(req,webPath||webLogin);
    if(v)return res.writeHead(v.status,{'cache-control':'no-store',...(v.cookie?{'set-cookie':v.cookie}:{})}).end();
    const shell=dynamic&&renderGate.neutralShell(req);manualAttempt=dynamic&&renderGate.manualAttempt(req);
    if(shell||manualAttempt)budgets.set(res,shellCharge);
    scopedRequest=dynamic&&group&&!shell&&!operator&&!webPath&&!webLogin;
    if(scopedRequest){guestHttp.add(res);res.once('close',()=>guestHttp.delete(res));}
    if(group&&(!dynamic||scopedRequest&&!manualAttempt)){
      budgets.set(res,n=>!scopedRequest||scope.generation===details()?.generation?charge(n):false);
      const visitor=renderGate.visitorCookie(req);if(visitor)res.setHeader('Set-Cookie',visitor);
    }
  }
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(exact(req,'host')!==authority||(exact(req,'origin')!==undefined&&exact(req,'origin')!==origin))
    return send(res,403,unavailable);
  const target=req.url??'',path=target.split('?')[0],c=(operator||webPath||(webLogin&&web))?rawOwner:null,g=guestLane?cookie(req,guestCookie):null;
  if(!path.startsWith('/')||/[%\\:\u0000-\u001f]/.test(path)||path.includes('//')||
      /(?:^|\/)\.{1,2}(?:\/|$)/.test(path))return send(res,404,unavailable);
  try{
   const page=dynamic&&routePages.has(path),bankChild=!!(webPath&&web&&target===bankPreviewTarget);
   // Only the authenticated workspace may frame this exact local document.
   // All other original pages retain their previous frame policy.
   const bankFrameSource=webPath&&web&&target==='/next/workspace.html'?origin+bankPreviewPath:'';
   res.setHeader('Content-Security-Policy',headersPolicy("connect-src 'self'"+(enablePlay?' '+origin.replace(/^https:/,'wss:'):''),{
     geo:page||bankChild,wasm:page&&wasm!==null,anthem:page||bankChild,bankChild,bankFrameSource,
     frame:bankChild||page&&(path==='/next/presenter.html'||path==='/next/workspace.html')
   }));
   if(req.method==='GET'){
    if(hasBody(req))return send(res,400,unavailable);
    if(websiteTeacher&&target===bankPreviewTarget){
      if(!bankChild||!bankPreviewDoc)return send(res,401,unavailable);
      const verified=await resolveSession(c,'host',false);
      if(verified.status!==200)return send(res,verified.status,unavailable);
      return output(res,200,{'content-type':kindBySuffix.get('.html')},bankPreviewDoc);
    }
    if(dynamic&&target==='/next/qwiz_core.wasm')return wasm?output(res,200,{'content-type':'application/wasm','Cache-Control':'public, max-age=0, must-revalidate'},wasm):send(res,404,unavailable);
    if(target==='/owner/client.js')return output(res,200,{'content-type':kindBySuffix.get('.js')},bundle);
    if(target==='/owner/session'){
      const v=await resolveSession(c,'host');return send(res,v.status,v.status===200?{user:v.user,token:v.token}:unavailable);
    }
    if(enablePlay&&target==='/owner/guest-session'){
      if(!guestLane)return send(res,401,unavailable);
      const v=await resolveSession(g,'player');return send(res,v.status,v.status===200?memberValue(v,'player'):unavailable,v.status===200?renewedPlayerCookies(req,g):{});
    }
    if(enablePlay&&target==='/owner/entry-session'){
      let v=await resolveSession(c,'host');
      if(v.status===401)v=await resolveSession(g,'player');
      return send(res,v.status,v.status===200?memberValue(v,v.role):unavailable,v.status===200&&v.role==='player'?renewedPlayerCookies(req,g):{});
    }
    if(routePages.has(path)){
      if(path==='/next/workspace.html'||path==='/next/presenter.html'){
        const v=await resolveSession(c,'host',false);
        if(v.status!==200)return send(res,v.status,unavailable);
      }
      return output(res,200,{'content-type':kindBySuffix.get('.html')},docs.get(routePages.get(path)));
    }
    if(!path.startsWith('/next/')||basename(path)==='sw.js')return send(res,404,unavailable);
    const type=extname(path);
    if(!kindBySuffix.has(type)||type==='.html')return send(res,404,unavailable);
    const exactPath=await realpath(resolve(root,path.slice(6)));
    const inner=relative(root,exactPath);if(!inner||inner==='..'||inner.startsWith('..'+sep)||isAbsolute(inner))return send(res,404,unavailable);
    return output(res,200,{'content-type':kindBySuffix.get(type)},await readFile(exactPath));
   }
   if(req.method!=='POST'||target!==path)return send(res,404,unavailable);
   if(exact(req,'origin')!==origin)return send(res,403,unavailable);
   if(exact(req,'content-type')!==authBodyType)return send(res,415,unavailable);
   const raw=await bytes(req,path.startsWith('/owner/')?1024:65536);
   if(scopedRequest&&scope.generation!==details()?.generation)return send(res,401,unavailable);
   const v=JSON.parse(raw);
   if(!v||typeof v!=='object'||Array.isArray(v))return send(res,400,unavailable);
   if(path==='/owner/login'){
    if(Object.keys(v).sort().join(',')!=='email,password'||typeof v.email!=='string'||typeof v.password!=='string')
      return send(res,400,unavailable);
    if(webLogin){
      if(v.email.length>254||!websiteEmail.test(v.email)||Buffer.byteLength(v.password)<1||Buffer.byteLength(v.password)>256)
        return send(res,400,unavailable);
      const sameSite=exact(req,'sec-fetch-site');
      if((sameSite!==undefined&&sameSite!=='same-origin')||exact(req,'authorization')!==undefined)
        return send(res,403,unavailable);
      const at=performance.now();
      if(websiteLoginBusy||at<websiteLoginNext||!websiteOwnerSpace()&&!web)
        return send(res,429,unavailable,{'retry-after':'8'});
      websiteLoginBusy=true;websiteLoginNext=at+websiteWaitMs;
      try{
        const r=await auth('site-login',{email:v.email,password:v.password,...(c?{prior:c}:{})});
        if(r.status!==200)return send(res,r.status===429?429:r.status>=500?503:401,unavailable);
        const m=parsed(r),ms=(m?.not_after??0)*1000-Date.now();
        if(!valid(m)||!nonce(m.cookie)||!Number.isSafeInteger(m.not_after)||ms<=0||ms>600000)
          return send(res,503,unavailable);
        if(c)forgetWebsite(keyOf(c,'host'));
        remember(m.cookie,'host',m);
        websiteOwners.set(keyOf(m.cookie,'host'),{end:performance.now()+ms,sockets:new Set()});
        return send(res,200,{user:m.user,token:m.token},
          {'set-cookie':fillCookie(ownerCookie,m.cookie,Math.max(1,Math.floor(ms/1000)))});
      }finally{websiteLoginBusy=false;}
    }
    const r=await auth('login',{email:v.email,password:v.password,...(c?{prior:c}:{})});
    if(r.status!==200)return send(res,upStatus(r.status),unavailable);
    const m=parsed(r);if(!valid(m)||!nonce(m.cookie))return send(res,503,unavailable);
    if(c){forgetWebsite(keyOf(c,'host'));issued.delete(keyOf(c,'host'));}
    remember(m.cookie,'host',m);
    return send(res,200,{user:m.user,token:m.token},{'set-cookie':fillCookie(ownerCookie,m.cookie,loginCookieSecs())});
   }
   if(enablePlay&&path==='/owner/guest'){
    if(!guestLane)return send(res,401,unavailable);
    if(group&&v.code!==scope.groupCode)return send(res,403,unavailable);
    if(Object.keys(v).sort().join(',')!=='code,name'||typeof v.code!=='string'||!code.test(v.code)||
       typeof v.name!=='string'||v.name!==v.name.trim()||/[\u0000-\u001f\u007f]/.test(v.name)||
       !(Array.from(v.name).length>=2&&Array.from(v.name).length<=100))return send(res,400,unavailable);
    if(manualAttempt&&!allowAttempt())return send(res,429,unavailable);
    const r=await auth('guest',{code:v.code,name:v.name,...(g?{prior:g}:{})});
    if(r.status!==200)return send(res,upStatus(r.status),unavailable);
    if(dynamic&&scope?.generation!==details()?.generation)return send(res,401,unavailable);
    const m=parsed(r);if(!valid(m)||!nonce(m.cookie)||!uuid.test(m.room??'')||m.code!==v.code||group&&m.room!==scope.groupRoom)return send(res,503,unavailable);
    if(g&&g!==m.cookie)issued.delete(keyOf(g,'player'));
    remember(m.cookie,'player',m);
    const sessionCookie=fillCookie(guestCookie,m.cookie,loginCookieSecs(true));
    const visitor=dynamic?renderGate.admittedVisitor(req,scope?.generation,v.code):undefined;
    return send(res,200,memberValue(m,'player'),{'set-cookie':visitor?[sessionCookie,visitor]:sessionCookie});
   }
   if(path==='/owner/logout'){
    if(Object.keys(v).length!==0)return send(res,400,unavailable);
    if(c){
      const r=await auth('logout',{cookie:c});if(r.status!==204)return send(res,upStatus(r.status),unavailable);
      forgetWebsite(keyOf(c,'host'));issued.delete(keyOf(c,'host'));
    }
    return send(res,204,undefined,{'set-cookie':fillCookie(ownerCookie,'',0)});
   }
   const rpc=/^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(path)?.[1];
   const presented=exact(req,'authorization'),ticket=exact(req,'x-qwiz-projector-ticket'),selection=exact(req,'x-qwiz-preview-role');
   const mixed=classroom&&classPlayer.has(rpc);
   const scopedMode=dynamic&&classroom&&(nativeHost.has(rpc)||nativePlayer.has(rpc)||nativeProjector.has(rpc));
   const attempt=scopedMode&&nativeAttempt.has(rpc);
   if(enablePlay&&(rpc==='qwiz_party_projection_read'||((mixed&&rpc===classRead||scopedMode&&nativeProjector.has(rpc))&&ticket!==undefined))){
    // The popup is opened by the owner but never acts as them for reads.
    // Rust grants the distinct read capability only for this exact room.
    if(!known(c,'host')||presented!==undefined||selection!==undefined||!projector.test(ticket??''))
      return send(res,401,unavailable);
    const keys=Object.keys(v).sort().join(',');
    if(keys!==(rpc==='qwiz_cinema_ready'?'p_code,p_expected,p_index,p_key,p_mode':'p_code')||!code.test(v.p_code??'')||
       ((mixed||scopedMode)&&v.p_code!==scope.groupCode))return send(res,400,unavailable);
    const r=await upstream(ports().upstreamPort,path,raw,{'x-qwiz-projector-ticket':ticket});
    return r.status===200?output(res,200,{'content-type':authBodyType},r.body):send(res,upStatus(r.status),unavailable);
   }
   if(ticket!==undefined||!(selection===undefined||enablePlay&&['host','player'].includes(selection)))return send(res,403,unavailable);
   const lane=selection==='player'?'player':'host';
   if(lane==='player'&&!guestLane)return send(res,401,unavailable);
   if((mixed||scopedMode)&&!(attempt?uuid.test(v.p_attempt??''):checkScope(v,{room:scope.groupRoom,code:scope.groupCode})))return send(res,403,unavailable);
   if(!(lane==='player'?playGuest:enablePlay?playHost:authoring).has(rpc)&&!(mixed&&(lane==='player'||rpc===classRead))&&!(scopedMode&&(lane==='player'?nativePlayer:nativeHost).has(rpc))
     &&!(dynamic&&lane==='host'&&(rpc==='qwiz_repeat_finished_room'||dynamicOwnerEditor.has(rpc))))return send(res,404,unavailable);
   const selectedCookie=lane==='player'?g:c;
   if(!selectedCookie||typeof presented!=='string'||presented.length>6100||!presented.startsWith('Bearer '))return send(res,401,unavailable);
   const record=known(selectedCookie,lane),supplied=sig(presented.slice(7));
   if(!record?.tokens.some(t=>Date.now()<t.ends&&timingSafeEqual(supplied,t.hash)))return send(res,401,unavailable);
   if(lane==='player'&&!(attempt?record.room===scope.groupRoom&&record.code===scope.groupCode:checkScope(v,record)))return send(res,403,unavailable);
   if(rpc==='org_quiz_is_admin_check'){
    if(Object.keys(v).length!==0)return send(res,400,unavailable);
    const state=await resolveSession(c,'host',false);return state.status===200?send(res,200,true):send(res,state.status,unavailable);
   }
   if(rpc==='qwiz_clear_finished_rooms'&&(Object.keys(v).join(',')!=='p_confirm'||v.p_confirm!==false))
     return send(res,403,unavailable);
   const more={authorization:presented};
   if(scopedMode&&rpc==='qwiz_geo_play'){
     const match=exact(req,'if-match'),key=exact(req,'idempotency-key');
     if(typeof match!=='string'||!match.startsWith('"qg:'+v.p_room+':')||!/^"qg:[a-f0-9-]{36}:[0-9]{1,19}:[0-9]{1,10}:[0-9]{1,10}"$/.test(match)||
         typeof key!=='string'||!/^[a-f0-9]{32}$/.test(key))return send(res,428,unavailable);
     more['if-match']=match;more['idempotency-key']=key;
   }
   const r=await upstream(ports().upstreamPort,path,raw,more);
   if(r.status!==200)return send(res,upStatus(r.status),unavailable);
   if(dynamic&&lane==='host'&&['qwiz_prepare_room','qwiz_prepare_room_mode','qwiz_repeat_finished_room'].includes(rpc)){
     const prepared=parsed(r);
     if(!uuid.test(prepared?.room_id??'')||!code.test(prepared?.code??'')||
        !await committedPrepare({room:prepared.room_id,code:prepared.code}))return send(res,503,unavailable);
   }
   const etag=scopedMode&&['qwiz_geo_read','qwiz_geo_play'].includes(rpc)&&typeof r.etag==='string'&&r.etag.startsWith('"qg:'+v.p_room+':')?r.etag:undefined;
   return output(res,200,{'content-type':authBodyType,...(etag?{ETag:etag}:{})},r.body);
  }catch(e){return send(res,e instanceof RangeError?413:e instanceof SyntaxError?400:e?.code==='ENOENT'?404:503,unavailable);}
 };
 const limits={requestTimeout:12000,headersTimeout:8000,maxHeaderSize:8192};
 const edge=provider?createPrivateHttp(limits,handle):createServer({key,cert,minVersion:'TLSv1.2',...limits},handle);
 edge.maxConnections=roomCapable?256:enablePlay?64:32;
 const refuse=(socket,status)=>socket.end('HTTP/1.1 '+status+'\r\nConnection: close\r\n\r\n');
 edge.on('upgrade',(req,socket,head)=>{
   socket.on('error',()=>socket.destroy());
   const operator=!provider||renderGate.operator(req),rawOwner=cookie(req,ownerCookie),web=websiteOwner(rawOwner);
   if(provider){
     const v=renderGate.inspectUpgrade(req,!!web);
     if(v)return refuse(socket,({400:'400 Bad Request',401:'401 Unauthorized',403:'403 Forbidden',404:'404 Not Found',503:'503 Service Unavailable'})[v.status]??'503 Service Unavailable');
   }
   if(!enablePlay||req.url!==wsPath)return refuse(socket,'404 Not Found');
   if(exact(req,'host')!==authority||exact(req,'origin')!==origin)return refuse(socket,'403 Forbidden');
   const scope=details(),group=!!scope,classroom=!!scope?.classroom;
   const guestLane=enablePlay&&(!renderGate?.config.ownerContinuity||dynamic&&group);
   const publicRoom=group&&!operator&&!web?scope.groupRoom:null;
   const c=publicRoom?null:rawOwner,g=guestLane?cookie(req,guestCookie):null;
   if(publicRoom?known(g,'player')?.room!==publicRoom:!known(c,'host')&&!known(g,'player'))return refuse(socket,'401 Unauthorized');
   const key=exact(req,'sec-websocket-key');
   if(req.method!=='GET'||hasBody(req)||exact(req,'upgrade')?.toLowerCase()!=='websocket'||
      exact(req,'sec-websocket-version')!=='13'||!(/^[A-Za-z0-9+/]{22}==$/.test(key??'')))
     return refuse(socket,'400 Bad Request');
   // No application frame is inspected, rewritten or logged. Rust verifies
   // the member/projector credential and room in its bounded first message.
   let backendPort;try{backendPort=ports().upstreamPort;}catch{return refuse(socket,'503 Service Unavailable');}
   if(classroom&&tunnels.size>=112)return refuse(socket,'503 Service Unavailable');
   if(renderGate?.config.ownerContinuity&&!publicRoom){
     const remaining=operator?renderGate.operatorRemaining(req):web?web.end-performance.now():0;
     if(!(remaining>0))return refuse(socket,'401 Unauthorized');
     const deadline=setTimeout(()=>socket.destroy(),Math.max(1,Math.floor(remaining)));
     socket.once('close',()=>clearTimeout(deadline));
   }
   tunnels.add(socket);if(publicRoom)guestTunnels.add(socket);if(web)web.sockets.add(socket);
   socket.once('close',()=>{tunnels.delete(socket);guestTunnels.delete(socket);web?.sockets.delete(socket);});
   const relay=request({hostname:'127.0.0.1',port:backendPort,path:wsPath,method:'GET',timeout:4500,
     headers:{connection:'Upgrade',upgrade:'websocket',origin:'http://127.0.0.1:'+backendPort,
       'sec-websocket-version':'13','sec-websocket-key':key,...(publicRoom?{'x-qwiz-admitted-guest-room':publicRoom}:{})}});
   socket.once('close',()=>relay.destroy());
   relay.on('timeout',()=>relay.destroy());
   relay.on('error',()=>socket.destroy());
   relay.on('response',resp=>{resp.resume();refuse(socket,'502 Bad Gateway');});
   relay.on('upgrade',(resp,backend,first)=>{
      const accept=resp.headers['sec-websocket-accept'];
      if(resp.statusCode!==101||!(/^[A-Za-z0-9+/]{27}=$/.test(accept??''))){
        backend.destroy();return socket.destroy();
      }
      if(!charge(1024+first.length)){backend.destroy();return socket.destroy();}
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
      if(first.length)socket.write(first);
      if(head.length)backend.write(head);
      socket.once('close',()=>backend.destroy());
      backend.on('error',()=>socket.destroy());
      backend.once('close',()=>socket.destroy());
      if(group){
        const meter=new Transform({transform(chunk,_encoding,done){
          if(charge(chunk.length+64))return done(null,chunk);
          backend.destroy();socket.destroy();done();
        }});
        backend.pipe(meter).pipe(socket);
      }else backend.pipe(socket);
      socket.pipe(backend);
   });relay.end();
 });
 edge.listen(provider?renderGate.config.port:listenPort,provider&&!loopbackOnly?'0.0.0.0':'127.0.0.1');await once(edge,'listening');
 if(!provider){authority='127.0.0.1:'+edge.address().port;origin='https://'+authority;}
 const closeGuestConnections=()=>{
   for(const socket of guestTunnels)socket.destroy();
   for(const response of guestHttp)response.destroy();
   for(const k of issued.keys())if(k.startsWith('player:'))issued.delete(k);
 };
 const closeRoomConnections=()=>{
   for(const socket of tunnels)socket.destroy();
   edge.closeAllConnections();
   issued.clear();websiteOwners.clear();docs.clear();bundle=null;
 };
 const close=()=>new Promise((resolve,reject)=>{
   if(provider)renderGate.invalidate();
   closeRoomConnections();
   if(!edge.listening)return resolve();
   edge.close(error=>error?reject(error):resolve());
 });
 return {edge,origin,close,closeRoomConnections,closeGuestConnections};
}
