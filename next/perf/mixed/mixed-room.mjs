import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';
import {percentile} from '../browser/metrics.mjs';

const source=(name)=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');
const extract=(text,head,tail)=>{
 const start=text.indexOf(head),end=text.indexOf(tail,start+head.length);
 assert(start>=0&&end>start,'The production fixture markers changed: '+head);
 return text.slice(start,end);
};
const player=source('app.js'),teacher=source('workspace.js'),projector=source('presenter.js');
const shared=source('room-read.js');
const answerClaims=player.includes('function ownsAnswerClaim(');
const questionGenerations=player.includes('function questionGeneration(');
const projectionBackoff=projector.includes('function roomFailure(');
const projectionClockDeclaration=projector.match(/^const projectionPollMs=.*?;$/m)?.[0];
assert(projectionClockDeclaration,'Projection poll declaration missing');
const modules={
 player: [
  extract(player,'async function fetchRoomSnapshot(','// Player RPCs'),
  extract(player,'function connectRoom(','function signal('),
  extract(player,'function scheduleRefresh(','function exitUnavailablePlayerRoom('),
  questionGenerations?extract(player,'function questionGeneration(','function dataState('):'',
  extract(player,answerClaims?'const answerButtons=':'async function submitAnswer(','async function submitRichAnswer('),
  answerClaims?"Object.defineProperty(ctx,'answerPending',{get(){return ownsAnswerClaim(ctx.answerClaim)}});":'',
  '\n({connect:connectRoom,refresh:()=>refreshRoom(false,{queueIfChecking:false}),submit:()=>submitAnswer(0),idle:()=>!ctx.refreshing&&!ctx.answerPending,view:()=>ctx.room})'
 ].join('\n'),
 teacher:[
  extract(teacher,'let roomEventTimer=null;','function setHostRoomView('),
  extract(teacher,'async function refreshLive(','function updateLiveMarkup('),
  '\n({connect:subscribeRoom,refresh:()=>refreshLive(false),idle:()=>!state.roomRead,view:()=>state.room})'
 ].join('\n'),
 projector:[
  'let presenterEventTimer=null,projectionPollTimer=null,projectionClockTimer=null;'+projectionClockDeclaration,
  projectionBackoff?extract(projector,'function roomFailure(','async function refresh({queueIfChecking'):'',
  extract(projector,'async function refresh({queueIfChecking','function scheduleProjectionPoll(')
   .replace(/^(?:let presenterEventTimer|const projectionPollMs)=.*?;\s*$/gm,''),
  extract(projector,'function scheduleProjectionPoll(','function refreshProjectionDeadline('),
  extract(projector,'function subscribe(){','async function init('),
  '\n({connect:subscribe,refresh:()=>refresh({queueIfChecking:false}),idle:()=>!ctx.checking,view:()=>ctx.last})'
 ].join('\n')
};

const code='ABCDEF12',roomId='00000000-0000-4000-8000-000000000081';
const generation='33333333-3333-4333-8333-333333333333';
const known={
 player:new Set(['qwiz_party_state_read','org_next_answer','qwiz_submit_answer']),
 teacher:new Set(['qwiz_party_state_read']),
 projector:new Set(['qwiz_party_projection_read'])
};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
function deterministicClock(){
 let t=Date.now(),id=0;const timers=new Map();
 return {
  date:class extends Date {static now(){return t;}},
  timeout(fn,delay){const k=++id;timers.set(k,{fn,due:t+delay});return k;},
  clear(key){timers.delete(key);},
  advance(ms){
   const end=t+ms;
   while(true){
    const next=[...timers.entries()].filter(([,v])=>v.due<=end).sort(([,a],[,b])=>a.due-b.due)[0];
    if(!next)break;
    const [key,value]=next;t=value.due;timers.delete(key);value.fn();
   }
   t=end;
  }
 };
}

