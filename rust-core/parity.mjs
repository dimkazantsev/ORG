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
