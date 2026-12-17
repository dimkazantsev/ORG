import {publicGeoFixture} from './public-geo-fixture.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {performance} from 'node:perf_hooks';
const source = name => readFileSync(new URL('../next/'+name,import.meta.url),'utf8');
const scoreScope = {};
runInNewContext(source('noise-score.js'),scoreScope);
const old = scoreScope.QwizNoiseScore;
const bytes = readFileSync(new URL('./target/wasm32-unknown-unknown/release/qwiz_core.wasm',import.meta.url));
const {module,instance} = await WebAssembly.instantiate(bytes,{});
const w = instance.exports;
const near=(a,b)=>{if(Number.isNaN(a)&&Number.isNaN(b))return;assert.ok(Math.abs(a-b)<=1e-12*Math.max(1,Math.abs(a),Math.abs(b)),String(a)+' != '+String(b));};
const frame = input => new Float64Array(w.memory.buffer,w.qwiz_frame_ptr(),input.length).set(input);
let seed=0x19a27d55;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
for(let i=0;i<1000;i++){
 const samples=Array.from({length:i%130},()=>random()-.5);
 frame(samples);near(w.qwiz_power(samples.length),old.power(samples));
 const calibration=Array.from({length:i%30},()=>random()<.15?0:random()*.0002);
 frame(calibration);near(w.qwiz_calibrate(calibration.length),old.calibrate(calibration)?.base??NaN);
 const expected=25+i%576, observed=Math.floor(random()*(expected+1)),quiet=Math.floor(random()*(observed+1));
 near(w.qwiz_personal(quiet,observed,expected),old.personal({quiet,observed},expected)??NaN);
}
assert.ok(Number.isNaN(w.qwiz_power(4097)));
assert.ok(Number.isNaN(w.qwiz_calibrate(4097)));
assert.ok(Number.isNaN(w.qwiz_personal(1.5,10,10)));
assert.equal(w.qwiz_meter_push(129),-1);
assert.equal(w.qwiz_meter_reset(0),0);

let Worklet;
const messages=[];
const sampleRate=48000;
const Processor=class{constructor(){this.port={postMessage:m=>messages.push(m)}}};
const register=(name,cls)=>{assert.equal(name,'qwiz-quiet-power');Worklet=cls;};
// Compile the actual original source into the SAME V8 realm as the WASM
// driver. A vm context can severely inflate JS global lookup overhead.
const setFrame=new Function('AudioWorkletProcessor','registerProcessor','sampleRate',
 'let currentFrame=0;\n'+source('noise-meter-worklet.js')+'\nreturn value=>{currentFrame=value};'
)(Processor,register,sampleRate);
const block=Array.from({length:1800},()=>Float32Array.from({length:128},()=>random()*2-1));
let meter=new Worklet();
assert.equal(w.qwiz_meter_reset(Math.round(sampleRate/5)),1);
function jsStep(samples,index){setFrame(index*128);meter.process([[samples]]);}
function rustStep(samples,index){
 new Float32Array(w.memory.buffer,w.qwiz_block_ptr(),samples.length).set(samples);
 const offset=w.qwiz_meter_push(samples.length);
 assert.ok(offset>=0);
 return offset?{power:w.qwiz_meter_power(),peak:w.qwiz_meter_peak(),end:(index*128+offset)/sampleRate}:null;
}
let compared=0;
for(let i=0;i<block.length;i++){
 jsStep(block[i],i);const got=rustStep(block[i],i),expected=messages.shift();
 assert.equal(!!got,!!expected);
 if(got){near(got.power,expected.power);near(got.peak,expected.peak);near(got.end,expected.end);compared++;}
}
assert.equal(compared,24);
jsStep(block[0],1800);rustStep(block[0],1800);
jsStep(new Float32Array(0),1801);assert.equal(rustStep(new Float32Array(0),1801),null);
for(let i=0;i<75;i++){jsStep(block[i],i+1802);const got=rustStep(block[i],i+1802),expected=messages.shift();assert.equal(!!got,!!expected);if(got){near(got.power,expected.power);near(got.peak,expected.peak);near(got.end,expected.end);}}

