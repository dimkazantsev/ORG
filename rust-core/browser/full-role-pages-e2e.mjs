// Original HTML, CSS and application scripts. Only Auth, ancillary catalog,
// are synthetic; game RPCs and WebSocket frames are real Rust I/O.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {readFile} from 'node:fs/promises';
import {resolve,relative,isAbsolute,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {geoVisualAssets,geoModeNames,questionExposesKey,observeGeoQuestion,submitGeoQuestion} from './public-geo-roles.mjs';
import {auditSecretWire,playSecret} from './public-secret-roles.mjs';
import {attachSyntheticMic,auditNoiseWire,noiseMethods,playNoise} from './public-noise-roles.mjs';
import {auditRouletteWire,playRoulette} from './public-roulette-roles.mjs';
import {auditTugWire,playTug} from './public-tug-roles.mjs';
import {auditMixedWire,playRouletteTug} from './public-roulette-tug-roles.mjs';
import {auditStudioWire,makeStudioBuild,playStudio} from './public-studio-roles.mjs';
const fixture=JSON.parse(process.env.QWIZ_FULL_BROWSER_FIXTURE);
delete process.env.QWIZ_FULL_BROWSER_FIXTURE;
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const upstream=new URL(fixture.rust);
assert.equal(upstream.hostname,'127.0.0.1');
const root=fileURLToPath(new URL('../../next/',import.meta.url));
const audioFixture=await readFile(resolve(root,'assets/music-v1/m7b277975bfbbae74.mp3'));
const imageFixture=await readFile(resolve(root,'pwa-icon.svg'));
const secret=fixture.secretCode===true;
const noise=fixture.noiseMode;
if(noise)assert.ok(['hall','devices'].includes(noise)&&!secret&&!fixture.geography&&!fixture.mixed&&fixture.second_player);
const realStudio=fixture.realStudio===true;
const rouletteTug=fixture.rouletteTug===true;
const roulette=fixture.roulette===true||rouletteTug;
const tug=fixture.tug===true||rouletteTug;
const twoPlayers=!!noise||roulette||tug;
if(tug)assert.ok(!noise&&!secret&&(!roulette||rouletteTug)&&!fixture.geography&&!fixture.mixed&&fixture.second_player);
if(rouletteTug)assert.ok(fixture.third_player);
if(roulette)assert.ok(!noise&&!secret&&!fixture.geography&&!fixture.mixed&&fixture.second_player);
const editor=realStudio||secret||noise||roulette||tug||fixture.geography||fixture.mixed;
if(secret)assert.ok(!fixture.geography&&!fixture.mixed);
const captainFirst=fixture.captainFirst===true;
const geoCaptain=fixture.geographyCaptain===true;
if(captainFirst)assert.ok(geoCaptain);
if(geoCaptain)assert.ok(fixture.geography&&fixture.mixed);
const repeatedGeo=Array.isArray(fixture.geographyVisits);
const visits=repeatedGeo?fixture.geographyVisits:[{modes:fixture.geographyModes??['capital']}];
const geoModes=visits[0].modes;
const mixedGeo=repeatedGeo||Array.isArray(fixture.geographyModes);
const ordinaryQuestions=fixture.ordinaryQuestions??[
 {prompt:'Pick an option',choice:1},
 {prompt:'Pick an option again',choice:0},
 ...(repeatedGeo||geoCaptain?[{prompt:'Pick the final option',choice:1}]:[])
];
if(geoCaptain){
 assert.deepEqual(geoModes,['locate']);
 assert.equal(ordinaryQuestions.length,3);
}
if(repeatedGeo){
 assert.equal(visits.length,2);
 assert.equal(ordinaryQuestions.length,visits.length+1);
 assert.equal(new Set(visits.map(v=>v.roundTitle)).size,2);
}
const geoAssets=mixedGeo?geoVisualAssets(fixture.regions,JSON.parse(await readFile(new URL('../../data/regions.topojson',import.meta.url)))):null;
let mapDelivery; // Held only by the loopback test driver, never by any role page.
const geoPlayer=new Set(['qwiz_geo_read','qwiz_geo_play']);
const game=new Set(['qwiz_geo_read','qwiz_geo_play','qwiz_geo_projection','org_next_join','qwiz_lobby_action','qwiz_party_state_read','qwiz_party_projection_read',
 'qwiz_party_control_checked','qwiz_submit_answer','qwiz_cinema_ready','qwiz_my_question_result','qwiz_party_arcade_read','qwiz_arcade_play','qwiz_vote_boost','qwiz_prepare_room',...(secret?['qwiz_secret_code_state','qwiz_secret_code_submit']:[]),...(noise?noiseMethods:[]),...(roulette?["qwiz_roulette_pick"]:[]),...(tug?["qwiz_arcade_tap_once"]:[]),...(realStudio?["qwiz_studio"]:[])]);
const seen=[],bad=[],errors=[],external=[],stubs=[],unexpected=[],subscriptions=[],frames=[];
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json',
 '.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpeg':'image/jpeg','.jpg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(req.method==='POST'&&path.startsWith('/rest/v1/rpc/')){
   const method=path.split('/').at(-1);
   if(!game.has(method)||req.url!==path){bad.push(method);return res.writeHead(404).end('{}');}
   let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('body size');}
   const headers={'content-type':'application/json'};
   if(req.headers.authorization)headers.authorization=req.headers.authorization;
   if(geoPlayer.has(method))for(const key of ['if-match','idempotency-key']){
    if(req.headers[key])headers[key]=req.headers[key];
   }
   const reply=await fetch(new URL(path,upstream),{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(8000)});
   const bytes=Buffer.from(await reply.arrayBuffer());
   const data=JSON.parse(bytes.toString('utf8'))??{};
   // Capture metadata, never decks or private answers, for role and budget assertions.
   const role=!headers.authorization?'projector':headers.authorization==='Bearer '+fixture.host?'host':twoPlayers&&headers.authorization==='Bearer '+fixture.second_player?'player2':rouletteTug&&headers.authorization==='Bearer '+fixture.third_player?'player3':'player';
   seen.push({method,status:reply.status,phase:data.phase,accepted:data===true,args:JSON.parse(body),authorized:!!headers.authorization,
    role,activity:data.activity?.type,revision:data.control_revision,tiles:data.extra?.tiles?.length,vote:data.vote?.stage,matched:data.match});
   if(secret)Object.assign(seen.at(-1),auditSecretWire(method,data,role));
   if(noise)Object.assign(seen.at(-1),auditNoiseWire(method,data));
   if(roulette)Object.assign(seen.at(-1),auditRouletteWire(method,data,role==='player3'?'player2':role));
   if(tug)Object.assign(seen.at(-1),auditTugWire(method,data,role));
   if(rouletteTug)Object.assign(seen.at(-1),auditMixedWire(method,data));
   if(realStudio)Object.assign(seen.at(-1),auditStudioWire(method,data));
   if((repeatedGeo||captainFirst)&&(method==='qwiz_party_state_read'||method==='qwiz_party_projection_read')){
    const row=seen.at(-1);
    row.activityTitle=data.activity?.title;
    row.activityMode=data.activity?.settings?.arcade_mode;
    row.memberId=data.me?.id;
    row.teamScore=data.teams?.[0]?.score;
    row.roundScore=data.round_results?.teams?.[0]?.score;
    row.roundMode=data.round_results?.mode;
    row.roundCard=data.activity?.settings?.round_card;
   }
   if(role==='projector'&&fixture.geography)seen.at(-1).leakedGeo=method==='qwiz_party_projection_read'&&
    ((data.activity?.settings?.arcade_mode==='russia_map'&&!!data.question)||
     (data.round_results?.mode==='russia_map'&&(data.round_results.players?.length>0||!!data.round_results.mine)));
   if(geoPlayer.has(method)){
    const row=seen.at(-1),q=data.question;
    row.fenced=typeof headers['if-match']==='string'&&/^[a-f0-9]{32}$/.test(headers['idempotency-key']||'');
    row.needsInit=data._write_required===true;
    row.privateKeyExposed=questionExposesKey(data);
    row.geoIndex=data.index;
    const context=(headers['if-match']??reply.headers.get('etag'))?.match(/^"qg:([^:]+):(\d+):(\d+):(\d+)"$/);
    if(context)row.geoContext={room:context[1],generation:context[2],card:Number(context[3]),index:Number(context[4])};
    row.geoMode=q?.mode;
    row.award=data.last_award;
    row.paused=data.paused;
    row.remaining=data.remaining;
    row.questionSeconds=data.question_seconds;
    if(fixture.geography&&method==='qwiz_geo_play'&&row.args.p_answer!=null&&reply.ok){
     mapDelivery={path,headers:{...headers},body,result:data};
    }
   }
   const downstream={'content-type':'application/json','cache-control':'no-store'};
   if(geoPlayer.has(method))for(const key of ['etag','x-qwiz-replayed']){
    const value=reply.headers.get(key);if(value)downstream[key]=value;
   }
   // Simulate one lost acknowledgement only after the actual Rust commit.
   // The original client must retry its existing batch UUID without assistance.
   if(tug&&!rouletteTug&&method==='qwiz_arcade_tap_once'&&role==='player'&&reply.ok&&data.ok===true&&!seen.some(row=>row.lostTestAck)){
    seen.at(-1).lostTestAck=true;res.destroy();return;
   }
   return res.writeHead(reply.status,downstream).end(bytes);
  }
  if(fixture.geography&&req.method==='GET'&&path==='/fixture/native-rpc.mjs'){
   return res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(new URL('./native-rpc.mjs',import.meta.url)));
  }
  if(req.method!=='GET'||!path.startsWith('/next/'))return res.writeHead(404).end();
  const file=resolve(root,decodeURIComponent(path.slice('/next/'.length))||'index.html');
  const inside=relative(root,file);
  if(!inside||inside.startsWith('..')||isAbsolute(inside))return res.writeHead(404).end();
  try{
   const body=await readFile(file);
   return res.writeHead(200,{'content-type':mime[extname(file)]||'application/octet-stream'}).end(body);
  }catch{return res.writeHead(404).end();}
 }catch(error){bad.push(String(error));if(!res.headersSent)res.writeHead(502);res.end('{}');}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const sdk=String.raw`
(()=>{
 const role=window.__rustFixture.role,token=window.__rustFixture.token,user=window.__rustFixture.user;
 const session=token?{access_token:token,user:{id:user,is_anonymous:role==="player"}}:null;
 const boot=new Map(Object.entries({
   org_quiz_is_admin_check:role==="host",
   qwiz_studio:{topics:window.__rustFixture.catalog?.topics||[],builds:window.__rustFixture.catalog?[{id:window.__rustFixture.catalog.build,title:"Смешанная сборка"}]:[]},
   qwiz_projector_settings:{sound_enabled:false,music_enabled:false,volume:0},
   qwiz_room_projector_ticket:null,qwiz_host_slide_deck:{slides:[]},
   qwiz_host_rooms:[],qwiz_clear_finished_rooms:{count:0},
   qwiz_student_identity:null
 }));
 if(window.__rustFixture.realStudio)boot.delete("qwiz_studio");
 let geoClient;
 const game=new Set(["qwiz_geo_projection","org_next_join","qwiz_lobby_action","qwiz_party_state_read","qwiz_party_projection_read",
   "qwiz_party_control_checked","qwiz_submit_answer","qwiz_cinema_ready","qwiz_my_question_result","qwiz_party_arcade_read","qwiz_arcade_play","qwiz_vote_boost","qwiz_prepare_room",...(window.__rustFixture.secret?["qwiz_secret_code_state","qwiz_secret_code_submit"]:[]),...(window.__rustFixture.noise?["qwiz_noise_snapshot","qwiz_noise_claim","qwiz_noise_submit"]:[]),...(window.__rustFixture.roulette?["qwiz_roulette_pick"]:[]),...(window.__rustFixture.tug?["qwiz_arcade_tap_once"]:[]),...(window.__rustFixture.realStudio?["qwiz_studio"]:[])]);
 const channels=new Set();
 window.supabase={createClient:()=>({
  auth:{getSession:async()=>({data:{session},error:null})},
  rpc(method,args={}){
   let pending;
   async function run(signal){
    if(window.__rustFixture.geography&&(method==="qwiz_geo_read"||method==="qwiz_geo_play")){
     geoClient??=import(location.origin+'/fixture/native-rpc.mjs').then(({nativeRpc})=>nativeRpc({
      enabled:true,disposable:true,origin:location.origin,role,room:window.__rustFixture.room,
      code:window.__rustFixture.code,client:{auth:{getSession:async()=>({data:{session},error:null})}}
     }));
     const query=(await geoClient).rpc(method,args);
     return signal?query.abortSignal(signal):query;
    }
    if(boot.has(method)){
     await window.__rustStub(method);
     if(method==="qwiz_studio"&&args.p_action==="build_get"&&window.__rustFixture.catalog){
      return {data:{cards:window.__rustFixture.catalog.timeline},error:null};
     }
     return {data:boot.get(method),error:null};
    }
    if(!game.has(method)){
     await window.__rustUnexpected(method);
     return {data:null,error:{code:"fixture_unsupported",message:"Unsupported full-page fixture RPC: "+method}};
    }
    try{
     const headers={"content-type":"application/json"};
     if(token)headers.authorization="Bearer "+token;
     const r=await fetch("/rest/v1/rpc/"+method,{method:"POST",headers,body:JSON.stringify(args),signal,redirect:"error",cache:"no-store"});
     const data=await r.json();
     return r.ok?{data,error:null}:{data:null,error:{code:data.error,message:data.message??data.error}};
    }catch(error){return {data:null,error:{message:String(error)}};}
   }
   const start=s=>pending??=run(s);
   return {then(ok,failure){return start().then(ok,failure);},abortSignal(s){return start(s);}};
  },
  channel(name){
   const c={topic:"realtime:"+name,handlers:[],
     on(_type,filter,cb){c.handlers.push([filter.event,cb]);return c;},
     subscribe(){channels.add(c);return c;},
     async send(){return "ok";},async unsubscribe(){channels.delete(c);return "ok";}};
   return c;
  },
  async removeChannel(c){return c.unsubscribe();}
 })};
})();`;

