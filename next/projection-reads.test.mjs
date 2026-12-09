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
