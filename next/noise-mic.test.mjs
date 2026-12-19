import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=name=>readFileSync(new URL('./'+name,import.meta.url),'utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
function setup(){
 const doc=new EventTarget(),page=new EventTarget();
 doc.hidden=false;
 const track=new EventTarget();
 track.count=0;track.stop=()=>{track.count++;};
 const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
 const contexts=[],nodes=[],states=[],samples=[];
 class Audio{
  constructor(){contexts.push(this);this.currentTime=10;this.state='suspended';this.audioWorklet={addModule:async()=>{}};}
  async resume(){this.state='running';}
  async close(){this.state='closed';}
  createMediaStreamSource(){return {connect(){},disconnect(){}};}
 }
 class Node{
  constructor(){nodes.push(this);this.port={};}
  connect(){}
  disconnect(){}
 }
 const ctx=vm.createContext({URL,location:{href:'https://example.test/next/'},document:doc,performance:{now:()=>24000},
  navigator:{mediaDevices:{getUserMedia:async opts=>{assert.equal(opts.video,false);return stream;}}},
  AudioContext:Audio,AudioWorkletNode:Node,addEventListener:(...a)=>page.addEventListener(...a),removeEventListener:(...a)=>page.removeEventListener(...a)});
 for(const name of ['noise-score.js','noise-capture.js','noise-mic.js'])vm.runInContext(source(name),ctx);
 const create=opts=>ctx.QwizNoiseMic.create({onState:s=>states.push(s),onSample:s=>samples.push(s),...opts});
 return {doc,page,track,stream,create,contexts,nodes,states,samples,ctx};
}
test('Permission starts only on request; pagehide releases hardware and the context',async()=>{
 const t=setup(),mic=t.create();
 assert.equal(t.contexts.length,0);
 assert.ok(await mic.start());
 t.nodes[0].port.onmessage({data:{power:.003,peak:.15,end:9.95}});
 assert.ok(Math.abs(t.samples[0].end-23950)<.001);
 t.nodes[0].port.onmessage({data:{power:.003,peak:.15,end:8}});
 assert.equal(t.samples.length,1);
 t.page.dispatchEvent(new Event('pagehide'));
 assert.equal(t.track.count,1);
 assert.equal(t.contexts[0].state,'closed');
 assert.equal(mic.state,'off');
 assert.equal(t.nodes[0].port.onmessage,null);
 mic.destroy();
});
test('Permission arriving after the round ended stops the stream on arrival',async()=>{
 const t=setup();let allow;
 const mic=t.create({media:{getUserMedia:()=>new Promise(r=>allow=r)}});
 const start=mic.start();mic.stop();allow(t.stream);
 assert.equal(await start,false);
 assert.equal(t.track.count,1);
 assert.equal(t.nodes.length,0);
 mic.destroy();
});
test('Denied permission does not trigger another request',async()=>{
 const t=setup();let attempts=0;
 const mic=t.create({media:{async getUserMedia(){attempts++;throw Object.assign(Error(),{name:'NotAllowedError'});}}});
 assert.equal(await mic.start(),false);
 assert.equal(mic.state,'denied');
 assert.equal(attempts,1);
 assert.equal(t.contexts[0].state,'closed');
 mic.destroy();
});
test('Classification counts one sample per time bin and rejects invalidated capture',()=>{
 const {ctx}=setup(),n=ctx.QwizNoiseScore,c=ctx.QwizNoiseCapture.create(n.timeline(0,'hall',['a','b'],5));
 const noise=(p,end)=>c.add({power:p,peak:.04},end);
 for(let i=0;i<15;i++)noise(.0001,17200+200*i);
 for(let i=0;i<25;i++){noise(i<20?.00014:.0004,20200+200*i);noise(.00001,20200+200*i);}
 assert.deepEqual(plain(c.snapshot(0)),{quiet:20,observed:25});
 c.invalidate(26000);
 for(let i=0;i<25;i++)noise(.0001,27200+200*i);
 assert.equal(c.snapshot(1),null);
});
test('Worklet publishes a level every 200 milliseconds, never a sample array',()=>{
 let Processor;
 const scope=vm.createContext({
  AudioWorkletProcessor:class{constructor(){this.messages=[];this.port={postMessage:x=>this.messages.push(x)};}},
  sampleRate:1000,currentFrame:0,registerProcessor:(_,cls)=>{Processor=cls;},
 });
 vm.runInContext(source('noise-meter-worklet.js'),scope);
 const p=new Processor(),frame=Array.from({length:128},(_,i)=>(i%2?.1:-.1));
 p.process([[frame]]);
 assert.equal(p.messages.length,0);
 scope.currentFrame=128;p.process([[frame]]);
 assert.equal(p.messages.length,1);
 assert.equal(p.messages[0].end,.2);
 assert.ok(Math.abs(p.messages[0].power-.01)<.000001);
 assert.deepEqual(Object.keys(p.messages[0]),['power','peak','end']);
});

test('Quiet but live input after calibration counts; missing data and digital-zero calibration do not',()=>{
 const {ctx}=setup(),n=ctx.QwizNoiseScore,s=n.timeline(0,'devices',['a'],5),c=ctx.QwizNoiseCapture.create(s);
 for(let i=0;i<15;i++)c.add({power:1e-9,peak:.00004},17200+200*i);
 for(let i=0;i<25;i++)c.add({power:i<20?0:1e-7,peak:i<20?0:.001},20200+200*i);
 assert.deepEqual(plain(c.snapshot(0)),{quiet:20,observed:25});
 const blank=ctx.QwizNoiseCapture.create(s);
 for(let i=0;i<15;i++)blank.add({power:0,peak:0},17200+200*i);
 for(let i=0;i<25;i++)blank.add({power:0,peak:0},20200+200*i);
 assert.equal(blank.snapshot(0),null);
 assert.match(blank.diagnostic(0),/тихий фон/);
});

test('Optional Rust module is passed to the worklet and cloning failure falls back without a second permission request',async()=>{
 const t=setup(),module={compiled:true},attempts=[];
 class Node{
  constructor(audio,name,options){attempts.push(options);if(options.processorOptions)throw Error('DataCloneError');this.port={};}
  connect(){} disconnect(){}
 }
 const mic=t.create({rustModule:module,Node});
 assert.ok(await mic.start());
 assert.equal(attempts.length,2);
 assert.equal(attempts[0].processorOptions.rustModule,module);
 assert.equal(attempts[1].processorOptions,undefined);
 assert.equal(t.contexts.length,1);
 mic.destroy();
 assert.equal(t.track.count,1);
});
