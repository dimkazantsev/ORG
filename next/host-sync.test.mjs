import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const source=readFileSync(new URL('./workspace.js',import.meta.url),'utf8');
const code='A1B2C3D4', nextCode='AA22BB44';
const room=(phase='lobby',roomCode=code)=>({code:roomCode,room_id:roomCode,phase,control_revision:'rev-'+phase});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(read,write){
 const messages=[], updates=[], events=[], deadlines=new Map();
 const state={roomCode:code,room:room(),db:{rpc(method,args){
  return method==='qwiz_party_state'?read(args.p_code):write(args);
 }},channel:{send(e){events.push(e);return Promise.resolve()}}};
 const vm=runInNewContext(source.slice(source.indexOf('async function refreshLive('),source.indexOf('function updateLiveMarkup'))+
 source.slice(source.indexOf('const pendingRoomControls='),source.indexOf('let audienceWindow='))+
 '\n;({refreshLive,control,isBusy:()=>controlBusyFor(state.room)})',{
  state,roomEventTimer:null,AbortController,queueMicrotask,confirm:()=>true,disable(){},roomReadiness(){},
  setTimeout(fn,ms){const id=Symbol();deadlines.set(id,{fn,ms});return id;},
  clearTimeout(id){deadlines.delete(id)},
  renderLive(s){updates.push(s)},msg(id,text,error){messages.push({id,text,error})},
  rpc:async(method,args)=>(await state.db.rpc(method,args)).data,
  QwizStage:{phaseLabel:x=>x}
 });
 return {...vm,state,messages,updates,events,deadlines};
}
test('start waits for server phase even when a pre-start poll is in flight',async()=>{
 const stale=deferred(), fresh=deferred();let reads=0,writes=0;
 const f=fixture(()=>++reads===1?stale.promise:fresh.promise,async()=>{writes++;return {data:{}};});
 const before=f.refreshLive();
 const start=f.control('start');await tick();
 assert.equal(f.isBusy(),true,'the host must not receive a false failure while the old poll is pending');
 assert.equal(reads,1);
 stale.resolve({data:room()});await tick();
 assert.equal(reads,2);
 assert.equal(f.isBusy(),true);
 fresh.resolve({data:room('countdown')});
 await Promise.all([start,before]);
 assert.equal(f.state.room.phase,'countdown');
 assert.equal(writes,1);
 assert.equal(f.events.length,1);
 assert.equal(f.messages.some(x=>x.error),false);
 assert.match(f.messages.at(-1).text,/Запуск подтверждён/);
});

test('40 duplicate background refreshes share one server read',async()=>{
 const pending=deferred();let reads=0;
 const f=fixture(()=>{reads++;return pending.promise;});
 const checks=Array.from({length:40},()=>f.refreshLive());
 pending.resolve({data:room()});
 await Promise.all(checks);await tick();
 assert.equal(reads,1);
});

test('switching rooms during a poll waits for the new room and ignores the old one',async()=>{
 const stale=deferred(), fresh=deferred();const reads=[];
 const f=fixture(c=>{reads.push(c);return c===code?stale.promise:fresh.promise;});
 const before=f.refreshLive();f.state.roomCode=nextCode;
 const switched=f.refreshLive();
 stale.resolve({data:room()});await tick();
 assert.deepEqual(reads,[code,nextCode]);
 assert.equal(f.updates.length,0);
 fresh.resolve({data:room('countdown',nextCode)});
 const latest=await switched;await before;
 assert.equal(latest?.code,nextCode);
 assert.equal(f.state.room.code,nextCode);
});

test('stalled control unlocks and checks the room without retrying the write',async()=>{
 let writes=0,reads=0,signal;const never=deferred();
 const f=fixture(async()=>{reads++;return {data:room('countdown')};},()=>{
  writes++;return {then:never.promise.then.bind(never.promise),abortSignal(value){signal=value;return this}};
 });
 const start=f.control('start');await tick();
 const deadline=[...f.deadlines.values()].find(x=>x.ms===10000);
 assert.ok(deadline,'control needs a bounded wait');
 deadline.fn();
 await start;
 assert.equal(signal?.aborted,true);
 assert.equal(f.isBusy(),false);
 assert.equal(reads,1);
 assert.equal(writes,1);
 assert.equal(f.state.room.phase,'countdown');
 assert.equal(f.events.length,1);
 assert.match(f.messages.at(-1).text,/Запуск подтверждён/);
});

