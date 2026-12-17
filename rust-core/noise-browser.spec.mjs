import {publicGeoFixture} from './public-geo-fixture.mjs';
import {test,expect} from '@playwright/test';
import {readFile,writeFile,unlink} from 'node:fs/promises';

const origin='http://127.0.0.1:8080';
const wasmPath='/rust-core/target/wasm32-unknown-unknown/release/qwiz_core.wasm';

test('Real Rust clock, capture and audio worklet run with consent and server-owned results',async({page})=>{
 test.setTimeout(45000);
 const errors=[],external=[];
 // AudioWorklet module requests may bypass page.route interception.
 // Serve the real source plus diagnostic probes as a static local file.
 const probePath='/rust-core/target/noise-worklet-qa.js';
 const probeFile=new URL('./target/noise-worklet-qa.js',import.meta.url);
 const realSource=await readFile(new URL('../next/noise-meter-worklet.js',import.meta.url),'utf8');
 await writeFile(probeFile,realSource+`
const nativeProcess=QwizQuietPower.prototype.processRust;
const originalProcess=QwizQuietPower.prototype.process;
QwizQuietPower.prototype.process=function(inputs){
 if(!this.__qaFirst){this.__qaFirst=true;this.port.postMessage({qaProcess:true,native:!!this.rust,wasmType:typeof WebAssembly,capacity:this.capacity});}
 return originalProcess.call(this,inputs);
};
QwizQuietPower.prototype.processRust=function(input){
 const result=nativeProcess.call(this,input);
 if(input?.length&&!this.__qaNativeSeen){this.__qaNativeSeen=true;this.port.postMessage({qaNative:true});}
 return result;
};
`);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin){external.push(url.origin);return route.abort();}
  if(url.pathname==='/next/rust-noise-fixture.html')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><main id="gameContent"></main>'});
  return route.continue();
 });
 try{
 await page.goto(origin+'/next/rust-noise-fixture.html');
 for(const name of ['stage.js','noise-score.js','noise-capture.js','noise-mic.js','noise-round.js'])await page.addScriptTag({url:origin+'/next/'+name});
 await page.evaluate(async ({wasmPath,probePath})=>{
  const response=await fetch(wasmPath);
  if(!response.ok)throw Error('Missing CI-built WASM');
  const module=await WebAssembly.compile(await response.arrayBuffer());
  window.QwizRustClient={enabled:true,noiseModule:module};
  const f=window.fixture={micCalls:0,clockCalls:0,accepted:0,workletCalls:0,tracks:[],submits:[],clockNative:false,captureNative:false,micStates:[],nodes:[],process:null,processorErrors:0,meterMessages:0};
  const score=QwizNoiseScore,capture=QwizNoiseCapture;
  window.QwizNoiseScore={...score,createClock(...args){
   const clock=score.createClock(...args);f.clockNative=clock.rustModule===module;
   return {...clock,phaseAt(now){f.clockCalls++;return clock.phaseAt(now);}};
  }};
  window.QwizNoiseCapture={...capture,create(...args){
   const c=capture.create(...args);f.captureNative=c.rustModule===module;
   return {...c,add(...a){const result=c.add(...a);if(result)f.accepted++;return result;}};
  }};
  const mic=QwizNoiseMic;
  window.QwizNoiseMic={...mic,create(opts){
   return mic.create({...opts,moduleUrl:new URL(probePath,location.href).href,onState(state){f.micStates.push(state);opts.onState?.(state);}});
  }};
  const OriginalNode=AudioWorkletNode;
  window.AudioWorkletNode=class extends OriginalNode{
   constructor(...args){
    const attempt={module:args[2]?.processorOptions?.rustModule instanceof WebAssembly.Module,ok:false};
    f.nodes.push(attempt);
    try{super(...args);attempt.ok=true;}catch(error){attempt.error=String(error);throw error;}
    this.addEventListener('processorerror',()=>f.processorErrors++);
    this.port.addEventListener('message',e=>{
     if(e.data?.qaNative)f.workletCalls++;
     if(e.data?.qaProcess)f.process=e.data;
     if(Number.isFinite(e.data?.power))f.meterMessages++;
    });this.port.start();
   }
  };
  // Synthetic media source only. The actual consent, AudioWorklet,
  // sample callback, Rust calculation and cleanup remain unmodified.
  navigator.mediaDevices.getUserMedia=async opts=>{
   f.micCalls++;if(opts.video!==false)throw Error('Unexpected video');
   const ctx=new AudioContext(),osc=ctx.createOscillator(),gain=ctx.createGain(),out=ctx.createMediaStreamDestination();
   f.ctx=ctx;gain.gain.value=.025;osc.connect(gain);gain.connect(out);osc.start();await ctx.resume();
   f.tracks=out.stream.getTracks();return out.stream;
  };
  const start=Date.now()-11000,teams=[{id:'a',name:'A'},{id:'b',name:'B'}];
  const client={rpc:async(method,args)=>{
   if(method==='qwiz_noise_snapshot'){
    const rating=Date.now()>=start+35000?[{...teams[0],score:79,valid:1,total:1},{...teams[1],score:0,valid:1,total:1}]:null;
    return {data:{now:new Date().toISOString(),attempt:'rust-fixture',start:new Date(start).toISOString(),mode:'devices',seconds:10,settle_ms:5000,teams,paused:false,cancelled:false,rating}};
   }
   if(method==='qwiz_noise_submit'){f.submits.push(args);return {data:true};}
   throw Error('Unexpected RPC '+method);
  }};
  QwizNoiseRound.mount('player',document.querySelector('#gameContent'),{code:'RUSTTEST',phase:'intermission',activity:{settings:{arcade_mode:'noise',_noise_attempt:'rust-fixture'}},me:{team_id:'a'}},client);
 },{wasmPath,probePath});
  await expect(page.locator('[data-noise-allow]')).toBeVisible();
  expect(await page.evaluate(()=>({calls:fixture.micCalls,clock:fixture.clockNative,capture:fixture.captureNative}))).toEqual({calls:0,clock:true,capture:true});
  await page.locator('[data-noise-allow]').click();
  try{
   await expect.poll(()=>page.evaluate(()=>fixture.workletCalls),{timeout:6000}).toBe(1);
  }finally{
   console.log(JSON.stringify({rustNoiseWorkletDiagnostic:await page.evaluate(()=>({
    micCalls:fixture.micCalls,states:fixture.micStates,nodes:fixture.nodes,process:fixture.process,
    processorErrors:fixture.processorErrors,meterMessages:fixture.meterMessages,workletCalls:fixture.workletCalls,
    phase:document.querySelector('.noise-round')?.dataset.phase,tracks:fixture.tracks.map(t=>t.readyState)
   }))}));
  }
  await expect(page.locator('.noise-round')).toHaveAttribute('data-phase','measure',{timeout:13000});
  await expect.poll(()=>page.evaluate(()=>fixture.accepted),{timeout:5000}).toBeGreaterThan(0);
  await expect(page.locator('.noise-rank').first()).toContainText('79%',{timeout:23000});
  await expect(page.locator('.noise-rank').nth(1)).toContainText('0%');
  await expect.poll(()=>page.evaluate(()=>fixture.tracks.length>0&&fixture.tracks.every(t=>t.readyState==='ended'))).toBe(true);
  const result=await page.evaluate(()=>({clockCalls:fixture.clockCalls,accepted:fixture.accepted,workletCalls:fixture.workletCalls,micCalls:fixture.micCalls,submits:fixture.submits}));
  expect(result.clockCalls).toBeGreaterThan(1);expect(result.micCalls).toBe(1);
  for(const row of result.submits){expect(row.p_quiet).toBeLessThanOrEqual(row.p_observed);expect(row.p_observed).toBeGreaterThanOrEqual(45);expect(row.p_observed).toBeLessThanOrEqual(50);}
  expect(await page.evaluate(()=>fixture.processorErrors)).toBe(0);
  expect(errors).toEqual([]);expect(external).toEqual([]);
  console.log(JSON.stringify({rustNoiseBrowser:'passed',...result,submits:result.submits.length}));
 }finally{
  try{await page.evaluate(()=>{globalThis.QwizNoiseRound?.stop('player');globalThis.fixture?.ctx?.close()?.catch(()=>{});});}
  finally{await unlink(probeFile).catch(()=>{});}
 }
});

