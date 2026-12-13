import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const arcade=read('./arcade.js'),workspace=read('./workspace.js');
const room=(code='A1B2C3D4',mode='tug')=>({code,phase:'intermission',room_id:code+'-id',activity:{settings:{arcade_mode:mode}}});
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function setup(a=arcade,w=workspace){
 let now=100000, waiting=new Map(),readTimes=[],hostPolls=0,geo=0,deckReads=0,listener={};
 let snapshotCard=2,fail=false,hold=null,roomState=room();
 const math=Object.create(Math);math.random=()=>0;
 const target={isConnected:true,innerHTML:''};
 const deck={hidden:false,querySelector:()=>target};
 const arcadePanel={hidden:false,querySelector:()=>null};
 const document={hidden:false,get visibilityState(){return this.hidden?'hidden':'visible'},addEventListener(name,fn){listener[name]=fn}};
 const client={rpc(method,{p_code}){
   assert.equal(method,a.includes("call('qwiz_party_arcade_read')")?'qwiz_party_arcade_read':'qwiz_party_arcade');
   readTimes.push(now);hostPolls++;
   if(hold){const pending=hold;hold=null;return pending;}
   return Promise.resolve(fail?{error:Error('Offline')}:{data:{mode:roomState.activity.settings.arcade_mode,card_position:snapshotCard,running:true,ends_at:new Date(now+90000).toISOString(),server_now:new Date(now).toISOString(),teams:[{name:p_code,points:snapshotCard}]}});
 }};
 const state={roomCode:roomState.code,room:roomState,db:client};
 const env={
  window:{addEventListener(){}},document,navigator:{onLine:true},Math:math,Date:class extends Date{static now(){return now}},
  setTimeout(fn,delay){const id=Symbol();waiting.set(id,{fn,at:now+delay});return id},
  clearTimeout:id=>waiting.delete(id),setInterval(){},clearInterval(){},AbortController,
  $:()=>deck,esc:x=>x,state,moderatorDeck:{slides:[null,{card_position:2,mode:'tug'}],state:roomState},moderatorDeckKey:'initial',moderatorSlideSelected:1,
  updateModeratorSlides:()=>{deckReads++},
  rpc:async(method,{p_code})=>{
    if(method==='qwiz_geo_projection'){geo++;return {answered:5,players:7,remaining:9};}
    const {data,error}=await client.rpc(method,{p_code});hostPolls--;if(error)throw error;return data;
  }
 };
 runInNewContext(a,env);
 env.QwizArcade=env.window.QwizArcade;
 const body=w.slice(w.indexOf('let moderatorDeckRefreshAt=0;'),w.indexOf('function moderatorSlideMarkup'));
 const api=runInNewContext(body+';({updateModeratorLiveStats,refresh:typeof refreshModeratorArcadeSlide==="function"?refreshModeratorArcadeSlide:undefined})',env);
 function mount(){env.window.QwizArcade.mountHost(arcadePanel,state.room,client,api.refresh);}
 async function step(ms){
  const next=now+ms;
  for(;;){
   const item=[...waiting].sort(([,a],[,b])=>a.at-b.at)[0];
   if(!item||item[1].at>next)break;
   const [id,{at,fn}]=item;waiting.delete(id);now=at;fn();await settle();
  }
  now=next;
 }
 async function runMinute(){
  mount();await settle();
  await api.updateModeratorLiveStats(state.room);
  for(let i=0;i<10;i++){await step(6000);await api.updateModeratorLiveStats(state.room);}
  return readTimes.length;
 }
 return {env,state,step,settle,runMinute,target,deck,client,mount,update:api.updateModeratorLiveStats,
  fail:value=>{fail=value},hold:value=>{hold=value},setCard:value=>{snapshotCard=value},
  switchRoom(next){state.roomCode=next.code;state.room=roomState=next;},
  show(){document.hidden=false;listener.visibilitychange();},
  hide(){document.hidden=true;},
  get reads(){return readTimes.length},get hostPolls(){return hostPolls},get geo(){return geo},get deckReads(){return deckReads}
 };
}
test('One host transport drives live scores for one simulated minute',async()=>{
 const f=setup();
 assert.equal(await f.runMinute(),11);
 assert.equal(f.hostPolls,11);
 assert.match(f.target.innerHTML,/A1B2C3D4.*>2</);
 if(process.env.QWIZ_ARCADE_BASELINE&&process.env.QWIZ_WORKSPACE_BASELINE){
  const base=setup(readFileSync(process.env.QWIZ_ARCADE_BASELINE,'utf8'),readFileSync(process.env.QWIZ_WORKSPACE_BASELINE,'utf8'));
  const before=await base.runMinute();
  assert.equal(before,20);
  assert.equal(base.hostPolls,9);
  console.log('same 60 s host fixture: '+before+' → '+f.reads+' arcade RPCs');
 }
});
test('Hidden tab does not poll; visibility resumes, ignores older cards and reloads a newer same-mode deck',async()=>{
 const f=setup();f.mount();await settle();
 assert.match(f.target.innerHTML,/>2</);
 f.hide();await f.step(12000);assert.equal(f.reads,1);
 f.setCard(3);f.show();await settle();
 assert.equal(f.reads,2);assert.equal(f.deckReads,1);
 assert.doesNotMatch(f.target.innerHTML,/>3</);
 f.env.moderatorDeck.slides[1].card_position=3;
 await f.update(f.state.room);assert.match(f.target.innerHTML,/>3</);
 f.setCard(2);await f.step(6500);assert.match(f.target.innerHTML,/>3</);
});
test('Failed host read stays single and recovers on its next scheduled backoff',async()=>{
 const f=setup();f.fail(true);f.mount();await settle();
 await f.update(f.state.room);assert.equal(f.reads,1);
 assert.match(f.target.textContent,/Подключаемся/);
 await f.step(5500);assert.equal(f.reads,2);
 f.fail(false);await f.step(14079);assert.equal(f.reads,2);
 await f.step(2);assert.equal(f.reads,3);assert.match(f.target.innerHTML,/>2</);
});
test('A late response from another room cannot populate the moderator slide',async()=>{
 const f=setup();let resolve;
 f.hold(new Promise(r=>{resolve=r;}));f.mount();
 f.switchRoom(room('BB22CC44'));f.mount();
 f.env.moderatorDeck.state=f.state.room;
 await settle();assert.match(f.target.innerHTML,/BB22CC44/);
 resolve({data:{mode:'tug',card_position:2,teams:[{name:'wrong room',points:1}]}});
 await settle();assert.doesNotMatch(f.target.innerHTML,/wrong room/);
 assert.equal(f.env.window.QwizArcade.hostSnapshot(f.state.room,{}),null);
});
test('Geography keeps its own RPC; unmounted arcade keeps a dedicated snapshot fallback',async()=>{
 const f=setup();f.switchRoom(room('BB22CC44','russia_map'));f.mount();
 await f.update(f.state.room);
 assert.equal(f.geo,1);assert.equal(f.reads,0);assert.match(f.target.innerHTML,/решено заданий/);
 f.switchRoom(room('CA99CA99','rocket'));f.mount();await f.step(5500);
 await f.update(f.state.room);assert.equal(f.reads,1);
});

