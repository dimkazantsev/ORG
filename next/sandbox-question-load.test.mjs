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
 const load=runInNewContext(preview+';loadSandboxQuestions',{state,studio:request,rpc:request,isCinemaName:n=>n==='Кино и мультфильмы'});
 return {load,state,calls};
}
const card=(topic_id,settings={})=>({topic_id,settings:{count:1,...settings}});
const item=id=>({items:[{id,tags:['fw:published']}]});

test('previews read mechanics sequentially and share only pending identical reads',async()=>{
 const {load,calls}=setup();
 const advance=()=>new Promise(resolve=>setImmediate(resolve));
 const input=card('flags',{flag_modes:['country','picker']});
 const a=load(input),b=load(input);
 assert.deepEqual(calls.map(c=>c.args.mode),['country']);
 calls[0].resolve(item('q1'));
 await advance();
 assert.deepEqual(calls.map(c=>c.args.mode),['country','picker']);
 calls[1].resolve(item('q2'));
 assert.equal((await a)[0].id,'q1');
 assert.equal((await b)[0].id,'q1');
 const reopen=load(input);
 assert.equal(calls.length,3);
 calls[2].resolve(item('fresh'));
 await advance();
 assert.equal(calls.length,4);
 calls[3].resolve(item('fresh-2'));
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
