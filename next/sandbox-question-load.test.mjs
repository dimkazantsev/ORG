import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('./workspace.js',import.meta.url),'utf8');
const preview=source.slice(source.indexOf('// This preview never'),source.indexOf('function playCardPreview'));

function setup(){
 const calls=[];
 const state={accountId:'teacher-1',topics:[{id:'flags',name:'Флаги мира'},{id:'geo',name:'География России'}]};
 const request=(method,args)=>new Promise((resolve,reject)=>calls.push({method,args,resolve,reject}));
 const load=runInNewContext(preview+';loadSandboxQuestions',{state,studio:request,rpc:request});
 return {load,state,calls};
}
const card=(topic_id,settings={})=>({topic_id,settings:{count:1,...settings}});
const item=id=>({items:[{id,tags:['fw:published']}]});

test('overlapping previews reuse only pending identical question reads',async()=>{
 const {load,calls}=setup();
 const a=load(card('flags',{flag_modes:['country','picker']}));
 const b=load(card('flags',{flag_modes:['country','picker']}));
 const other=load(card('geo',{geo_modes:['country']}));
 assert.equal(calls.length,3);
 assert.deepEqual(calls.map(c=>c.args.mode??c.args.p_mode),['country','picker','country']);
 calls.forEach((c,i)=>c.resolve(item('q'+i)));
 assert.equal((await a)[0].id,(await b)[0].id);
 assert.equal((await other)[0].id,'q2');
 const reopen=load(card('flags',{flag_modes:['country','picker']}));
 assert.equal(calls.length,5);
 calls.slice(3).forEach(c=>c.resolve(item('fresh')));
 assert.equal((await reopen)[0].id,'fresh');
});

test('failed preview reads can retry and never mix teacher accounts or query offsets',async()=>{
 const {load,state,calls}=setup();
 const a=load(card('flags'));
 const b=load(card('flags',{offset:5}));
 state.accountId='teacher-2';
 const c=load(card('flags'));
 assert.equal(calls.length,3);
 const failure=assert.rejects(a,/test disconnect/);
 calls[0].reject(Error('test disconnect'));
 calls[1].resolve(item('offset'));
 calls[2].resolve(item('second'));
 await failure;
 assert.equal((await b)[0].id,'offset');
 assert.equal((await c)[0].id,'second');
 state.accountId='teacher-1';
 const retry=load(card('flags'));
 assert.equal(calls.length,4);
 calls[3].resolve(item('recovered'));
 assert.equal((await retry)[0].id,'recovered');
});
