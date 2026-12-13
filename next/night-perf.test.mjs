import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const stage=readFileSync(new URL('./stage.js',import.meta.url),'utf8');
const pollStart=src=>src.includes('const finishedPlayerSnapshot=')?src.indexOf('const finishedPlayerSnapshot='):src.indexOf('const periodicPoll=');
const pollCode=src=>src.slice(pollStart(src),src.indexOf('if(!cardPreview)setTimeout',pollStart(src)));
const helper=app.slice(app.indexOf('function recentRoomReadDelay'),app.indexOf('function roomPollOffset'));
function phone(src,{events=true,oldRoom=false,noise=false,mini=false,answered=false,eventAt=5500,realtime=false}={}){
 let now=0,reads=0,eventReads=0,sequence=0;
 const timers=[];
 const ctx={mode:'game',room:{phase:noise||mini?'intermission':'question',has_answer:answered,ends_at:realtime?'2026-12-09T12:00:00Z':null,activity:mini?{type:'round',settings:{arcade_mode:'russia_map'}}:null},roomCode:'ABCD0123',connectionEpoch:1,lastRefresh:0,lastRealtimeStatus:realtime?'SUBSCRIBED':null};
 const snapshot=()=>{ctx.lastRefresh=now;ctx.lastRefreshCode=ctx.roomCode;ctx.lastRefreshEpoch=ctx.connectionEpoch};
 const setTimeout=(fn,delay)=>timers.push({fn,t:now+delay,sequence:sequence++});
 const DateMock={now:()=>now};const math=Object.create(Math);math.random=()=>1/3;
 runInNewContext(helper+pollCode(src)+'periodicPoll();',{
  Date:DateMock,Math:math,ctx,QwizNoiseRound:noise?{isNoise:()=>true,healthy:()=>true}:undefined,navigator:{onLine:true},document:{hidden:false},setTimeout,
  refreshRoom:(show,{queueIfChecking})=>{assert.equal(queueIfChecking,false);reads++;snapshot();}
 });
 if(events)setTimeout(()=>{eventReads++;snapshot();if(oldRoom)ctx.connectionEpoch=2;},eventAt);
 function advance(to){
  while(true){
   timers.sort((a,b)=>a.t-b.t||a.sequence-b.sequence);
   if(!timers.length||timers[0].t>to)break;
   const event=timers.shift();now=event.t;event.fn();
  }
  now=to;return reads+eventReads;
 }
 return {advance};
}
// The baseline can use a real checkout of the preceding release, not a proxy
// for load. CI need not depend on git history because new invariants run alone.
const baseline=process.env.QWIZ_APP_BASELINE?readFileSync(process.env.QWIZ_APP_BASELINE,'utf8'):null;
test('A recent same-room event snapshot avoids 40 duplicate fallback reads without extending the watchdog',()=>{
 const users=Array.from({length:40},()=>phone(app));
 assert.equal(users.reduce((n,u)=>n+u.advance(10000),0),40);
 assert.equal(users.reduce((n,u)=>n+u.advance(11501),0),80,'each phone still polls one regular interval after its authoritative snapshot');
 if(baseline)assert.equal(Array.from({length:40},()=>phone(baseline).advance(10000)).reduce((a,b)=>a+b,0),80);
});
test('A snapshot 2.5 seconds before the scheduled poll also postpones it',()=>{
 const users=Array.from({length:40},()=>phone(app,{eventAt:3500}));
 assert.equal(users.reduce((n,u)=>n+u.advance(6000),0),40);
 assert.equal(users.reduce((n,u)=>n+u.advance(9500),0),80);
});
test('Quiet rooms still poll normally and pre-reconnect snapshots never postpone the next read',()=>{
 assert.equal(phone(app,{events:false}).advance(5999),0);
 assert.equal(phone(app,{events:false}).advance(6000),1);
 assert.equal(phone(app,{oldRoom:true}).advance(6000),2);
});
test('Team progress indexes one grid and skips writes for repeated snapshots',()=>{
 const env={window:{},document:{addEventListener(){}},localStorage:{getItem(){return null}}};
 runInNewContext(stage,env);
 const stageApi=env.window.QwizStage;
 const rows=Array.from({length:15},(_,i)=>({id:'t'+i,position:i+1,answered:1,members:4}));
 let writes=0,query=0;
 const nodes=rows.map((t,i)=>{
  let clip='inset(72% 0px 0px)',count='1',aria=stageApi.habitats[i][1]+': 1 из 4 ответили';
  const fill={style:{set clipPath(x){writes++;clip=x},get clipPath(){return clip}}};
  const text={set textContent(x){writes++;count=String(x)},get textContent(){return count}};
  const art={getAttribute:()=>aria,setAttribute:(name,x)=>{writes++;aria=x}};
  return {dataset:{team:t.id},querySelector:s=>s==='svg'?art:s==='.team-answered'?text:fill};
 });
 const root={querySelectorAll:()=>{query++;return nodes}};
 for(let i=0;i<40;i++)stageApi.patchTeams(root,rows);
 assert.equal(query,40);
 assert.equal(writes,0);
 rows[5].answered=2;
 stageApi.patchTeams(root,rows);
 assert.equal(writes,3);
 stageApi.patchTeams(root,rows);
 assert.equal(writes,3);
 if(process.env.QWIZ_STAGE_BASELINE){
  const e={window:{},document:{addEventListener(){}},localStorage:{getItem(){return null}}};
  runInNewContext(readFileSync(process.env.QWIZ_STAGE_BASELINE,'utf8'),e);
  writes=0;query=0;
  for(let i=0;i<40;i++)e.window.QwizStage.patchTeams(root,rows);
  assert.equal(query,600);
  assert.equal(writes,1800);
 }
});