// Exercise the actual processor's opt-in Rust branch, not only the raw ABI.
const reference=new Worklet();
const integrated=new Worklet({processorOptions:{rustModule:module}});
assert.equal(reference.rust,null);
assert.ok(integrated.rust,'processor did not activate Rust');
let integratedFrames=0;
for(let i=0;i<block.length;i++){
 setFrame(i*128);
 reference.process([[block[i]]]);const expected=messages.shift();
 integrated.process([[block[i]]]);const actual=messages.shift();
 assert.equal(!!actual,!!expected);
 if(actual){near(actual.power,expected.power);near(actual.peak,expected.peak);near(actual.end,expected.end);integratedFrames++;}
}
assert.equal(integratedFrames,24);
assert.equal(new Worklet({processorOptions:{rustModule:{invalid:true}}}).rust,null);
console.log(JSON.stringify({wasmBytes:bytes.length,numericFixtures:1000,meterFrames:compared,integratedFrames,parity:'passed'}));


// Compare the real existing JS worklet kernel to WASM including copying,
// calls and results. Node is NOT a physical-phone/audio-thread benchmark.
function measure(variant){
 meter=variant==='wasm'?new Worklet({processorOptions:{rustModule:module}}):new Worklet();messages.length=0;
 let sum=0;const start=performance.now();
 for(let repeat=0;repeat<8;repeat++)for(let i=0;i<block.length;i++){
  const index=repeat*block.length+i;
  jsStep(block[i],index);const out=messages.shift();if(out)sum+=out.power;
 }
 return {ms:performance.now()-start,sum};
}
measure('js');measure('wasm');
const runs=[];
for(let i=0;i<5;i++){
 const a=i%2?'wasm':'js',b=a==='js'?'wasm':'js';
 const first=measure(a),second=measure(b);near(first.sum,second.sum);
 runs.push({[a]:first.ms,[b]:second.ms});
}
const median=xs=>xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)];
console.log(JSON.stringify({environment:'Node same V8 realm, synthetic 128-sample blocks, including bridge copies',runs,jsMedianMs:median(runs.map(x=>x.js)),wasmMedianMs:median(runs.map(x=>x.wasm))}));


// Exercise the actual capture adapter with independent instances against the
// untouched legacy capture. No fake WASM implementation or mocked scoring.
const captureScope={WebAssembly};
runInNewContext(source('noise-score.js'),captureScope);
runInNewContext(source('noise-capture.js'),captureScope);
const n=captureScope.QwizNoiseScore,create=captureScope.QwizNoiseCapture.create;
const plain=x=>JSON.parse(JSON.stringify(x));
let captureCases=0,frames=0;
for(let trial=0;trial<120;trial++){
 const mode=trial%2?'hall':'devices';
 const s=n.timeline(1700000000000+trial*1000000,mode,['a','b','a','c'],5+trial%6,trial%3?2000:5000);
 const legacy=create(s),native=create(s,n,module);
 assert.equal(native.rustModule,module);
 assert.equal(create(s,n,{}).rustModule,undefined);
 function add(p,peak,now){
  const a=legacy.add({power:p,peak},now),b=native.add({power:p,peak},now);
  assert.equal(!!a,!!b);
  if(a){near(a.relativeDb,b.relativeDb);assert.equal(a.loud,b.loud)}
  frames++;
 }
 const base=0.0001;
 for(let i=0;i<15;i++){
  const at=s.calibration+200*(i+1);
  add(trial%7===0?0:base,0.04,at);
  if(i%3===0)add(base,0.04,at);
 }
 for(const slot of s.slots){
  if(trial%11===0&&slot.index>0){legacy.invalidate(slot.start-100);native.invalidate(slot.start-100)}
  for(let i=0;i<slot.expected;i++){
   if(trial%5===0&&i%3===0)continue;
   const at=slot.start+200*(i+1);
   add(i%4===0?base*10**(3/10):i%4===1?0:random()*.0004,i%13===0?.97:.04,at);
   add(base,0.04,at); // duplicates
  }
  assert.deepEqual(plain(native.snapshot(slot.index)),plain(legacy.snapshot(slot.index)));
  assert.equal(native.diagnostic(slot.index),legacy.diagnostic(slot.index));
  captureCases++;
 }
 const fresh=create(s,n,module);
 assert.equal(fresh.snapshot(0),null);
 assert.equal(fresh.diagnostic(0),'Не удалось определить тихий фон');
}
console.log(JSON.stringify({clientNoiseCapture:'passed',captureCases,frames,wasmBytes:bytes.length}));


