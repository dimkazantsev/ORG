import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
function loadStage(){
 let now=0;
 class FakeDate extends Date{static now(){return now;}}
 const env={window:{},document:{addEventListener(){}},localStorage:{getItem(){return null}},Date:FakeDate};
 runInNewContext(read('stage.js'),env);
 return {api:env.window.QwizStage,at:ms=>{now=ms}};
}
function fixture(){
 let writes=0;
 const node=(initial='')=>{let value=initial;return {get textContent(){return value},set textContent(v){writes++;value=String(v)}}};
 const number=node(),label=node();
 let aria='',transform='';
 const bar={getAttribute:()=>aria,setAttribute:(k,v)=>{writes++;aria=v},firstElementChild:{style:{get transform(){return transform},set transform(v){writes++;transform=v}}}};
 const clock={classList:{toggle(){},remove(){}},querySelector:s=>s==='.clock-track'?bar:label};
 const root={querySelector:s=>s==='.stage-clock'?clock:number,querySelectorAll:()=>[]};
 return {root,number,label,bar,writes:()=>writes};
}
test('Projector clock changes progress smoothly but never rewrites unchanged text or ARIA',()=>{
 const {api,at}=loadStage(),f=fixture();
 const s={phase:'question',ends_at:new Date(10000).toISOString(),duration:10};
 at(0);assert.equal(api.updateClock(s,0,f.root,'stageTimer',false),10);
 const first=f.writes();
 for(let i=0;i<40;i++)api.updateClock(s,0,f.root,'stageTimer',false);
 assert.equal(f.writes(),first);
 at(200);api.updateClock(s,0,f.root,'stageTimer',false);
 assert.equal(f.writes(),first+1);
 at(1000);assert.equal(api.updateClock(s,0,f.root,'stageTimer',false),9);
 assert.equal(f.number.textContent,'9');
 at(10000);assert.equal(api.updateClock(s,0,f.root,'stageTimer',false),0);
 assert.equal(f.label.textContent,'Время вышло');
});
test('Cinema waiting clock has zero writes after initial paint, then resumes on server deadline',()=>{
 const {api,at}=loadStage(),f=fixture(),s={phase:'question',cinema_wait_until:new Date(5000).toISOString(),duration:10};
 api.updateClock(s,0,f.root,'stageTimer',false);const first=f.writes();
 for(let i=0;i<40;i++){at(i*200);api.updateClock(s,0,f.root,'stageTimer',false)}
 assert.equal(f.writes(),first);
 assert.match(f.label.textContent,/таймер от проектора/);
 s.ends_at=new Date(18000).toISOString();at(9000);
 assert.equal(api.updateClock(s,0,f.root,'stageTimer',false),9);
 assert.equal(f.number.textContent,'9');
});
test('Host control preserves SVG and text nodes through repeated snapshots and repairs replacement',()=>{
 const {api}=loadStage();let writes=0;
 const el={childNodes:[],get firstChild(){return this.childNodes[0]},get lastChild(){return this.childNodes.at(-1)},set innerHTML(v){writes++;this.childNodes=[{}, {textContent:v.match(/<span>(.*?)<\/span>/)[1]}]}};
 api.iconLabel(el,'Начать','play');const icon=el.firstChild;
 for(let i=0;i<40;i++)api.iconLabel(el,'Начать','play');
 assert.equal(writes,1);assert.equal(el.firstChild,icon);
 api.iconLabel(el,'Пауза','pause');assert.equal(writes,2);
 el.childNodes=[{}, {textContent:'Пауза'}];api.iconLabel(el,'Пауза','pause');assert.equal(writes,3);
});

