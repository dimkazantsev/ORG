import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createReadStream, readFileSync, readdirSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright';
import {parseProcStat, parseTiers, percentile, summarizeSamples} from './metrics.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url)).replace(/[\\/]$/,'');
const CODE='ABCDEF12';
const mediaHost='https://qwiz-profile.invalid/';
const media={video:readFileSync(resolve(root,'next/media/cinema/clip-03.webm')),
 frame:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#7051ab"/></svg>')};
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.woff2':'font/woff2','.ogg':'audio/ogg','.mp3':'audio/mpeg','.json':'application/json'};
const room={code:CODE,room_id:'00000000-0000-4000-8000-000000000081',title:'Изолированный тест нагрузки',
 phase:'question',index:0,total:2,duration:300,_transition:{action:'none'},
 question:{kind:'single',prompt:'Выберите верный ответ',options:['А','Б','В','Г']},eligible:true,
 teams:[{id:'team',name:'Команда',score:0}],public_stats:{teams:[],players:[]}};
const sdk=`window.supabase={createClient:()=>({
 auth:{getSession:async()=>({data:{session:null},error:null}),onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}},
 rpc:async(name,args)=>fetch('/__profile_rpc',{method:'POST',headers:{'Content-Type':'application/json'},
 body:JSON.stringify({id:window.__profileId??null,name,args})}).then(r=>r.json()),
 channel:name=>({topic:'realtime:'+name,on(){return this},subscribe(cb){if(cb)cb('SUBSCRIBED');return this}}),removeChannel(){}})};`;
const read=get=>execFileSync('getconf',[get],{encoding:'utf8'}).trim();
const pageSize=Number(read('PAGESIZE')),ticks=Number(read('CLK_TCK'));
const profiles=parseTiers(process.env.QWIZ_PROFILE_TIERS);
const executablePath=process.env.QWIZ_CHROMIUM_EXECUTABLE||undefined;

function readProcessTree(rootPid,renderers){
 const found=[];
 for(const name of readdirSync('/proc')){
  if(!/^\d+$/.test(name))continue;
  try{const stat=parseProcStat(readFileSync('/proc/'+name+'/stat','utf8'),pageSize);if(stat)found.push(stat);}
  catch(error){if(!['ENOENT','ESRCH','EACCES'].includes(error.code))throw error;}
 }
 const descendants=new Set([rootPid]);
 for(let changed=true;changed;){
  changed=false;
  for(const p of found)if(descendants.has(p.ppid)&&!descendants.has(p.pid)){descendants.add(p.pid);changed=true;}
 }
 return found.filter(p=>descendants.has(p.pid)).map(p=>({...p,renderer:renderers.has(p.pid)}));
}

async function stageServer(n){
 const state={answers:new Set(),ends:new Date(Date.now()+300000).toISOString(),reads:0,duplicates:0,submissions:0,peakInFlight:0,inFlight:0};
 const snapshot=(id)=>{
  const finished=state.answers.size===n;
  const team={...room.teams[0],score:state.answers.size*10};
  return {...room,phase:finished?'result':'question',ends_at:state.ends,server_now:new Date().toISOString(),
   teams:[team],has_answer:state.answers.has(id),...(Number.isInteger(id)?{me:{id:'fixture-'+id,team_id:team.id}}:{})};
 };
 const server=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname==='/__profile_rpc'&&req.method==='POST'){
    let data='';
    for await(const chunk of req){data+=chunk;if(data.length>16384)throw Error('Oversized fixture RPC');}
    const {id,name,args}=JSON.parse(data);
    let result=null;
    if(name==='org_next_answer'){
     state.submissions++;
     state.peakInFlight=Math.max(state.peakInFlight,++state.inFlight);
     await sleep(75); // Allows independent synthetic requests to overlap predictably; not database latency.
     state.inFlight--;
     if(!Number.isInteger(id)||id<0||id>=n||args?.p_choice!==0||args?.p_room!==room.room_id)throw Error('Invalid fixture answer');
     if(state.answers.has(id)){state.duplicates++;result={accepted:false};}
     else{state.answers.add(id);result={accepted:true};}
    }else if(name==='qwiz_party_state_read'){state.reads++;result=snapshot(id);}
    else if(name==='qwiz_party_projection_read'||name==='qwiz_party_projection'){result=snapshot(null);}
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:result,error:null}));return;
   }
   assert.equal(req.method,'GET');
   const decoded=decodeURIComponent(url.pathname);
   if(!decoded.startsWith('/next/')||decoded.split('/').some(part=>part.startsWith('.')))throw Error('Outside public fixture assets');
   let path=resolve(root,'.'+decoded);
   if(path!==resolve(root,'next')&&!path.startsWith(resolve(root,'next')+sep))throw Error('Asset outside checkout');
   if(path.endsWith(sep+'next'))path=resolve(path,'index.html');
   if(!statSync(path).isFile())throw Error('Not a file');
   res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream'});
   createReadStream(path).pipe(res);
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise((complete,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',complete);});
 const addr=server.address();
 return {server,origin:'http://127.0.0.1:'+addr.port,state,snapshot};
}
async function metrics(page,context){
 const session=await context.newCDPSession(page);
 await session.send('Performance.enable');
 return {session,read:async()=>{
  const rows=(await session.send('Performance.getMetrics')).metrics;
  const fields=Object.fromEntries(rows.map(r=>[r.name,r.value]));
  return {js_heap_used_bytes:fields.JSHeapUsedSize,script_duration_s:fields.ScriptDuration,dom_nodes:fields.Nodes};
 }};
}
function roleMediaStats(network,role){
 const items=network.filter(row=>row.role===role);
 return {requests:items.length,bytes_served:items.reduce((acc,row)=>acc+row.bytes,0),
  video_requests:items.filter(row=>row.kind==='video').length,frame_requests:items.filter(row=>row.kind==='frame').length};
}
async function profile(n){
 const {server,origin,state,snapshot}=await stageServer(n);
 let browserServer,sampler;
 try{
  browserServer=await chromium.launchServer({executablePath,headless:true,args:['--mute-audio','--autoplay-policy=no-user-gesture-required','--renderer-process-limit=20']});
  const browser=await chromium.connect(browserServer.wsEndpoint());
  const phones=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const projector=await browser.newContext({serviceWorkers:'block',viewport:{width:1280,height:720}});
  const roles=[[phones,'phone'],[projector,'projector']];
  const network=[],errors=[],samples=[];
  for(const [context,role] of roles){
   await context.route('**/*',async r=>{
    const url=r.request().url();
    if(url===origin||url.startsWith(origin+'/'))return r.continue();
    if(url==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'){
     return r.fulfill({contentType:'application/javascript',body:sdk});
    }
    if(url===mediaHost+'clip.webm'||url===mediaHost+'frame.svg'){
     const video=url.endsWith('.webm'),body=video?media.video:media.frame;
     network.push({role,kind:video?'video':'frame',bytes:body.length});
     return r.fulfill({headers:{'Content-Length':String(body.length),'Cache-Control':'no-store'},
       contentType:video?'video/webm':'image/svg+xml',body});
    }
    return r.abort();
   });
   context.on('page',p=>{p.on('pageerror',e=>errors.push({role,message:e.message}));p.on('crash',()=>errors.push({role,message:'page crashed'}));});
  }
  const system=await browser.newBrowserCDPSession();
  const capture=async()=>{
   const {processInfo}=await system.send('SystemInfo.getProcessInfo');
   const renderers=new Set(processInfo.filter(p=>p.type==='renderer').map(p=>p.id));
   samples.push({atMs:performance.now(),processes:readProcessTree(browserServer.process().pid,renderers)});
  };
  let sampling,samplingError;
  await capture();
  sampler=setInterval(()=>{
   if(sampling)return;
   sampling=capture().catch(error=>{samplingError=error;}).finally(()=>{sampling=null;});
  },125);
  const pages=[];
  for(let i=0;i<n;i+=5){
   const batch=await Promise.all(Array.from({length:Math.min(5,n-i)},async(_,k)=>{
    const id=i+k,page=await phones.newPage();
    await page.goto(origin+'/next/',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>Boolean(ctx.client));
    await page.evaluate(([s,id])=>{
     window.__profileId=id;ctx.roomCode=s.code;ctx.room=s;showScreen('game');renderGame();
    },[snapshot(id),id]);
    return page;
   }));
   pages.push(...batch);
  }
  const screen=await projector.newPage();
  await screen.goto(origin+'/next/presenter.html?room='+CODE,{waitUntil:'domcontentloaded'});
  await screen.waitForFunction(()=>Boolean(ctx.client&&ctx.last));
  await Promise.all(pages.map(p=>p.evaluate(()=>refreshRoom(false))));
  const latency=await Promise.all(pages.map(p=>p.evaluate(async()=>{
   const start=performance.now();await submitAnswer(0);
   return {ack:!!ctx.room?.has_answer,elapsedMs:performance.now()-start};
  })));
  await Promise.all(pages.map(p=>p.evaluate(()=>refreshRoom(false))));
  assert.equal(state.answers.size,n,'Fixture acceptance count');
  assert.equal(state.submissions,n,'Exactly one browser submission per phone');
  assert.equal(state.duplicates,0);
  if(n>1)assert(state.peakInFlight>1,'HTTP fixture did not receive overlapping answers');
  assert(latency.every(x=>x.ack),'Not all browser clients observed answer acknowledgment');
  assert((await Promise.all(pages.map(p=>p.evaluate(()=>ctx.room?.phase)))).every(x=>x==='result'),'Client result phase missing');
  const phoneMetric=await metrics(pages[0],phones),projectorMetric=await metrics(screen,projector);
  const before=[await phoneMetric.read(),await projectorMetric.read()];
  const clipScene={...snapshot(null),index:1,phase:'question',has_answer:false,
   question:{kind:'video',prompt:'Фрагмент для теста',options:['А','Б'],media_url:mediaHost+'clip.webm',illustration_url:mediaHost+'frame.svg'}};
  await Promise.all(pages.map((p,id)=>p.evaluate(([s,id])=>{
   ctx.room={...s,me:{id:'fixture-'+id,team_id:'team'}};renderGame();
  },[clipScene,id])));
  await screen.evaluate(s=>render(s),clipScene);
  await screen.waitForFunction(()=>{const v=document.querySelector('#projectionMain video');return v&&v.currentTime>0.2;});
  await Promise.all(pages.map(p=>p.waitForFunction(()=>{const e=document.querySelector('#gameContent .qwiz-cinema-fallback img');return e?.complete&&e.naturalWidth>0;})));
  await sleep(1000);
  const video=await screen.evaluate(()=>{
   const v=document.querySelector('#projectionMain video'),q=v.getVideoPlaybackQuality();
   return {playing_at_s:+v.currentTime.toFixed(3),width:v.videoWidth,height:v.videoHeight,total_frames:q.totalVideoFrames,dropped_frames:q.droppedVideoFrames};
  });
  const after=[await phoneMetric.read(),await projectorMetric.read()];
  const phoneMedia=roleMediaStats(network,'phone'),projectorMedia=roleMediaStats(network,'projector');
  assert.equal(phoneMedia.video_requests,0,'A phone fetched projector-only video');
  assert(phoneMedia.frame_requests>=1,'No participant frame requested');
  assert(projectorMedia.video_requests>=1&&video.total_frames>0,'Projector did not fetch and decode the fixture video');
  assert.deepEqual(errors,[],'Unhandled browser errors/crashes');
  clearInterval(sampler);sampler=null;
  await sampling;
  if(samplingError)throw samplingError;
  await capture();
  const browserMetrics=summarizeSamples(samples,ticks);
  assert(browserMetrics.sampled_peak_renderer_rss_bytes>0&&browserMetrics.samples>=2,'Renderer CPU/RAM not sampled: '+JSON.stringify(browserMetrics));
  const sampleRole=(i)=>({
   ...after[i], media_window_script_delta_ms:+((after[i].script_duration_s-before[i].script_duration_s)*1000).toFixed(2)});
  return {scope:'local chromium clients + simulated HTTP RPC; no real Supabase',browser:browser.version(),players:n,
   answers:state.answers.size,duplicates:state.duplicates,fixture_score:state.answers.size*10,result_phase:true,
   concurrent_rpc_peak:state.peakInFlight,room_snapshot_reads:state.reads,
   synthetic_ui_ack_p50_ms:+percentile(latency.map(x=>x.elapsedMs),.50).toFixed(2),
   synthetic_ui_ack_p95_ms:+percentile(latency.map(x=>x.elapsedMs),.95).toFixed(2),
   synthetic_ui_ack_p99_ms:+percentile(latency.map(x=>x.elapsedMs),.99).toFixed(2),
   browser_tree:browserMetrics,sampled_phone_tab:sampleRole(0),projector_tab:sampleRole(1),
   media:{phone:phoneMedia,projector:projectorMedia,decoded_projector_video:video}};
 }finally{
  if(sampler)clearInterval(sampler);
  try{if(browserServer)await browserServer.close();}
  finally{await new Promise(resolveClose=>server.close(resolveClose));}
 }
}
for(const n of profiles)console.log(JSON.stringify(await profile(n)));