test('Same Chromium realm capture benchmark separates initialization and native calls',async({page})=>{
 await page.route('**/next/rust-noise-bench.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}));
 await page.goto(origin+'/next/rust-noise-bench.html');
 for(const name of ['noise-score.js','noise-capture.js'])await page.addScriptTag({url:origin+'/next/'+name});
 const result=await page.evaluate(async path=>{
  const response=await fetch(path);if(!response.ok)throw Error('Missing WASM');
  const bytes=await response.arrayBuffer(),module=await WebAssembly.compile(bytes),score=QwizNoiseScore;
  const schedule=score.timeline(1700000000000,'hall',Array.from({length:15},(_,i)=>String(i)),120,5000);
  const frames=[];
  for(let i=0;i<15;i++)frames.push([{power:.0001,peak:.04},schedule.calibration+(i+1)*200]);
  for(const slot of schedule.slots)for(let i=0;i<slot.expected;i++)frames.push([{power:i%5?.0001:.0004,peak:.04},slot.start+(i+1)*200]);
  function measure(native){
   const init=performance.now(),c=QwizNoiseCapture.create(schedule,score,native?module:null);
   const initMs=performance.now()-init;if(native&&c.rustModule!==module)throw Error('Native fallback');
   const begin=performance.now();let accepted=0,checksum=0;
   for(const [frame,now] of frames){const r=c.add(frame,now);if(r){accepted++;checksum+=r.relativeDb;}}
   const snapshots=schedule.slots.map(s=>c.snapshot(s.index));
   return {ms:performance.now()-begin,initMs,accepted,checksum,snapshots};
  }
  for(let i=0;i<8;i++){measure(false);measure(true);}
  const rows=[];
  for(let i=0;i<9;i++){
   const a=measure(i%2===0),b=measure(i%2!==0);
   const js=i%2===0?b:a,wasm=i%2===0?a:b;
   if(js.accepted!==wasm.accepted||JSON.stringify(js.snapshots)!==JSON.stringify(wasm.snapshots)||Math.abs(js.checksum-wasm.checksum)>1e-6)throw Error('Capture mismatch');
   rows.push({js:js.ms,wasm:wasm.ms,jsInit:js.initMs,wasmInit:wasm.initMs});
  }
  // A separate lower-level diagnostic, not a like-for-like JS speed
  // comparison: time the raw Rust ABI without JS result-object/log work.
  const w=new WebAssembly.Instance(module,{}).exports;
  const buf=new Float64Array(w.memory.buffer,w.qwiz_frame_ptr(),45);
  for(const s of schedule.slots)buf.set([s.start,s.end,s.expected],s.index*3);
  const raw=[];
  for(let i=0;i<9;i++){
   if(w.qwiz_capture_init(schedule.calibration,schedule.measurement,15)!==1)throw Error('Raw init');
   let count=0;const begin=performance.now();
   for(const [f,t] of frames)if(w.qwiz_capture_add(f.power,f.peak,t))count++;
   if(count!==9000)throw Error('Raw capture count');
   raw.push(performance.now()-begin);
  }
  const median=x=>[...x].sort((a,b)=>a-b)[Math.floor(x.length/2)];
  return {frames:frames.length,rows,raw,jsMedianMs:median(rows.map(r=>r.js)),wasmMedianMs:median(rows.map(r=>r.wasm)),rawMedianMs:median(raw),wasmBytes:bytes.byteLength};
 },wasmPath);
 console.log(JSON.stringify({rustNoiseBrowserBenchmark:result}));
});

test('Trusted lazy WASM bootstrap verifies digest, shares requests and fails closed',async({page})=>{
 const bytes=await readFile(new URL('./target/wasm32-unknown-unknown/release/qwiz_core.wasm',import.meta.url));
 const digest=await import('node:crypto').then(({createHash})=>createHash('sha256').update(bytes).digest('hex'));
 let requests=0,mode='valid';
 await page.route('**/next/rust-loader.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'}));
 await page.route('**/next/qwiz_core.wasm',async r=>{
  requests++;
  if(mode==='oversized')return r.fulfill({contentType:'application/wasm',body:Buffer.alloc(256*1024+1)});
  if(mode==='timeout'){await new Promise(resolve=>setTimeout(resolve,2100));return r.fulfill({contentType:'application/wasm',body:bytes}).catch(()=>{});}
  if(mode==='redirect')return r.fulfill({status:302,headers:{location:origin+'/next/forbidden.wasm'}});
  return r.fulfill({contentType:'application/wasm',body:bytes});
 });
 let redirects=0;
 await page.route('**/next/forbidden.wasm',r=>{redirects++;return r.abort();});
 await page.goto(origin+'/next/rust-loader.html');
 await page.addScriptTag({url:origin+'/next/noise-round.js'});
 const set=async (config)=>page.evaluate(async c=>{
  window.QwizRustClient=c;
  return await QwizNoiseRound.prepareRust() instanceof WebAssembly.Module;
 },config);
 expect(await set({enabled:false,noiseSha256:digest})).toBe(false);
 expect(await set({enabled:true,noiseSha256:'bad',noiseUrl:'https://invalid.example'})).toBe(false);
 expect(requests).toBe(0);
 const result=await page.evaluate(async digest=>{
  window.QwizRustClient={enabled:true,noiseSha256:digest,noiseUrl:'https://invalid.example'};
  const a=QwizNoiseRound.prepareRust(),b=QwizNoiseRound.prepareRust();
  const [x,y]=await Promise.all([a,b]);
  return {samePromise:a===b,sameModule:x===y,native:x instanceof WebAssembly.Module};
 },digest);
 expect(result).toEqual({samePromise:true,sameModule:true,native:true});
 expect(await set({enabled:true,noiseSha256:digest})).toBe(true);
 expect(requests).toBe(1);
 const wrong='0'.repeat(64);
 expect(await set({enabled:true,noiseSha256:wrong})).toBe(false);
 expect(await set({enabled:true,noiseSha256:wrong})).toBe(false);
 expect(requests).toBe(2);
 mode='oversized';
 expect(await set({enabled:true,noiseSha256:'1'.repeat(64)})).toBe(false);
 mode='redirect';
 expect(await set({enabled:true,noiseSha256:'2'.repeat(64)})).toBe(false);
 expect(redirects).toBe(0);
 mode='timeout';
 const start=Date.now();
 expect(await set({enabled:true,noiseSha256:'3'.repeat(64)})).toBe(false);
 expect(Date.now()-start).toBeLessThan(3000);
 expect(await set({enabled:true,noiseSha256:'3'.repeat(64)})).toBe(false);
 expect(requests).toBe(5);
 console.log(JSON.stringify({rustLazyBootstrap:'passed',requests,redirects}));
});