test('PWA release checks share a two-minute success window and preserve offline/error recovery',async()=>{
 const src=read('pwa.js');
 const code=src.slice(src.indexOf('  banner.append(label,reload);')+'  banner.append(label,reload);'.length,src.indexOf('\n }\n\n let deferred='));
 const release='a'.repeat(64),next='b'.repeat(64),banner={hidden:true};
 let now=0,mode='ok',version=release,pending,interval;
 const events={},calls=[],document={hidden:false,body:{append(){}},addEventListener:(name,fn)=>{events[name]=fn;}};
 const navigator={onLine:true};
 const env={document,navigator,banner,release,URL,AbortSignal,location:{href:'https://example.test/next/presenter.html'},
  performance:{now:()=>now},window:{addEventListener:(name,fn)=>{events[name]=fn;}},
  setInterval:(fn,delay)=>{assert.equal(delay,120000);interval=fn;return 1;},clearInterval:()=>{},
  fetch:async(url,params)=>{
   calls.push(now);
   assert.equal(url.pathname,'/next/release.json');assert.equal(params.credentials,'omit');
   if(mode==='hold')return new Promise(resolve=>{pending=()=>resolve({ok:true,json:async()=>({version})});});
   if(mode==='bad')throw Error('Network failed');
   return {ok:true,json:async()=>({version})};
  }};
 const check=runInNewContext(code+'\ncheckRelease',env);
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 events.load();await flush();
 for(const ms of [10,100,30000,119999]){
  now=ms;events.visibilitychange();events.online();await flush();
 }
 assert.deepEqual(calls,[0]);assert.equal(banner.hidden,true);
 now=120000;version=next;interval();await flush();
 assert.deepEqual(calls,[0,120000]);assert.equal(banner.hidden,false);
 navigator.onLine=false;events.offline();assert.equal(banner.hidden,true);
 now=250000;await check();assert.equal(calls.length,2);
 navigator.onLine=true;document.hidden=true;mode='bad';await check();assert.equal(calls.length,2);
 document.hidden=false;events.online();await flush();
 now+=14999;await check();assert.equal(calls.length,3);
 now+=1;mode='hold';const running=check();
 now+=100;await check();assert.equal(calls.length,4);
 pending();await running;assert.equal(banner.hidden,false);
});

test('PWA detects an update one interval after an off-grid check, with one timer and no extra checks within the budget',async()=>{
 const src=read('pwa.js');
 const code=src.slice(src.indexOf('  banner.append(label,reload);')+'  banner.append(label,reload);'.length,src.indexOf('\n }\n\n let deferred='));
 const release='a'.repeat(64),banner={hidden:true};
 let now=0,id=0,version=release;
 const timers=new Map(),events={},calls=[];
 const document={hidden:false,body:{append(){}},addEventListener:(name,fn)=>{events[name]=fn;}};
 const navigator={onLine:true};
 runInNewContext(code,{document,navigator,banner,release,URL,AbortSignal,location:{href:'https://example.test/next/'},
  performance:{now:()=>now},window:{addEventListener:(name,fn)=>{events[name]=fn;}},
  setInterval:(fn,delay)=>{timers.set(++id,{fn,delay,due:now+delay});assert.equal(timers.size,1);return id;},
  clearInterval:key=>timers.delete(key),
  fetch:async()=>{calls.push(now);return {ok:true,json:async()=>({version})};}});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 async function at(time){
  for(const timer of timers.values())if(timer.due<=time){
   now=timer.due;timer.due+=timer.delay;timer.fn();await flush();
  }
  now=time;
 }
 events.load();await flush();
 document.hidden=true;await at(120000);
 await at(120001);document.hidden=false;events.visibilitychange();await flush();
 version='b'.repeat(64);
 for(const time of [120002,200000,240000]){
  await at(time);events.online();events.visibilitychange();await flush();
 }
 assert.deepEqual(calls,[0,120001]);assert.equal(banner.hidden,true);
 await at(240001);
 assert.deepEqual(calls,[0,120001,240001]);assert.equal(banner.hidden,false);
 await at(360001);
 assert.deepEqual(calls,[0,120001,240001,360001]);assert.equal(timers.size,1);
});
