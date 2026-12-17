import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeRpc,noiseAttemptBinding} from './native-rpc.mjs';
const room='a1111111-1111-4111-8111-111111111111',code='ABCD1234',origin='http://127.0.0.1:8080';
const ok=data=>new Response(JSON.stringify(data));
const wait=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}};
const setup=(over={})=>{
 let token='first',legacy=0,auth=0;const calls=[];
 const client={rpc(){legacy++;throw Error('no legacy replay')},auth:{async getSession(){auth++;return {data:{session:{access_token:token}}}}}};
 const api=nativeRpc({enabled:true,disposable:true,origin,role:'player',room,code,client,
 fetcher:async(url,options)=>{calls.push({url,...options});return ok({code})},...over});
 return {api,client,calls,rotate:t=>token=t,counts:()=>({legacy,auth})};
};
const answer={p_room:room,p_payload:{index:0,expected_question_index:0,expected_question_generation:'33333333-3333-4333-8333-333333333333'}};
test('explicit opt-in only, loopback and role binding',async()=>{
 const x=setup();
 assert.equal(nativeRpc({client:x.client}),x.client);
 for(const origin of ['https://example.com','http://localhost:8080','http://127.0.0.1:8080/path','http://user@127.0.0.1:8080']){
  assert.throws(()=>setup({origin}),/invalid_stand_configuration/);
 }
 assert.throws(()=>setup({disposable:false}),/invalid_stand_configuration/);
 for(const [method,args] of [['qwiz_tick',{p_code:code}],['qwiz_party_state_read',{p_code:'AAAAAAAA'}],['qwiz_submit_answer',{...answer,p_room:'other'}],['qwiz_submit_answer',{p_room:room,p_payload:{index:0}}],['qwiz_arcade_play',{p_room:room,p_action:'tap'}],['qwiz_geo_play',{p_room:room}]]){
  assert.equal((await x.api.rpc(method,args)).error.code,'unsupported_native_rpc');
 }
 assert.deepEqual(x.counts(),{legacy:0,auth:0});assert.equal(x.calls.length,0);
});
test('lazy thenable, one request, rotated session per request, fixed headers',async()=>{
 const x=setup();const request=x.api.rpc('qwiz_party_state_read',{p_code:code});assert.equal(x.calls.length,0);
 await Promise.all([request,request]);x.rotate('second');await x.api.rpc('qwiz_submit_answer',answer);
 assert.equal(x.calls.length,2);assert.deepEqual(x.calls.map(c=>c.headers.authorization),['Bearer first','Bearer second']);
 assert.equal(x.calls[1].url,origin+'/rest/v1/rpc/qwiz_submit_answer');
 assert.deepEqual(JSON.parse(x.calls[1].body),answer);
 assert.ok(x.calls.every(c=>c.redirect==='error'&&c.credentials==='omit'&&c.cache==='no-store'));
 assert.deepEqual(x.counts(),{legacy:0,auth:2});
});
test('projector never reads member auth or writes',async()=>{
 const x=setup({role:'projector',room:null});
 await x.api.rpc('qwiz_party_projection_read',{p_code:code});
 assert.equal(x.calls[0].headers.authorization,undefined);
 assert.equal((await x.api.rpc('qwiz_submit_answer',answer)).error.code,'unsupported_native_rpc');
 assert.deepEqual(x.counts(),{legacy:0,auth:0});
});
test('lost mutation response and server refusal never replay elsewhere',async()=>{
 let calls=0;
 const x=setup({fetcher:async()=>{if(++calls===1)throw Error('lost response');return new Response(JSON.stringify({error:'legacy_path_required'}),{status:409})}});
 assert.equal((await x.api.rpc('qwiz_submit_answer',answer)).error.code,'stand_unavailable');
 assert.equal((await x.api.rpc('qwiz_submit_answer',answer)).error.code,'legacy_path_required');
 assert.equal(calls,2);assert.equal(x.counts().legacy,0);
});
test('abort before/during authentication or fetch, closed and stale contexts',async()=>{
 let calls=0;const auth=wait(),fetching=wait(),started=wait();
 const client={auth:{getSession:()=>auth.promise}};
 const x=setup({client,fetcher:async()=>{calls++;return ok({code})}});
 const ac=new AbortController(),pending=x.api.rpc('qwiz_submit_answer',answer).abortSignal(ac.signal);
 ac.abort();assert.equal((await pending).error.code,'aborted');
 auth.resolve({data:{session:{access_token:'test'}}});await Promise.resolve();assert.equal(calls,0);
 const y=setup({fetcher:async()=>{started.resolve();return fetching.promise}});
 const ac2=new AbortController(),p=y.api.rpc('qwiz_submit_answer',answer).abortSignal(ac2.signal);
 await started.promise;ac2.abort();assert.equal((await p).error.code,'aborted');fetching.resolve(ok({accepted:true}));
 y.api.close();assert.equal((await y.api.rpc('qwiz_party_state_read',{p_code:code})).error.code,'aborted');
 const z=setup({current:()=>false});assert.equal((await z.api.rpc('qwiz_submit_answer',answer)).error.code,'aborted');assert.equal(z.calls.length,0);
});
test('bad session and stale response never expose a success',async()=>{
 const x=setup();x.rotate('');assert.equal((await x.api.rpc('qwiz_submit_answer',answer)).error.code,'invalid_session');assert.equal(x.calls.length,0);
 let current=true;const deferred=wait(),started=wait();
 const y=setup({current:()=>current,fetcher:()=>{started.resolve();return deferred.promise}});
 const p=Promise.resolve(y.api.rpc('qwiz_submit_answer',answer));await started.promise;current=false;deferred.resolve(ok({accepted:true}));
 assert.equal((await p).error.code,'aborted');
});