test('projector skips overlapping background polls but preserves a phase signal',async()=>{
 const src=readFileSync(new URL('./presenter.js',import.meta.url),'utf8');
 const first=deferred(), next=deferred(), seen=[];
 let reads=0;
 const ctx={client:{rpc(){return ++reads===1?first.promise:next.promise;}}};
 const {refresh}=runInNewContext(src.slice(src.indexOf('async function refresh('),src.indexOf('function scheduleProjectionRefresh('))+'\n;({refresh})',{
  ctx,room:code,presenterEventTimer:null,projectionPollTimer:null,navigator:{onLine:true},document:{hidden:false},
  roomFailure:()=>'',scheduleProjectionPoll(){},AbortController,queueMicrotask,setTimeout,clearTimeout,
  render:data=>seen.push(data.phase),clearError(){},showError:e=>assert.fail(e)
 });
 let pending=refresh();
 await Promise.all(Array.from({length:40},()=>refresh({queueIfChecking:false})));
 first.resolve({data:room('lobby')});await pending;await tick();
 assert.equal(reads,1,'only an explicit phase signal needs a follow-up read');
 const slow=deferred();ctx.client.rpc=()=>{reads++;return reads===2?slow.promise:next.promise;};
 pending=refresh();
 await refresh();
 await refresh();
 slow.resolve({data:room('lobby')});await pending;await tick();
 assert.equal(reads,3);
 next.resolve({data:room('question')});await tick();
 assert.deepEqual(seen,['lobby','lobby','question']);
});

test('player keeps answers locked until a snapshot requested after reconnection',async()=>{
 const src=readFileSync(new URL('./app.js',import.meta.url),'utf8');
 const old=deferred(), fresh=deferred(), seen=[], health=[];
 let reads=0;
 const ctx={roomCode:code,client:{},connectionEpoch:0},navigator={onLine:true};
 const {refreshRoom}=runInNewContext(src.slice(src.indexOf('async function refreshRoom('),src.indexOf('async function joinRoom('))+'\n;({refreshRoom})',{
  ctx,navigator,document:{hidden:false},queueMicrotask,notice(){}, updateConnectionHealth:ok=>health.push(ok),
  fetchRoomSnapshot:()=>++reads===1?old.promise:fresh.promise,dataState:data=>seen.push(data.phase)
 });
 const pending=refreshRoom(false);
 // Browser briefly goes offline, then online again before the old read settles.
 navigator.onLine=false;ctx.connectionEpoch++;
 navigator.onLine=true;
 const reconnect=refreshRoom(false);
 old.resolve(room('lobby'));await tick();
 assert.equal(reads,2);
 assert.deepEqual(seen,[],'old snapshot must not be rendered');
 assert.deepEqual(health,[],'old snapshot must not unlock answers');
 fresh.resolve(room('question'));await Promise.all([pending,reconnect]);
 assert.deepEqual(seen,['question']);
 assert.deepEqual(health,[true]);
});

test('periodic player polling does not queue while a snapshot is pending, but a phase update does',async()=>{
 const src=readFileSync(new URL('./app.js',import.meta.url),'utf8');
 const ctx={roomCode:code,client:{},connectionEpoch:0};
 const seen=[], pendingReads=[];
 const {refreshRoom}=runInNewContext(src.slice(src.indexOf('async function refreshRoom('),src.indexOf('async function joinRoom('))+'\n;({refreshRoom})',{
  ctx,navigator:{onLine:true},document:{hidden:false},queueMicrotask,notice(){},updateConnectionHealth(){},
  fetchRoomSnapshot:()=>{const next=deferred();pendingReads.push(next);return next.promise},
  dataState:data=>seen.push(data.phase)
 });
 const first=refreshRoom(false);
 const periodic=Array.from({length:40},()=>refreshRoom(false,{queueIfChecking:false}));
 pendingReads[0].resolve(room('lobby'));await tick();
 assert.equal(pendingReads.length,1,'background timer must not queue the second read');
 await Promise.all([first,...periodic]);
 const second=refreshRoom(false);
 const event=refreshRoom(false);
 pendingReads[1].resolve(room('lobby'));await tick();
 assert.equal(pendingReads.length,3,'explicit update must preserve the follow-up read');
 pendingReads[2].resolve(room('question'));
 await Promise.all([second,event]);
 assert.deepEqual(seen,['lobby','lobby','question']);
});

