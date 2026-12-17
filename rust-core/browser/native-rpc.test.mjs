import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeRpc} from './native-rpc.mjs';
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