const attempt='a1111111-1111-4111-8111-111111111112',nextAttempt='b2222222-2222-4222-8222-222222222222',instance='c3333333-3333-4333-8333-333333333333';
const hall={attempt,start:'2026-12-17T12:00:00Z',mode:'hall',paused:false,cancelled:false};
const devices={...hall,mode:'devices'};
const claim={p_attempt:attempt,p_instance:instance},sample={...claim,p_slot:0,p_quiet:40,p_observed:50};
const read=(binding,data)=>binding.finishRead(binding.beginRead(),data);
test('noise binding permits only accepted role-specific attempt snapshots',()=>{
 for(const role of ['host','player','projector'])for(const snapshot of [null,hall,devices,{...hall,paused:true},{...devices,cancelled:true}]){
  const b=noiseAttemptBinding(role);assert.equal(b.authorize('qwiz_noise_submit',sample),null);read(b,snapshot);
  assert.equal(!!b.authorize('qwiz_noise_submit',sample),role==='host'&&snapshot===hall||role==='player'&&snapshot===devices);
  assert.equal(!!b.authorize('qwiz_noise_claim',claim),role==='host'&&snapshot===hall);
 }
});
test('noise binding fences old reads, changed attempts, restarts and invalid payloads',()=>{
 const b=noiseAttemptBinding('host');read(b,hall);const t=b.authorize('qwiz_noise_claim',claim);assert.ok(t);
 read(b,{...hall,now:'2026-12-17T12:00:01Z'});assert.equal(b.current(t),true);
 read(b,{...hall,start:'2026-12-17T12:00:02Z'});assert.equal(b.current(t),false);
 const a=b.beginRead(),c=b.beginRead();assert.equal(b.finishRead(c,{...hall,attempt:nextAttempt}),true);
 assert.equal(b.finishRead(a,hall),false);assert.equal(b.authorize('qwiz_noise_submit',sample),null);
 read(b,hall);
 for(const args of [{...sample,p_instance:'x'},{...sample,p_slot:-1},{...sample,p_slot:2147483648},{...sample,p_quiet:-1},{...sample,p_observed:39},{...sample,extra:true}])assert.equal(b.authorize('qwiz_noise_submit',args),null);
 const ticket=b.authorize('qwiz_noise_submit',sample);assert.ok(ticket);read(b,null);assert.equal(b.current(ticket),false);
 read(b,hall);b.close();assert.equal(b.authorize('qwiz_noise_claim',claim),null);
});
test('projector ticket goes only to bound host room, no implicit replay',async()=>{
 const x=setup({role:'host'});await x.api.rpc('qwiz_room_projector_ticket',{p_room:room});
 assert.equal(x.calls[0].url,origin+'/rest/v1/rpc/qwiz_room_projector_ticket');
 assert.equal(x.calls[0].headers.authorization,'Bearer first');
 for(const args of [{p_room:'other'},{p_room:room,extra:true}])assert.equal((await x.api.rpc('qwiz_room_projector_ticket',args)).error.code,'unsupported_native_rpc');
 const y=setup();assert.equal((await y.api.rpc('qwiz_room_projector_ticket',{p_room:room})).error.code,'unsupported_native_rpc');
 assert.equal(y.calls.length,0);assert.equal(x.counts().legacy,0);
});
test('native noise claim and submit require newest scoped snapshot',async()=>{
 const calls=[];let data=hall;
 const x=setup({role:'host',fetcher:async(url,options)=>{calls.push({url,options});return ok(url.endsWith('qwiz_noise_snapshot')?data:true)}});
 assert.equal((await x.api.rpc('qwiz_noise_claim',claim)).error.code,'unsupported_native_rpc');
 await x.api.rpc('qwiz_noise_snapshot',{p_code:code});assert.equal((await x.api.rpc('qwiz_noise_claim',claim)).data,true);
 assert.equal((await x.api.rpc('qwiz_noise_submit',sample)).data,true);
 data={...hall,attempt:nextAttempt};await x.api.rpc('qwiz_noise_snapshot',{p_code:code});
 assert.equal((await x.api.rpc('qwiz_noise_submit',sample)).error.code,'unsupported_native_rpc');
 assert.equal((await x.api.rpc('qwiz_noise_submit',{...sample,p_attempt:nextAttempt})).data,true);
 data=null;await x.api.rpc('qwiz_noise_snapshot',{p_code:code});assert.equal((await x.api.rpc('qwiz_noise_submit',{...sample,p_attempt:nextAttempt})).error.code,'unsupported_native_rpc');
 assert.equal(calls.length,6);assert.equal(x.counts().legacy,0);
 const y=setup({fetcher:async url=>ok(url.endsWith('qwiz_noise_snapshot')?devices:true)});
 await y.api.rpc('qwiz_noise_snapshot',{p_code:code});assert.equal((await y.api.rpc('qwiz_noise_claim',claim)).error.code,'unsupported_native_rpc');
 assert.equal((await y.api.rpc('qwiz_noise_submit',sample)).data,true);
});
test('late native noise snapshot and pending mutation cannot cross attempt boundary',async()=>{
 const old=wait(),started=wait(),write=wait(),writeStarted=wait();let reads=0;
 const x=setup({fetcher:async url=>{
  if(url.endsWith('qwiz_noise_snapshot')){
   reads++;if(reads===1){started.resolve();return old.promise;}
   return ok(reads===2?devices:{...devices,attempt:nextAttempt});
  }
  writeStarted.resolve();return write.promise;
 }});
 const first=Promise.resolve(x.api.rpc('qwiz_noise_snapshot',{p_code:code}));await started.promise;
 await x.api.rpc('qwiz_noise_snapshot',{p_code:code});old.resolve(ok({...devices,attempt:nextAttempt}));
 assert.equal((await first).error.code,'obsolete_response');
 const p=Promise.resolve(x.api.rpc('qwiz_noise_submit',sample));await writeStarted.promise;
 await x.api.rpc('qwiz_noise_snapshot',{p_code:code});write.resolve(ok(true));
 assert.equal((await p).error.code,'obsolete_response');
 assert.equal((await x.api.rpc('qwiz_noise_submit',sample)).error.code,'unsupported_native_rpc');
 assert.equal(x.counts().legacy,0);
});
test('noise aborted request never retries and missing snapshot clears binding',async()=>{
 const started=wait(),reply=wait();let writes=0,failRead=false;
 const x=setup({fetcher:async url=>{
  if(url.endsWith('qwiz_noise_snapshot'))return failRead?new Response('{}',{status:503}):ok(devices);
  writes++;started.resolve();return reply.promise;
 }});
 await x.api.rpc('qwiz_noise_snapshot',{p_code:code});
 const ac=new AbortController(),p=x.api.rpc('qwiz_noise_submit',sample).abortSignal(ac.signal);
 await started.promise;ac.abort();assert.equal((await p).error.code,'aborted');reply.resolve(ok(true));
 failRead=true;assert.equal((await x.api.rpc('qwiz_noise_snapshot',{p_code:code})).error.code,'stand_unavailable');
 assert.equal((await x.api.rpc('qwiz_noise_submit',sample)).error.code,'unsupported_native_rpc');
 assert.equal(writes,1);assert.equal(x.counts().legacy,0);
});