// Exercise the actual existing score adapter, including 15-team/120s limits,
// every phase boundary, independent clocks, legacy fallback and bridge cost.
const score=new Function(source('noise-score.js')+';return globalThis.QwizNoiseScore')();
let clockCases=0,phaseCases=0;
for(const mode of ['hall','devices'])for(const count of [0,1,3,15])for(const seconds of [4.5,5,17.5,120,121,NaN,-Infinity])for(const settle of [undefined,2000,5000,9999]){
 const ids=Array.from({length:count},(_,i)=>'team-'+i);
 if(count)ids.push(ids[0]);
 const start=1700000000000+clockCases*10000000;
 const reference=score.timeline(start,mode,ids,seconds,settle);
 const clock=score.createClock(start,mode,ids,seconds,settle,module);
 assert.equal(clock.rustModule,module);
 assert.deepEqual(clock.schedule,reference);
 const boundaries=[start,reference.permission,reference.calibration,reference.measurement,reference.settle,reference.results,reference.done,...reference.slots.flatMap(s=>[s.start,s.end])];
 for(const at of boundaries)for(const delta of [-1,0,1]){
  assert.deepEqual(clock.phaseAt(at+delta),score.phaseAt(reference,at+delta));phaseCases++;
 }
 for(const at of [-Infinity,Infinity,NaN]){assert.deepEqual(clock.phaseAt(at),score.phaseAt(reference,at));phaseCases++;}
 clockCases++;
}
const ids=Array.from({length:15},(_,i)=>'team-'+i);
const a=score.createClock(1700000000000,'hall',ids,120,5000,module),b=score.createClock(1700000000100,'devices',ids,5,2000,module);
assert.notDeepEqual(a.schedule,b.schedule);
assert.deepEqual(a.phaseAt(a.schedule.done-1),score.phaseAt(a.schedule,a.schedule.done-1));
assert.deepEqual(b.phaseAt(b.schedule.measurement),score.phaseAt(b.schedule,b.schedule.measurement));
assert.equal(score.createClock(0,'hall',[...ids,'extra'],5,2000,module).rustModule,undefined);
assert.equal(score.createClock(0,'hall',ids,5,2000,{}).rustModule,undefined);
assert.throws(()=>score.createClock(NaN,'hall',ids,5,2000,module),TypeError);
const maxSchedule=score.timeline(1700000000000,'hall',ids,120,5000);
const maxLegacy=create(maxSchedule),maxNative=create(maxSchedule,n,module);
assert.equal(maxNative.rustModule,module);
for(let i=0;i<15;i++){const at=maxSchedule.calibration+(i+1)*200;for(const c of [maxLegacy,maxNative])c.add({power:.0001,peak:.04},at);}
for(const slot of maxSchedule.slots){
 for(let i=0;i<slot.expected;i++){
  const at=slot.start+(i+1)*200;
  for(const c of [maxLegacy,maxNative])c.add({power:i%5?.0001:.0004,peak:.04},at);
 }
 assert.deepEqual(plain(maxNative.snapshot(slot.index)),plain(maxLegacy.snapshot(slot.index)));
 assert.deepEqual(plain(maxNative.snapshot(slot.index)),{quiet:480,observed:600});
}
function phaseBench(native){
 let checksum=0;
 const fn=native?now=>a.phaseAt(now):now=>score.phaseAt(a.schedule,now);
 const t=performance.now();
 for(let i=0;i<100000;i++){const p=fn(a.schedule.start+(i*101)%1900000);checksum+=p.end;}
 return {ms:performance.now()-t,checksum};
}
phaseBench(false);phaseBench(true);
const phaseRuns=[];
for(let i=0;i<5;i++){const x=phaseBench(i%2===0),y=phaseBench(i%2!==0);assert.equal(x.checksum,y.checksum);phaseRuns.push(i%2===0?{wasm:x.ms,js:y.ms}:{js:x.ms,wasm:y.ms});}
console.log(JSON.stringify({noiseClock:'passed',clockCases,phaseCases,maxCaptureSlots:15,maxCaptureFrames:9000,wasmBytes:bytes.length,phaseRuns,jsMedianMs:median(phaseRuns.map(x=>x.js)),wasmMedianMs:median(phaseRuns.map(x=>x.wasm))}));

 // Realistic 250ms UI cadence plus backwards server-offset corrections.
