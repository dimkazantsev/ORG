import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const call=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('./cli.mjs',import.meta.url)),...args],{encoding:'utf8'});
test('prints one JSON object with split, bounded log-store queries',()=>{
 const r=call('queries','2026-12-12T12:00:00Z','2026-12-12T12:30:00Z');
 assert.equal(r.status,0,r.stderr);
 const q=JSON.parse(r.stdout);
 assert.deepEqual(Object.keys(q),['paths','coverage']);
 assert.equal(q.paths.iso_timestamp_start,'2026-12-12T12:00:00.000Z');
 assert.match(q.paths.sql,/LIMIT 6/);assert.match(q.coverage.sql,/LIMIT 3/);
});
test('distinguishes empty coverage from absent route file and fails closed on malformed data',()=>{
 const d=mkdtempSync(join(tmpdir(),'qwiz-audit-'));
 try{
  const path=join(d,'empty.json');writeFileSync(path,'[]');
  const valid=call('summarize','-',path);
  assert.equal(valid.status,0,valid.stderr);
  const a=JSON.parse(valid.stdout);
  assert.equal(a.edge_coverage,'no_edge_rows_returned');
  assert.equal(a.pool_timeout_matches,null);
  assert.ok(a.routes.every(x=>x.state==='unavailable'));
  writeFileSync(path,'{}');
  const bad=call('summarize','-',path);
  assert.equal(bad.status,2);assert.equal(bad.stdout,'');
 }finally{rmSync(d,{recursive:true,force:true});}
});