const geoTag=i=>'"qg:'+room+':1:6:'+i+'"';
const geoRead={p_room:room},geoPlay={p_room:room,p_answer:'a'};
const geoFrame=(index,tag=geoTag(index),replayed=false)=>new Response(JSON.stringify({active:true,index}),{headers:{etag:tag,'x-qwiz-replayed':String(replayed)}});
test('native geography binds room and role, conditional writes and session rotation',async()=>{
 const calls=[];let id=0;
 const x=setup({newGeoId:()=>String(++id).padStart(32,'0'),fetcher:async(url,options)=>{calls.push({url,...options});return geoFrame(calls.length-1)}});
 assert.equal((await x.api.rpc('qwiz_geo_play',geoPlay)).error.code,'phase_context_required');
 assert.equal((await x.api.rpc('qwiz_geo_read',{p_room:'other'})).error.code,'unsupported_native_rpc');
 const read=x.api.rpc('qwiz_geo_read',geoRead);await Promise.all([read,read]);
 x.rotate('second');await x.api.rpc('qwiz_geo_play',geoPlay);
 await x.api.rpc('qwiz_geo_play',{...geoPlay,p_answer:null});
 assert.deepEqual(calls.map(c=>c.headers['if-match']),[undefined,geoTag(0),geoTag(1)]);
 assert.deepEqual(calls.map(c=>c.headers['idempotency-key']),[undefined,'00000000000000000000000000000001','00000000000000000000000000000002']);
 assert.deepEqual(calls.map(c=>c.headers.authorization),['Bearer first','Bearer second','Bearer second']);
 assert.equal(x.counts().legacy,0);
 for(const role of ['host','projector']){
  const y=setup({role});assert.equal((await y.api.rpc('qwiz_geo_read',geoRead)).error.code,'unsupported_native_rpc');assert.equal((await y.api.rpc('qwiz_geo_play',geoPlay)).error.code,'unsupported_native_rpc');assert.equal(y.calls.length,0);
 }
});
test('native geography rejects malformed and cross-room tags, replay headers and invalid answers',async()=>{
 for(const tag of ['W/'+geoTag(0),geoTag(-1),geoTag(0).replace(':1:',':0:'),geoTag(0).replace(room,'other'),geoTag(0)+'junk']){
  const x=setup({fetcher:async()=>geoFrame(0,tag)});
  await x.api.rpc('qwiz_geo_read',geoRead);assert.equal((await x.api.rpc('qwiz_geo_play',geoPlay)).error.code,'phase_context_required');
 }
 const x=setup({fetcher:async()=>geoFrame(0,geoTag(0),true)});
 await x.api.rpc('qwiz_geo_read',geoRead);assert.equal((await x.api.rpc('qwiz_geo_play',geoPlay)).error.code,'phase_context_required');
 for(const p_answer of ['',{},'я'.repeat(401)])assert.equal((await x.api.rpc('qwiz_geo_play',{p_room:room,p_answer})).error.code,'unsupported_native_rpc');
});
test('native geography fences stale reads and serializes pending writes',async()=>{
 const slow=wait(),slowStarted=wait(),write=wait(),writeStarted=wait();let reads=0,writes=0;
 const x=setup({newGeoId:()=> '00000000000000000000000000000001',fetcher:async(url,options)=>{
  if(url.endsWith('qwiz_geo_read')){if(++reads===1){slowStarted.resolve();return slow.promise;}return geoFrame(5);}
  writes++;assert.equal(options.headers['if-match'],geoTag(5));writeStarted.resolve();return write.promise;
 }});
 const early=Promise.resolve(x.api.rpc('qwiz_geo_read',geoRead));await slowStarted.promise;
 await x.api.rpc('qwiz_geo_read',geoRead);slow.resolve(geoFrame(4));assert.equal((await early).error.code,'obsolete_response');
 const p=Promise.resolve(x.api.rpc('qwiz_geo_play',geoPlay));await writeStarted.promise;
 assert.equal((await x.api.rpc('qwiz_geo_read',geoRead)).error.code,'geo_write_pending');
 assert.equal((await x.api.rpc('qwiz_geo_play',geoPlay)).error.code,'geo_write_pending');
 write.resolve(geoFrame(6));assert.equal((await p).data.index,6);assert.equal(writes,1);
});
test('native geography lost or aborted write requires fresh read, never automatically resends',async()=>{
 for(const abort of [false,true]){
  const started=wait(),reply=wait();let writes=0,reads=0;
  const x=setup({newGeoId:()=> '00000000000000000000000000000001',fetcher:async url=>{
   if(url.endsWith('qwiz_geo_read'))return geoFrame(reads++);
   writes++;started.resolve();if(!abort)throw Error('lost');return reply.promise;
  }});
  await x.api.rpc('qwiz_geo_read',geoRead);
  const ac=new AbortController(),p=x.api.rpc('qwiz_geo_play',geoPlay).abortSignal(ac.signal);
  await started.promise;if(abort)ac.abort();
  assert.equal((await p).error.code,abort?'aborted':'stand_unavailable');reply.resolve(geoFrame(1));
  assert.equal((await x.api.rpc('qwiz_geo_play',geoPlay)).error.code,'phase_context_required');
  await x.api.rpc('qwiz_geo_read',geoRead);assert.equal(reads,2);assert.equal(writes,1);assert.equal(x.counts().legacy,0);
 }
});

