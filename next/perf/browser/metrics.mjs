export function parseTiers(value='6,15,30,40,60'){
 const result=value.split(',').map(item=>Number(item));
 if(!result.length||result.some(item=>!Number.isInteger(item)||item<1||item>100)||new Set(result).size!==result.length)
  throw Error('Load tiers must be unique integers between 1 and 100');
 return result;
}
export function percentile(values,fraction){
 const sorted=[...values].sort((a,b)=>a-b);
 return sorted.length?sorted[Math.max(0,Math.ceil(sorted.length*fraction)-1)]:null;
}
export function parseProcStat(line, pageSize){
 const start=line.indexOf(' ('), end=line.lastIndexOf(') ');
 if(start<1||end<=start)return null;
 const f=line.slice(end+2).split(' ');
 const pid=Number(line.slice(0,start)),ppid=Number(f[1]);
 const cpuTicks=Number(f[11])+Number(f[12]),rssBytes=Number(f[21])*pageSize;
 if(![pid,ppid,cpuTicks,rssBytes].every(Number.isFinite))return null;
 return {pid,ppid,cpuTicks,rssBytes};
}
export function summarizeSamples(samples, ticksPerSecond){
 let browserRss=0,rendererRss=0,rendererCount=0,cpuPeak=0;
 let previous=new Map();
 for(const [i,s] of samples.entries()){
  const renderers=s.processes.filter(p=>p.renderer);
  browserRss=Math.max(browserRss,s.processes.reduce((sum,p)=>sum+p.rssBytes,0));
  rendererRss=Math.max(rendererRss,renderers.reduce((sum,p)=>sum+p.rssBytes,0));
  rendererCount=Math.max(rendererCount,renderers.length);
  if(i&&s.atMs>samples[i-1].atMs){
   const delta=s.processes.reduce((sum,p)=>sum+Math.max(0,p.cpuTicks-(previous.get(p.pid)??0)),0);
   cpuPeak=Math.max(cpuPeak,100000*delta/(ticksPerSecond*(s.atMs-samples[i-1].atMs)));
  }
  previous=new Map(s.processes.map(p=>[p.pid,p.cpuTicks]));
 }
 return {sampled_peak_browser_rss_bytes:browserRss,sampled_peak_renderer_rss_bytes:rendererRss,
  sampled_peak_renderer_processes:rendererCount,sampled_peak_cpu_percent_of_one_core:+cpuPeak.toFixed(2),samples:samples.length};
}
