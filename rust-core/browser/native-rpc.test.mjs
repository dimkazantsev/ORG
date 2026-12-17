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
