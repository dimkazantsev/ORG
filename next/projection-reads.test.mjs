import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('./presenter.js',import.meta.url),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(src=source){
 let time=0, reads=[], nodes=new Map(), events={}, fail=false, deadlines=5;
 const math=Object.create(Math);math.random=()=>0;
 const schedule=(fn,ms)=>{const id=Symbol();nodes.set(id,{fn,t:time+ms});return id;};
 const doc={hidden:false,addEventListener:(event,fn)=>{events[event]=fn;}};
 const ctx={lastReleaseAttempt:0,last:null,client:{rpc(method){
  assert.equal(method,'qwiz_party_projection');
  reads.push(time);
  return Promise.resolve(fail?{error:Error('Offline')}:{data:{code:'ABCDEF00',index:0,phase:'question',ends_at:new Date(60000).toISOString(),server_now:new Date(time).toISOString()}});
 }}};
 const env={ctx,room:'ABCDEF00',AbortController,Math:math,Date:class extends Date{static now(){return time;}},
  document:doc,navigator:{onLine:true},window:{addEventListener:(event,fn)=>{events[event]=fn;}},
  setTimeout:schedule,clearTimeout:id=>nodes.delete(id),
  setInterval(fn,ms){const tick=()=>{fn();schedule(tick,ms);};schedule(tick,ms);},
  updateProjectorClock(){return deadlines;},syncQuestionAudio(){},showError(){},clearError(){},render(){}};
 const sync=src.slice(Math.min(src.indexOf('async function refresh('),src.indexOf('let presenterEventTimer')),src.indexOf('function subscribe()'));
 const init=src.slice(src.indexOf('// Realtime phase broadcasts remain immediate'),src.indexOf("window.addEventListener('resize'"));
 const api=runInNewContext(sync+'\nfunction install(){\n'+init+'\n({refresh,scheduleProjectionRefresh,install});',env);
 api.install();
 const move=async at=>{
  while(true){
   const [id,value]=[...nodes.entries()].sort((a,b)=>a[1].t-b[1].t)[0]??[];
   if(!value||value.t>at)break;
   nodes.delete(id);time=value.t;value.fn();await settle();
  }
  time=at;
 };
 return {move,reads,doc,events,api,fail(v){fail=v;},deadline(n){deadlines=n;},online(v){env.navigator.onLine=v;}};
}
test('An event snapshot leaves no duplicate timer read and the fallback returns after 6.5 s',async()=>{
 async function scenario(src){
  const f=fixture(src);await f.move(3950);f.api.scheduleProjectionRefresh();await f.move(8600);return f;
 }
 const changed=await scenario(source);
 assert.deepEqual(changed.reads,[4200]);
 await changed.move(10699);assert.deepEqual(changed.reads,[4200]);
 await changed.move(10700);assert.deepEqual(changed.reads,[4200,10700]);
 if(process.env.QWIZ_PROJECTION_BASELINE){
  const before=await scenario(readFileSync(process.env.QWIZ_PROJECTION_BASELINE,'utf8'));
  assert.deepEqual(before.reads,[4200,4500]);
  console.log('same 8.6 s projection fixture: '+before.reads.length+' → 1 projection RPCs');
 }
});
test('A phase snapshot 4 seconds before the watchdog postpones the redundant read',async()=>{
 const f=fixture();await f.move(2250);f.api.scheduleProjectionRefresh();await f.move(8999);
 assert.deepEqual(f.reads,[2500]);await f.move(9000);assert.deepEqual(f.reads,[2500,9000]);
});
test('A burst of events shares a single bounded refresh',async()=>{
 const f=fixture();await f.move(1000);f.api.scheduleProjectionRefresh();await f.move(1100);f.api.scheduleProjectionRefresh();await f.move(1250);assert.deepEqual(f.reads,[1250]);
});
test('A direct refresh covers a pending phase notification',async()=>{
 const f=fixture();await f.move(1000);f.api.scheduleProjectionRefresh();await f.move(1100);await f.api.refresh();await f.move(1300);assert.deepEqual(f.reads,[1100]);
});
test('Quiet projection keeps the 6.5 s fallback',async()=>{
 const f=fixture();await f.move(12999);assert.deepEqual(f.reads,[6500]);
 await f.move(13000);assert.deepEqual(f.reads,[6500,13000]);
});
test('A failed projection read backs off; healthy visibility and reconnect stay immediate',async()=>{
 const f=fixture();
 await f.move(4070);await f.api.refresh();
 f.fail(true);await f.move(4190);await f.api.refresh();
 f.fail(false);await f.move(4500);f.events.visibilitychange();await settle();
 assert.deepEqual(f.reads,[4070,4190]);
 await f.move(6189);assert.deepEqual(f.reads,[4070,4190]);
 await f.move(6190);assert.deepEqual(f.reads,[4070,4190,6190]);
 f.doc.hidden=true;await f.move(13200);assert.equal(f.reads.length,3);
 f.doc.hidden=false;f.events.visibilitychange();await settle();assert.equal(f.reads.at(-1),13200);
 f.online(false);await f.move(13500);f.online(true);f.events.online();await settle();
 assert.equal(f.reads.at(-1),13500);
});
test('Deadline and phase-event reads are not deferred by a recent snapshot',async()=>{
 const f=fixture();await f.move(4100);await f.api.refresh();
 f.deadline(0);await f.move(4200);assert.deepEqual(f.reads,[4100,4200]);
 f.deadline(5);await f.move(4260);f.api.scheduleProjectionRefresh();
 await f.move(4511);assert.equal(f.reads.at(-1),4510);
});