test('native private verdict lookup is bound to player and room, never legacy',async()=>{
 const x=setup({fetcher:async()=>ok({answered:true,correct:true})});
 const valid={p_room:room,p_index:0};
 assert.deepEqual((await x.api.rpc('qwiz_my_question_result',valid)).data,{answered:true,correct:true});
 for(const args of [{...valid,p_room:'other'},{...valid,p_index:-1},{...valid,p_index:0.5},{...valid,p_index:2147483648},{...valid,p_player:'other'}])
  assert.equal((await x.api.rpc('qwiz_my_question_result',args)).error.code,'unsupported_native_rpc');
 for(const role of ['host','projector']){
  const y=setup({role});assert.equal((await y.api.rpc('qwiz_my_question_result',valid)).error.code,'unsupported_native_rpc');assert.equal(y.calls.length,0);
 }
 assert.equal(x.counts().legacy,0);
});

test('native stand join is code scoped, role limited and never replays to legacy',async()=>{
 const x=setup({fetcher:async()=>ok({code,player_id:room,team_id:room})});
 const join={p_code:code,p_name:'Test Player',p_group:'Group'};
 const first=x.api.rpc('org_next_join',join);
 await Promise.all([first,first]);
 assert.deepEqual((await x.api.rpc('qwiz_join_team',{...join,p_team:room,p_inviter:null})).data,{code,player_id:room,team_id:room});
 for(const args of [{...join,p_code:'AAAAAAAA'},{...join,p_name:'a'},{...join,p_name:'я'.repeat(101)},{...join,p_group:null},{...join,p_room:room}]){
  assert.equal((await x.api.rpc('org_next_join',args)).error.code,'unsupported_native_rpc');
 }
 assert.equal((await x.api.rpc('qwiz_join_team',{...join,p_team:room,p_inviter:'other'})).error.code,'unsupported_native_rpc');
 assert.equal(x.counts().auth,2);
 for(const role of ['host','projector']){
  const y=setup({role});assert.equal((await y.api.rpc('org_next_join',join)).error.code,'unsupported_native_rpc');assert.equal(y.calls.length,0);
 }
 assert.equal(x.counts().legacy,0);
});