async function loopbackRoom(players,guarded){
 const answers=new Set(),sockets=new Set(),paths=new Map(),heldAnswers=deferred();
 let outage=false,phase='initial',entries=0,inflight=0,peak=0,duplicates=0,transitions=0;
 const readDuring=new Set();
 const snapshot=(role,id)=>({
  code,room_id:roomId,phase:answers.size===players?'result':'question',index:0,total:1,
  ends_at:new Date(Date.now()+300000).toISOString(),server_now:new Date().toISOString(),
  _transition:{action:'none'},eligible:true,question:{kind:'single',prompt:'Обычный вопрос',options:['А','Б']},
  ...(guarded&&role==='player'&&answers.size!==players?{question_generation:generation}:{}),
  ...(role==='player'?{me:{id:'sim-'+id,team_id:'demo'},has_answer:answers.has(id)}:{}),
  ...(role==='teacher'?{host:true}:{}),teams:[{id:'demo',name:'Тест',score:answers.size*10}]
 });
 const server=createServer(async(req,res)=>{
  try{
   assert(req.method==='POST'&&req.url?.startsWith('/rpc/'));
   let buffer='';
   for await(const chunk of req){buffer+=chunk;if(buffer.length>2048)throw Error('fixture body too large');}
   const match=req.url.match(/^\/rpc\/(player|teacher|projector)\/([a-z0-9_]+)$/);
   assert(match);
   const [,role,name]=match,{id,args}=JSON.parse(buffer);
   assert(known[role].has(name),'Unexpected RPC: '+role+':'+name);
   const key=phase+':'+role+':'+name;paths.set(key,(paths.get(key)||0)+1);
   if(outage){res.writeHead(503,{'content-type':'application/json'}).end(JSON.stringify({data:null,error:{message:'Fixture HTTP 503'}}));return;}
   let data;
   if(name==='org_next_answer'||name==='qwiz_submit_answer'){
    assert(role==='player'&&Number.isInteger(id)&&id>=0&&id<players);
    assert.equal(name,guarded?'qwiz_submit_answer':'org_next_answer');assert.equal(args.p_room,roomId);
    if(guarded)assert.deepEqual(args.p_payload,{index:0,expected_question_index:0,expected_question_generation:generation});
    else assert.equal(args.p_choice,0);
    sockets.add(req.socket);entries++;peak=Math.max(peak,++inflight);
    await heldAnswers.promise;
    inflight--;
    if(answers.has(id)){duplicates++;data={accepted:false};}
    else{answers.add(id);if(answers.size===players)transitions++;data={accepted:true};}
   }else{
    assert.equal(args.p_code,code);
    if(inflight&&role!=='player')readDuring.add(role);
    data=snapshot(role,id);
   }
   res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data,error:null}));
  }catch(e){res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({data:null,error:{message:e.message}}));}
 });
 await new Promise((res,rej)=>{server.once('error',rej);server.listen(0,'127.0.0.1',res);});
 return {server,snapshot,paths,answers,release:heldAnswers.resolve,readDuring,sockets,
  origin:'http://127.0.0.1:'+server.address().port,phase(p){phase=p;},outage(on){outage=on;},
  get entries(){return entries;},get peak(){return peak;},get duplicates(){return duplicates;},get transitions(){return transitions;}};
}

function makeClient(role,id,backend,clock,record,offlineAttempts){
 const navigator={onLine:true},events=new Map(),document={hidden:false};
 const local={
  auth:{},removeChannel(){},
  channel(name){return {topic:'realtime:'+name,on(_kind,{event},cb){events.set(event,cb);return this;},subscribe(){return this;}};},
  async rpc(name,args){
   assert(known[role].has(name),'Unexpected RPC: '+role+':'+name);
   if(!navigator.onLine){
    offlineAttempts[role]=(offlineAttempts[role]||0)+1;
    throw Error('No network on fixture client'); // No HTTP request leaves this VM.
   }
   const t=performance.now();
   const r=await fetch(backend.origin+'/rpc/'+role+'/'+name,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({id,args}),signal:AbortSignal.timeout(8000)});
   const value=await r.json(),key=role+':'+name;
   (record.get(key)||record.set(key,[]).get(key)).push({ms:performance.now()-t,status:r.status});
   return {...value,status:r.status};
  }
 };
 const current=backend.snapshot(role,id),ctx={roomCode:code,room:current,mode:'game',client:local,connectionEpoch:0,last:current};
 const state={roomCode:code,room:current,db:local,connectionEpoch:0};
 const nil=()=>{};
 const virtualMath=Object.create(Math);
 virtualMath.random=()=>0.5;
 const context={ctx,state,room:code,navigator,document,window:{},Date:clock.date,Math:virtualMath,AbortController,
  setTimeout:clock.timeout,clearTimeout:clock.clear,queueMicrotask,clearError:nil,showError:nil,notice:nil,busy:nil,
  $:()=>({dataset:{}}),q:()=>null,qa:()=>[],remaining:()=>300,cinemaAnswerOpen:()=>false,QwizStage:{audio:{play:nil}},
  renderGame:nil,renderLive:nil,msg:nil,render:nil,lockDisconnectedAnswers:nil,
  dataState:s=>{assert.equal(s.code,code);ctx.room=s;},updateConnectionHealth:nil};
 const api=runInNewContext(shared+'\n'+modules[role],context,{filename:'fixture-'+role+'.js'});
 api.connect(code);
 return {...api,role,online(value){navigator.onLine=value;},signal(name){events.get(name)?.();}};
}

