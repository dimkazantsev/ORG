import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const path=new URL('./pilot-client.js',import.meta.url);
const [bootstrap,events]=await Promise.all([readFile(path,'utf8'),readFile(new URL('../../next/room-read.js',import.meta.url),'utf8')]);
const id='10000000-0000-4000-8000-000000000001',build='30000000-0000-4000-8000-000000000001',code='00000001';
const session=role=>role==='projector'?{role,user:null,token:null,catalog:null}:{role,user:id,token:'aaa.bbb.ccc',
 catalog:role==='host'?{build,topics:[],timeline:[]}:null};
const state=()=>({room_id:id,code,_transition:{action:'none'}});
const flush=()=>new Promise(setImmediate);

function setup({role='player',authority=session(role),endpoint,rpc=()=>Response.json(state()),denyGate=false,trapLegacy=false}={}){
 const hostname='https://127.0.0.1:8123';
 const href=endpoint||hostname+'/next/'+({host:'workspace.html',player:'index.html',projector:'presenter.html'}[role]);
 const calls=[],sockets=[],timers=new Map(),statuses=[],props={legacy:0},handlers=new Map();
 let t=0;
 const env=vm.createContext({
  URL,AbortSignal,location:{href,origin:new URL(href).origin},isSecureContext:href.startsWith('https:'),
  setTimeout(fn,delay){const serial=++t;timers.set(serial,{fn,delay});return serial;},
  clearTimeout:function(i){timers.delete(i);},
  addEventListener(type,fn){handlers.set(type,fn);},removeEventListener(type,fn){if(handlers.get(type)===fn)handlers.delete(type);},
  WebSocket:class {
   constructor(url){this.url=url;this.messages=[];sockets.push(this);}
   send(value){this.messages.push(JSON.parse(value));}close(){this.closed=true;}
  },
  async fetch(url,init){
   calls.push({url:url.href,init});
   if(url.pathname.startsWith('/pilot/session')){
    if(denyGate)return Response.json({}, {status:401});
    return Response.json(authority);
   }
   return rpc(url,init);
  }
 });
 vm.runInContext(bootstrap,env,{filename:'pilot-client.js'});
 vm.runInContext(events,env,{filename:'room-read.js'});
 const client=env.supabase.createClient('https://production.invalid','not-used');
 assert.equal(client,env.supabase.createClient('https://other.invalid','not-used'));
 const bound=trapLegacy?{...client,channel(...args){props.legacy++;return client.channel(...args);}}:client;
 const ready=()=>env.QwizRoomEvents.channel(bound,code,id,role)
  .on('broadcast',{event:'phase'},()=>{}).subscribe(v=>statuses.push(v));
 const reconnect=()=>{
  const entry=[...timers.entries()].find(([,e])=>e.delay>=2000&&e.delay<4500);
  assert.ok(entry,'native reconnect was not scheduled');timers.delete(entry[0]);entry[1].fn();
 };
 return {env,client,calls,sockets,timers,ready,statuses,reconnect,props,handlers};
}
test('guarded bootstrap on exact HTTPS loopback, no production SDK, no redirect and only one auth read',async()=>{
 for(const bad of ['http://127.0.0.1:8123/next/index.html','https://pilot.example/next/index.html',
   'https://127.0.0.1:8123/next/unknown.html']){
  assert.throws(()=>setup({endpoint:bad}),/invalid_guarded_pilot_origin/);
 }
 const h=setup();
 const [session1,session2]=await Promise.all([h.client.auth.getSession(),h.client.auth.getSession()]);
 assert.equal(session1.data.session,session2.data.session);
 assert.equal(session1.data.session.user.is_anonymous,true);
 assert.equal(h.calls.length,1);
 assert.equal(h.calls[0].url,'https://127.0.0.1:8123/pilot/session');
 assert.equal(h.calls[0].init.credentials,'same-origin');
 assert.equal(h.calls[0].init.redirect,'error');
 const write=h.client.rpc('qwiz_submit_answer',{p_room:id,p_payload:{index:1}});
 assert.equal(h.calls.length,1);
 const [a,b]=await Promise.all([write,write]);
 assert.equal(a,b);assert.equal(h.calls.length,2);
 const req=h.calls[1];assert.equal(req.url,'https://127.0.0.1:8123/rest/v1/rpc/qwiz_submit_answer');
 assert.equal(req.init.headers.authorization,'Bearer aaa.bbb.ccc');
 assert.equal(req.init.method,'POST');
 assert.equal((await h.client.rpc('qwiz_party_state',{p_code:code})).error.code,'pilot_unsupported');
 assert.equal((await h.client.rpc('qwiz_party_control_checked',{p_room:id})).error.code,'pilot_unsupported');
 assert.equal(h.calls.length,2);
});
test('a collapsed role or missing authority produces no mutation and no legacy traffic',async()=>{
 const denied=setup({denyGate:true,trapLegacy:true});
 denied.ready();await flush();
 assert.deepEqual(denied.statuses,['CHANNEL_ERROR']);assert.equal(denied.calls.length,1);
 assert.equal(denied.sockets.length,0);
 denied.reconnect();await flush();assert.equal(denied.calls.length,1);assert.equal(denied.sockets.length,0);
 assert.equal((await denied.client.rpc('qwiz_submit_answer',{p_room:id})).error.code,'pilot_session_required');
 assert.equal(denied.calls.length,1);
 const bad=setup({authority:session('host')});
 assert.equal((await bad.client.auth.getSession()).data.session,null);
 assert.equal((await bad.client.rpc('org_next_join',{p_code:code})).error.code,'pilot_session_required');
 assert.equal(bad.calls.length,1);
});
test('pilot socket reconnects same-origin with cursor and existing auth, never consumes a legacy channel',async()=>{
 const h=setup({trapLegacy:true});h.ready();await flush();
 assert.equal(h.sockets.length,1);assert.equal(h.calls.length,1);
 const first=h.sockets[0];
 assert.equal(first.url,'wss://127.0.0.1:8123/stand/room-events/ws');
 first.onopen();assert.deepEqual(first.messages,[{room:id,after:0,auth:{kind:'member',token:'aaa.bbb.ccc'}}]);
 first.onmessage({data:JSON.stringify({room:id,head:1,next:1,more:false,reset:false,events:[{seq:1,kind:'state_changed',source:'ordinary'}]})});
 assert.deepEqual(h.statuses,['SUBSCRIBED']);
 first.onclose();assert.equal(first.closed,true);
 assert.throws(()=>h.client.channel('legacy'),/legacy_channel_disabled_for_pilot/);
 h.reconnect();await flush();
 assert.equal(h.calls.length,1);assert.equal(h.sockets.length,2);
 const second=h.sockets[1];second.onopen();
 assert.equal(second.url,first.url);
 assert.deepEqual(second.messages,[{room:id,after:1,auth:{kind:'member',token:'aaa.bbb.ccc'}}]);
 assert.deepEqual(h.statuses,['SUBSCRIBED','CLOSED']);
});
test('redacted projector session uses no bearer; host/catalog and role boundaries are separate',async()=>{
 const p=setup({role:'projector'});
 assert.equal((await p.client.rpc('qwiz_party_projection_read',{p_code:code})).error,null);
 assert.equal(p.calls[0].url,'https://127.0.0.1:8123/pilot/session/projector');
 assert.equal(p.calls[1].init.headers.authorization,undefined);
 assert.equal((await p.client.rpc('qwiz_room_projector_ticket',{p_room:id})).error.code,'pilot_unsupported');
 assert.equal((await p.client.rpc('qwiz_submit_answer',{p_room:id})).error.code,'pilot_unsupported');
 assert.equal((await p.client.rpc('qwiz_party_state_read',{p_code:code})).error.code,'pilot_unsupported');
 assert.equal(p.calls.length,2);
 const h=setup({role:'host'});
 assert.equal((await h.client.rpc('org_quiz_is_admin_check')).data,true);
 assert.equal((await h.client.rpc('qwiz_studio',{p_action:'build_get',p_input:{id:build}})).error,null);
 assert.equal((await h.client.rpc('qwiz_studio',{p_action:'build_save',p_input:{id:build}})).error.code,'pilot_unsupported');
 assert.equal((await h.client.rpc('qwiz_clear_finished_rooms',{p_confirm:true})).error.code,'pilot_unsupported');
 assert.equal((await h.client.rpc('qwiz_projector_settings',{p_room:id,p_enabled:true})).error.code,'pilot_unsupported');
 assert.equal(h.calls.length,1);
 assert.equal((await h.client.rpc('qwiz_room_projector_ticket',{p_room:id})).error,null);
 assert.ok(h.calls[1].url.endsWith('/rest/v1/rpc/qwiz_room_projector_ticket'));
 assert.equal(h.calls[1].init.headers.authorization,'Bearer aaa.bbb.ccc');
});
test('unsupported transition, failed RPC and aborted mutation remain in one authority',async()=>{
 let responseType=0;
 const h=setup({rpc:()=>responseType===0?Response.json({...state(),_transition:{action:'legacy'}}):
  Response.json({code:'PGRST202'},{status:404})});
 assert.equal((await h.client.rpc('qwiz_party_state_read',{p_code:code})).error.code,'pilot_unexpected_authority');
 responseType=1;
 assert.equal((await h.client.rpc('qwiz_submit_answer',{p_room:id})).error.code,'pilot_rpc_rejected');
 const req=h.calls.length;
 const ctl=new AbortController();ctl.abort();
 assert.equal((await h.client.rpc('qwiz_submit_answer',{p_room:id}).abortSignal(ctl.signal)).error.code,'pilot_aborted');
 assert.equal(h.calls.length,req);
});
test('read-only prepared build and three original moderator slide slots require no additional RPC',async()=>{
 const authority=session('host');
 authority.catalog.title='Тестовая сборка';
 authority.catalog.timeline=[{type:'round',title:'Первый раунд',first_question:0},{type:'round',title:'Второй раунд',first_question:1},{type:'finale',title:'Финал',first_question:2}];
 authority.catalog.questions=[{prompt:'Первый вопрос?',round_index:0,options:['да','нет'],solution:{correct:1}},{prompt:'Второй вопрос?',round_index:1,options:['да','нет'],solution:{correct:0}}];
 let phase='countdown',ix=0;
 const host=setup({role:'host',authority,rpc:()=>Response.json({...state(),host:true,phase,index:ix,total:2,
  question:phase==='question'?{prompt:'Второй вопрос?',options:['да','нет']}:null,activity:phase==='intermission'?{type:'round_stats'}:null})});
 const prep=await host.client.rpc('qwiz_studio',{p_action:'build_get',p_input:{id:build}});
 assert.equal(prep.data.build.id,build);assert.equal(prep.data.build.title,'Тестовая сборка');
 assert.match(prep.data.build.description,/Изменения не сохраняются/);
 const early=await host.client.rpc('qwiz_host_slide_deck',{p_code:code});assert.equal(early.error.code,'pilot_host_snapshot_required');
 const view=()=>host.client.rpc('qwiz_party_state_read',{p_code:code});
 const slides=async()=>(await host.client.rpc('qwiz_host_slide_deck',{p_code:code})).data.slides;
 await view();const one=await slides();assert.equal(one.length,3);assert.equal(one[1].prompt,'Первый вопрос?');
 assert.equal(one[1].correct,1);assert.equal(one[2].title,'Второй раунд');
 phase='intermission';await view();assert.equal((await slides())[1].type,'round_stats');
 phase='question';ix=1;await view();const two=await slides();assert.equal(two[0].title,'Первый раунд');assert.equal(two[1].prompt,'Второй вопрос?');assert.equal(two[2].title,'Финал');
 assert.equal((await host.client.rpc('qwiz_host_slide_deck',{p_code:'00000002'})).error.code,'pilot_host_snapshot_required');
 assert.equal(host.calls.filter(c=>c.url.includes('/rest/')).length,3);
});