function discoveryFixture(){
 let time=0, nextId=0;
 const schedule=new Map(), calls=[], elements=new Map();
 const $=id=>{
  if(!elements.has(id))elements.set(id,{textContent:'',hidden:false,disabled:true,value:'',href:''});
  return elements.get(id);
 };
 const document={hidden:false},navigator={onLine:true};
 const sdk={rpc(method,args){
  assert.ok(['qwiz_audience_active_room','qwiz_party_projection_read'].includes(method));
  let resolve;
  const promise=new Promise(done=>{resolve=done;});
  const call={at:time,method,args,resolve};
  calls.push(call);
  return {then:promise.then.bind(promise),abortSignal(signal){call.signal=signal;return promise;}};
 }};
 const add=(fn,ms,repeat=false)=>{
  const id=++nextId;schedule.set(id,{fn,at:time+ms,ms,repeat});return id;
 };
 const env={
  $,ctx:{client:sdk},location:{href:'https://example.test/next/presenter.html'},URL,AbortController,
  window:{supabase:{createClient(){return sdk;}}},document,navigator,
  roomPattern:/^[A-F0-9]{8}$/,joinHref:code=>'https://example.test/next/'+code,
  qr(){},rememberRoom(){},openJoinQr(){},
  setTimeout:(fn,ms)=>add(fn,ms),clearTimeout:id=>schedule.delete(id),setInterval:(fn,ms)=>add(fn,ms,true)
 };
 runInNewContext(source.slice(source.indexOf('function setup('),source.indexOf('function tone('))+'\nsetup();',env);
 async function move(target){
  for(;;){
   const [id,job]=[...schedule.entries()].sort((a,b)=>a[1].at-b[1].at)[0]??[];
   if(!job||job.at>target)break;
   time=job.at;
   if(job.repeat)job.at+=job.ms;else schedule.delete(id);
   job.fn();await settle();
  }
  time=target;
 }
 const times=()=>calls.filter(x=>x.method==='qwiz_audience_active_room').map(x=>x.at);
 return {$,document,navigator,calls,move,times};
}
const foundRoom=(code='ABCDEF01')=>({data:{code,phase:'lobby',title:'Тестовая игра'}});

test('Projector auto discovery aborts a hung request, ignores its stale reply and uses only the existing next poll',async()=>{
 const f=discoveryFixture(),first=f.calls[0];
 assert.deepEqual(f.times(),[0]);
 await f.move(6499);assert.equal(first.signal?.aborted,false);
 await f.move(6500);assert.equal(first.signal.aborted,true);
 assert.match(f.$('projectionAutoStatus').textContent,/Общий QR работает/);
 assert.equal(f.$('projectionSetupQrLink').href,'https://example.test/next/');
 await f.move(7999);assert.deepEqual(f.times(),[0]);
 await f.move(8000);assert.deepEqual(f.times(),[0,8000]);
 f.calls[1].resolve(foundRoom());await settle();
 first.resolve(foundRoom('00000000'));await settle();
 assert.equal(f.$('projectionActiveCode').textContent,'ABCDEF01');
 assert.equal(f.$('projectionSetupQrLink').href,'https://example.test/next/ABCDEF01');
 assert.equal(f.calls[1].signal.aborted,false);
 await f.move(14500);assert.equal(f.calls[1].signal.aborted,false);
});

test('Discovery preserves the last confirmed QR through a timeout and skips hidden or offline slots',async()=>{
 const f=discoveryFixture();
 f.calls[0].resolve(foundRoom());await settle();await f.move(14500);
 assert.equal(f.calls[1].signal.aborted,true);
 assert.equal(f.$('projectionActiveCode').textContent,'ABCDEF01');
 assert.equal(f.$('projectionOpenGame').disabled,false);
 f.document.hidden=true;await f.move(16000);
 f.document.hidden=false;f.navigator.onLine=false;await f.move(24000);
 assert.deepEqual(f.times(),[0,8000]);
 f.navigator.onLine=true;await f.move(32000);
 assert.deepEqual(f.times(),[0,8000,32000]);
});

test('Manual room selection cancels concurrent discovery without scheduling another auto search',async()=>{
 const f=discoveryFixture();
 f.$('projectionCode').value='ABCDEF02';
 const submitted=f.$('projectionJoin').onsubmit({preventDefault(){}});
 f.calls[1].resolve(foundRoom('ABCDEF02'));await submitted;
 assert.equal(f.calls[0].signal.aborted,true);
 f.calls[0].resolve(foundRoom());await settle();await f.move(16000);
 assert.deepEqual(f.times(),[0]);
 assert.equal(f.$('projectionActiveCode').textContent,'ABCDEF02');
});
