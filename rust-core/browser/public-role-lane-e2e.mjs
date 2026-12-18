// Real browser, original transport and choice markup/submit handler.
// The three role panes are deliberately only a focused fixture, not full-page UI QA.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const fixture=JSON.parse(process.env.QWIZ_ROLE_BROWSER_FIXTURE);
delete process.env.QWIZ_ROLE_BROWSER_FIXTURE;
const upstream=new URL(fixture.rust);
assert.equal(upstream.hostname,'127.0.0.1');
const read=name=>readFile(new URL('../../next/'+name,import.meta.url),'utf8');
const app=await read('app.js'),stage=await read('stage.js');
const native=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
const workspace=await read('workspace.js');
const hostFrom=workspace.indexOf('const pendingRoomControls=new Set();'), hostUntil=workspace.indexOf('let audienceWindow=',hostFrom);
assert.ok(hostFrom>=0&&hostUntil>hostFrom);
const hostCode=workspace.slice(hostFrom,hostUntil);
function section(a,b){const x=app.indexOf(a),y=app.indexOf(b,x);assert.ok(x>=0&&y>x);return app.slice(x,y);}
const code=[section('function flagOptionHtml(','function gameRichResult('),
 section('function questionGeneration(','function dataState('),
 section('async function submitAnswer(','function exportResults(')].join('\n');