const ticks=[];
for(let i=0;i<100000;i++)ticks.push(a.schedule.start+(i*250)%1900000);
for(const at of [a.schedule.slots[14].end-1,a.schedule.slots[0].start+1,a.schedule.start-1,a.schedule.permission,a.schedule.permission-1,NaN,Infinity,-Infinity]){
 assert.deepEqual(a.phaseAt(at),score.phaseAt(a.schedule,at));
}
const first=a.phaseAt(a.schedule.measurement+1);
first.phase='changed by caller';
assert.deepEqual(a.phaseAt(a.schedule.measurement+2),score.phaseAt(a.schedule,a.schedule.measurement+2));
function tickBench(native){
 let sum=0;
 const fn=native?now=>a.phaseAt(now):now=>score.phaseAt(a.schedule,now);
 const t=performance.now();
 for(const now of ticks){const p=fn(now);sum+=p.end+(p.slot?.index??-1);}
 return {ms:performance.now()-t,sum};
}
tickBench(false);tickBench(true);
const tickRuns=[];
for(let i=0;i<5;i++){const x=tickBench(i%2===0),y=tickBench(i%2!==0);assert.equal(x.sum,y.sum);tickRuns.push(i%2===0?{wasm:x.ms,js:y.ms}:{js:x.ms,wasm:y.ms});}
console.log(JSON.stringify({noiseClockCadence:'250ms synthetic UI ticks, wraps simulate backwards clock correction',tickRuns,jsMedianMs:median(tickRuns.map(x=>x.js)),wasmMedianMs:median(tickRuns.map(x=>x.wasm))}));

// Benchmark the actual capture adapter in the same realm, including its
// per-frame calls and snapshot reads; allocation/initialization is separate.
const captureSameRealm=new Function(source('noise-capture.js')+';return globalThis.QwizNoiseCapture.create')();
// Actual WASM against JS with reverse-order frames, gaps, invalid samples,
 // duplicate bins and a backwards correction that clears calibration.
const scrambled=score.timeline(1700000000000,'hall',ids,5,2000);
const oldCapture=captureSameRealm(scrambled,score),newCapture=captureSameRealm(scrambled,score,module);
assert.equal(newCapture.rustModule,module);
function compareCaptureFrame(power,peak,at){
 const x=oldCapture.add({power,peak},at),y=newCapture.add({power,peak},at);
 assert.equal(!!x,!!y);
 if(x){near(x.relativeDb,y.relativeDb);assert.equal(x.loud,y.loud);}
}
for(let i=0;i<15;i++)compareCaptureFrame(.0001,.04,scrambled.calibration+(i+1)*200);
let scrambledFrames=0;
for(let bin=24;bin>=0;bin--){
 for(let j=14;j>=0;j--){
  const slot=scrambled.slots[(j+bin)%15],at=slot.start+(bin+1)*200;
  for(const [power,peak,time] of [[NaN,.04,at],[.0001,-1,at],[.0001,.04,NaN],[bin%5?.0001:.0004,.04,at],[.0001,.04,at],[.0001,.04,slot.end+100]]){
   compareCaptureFrame(power,peak,time);scrambledFrames++;
  }
 }
}
for(const slot of scrambled.slots){
 assert.deepEqual(newCapture.snapshot(slot.index),oldCapture.snapshot(slot.index));
 assert.equal(newCapture.diagnostic(slot.index),oldCapture.diagnostic(slot.index));
}
for(const at of [scrambled.slots[7].end+500,scrambled.calibration]){
 for(const c of [oldCapture,newCapture])c.invalidate(at);
 for(const slot of scrambled.slots){
  compareCaptureFrame(.0001,.04,slot.start+200);
  assert.deepEqual(newCapture.snapshot(slot.index),oldCapture.snapshot(slot.index));
  assert.equal(newCapture.diagnostic(slot.index),oldCapture.diagnostic(slot.index));
 }
}
console.log(JSON.stringify({noiseCaptureScrambled:'passed',scrambledFrames,slots:15}));
const fixture=[];
for(let i=0;i<15;i++)fixture.push([{power:.0001,peak:.04},maxSchedule.calibration+(i+1)*200]);
for(const slot of maxSchedule.slots)for(let i=0;i<slot.expected;i++)fixture.push([{power:i%5?.0001:.0004,peak:.04},slot.start+(i+1)*200]);
function captureBench(native){
 const init=performance.now();
 const c=captureSameRealm(maxSchedule,score,native?module:null);
 const initMs=performance.now()-init;
 const t=performance.now();
 let accepted=0;
 for(const [frame,at] of fixture)if(c.add(frame,at))accepted++;
 const snapshots=maxSchedule.slots.map(slot=>c.snapshot(slot.index));
 return {ms:performance.now()-t,initMs,accepted,snapshots};
}
captureBench(false);captureBench(true);
const captureRuns=[];
for(let i=0;i<5;i++){
 const x=captureBench(i%2===0),y=captureBench(i%2!==0);
 assert.equal(x.accepted,y.accepted);assert.deepEqual(x.snapshots,y.snapshots);
 const row=r=>({ms:r.ms,initMs:r.initMs});
 captureRuns.push(i%2===0?{wasm:row(x),js:row(y)}:{js:row(x),wasm:row(y)});
}
console.log(JSON.stringify({noiseCaptureBenchmark:'same V8 realm, actual capture adapters, 15 teams x 120s',frames:fixture.length,captureRuns,jsMedianMs:median(captureRuns.map(x=>x.js.ms)),wasmMedianMs:median(captureRuns.map(x=>x.wasm.ms))}));

 // Exact scalar display arithmetic, including offset subtraction order.
