import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseProcStat, summarizeSamples, percentile, parseTiers} from './metrics.mjs';

test('parses comm containing spaces and parentheses without shifting process metrics',()=>{
 const fields=['R','15',...Array(9).fill('0'),'200','40',...Array(8).fill('0'),'64'];
 const m=parseProcStat('52 (browser (render) task) '+fields.join(' '),4096);
 assert.deepEqual(m,{pid:52,ppid:15,cpuTicks:240,rssBytes:262144});
 assert.equal(parseProcStat('52 broken',4096),null);
});
test('keeps browser tree RSS distinct from renderer RSS and computes core-equivalent CPU',()=>{
 const samples=[
  {atMs:100,processes:[{pid:1,cpuTicks:10,rssBytes:1024,renderer:false},{pid:10,cpuTicks:20,rssBytes:3072,renderer:true}]},
  {atMs:300,processes:[{pid:1,cpuTicks:20,rssBytes:2048,renderer:false},{pid:10,cpuTicks:40,rssBytes:7168,renderer:true}]}
 ];
 assert.deepEqual(summarizeSamples(samples,100),{
  sampled_peak_browser_rss_bytes:9216,sampled_peak_renderer_rss_bytes:7168,
  sampled_peak_renderer_processes:1,sampled_peak_cpu_percent_of_one_core:150,
  samples:2
 });
});
test('newly observed processes contribute CPU; exited PID history is not subtracted',()=>{
 const samples=[
  {atMs:0,processes:[{pid:1,cpuTicks:10,rssBytes:1024,renderer:true}]},
  {atMs:1000,processes:[{pid:2,cpuTicks:30,rssBytes:4096,renderer:true}]}
 ];
 assert.equal(summarizeSamples(samples,100).sampled_peak_cpu_percent_of_one_core,30);
});
test('uses nearest-rank percentiles and bounds requested tiers',()=>{
 assert.equal(percentile([40,1,2],.95),40);
 assert.equal(percentile([],.95),null);
 assert.deepEqual(parseTiers(),[6,15,30,40,60]);
 assert.throws(()=>parseTiers('6,6'),/unique/);
 assert.throws(()=>parseTiers('0,71'),/unique/);
 assert.deepEqual(parseTiers('6,100'),[6,100]);
 assert.throws(()=>parseTiers('101'),/unique/);
});
