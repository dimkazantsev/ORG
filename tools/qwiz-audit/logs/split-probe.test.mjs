import {test} from 'node:test';
import assert from 'node:assert/strict';
import {probes,summarize} from './split-probe.mjs';
const log={source:'postgres_logs',log_rows:2,any_rpc_rows:0,sql_timeout_signature:0,pool_timeout_signature:0};
const edge={...log,source:'edge_logs',log_rows:110,any_rpc_rows:101};
const pool={...log,source:'postgrest_logs',pool_timeout_signature:1};
const match={path:'/rest/v1/rpc/qwiz_party_state_read',events:100,latency_n:100,p50_ms:12,p95_ms:44,p99_ms:110,http_5xx:0};
test('real result shape: PostgreSQL alone is not evidence about edge traffic or pool timeouts',()=>{
 const r=summarize([],[log]);
 assert.equal(r.edge_coverage,'no_edge_rows_returned');assert.equal(r.sql_timeout_matches,0);assert.equal(r.pool_timeout_matches,null);
 assert(r.routes.every(x=>x.state==='no_matching_rows'&&x.metrics===null));
});
test('failed query is not represented as a successful empty result',()=>{
 const r=summarize(undefined,undefined);
 assert.equal(r.edge_coverage,'unavailable');assert.equal(r.sql_timeout_matches,null);
 assert(r.routes.every(x=>x.state==='unavailable'));
});
test('other edge RPC activity does not prove that monitored gameplay routes were logged',()=>{
 const r=summarize([],[edge,pool]);
 assert.equal(r.edge_coverage,'rpc_visible');assert.equal(r.pool_timeout_matches,1);
 assert(r.routes.every(x=>x.metrics===null));
});
test('sample thresholds 30 and 100 and no inferred roles from mixed RPCs',()=>{
 for(const n of [0,29,30,99,100]){
  const m=summarize([{...match,latency_n:n}],[edge]).routes[0];
  assert.equal(m.metrics.p95_ms,n>=30?44:null);
  assert.equal(m.metrics.p99_ms,n>=100?110:null);
  assert.match(m.role,/без разделения/);
 }
});
test('reject invalid, unrecognized and duplicate aggregates',()=>{
 assert.throws(()=>summarize([{...match,latency_n:101}],[edge]));
 assert.throws(()=>summarize([match,match],[edge]));
 assert.throws(()=>summarize([{...match,events:true}],[edge]));
 assert.throws(()=>summarize([],[{...log,pool_timeout_signature:1}]));
 assert.throws(()=>summarize([],[{...edge,source:'other'}]));
});
test('same explicit bounded window and only fixed names/counts',()=>{
 const a='2026-12-12T12:00:00Z',b='2026-12-12T12:59:00Z';
 const q=probes(a,b);
 assert.equal(q.paths.iso_timestamp_start,q.coverage.iso_timestamp_start);
 assert.equal(q.paths.iso_timestamp_end,q.coverage.iso_timestamp_end);
 assert.throws(()=>probes(b,a));
 assert.doesNotMatch(Object.values(q).map(x=>x.sql).join(' '),/request\.url|request\.search|client_ip|query_id|select \*/i);
});