const clockEdges=[NaN,-Infinity,Infinity,-0,0,.001,-.001,999.999,1000,1000.001,1700000000000,8640000000000000,-8640000000000000];
let countdownCases=0;
for(const end of clockEdges)for(const now of clockEdges)for(const offset of clockEdges){
 assert.equal(w.qwiz_countdown_ms(end,now,offset),Math.max(0,end-now-offset));
 assert.equal(w.qwiz_countdown_seconds(end,now,offset),Math.max(0,Math.ceil((end-now-offset)/1000)));
 countdownCases++;
}
for(let i=0;i<10000;i++){
 const now=1700000000000+i*137,end=now+(random()-.5)*120000,offset=(random()-.5)*3000;
 assert.equal(w.qwiz_countdown_ms(end,now,offset),Math.max(0,end-now-offset));
 assert.equal(w.qwiz_countdown_seconds(end,now,offset),Math.max(0,Math.ceil((end-now-offset)/1000)));
 countdownCases++;
}
const displayTicks=Array.from({length:100000},(_,i)=>[1700000000000+((i*197)%120000),1700000000000+(i%80000),i%250-125]);
function countdownBench(native){
 const fn=native?w.qwiz_countdown_seconds:(e,n,o)=>Math.max(0,Math.ceil((e-n-o)/1000));
 const start=performance.now();let checksum=0;
 for(const [end,now,offset] of displayTicks)checksum+=fn(end,now,offset);
 return {ms:performance.now()-start,checksum};
}
for(let i=0;i<4;i++){countdownBench(false);countdownBench(true);}
const countdownRuns=[];
for(let i=0;i<7;i++){const x=countdownBench(i%2===0),y=countdownBench(i%2!==0);assert.equal(x.checksum,y.checksum);countdownRuns.push(i%2===0?{wasm:x.ms,js:y.ms}:{js:x.ms,wasm:y.ms});}
console.log(JSON.stringify({publicCountdown:'passed',countdownCases,countdownRuns,jsMedianMs:median(countdownRuns.map(r=>r.js)),wasmMedianMs:median(countdownRuns.map(r=>r.wasm))}));

 // Public rank bars: one bounded WASM call, no answers or authority.
