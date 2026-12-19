import assert from 'node:assert/strict';

export const bytes256MiB=256*1024*1024;
export const nanoQuarterCpu=250_000_000;
const unsigned=(value,field)=>{
 assert.match(value??'',/^(0|[1-9][0-9]*)$/,field+' must be a measured unsigned integer');
 const n=Number(value);
 assert.ok(Number.isSafeInteger(n),field);
 return n;
};
const counters=(lines,fields)=>{
 const map=new Map();
 for(const line of lines.trim().split('\n')){
  const pair=line.trim().split(/\s+/);
  assert.equal(pair.length,2,'unexpected cgroup counter shape');
  assert.ok(!map.has(pair[0]),'duplicate cgroup counter');
  map.set(pair[0],unsigned(pair[1],pair[0]));
 }
 return Object.fromEntries(fields.map(k=>[k,unsigned(String(map.get(k)??''),k)]));
};
export function budget({limits=''}={}){
 const lines=limits.trim().split('\n');
 assert.equal(lines.length,4,'missing cgroup v2 memory.max/memory.swap.max/cpu.max/memory.peak');
 const [mem,swap,cpu,peak]=lines;
 const [q,p,extra]=cpu.trim().split(/\s+/);
 assert.equal(extra,undefined,'unexpected cpu.max');
 const quota=unsigned(q,'cpu.max quota'),period=unsigned(p,'cpu.max period');
 assert.ok(period>0&&quota*4===period,'cpu.max must enforce 0.25 vCPU');
 const memoryBytes=unsigned(mem,'memory.max'),swapBytes=unsigned(swap,'memory.swap.max'),peakBytes=unsigned(peak,'memory.peak');
 assert.equal(memoryBytes,bytes256MiB,'memory.max must enforce 256 MiB');
 assert.equal(swapBytes,0,'no swap allowance in pilot acceptance');
 assert.ok(peakBytes>0&&peakBytes<=memoryBytes,'invalid memory.peak');
 return {memoryBytes,swapBytes,cpuQuotaUs:quota,cpuPeriodUs:period,peakBytes};
}
export function eventCounts(text){
 return counters(text,['oom','oom_kill']);
}
export function cpuCounters(text){
 return counters(text,['usage_usec','nr_throttled','throttled_usec']);
}
export function cleanPair(a,b){
 assert.equal(a.oom,0,'already OOM by startup');
 assert.equal(a.oom_kill,0,'already OOM-killed by startup');
 assert.deepEqual(b,a,'OOM or OOM kill during pilot');
}
export function dockerCaps(inspect,label){
 const h=inspect.HostConfig;
 assert.equal(inspect.Config.Labels['test.qwiz.container'],label,'container not owned by this acceptance run');
 assert.equal(h.Memory,bytes256MiB,'Docker requested memory');
 assert.equal(h.MemorySwap,bytes256MiB,'Docker requested memory + swap');
 assert.equal(h.NanoCpus,nanoQuarterCpu,'Docker requested CPU quota');
 assert.equal(h.Privileged,false);
 assert.equal(h.ReadonlyRootfs,true);
 assert.equal(h.RestartPolicy.Name,'no');
 assert.ok((inspect.Mounts??[]).every(m=>m.Type==='tmpfs'),'external data mount/persistent volume');
 const entries=Object.entries(h.PortBindings??{});
 assert.equal(entries.length,1);assert.equal(entries[0][0],'8080/tcp');
 assert.equal(entries[0][1].length,1);assert.equal(entries[0][1][0].HostIp,'127.0.0.1');
}