test('native profile transport executes actual profile RPC, with session scope and no room or credential fallback',async()=>{
 const x=setup({role:'profile',room:null,code:null});
 assert.throws(()=>setup({role:'profile'}),/invalid_stand_configuration/);
 const {readFile}=await import('node:fs/promises');
 const original=await readFile(new URL('../../next/profile.js',import.meta.url),'utf8');
 const fn=original.split('\n').find(l=>l.startsWith('async function rpc(action,data='));
 assert.ok(fn);
 const rpc=new Function('s',fn+'\nreturn rpc;')({db:x.api});
 const update={full_name:'Test Student',nickname:'Tester',avatar:'zebra'};
 await rpc('me');x.rotate('second');await rpc('update',update);
 assert.deepEqual(x.calls.map(c=>JSON.parse(c.body)),[{p_action:'me',p_data:{}},{p_action:'update',p_data:update}]);
 assert.deepEqual(x.calls.map(c=>c.headers.authorization),['Bearer first','Bearer second']);
 const accepted=[['register',{...update,login:'tester',password:'fixture-secret'}],['login',{login:'tester',password:'fixture-secret'}],['change_password',{old_password:'fixture-secret',new_password:'fixture-new-secret'}],['pair_create',{}],['pair_claim',{token:'a'.repeat(48)}]];
 for(const [action,data] of accepted)await rpc(action,data);
 assert.deepEqual(x.calls.slice(2).map(c=>JSON.parse(c.body)),accepted.map(([p_action,p_data])=>({p_action,p_data})));
 for(const [action,data] of [['register',{}],['login',{}],['change_password',{}],['pair_create',{extra:true}],['pair_claim',{}],['logout',{}],['me',{account_id:room}],['update',{...update,account_id:room}],['update',{...update,avatar:null}]]){
  await assert.rejects(rpc(action,data),/unsupported_native_rpc/);
 }
 assert.equal((await x.api.rpc('qwiz_party_state_read',{p_code:code})).error.code,'unsupported_native_rpc');
 const player=setup();await player.api.rpc('qwiz_student_identity',{p_action:'me',p_data:{}});
 assert.equal(player.calls.length,1);
 for(const [p_action,p_data] of [['update',update],...accepted])assert.equal((await player.api.rpc('qwiz_student_identity',{p_action,p_data})).error.code,'unsupported_native_rpc');
 assert.equal(player.calls.length,1);
 for(const role of ['host','projector']){
  const y=setup({role});assert.equal((await y.api.rpc('qwiz_student_identity',{p_action:'me',p_data:{}})).error.code,'unsupported_native_rpc');
  assert.equal(y.calls.length,0);assert.equal(y.counts().auth,0);
 }
 assert.equal(x.calls.length,7);assert.deepEqual(x.counts(),{legacy:0,auth:7});
 x.api.close();await assert.rejects(rpc('me'),/aborted/);
});

