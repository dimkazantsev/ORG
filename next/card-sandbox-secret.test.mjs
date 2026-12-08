import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('./card-sandbox.js',import.meta.url),'utf8');
const plan=JSON.parse(readFileSync(new URL('./memory-challenges.plan.json',import.meta.url),'utf8'));
const challenges=plan.levels.flatMap(level=>level.items);

function makeSandbox(challenge=1){
 const handlers=new Map(),nodes=new Map(),timers=new Map();
 let clock=1000,timerId=0,fetches=0,latest=null;
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{
   id,open:false,innerHTML:'',textContent:'',disabled:false,contentWindow:{QwizStudentPreview:{show(state,geo,geometry,expected,rpc){latest={state,rpc}},clear(){latest=null}}},
   parentElement:{scrollTop:0,dataset:{}},dataset:{},style:{setProperty(){}},clientWidth:500,clientHeight:700,
   getAttribute(name){return name==='src'?this._src:null},set src(value){this._src=value;this.onload?.()},classList:{toggle(){}},toggleAttribute(){},
   setAttribute(){},replaceChildren(){this.innerHTML=''},querySelector(){return {scrollIntoView(){}}},
   querySelectorAll(){return []},
   addEventListener(name,handler){const all=handlers.get(name)||[];all.push(handler);handlers.set(name,all)},
   showModal(){this.open=true},close(){this.open=false}
  });
  return nodes.get(id);
 };
 const document={
  getElementById:node,
  addEventListener(name,handler){if(name==='DOMContentLoaded')handler()}
 };
 const window={QwizStage:{uiIcon:()=>''},addEventListener(){}};
 const fakeFetch=async()=>{
  fetches++;
  return {ok:true,json:async()=>plan};
 };
 runInNewContext(source,{
  window,document,location:{href:'https://example.test/next/workspace.html'},
  URL,fetch:fakeFetch,getComputedStyle:()=>({paddingTop:'0',paddingBottom:'0',paddingLeft:'0',paddingRight:'0'}),
  Date:class extends Date{static now(){return clock}},
  setTimeout(fn,delay){const id=++timerId;timers.set(id,{fn,due:clock+delay});return id},
  clearTimeout(id){timers.delete(id)}
 });
 const click=(attribute,dataset={})=>{
  const button={
   id:'',dataset,
   matches:()=>false,
   hasAttribute(name){return name===attribute},
   closest(selector){return selector==='button'?this:null}
  };
  for(const handler of handlers.get('click')||[])handler({target:button});
 };
 return {
  open:()=>window.QwizCardSandbox.open({
   card:{type:'bonus',title:'Секретный код',
    settings:{arcade_mode:'sequence_memory',secret_challenge:challenge}},
   topic:'',loadQuestions(){throw Error('Must not read ordinary questions')},
   loadMap(){throw Error('Must not read map')},
   loadCatalog(){throw Error('Must not read server catalogue')}
  }),
  select(value){node('cardPlaySteps').onchange({target:{value}})},
  click,html:()=>node('cardPlayScreen').innerHTML,
  snapshot:async()=> (await latest.rpc('qwiz_party_arcade')).data,
  submit:async answer=>latest.rpc('qwiz_secret_code_submit',{p_answer:answer}),
  stage:()=>node('cardPlaySteps').value,
  steps:()=>node('cardPlaySteps').innerHTML,
  advance(ms){
   clock+=ms;
   for(const [id,timer] of [...timers]){if(timer.due<=clock){timers.delete(id);timer.fn()}}
  },
  get fetches(){return fetches},
  get remainingTimers(){return timers.size},
  close:()=>window.QwizCardSandbox.close()
 };
}

test('All 30 Secret Code templates provide actual renderer snapshots with the correct local palette',async()=>{
 assert.equal(challenges.length,30);
 for(let i=1;i<=30;i++){
  const sandbox=makeSandbox(i);await sandbox.open();sandbox.select('2');
  const data=(await sandbox.snapshot()).secret_code;
  assert.equal(data.phase,'answer');assert.equal(data.template,challenges[i-1].name);
  assert.equal(data.length,challenges[i-1].symbols);assert.deepEqual(Array.from(data.choices),challenges[i-1].palette);
  assert.equal(data.submitted,false);assert.equal(sandbox.fetches,1);sandbox.close();
 }
});
test('Secret Code snapshots advance on time, accept a local answer, and clean timers',async()=>{
 const sandbox=makeSandbox(30);await sandbox.open();sandbox.select('1');
 assert.equal((await sandbox.snapshot()).secret_code.phase,'prepare');
 sandbox.advance(3000);assert.equal((await sandbox.snapshot()).secret_code.phase,'show');
 assert.equal((await sandbox.snapshot()).secret_code.index,1);
 sandbox.advance(2000);assert.equal((await sandbox.snapshot()).secret_code.index,2);
 sandbox.advance(14000);assert.equal(sandbox.stage(),'2');
 const code=(await sandbox.snapshot()).secret_code;
 assert.equal(code.phase,'answer');assert.equal(code.solution,undefined);
 const result=await sandbox.submit(Array(code.length).fill(code.choices[0]));assert.equal(result.data.ok,true);
 sandbox.advance(100);assert.equal(sandbox.stage(),'3');
 const scored=(await sandbox.snapshot()).secret_code;
 assert.equal(scored.phase,'result');assert.equal(scored.submitted,true);
 assert.equal(scored.solution.length,code.length);assert.ok([0,3,6,10].includes(scored.my_points));
 assert.equal(sandbox.fetches,1);sandbox.close();assert.equal(sandbox.remainingTimers,0);
});