const rankEdges=[-Infinity,-100,-0,0,.01,.5,1,10,100,Infinity];
let rankCases=0;
function expectedRanks(points){const max=Math.max(1,...points);return points.map(p=>Math.max(0,100*p/max));}
function nativeRanks(points){
 const buf=new Float64Array(w.memory.buffer,w.qwiz_frame_ptr(),15);
 buf.set(points);assert.equal(w.qwiz_rank_percentages(points.length),1);
 return Array.from(buf.subarray(0,points.length));
}
for(const a of rankEdges)for(const b of rankEdges)for(const c of rankEdges){
 const points=[a,b,c];assert.deepEqual(nativeRanks(points),expectedRanks(points));rankCases++;
}
for(let i=0;i<2000;i++){
 const points=Array.from({length:i%16},()=>Math.round((random()-.25)*10000)/10);
 assert.deepEqual(nativeRanks(points),expectedRanks(points));rankCases++;
}
assert.equal(w.qwiz_rank_percentages(16),0);
const rankInputs=Array.from({length:10000},()=>Array.from({length:15},()=>Math.round(random()*1000)/10));
const rankView=new Float64Array(w.memory.buffer,w.qwiz_frame_ptr(),15);
function rankBench(native){
 const start=performance.now();let checksum=0;
 for(const points of rankInputs){
  let result;
  if(native){rankView.set(points);w.qwiz_rank_percentages(points.length);result=Array.from(rankView);}
  else result=expectedRanks(points);
  for(const p of result)checksum+=p;
 }
 return {ms:performance.now()-start,checksum};
}
for(let i=0;i<4;i++){rankBench(false);rankBench(true);}
const rankRuns=[];
for(let i=0;i<7;i++){const a=rankBench(i%2===0),b=rankBench(i%2!==0);assert.equal(a.checksum,b.checksum);rankRuns.push(i%2===0?{wasm:a.ms,js:b.ms}:{js:a.ms,wasm:b.ms});}
console.log(JSON.stringify({publicRank:'passed',rankCases,rankRuns,jsMedianMs:median(rankRuns.map(r=>r.js)),wasmMedianMs:median(rankRuns.map(r=>r.wasm))}));

 // Use the actual loader/formatter in one V8 realm, including JS/WASM
 // copies, SVG path construction, parsed rounded bounds and box formatting.
const geoFixture=publicGeoFixture();
const makeGeo=new Function('window','fetch',source('russia-geo.js')+'\nreturn window.QwizGeo;');
async function geoBuild(native){
 const geo=makeGeo({},async()=>({ok:true,json:async()=>geoFixture}));
 if(native)assert.equal(geo.configureGeometry(module),true);
 const start=performance.now(),value=await geo.loadMap();
 return {ms:performance.now()-start,value};
}
const geoJs=await geoBuild(false),geoWasm=await geoBuild(true);
assert.deepEqual(geoWasm.value,geoJs.value);
assert.equal(w.qwiz_geo_project(2048,.02,.02,45,50),0);
assert.equal(w.qwiz_geo_bounds(2047),0);
for(let i=0;i<4;i++){await geoBuild(false);await geoBuild(true);}
const geoRuns=[];
for(let i=0;i<7;i++){
 const a=await geoBuild(i%2===0),b=await geoBuild(i%2!==0);
 assert.deepEqual(a.value,b.value);
 geoRuns.push(i%2===0?{wasm:a.ms,js:b.ms}:{js:a.ms,wasm:b.ms});
}
console.log(JSON.stringify({publicGeo:'passed',regions:geoJs.value.length,points:geoFixture.arcs.reduce((n,a)=>n+a.length,0),geoRuns,jsMedianMs:median(geoRuns.map(r=>r.js)),wasmMedianMs:median(geoRuns.map(r=>r.wasm)),bufferBytes:4096*8,wasmBytes:bytes.byteLength}));

 // Compare actual production adapters (same V8 realm) with a real WASM module.