test('A hidden arcade tab drops reconnect reads for every role without losing a pending tap batch',()=>{
 const source=arcade.slice(arcade.indexOf(" window.addEventListener('offline'"),arcade.indexOf(' function voteWatchDelay('));
 const reads=[],writes=[],suspends=[],events={};
 const player={kind:'player',batch:{id:'stable-batch',count:3}};
 const host={kind:'host',sending:true,batch:{id:'in-flight'}};
 const screen={kind:'screen'};
 const document={hidden:true,addEventListener:(name,fn)=>{events[name]=fn;}};
 const env={document,window:{addEventListener:(name,fn)=>{events[name]=fn;}},
  ui:{player,host,screen,closed:{kind:'closed',closed:true}},
  suspendArcadeRead:tr=>suspends.push(tr.kind),
  fetchState:tr=>reads.push(tr.kind),flush:tr=>writes.push(tr.batch.id)};
 runInNewContext(source,env);
 events.offline();
 assert.deepEqual(suspends,['player','host','screen']);
 events.online();
 assert.deepEqual(writes,['stable-batch']);
 assert.deepEqual(reads,[]);
 events.visibilitychange();
 assert.deepEqual(reads,[]);
 document.hidden=false;
 events.visibilitychange();
 assert.deepEqual(reads,['player','host','screen']);
 player.batch=null;
 events.online();
 assert.deepEqual(reads,['player','host','screen','player','host','screen']);
 assert.deepEqual(writes,['stable-batch']);
});

test('Arcade clocks update real changes only, preserving the deadline refresh',()=>{
 let now=100000,writes=0,urgentWrites=0,scheduled=0;
 function node(){let value='',urgent;return {
  get textContent(){return value},set textContent(v){value=v;writes++},
  dataset:{get urgent(){return urgent},set urgent(v){urgent=v;urgentWrites++}}
 };}
 const main=node(),vote=node(),consensus=node(),roulette=node();
 const nodes={'[data-arcade-clock]':main,'[data-projection-vote-seconds]':vote,
  '[data-consensus-clock]':consensus,'[data-roulette-clock]':roulette};
 const root={querySelector:s=>nodes[s],querySelectorAll:()=>[]};
 const idx=(expr)=>arcade.indexOf(expr);
 const code=arcade.slice(idx(' const currentTime='),idx(' function art('))+
  arcade.slice(idx(' function tickRoulette('),idx(' async function roulettePick('))+
  arcade.slice(idx(' function tick(tr)'),idx(' function activate(kind'));
 const run=runInNewContext(code+'\ntick',{
  Date:class extends Date{static now(){return now}},Math,
  setTimeout(){scheduled++;}
 });
 const ends_at=new Date(now+4000).toISOString();
 const tr={root,kind:'screen',view:{mode:'blitz',ends_at,vote:{vote_ends_at:ends_at},consensus:{stage:'voting',vote_ends_at:ends_at}}};
 run(tr);assert.equal(writes,3);assert.equal(urgentWrites,1);
 now+=500;run(tr);assert.equal(writes,3);assert.equal(urgentWrites,1);
 now+=500;run(tr);assert.equal(writes,6);assert.equal(urgentWrites,2);
 assert.equal(main.textContent,'3 сек.');assert.equal(vote.textContent,'3');assert.equal(consensus.textContent,'3 сек.');
 tr.view.roulette={stage:'betting'};tr.view.card_position=2;
 run(tr);run(tr);assert.equal(roulette.textContent,'3');assert.equal(writes,7);
 now+=3000;run(tr);run(tr);assert.equal(roulette.textContent,'0');assert.equal(writes,8);assert.equal(scheduled,1);
});
