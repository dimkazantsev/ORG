import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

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

test('an optional transition error does not conceal a newly confirmed question',async()=>{
 for(const err of [{error:{code:'PGRST003'}},'reject']){
  const f=fixture();
  const snapshot=f.good();
  assert.equal(await f.go([snapshot,err]),snapshot);
  assert.deepEqual(f.calls.map(x=>x.name),['state','qwiz_tick']);
 }
});

test('a hanging transition yields the confirmed snapshot and ignores a late success',async()=>{
 const f=fixture();
 const snapshot=f.good();
 const pending=f.go([snapshot,'hung']);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.calls.map(x=>x.name),['state','qwiz_tick']);
 f.expire();
 const got=await Promise.race([pending,new Promise(resolve=>setTimeout(()=>resolve('stalled'),40))]);
 assert.equal(got,snapshot);
 assert.equal(f.calls[1].signal.aborted,true);
 f.tick({data:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.calls.map(x=>x.name),['state','qwiz_tick']);
});

test('a transient confirmation read never erases the last successful snapshot',async()=>{
 const f=fixture();
 const snapshot=f.good();
 assert.equal(await f.go([snapshot,{data:true},{error:{code:'PGRST003'}}]),snapshot);
 assert.deepEqual(f.calls.map(x=>x.name),['state','qwiz_tick','state']);
});

test('cancelling a room read cancels its child tick and never follows it up',async()=>{
 const f=fixture();
 const parent=new AbortController();
 const pending=f.go([f.good(),'hung'],{signal:parent.signal,current:()=>!parent.signal.aborted});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.calls.map(x=>x.name),['state','qwiz_tick']);
 parent.abort();
 assert.notEqual(await Promise.race([pending,new Promise(resolve=>setTimeout(()=>resolve('stalled'),40))]),'stalled');
 assert.equal(f.calls[1].signal.aborted,true);
 f.tick({data:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.calls.map(x=>x.name),['state','qwiz_tick']);
});