const makeSecret=new Function('window',source('secret-code.js')+'\nreturn window.QwizSecretCode;');
const legacySecret=makeSecret({}),nativeSecret=makeSecret({});
assert.equal(nativeSecret.configureSecretState(module),true);
const phases=['ready','prepare','show','answer','result','future',null];
const stamps=['2026-12-17T12:00:00Z','2026-12-17T12:00:01Z',null,'invalid'];
const indices=[0,1,'2',null,undefined,'bad'];
let secretCases=0;
for(const p of phases)for(const q of phases)for(const t of stamps)for(const u of stamps)
for(const i of indices)for(const j of indices)for(const a of [false,true])for(const b of [false,true]){
 const previous={phase:p,server_now:t,index:i,submitted:a},incoming={phase:q,server_now:u,index:j,submitted:b};
 const x={mode:'sequence_memory',secretState:previous},y={...x};
 assert.equal(nativeSecret.accept(y,incoming),legacySecret.accept(x,incoming));
 assert.deepEqual(y.secretState,x.secretState);secretCases++;
}
for(const previous of [{closed:true,mode:'sequence_memory'},{mode:'tug'},{mode:'sequence_memory'}]){
 const x={...previous},y={...previous},incoming={phase:'answer',submitted:true};
 assert.equal(nativeSecret.accept(y,incoming),legacySecret.accept(x,incoming));
 assert.deepEqual(x,y);secretCases++;
}
assert.equal(w.qwiz_secret_decision(5,3,0,1,0,0,1,0),3);
const secretInput=Array.from({length:20000},(_,i)=>[
 {phase:phases[i%5],server_now:stamps[i%4],index:i%6,submitted:i%2===0},
 {phase:phases[(i+1)%5],server_now:stamps[(i+1)%4],index:i%7,submitted:false}
]);
function secretBench(adapter){
 const tr={mode:'sequence_memory'},start=performance.now();let checksum=0;
 for(const [old,next] of secretInput){
  tr.secretState=old;checksum+=Number(adapter.accept(tr,next));checksum+=Number(Boolean(tr.secretState.submitted));
 }
 return {ms:performance.now()-start,checksum};
}
for(let i=0;i<4;i++){secretBench(legacySecret);secretBench(nativeSecret);}
const secretRuns=[];
for(let i=0;i<7;i++){
 const a=secretBench(i%2===0?nativeSecret:legacySecret),b=secretBench(i%2===0?legacySecret:nativeSecret);
 assert.equal(a.checksum,b.checksum);
 secretRuns.push(i%2===0?{wasm:a.ms,js:b.ms}:{js:a.ms,wasm:b.ms});
}
console.log(JSON.stringify({publicSecret:'passed',secretCases,secretRuns,jsMedianMs:median(secretRuns.map(r=>r.js)),wasmMedianMs:median(secretRuns.map(r=>r.wasm))}));

 // Actual stage adapter, strict JS identities and independent legacy oracle.
const stageWindow={},stageDocument={addEventListener(){}};
const roomStage=new Function('window','document',source('stage.js')+'\nreturn window.QwizStage;')(stageWindow,stageDocument);
const generation=s=>typeof s?.question_generation==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s.question_generation)?s.question_generation:null;
function legacyRoomFlags(old,next,ack){
 let flags=0;
 if(next?.phase==='question'&&old?.phase==='question'&&next.room_id===old.room_id&&next.index===old.index&&generation(next)!==generation(old))flags|=1;
 if(next&&old&&next.room_id===old.room_id&&(Number(next.index)<Number(old.index)||(next.phase==='countdown'&&old.phase!=='countdown')))flags|=2;
 if(next&&ack&&next.room_id===ack.room_id&&next.index===ack.index&&next.phase==='question')flags|=4;
 return flags;
}
assert.equal(roomStage.roomReconcileFlags(null,null,null,generation),undefined);
assert.equal(roomStage.configureRoomReconciliation(module),true);
const roomFixtures=[null];
for(const room_id of ['a','b'])for(const phase of ['question','countdown','result','lobby'])
for(const index of [0,1,'1',null,undefined,'bad'])for(const question_generation of [null,'invalid','33333333-3333-4333-8333-333333333333','55555555-5555-4555-8555-555555555555'])
 roomFixtures.push({room_id,phase,index,question_generation});
const ackFixtures=[null,{room_id:'a',index:1},{room_id:'a',index:'1'},{room_id:'b',index:0}];
let roomCases=0;
for(const old of roomFixtures)for(const next of roomFixtures)for(const ack of ackFixtures){
 assert.equal(roomStage.roomReconcileFlags(old,next,ack,generation),legacyRoomFlags(old,next,ack));roomCases++;
}
const roomInputs=Array.from({length:20000},(_,i)=>[roomFixtures[i%roomFixtures.length],roomFixtures[(i*17+3)%roomFixtures.length],ackFixtures[i%ackFixtures.length]]);
function roomBench(native){
 const start=performance.now();let checksum=0;
 for(const [old,next,ack] of roomInputs)checksum+=native?roomStage.roomReconcileFlags(old,next,ack,generation):legacyRoomFlags(old,next,ack);
 return {ms:performance.now()-start,checksum};
}
for(let i=0;i<4;i++){roomBench(false);roomBench(true);}
const roomRuns=[];
for(let i=0;i<7;i++){
 const a=roomBench(i%2===0),b=roomBench(i%2!==0);assert.equal(a.checksum,b.checksum);
 roomRuns.push(i%2===0?{wasm:a.ms,js:b.ms}:{js:a.ms,wasm:b.ms});
}
console.log(JSON.stringify({publicRoomState:'passed',roomCases,roomRuns,jsMedianMs:median(roomRuns.map(r=>r.js)),wasmMedianMs:median(roomRuns.map(r=>r.wasm))}));