test('Ordinary countdown native opt-in preserves display, cinema and invalid-date behavior',async({page})=>{
 await page.route('**/next/rust-clock-fixture.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><div class="stage-clock"><span id="stageTimer"></span><div class="clock-track"><i></i></div><span class="clock-warning"></span></div>'}));
 await page.goto(origin+'/next/rust-clock-fixture.html');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 const result=await page.evaluate(async path=>{
  const response=await fetch(path),module=await WebAssembly.compile(await response.arrayBuffer());
  const now=1700000000000,originalNow=Date.now;Date.now=()=>now;
  const fixtures=[{phase:'question',duration:20,ends_at:new Date(now+10001).toISOString()},{phase:'question',duration:20,ends_at:new Date(now+10000).toISOString()},{phase:'question',duration:20,ends_at:new Date(now-1).toISOString()},{phase:'question',duration:20,ends_at:'bad'},{phase:'question',duration:20,cinema_wait_until:new Date(now+5000).toISOString()},{phase:'result',duration:20,ends_at:new Date(now+2000).toISOString()}];
  function collect(){
   return fixtures.flatMap(s=>[-500,0,500].map(offset=>{
    const left=QwizStage.updateClock(s,offset,document,'stageTimer',false);
    return {left,remaining:String(QwizStage.remainingSeconds(s.ends_at,offset,now)),text:document.querySelector('#stageTimer').textContent,urgent:document.querySelector('.stage-clock').classList.contains('is-urgent'),aria:document.querySelector('.clock-track').getAttribute('aria-valuenow'),transform:document.querySelector('.clock-track i').style.transform,warning:document.querySelector('.clock-warning').textContent};
   }));
  }
  try{
   const legacy=collect(),enabled=QwizStage.configureCountdown(module),native=collect();
   const rejected=QwizStage.configureCountdown({}),fallback=collect();
   return {enabled,rejected,legacy,native,fallback};
  }finally{Date.now=originalNow;}
 },wasmPath);
 expect(result.enabled).toBe(true);expect(result.rejected).toBe(false);
 expect(result.native).toEqual(result.legacy);expect(result.fallback).toEqual(result.legacy);
 console.log(JSON.stringify({publicCountdownBrowser:'passed',cases:result.native.length}));
});

