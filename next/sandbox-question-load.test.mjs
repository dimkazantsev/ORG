import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('./workspace.js',import.meta.url),'utf8');
const preview=source.slice(source.indexOf('// This preview never'),source.indexOf('function playCardPreview'));
function setup(){
 const calls=[];
 const state={accountId:'teacher-1',topics:[{id:'flags',name:'Флаги мира'},{id:'geo',name:'География России'},{id:'cinema',name:'Кино и мультфильмы'},{id:'paintings',name:'Картины русских художников'}]};
 const rpc=(method,args)=>new Promise((resolve,reject)=>calls.push({method,args,resolve,reject}));
 const load=runInNewContext(preview+';loadSandboxQuestions',{state,rpc,isCinemaName:n=>n==='Кино и мультфильмы'});
 return {load,state,calls};
}
const card=(topic_id,settings={})=>({topic_id,settings:{count:1,...settings}});
const item=id=>({items:[{id}]});

test('preview draws all selected mechanics in one shared server request, ignoring legacy sort and offset',async()=>{
 const {load,calls}=setup();
 const a=load(card('flags',{flag_modes:['picker','country','picker'],offset:15,order:'sequential'}));
 const b=load(card('flags',{flag_modes:['country','picker'],offset:99,order:'reverse'}));
 assert.equal(calls.length,1);
 assert.equal(calls[0].method,'qwiz_preview_round_sample');
 assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)),{p_topic:'flags',p_modes:['country','picker'],p_cinema:'',p_count:1});
 calls[0].resolve(item('from any page'));
 assert.equal((await a)[0].id,'from any page');assert.equal((await b)[0].id,'from any page');
 const reopened=load(card('flags',{flag_modes:['country','picker']}));
 assert.equal(calls.length,2);calls[1].resolve(item('fresh'));
 assert.equal((await reopened)[0].id,'fresh');
});

test('account, topic, filters and sample size separate pending draws; closed previews and retry stay safe',async()=>{
 const {load,state,calls}=setup();
 const a=load(card('cinema',{cinema_mode:'frames'}));
 const b=load(card('cinema',{cinema_mode:'clips',count:1000}));
 state.accountId='teacher-2';
 const c=load(card('cinema',{cinema_mode:'frames'}));
 let open=true;const d=load(card('paintings'),()=>open);open=false;
 assert.equal(calls.length,4);
 assert.equal(calls[1].args.p_count,100);
 const failure=assert.rejects(a,/test disconnect/);
 calls[0].reject(Error('test disconnect'));calls[1].resolve(item('clip'));
 calls[2].resolve(item('second'));calls[3].resolve(item('closed'));
 await failure;
 assert.equal((await b)[0].id,'clip');assert.equal((await c)[0].id,'second');assert.equal((await d).length,0);
 state.accountId='teacher-1';
 const retry=load(card('geo',{geo_modes:['district']}));
 assert.equal(calls.length,5);assert.equal(calls[4].args.p_modes[0],'district');calls[4].resolve(item('recovered'));
 assert.equal((await retry)[0].id,'recovered');
});
