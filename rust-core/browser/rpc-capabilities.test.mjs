import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {nativeRpc,nativeRpcCapabilities} from './native-rpc.mjs';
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
 const publicSource=await readFile(new URL('../src/geo_http_stand/public_answer_http.rs',import.meta.url),'utf8');
 const publicRouter=new Set([...publicSource.matchAll(/\/rest\/v1\/rpc\/([a-z0-9_]+)/g)].map(m=>m[1]));
 for(const [method,kind] of Object.entries(manifest.classification)){
  if(kind==='native_stand'||kind==='partial_native_stand'){assert.ok(implemented.has(method),method);assert.ok(router.has(method),method);}
  else{assert.ok(!implemented.has(method),method);if(kind==='separate_geo_transport')assert.ok(router.has(method),method);}
  if(kind==='partial_public_schema_stand')assert.ok(nativeRpcCapabilities.publicLobby.includes(method)&&publicRouter.has(method),method);
 }
 for(const m of implemented)assert.ok(['native_stand','partial_native_stand'].includes(manifest.classification[m]),m);
});

test('lobby writes require explicit public-schema fixture mode, matching role and room',async()=>{
 const room='10000000-0000-4000-8000-000000000001';
 const sent=[];
 const base={enabled:true,disposable:true,origin:'http://127.0.0.1:8080',room,code:'ABCDEF01',
  client:{auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})}},
  fetcher:async(url,request)=>{sent.push([url,JSON.parse(request.body)]);return {ok:true,json:async()=>({ok:true})};}};
 const body={p_room:room,p_action:'claim',p_input:{}};
 assert.equal((await nativeRpc({...base,role:'player'}).rpc('qwiz_lobby_action',body)).error.code,'unsupported_native_rpc');
 const player=nativeRpc({...base,publicLobby:true,role:'player'});
 assert.equal((await player.rpc('qwiz_lobby_action',{...body,p_action:'confirm'})).error.code,'unsupported_native_rpc');
 assert.equal((await player.rpc('qwiz_lobby_action',{...body,p_room:'10000000-0000-4000-8000-000000000002'})).error.code,'unsupported_native_rpc');
 assert.equal((await player.rpc('qwiz_lobby_action',body)).error,null);
 const host=nativeRpc({...base,publicLobby:true,role:'host'});
 assert.equal((await host.rpc('qwiz_lobby_action',{...body,p_action:'confirm'})).error,null);
 assert.equal((await host.rpc('qwiz_lobby_action',{...body,p_action:'transfer',p_input:{player_id:room}})).error.code,'unsupported_native_rpc');
 assert.equal((await player.rpc('qwiz_lobby_action',{...body,p_action:'transfer',p_input:{player_id:room,team:'extra'}})).error.code,'unsupported_native_rpc');
 assert.equal((await player.rpc('qwiz_lobby_action',{...body,p_action:'rename',p_input:{name:'North team'}})).error,null);
 assert.equal((await player.rpc('qwiz_lobby_action',{...body,p_action:'transfer',p_input:{player_id:room}})).error,null);
 assert.equal((await host.rpc('qwiz_lobby_action',{...body,p_action:'elect',p_input:{player_id:room}})).error.code,'unsupported_native_rpc');
 assert.equal((await player.rpc('qwiz_lobby_action',{...body,p_action:'restart_election'})).error.code,'unsupported_native_rpc');
 assert.equal((await player.rpc('qwiz_lobby_action',{...body,p_action:'elect',p_input:{player_id:room}})).error,null);
 assert.equal((await host.rpc('qwiz_lobby_action',{...body,p_action:'restart_election'})).error,null);
 const manual={p_room:room,p_player:room,p_team:null};
 const settings={p_room:room,p_action:'settings',p_input:{mode:'election',count:1}};
 assert.equal((await player.rpc('org_next_assign',manual)).error.code,'unsupported_native_rpc');
 assert.equal((await host.rpc('org_next_assign',manual)).error,null);
 assert.equal((await player.rpc('qwiz_team_admin',settings)).error.code,'unsupported_native_rpc');
 assert.equal((await host.rpc('qwiz_team_admin',settings)).error,null);
 const directory=nativeRpc({...base,room:null,code:null,role:'host',publicLobby:true});
 const create={p_quiz:room,p_title:'Fixture',p_teams:1};
 assert.equal((await player.rpc('org_next_create_room',create)).error.code,'unsupported_native_rpc');
 assert.equal((await directory.rpc('org_next_create_room',{...create,p_teams:16})).error.code,'unsupported_native_rpc');
 assert.equal((await directory.rpc('org_next_create_room',create)).error,null);
 const prepare={p_build:room,p_title:null,p_teams:1};
 assert.equal((await player.rpc('qwiz_prepare_room',prepare)).error.code,'unsupported_native_rpc');
 assert.equal((await directory.rpc('qwiz_prepare_room',prepare)).error,null);
 assert.equal((await directory.rpc('qwiz_prepare_room_mode',{...prepare,p_force_new:true})).error,null);
 assert.equal(sent.length,11);
});