async function waitFor(check,label,limit=10000){
 const until=performance.now()+limit;
 while(!check()){if(performance.now()>until)throw Error('Timed out: '+label);await sleep(5);}
}

export async function runMixedRoom(players,{guarded=false}={}){
 assert(Number.isInteger(players)&&players>=2&&players<=100,'Bounded fixture size: 2–100');
 assert(!guarded||questionGenerations,'Generation-aware production code required');
 const answerRpc=guarded?'qwiz_submit_answer':'org_next_answer';
 const backend=await loopbackRoom(players,guarded),clock=deterministicClock();
 const record=new Map(),offlineAttempts={};
 try{
  const phones=Array.from({length:players},(_,i)=>makeClient('player',i,backend,clock,record,offlineAttempts));
  const observers=['teacher','projector'].map(r=>makeClient(r,null,backend,clock,record,offlineAttempts));
  const clients=[...phones,...observers];
  async function storm(phase){
   backend.phase(phase);
   for(const c of clients)for(let i=0;i<16;i++){c.signal('phase');c.signal('team');}
   clock.advance(phase==='offline'?2501:1501);
   await waitFor(()=>clients.every(c=>c.idle()),'settling '+phase);
  }
  await Promise.all(clients.map(c=>c.refresh()));
  await storm('duplicate_events');
  backend.outage(true);
  await storm('http_503');
  for(const c of clients)c.online(false);
  await storm('offline');
  for(const c of clients)c.online(true);
  backend.outage(false);
  await storm('recovery');
  backend.phase('submissions');
  const submit=phones.flatMap(c=>[c.submit(),c.submit(),c.submit()]);
  try{
   await waitFor(()=>backend.entries===players,'held independent submissions');
   await Promise.all(observers.map(c=>c.refresh()));
  }finally{
   backend.release();await Promise.all(submit);
  }
  await waitFor(()=>clients.every(c=>c.idle()),'submitted answers');
  await storm('result');

  assert.deepEqual([...backend.readDuring].sort(),['projector','teacher'],'Both observer reads should overlap participant writes');
  assert.equal(backend.sockets.size,players,'Concurrent answers must occupy independent transport connections');
  assert.equal(backend.peak,players,'All clients must overlap at the concurrent answer wave');
  assert.equal(backend.answers.size,players);
  assert.equal(backend.transitions,1);
  assert.equal(backend.duplicates,0);
  for(const c of clients){
   assert.equal(c.view().phase,'result');
   assert.equal(c.view().teams[0].score,10*players);
   if(c.role==='player')assert.equal(c.view().has_answer,true);
  }
  const expected={};
  for(const phase of ['initial','duplicate_events','http_503','recovery','submissions','result']){
   expected[phase+':player:qwiz_party_state_read']=players;
   expected[phase+':teacher:qwiz_party_state_read']=1;
   expected[phase+':projector:qwiz_party_projection_read']=1;
  }
  expected['submissions:player:'+answerRpc]=players;
  assert.deepEqual(Object.fromEntries(backend.paths),expected,'Per-phase request budget, including zero during offline');
  assert.ok((offlineAttempts.player||0)===0&&(offlineAttempts.projector||0)===0);
  assert.ok((offlineAttempts.teacher||0)<=1,'No teacher RPC retry loop while offline');
  const rpc=Object.fromEntries([...record].map(([key,items])=>[key,{
   count:items.length,fixture_503:items.filter(x=>x.status===503).length,
   p95_ms:+percentile(items.map(x=>x.ms),.95).toFixed(2)
  }]));
  return {scope:'real room JS request functions in isolated VM contexts + loopback HTTP fixture; no DOM, Auth, Realtime service or production',
   players,observerClients:observers.length,observersDuringSubmissions:backend.readDuring.size,
   distinctAnswerIdentities:backend.answers.size,concurrentAnswerSockets:backend.sockets.size,
   concurrentAnswersPeak:backend.peak,answers:backend.answers.size,score:backend.answers.size*10,
   duplicates:backend.duplicates,resultTransitions:backend.transitions,injectedBroadcastsPerClientPerBurst:32,
   blockedOfflineAttempts:offlineAttempts,rpc,requestBudgetByPhase:expected};
 }finally{
  backend.release();backend.server.closeAllConnections();
  await new Promise(resolve=>backend.server.close(resolve));
 }
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 for(const tier of [6,100])console.log(JSON.stringify(await runMixedRoom(tier)));
}
