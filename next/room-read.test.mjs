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

function fixture({leader=true}={}){
 let stamp=0, scheduled=[], calls=[], expired, budget, resolveTick;
 const env={AbortController,setTimeout(fn,ms){expired=fn;budget=ms;return 1;},clearTimeout(){expired=null;}};
 runInNewContext(readFileSync(new URL('./room-read.js',import.meta.url),'utf8'),env);
 const read=env.QwizRoomRead.create({read:'state',legacy:'legacy',leader,now:()=>stamp,random:()=>0});
 const good=(index=3,action='tick')=>({data:{code:'ABCDEF01',phase:'question',index,ends_at:'2026-12-11T02:00:00Z',_transition:{action,age_ms:5000}},error:null});
 const go=(contents,params={})=>read({code:'ABCDEF01',defer:ms=>scheduled.push(ms),rpc:async(name,args,signal)=>{
  calls.push({name,signal});const next=contents.shift();assert.notEqual(next,undefined,'unexpected RPC '+name);
  if(next==='hung')return new Promise(resolve=>{resolveTick=resolve;});
  if(next==='reject')throw new TypeError('Offline');
  return next;
 },...params});
 return {good,go,calls,scheduled,tick:p=>resolveTick(p),setTime:n=>{stamp=n;},expire:()=>{assert.equal(budget,2000);expired?.();}};
}

test('repeated overdue snapshots consume a single transition attempt before the next retry window',async()=>{
 for(const leader of [true,false]){
  const f=fixture({leader}),snapshot=f.good();
  await f.go([snapshot,{data:false}]);
  for(const time of [100,1000,2200]){
   f.setTime(time);assert.equal(await f.go([snapshot,{data:false}]),snapshot);
  }
  assert.equal(f.calls.filter(x=>x.name==='state').length,4);
  assert.equal(f.calls.filter(x=>x.name==='qwiz_tick').length,1);
 }
});

test('overlapping reads cannot both initiate the same transition',async()=>{
 const f=fixture(),snapshot=f.good();
 const pending=f.go([snapshot,'hung']);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(await f.go([snapshot,{data:false}]),snapshot);
 assert.equal(f.calls.filter(x=>x.name==='qwiz_tick').length,1);
 f.tick({data:false});
 assert.equal(await pending,snapshot);
});

test('a later existing poll can recover the same phase without blocking a new phase',async()=>{
 const f=fixture();
 const one=f.good(),two=f.good(4);
 await f.go([one,{data:false}]);
 f.setTime(1);
 await f.go([two,{data:false}]);
 f.setTime(2);
 await f.go([one,{data:false}]); // an old frame must not reset its attempt
 assert.equal(f.calls.filter(x=>x.name==='qwiz_tick').length,2);
 f.setTime(6500);
 const advanced=f.good(5,'none');
 assert.equal(await f.go([two,{data:true},advanced]),advanced);
 assert.equal(f.calls.filter(x=>x.name==='qwiz_tick').length,3);
});

test('an intervening room read can re-arm the same original fallback deadline',async()=>{
 const f=fixture({leader:false});
 const snap=f.good();snap.data._transition.age_ms=0;
 for(const time of [0,500,700]){
  f.setTime(time);await f.go([snap]);
 }
 assert.deepEqual(f.scheduled,[2200,1700,1500]);
 assert.equal(f.calls.filter(x=>x.name==='qwiz_tick').length,0);
 f.setTime(2300);
 await f.go([snap,{data:false}]);
 assert.equal(f.calls.filter(x=>x.name==='qwiz_tick').length,1);
});