test('native projector discovery is public and unbound, sound preferences are host-only and room-scoped',async()=>{
 const d=setup({role:'projector',room:null,code:null});
 await d.api.rpc('qwiz_audience_active_room');
 assert.equal(d.calls.length,1);assert.equal(d.calls[0].headers.authorization,undefined);
 assert.deepEqual(JSON.parse(d.calls[0].body),{});
 for(const [method,args] of [['qwiz_audience_active_room',{p_code:code}],['qwiz_party_projection_read',{p_code:code}],['qwiz_projector_settings',{p_room:room}],['qwiz_projector_music',{p_room:room,p_enable:true}]])
  assert.equal((await d.api.rpc(method,args)).error.code,'unsupported_native_rpc');
 const h=setup({role:'host'});
 const valid=[['qwiz_projector_settings',{p_room:room}],['qwiz_projector_settings',{p_room:room,p_enabled:false}],['qwiz_projector_settings',{p_room:room,p_volume:0}],['qwiz_projector_music',{p_room:room,p_enable:true}]];
 for(const [method,args] of valid)await h.api.rpc(method,args);
 assert.deepEqual(h.calls.map(x=>JSON.parse(x.body)),valid.map(x=>x[1]));assert.equal(h.counts().auth,4);
 for(const args of [{p_room:room,p_volume:101},{p_room:room,p_volume:1.5},{p_room:room,p_enabled:'true'},{p_room:room,extra:true},{p_room:'other'}])
  assert.equal((await h.api.rpc('qwiz_projector_settings',args)).error.code,'unsupported_native_rpc');
 for(const role of ['player','projector','profile']){
  const x=setup(role==='profile'?{role,room:null,code:null}:{role});
  for(const [method,args] of valid)assert.equal((await x.api.rpc(method,args)).error.code,'unsupported_native_rpc');
  assert.equal(x.calls.length,0);
 }
 const bound=setup({role:'projector',room:null});
 assert.equal((await bound.api.rpc('qwiz_audience_active_room')).error.code,'unsupported_native_rpc');
 assert.equal(h.calls.length,4);assert.equal(d.calls.length,1);
});