test('Trusted startup enables only explicitly requested public WASM kernels',async({page})=>{
 const bytes=await readFile(new URL('./target/wasm32-unknown-unknown/release/qwiz_core.wasm',import.meta.url));
 const digest=await import('node:crypto').then(({createHash})=>createHash('sha256').update(bytes).digest('hex'));
 let requests=0;
 await page.route('**/next/rust-public-fixture.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'}));
 await page.route('**/next/qwiz_core.wasm',r=>{requests++;return r.fulfill({contentType:'application/wasm',body:bytes});});
 await page.goto(origin+'/next/rust-public-fixture.html');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(digest=>{
  const stage=QwizStage;window.publicCalls={clock:0,rank:0};
  window.QwizStage={...stage,configureCountdown(module){const ok=stage.configureCountdown(module);if(ok)publicCalls.clock++;return ok;},configureRankProgress(module){const ok=stage.configureRankProgress(module);if(ok)publicCalls.rank++;return ok;}};
  window.QwizRustClient={enabled:true,clockEnabled:true,rankEnabled:true,noiseSha256:digest};
 },digest);
 await page.addScriptTag({url:origin+'/next/noise-round.js'});
 await expect.poll(()=>page.evaluate(()=>publicCalls)).toEqual({clock:1,rank:1});
 expect(requests).toBe(1);
 const result=await page.evaluate(()=>{
  const points=[-3,0,.5,2,5,5],native=QwizStage.rankPercentages(points);
  const large=QwizStage.rankPercentages(Array.from({length:16},(_,i)=>i));
  const remaining=QwizStage.remainingSeconds('2026-12-17T00:00:10Z',0,Date.parse('2026-12-17T00:00:00Z'));
  QwizStage.configureRankProgress(null);QwizStage.configureCountdown(null);
  return {native,js:QwizStage.rankPercentages(points),large,remaining};
 });
 expect(result.native).toEqual([0,0,10,40,100,100]);expect(result.js).toEqual(result.native);
 expect(result.large).toEqual(Array.from({length:16},(_,i)=>100*i/15));expect(result.remaining).toBe(10);
 console.log(JSON.stringify({publicStartup:'passed',requests,cases:22}));
});