const methods=new Set(['qwiz_party_state_read','qwiz_party_projection_read','qwiz_submit_answer','qwiz_party_control_checked']);
const seen=[],bad=[];
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(native);
  if(req.url==='/stage.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(stage);
  if(req.url==='/roles')return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(
   '<!doctype html><meta charset="utf-8"><main id="gameContent"></main><aside id="hostActions"></aside><script src="/stage.js"></script>');
  const method=req.url?.split('/').at(-1);
  if(req.method!=='POST'||req.url!='/rest/v1/rpc/'+method||!methods.has(method))return res.writeHead(404).end();
  let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('body limit');}
  const headers={'content-type':'application/json'};if(req.headers.authorization)headers.authorization=req.headers.authorization;
  const reply=await fetch(new URL(req.url,upstream),{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(8000)});
  seen.push({method,status:reply.status,anonymous:!req.headers.authorization});
  res.writeHead(reply.status,{'content-type':'application/json','cache-control':'no-store'}).end(Buffer.from(await reply.arrayBuffer()));
 }catch{bad.push(true);if(!res.headersSent)res.writeHead(502);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
let browser;
try{
 browser=await chromium.launch({headless:true,timeout:15000});
 const base='http://127.0.0.1:'+server.address().port;
 const external=[],errors=[];
 async function role(role,token,view){
  const c=await browser.newContext({serviceWorkers:'block',viewport:view});
  await c.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
  const page=await c.newPage();page.on('pageerror',()=>errors.push(true));
  await page.goto(base+'/roles');
  const configure=async next=>page.evaluate(async({fixture,role,token,code,hostCode})=>{
   const {nativeRpc}=await import('/native-rpc.mjs');
   const client=nativeRpc({enabled:true,disposable:true,origin:location.origin,role,room:fixture.room,code:fixture.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:token?{access_token:token}:null}})}}});
   const call=async(method,args)=>{
    const r=await client.rpc(method,args);
    if(r.error)throw Error(method+' '+r.error.code);
    return r.data;
   };
   const root=document.getElementById('gameContent');
   const ctx={client,mode:'game',room:null};
   const method=role==='projector'?'qwiz_party_projection_read':'qwiz_party_state_read';
   const refresh=async()=>{
    ctx.room=await call(method,{p_code:fixture.code});
    if(role==='player'){
     const $=id=>document.getElementById(id),qa=s=>[...document.querySelectorAll(s)];
     const ui=new Function('ctx','$','qa','esc','QwizStage','cinemaAnswerOpen','remaining','startAnswerClaim','completeAnswerClaim','notice','updateConnectionHealth',
      code+'\nreturn {gameRichMarkup,submitAnswer};')(
      ctx,$,qa,QwizStage.esc,QwizStage,()=>false,s=>Math.max(0,Date.parse(s)-Date.now()),
      s=>({generation:s.question_generation,index:s.index}),
      async(claim,name,args,onAccepted)=>{
       if(name!=='qwiz_submit_answer'||args.p_payload.expected_question_generation!==ctx.room.question_generation)throw Error('wrong submit transport');
       const r=await call(name,args);if(!r.accepted)throw Error('not accepted');onAccepted();
      },()=>{throw Error('unexpected notice')},()=>{throw Error('unexpected stale connection')});
     root.innerHTML=ui.gameRichMarkup({...ctx.room.question,_phase:ctx.room.phase},ctx.room.paused||ctx.room.has_answer||ctx.room.phase!=='question');
     for(const b of root.querySelectorAll('[data-answer]'))b.onclick=()=>{window.submitting=ui.submitAnswer(Number(b.dataset.answer));};
    }else{
     root.textContent=ctx.room.phase==='result'?ctx.room.answer.text:String(ctx.room.answers_count);
    }
    return ctx.room;
   };
   window.readRole=refresh;
   if(role==='host'){
    const state={room:null,roomCode:fixture.code,roomChannelGeneration:1};
    const refreshLive=async()=>{state.room=await refresh();return state.room;};
    const disable=(id,v)=>{const b=document.getElementById(id);if(b)b.disabled=v};
    const msg=(_where,value,isError)=>{if(isError)throw Error(value)};
    // Match the original host renderer for the two admitted phases. Its
    // regular Next button reveals an open question; the legacy Reveal button is hidden.
    const renderLive=room=>{
     disable('liveNext',!['question','result'].includes(room.phase));
     disable('livePause',!['question','result'].includes(room.phase));
    };
    const {control}=new Function('state','disable','boundedRoomRpc','refreshLive','msg','renderLive','roomReadiness','QwizStage',
      hostCode+'\nreturn {control};')(state,disable,call,refreshLive,msg,renderLive,()=>{},QwizStage);
    const pane=document.getElementById('hostActions');
    pane.innerHTML='<button id="liveNext">Далее</button><button id="livePause">Пауза</button>';
    pane.querySelector('#liveNext').onclick=()=>{window.controlling=control('next');};
    pane.querySelector('#livePause').onclick=()=>{window.controlling=control(state.room.paused?'resume':'pause');};
    window.readRole=refreshLive;
    return refreshLive();
   }
   return refresh();
  },{fixture:{room:fixture.room,code:fixture.code},role,token:next,code,hostCode});
  return {c,page,configure,initial:await configure(token)};
 }
 const [teacher,p1,p2,screen]=await Promise.all([
  role('host',fixture.host,{width:1366,height:768}),
  role('player',fixture.player,{width:390,height:844}),
  role('player',fixture.second,{width:390,height:844}),
  role('projector',null,{width:1440,height:900})
 ]);
 assert.equal(teacher.initial.host,true);
 assert.equal(teacher.initial.question.correct,1);
 assert.equal(p1.initial.question.correct,undefined);
 assert.equal(screen.initial.question.correct,undefined);
 assert.equal(screen.initial.room_id,undefined);
 assert.equal(screen.initial.answer,null);
 await p1.page.locator('[data-answer="1"]').click();
 await p1.page.evaluate(()=>window.submitting);
 const tally=await teacher.page.evaluate(()=>window.readRole());
 assert.equal(tally.answers_count,1);
 assert.equal((await screen.page.evaluate(()=>window.readRole())).phase,'question');
 await p1.c.setOffline(true);
 await p1.page.waitForFunction(()=>navigator.onLine===false);
 await p1.c.setOffline(false);
 await p1.page.reload();
 const recovered=await p1.configure(fixture.rejoined);
 assert.deepEqual(recovered.me,p1.initial.me);
 assert.equal(recovered.has_answer,true);
 assert.equal(await p1.page.locator('[data-answer="1"]').isDisabled(),true);
 await p2.page.locator('[data-answer="1"]').click();
 await p2.page.evaluate(()=>window.submitting);
 for(const role of [teacher,p1,p2,screen]){
  const state=await role.page.evaluate(()=>window.readRole());
  assert.equal(state.phase,'result');
  assert.equal(state.teams[0].score,20);
  assert.equal(state.answer.text,'B');
 }
 assert.equal(await screen.page.locator('#gameContent').textContent(),'B');
 await teacher.page.locator('#liveNext').click();
 await teacher.page.evaluate(()=>window.controlling);
 for(const role of [teacher,p1,p2,screen]){
  const state=await role.page.evaluate(()=>window.readRole());
  assert.equal(state.phase,'question');
  assert.equal(state.index,1);
  assert.equal(state.answer,null);
  if(role===p1){
   assert.notEqual(state.question_generation,p1.initial.question_generation);
   assert.equal(state.has_answer,false);
  }
  if(role===teacher)assert.equal(state.teams[0].score,20);
 }
 assert.equal(await p1.page.locator('[data-answer="1"]').isEnabled(),true);
 await teacher.page.locator('#livePause').click();
 await teacher.page.evaluate(()=>window.controlling);
 let pausedGeneration;
 for(const role of [teacher,p1,p2,screen]){
  const state=await role.page.evaluate(()=>window.readRole());
  assert.equal(state.phase,'question');
  assert.equal(state.paused,true);
  if(role===p1)pausedGeneration=state.question_generation;
 }
 assert.equal(await p2.page.locator('[data-answer="0"]').isDisabled(),true);
 await teacher.page.locator('#livePause').click();
 await teacher.page.evaluate(()=>window.controlling);
 for(const role of [teacher,p1,p2,screen]){
  const state=await role.page.evaluate(()=>window.readRole());
  assert.equal(state.paused,false);
  if(role===p1)assert.equal(state.question_generation,pausedGeneration);
 }
 assert.equal(await p2.page.locator('[data-answer="0"]').isEnabled(),true);
 await p2.page.locator('[data-answer="0"]').click();
 await p2.page.evaluate(()=>window.submitting);
 await teacher.page.locator('#liveNext').click();
 await teacher.page.evaluate(()=>window.controlling);
 for(const role of [teacher,p1,p2,screen]){
  const state=await role.page.evaluate(()=>window.readRole());
  assert.equal(state.phase,'result');
  assert.equal(state.index,1);
  assert.equal(state.teams[0].score,30);
  assert.equal(state.answer.text,'A');
 }
 assert.equal(seen.filter(x=>x.method==='qwiz_submit_answer'&&x.status===200).length,3);
 assert.equal(seen.filter(x=>x.method==='qwiz_party_control_checked'&&x.status===200).length,4);
 assert.ok(seen.some(x=>x.anonymous&&x.method==='qwiz_party_projection_read'&&x.status===200));
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
 console.log('PUBLIC_ANSWER_BROWSER_HOST_NEXT role_clients=4 choice_handlers=3 original_host_controls=4 pause_resume=1 reconnect=1 replay=0 external_requests=0');
}finally{
 await browser?.close();
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
