import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {nativeRpcCapabilities} from './native-rpc.mjs';
const manifest=JSON.parse(await readFile(new URL('./rpc-capabilities.v1.json',import.meta.url),'utf8'));
const literals=s=>[...new Set([...s.matchAll(/['"`]((?:qwiz|org_next)_[a-z0-9_]+)['"`]/g)].map(m=>m[1]))].sort();
const excluded=new Set(['qwiz_party_projector','qwiz_party_public_screen','qwiz_party_question_preview','qwiz_block_ptr','qwiz_frame_ptr','qwiz_capture_add','qwiz_capture_base','qwiz_capture_diagnostic','qwiz_capture_init','qwiz_capture_invalidate','qwiz_capture_snapshot','qwiz_meter_peak','qwiz_meter_power','qwiz_meter_push','qwiz_meter_reset','qwiz_noise_clock_init','qwiz_noise_clock_phase']);
test('versioned application RPC inventory detects changed literal and dynamic branches',async()=>{
 assert.equal(manifest.version,nativeRpcCapabilities.version);
 const all=new Set();
 for(const [file,expected] of Object.entries(manifest.sources)){
  const s=await readFile(new URL('../../next/'+file,import.meta.url),'utf8');
  assert.deepEqual(literals(s).filter(m=>!excluded.has(m)),expected,file);
  for(const m of expected)all.add(m);
 }
 assert.deepEqual([...all].sort(),Object.keys(manifest.classification).sort());
 for(const branch of manifest.dynamic)for(const m of branch.methods)assert.ok(manifest.sources[branch.source].includes(m),branch.source+':'+m);
});
test('inventory classifications match native role allowlist and actual server router',async()=>{
 const implemented=new Set(['read','write','attempt'].flatMap(k=>Object.values(nativeRpcCapabilities[k]).flat()));
 const router=new Set(literals(await readFile(new URL('../src/geo_http_stand/rpc.rs',import.meta.url),'utf8')));
 for(const [method,kind] of Object.entries(manifest.classification)){
  if(kind==='native_stand'||kind==='partial_native_stand'){assert.ok(implemented.has(method),method);assert.ok(router.has(method),method);}
  else{assert.ok(!implemented.has(method),method);if(kind==='separate_geo_transport')assert.ok(router.has(method),method);}
 }
 for(const m of implemented)assert.ok(['native_stand','partial_native_stand'].includes(manifest.classification[m]),m);
});