test('native host directory allows owner-scoped listing and preview only, not deletion or unbound room control',async()=>{
 const x=setup({role:'host',room:null,code:null});
 const valid=[['qwiz_host_rooms',{}],['qwiz_clear_finished_rooms',{p_confirm:false}],['qwiz_clear_finished_rooms',{}],['qwiz_clear_finished_rooms',{p_confirm:null}]];
 for(const [method,args] of valid)await x.api.rpc(method,args);
 for(const [method,args] of [['qwiz_clear_finished_rooms',{p_confirm:true}],['qwiz_clear_finished_rooms',{p_confirm:'false'}],['qwiz_host_rooms',{owner_id:room}],['qwiz_party_state_read',{p_code:code}],['qwiz_projector_settings',{p_room:room}],['qwiz_remove_room',{p_room:room}]])
  assert.equal((await x.api.rpc(method,args)).error.code,'unsupported_native_rpc');
 assert.deepEqual(x.calls.map(c=>JSON.parse(c.body)),valid.map(x=>x[1]));
 assert.deepEqual(x.counts(),{legacy:0,auth:4});
 const bound=setup({role:'host'});await bound.api.rpc('qwiz_host_rooms');await bound.api.rpc('qwiz_clear_finished_rooms',{p_confirm:false});
 assert.equal(bound.calls.length,2);
 for(const role of ['player','profile','projector']){
  const y=setup(role==='profile'?{role,room:null,code:null}:{role});
  for(const [method,args] of valid)assert.equal((await y.api.rpc(method,args)).error.code,'unsupported_native_rpc');
  assert.equal(y.calls.length,0);
 }
});

test('native cinema readiness is scoped to the bound projector or host; no player writes or fallback',async()=>{
 const p=setup({role:'projector',room:null}),h=setup({role:'host'});
 const valid={p_code:code,p_index:2,p_expected:'2026-12-17T10:00:00.123456+00:00',p_mode:'video',p_key:room};
 await p.api.rpc('qwiz_cinema_ready',valid);
 assert.equal(p.calls.length,1);assert.equal(p.calls[0].headers.authorization,undefined);
 assert.deepEqual(JSON.parse(p.calls[0].body),valid);
 await h.api.rpc('qwiz_cinema_ready',{...valid,p_key:null});
 assert.equal(h.calls[0].headers.authorization,'Bearer first');
 for(const args of [{...valid,p_code:'AAAAAAAA'},{...valid,p_key:null},{...valid,p_index:-1},{...valid,p_mode:'anything'},{...valid,p_expected:'not-date'},{...valid,extra:true}]){
  assert.equal((await p.api.rpc('qwiz_cinema_ready',args)).error.code,'unsupported_native_rpc');
 }
 for(const config of [{role:'player'},{role:'profile',room:null,code:null},{role:'projector',room:null,code:null},{role:'host',room:null,code:null}]){
  const x=setup(config);assert.equal((await x.api.rpc('qwiz_cinema_ready',valid)).error.code,'unsupported_native_rpc');assert.equal(x.calls.length,0);
 }
 assert.equal(p.calls.length,1);assert.equal(p.counts().legacy,0);
});