test('Geography native opt-in preserves all 89 rendered SVG paths and focused viewport',async({page})=>{
 const bytes=await readFile(new URL('./target/wasm32-unknown-unknown/release/qwiz_core.wasm',import.meta.url));
 const digest=await import('node:crypto').then(({createHash})=>createHash('sha256').update(bytes).digest('hex'));
 const topology=publicGeoFixture();
 await page.route('**/next/rust-geo-fixture.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><main id="root"></main>'}));
 await page.route('**/data/regions.topojson',r=>r.fulfill({contentType:'application/json',body:JSON.stringify(topology)}));
 let requests=0;
 await page.route('**/next/qwiz_core.wasm',r=>{requests++;return r.fulfill({contentType:'application/wasm',body:bytes});});
 async function capture(native){
  await page.goto(origin+'/next/rust-geo-fixture.html');
  await page.addScriptTag({url:origin+'/next/russia-geo.js'});
  await page.evaluate(({native,digest})=>{
   const geo=QwizGeo;window.geoNativeCalls=0;
   window.QwizGeo={...geo,configureGeometry(module){const ok=geo.configureGeometry(module);if(ok)geoNativeCalls++;return ok;}};
   window.QwizRustClient={enabled:native,geoEnabled:true,noiseSha256:digest};
  },{native,digest});
  await page.addScriptTag({url:origin+'/next/noise-round.js'});
  if(native)await expect.poll(()=>page.evaluate(()=>geoNativeCalls)).toBe(1);
  await page.evaluate(()=>{
   const client={rpc:async()=>({data:{active:true,open:true,remaining:120,index:0,total:3,score:0,correct:0,question:{mode:'identify',name:'Region 0',region:'region-0',options:[]}},error:null})};
   QwizGeo.mountPlayer(document.querySelector('#root'),{code:'A1B2C3D4',room_id:'00000000-0000-4000-8000-000000000123',phase:'intermission',activity:{settings:{arcade_mode:'russia_map'}}},{client});
  });
  await expect(page.locator('#root .geo-region')).toHaveCount(89);
  const result=await page.evaluate(async()=>({regions:await QwizGeo.loadMap(),paths:[...document.querySelectorAll('#root .geo-region')].map(n=>[n.dataset.region,n.getAttribute('d'),n.getAttribute('class')]),viewBox:document.querySelector('#root .geo-map-svg').getAttribute('viewBox'),nativeCalls:geoNativeCalls}));
  await page.evaluate(()=>QwizGeo.stop('player'));return result;
 }
 const js=await capture(false),native=await capture(true);
 expect(native.nativeCalls).toBe(1);expect(js.nativeCalls).toBe(0);expect(requests).toBe(1);
 expect(native.regions).toEqual(js.regions);expect(native.paths).toEqual(js.paths);expect(native.viewBox).toBe(js.viewBox);
 expect(js.viewBox).not.toBe('0 0 1120 480');
 console.log(JSON.stringify({publicGeoBrowser:'passed',regions:native.paths.length,requests,viewBox:native.viewBox}));
});