test('host ignores a read from before reconnection and obtains a fresh snapshot',async()=>{
 const old=deferred(),fresh=deferred();let reads=0;
 const f=fixture(()=>++reads===1?old.promise:fresh.promise);
 const first=f.refreshLive();
 f.state.connectionEpoch=1;
 const next=f.refreshLive(true);
 old.resolve({data:room('lobby')});await tick();
 assert.equal(reads,2);assert.equal(f.updates.length,0);
 fresh.resolve({data:room('question')});
 await Promise.all([first,next]);
 assert.equal(f.state.room.phase,'question');
 assert.equal(f.updates.length,1);
});
test('urgent player refresh preempts slow fallback without extending the deadline',()=>{
 const src=readFileSync(new URL('./app.js',import.meta.url),'utf8');
 const ctx={roomCode:code,connectionEpoch:1},timers=new Map();let now=0,reads=0;
 const schedule=runInNewContext(src.slice(src.indexOf('function scheduleRefresh('),src.indexOf('async function refreshRoom('))+';scheduleRefresh',{
  ctx,document:{hidden:false},navigator:{onLine:true},Date:{now:()=>now},setTimeout(fn,ms){const id=Symbol();timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);},refreshRoom(){reads++;}
 });
 schedule(2500);now=20;schedule(100);
 assert.equal(timers.size,1);assert.equal([...timers.values()][0].ms,100);
 schedule(500);assert.equal([...timers.values()][0].ms,100);
 [...timers.values()][0].fn();assert.equal(reads,1);
 schedule(100);ctx.connectionEpoch++;
 [...timers.values()].at(-1).fn();assert.equal(reads,1);
});
test('projector ignores a snapshot from before a reconnect',async()=>{
 const src=readFileSync(new URL('./presenter.js',import.meta.url),'utf8');
 const old=deferred(),fresh=deferred(),seen=[];let reads=0;
 const ctx={client:{rpc(){return ++reads===1?old.promise:fresh.promise;}}};
 const {refresh}=runInNewContext(src.slice(src.indexOf('async function refresh('),src.indexOf('function scheduleProjectionRefresh('))+'\n;({refresh})',{
  ctx,room:code,presenterEventTimer:null,projectionPollTimer:null,navigator:{onLine:true},document:{hidden:false},
  roomFailure:()=>'',scheduleProjectionPoll(){},AbortController,queueMicrotask,setTimeout,clearTimeout,
  render:data=>seen.push(data.phase),clearError(){},showError:e=>assert.fail(e)
 });
 const before=refresh();ctx.connectionEpoch=1;await refresh();
 old.resolve({data:room('lobby')});await before;await tick();
 assert.equal(reads,2);assert.deepEqual(seen,[]);
 fresh.resolve({data:room('question')});await tick();
 assert.deepEqual(seen,['question']);
});


for(const [file,start,end,read] of [
 ['app.js','function scheduleRefresh(','async function refreshRoom(','refreshRoom'],
 ['presenter.js','function scheduleProjectionRefresh(','function scheduleProjectionPoll(','refresh'],
]){
 test(file+' avoids event reads while backgrounded or offline',()=>{
  const src=readFileSync(new URL('./'+file,import.meta.url),'utf8');
  const timers=new Map(),document={hidden:true},navigator={onLine:true};
  const ctx={roomCode:code,connectionEpoch:1};
  let reads=0;
  const run=runInNewContext(
   src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)))+
   (file==='app.js'?';scheduleRefresh':';scheduleProjectionRefresh'),
   {ctx,room:code,presenterEventTimer:null,document,navigator,[read](){reads++;},
    setTimeout(fn){const id=Symbol();timers.set(id,fn);return id;},
    clearTimeout(id){timers.delete(id);}});
  const flush=()=>{for(const [id,fn] of timers){timers.delete(id);fn();}};
  // Phase/team broadcasts can arrive even when a browser is in a background tab.
  for(let phone=0;phone<40;phone++)run(500);
  assert.equal(timers.size,0,'no background event timer is necessary');
  document.hidden=false;navigator.onLine=false;run(500);
  assert.equal(timers.size,0,'no event timer when offline');
  navigator.onLine=true;run(500);assert.equal(timers.size,1);
  document.hidden=true;flush();assert.equal(reads,0,'hide after queueing also saves a request');
  document.hidden=false;run(500);navigator.onLine=false;flush();
  assert.equal(reads,0,'disconnect after queueing also saves a request');
  navigator.onLine=true;run(100);run(100);flush();
  assert.equal(reads,1,'foreground event still triggers one coalesced read');
 });
}
