import {logWindow} from './passive-window.mjs';
const lookup = Object.freeze({
 qwiz_party_state_read:'игрок и ведущий, без разделения',
 qwiz_party_projection_read:'проектор',
 qwiz_party_arcade_read:'мини-игры, без разделения',
 qwiz_tick:'инициатор не различим',
 org_next_answer:'игрок, прежний путь',
 qwiz_submit_answer:'игрок, текущий путь',
});
const sources=['edge_logs','postgres_logs','postgrest_logs'];
const origin="toFloat64OrZero(log_attributes['response.origin_time'])";
const routes=Object.keys(lookup);
export function probes(start,end){
 const {iso_timestamp_start,iso_timestamp_end}=logWindow(start,end);
 const window={iso_timestamp_start,iso_timestamp_end};
 const fixed=routes.map(n=>"'"+'/rest/v1/rpc/'+n+"'").join(',');
 return {
  paths:{...window,sql:`SELECT log_attributes['request.path'] AS path, count() AS events, countIf(${origin}>0) AS latency_n,
   ${[.5,.95,.99].map((p,i)=>`quantileIf(${p})(${origin},${origin}>0) AS p${[50,95,99][i]}_ms`).join(',')},
   countIf(toInt32OrZero(log_attributes['response.status_code']) BETWEEN 500 AND 599) AS http_5xx
   FROM logs WHERE source='edge_logs' AND log_attributes['request.path'] IN (${fixed}) GROUP BY path ORDER BY path LIMIT 6`},
  coverage:{...window,sql:`SELECT source,count() AS log_rows, countIf(source='edge_logs' AND startsWith(log_attributes['request.path'],'/rest/v1/rpc/')) AS any_rpc_rows,
   countIf(source='postgres_logs' AND positionCaseInsensitive(event_message,'canceling statement due to statement timeout')>0) AS sql_timeout_signature,
   countIf(source='postgrest_logs' AND position(event_message,'PGRST003')>0) AS pool_timeout_signature
   FROM logs WHERE source IN ('edge_logs','postgres_logs','postgrest_logs') GROUP BY source ORDER BY source LIMIT 3`},
 };
}
function asCount(x){
 if(typeof x!=='number' && !(typeof x==='string' && /^\d+$/.test(x)))throw new Error('Invalid aggregate count');
 if(!Number.isSafeInteger(Number(x))||Number(x)<0)throw new Error('Invalid aggregate count');
 return Number(x);
}
function index(rows,key,allowed,reader){
 if(!Array.isArray(rows))throw new Error('Aggregate query unavailable');
 const byKey=new Map();
 for(const r of rows){
  if(!r||!allowed.includes(r[key])||byKey.has(r[key]))throw new Error('Unexpected aggregate row');
  byKey.set(r[key],reader(r));
 }
 return byKey;
}
export function summarize(paths,coverage){
 // Undefined means unavailable/failed query, not an empty successful result.
 const byPath=paths===undefined?null:index(paths,'path',routes.map(n=>'/rest/v1/rpc/'+n),r=>{
  const events=asCount(r.events),n=asCount(r.latency_n),http_5xx=asCount(r.http_5xx);
  if(!events||n>events||http_5xx>events)throw new Error('Invalid aggregate relationship');
  function ms(x,min){return n>=min&&x!==null&&x!==''&&Number.isFinite(Number(x))&&Number(x)>0?Number(x):null;}
  return {events,latency_n:n,p50_ms:ms(r.p50_ms,30),p95_ms:ms(r.p95_ms,30),p99_ms:ms(r.p99_ms,100),http_5xx};
 });
 const bySource=coverage===undefined?null:index(coverage,'source',sources,r=>{
  const rows=asCount(r.log_rows),rpc=asCount(r.any_rpc_rows),sql=asCount(r.sql_timeout_signature),pool=asCount(r.pool_timeout_signature);
  if(!rows||Math.max(rpc,sql,pool)>rows)throw new Error('Invalid coverage counts');
  if((rpc&&r.source!=='edge_logs')||(sql&&r.source!=='postgres_logs')||(pool&&r.source!=='postgrest_logs'))throw new Error('Conflicting source');
  return {visible_rows:rows,any_rpc_rows:rpc,sql_timeout_signature:sql,pool_timeout_signature:pool};
 });
 return {
  edge_coverage:!bySource?'unavailable':bySource.get('edge_logs')?.any_rpc_rows?'rpc_visible':bySource.has('edge_logs')?'edge_visible_without_rpc':'no_edge_rows_returned',
  sql_timeout_matches:bySource?.get('postgres_logs')?.sql_timeout_signature??null,
  pool_timeout_matches:bySource?.get('postgrest_logs')?.pool_timeout_signature??null,
  sources:Object.fromEntries(sources.map(s=>[s,bySource?.get(s)??null])),
  routes:routes.map(route=>{
   const m=byPath?.get('/rest/v1/rpc/'+route);
   return {route,role:lookup[route],state:!byPath?'unavailable':!m?'no_matching_rows':m.p95_ms===null?'insufficient_latency':'p95_available',metrics:m??null};
  }),
 };
}