test('Separate public feature flags and arcade fallback DOM preserve ordinary matrix',async({page})=>{
 const bytes=await readFile(new URL('./target/wasm32-unknown-unknown/release/qwiz_core.wasm',import.meta.url));
 const digest=await import('node:crypto').then(({createHash})=>createHash('sha256').update(bytes).digest('hex'));
 await page.route('**/next/rust-rank-fixture.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><main id="root"></main>'}));
 let requests=0;
 await page.route('**/next/qwiz_core.wasm',r=>{requests++;return r.fulfill({contentType:'application/wasm',body:bytes});});
 for(const flag of ['clockEnabled','rankEnabled']){
  await page.goto(origin+'/next/rust-rank-fixture.html');
  await page.addScriptTag({url:origin+'/next/stage.js'});
  await page.addScriptTag({url:origin+'/next/arcade.js'});
  await page.evaluate(({flag,digest})=>{
   const stage=QwizStage;window.flagCalls={clock:0,rank:0};
   window.QwizStage={...stage,configureCountdown(module){const ok=stage.configureCountdown(module);if(ok)flagCalls.clock++;return ok;},configureRankProgress(module){const ok=stage.configureRankProgress(module);if(ok)flagCalls.rank++;return ok;}};
   window.QwizRustClient={enabled:true,[flag]:true,noiseSha256:digest};
  },{flag,digest});
  await page.addScriptTag({url:origin+'/next/noise-round.js'});
  await expect.poll(()=>page.evaluate(()=>flagCalls)).toEqual(flag==='clockEnabled'?{clock:1,rank:0}:{clock:0,rank:1});
  if(flag==='rankEnabled'){
   await page.evaluate(()=>{
    window.mountFinished=()=>{
     QwizArcade.stop('screen');
     const data={mode:'tug',running:false,card_position:1,started_at:new Date(Date.now()-5000).toISOString(),ends_at:new Date(Date.now()-1000).toISOString(),server_now:new Date().toISOString(),teams:[{id:'a',name:'A',points:3,taps:3,place:1},{id:'b',name:'B',points:1,taps:1,place:2}],extra:{},awards:[],mine:{}};
     QwizArcade.mountProjector(document.querySelector('#root'),{code:'ABC123',activity:{settings:{arcade_mode:'tug'}}},{rpc:async()=>({data,error:null})});
    };window.mountFinished();
   });
   await expect(page.locator('.team-matrix-card')).toHaveCount(2);
   const matrix=await page.locator('[data-arcade-ranks]').innerHTML();
   await page.evaluate(()=>{window.QwizStage={...QwizStage,teamMatrix:null};window.mountFinished();});
   await expect(page.locator('.arcade-rank-fill')).toHaveCount(2);
   const native=await page.locator('[data-arcade-ranks]').innerHTML();
   await page.evaluate(()=>{QwizStage.configureRankProgress(null);window.mountFinished();});
   await expect(page.locator('.arcade-rank-fill')).toHaveCount(2);
   expect(await page.locator('[data-arcade-ranks]').innerHTML()).toBe(native);
   expect(native).toContain('33.33%');expect(matrix).toContain('team-matrix-card');
   await page.evaluate(()=>QwizArcade.stop('screen'));
  }
 }
 expect(requests).toBe(2);
 console.log(JSON.stringify({publicRankDom:'passed',requests}));
});

