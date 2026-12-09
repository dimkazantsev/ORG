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
test('Hidden player clocks skip visual work; visibility recovery updates before refreshing',()=>{
 const src=read('app.js');
 const chunk=src.slice(src.indexOf('function updateClocks(){'),src.indexOf('async function restore()'));
 const ctx={get room(){throw Error('Hidden page accessed room clock')}};
 const update=runInNewContext(chunk+'\nupdateClocks',{ctx,document:{hidden:true}});
 assert.doesNotThrow(()=>update());
 assert.match(src,/visibilitychange[^\n]+updateClocks\(\);paintCaptainTimers\(\);scheduleRefresh\(200\)/);
});
