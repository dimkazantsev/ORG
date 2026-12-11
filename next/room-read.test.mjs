import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
async function cases(create,assert){
 const ok=(data)=>({data,error:null});
 const room=(action,over={})=>({code:'ABCDEF01',index:0,phase:'question',ends_at:'2026-12-09T00:00:00Z',_transition:{action,age_ms:0},...over});
 const cfg={read:'pure',legacy:'legacy',random:()=>0};
 let calls=[],time=0,delay=0;
 const run=async(reader,queue,opts={})=>reader({code:'ABCDEF01',rpc:async(n)=>{calls.push(n);if(!queue.length)throw Error('unexpected '+n);return queue.shift();},...opts});
 const check=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b),JSON.stringify(a)+' != '+JSON.stringify(b));
 let r=create({...cfg,leader:true});
 check((await run(r,[ok(room('none'))])).data.phase,'question');check(calls,['pure']);
 calls=[];r=create({...cfg,leader:true});
 check((await run(r,[ok(room('tick')),ok(true),ok(room('none',{phase:'result'}))])).data.phase,'result');check(calls,['pure','qwiz_tick','pure']);
 calls=[];r=create({...cfg,now:()=>time});
 await run(r,[ok(room('tick'))],{defer:d=>delay=d});check(delay,2200);check(calls,['pure']);
 calls=[];time=2300;await run(r,[ok(room('tick')),ok(true),ok(room('none',{phase:'result'}))]);check(calls,['pure','qwiz_tick','pure']);
 calls=[];r=create({...cfg,leader:true});await run(r,[ok(room('tick')),ok(false)]);check(calls,['pure','qwiz_tick']);
 calls=[];r=create(cfg);await run(r,[{error:{code:'PGRST202'}},ok(room('none'))]);await run(r,[ok(room('none'))]);check(calls,['pure','legacy','legacy']);
 calls=[];r=create(cfg);await run(r,[{error:{code:'42501'}}]);check(calls,['pure']);
 calls=[];r=create(cfg);await run(r,[ok(room('legacy',{phase:'intermission'})),ok(room('legacy',{phase:'intermission'}))]);check(calls,['pure','legacy']);
 calls=[];await run(r,[ok(room('none',{phase:'result'}))],{previous:room('legacy',{phase:'intermission'})});check(calls,['pure']);
 calls=[];r=create({...cfg,leader:true});await run(r,[ok(room('refresh')),ok(room('none',{phase:'result'}))]);check(calls,['pure','pure']);
 calls=[];r=create({...cfg,leader:true});await run(r,[ok(room('tick'))],{current:()=>false});check(calls,['pure']);
 calls=[];r=create({...cfg,now:()=>0});await run(r,[ok(room('tick',{_transition:{action:'tick',age_ms:3000}})),ok(true),ok(room('none',{phase:'result'}))]);check(calls,['pure','qwiz_tick','pure']);
 calls=[];r=create({...cfg,leader:true});await run(r,[ok(room('none',{phase:'intermission'}))],{previous:room('none',{phase:'intermission'})});check(calls,['pure']);
 calls=[];r=create({...cfg,leader:true});await run(r,[ok(room('tick',{phase:'intermission'})),ok(true),ok(room('none',{phase:'countdown'}))]);check(calls,['pure','qwiz_tick','pure']);
 calls=[];r=create({...cfg,leader:true});await run(r,[ok(room('tick',{code:'OTHER123'}))]);check(calls,['pure']);
 calls=[];r=create(cfg);await run(r,[{error:{code:'PGRST202'}}],{current:()=>false});await run(r,[ok(room('none'))]);check(calls,['pure','pure']);
 calls=[];r=create(cfg);await run(r,[{error:{code:'PGRST202'}},ok(room('none'))]);await run(r,[],{current:()=>false});check(calls,['pure','legacy']);
 return 16;
}
test('pure reads, explicit writer, delayed player fallback, legacy compatibility',async()=>{
 const env={AbortController,setTimeout,clearTimeout};runInNewContext(readFileSync(new URL('./room-read.js',import.meta.url),'utf8'),env);
 assert.equal(await cases(env.QwizRoomRead.create,assert.ok),16);
});