let browser,rolePages;
try{
 browser=await chromium.launch({headless:true,timeout:15000});
 const href={player:'index.html',host:'workspace.html',projector:'presenter.html'};
 async function open(role,token,user,viewport,roleLabel=role){
  const c=await browser.newContext({viewport,hasTouch:role==='player'&&mixedGeo,serviceWorkers:'block',reducedMotion:'reduce'});
  if(noise)await c.addInitScript(attachSyntheticMic);
  await c.addInitScript(value=>{
   window.__rustFixture=value;
   window.QwizRustRealtime={enabled:true,nativeRpc:true,endpoint:value.endpoint,projectorCredential:async()=>value.projector};
   const sockets=new Set(),Original=window.WebSocket;
   window.WebSocket=class extends Original{
    constructor(...args){super(...args);sockets.add(this);this.addEventListener('close',()=>sockets.delete(this));}
   };
   window.__rustDropSocket=()=>{for(const ws of sockets)ws.close();};
   if(value.role==='host')window.open=url=>{window.__rustProjectedUrl=url;return null;};
  },{role,token,user,room:fixture.room,code:fixture.code,geography:!!fixture.geography,secret,noise,roulette,tug,realStudio,endpoint:'ws://'+upstream.host+'/stand/room-events/ws',
    projector:role==='projector'?fixture.projector:null,catalog:role==='host'&&editor&&!realStudio?{build:fixture.build,timeline:fixture.timeline,topics:fixture.topics}:null});
  await c.exposeBinding('__rustStub',(_src,method)=>stubs.push({role,method}));
  await c.exposeBinding('__rustUnexpected',(_src,method)=>unexpected.push({role,method}));
  await c.route('**/*',r=>{
   const url=new URL(r.request().url());
   if(geoAssets&&geoAssets.matches(url)){
    assert.equal(role,'player','private map/flag asset requested outside player page');
    return geoAssets.fulfill(r,url);
   }
   if(url.origin===origin)return r.continue();
   if(url.origin==='https://qwiz-test.invalid'&&/^\/flags\/(it|fr|nl|be|td|md|ro|ad|al|me|mk|es|de|br|in|ru)\.svg$/.test(url.pathname))
    return r.fulfill({contentType:'image/svg+xml',path:resolve(root,'assets/flags-world',url.pathname.split('/').at(-1))});
   if(url.href==='https://qwiz-test.invalid/flag-maps/outline-01.svg')return r.fulfill({contentType:'image/svg+xml',path:resolve(root,'assets/flag-maps/outline-01.svg')});
   if(url.href==='https://qwiz-test.invalid/missing.mp4')return r.fulfill({status:404,body:''});
   if(url.href==='https://qwiz-test.invalid/clip.mp3')return r.fulfill({contentType:'audio/mpeg',body:audioFixture});
   if(['https://qwiz-test.invalid/image.svg','https://qwiz-test.invalid/portrait.svg','https://qwiz-test.invalid/map.svg','https://qwiz-test.invalid/hotspot.svg','https://qwiz-test.invalid/still.svg','https://qwiz-test.invalid/flag.svg'].includes(url.href))return r.fulfill({contentType:'image/svg+xml',body:imageFixture});
   if(url.origin==='https://cdn.jsdelivr.net'&&url.pathname==='/npm/@supabase/supabase-js@2')
    return r.fulfill({contentType:'text/javascript',body:sdk});
   if(url.hostname==='fonts.googleapis.com'||url.hostname==='fonts.gstatic.com')
    return r.fulfill({contentType:'text/css',body:''});
   external.push(url.origin+url.pathname);
   return r.abort();
  });
  const page=await c.newPage();
  page.on('pageerror',err=>errors.push(role+': '+err.message));
  page.on('websocket',socket=>{
   if(socket.url()!=='ws://'+upstream.host+'/stand/room-events/ws'){external.push('unexpected socket '+new URL(socket.url()).origin);return;}
   socket.on('framesent',({payload})=>{
    try{const p=JSON.parse(payload.toString());subscriptions.push({role:roleLabel,after:p.after,kind:p.auth?.kind});}catch{}
   });
   socket.on('framereceived',({payload})=>{
    try{const p=JSON.parse(payload.toString());frames.push({role:roleLabel,next:p.next,events:p.events,reset:p.reset});}catch{}
   });
  });
  const url=origin+'/next/'+href[role]+(role==='host'&&realStudio?'#builder':role==='host'&&editor?'#rooms':'?room='+fixture.code+(role==='projector'&&fixture.cinema_key?'#cinema='+fixture.cinema_key:''));
  const result=await page.goto(url,{waitUntil:'domcontentloaded'});
  assert.equal(result.status(),200);
  return page;
 }
 const visible=(page,selector)=>page.locator(selector).first().waitFor({state:'visible',timeout:12000});
 const wait=async (check,message)=>{
  for(let n=0;n<100;n++){if(await check())return;await new Promise(r=>setTimeout(r,100));}
  throw Error(message+'; errors='+JSON.stringify(errors)+' unexpected='+JSON.stringify(unexpected));
 };
 const control=action=>seen.filter(x=>x.method==='qwiz_party_control_checked'&&x.args.p_action===action&&x.status===200).length;
 const submissions=()=>seen.filter(x=>x.method==='qwiz_submit_answer'&&x.status===200);
 const phase=(page,expected)=>page.locator('#liveConsole[data-host-phase="'+expected+'"]').waitFor({state:'visible',timeout:12000});
 let host,phone,screen;
 if(realStudio){
  const studio=await makeStudioBuild({openHost:()=>open('host',fixture.host,fixture.host_user,{width:1366,height:840}),seen,wait,phase,fixture});
  host=studio.host;Object.assign(fixture,{room:studio.room,code:studio.code,projector:studio.projector});
  [phone,screen]=await Promise.all([open('player',fixture.player,fixture.player_user,{width:390,height:844}),open('projector',null,null,{width:1440,height:900})]);
 }else{
  [host,phone,screen]=await Promise.all([
  open('host',fixture.host,fixture.host_user,{width:1366,height:840}),
  open('player',fixture.player,fixture.player_user,{width:390,height:844}),
  open('projector',null,null,{width:1440,height:900})
 ]);
 }
 const other=twoPlayers?await open('player',fixture.second_player,fixture.second_user,{width:392,height:850},'player2'):null;
 const third=rouletteTug?await open('player',fixture.third_player,fixture.third_user,{width:394,height:852},'player3'):null;
 rolePages={host,phone,screen};
 if(editor&&!realStudio){
  await host.locator('#launchBuild').selectOption(fixture.build);
  await host.locator('#launchPlanCards').getByText(fixture.geography?(mixedGeo?geoModeNames[geoModes[0]].editor:'Административный центр'):secret?'Секретный код':noise?'Шум и гам':roulette?'Русская рулетка':tug?'Тап-баттл':'Дуэль капитанов',{exact:false}).first().waitFor({state:'visible',timeout:8000});
  if(secret||noise||roulette||tug){
   const rows=host.locator('#launchPlanCards li');
   for(const [i,card] of fixture.timeline.entries())await rows.nth(i).getByText(card.title,{exact:false}).first().waitFor({state:'visible',timeout:8000});
  }
  if(geoCaptain){
   const rows=host.locator('#launchPlanCards li');
   await rows.nth(captainFirst?1:3).getByText('Дуэль капитанов',{exact:false}).first().waitFor({state:'visible',timeout:8000});
   await rows.nth(captainFirst?3:1).getByText(geoModeNames[geoModes[0]].editor,{exact:false}).first().waitFor({state:'visible',timeout:8000});
  }
  await host.locator('#launchButton').click();
  await phase(host,'lobby');
  assert.equal(await host.locator('#activeRoomCode').textContent(),fixture.code);
  assert.equal(seen.filter(x=>x.method==='qwiz_prepare_room'&&x.status===200).length,1);
 }
 await phone.locator('#joinName').fill('Контрольный игрок');
 await phone.locator('#joinButton').click();
 if(other){
  await other.locator('#joinName').fill('Контрольный игрок 2');
  await other.locator('#joinButton').click();
 }
 if(third){
  await third.locator('#joinName').fill('Контрольный игрок 3');
  await third.locator('#joinButton').click();
 }
 await wait(()=>seen.filter(x=>x.method==='org_next_join'&&x.status===200).length===(rouletteTug?3:twoPlayers?2:1),'join did not reach Rust');
 if(third)await wait(()=>frames.some(x=>x.role==='player3'),'third player must open a Rust WebSocket');
 await phase(host,'lobby');
 if(twoPlayers)await wait(()=>frames.some(x=>x.role==='player2'),'second player must open a Rust WebSocket');
 await wait(()=>frames.some(x=>x.role==='player')&&frames.some(x=>x.role==='host')&&frames.some(x=>x.role==='projector'),'all original pages must open a Rust WebSocket');
 const denied=await screen.evaluate(({room,token,endpoint})=>new Promise((resolve,reject)=>{
  const ws=new WebSocket(endpoint);
  const timeout=setTimeout(()=>{ws.close();reject(Error('outsider not rejected'));},5000);
  ws.onopen=()=>ws.send(JSON.stringify({room,after:0,auth:{kind:'member',token}}));
  ws.onmessage=()=>{clearTimeout(timeout);reject(Error('outsider received a room event page'));};
  ws.onclose=e=>{clearTimeout(timeout);resolve(e.code);};
 }),{room:fixture.room,token:fixture.outsider,endpoint:'ws://'+upstream.host+'/stand/room-events/ws'});
 assert.equal(denied,1008);
 await host.locator('#confirmTeams').click({timeout:8000});
 await wait(()=>seen.some(x=>x.method==='qwiz_lobby_action'&&x.args.p_action==='confirm'&&x.status===200),'host did not confirm teams');
 await host.locator('#liveStart').click();
 await wait(()=>control('start')===1,'host Start did not reach Rust');
 if(!realStudio)await Promise.all([visible(phone,'#playerCountdown'),visible(screen,'#countdownNumber'),phase(host,'countdown')]);
 assert.equal(new URL(await host.evaluate(()=>window.__rustProjectedUrl)).searchParams.get('room'),fixture.code);
 let verifyPreviousMapDuringDuel,verifyPreviousDuelDuringMap;
 async function runGeography(){
  const next=async expected=>{
   const prior=control('next');
   await host.locator('#liveNext').click();
   await wait(()=>control('next')===prior+1,'host Next did not reach Rust');
   await phase(host,expected);
  };
  const allGeo=()=>seen.filter(x=>geoPlayer.has(x.method)&&x.role==='player');
  const reads=()=>allGeo().filter(x=>x.method==='qwiz_geo_read'&&x.status===200);
  const plays=()=>allGeo().filter(x=>x.method==='qwiz_geo_play');
  const playerWrites=()=>plays().filter(x=>x.args.p_answer!==null);
  const panel=phone.locator('#gameContent .geo-game');
  const publicScreen=async title=>{
   await visible(screen,'.geo-projector');
   if(title)assert.equal(await screen.locator('.geo-projector h1').innerText(),title);
   assert.match(await screen.locator('.geo-projector').innerText(),/Ответы на общий экран не выводятся/);
   assert.equal(await screen.locator('[data-geo-answer],.geo-header,.geo-message,.geo-clues,.geo-map-svg').count(),0);
  };
  const submitOrdinary=async index=>{
   const {prompt,choice}=ordinaryQuestions[index];
   const control=phone.locator('#gameContent').filter({hasText:prompt}).locator('[data-answer="'+choice+'"]');
   await control.waitFor({state:'visible',timeout:14000});
   const before=allGeo().length;
   if(repeatedGeo||geoCaptain){
    await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:8000});
    assert.equal(await phone.locator('#gameContent .geo-game,.geo-selected').count(),0);
    assert.equal(await screen.locator('.geo-projector').count(),0);
   }
   await control.click();
   await wait(()=>submissions().length===index+1,'ordinary answer did not reach Rust');
   await phase(host,'result');
   if(repeatedGeo||geoCaptain)assert.equal(allGeo().length,before,'ordinary question must not make geography RPCs');
  };
  const replay=async delivery=>{
   assert.ok(delivery);
   const out=await fetch(new URL(delivery.path,upstream),{method:'POST',headers:delivery.headers,
    body:delivery.body,redirect:'error',signal:AbortSignal.timeout(8000)});
   assert.equal(out.status,200);
   assert.equal(out.headers.get('x-qwiz-replayed'),'true');
   assert.equal(out.headers.get('etag'),null,'a past receipt must not give an active phase tag');
   assert.deepEqual(await out.json(),delivery.result);
  };
  const stale=async delivery=>{
   const headers={...delivery.headers,'idempotency-key':randomUUID().replaceAll('-','')};
   const out=await fetch(new URL(delivery.path,upstream),{method:'POST',headers,
    body:delivery.body,redirect:'error',signal:AbortSignal.timeout(8000)});
   assert.equal(out.status,409);
   assert.equal((await out.json()).error,'stale_question');
   assert.equal(out.headers.get('etag'),null);
  };
  const channel=createInterface({input:process.stdin});
  const lines=channel[Symbol.asyncIterator]();
  const issuedRegions=new Set(),visitGenerations=new Set();
  let playerId,previousDelivery,geoAnswers=0;
  if(!captainFirst)await submitOrdinary(0);
  for(const [visitNo,{modes,roundTitle,cardPosition=(captainFirst?3:undefined),seconds}] of visits.entries()){
   const firstMode=modes[0],total=modes.length;
   const expectedTeamAtStart=captainFirst?47:(visitNo+1+geoAnswers)*10;
   await next('intermission');
   await visible(screen,'.projection-round-results');
   const visitStart=seen.length;
   await next('intermission');
   await Promise.all([visible(phone,'#playerCountdown'),visible(screen,'#countdownNumber'),
    visible(screen,'[data-mini-rules="russia_map"]')]);
   const beforeAuto=control('next');
   const observe=(mode,index,points=index*10,timeout)=>observeGeoQuestion(panel,mode,index,total,points,fixture.regions?.length,timeout);
   const first=await observe(firstMode,0,0,18000);
   await publicScreen(roundTitle);
   if(captainFirst){
    assert.equal(await phone.locator('#gameContent [data-arcade-tile],dialog[open] [data-boost-choice]').count(),0);
    assert.equal(await screen.locator('[data-arcade-tile]').count(),0);
    await verifyPreviousDuelDuringMap();
   }
   await wait(async()=>{
    const label=await host.locator('#liveNext').innerText();
    if(!label.includes('Следующий вопрос'))return false;
    return !roundTitle||(await host.locator('#liveQuestion').innerText()).includes(roundTitle);
   },'host did not show the current geography activity');
   assert.equal(control('next'),beforeAuto,'map intro must open without another control');
   assert.equal(playerWrites().length,geoAnswers);
   if(firstMode==='locate'){
    assert.equal(await panel.locator('.geo-selected,.geo-correct-answer').count(),0);
    assert.equal(await panel.locator('.geo-map-frame .geo-map-svg').getAttribute('viewBox'),'0 0 1120 480');
   }
   if(repeatedGeo||captainFirst){
    const playerState=()=>seen.slice(visitStart).find(x=>x.role==='player'&&x.method==='qwiz_party_state_read'&&
     x.activityMode==='russia_map'&&(!roundTitle||x.activityTitle===roundTitle)&&typeof x.memberId==='string');
    await wait(()=>playerState(),'original phone did not open the correct map visit');
    const active=playerState();
    playerId??=active.memberId;
    assert.equal(active.memberId,playerId,'second visit must keep the original member id');
    assert.equal(active.teamScore,expectedTeamAtStart);
   }
   const restored=async(mode,index,points,snapshot)=>{
    const beforeReload=reads().length;
    const beforeSockets=subscriptions.filter(x=>x.role==='player').length;
    await phone.reload({waitUntil:'domcontentloaded'});
    await wait(()=>reads().length>beforeReload&&subscriptions.filter(x=>x.role==='player').length>beforeSockets,
     'reloaded original phone did not restore its WebSocket and saved map run');
    assert.deepEqual(await observe(mode,index,points),snapshot);
   };
   const pauseVisit=async verifySecondSnapshot=>{
    const pauseButton=host.locator('#livePause');
    const pauseReads=reads().length;
    await pauseButton.click();
    await wait(async()=>control('pause')===1&&(await pauseButton.getAttribute('aria-pressed'))==='true'&&
     reads().slice(pauseReads).some(r=>r.paused===true),'host pause did not reach the original phone');
    // The phone's existing watchdog supplies two real snapshots. No new read
    // is injected by the test and the unchanged click handler sends no answer.
    const frozen=reads().slice(pauseReads).find(r=>r.paused===true);
    assert.ok(frozen.remaining>0);
    if(firstMode==='locate'){
     await panel.locator('.geo-map-frame .geo-region').first().press('Enter');
     assert.equal(await panel.locator('.geo-selected').count(),0);
    }else await panel.locator('[data-geo-answer]').first().click();
    if(verifySecondSnapshot){
     await wait(()=>reads().slice(pauseReads).filter(r=>r.paused===true).length>=2,
      'no second paused map snapshot from the original client');
     assert.equal(reads().filter(r=>r.paused===true).at(-1).remaining,frozen.remaining);
    }
    assert.equal(playerWrites().length,geoAnswers,'paused phone must not write a map answer');
    assert.equal(await screen.locator('.geo-projector').count(),1);
    const resumeReads=reads().length;
    await pauseButton.click();
    await wait(async()=>control('resume')===1&&(await pauseButton.getAttribute('aria-pressed'))==='false'&&
     reads().slice(resumeReads).some(r=>r.paused===false),'host resume did not reach the original phone');
    const resumed=reads().slice(resumeReads).find(r=>r.paused===false);
    assert.equal(resumed.geoIndex,0);
    if(repeatedGeo){
     assert.equal(frozen.geoContext?.card,cardPosition);
     assert.deepEqual(resumed.geoContext,frozen.geoContext,'pausing the second visit must not change its phase fence');
    }
    assert.deepEqual(await observe(firstMode,0,0),first);
   };
   if(!repeatedGeo&&!geoCaptain){
    await restored(firstMode,0,0,first);
    await pauseVisit(true);
   }else if(visitNo>0){
    await pauseVisit(false);
    // Replay the first run's exact receipt while the second run is live.
    // These are direct test-controller RPCs, not extra application traffic.
    const initial=reads().find(r=>r.needsInit&&r.geoContext?.card===cardPosition);
    assert.ok(initial,'second visit did not expose a distinct initial phase tag');
    const beforeReplay=initial.geoContext;
    await replay(previousDelivery);
    await stale(previousDelivery);
    await restored(firstMode,0,0,first);
    const after=reads().findLast(r=>r.geoContext?.card===cardPosition&&r.geoIndex===0&&!r.needsInit);
    assert.ok(after,'no current phase fence after replay and reload');
    assert.deepEqual(after.geoContext,beforeReplay,'old request or reload changed the current phase fence');
    assert.equal(playerWrites().length,geoAnswers,'old request or reload changed the current run');
   }
   let preAnswer;
   for(const [index,mode] of modes.entries()){
    const ordinal=geoAnswers+index;
    assert.equal(playerWrites().length,ordinal);
    const before=await observe(mode,index);
    await publicScreen(roundTitle);
    if(mixedGeo&&index===1&&(!repeatedGeo||visitNo>0))await restored(mode,index,10,before);
    console.log(repeatedGeo?'QWIZ_TEST_GEO_ANSWER '+visitNo+' '+index:
     mixedGeo?'QWIZ_TEST_GEO_ANSWER '+index:'QWIZ_TEST_GEO_ANSWER');
    const line=await lines.next();
    assert.equal(line.done,false);
    const key=JSON.parse(line.value);
    const {answer}=mixedGeo?key:{answer:key};
    if(mixedGeo)assert.equal(key.mode,mode);
    if(repeatedGeo){
     assert.ok(fixture.regions.includes(key.region));
     assert.ok(!issuedRegions.has(key.region),'the second visit reused an already issued region despite available unseen ones');
     issuedRegions.add(key.region);
     if(mode==='locate')assert.equal(answer,key.region);
    }
    assert.equal(typeof answer,'string');
    preAnswer=seen.length;
    await submitGeoQuestion(panel,mode,answer,()=>playerWrites().length,ordinal);
    await wait(()=>playerWrites().length===ordinal+1,'geo answer did not reach Rust: '+mode);
    const write=playerWrites().at(-1);
    assert.equal(write.status,200,'geo answer status: '+mode);
    assert.equal(write.fenced,true);
    assert.equal(write.award,10,'correct geo answer points: '+mode);
    assert.equal(write.geoIndex,index+1);
    assert.equal(write.privateKeyExposed,false);
    if(repeatedGeo){
     assert.equal(write.geoContext?.room,fixture.room);
     assert.equal(write.geoContext?.card,cardPosition,'write must use current visit fence');
     assert.equal(write.geoContext?.index,index);
     if(seconds!==undefined)assert.equal(write.questionSeconds,seconds,'geo visit must use its own editor timing');
     if(index===0){
      assert.ok(!visitGenerations.has(write.geoContext.generation));
      visitGenerations.add(write.geoContext.generation);
     }else assert.equal(write.geoContext.generation,playerWrites().at(-2).geoContext.generation);
    }
    if(index+1<total)await panel.locator(mode==='locate'?'.geo-confirm-result.is-correct':'.geo-option-correct')
     .first().waitFor({state:'visible',timeout:4000});
   }
   geoAnswers+=total;
   previousDelivery=mapDelivery;
   await visible(screen,'.projection-round-results');
   await wait(()=>seen.slice(preAnswer).some(x=>x.role==='host'&&x.activity==='round_stats'),
    'host did not observe the map results');
   if(repeatedGeo||captainFirst){
    await panel.waitFor({state:'detached',timeout:6000});
    await wait(()=>seen.slice(preAnswer).some(x=>x.role==='projector'&&x.activity==='round_stats'&&x.roundCard===cardPosition&&
     x.roundMode==='russia_map'&&x.roundScore===total*10&&x.teamScore===expectedTeamAtStart+total*10),
    'projector did not see fresh aggregate results of the current map visit');
   }
   assert.match(await screen.locator('.projection-round-results').innerText(),/Личные результаты смотрите в игре на своём устройстве/);
   const playerResults=seen.length;
   if(!geoCaptain&&(!repeatedGeo||visitNo===visits.length-1)){
    await phone.reload({waitUntil:'domcontentloaded'});
    await wait(()=>seen.slice(playerResults).some(x=>x.role==='player'&&x.activity==='round_stats'),
     'phone did not return to map results after its accepted answer');
    assert.equal(seen.slice(playerResults).filter(x=>geoPlayer.has(x.method)).length,0,'settled phone must not retry a map answer');
   }
   const init=seen.slice(visitStart).filter(x=>x.method==='qwiz_geo_play'&&x.role==='player'&&x.args.p_answer===null);
   assert.equal(init.length,1,'fresh player map is initialized once per visit');
   assert.ok(reads().some(r=>r.needsInit&&seen.indexOf(r)>=visitStart&&seen.indexOf(r)<seen.indexOf(init[0])));
   if(repeatedGeo)assert.equal(init[0].geoContext?.card,cardPosition);
   // Do not skip round results. Existing room deadline reads must take all
   // three pages back to the next ordinary question without an extra command.
   await phase(host,'countdown');
   assert.equal(control('next'),beforeAuto);
   await submitOrdinary(visitNo+1+(captainFirst?1:0));
  }
  channel.close();
  assert.equal(playerWrites().length,geoAnswers);
  assert.ok(reads().every(r=>!r.privateKeyExposed));
  assert.ok(plays().every(x=>x.status===200&&x.fenced));
  assert.ok(!seen.some(x=>x.role==='projector'&&x.method.startsWith('qwiz_geo_')));
  assert.ok(!seen.some(x=>x.leakedGeo),'projector received private geography data in the room snapshot');
  assert.equal(seen.filter(x=>x.method==='org_next_join').length,1,'reload must not rejoin the player');
  const finalScore=10*(ordinaryQuestions.length+geoAnswers)+(captainFirst?27:0);
  if(!geoCaptain||captainFirst){
   await next('intermission');
   await visible(screen,'.projection-round-results');
   await next('finished');
   await visible(screen,'.projection-finale');
   assert.equal(await screen.locator('.projection-finale .finale-rank-score').first().textContent(),String(finalScore));
   assert.deepEqual(submissions().map(x=>x.args.p_payload.expected_question_index),ordinaryQuestions.map((_,i)=>i));
   assert.equal(new Set(submissions().map(x=>x.args.p_payload.expected_question_generation)).size,ordinaryQuestions.length);
  }
  if(geoCaptain&&!captainFirst){
   const delivery=mapDelivery;
   verifyPreviousMapDuringDuel=async()=>{
    // These two requests originate from the test bridge, not the player page.
    await replay(delivery);
    await stale(delivery);
   };
  }else await replay(mapDelivery);
  mapDelivery=null;
  assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>
   Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);
  if(repeatedGeo){
   assert.equal(visitGenerations.size,visits.length);
   assert.equal(issuedRegions.size,geoAnswers);
   console.log('PUBLIC_ANSWER_BROWSER_REPEAT_GEOGRAPHY visits='+visits.length+' role_pages=3 ordinary='+ordinaryQuestions.length+
    ' unique_regions='+issuedRegions.size+' visited_pause=1 individual_run_recovered=1 active_old_replay=1 old_fresh_id_stale=1 actual_map_posts='+geoAnswers+
    ' projector_map_rpc=0 geo_points='+10*geoAnswers+' final_score='+finalScore);
  }else if(captainFirst){
   assert.equal(finalScore,67);
   assert.equal(seen.filter(x=>x.method==='qwiz_prepare_room').length,1);
   assert.equal(control('start'),1);
   assert.equal(submissions().length,3);
   assert.equal(plays().length,2);
   assert.equal(seen.filter(x=>x.method==='qwiz_arcade_play').length,12);
   assert.equal(seen.filter(x=>x.method==='qwiz_vote_boost').length,2);
   console.log('PUBLIC_ANSWER_BROWSER_CAPTAIN_GEOGRAPHY original_pages=3 prepared=1 joined=1 start=1 ordinary=3 map_answers=1 map_init=1 projector_map_rpc=0 old_flip_denied=1 duel_flips=12 restored_tiles=2 votes=2 final_score='+finalScore);
  }else if(!geoCaptain){
   console.log((mixedGeo?'PUBLIC_ANSWER_BROWSER_MIXED_GEOGRAPHY':'PUBLIC_ANSWER_BROWSER_FULL_MAP')+' modes='+geoModes.join(',')+
    ' role_pages=3 saved_options_on_reload=1 paused_and_resumed=1 frozen_timer=1 actual_map_posts='+geoAnswers+
    ' server_replay=1 projector_map_rpc=0 geo_points='+10*geoAnswers+' final_score='+finalScore);
  }
 }
 // Both activities share the same room and three active page sessions.
 async function runDuel(){
  const next=async expected=>{
   const prior=control('next');
   await host.locator('#liveNext').click();
   await wait(()=>control('next')===prior+1,'host Next did not reach Rust');
   await phase(host,expected);
  };
  const submit=async(prompt,index,count)=>{
   const panel=phone.locator('#gameContent').filter({hasText:prompt});
   await panel.locator('[data-answer="'+index+'"]').click({timeout:14000});
   await wait(()=>submissions().length===count,'ordinary answer did not reach Rust');
   await phase(host,'result');
  };
  if(!geoCaptain||captainFirst)await submit('Pick an option',1,1);
  const duelStart=seen.length;
  await next('intermission');
  await visible(screen,'.projection-round-results');
  const beforeIntro=control('next');
  await next('intermission');
  await Promise.all([visible(phone,'#playerCountdown'),visible(screen,'#countdownNumber')]);
  await wait(()=>seen.slice(duelStart).some(x=>x.role==='projector'&&x.activity==='card_intro'),'captain rules missing on the projector');
  // Do not click Next here. The original pages' existing deadline read opens the duel.
  await phone.locator('#gameContent [data-arcade-tile]').first().waitFor({state:'visible',timeout:17000});
  assert.equal(control('next'),beforeIntro+1);
  await wait(()=>seen.some(x=>x.role==='projector'&&x.method==='qwiz_party_arcade_read'&&x.status===200),
   'projector did not load arcade state');
  assert.equal(await phone.locator('[data-arcade-tile]').count(),12);
  if(geoCaptain){
   assert.equal(await phone.locator('#gameContent .geo-game').count(),0);
   assert.equal(await screen.locator('.geo-projector').count(),0);
   if(!captainFirst)await verifyPreviousMapDuringDuel();
   assert.equal(await phone.locator('[data-arcade-tile].is-matched').count(),0);
  }
  assert.equal(await screen.locator('[data-arcade-tile]').count(),0);
  assert.equal(await host.locator('[data-arcade-tile]').count(),0);
  assert.ok(seen.filter(x=>x.method==='qwiz_party_arcade_read'&&x.role!=='player'&&x.status===200).every(x=>x.tiles===0));
  const pairChannel=createInterface({input:process.stdin});
  const channels=pairChannel[Symbol.asyncIterator]();
  console.log('QWIZ_TEST_PAIR_PLAN');
  const response=await channels.next();
  pairChannel.close();
  assert.equal(response.done,false);
  const pairs=JSON.parse(response.value);
  assert.equal(pairs.length,6);assert.equal(new Set(pairs.flat()).size,12);
  const flips=()=>seen.filter(x=>x.method==='qwiz_arcade_play'&&x.status===200);
  for(const [pairNo,pair] of pairs.entries()){
   for(const [i,tile] of pair.entries()){
    const button=phone.locator('#gameContent [data-arcade-tile="'+tile+'"]');
    if(geoCaptain&&pairNo===0&&i===0){
     await button.tap();
     await wait(()=>flips().length===1,'first touch must send exactly one flip');
    }else await button.click();
   }
   await wait(()=>flips().length===2*(pairNo+1)&&flips().at(-1).matched===true,'matching pair did not persist');
   if(pairNo===0){
    const readCount=()=>seen.filter(x=>x.method==='qwiz_party_arcade_read'&&x.role==='player'&&x.status===200).length;
    await phone.locator('[data-arcade-tile].is-matched').first().waitFor({state:'visible',timeout:5000});
    const oldSockets=subscriptions.filter(x=>x.role==='player').length;
    await phone.context().setOffline(true);
    await phone.evaluate(()=>window.__rustDropSocket());
    const prior=readCount();
    await phone.context().setOffline(false);
    await wait(()=>subscriptions.filter(x=>x.role==='player').length>oldSockets&&readCount()>prior,
     'phone did not reconnect and reread the captain board');
    assert.equal(await phone.locator('[data-arcade-tile].is-matched').count(),2);
    assert.equal(flips().length,2);
   }
  }
  await wait(()=>seen.some(x=>x.role==='projector'&&x.vote==='strategy'),'projector did not see the original strategy stage');
  await phone.locator('dialog[open] [data-boost-choice="support"]').click({timeout:14000});
  const beforeClose=await host.evaluate(()=>state.room.control_revision);
  await phone.locator('dialog[open] [data-boost-choice="headstart"]').click({timeout:12000});
  const votes=()=>seen.filter(x=>x.method==='qwiz_vote_boost'&&x.status===200);
  await wait(()=>votes().length===2,'two ballot stages not received');
  const voteWrite=seen.lastIndexOf(votes().at(-1));
  // The committed ballot changes the room revision. Let the existing
  // WebSocket-triggered host read update the original console before clicking.
  await wait(async()=>{
   const fresh=await host.evaluate(()=>state.room.control_revision);
   return fresh!==beforeClose&&seen.slice(voteWrite+1).some(x=>
    x.role==='host'&&x.method==='qwiz_party_state_read'&&x.status===200&&x.revision===fresh);
  },'host did not receive committed ballot revision');
  await next('countdown');
  const last=geoCaptain&&!captainFirst?2:1;
  if(captainFirst){
   const prompt=ordinaryQuestions[last].prompt;
   await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:14000});
   await phone.locator('#gameContent').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:14000});
   assert.equal(await phone.locator('#gameContent [data-arcade-tile],#gameContent .geo-game').count(),0);
   assert.equal(await screen.locator('.geo-projector,[data-arcade-tile]').count(),0);
   assert.deepEqual(votes().map(x=>x.args.p_choice),['support','headstart']);
   assert.equal(flips().length,12);
   assert.ok(!seen.some(x=>geoPlayer.has(x.method)));
   const oldFlip=flips()[0].args;
   verifyPreviousDuelDuringMap=async()=>{
    // Test driver only. A delayed flip cannot act on the map or add a bonus.
    const r=await fetch(new URL('/rest/v1/rpc/qwiz_arcade_play',upstream),{method:'POST',
     headers:{'content-type':'application/json',authorization:'Bearer '+fixture.player},
     body:JSON.stringify(oldFlip),redirect:'error',signal:AbortSignal.timeout(8000)});
    assert.equal(r.status,409);
    assert.equal((await r.json()).error,'round_closed');
   };
  }
  await submit(ordinaryQuestions[last].prompt,ordinaryQuestions[last].choice,last+1);
  if(captainFirst)return;
  await next('intermission');
  await visible(screen,'.projection-round-results');
  await next('finished');
  await visible(screen,'.projection-finale');
  const score=10*(ordinaryQuestions.length+(geoCaptain?1:0))+15+12;
  assert.equal(await screen.locator('.projection-finale .finale-rank-score').first().textContent(),String(score));
  assert.deepEqual(submissions().map(x=>x.args.p_payload.expected_question_index),ordinaryQuestions.map((_,i)=>i));
  assert.equal(new Set(submissions().map(x=>x.args.p_payload.expected_question_generation)).size,ordinaryQuestions.length);
  assert.deepEqual(votes().map(x=>x.args.p_choice),['support','headstart']);
  assert.equal(flips().length,12);
  assert.equal(seen.filter(x=>x.method==='org_next_join'&&x.status===200).length,1);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);
  if(geoCaptain){
   const count=method=>seen.filter(x=>x.method===method).length;
   assert.equal(count('qwiz_prepare_room'),1);
   assert.equal(count('org_next_join'),1);
   assert.equal(count('qwiz_submit_answer'),3);
   assert.equal(seen.filter(x=>x.method==='qwiz_party_control_checked'&&x.args.p_action==='start').length,1);
   assert.equal(count('qwiz_arcade_play'),12);
   assert.equal(count('qwiz_vote_boost'),2);
   assert.equal(count('qwiz_geo_play'),2,'one map initialization plus one confirmed answer');
   assert.ok(!seen.slice(duelStart).some(x=>geoPlayer.has(x.method)),'duel must not request the old map');
   assert.ok(!seen.some(x=>x.role==='projector'&&(x.leakedGeo||x.method.startsWith('qwiz_geo_'))));
   assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>
    Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
   console.log('PUBLIC_ANSWER_BROWSER_GEOGRAPHY_CAPTAIN original_pages=3 prepared=1 joined=1 start=1 ordinary=3 map_answers=1 map_init=1 projector_map_rpc=0 old_map_replay_during_duel=1 old_map_fresh_id_rejected=1 duel_flips=12 restored_tiles=2 votes=2 final_score='+score);
  }else console.log('PUBLIC_ANSWER_BROWSER_FULL_MIXED original_pages=3 start=1 automatic_captain_intro=1 reconnect=1 pairs=6 flips=12 votes=2 score=47 finale=1');
 }
 if(captainFirst)await runDuel();
 if(fixture.geography)await runGeography();
 if(fixture.mixed&&!captainFirst)await runDuel();
 if(secret){
  // These independent rejection probes are not UI requests and are never forwarded by the application.
  const negativeProbe=p_answer=>fetch(new URL('/rest/v1/rpc/qwiz_secret_code_submit',upstream),{method:'POST',headers:{authorization:'Bearer '+fixture.player,'content-type':'application/json'},body:JSON.stringify({p_room:fixture.room,p_answer}),redirect:'error',signal:AbortSignal.timeout(8000)});
  const marker=await playSecret({host,phone,screen,seen,control,submissions,phase,visible,wait,questions:ordinaryQuestions,subscriptions,negativeProbe});
  assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);console.log(marker);
 }
 if(noise){
  const marker=await playNoise({mode:noise,host,phone,other,screen,seen,control,submissions,phase,visible,wait,questions:ordinaryQuestions,subscriptions,frames});
  assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);console.log(marker);
 }
 if(roulette&&!rouletteTug){
  const marker=await playRoulette({host,phone,other,screen,seen,control,submissions,phase,visible,wait,questions:ordinaryQuestions,subscriptions,frames});
  assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);
  console.log(marker);
 }
 if(tug&&!rouletteTug){
  const marker=await playTug({host,phone,other,screen,seen,control,submissions,phase,visible,wait,questions:ordinaryQuestions,subscriptions,frames});
  assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);
  console.log(marker);
 }
 if(rouletteTug){
  const marker=await playRouletteTug({host,phone,other,third,screen,seen,control,submissions,phase,visible,wait,questions:ordinaryQuestions,subscriptions,frames});
  assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);
  console.log(marker);
 }
 if(realStudio){
  const marker=await playStudio({host,phone,screen,seen,phase,visible,wait,control,submissions,fixture});
  assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(bad,[]);assert.deepEqual(unexpected,[]);
  assert.ok(stubs.every(r=>r.method!=='qwiz_studio'));
  console.log(marker);
 }
 if(!editor){
 for(let round=0;round<32;round++){
  if(round===0){
   const choice=phone.locator('#gameContent [data-answer="1"]');
   await choice.waitFor({state:'visible',timeout:12000});
   await choice.click();
  }else if(round===31){
   const builder=phone.locator('#gameContent [data-assembly-builder]');
   await builder.waitFor({state:'visible',timeout:12000});
   await visible(screen,'.projection-option .projection-single-color');
   const colors=builder.locator('[data-assembly-color]');
   const slots=builder.locator('[data-assembly-slot]');
   const submit=phone.locator('#gameContent [data-submit-rich]');
   assert.equal(await colors.count(),3);
   assert.equal(await slots.count(),3);
   assert.equal(await submit.isDisabled(),true);
   assert.equal(await phone.locator('#assemblyVerdict').count(),0);
   assert.equal(await screen.locator('.projection-answer-reveal').count(),0);
   for(const [position,choice] of [1,2,0].entries()){
    await colors.nth(choice).dragTo(slots.nth(position));
    assert.equal(await slots.nth(position).getAttribute('data-value'),String(choice));
   }
   assert.equal(submissions().length,round);
   assert.equal(seen.filter(x=>x.method==='qwiz_my_question_result').length,0);
   await submit.click();
  }else if(round===30){
   const choices='#gameContent .rich-choices';
   await visible(phone,choices+' img[src="https://qwiz-test.invalid/flags/it.svg"]');
   await visible(screen,'.projection-option img[src="https://qwiz-test.invalid/flags/fr.svg"]');
   assert.equal(await phone.locator(choices+' [data-multi]').count(),4);
   assert.equal(await phone.locator(choices+' .flag-choice-label').count(),0);
   assert.equal(await screen.locator('.projection-option .flag-choice-label').count(),0);
   await phone.locator(choices+' [data-multi="2"]').check();
   await phone.locator(choices+' [data-multi="0"]').check();
   assert.equal(submissions().length,round);
   await phone.locator('#gameContent [data-submit-rich]').click();
  }else if(round===29){
   const choice=phone.locator('#gameContent [data-answer="2"]').filter({hasText:'15 февраля 1965'});
   await choice.waitFor({state:'visible',timeout:12000});
   assert.equal(await phone.locator('#gameContent .answer-sources').count(),0);
   assert.equal(await screen.locator('.projection-answer-reveal').count(),0);
   await choice.click();
  }else if(round===28){
   const outline='img[src="https://qwiz-test.invalid/flag-maps/outline-01.svg"]';
   const image='img[src="https://qwiz-test.invalid/flags/it.svg"]';
   for(const page of [phone,screen]){
    const map=page.locator(outline).first();
    await map.waitFor({state:'visible',timeout:12000});
    await wait(()=>map.evaluate(img=>img.complete&&img.naturalWidth>0),'country outline did not load');
    assert.equal(await page.locator('.flag-choice-label').count(),0);
   }
   await Promise.all([visible(phone,'#gameContent [data-answer="2"] '+image),visible(screen,image)]);
   await phone.locator('#gameContent [data-answer="2"]').click();
  }else if(round===27){
   const image='img[src="https://qwiz-test.invalid/flags/es.svg"]';
   const playerChoice=phone.locator('#gameContent [data-answer="2"]');
   const screenChoice=screen.locator('.projection-option').nth(2);
   for(const choice of [playerChoice,screenChoice]){
    await choice.locator(image).waitFor({state:'visible',timeout:12000});
    assert.equal(await choice.locator('.flag-choice-label').textContent(),'Португалия');
   }
   assert.equal(await screen.locator('.projection-answer-reveal').count(),0);
   await playerChoice.click();
  }else if(round===25||round===26){
   const pixel=round===26;
   const mode=pixel?'pixel':'crop', iso=pixel?'mk':'me';
   const image='img[src="https://qwiz-test.invalid/flags/'+iso+'.svg"]';
   const obscured='.flag-visual-frame.is-obscured[data-visual="'+mode+'"]';
   for (const page of [phone,screen]){
    const frame=page.locator(obscured).first();
    await frame.waitFor({state:'visible',timeout:12000});
    await wait(()=>frame.locator(image).evaluate(img=>img.complete&&img.naturalWidth>0),'fragment flag did not load');
    if(pixel){
     const canvas=frame.locator('canvas[data-ready="true"][data-pixels="48"]');
     await canvas.waitFor({state:'visible',timeout:12000});
     assert.deepEqual(await canvas.evaluate(c=>[c.width,c.height]),[480,260]);
    }else{
     assert.notEqual(await frame.evaluate(el=>getComputedStyle(el).clipPath),'none');
     assert.equal(await frame.evaluate(el=>el.style.getPropertyValue('--focus-zoom')),'3');
     assert.equal(await frame.locator('canvas').count(),0);
    }
   }
   await phone.locator('#gameContent [data-answer="2"]').filter({hasText:pixel?'Северная Македония':'Черногория'}).click();
  }else if(round===24){
   const obscured='.flag-visual-frame.is-obscured[data-visual="symbol"]';
   const image='img[src="https://qwiz-test.invalid/flags/al.svg"]';
   for (const page of [phone,screen]){
    const frame=page.locator(obscured).first();
    await frame.waitFor({state:'visible',timeout:12000});
    assert.equal(await frame.evaluate(el=>el.style.getPropertyValue('--focus-x')),'47%');
    assert.equal(await frame.evaluate(el=>el.style.getPropertyValue('--focus-y')),'54%');
    assert.equal(await frame.evaluate(el=>el.style.getPropertyValue('--focus-zoom')),'2.5');
    await wait(()=>frame.locator(image).evaluate(img=>img.complete&&img.naturalWidth>0),'symbol flag did not load');
    assert.equal(await page.locator('.flag-visual-frame.is-revealed').count(),0);
   }
   await phone.locator('#gameContent [data-answer="2"]').filter({hasText:'Албания'}).click();
  }else if(round===23){
   const choice='#gameContent [data-answer="2"]';
   const playerArt=phone.locator(choice+' .flag-stripe-art.vertical').first();
   const projectorArt=screen.locator('.projection-option').nth(2).locator('.flag-stripe-art.vertical').first();
   const colors=['rgb(0, 85, 164)','rgb(255, 255, 255)','rgb(239, 65, 53)'];
   for(const art of [playerArt,projectorArt]){
    await art.waitFor({state:'visible',timeout:12000});
    assert.deepEqual(await art.locator('span').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).backgroundColor)),colors);
   }
   for(const page of [phone,screen])assert.equal(await page.getByText('Первая скрытая подпись',{exact:true}).count(),0);
   await phone.locator(choice).click();
  }else if(round===22){
   const image='img[src="https://qwiz-test.invalid/flags/ro.svg"]';
   const imageChoice=phone.locator('#gameContent [data-answer="2"] '+image);
   await Promise.all([visible(phone,'#gameContent [data-answer="2"] '+image),visible(screen,image)]);
   await wait(()=>imageChoice.evaluate(img=>img.complete&&img.naturalWidth>0),'similar flag did not load');
   assert.equal(await phone.getByText('Чад',{exact:true}).count(),0);
   assert.equal(await screen.getByText('Чад',{exact:true}).count(),0);
   await phone.locator('#gameContent [data-answer="2"]').click();
  }else if(round===21){
   const image='img[src="https://qwiz-test.invalid/flags/fr.svg"]';
   await Promise.all([visible(phone,'#gameContent [data-answer="1"] '+image),visible(screen,image)]);
   assert.equal(await phone.getByText('Италия',{exact:true}).count(),0);
   assert.equal(await screen.getByText('Италия',{exact:true}).count(),0);
   await phone.locator('#gameContent [data-answer="1"]').click();
  }else if(round===20){
   const flag='img[src="https://qwiz-test.invalid/flag.svg"]';
   for(const page of [phone,screen]){
    const image=page.locator(flag).first();
    await image.waitFor({state:'visible',timeout:12000});
    await wait(()=>image.evaluate(img=>img.complete&&img.naturalWidth>0),'flag image did not load');
   }
   const choice=phone.locator('#gameContent [data-answer="1"]').filter({hasText:'Франция'});
   await choice.click();
  }else if(round===19){
   const still='img[src="https://qwiz-test.invalid/still.svg"]';
   await Promise.all([visible(phone,still),visible(screen,still)]);
   await wait(()=>seen.some(x=>x.method==='qwiz_cinema_ready'&&x.args.p_mode==='frame'&&x.status===200&&x.accepted),'projector did not report frame fallback');
   assert.equal(await phone.locator('video').count(),0);
   await phone.locator('#gameContent [data-answer="0"]').click();
  }else if(round===18){
   const spot=phone.locator('#richSpot');
   const image=spot.locator('img[src="https://qwiz-test.invalid/hotspot.svg"]');
   const publicImage=screen.locator('img[src="https://qwiz-test.invalid/hotspot.svg"]').first();
   await Promise.all([image.waitFor({state:'visible',timeout:12000}),publicImage.waitFor({state:'visible',timeout:12000})]);
   await wait(()=>image.evaluate(img=>img.complete&&img.naturalWidth>0),'hotspot image did not load');
   assert.equal(await screen.locator('.answer-hotspot').count(),0);
   await spot.click();
   await visible(phone,'#richMarker');
   assert.equal(seen.filter(x=>x.method==='qwiz_submit_answer').length,round);
   await phone.getByRole('button',{name:'Подтвердить точку →'}).click();
  }else if(round===17){
   for(const page of [phone,screen]){
    const clip=page.locator('audio[src="https://qwiz-test.invalid/clip.mp3"]').first();
    await clip.waitFor({state:'attached',timeout:12000});
    await clip.evaluate(audio=>{audio.preload='metadata';if(audio.readyState<1)audio.load();});
    await wait(()=>clip.evaluate(audio=>Number.isFinite(audio.duration)&&audio.duration>0),'audio metadata did not load');
   }
   await phone.locator('#gameContent [data-answer="0"]').click();
  }else if(round>=14){
   for(const page of [phone,screen]){
    const image=page.locator(`img[src="https://qwiz-test.invalid/${['image','portrait','map'][round-14]}.svg"]`).first();
    await image.waitFor({state:'visible',timeout:12000});
    await wait(()=>image.evaluate(img=>img.complete&&img.naturalWidth>0),'image did not load');
   }
   await phone.locator('#gameContent [data-answer="0"]').click();
  }else if(round===1){
   const first=phone.locator('#gameContent [data-multi="0"]');
   const last=phone.locator('#gameContent [data-multi="2"]');
   await first.waitFor({state:'visible',timeout:12000});
   await last.check();
   await first.check();
   assert.equal(submissions().length,1,'checking boxes must not submit');
   await phone.locator('#gameContent [data-submit-rich]').click();
  }else if(round===9){
   const date=phone.getByPlaceholder('Введите дату',{exact:true});
   await date.waitFor({state:'visible',timeout:12000});
   await date.fill('12 апреля 1961');
   assert.equal(submissions().length,round,'typing a date must not submit');
   await phone.locator('#gameContent [data-submit-rich]').click();
  }else if(round===7){
   const choices=phone.locator('#gameContent [data-answer]');
   // The preceding choice buttons can still be visible while the next
   // state crosses the socket. Wait for this question, not just any button.
   const vote=choices.filter({hasText:'География'});
   await vote.waitFor({state:'visible',timeout:12000});
   assert.equal(await choices.count(),3);
   await vote.click();
  }else if(round===6){
   const choices=phone.locator('#gameContent [data-answer]');
   await choices.filter({hasText:'Неверно'}).waitFor({state:'visible',timeout:12000});
   assert.equal(await choices.count(),2);
   assert.match(await choices.nth(0).textContent(),/Верно/);
   assert.match(await choices.nth(1).textContent(),/Неверно/);
   await choices.nth(1).click();
  }else if(round===5){
   const pairs=phone.locator('#gameContent select.rich-match');
   await pairs.first().waitFor({state:'visible',timeout:12000});
   assert.equal(await pairs.count(),3);
   assert.equal(await pairs.first().locator('option').count(),5);
   await pairs.nth(0).selectOption({label:'Франция'});
   await pairs.nth(1).selectOption({label:'Италия'});
   const button=phone.getByRole('button',{name:'Проверить соответствия →'});
   await button.click();
   assert.match(await phone.locator('#gameNotice').textContent(),/Заполните все соответствия/);
   assert.equal(seen.filter(x=>x.method==='qwiz_submit_answer').length,round);
   await pairs.nth(2).selectOption({label:'Португалия'});
   await button.click();
  }else if(round===4||round===12){
   const positions=phone.locator('#gameContent select.rich-order');
   await positions.first().waitFor({state:'visible',timeout:12000});
   assert.equal(await positions.count(),3);
   await positions.nth(0).selectOption({label:'Первое'});
   await positions.nth(1).selectOption({label:'Второе'});
   await positions.nth(2).selectOption({label:'Третье'});
   assert.equal(submissions().length,round,'selecting positions must not submit');
   await phone.getByRole('button',{name:'Отправить порядок →'}).click();
  }else{
   const input=phone.locator('#richTextAnswer');
   await input.waitFor({state:'visible',timeout:12000});
   if(round===10||round===11||round===13){
    assert.equal(await input.getAttribute('placeholder'),'Введите ответ');
    await input.fill(round===10?'СНОВИДЕНИЕ':round===11?'ПЯТЬ':'ROMA');
   }else if(round===2)await input.fill('  РОССИЙСКАЯ   ФЕДЕРАЦИЯ  ');
   else{
    assert.equal(await input.getAttribute('placeholder'),'Введите число');
    await input.fill(round===8?'-12,25':'1,30');
   }
   assert.equal(submissions().length,round,'typing must not submit');
   await phone.locator('#gameContent [data-submit-rich]').click();
  }
  await wait(()=>submissions().length===round+1,'answer did not reach Rust');
  await phase(host,'result');
  if(round===31){
   await phone.getByText('Ваш ответ правильный',{exact:true}).waitFor({state:'visible',timeout:12000});
   assert.equal(await phone.locator('#assemblyVerdict.is-correct').count(),1);
   for(const [page,container] of [[phone,'.player-answer'],[screen,'.projection-answer-reveal']]){
    const flag=page.locator(container+' .correct-flag-art .flag-stripe-art.vertical');
    await flag.waitFor({state:'visible',timeout:12000});
    assert.deepEqual(await flag.locator('span').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).backgroundColor)),
     ['rgb(0, 85, 164)','rgb(255, 255, 255)','rgb(239, 65, 53)']);
   }
  }
  if(round===30){
   await visible(screen,'.projection-answer-text');
   assert.equal(await screen.locator('.projection-answer-text').textContent(),'Италия · Франция');
  }
  if(round===29){
   const link=phone.locator('.player-answer .answer-sources a').first();
   await link.waitFor({state:'visible',timeout:12000});
   assert.equal(await link.getAttribute('href'),'https://www.canada.ca/en/canadian-heritage/services/flag-canada-history.html');
   await visible(screen,'.projection-answer-text');
   assert.equal(await screen.locator('.projection-answer-text').textContent(),'15 февраля 1965');
   assert.equal(await screen.locator('.projection-answer-explanation').textContent(),'15 февраля 1965 года.');
  }
  if(round===28){
   await visible(screen,'.projection-answer-reveal img[src="https://qwiz-test.invalid/flags/it.svg"]');
   assert.equal(await screen.locator('.projection-answer-explanation').textContent(),'На карте показан обобщённый контур Италии.');
  }
  if(round===27){
   await visible(screen,'.projection-answer-reveal img[src="https://qwiz-test.invalid/flags/es.svg"]');
   assert.equal(await screen.locator('.projection-answer-explanation').textContent(),'Это флаг Испании, а не Португалии.');
  }
  if(round===25||round===26){
   const mode=round===26?'pixel':'crop';
   const revealed='.flag-visual-frame.is-revealed[data-visual="'+mode+'"]';
   for(const page of [phone,screen]){
    await visible(page,revealed);
    assert.equal(await page.locator(revealed+' canvas').count(),0);
    assert.equal(await page.locator(revealed+' img').first().evaluate(img=>getComputedStyle(img).filter),'none');
   }
  }
  if(round===24){
   await Promise.all([visible(phone,'.flag-visual-frame.is-revealed[data-visual="symbol"]'),visible(screen,'.flag-visual-frame.is-revealed[data-visual="symbol"]')]);
   assert.equal(await screen.locator('.projection-answer-text').textContent(),'Албания');
  }
  if(round===23){
   const art=screen.locator('.projection-answer-reveal .correct-flag-art .flag-stripe-art.vertical').first();
   await art.waitFor({state:'visible',timeout:12000});
   assert.deepEqual(await art.locator('span').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).backgroundColor)),
    ['rgb(0, 85, 164)','rgb(255, 255, 255)','rgb(239, 65, 53)']);
  }
  if(round===22){
   await visible(screen,'.projection-answer-reveal img[src="https://qwiz-test.invalid/flags/ro.svg"]');
  }
  if(round===21){
   await visible(screen,'.projection-answer-reveal img[src="https://qwiz-test.invalid/flags/fr.svg"]');
  }
  if(round===20){
   await visible(screen,'.projection-answer-text');
   assert.equal(await screen.locator('.projection-answer-text').textContent(),'Франция');
  }
  if(round===18){
   await visible(screen,'.answer-hotspot');
   assert.equal(await screen.locator('.answer-hotspot').getAttribute('data-x'),'50');
   assert.equal(await screen.locator('.answer-hotspot').getAttribute('data-y'),'50');
  }
  if(round===7){
   await visible(screen,'.projection-answer-text');
   assert.equal(await screen.locator('.projection-answer-text').textContent(),'Голосование завершено');
   assert.equal(await screen.locator('.projection-answer-letter').count(),0);
  }
  const prior=control('next');
  await host.locator('#liveNext').click();
  await wait(()=>control('next')===prior+1,'host Next did not reach Rust');
  await Promise.all([phase(host,'intermission'),visible(screen,'.projection-round-results')]);
  assert.equal(await screen.locator('.projection-round-results .team-matrix-score').first().textContent(),round===7?'0':'10');
  assert.equal(await screen.getByText('Контрольный игрок',{exact:true}).count(),0);
  let phoneBefore=0,framesBefore=0;
  if(round===0){
   phoneBefore=subscriptions.filter(x=>x.role==='player').length;
   framesBefore=frames.length;
   await phone.context().setOffline(true);
   await phone.evaluate(()=>window.__rustDropSocket());
   assert.equal(await phone.evaluate(()=>navigator.onLine),false);
  }
  await host.locator('#liveNext').click();
  await wait(()=>control('next')===prior+2,'host did not close the round standings');
  if(round===0){
   await Promise.all([phase(host,'countdown'),visible(screen,'#countdownNumber')]);
   assert.equal(submissions().length,1);
   await phone.context().setOffline(false);
   await wait(()=>subscriptions.filter(x=>x.role==='player').length>phoneBefore,'phone did not reconnect to Rust WebSocket');
   const newest=subscriptions.filter(x=>x.role==='player').at(-1);
   assert.ok(newest.after>0,'phone did not resume its acknowledged cursor');
   await wait(()=>frames.slice(framesBefore).some(x=>x.role==='player'&&x.events?.some(e=>e.seq>newest.after)),'phone did not replay the missed phase');
  }
 }
 await phase(host,'finished');
 await visible(screen,'.projection-finale');
 assert.equal(await screen.locator('.projection-finale .finale-rank-score').first().textContent(),'310');
 assert.deepEqual(submissions().map(a=>a.args.p_payload.expected_question_index),[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31]);
 assert.deepEqual(submissions()[1].args.p_payload.indices,[0,2]);
 assert.equal(submissions()[1].args.p_payload.index,undefined);
 assert.equal(submissions()[2].args.p_payload.text,'РОССИЙСКАЯ   ФЕДЕРАЦИЯ');
 assert.equal(submissions()[3].args.p_payload.text,'1,30');
 assert.deepEqual(submissions()[4].args.p_payload.items,['Первое','Второе','Третье']);
 assert.deepEqual(submissions()[5].args.p_payload.items,['Франция','Италия','Португалия']);
 assert.equal(submissions()[6].args.p_payload.index,1);
 assert.equal(submissions()[7].args.p_payload.index,1);
 assert.equal(submissions()[8].args.p_payload.text,'-12,25');
 assert.equal(submissions()[9].args.p_payload.text,'12 апреля 1961');
 assert.equal(submissions()[10].args.p_payload.text,'СНОВИДЕНИЕ');
 assert.equal(submissions()[11].args.p_payload.text,'ПЯТЬ');
 assert.deepEqual(submissions()[12].args.p_payload.items,['Первое','Второе','Третье']);
 assert.equal(submissions()[13].args.p_payload.text,'ROMA');
 assert.equal(submissions()[14].args.p_payload.index,0);
 assert.equal(submissions()[15].args.p_payload.index,0);
 assert.equal(submissions()[16].args.p_payload.index,0);
 assert.equal(submissions()[17].args.p_payload.index,0);
 assert.ok(Math.abs(submissions()[18].args.p_payload.x-50)<1);
 assert.ok(Math.abs(submissions()[18].args.p_payload.y-50)<1);
 assert.equal(submissions()[19].args.p_payload.index,0);
 assert.equal(submissions()[20].args.p_payload.index,1);
 assert.equal(submissions()[21].args.p_payload.index,1);
 assert.equal(submissions()[22].args.p_payload.index,2);
 assert.equal(submissions()[23].args.p_payload.index,2);
 assert.equal(submissions()[24].args.p_payload.index,2);
 assert.equal(submissions()[25].args.p_payload.index,2);
 assert.equal(submissions()[26].args.p_payload.index,2);
 assert.equal(submissions()[27].args.p_payload.index,2);
 assert.equal(submissions()[28].args.p_payload.index,2);
 assert.equal(submissions()[29].args.p_payload.index,2);
 assert.deepEqual(submissions()[30].args.p_payload.indices,[0,2]);
 assert.deepEqual(submissions()[31].args.p_payload.items,['#0055a4','#ffffff','#ef4135']);
 const verdicts=seen.filter(x=>x.method==='qwiz_my_question_result');
 assert.deepEqual(verdicts.map(v=>[v.status,v.authorized,v.args]),[[200,true,{p_room:fixture.room,p_index:31}]]);
 assert.equal(seen.filter(x=>x.method==='qwiz_submit_answer').length,32);
 assert.equal(new Set(submissions().map(a=>a.args.p_payload.expected_question_generation)).size,32);
 assert.equal(seen.filter(x=>x.method==='org_next_join').length,1);
 assert.equal(control('next'),64);
 assert.ok(seen.some(x=>x.method==='qwiz_party_projection_read'&&x.authorized===false));
 assert.ok((await phone.evaluate(()=>document.documentElement.scrollWidth))<=392);
 assert.deepEqual(errors,[]);
 assert.deepEqual(external,[]);
 assert.deepEqual(bad,[]);
 assert.deepEqual(unexpected,[]);
 assert.ok(frames.every(x=>typeof x.next==='number'&&x.events.every(e=>
   Object.keys(e).sort().join(',')==='kind,seq,source'&&e.kind==='state_changed')));
 console.log('PUBLIC_ANSWER_REALTIME_PAGES native_host=1 native_player=1 ticket_projector=1 outsider_denied=1 true_socket_reconnect=1 replay_cursor=1 no_duplicate_answer=1');
 console.log('PUBLIC_ANSWER_BROWSER_MULTI original_checkboxes=2 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_TEXT original_input=1 one_post=1 normalized_alias=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_NUMBER original_input=1 decimal_comma=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_ORDER original_selects=3 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_MATCH original_selects=3 incomplete_not_submitted=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_BOOLEAN original_buttons=2 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_POLL original_buttons=3 one_post=1 round_score=0');
 console.log('PUBLIC_ANSWER_BROWSER_ESTIMATE original_input=1 signed_decimal_comma=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_DATE original_input=1 authored_text_date=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_RIDDLE original_input=1 normalized_alias=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_PUZZLE original_input=1 normalized_alias=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_SEQUENCE original_selects=3 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_BLITZ original_input=1 normalized_alias=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_IMAGE original_image=1 projector_image=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_PORTRAIT original_image=1 projector_image=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_MAP original_image=1 projector_image=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_AUDIO player_metadata=1 projector_metadata=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_HOTSPOT original_image=1 original_marker=1 projector_reveal=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_VIDEO player_still=1 projector_fallback=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG original_flag=1 projector_flag=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_PICKER original_options=1 labels_hidden=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_SIMILAR original_options=1 labels_hidden=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_COLORS stripes=1 labels_hidden=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_SYMBOL original_crop=1 full_flag_reveal=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_FRAGMENT crop=1 pixel_canvas=1 full_flag_reveal=1 one_post_each=1 score_each=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_ERROR label_visible=1 explanation_at_reveal=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_GEO original_outline=1 original_options=1 labels_hidden=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_HISTORY original_options=1 source_at_reveal=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_MULTI original_checkboxes=4 labels_hidden=1 one_post=1 round_score=10');
 console.log('PUBLIC_ANSWER_BROWSER_FLAG_ASSEMBLY original_drag_drop=3 one_post=1 one_existing_verdict_read=1 flag_reveal=2 round_score=10');
 console.log('PUBLIC_ANSWER_FULL_PAGES host=1 player=1 projector=1 original_html=1 rounds=32 distinct_generations=1 scored_rounds=31 poll_score=0 final_score=310 answers=32 host_next=64 external_requests=0');
 }
}catch(error){
 const ui={};
 for(const [role,page] of Object.entries(rolePages||{})){
  ui[role]=await page.evaluate(()=>Object.fromEntries(['connText','liveMessage','launchMessage','livePhase','gameNotice','joinNotice','projectionStatus','activeRoomCode'].map(id=>[id,document.getElementById(id)?.textContent?.trim().slice(0,200)]))).catch(()=>null);
 }
 console.error(JSON.stringify({ui,errors,unexpected,external,bad,stubs:stubs.slice(-20),recent:seen.slice(-24).map(x=>[x.method,x.status,x.phase]),subscriptions,frames:frames.slice(-15).map(x=>[x.role,x.next,x.events?.length])}));
 throw error;
}finally{
 await browser?.close();
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