test('Secret Code trusted native decision preserves stale symbol, submission and fresh card DOM',async({page})=>{
 const bytes=await readFile(new URL('./target/wasm32-unknown-unknown/release/qwiz_core.wasm',import.meta.url));
 const digest=await import('node:crypto').then(({createHash})=>createHash('sha256').update(bytes).digest('hex'));
 await page.route('**/next/rust-secret-fixture.html',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><main id="root"><div data-arcade-root><div data-secret-stage><span data-secret-phase></span><span data-secret-symbol></span><span data-secret-progress></span></div><section data-secret-panel></section><p data-arcade-alert></p></div></main>'}));
 let requests=0;
 await page.route('**/next/qwiz_core.wasm',r=>{requests++;return r.fulfill({contentType:'application/wasm',body:bytes});});
 async function scenario(native){
  await page.goto(origin+'/next/rust-secret-fixture.html');
  expect(await page.evaluate(()=>document.characterSet)).toBe('UTF-8');
  await page.addScriptTag({url:origin+'/next/secret-code.js'});
  await page.evaluate(({native,digest})=>{
   const secret=QwizSecretCode;window.secretNativeCalls=0;
   window.QwizSecretCode={...secret,configureSecretState(module){const ok=secret.configureSecretState(module);if(ok)secretNativeCalls++;return ok;}};
   window.QwizRustClient={enabled:native,secretEnabled:true,noiseSha256:digest};
  },{native,digest});
  await page.addScriptTag({url:origin+'/next/noise-round.js'});
  if(native)await expect.poll(()=>page.evaluate(()=>secretNativeCalls)).toBe(1);
  const result=await page.evaluate(async()=>{
   const root=document.querySelector('#root'),secret=QwizSecretCode;
   let submissions=0;
   const tr={root,mode:'sequence_memory',kind:'player',roomId:'fixture',view:{card_position:1},secretAnswer:[],client:{rpc:async(name,args)=>{
    if(name!=='qwiz_secret_code_submit'||args.p_answer.join(',')!=='red,blue')throw Error('wrong submission');
    submissions++;return {data:{ok:true},error:null};
   }}};
   const stamp=i=>new Date(1700000000000+i*1000).toISOString();
   const show={phase:'show',index:2,symbol:'blue',length:2,server_now:stamp(2)};
   const answer={phase:'answer',length:2,choices:['red','blue'],submitted:false,server_now:stamp(3)};
   const capture=()=>({phase:root.querySelector('[data-secret-stage]').dataset.secretState,symbol:root.querySelector('[data-secret-symbol]').textContent,progress:root.querySelector('[data-secret-progress]').textContent,panel:root.querySelector('[data-secret-panel]').innerHTML});
   secret.render(tr,show);const current=capture();
   secret.render(tr,{...show,index:1,symbol:'red',server_now:stamp(1)});const staleTime=capture();
   secret.render(tr,{...show,index:1,symbol:'red',server_now:stamp(3)});const staleIndex=capture();
   secret.render(tr,answer);const open=capture();
   secret.render(tr,{...show,server_now:stamp(4)});const stalePhase=capture();
   for(const c of ['red','blue'])secret.click(tr,{target:root.querySelector('[data-secret-choice="'+c+'"]')});
   secret.click(tr,{target:root.querySelector('[data-secret-submit]')});
   await new Promise(resolve=>setTimeout(resolve,0));
   const ack=capture();
   secret.render(tr,{...answer,server_now:stamp(5)});const retained=capture();
   // Use the same new-card reset contract as arcade.js; this fixture tests
   // the Secret Code adapter, not actual network/card transition authority.
   tr.view={card_position:2};tr.secretState=null;tr.secretAnswer=[];tr.secretPanelKey=null;
   secret.render(tr,{...answer,server_now:stamp(6)});const fresh=capture();
   return {current,staleTime,staleIndex,open,stalePhase,ack,retained,fresh,submissions,nativeCalls:secretNativeCalls};
  });
  return result;
 }
 const js=await scenario(false),native=await scenario(true);
 expect(native.nativeCalls).toBe(1);expect(js.nativeCalls).toBe(0);
 expect(requests).toBe(1);
 const {nativeCalls:ignored,...actual}=native,{nativeCalls:ignored2,...expected}=js;
 expect(actual).toEqual(expected);
 expect(native.current).toEqual(native.staleTime);expect(native.current).toEqual(native.staleIndex);
 expect(native.open).toEqual(native.stalePhase);expect(native.ack).toEqual(native.retained);
 expect(native.current.symbol).toBe('🔵');
 expect(native.ack.panel).toContain('Ответ принят сервером');
 expect(native.fresh.panel).toContain('data-secret-submit');expect(native.submissions).toBe(1);
 console.log(JSON.stringify({publicSecretBrowser:'passed',requests,submissions:native.submissions}));
});

test('Native room reconciliation keeps actual player answer ownership across generation changes',async({page})=>{
 const bytes=await readFile(new URL('./target/wasm32-unknown-unknown/release/qwiz_core.wasm',import.meta.url));
 const digest=await import('node:crypto').then(({createHash})=>createHash('sha256').update(bytes).digest('hex'));
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async()=>({data:null,error:null}),channel:name=>({topic:"realtime:"+name,on(){return this},subscribe(){return this}}),removeChannel(){}})};'}));
 let requests=0;
 await page.route('**/next/qwiz_core.wasm',r=>{requests++;return r.fulfill({contentType:'application/wasm',body:bytes});});
 await page.addInitScript(digest=>{window.QwizRustClient={enabled:true,roomStateEnabled:true,noiseSha256:digest};},digest);
 const now=new Date('2026-12-09T12:00:00Z');
 await page.clock.install({time:now});
 await page.clock.pauseAt(new Date(+now+1000));
 await page.goto(origin+'/next/');
 await page.waitForFunction(()=>!!ctx.client);
 await expect.poll(()=>page.evaluate(()=>QwizStage.roomReconcileFlags(null,null,null,questionGeneration))).toBe(0);
 expect(requests).toBe(1);
 await page.evaluate(()=>{
  const a='33333333-3333-4333-8333-333333333333',b='55555555-5555-4555-8555-555555555555';
  const lab=window.roomNativeLab={writes:[],a,b};
  QwizStage.audio.play=()=>{};
  lab.snapshot={code:'ABCDEF12',room_id:'room-ABCDEF12',phase:'question',index:0,total:3,duration:90,
   ends_at:new Date(Date.now()+90000).toISOString(),title:'Проверка',has_answer:false,
   question_generation:a,question:{kind:'single',prompt:'Вопрос',options:['А','Б']},
   public_stats:{teams:[]},teams:[],me:{id:'p',team_id:'t'},eligible:true,_transition:{action:'none'}};
  lab.set=(g,extra={})=>{lab.snapshot={...lab.snapshot,question_generation:g,has_answer:false,...extra};dataState({...lab.snapshot});};
  ctx.client.rpc=(name,args)=>{
   if(['org_next_answer','qwiz_submit_answer'].includes(name)){
    const write={name,args,aborted:false};const pending=new Promise(resolve=>{write.resolve=resolve;});lab.writes.push(write);
    return {abortSignal(signal){signal.addEventListener('abort',()=>{write.aborted=true;},{once:true});return pending;}};
   }
   if(['qwiz_party_state_read','qwiz_party_state'].includes(name))return Promise.resolve({data:{...lab.snapshot},error:null});
   return Promise.resolve({data:null,error:null});
  };
  ctx.roomCode=lab.snapshot.code;showScreen('game');lab.set(a);ctx.lastRealtimeStatus='SUBSCRIBED';
 });
 const answer=page.locator('[data-answer="0"]'),receipt=page.locator('.player-answer-confirmation');
 await answer.click();await expect(answer).toBeDisabled();
 await page.evaluate(()=>{const l=roomNativeLab;l.set(l.a,{ends_at:new Date(Date.now()+100000).toISOString()});});
 await expect(answer).toBeDisabled();expect(await page.evaluate(()=>roomNativeLab.writes[0].aborted)).toBe(false);
 await page.evaluate(()=>{const l=roomNativeLab;l.set(l.b);});
 await expect(answer).toBeEnabled();expect(await page.evaluate(()=>roomNativeLab.writes[0].aborted)).toBe(true);
 await answer.click();
 await page.evaluate(()=>roomNativeLab.writes[0].resolve({data:{accepted:true},error:null}));
 await expect(receipt).not.toContainText('Ответ принят');
 await page.evaluate(()=>roomNativeLab.writes[1].resolve({data:{accepted:true},error:null}));
 await expect(receipt).toContainText('Ответ принят');
 await page.evaluate(()=>{const l=roomNativeLab;l.set(l.b);});
 await expect(answer).toBeDisabled();await expect(receipt).toContainText('Ответ принят');
 await page.evaluate(()=>{const l=roomNativeLab;l.set(l.a);});
 await expect(answer).toBeEnabled();await expect(receipt).not.toContainText('Ответ принят');
 expect(await page.evaluate(()=>roomNativeLab.writes.map(w=>w.args.p_payload.expected_question_generation))).toEqual([
  '33333333-3333-4333-8333-333333333333','55555555-5555-4555-8555-555555555555']);
 console.log(JSON.stringify({publicRoomStateBrowser:'passed',requests,writes:2}));
});