test('Healthy noise scene reduces full-room fallback reads without changing normal-question cadence',()=>{
 for(const count of [6,40]){
  const regular=Array.from({length:count},()=>phone(app,{events:false})).reduce((a,p)=>a+p.advance(53000),0);
  const noise=Array.from({length:count},()=>phone(app,{events:false,noise:true})).reduce((a,p)=>a+p.advance(53000),0);
  assert.ok(noise<regular/2);
  console.log(`Full room watchdog simulation: ${count} clients, ${regular} -> ${noise}`);
 }
});

test('Full room fallback is reduced for answered and individual mini-game clients',()=>{
 for(const count of [6,40]){
  const reads=opts=>Array.from({length:count},()=>phone(app,{events:false,...opts})).reduce((a,p)=>a+p.advance(60000),0);
  const regular=reads({}),answered=reads({answered:true}),mini=reads({mini:true});
  assert.ok(answered<regular);assert.ok(mini<=regular/2);
  console.log(`60s full-room simulation: ${count} clients, normal ${regular}, answered ${answered}, mini ${mini}`);
 }
});
test('Static geography projector does not issue its discarded RPC',()=>{
 const geo=readFileSync(new URL('./russia-geo.js',import.meta.url),'utf8');
 const screen=geo.slice(geo.indexOf('function mountProjector'),geo.indexOf('function stop(kind)'));
 assert.doesNotMatch(screen,/\.rpc\(/);assert.doesNotMatch(screen,/setInterval\(/);
});

test('Host watchdog anchors to the last verified read and retries after a failure',()=>{
 const src=readFileSync(new URL('./workspace.js',import.meta.url),'utf8');
 const block=src.slice(src.indexOf('  const hostPoll=()=>{'),src.indexOf("  document.addEventListener('qwiz-noise-boundary'"));
 let now=0,timers=[],reads=[];
 const state={roomCode:'ABCD0123',hostRoomVerifiedAt:0,room:{phase:'question'}};
 const math=Object.create(Math);math.random=()=>0;
 runInNewContext(block,{state,Math:math,Date:{now:()=>now},document:{hidden:false},navigator:{onLine:true},window:{},
  setTimeout:(fn,delay)=>{timers.push({fn,t:now+delay});return timers.length;},
  refreshLive:()=>{reads.push(now);state.hostRoomVerifiedAt=now;state.hostRoomError=null;}});
 function move(to){while(timers.length&&timers[0].t<=to){const e=timers.shift();now=e.t;e.fn();}now=to;}
 move(2500);state.hostRoomVerifiedAt=now;move(6500);assert.deepEqual(reads,[]);
 move(9000);assert.deepEqual(reads,[9000]);
 state.hostRoomError='Offline';move(15500);assert.deepEqual(reads,[9000,15500]);
});
test('Host room subscription is idempotent and events coalesce without starvation',()=>{
 const src=readFileSync(new URL('./workspace.js',import.meta.url),'utf8');
 const block=src.slice(src.indexOf('let roomEventTimer=null;'),src.indexOf('function setHostRoomView'));
 let now=0,reads=[],created=0,removed=0,sequence=0;
 const timers=new Map();
 const state={roomCode:'ABCD0123',channel:null,db:{channel(topic){created++;return {topic:'realtime:'+topic,on(){return this;},subscribe(){return this;}}},removeChannel(){removed++;}}};
 const math=Object.create(Math);math.random=()=>0;
 const api=runInNewContext(block+'\n({subscribeRoom,scheduleRoomRefresh});',{state,document:{hidden:false},navigator:{onLine:true},Math:math,Date:{now:()=>now},
  setTimeout:(fn,delay)=>{const id=++sequence;timers.set(id,{fn,t:now+delay});return id;},clearTimeout:id=>timers.delete(id),
  refreshLive:()=>reads.push(now)});
 function move(to){while(true){const next=[...timers].sort((a,b)=>a[1].t-b[1].t)[0];if(!next||next[1].t>to)break;timers.delete(next[0]);now=next[1].t;next[1].fn();}now=to;}
 api.subscribeRoom(state.roomCode);api.subscribeRoom(state.roomCode);assert.equal(created,1);assert.equal(removed,0);
 api.scheduleRoomRefresh();move(100);api.scheduleRoomRefresh();move(250);assert.deepEqual(reads,[250]);
 api.scheduleRoomRefresh();state.roomCode='ABCD0124';api.subscribeRoom(state.roomCode);api.scheduleRoomRefresh();move(500);
 assert.equal(created,2);assert.equal(removed,1);assert.deepEqual(reads,[250,500]);
});

test('Expired phase refresh is discarded after phase change or pause',()=>{
 const block=app.slice(app.indexOf('function deadlinePhaseKey'),app.indexOf('function updateClocks'));
 let reads=0,callback=null;
 const r={code:'ABCD0123',index:1,phase:'question',ends_at:'2026-12-09T12:00:00Z'};
 const ctx={roomCode:r.code,room:r};
 const math=Object.create(Math);math.random=()=>0;
 const schedule=runInNewContext(block+'\nscheduleDeadlineRefresh;',{ctx,Math:math,navigator:{onLine:true},document:{hidden:false},setTimeout:fn=>{callback=fn;return 1},clearTimeout(){},refreshRoom(){reads++}});
 schedule();ctx.room={...r,phase:'result'};callback();assert.equal(reads,0);
 schedule();ctx.room={...ctx.room,paused:true};callback();assert.equal(reads,0);
 ctx.room={...r,index:2};schedule();callback();assert.equal(reads,1);
});
test('Arcade watchdog defers a recent successful action snapshot without postponing recovery twice',async()=>{
 const src=readFileSync(new URL('./arcade.js',import.meta.url),'utf8');
 const block=src.slice(src.indexOf('const poll=()=>{if(tr.closed)'),src.indexOf('fetchState(tr);poll();window.QwizSecretCode'));
 let now=0,timers=[],reads=[];
 const tr={kind:'player',view:{mode:'tug'},lastRead:0,failures:0};
 const math=Object.create(Math);math.random=()=>0;
 runInNewContext(block+'\npoll();',{tr,Math:math,Date:{now:()=>now},navigator:{onLine:true},document:{visibilityState:'visible'},setTimeout:(fn,delay)=>{timers.push({fn,t:now+delay});return timers.length;},fetchState:async()=>{reads.push(now);tr.lastRead=now;}});
 async function move(to){while(timers.length&&timers[0].t<=to){const e=timers.shift();now=e.t;await e.fn();}now=to;}
 await move(3200);tr.lastRead=now;await move(6200);assert.deepEqual(reads,[]);
 await move(9400);assert.deepEqual(reads,[9400]);tr.failures=1;await move(15600);assert.deepEqual(reads,[9400,15600]);
});

test('Host and projector deadline checks are once per phase and do not read while paused or offline',()=>{
 for(const [file,name,stateName,refreshName,end] of [
  ['workspace.js','refreshHostDeadline','state','refreshLive','function scheduleRoomRefresh'],
  ['presenter.js','refreshProjectionDeadline','ctx','refresh','function subscribe']
 ]){
  const src=readFileSync(new URL('./'+file,import.meta.url),'utf8');
  const block=src.slice(src.indexOf('function '+name),src.indexOf(end,src.indexOf('function '+name)));
  const state={},navigator={onLine:true};let reads=0;
  const check=runInNewContext(block+'\n'+name+';',{[stateName]:state,navigator,document:{hidden:false},[refreshName]:()=>reads++});
  const question={code:'ABCD0123',room_id:'room',index:1,phase:'question',ends_at:'2026-12-09T12:00:00Z'};
  for(let i=0;i<100;i++)check(question);
  assert.equal(reads,1);
  check({...question,index:2,paused:true});assert.equal(reads,1);
  navigator.onLine=false;check({...question,index:2});assert.equal(reads,1);
  navigator.onLine=true;check({...question,index:2});assert.equal(reads,2);
  check({...question,index:2,phase:'result'});assert.equal(reads,3);
  check({...question,index:2,phase:'result',ends_at:'2026-12-09T12:01:00Z'});assert.equal(reads,4);
 }
});
test('Geography watchdog checks each expired question once before reverting to bounded polling',()=>{
 const src=readFileSync(new URL('./russia-geo.js',import.meta.url),'utf8');
 const block=src.slice(src.indexOf('t.interval=setInterval(()=>{'),src.indexOf('return true;',src.indexOf('t.interval=setInterval(()=>{')));
 let now=0,tick,reads=[];
 const t={view:{active:true,open:true,index:1,remaining:0,question:{mode:'locate',region:'test'}},deadline:0,lastRead:0,pollOffset:500};
 runInNewContext(block,{t,Date:{now:()=>now},document:{hidden:false},navigator:{onLine:true},root:{querySelector(){return null}},setInterval:fn=>{tick=fn;return 1},fetchView:()=>{reads.push(now);t.lastRead=now;}});
 for(now=250;now<=5250;now+=250)tick();
 assert.deepEqual(reads,[1000]);
 now=5500;tick();assert.deepEqual(reads,[1000,5500]);
 t.view.index=2;now=6500;tick();assert.deepEqual(reads,[1000,5500,6500]);
 t.reading=Promise.resolve();now=12000;tick();assert.equal(reads.length,3);
 t.reading=null;t.view.finished=true;tick();assert.equal(reads.length,3);
});
test('Leaving the player room stops every background game and invalidates the old connection epoch',()=>{
 const block=app.slice(app.indexOf('function clearAnswerClaim('),app.indexOf('function lockClaimControls('))+
  app.slice(app.indexOf('function cleanupRoom(){'),app.indexOf('function connectRoom('));
 const calls=[],ctx={roomCode:'ABCD0123',connectionEpoch:7,deadlineRefreshKey:'old',lastRefreshCode:'ABCD0123',
  answerClaim:{controller:{abort:()=>calls.push('abort-answer')}}};
 const api=runInNewContext(block+'\ncleanupRoom;',{ctx,window:{QwizArcade:{stop:()=>calls.push('arcade')},QwizGeo:{stop:()=>calls.push('geo')},QwizNoiseRound:{stop:()=>calls.push('noise')}},forgetPlayerRoom(){},renderQrPanels(){},clearTimeout(){}});
 api();assert.deepEqual(calls,['abort-answer','arcade','geo','noise']);assert.equal(ctx.answerClaim,null);assert.equal(ctx.connectionEpoch,8);assert.equal(ctx.roomCode,null);assert.equal(ctx.lastRefreshCode,null);assert.equal(ctx.deadlineRefreshKey,null);
});

test('Healthy Realtime substantially reduces ordinary timed-question snapshots with unchanged offline fallback',()=>{
 for(const count of [6,40,100]){
  const reads=opts=>Array.from({length:count},()=>phone(app,{events:false,...opts})).reduce((a,p)=>a+p.advance(60000),0);
  const ordinary=reads({}),live=reads({realtime:true}),answered=reads({realtime:true,answered:true});
  assert.ok(live<=ordinary/2);assert.ok(answered<live);
  console.log(`60s timed-question watchdog: ${count} clients, fallback ${ordinary}, Realtime ${live}, answered ${answered}`);
 }
});

test('Old Realtime channels cannot trigger reads after room switch or rejoining the same room',()=>{
 for(const [file,start,end,stateName,fn,dbName] of [
  ['app.js','function connectRoom(','function signal(','ctx','connectRoom','client'],
  ['workspace.js','function subscribeRoom(','function setHostRoomView','state','subscribeRoom','db']
 ]){
  const src=readFileSync(new URL('./'+file,import.meta.url),'utf8');
  const block=src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
  const channels=[];let reads=0;
  const db={channel(topic){const c={topic:'realtime:'+topic,events:{},on(type,{event},cb){this.events[event]=cb;return this;},subscribe(cb){this.status=cb;return this;}};channels.push(c);return c;},removeChannel(){}};
  const state={roomCode:'ABCD0123',mode:'studio',[dbName]:db};
  const connect=runInNewContext(block+'\n'+fn+';',{[stateName]:state,Math,Date:{now:()=>2000},roomEventTimer:null,clearTimeout(){},scheduleRefresh:()=>reads++,scheduleRoomRefresh:()=>reads++});
  connect(state.roomCode);connect(state.roomCode);assert.equal(channels.length,1);
  channels[0].events.phase();assert.equal(reads,1);
  state.roomCode='ABCD0124';connect(state.roomCode);
  channels[0].events.phase();channels[0].events.team();channels[0].status('CLOSED');assert.equal(reads,1);
  channels[1].events.phase();assert.equal(reads,2);
  state.roomCode='ABCD0123';connect(state.roomCode);
  channels[0].events.phase();channels[0].status('CLOSED');assert.equal(reads,2);
  channels[2].events.phase();assert.equal(reads,3);
  assert.equal(channels.length,3);
 }
});
test('Closing arcade cancels its pending snapshot without changing confirmed actions',()=>{
 const src=readFileSync(new URL('./arcade.js',import.meta.url),'utf8');
 const block=src.slice(src.indexOf('function stop(kind)'),src.indexOf('async function fetchState'));
 let cancelled=0;const tr={readController:{abort(){cancelled++;}},closed:false};
 const ui={player:tr};const stop=runInNewContext(block+'\nstop;',{ui,window:{},clearTimeout(){},clearInterval(){}});
 stop('player');assert.equal(cancelled,1);assert.equal(tr.closed,true);assert.equal(ui.player,null);
});

test('Raw lobby joins only defer redundant refreshes for ready, unassigned random and election players',()=>{
 const block=app.slice(app.indexOf('function connectRoom('),app.indexOf('function signal('));
 const code='ABCD0123', hooks={};
 let reads=0;
 const channel={on(_type,{event},fn){hooks[event]=fn;return this;},subscribe(){return this;}};
 const lobby=()=>({code,phase:'lobby',host:false,me:{id:'player',team_id:null},team_lobby:{mode:'random',confirmed:false}});
 const ctx={client:{channel:()=>channel},roomCode:code,room:lobby(),reconnectRequiresState:false,mode:'game'};
 runInNewContext(block+'\nconnectRoom(ctx.roomCode);',{ctx,scheduleRefresh:()=>reads++});
 const raw={payload:{changed:1}};
 hooks.team(raw);assert.equal(reads,0);
 ctx.room.team_lobby.mode='election';hooks.team(raw);assert.equal(reads,0);
 for(const configure of [
  ()=>{ctx.room.team_lobby.mode='captain';},
  ()=>{ctx.room.team_lobby.confirmed=true;},
  ()=>{ctx.room.team_lobby.can_vote=true;},
  ()=>{ctx.room.team_lobby.my_captain=true;},
  ()=>{ctx.room.me.team_id='team';},
  ()=>{ctx.room.host=true;},
  ()=>{ctx.room.phase='question';},
  ()=>{ctx.room=null;},
  ()=>{ctx.room.code='STALE';},
  ()=>{ctx.reconnectRequiresState=true;},
  ()=>{ctx.mode='studio';},
 ]){
  ctx.room=lobby();ctx.reconnectRequiresState=false;ctx.mode='game';
  configure();const before=reads;hooks.team(raw);assert.equal(reads,before+1);
 }
 ctx.room=lobby();ctx.reconnectRequiresState=false;ctx.mode='game';
 const before=reads;
 hooks.team({payload:{changed:true}});hooks.team();hooks.phase();
 assert.equal(reads,before+3);
 ctx.roomCode='STALE';hooks.team(raw);assert.equal(reads,before+3);
});

test('A confirmed final screen issues no periodic room reads; a new room or epoch can recover',()=>{
 const first=app.indexOf('const finishedPlayerSnapshot=');
 const start=first<0?app.indexOf('const periodicPoll='):first;
 const end=app.indexOf(' ctx.clock=setInterval',start);
 const source=app.slice(start,end);
 const code='ABCD0123',next='ABCD0124';
 let now=10000,reads=0;const timers=[];
 const ctx={mode:'game',room:{code,phase:'finished'},roomCode:code,connectionEpoch:1,lastRefreshEpoch:1,lastRefreshCode:code,lastRefresh:0};
 const setTimeout=(fn,delay)=>timers.push({fn,at:now+delay});
 const math=Object.create(Math);math.random=()=>0;
 runInNewContext(helper+source,{ctx,Math:math,Date:{now:()=>now},document:{hidden:false},navigator:{onLine:true},cardPreview:false,
  setTimeout,roomPollOffset:()=>0,refreshRoom:()=>{reads++;ctx.lastRefresh=now;ctx.lastRefreshCode=ctx.roomCode;ctx.lastRefreshEpoch=ctx.connectionEpoch;}});
 const advance=to=>{while(timers.length&&timers[0].at<=to){const p=timers.shift();now=p.at;p.fn()}now=to;};
 advance(70000);assert.equal(reads,0,'no boot or periodic reads for a verified terminal snapshot');
 ctx.connectionEpoch=2;
 advance(75000);assert.equal(reads,1,'an unverified reconnect can recover');
 ctx.roomCode=next;ctx.room={code:next,phase:'lobby'};
 advance(88000);assert.equal(reads,2,'switching games keeps normal polling');
});
