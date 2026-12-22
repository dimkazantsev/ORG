import assert from 'node:assert/strict';
import {test} from 'node:test';
import {budget,eventCounts,cpuCounters,cleanPair,dockerCaps,bytes256MiB,nanoQuarterCpu} from './container-budget.mjs';
test('exact kernel budgets measured, no process RSS alternative',()=>{
 const b=budget({limits:'268435456\n0\n25000 100000\n124928000\n'});
 assert.deepEqual(b,{memoryBytes:bytes256MiB,swapBytes:0,cpuQuotaUs:25000,cpuPeriodUs:100000,peakBytes:124928000});
 for(const limits of ['268435456\n0\n25000 100000\n','max\n0\n25000 100000\n124928000',
  '268435456\n0\nmax 100000\n124928000','268435456\n1\n25000 100000\n124928000',
  '268435456\n0\n50000 100000\n124928000','268435456\n0\n25000 100000\n274000000']){
  assert.throws(()=>budget({limits}));
 }
});
test('OOM or incomplete observations fail; CPU throttling stays visible',()=>{
 const empty=eventCounts('low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0\n');
 assert.deepEqual(empty,{oom:0,oom_kill:0});cleanPair(empty,empty);
 assert.throws(()=>cleanPair(empty,eventCounts('oom 1\noom_kill 1\n')));
 assert.throws(()=>cleanPair({oom:1,oom_kill:0},{oom:1,oom_kill:0}));
 assert.throws(()=>eventCounts('oom 0\n'));
 assert.deepEqual(cpuCounters('usage_usec 6000\nuser_usec 4200\nnr_periods 100\nnr_throttled 25\nthrottled_usec 4000\n'),
  {usage_usec:6000,nr_throttled:25,throttled_usec:4000});
});
test('assert Docker requested the same caps and owns its exact sole loopback port and temporary storage',()=>{
 const i={Config:{Labels:{'test.qwiz.container':'acceptance123'}},
  HostConfig:{Memory:bytes256MiB,MemorySwap:bytes256MiB,NanoCpus:nanoQuarterCpu,Privileged:false,ReadonlyRootfs:true,
   RestartPolicy:{Name:'no'},PortBindings:{'8080/tcp':[{HostIp:'127.0.0.1'}]}},Mounts:[{Type:'tmpfs'}]};
 dockerCaps(i,'acceptance123');assert.throws(()=>dockerCaps(i,'unrelated'));
 i.Mounts.push({Type:'bind'});assert.throws(()=>dockerCaps(i,'acceptance123'));i.Mounts.pop();
 i.HostConfig.PortBindings['5432/tcp']=[{HostIp:'127.0.0.1'}];assert.throws(()=>dockerCaps(i,'acceptance123'));
});

test('externally served bootstrap pins a configured DNS origin, with no first-host discovery',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {createContext,runInContext}=await import('node:vm');
 const raw=await readFile(new URL('../browser/pilot-client.js',import.meta.url),'utf8');
 const pinned='https://closed-pilot.invalid';
 const marker='const PINNED_PILOT_ORIGIN=null;';
 assert.equal(raw.split(marker).length,2);
 const served=raw.replace(marker,'const PINNED_PILOT_ORIGIN='+JSON.stringify(pinned)+';');
 const context=origin=>createContext({URL,location:{href:origin+'/next/index.html'},isSecureContext:origin.startsWith('https:')});
 const ok=context(pinned);runInContext(served,ok);
 assert.equal(typeof ok.supabase.createClient,'function');
 assert.equal(ok.QwizRustRealtime.endpoint,'/stand/room-events/ws');
 for(const denied of ['http://closed-pilot.invalid','https://outside.invalid','https://closed-pilot.invalid:8080','https://127.0.0.1:8123']){
  const bad=context(denied);assert.throws(()=>runInContext(served,bad),/invalid_guarded_pilot_origin/);
  assert.equal(bad.supabase,undefined);
 }
 assert.throws(()=>runInContext(raw,context(pinned)),/invalid_guarded_pilot_origin/);
});
