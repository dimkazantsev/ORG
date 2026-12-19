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
const app=await read('app.js'),stage=await read('stage.js'),teams=await read('teams.js');
const native=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
const workspace=await read('workspace.js');
const launchFrom=workspace.indexOf('let launchRequestBusy=false;'),launchUntil=workspace.indexOf('let roomEventTimer=',launchFrom);
assert.ok(launchFrom>=0&&launchUntil>launchFrom);
const launchHandler=workspace.slice(launchFrom,launchUntil);
const hostFrom=workspace.indexOf('const pendingRoomControls=new Set();'), hostUntil=workspace.indexOf('let audienceWindow=',hostFrom);
assert.ok(hostFrom>=0&&hostUntil>hostFrom);
const hostCode=workspace.slice(hostFrom,hostUntil);
const presenter=await read('presenter.js');
const rankFrom=presenter.indexOf('function privateResultsNotice('), rankUntil=presenter.indexOf('function automaticRoundStandings(',rankFrom);
const finaleFrom=presenter.indexOf('function finalShow('), finaleUntil=presenter.indexOf('function projectionOption(',finaleFrom);
assert.ok(rankFrom>=0&&rankUntil>rankFrom&&finaleFrom>=0&&finaleUntil>finaleFrom);
const finaleCode=presenter.slice(rankFrom,rankUntil)+'\n'+presenter.slice(finaleFrom,finaleUntil);
const phoneIntroFrom=app.indexOf('function roundIntroMarkup('),phoneIntroUntil=app.indexOf('function sharedGameStartMarkup(',phoneIntroFrom);
const screenIntroFrom=presenter.indexOf('function roundIntroScene('),screenIntroUntil=presenter.indexOf('function finalShow(',screenIntroFrom);
assert.ok(phoneIntroFrom>=0&&phoneIntroUntil>phoneIntroFrom&&screenIntroFrom>=0&&screenIntroUntil>screenIntroFrom);
const phoneIntroCode=app.slice(phoneIntroFrom,phoneIntroUntil),screenIntroCode=presenter.slice(screenIntroFrom,screenIntroUntil);
const preparedRoundCode=presenter.slice(rankFrom,screenIntroFrom);
function section(a,b){const x=app.indexOf(a),y=app.indexOf(b,x);assert.ok(x>=0&&y>x);return app.slice(x,y);}
const code=[section('function flagOptionHtml(','function gameRichResult('),
 section('function questionGeneration(','function dataState('),
 section('async function submitAnswer(','function exportResults(')].join('\n');
const methods=new Set(['qwiz_party_state_read','qwiz_party_projection_read','qwiz_submit_answer','qwiz_party_control_checked','org_next_join','qwiz_join_team','qwiz_lobby_action','org_next_assign','qwiz_team_admin','org_next_create_room','qwiz_prepare_room','qwiz_prepare_room_mode']);
const lobbyFrom=app.indexOf('let lobbyActionBusy=false;'),lobbyUntil=app.indexOf('function paintCaptainTimers(',lobbyFrom);
assert.ok(lobbyFrom>=0&&lobbyUntil>lobbyFrom);
const lobbyHandler=app.slice(lobbyFrom,lobbyUntil);
const ballotFrom=app.indexOf("  if(lb.mode==='election'&&lb.confirmed){"),ballotUntil=app.indexOf("  let title='',desc='';",ballotFrom);
assert.ok(ballotFrom>=0&&ballotUntil>ballotFrom);
const ballotBlock=app.slice(ballotFrom,ballotUntil);
const rosterFrom=app.indexOf("$('hostPlayers').innerHTML="),rosterUntil=app.indexOf('\n}\nfunction renderResults',rosterFrom);
const assignFrom=app.indexOf('async function assign('),assignUntil=app.indexOf('\nconst answerButtons',assignFrom);
const listener=app.split('\n').find(l=>l.includes("hostPlayers').addEventListener('change'")&&l.includes('input.dataset.teamFor'));
assert.ok(rosterFrom>=0&&rosterUntil>rosterFrom&&assignFrom>=0&&assignUntil>assignFrom&&listener);
const rosterCode=app.slice(rosterFrom,rosterUntil),assignCode=app.slice(assignFrom,assignUntil);
const createFrom=app.indexOf('async function createRoom(event)'),createUntil=app.indexOf('function phaseText(',createFrom);
assert.ok(createFrom>=0&&createUntil>createFrom);
const createHandler=app.slice(createFrom,createUntil);
const seen=[],bad=[];
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(native);
  if(req.url==='/stage.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(stage);
  if(req.url==='/teams.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(teams);
  if(req.url==='/roles'||req.url?.startsWith('/roles?'))return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(
   '<!doctype html><meta charset="utf-8"><main id="gameContent"></main><aside id="hostActions"></aside><div id="projectionMain"></div><script src="/stage.js"></script><script src="/teams.js"></script>');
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
 async function role(role,token,view,name=null){
  const c=await browser.newContext({serviceWorkers:'block',viewport:view});
  await c.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
  const page=await c.newPage();page.on('pageerror',()=>errors.push(true));
  await page.goto(base+'/roles');
  const configure=async(next,joinName=null)=>page.evaluate(async({fixture,role,token,code,hostCode,finaleCode,joinName})=>{
   const {nativeRpc}=await import('/native-rpc.mjs');
   const client=nativeRpc({enabled:true,disposable:true,origin:location.origin,role,room:fixture.room,code:fixture.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:token?{access_token:token}:null}})}}});
   const call=async(method,args)=>{
    const r=await client.rpc(method,args);
    if(r.error)throw Error(method+' '+r.error.code);
    return r.data;
   };
   if(joinName){
    const req=QwizTeams.joinRequest(fixture.code,joinName,'Fixture group');
    if(req.method!=='org_next_join')throw Error('wrong join contract');
    const joined=await call(req.method,req.args);
    if(!joined.player_id||!joined.team_id||joined.code!==fixture.code)throw Error('missing lobby enrollment');
   }
   const root=document.getElementById('gameContent');
   const ctx={client,mode:'game',room:null};
   const method=role==='projector'?'qwiz_party_projection_read':'qwiz_party_state_read';
   const refresh=async()=>{
    ctx.room=await call(method,{p_code:fixture.code});
    if(role==='projector'&&ctx.room.phase==='finished'){
     const $=id=>document.getElementById(id);
     const finalShow=new Function('$','escapeText','QwizStage',finaleCode+'\nreturn finalShow;')($,QwizStage.esc,QwizStage);
     finalShow(ctx.room);
    }else if(role==='player'&&ctx.room.question){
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
     disable('liveStart',room.phase!=='lobby');
     disable('liveNext',!['question','result'].includes(room.phase));
     disable('livePause',!['question','result'].includes(room.phase));
     disable('liveFinish',!['question','result'].includes(room.phase));
    };
    const {control}=new Function('state','disable','boundedRoomRpc','refreshLive','msg','renderLive','roomReadiness','QwizStage',
      hostCode+'\nreturn {control};')(state,disable,call,refreshLive,msg,renderLive,()=>{},QwizStage);
    const pane=document.getElementById('hostActions');
    pane.innerHTML='<button id="liveStart">Запустить</button><button id="liveNext">Далее</button><button id="livePause">Пауза</button><button id="liveFinish">Завершить</button>';
    pane.querySelector('#liveStart').onclick=()=>{window.controlling=control('start');};
    pane.querySelector('#liveFinish').onclick=()=>{window.controlling=control('finish');};
    pane.querySelector('#liveNext').onclick=()=>{window.controlling=control('next');};
    pane.querySelector('#livePause').onclick=()=>{window.controlling=control(state.room.paused?'resume':'pause');};
    window.readRole=refreshLive;
    const s=await refreshLive();
    renderLive(s);
    return s;
   }
   return refresh();
  },{fixture:{room:fixture.room,code:fixture.code},role,token:next,code,hostCode,finaleCode,joinName});
  return {c,page,configure,initial:await configure(token,name)};
 }
 const [teacher,p1,p2,screen]=await Promise.all([
  role('host',fixture.host,{width:1366,height:768}),
  role('player',fixture.player,{width:390,height:844},'Player One'),
  role('player',fixture.second,{width:390,height:844},'Player Two'),
  role('projector',null,{width:1440,height:900})
 ]);
 assert.equal(teacher.initial.host,true);
 for(const role of [teacher,p1,p2,screen]){
  assert.equal(role.initial.phase,'lobby');
  assert.equal(role.initial.question,null);
 }
 await teacher.page.locator('#liveStart').click();
 await teacher.page.evaluate(()=>window.controlling);
 const [teacherStart,p1Start,,screenStart]=await Promise.all([teacher,p1,p2,screen].map(role=>role.page.evaluate(()=>window.readRole())));
 assert.equal(teacherStart.phase,'question');
 assert.equal(teacherStart.question.correct,1);
 assert.equal(p1Start.question.correct,undefined);
 assert.equal(screenStart.question.correct,undefined);
 assert.equal(screenStart.room_id,undefined);
 assert.equal(screenStart.answer,null);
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
 assert.deepEqual(recovered.me,p1Start.me);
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
   assert.notEqual(state.question_generation,p1Start.question_generation);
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
 let confirmed=false;
 teacher.page.once('dialog',async dialog=>{confirmed=true;await dialog.accept();});
 await teacher.page.locator('#liveFinish').click();
 await teacher.page.evaluate(()=>window.controlling);
 assert.equal(confirmed,true);
 for(const role of [teacher,p1,p2,screen]){
  const final=await role.page.evaluate(()=>window.readRole());
  assert.equal(final.phase,'finished');
  assert.equal(final.question,null);
  assert.equal(final.teams[0].score,30);
 }
 assert.equal(await screen.page.getByRole('heading',{name:'Вот это была игра!'}).count(),1);
 assert.equal(await screen.page.locator('.projection-finale .finale-rank-score').first().textContent(),'30');
 assert.equal(seen.filter(x=>x.method==='qwiz_party_control_checked'&&x.status===200).length,6);
 assert.equal(seen.filter(x=>x.method==='org_next_join'&&x.status===200).length,2);
 assert.ok(seen.some(x=>x.anonymous&&x.method==='qwiz_party_projection_read'&&x.status===200));
 // Drive the original QR URL and original team-request builder at phone width.
 const invited=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
 await invited.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
 const tab=await invited.newPage();tab.on('pageerror',()=>errors.push(true));
 await tab.goto(base+'/roles');
 const fromLobby=seen.length;
 const captain=await tab.evaluate(async({invite,token,lobbyHandler})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const client=nativeRpc({enabled:true,disposable:true,publicLobby:true,origin:location.origin,role:'player',room:invite.room,code:invite.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:token}}})}}});
  const claimable=QwizTeams.joinRequest(invite.code,'Browser captain','Fixture group');
  const join=await client.rpc(claimable.method,claimable.args);
  if(join.error||join.data.team_id!==null)throw Error('captain must begin without a team');
  const ctx={client,room:{room_id:invite.room}};
  const refresh=async()=>{
   const state=await client.rpc('qwiz_party_state_read',{p_code:invite.code});
   if(state.error)throw Error('lobby state '+state.error.code);
   ctx.room=state.data;
  };
  await refresh();
  if(!ctx.room.team_lobby.can_claim)throw Error('first player cannot claim captain');
  let error;
  new Function('ctx','notice','signal','refreshRoom',lobbyHandler)(ctx,(_target,message,kind)=>{
    if(kind==='error')error=message;
  },()=>{},refresh);
  await window.QwizLobbyAction('claim');
  if(error||!ctx.room.team_lobby.my_captain||!ctx.room.team_lobby.captains_ready)throw Error(error||'captain not ready');
  return {via:ctx.room.me.id,team:ctx.room.team_lobby.captain_team};
 },{invite:fixture.invite,token:fixture.player,lobbyHandler});
 assert.equal(captain.team,fixture.invite.team);
 assert.deepEqual(seen.slice(fromLobby).map(x=>x.method),['org_next_join','qwiz_party_state_read','qwiz_lobby_action','qwiz_party_state_read']);
 const invite={...fixture.invite,...captain};
 const entry=await tab.evaluate(({code,team,via})=>QwizTeams.url(code,team,via),invite);
 const url=new URL(entry);
 await tab.goto(base+'/roles'+url.search);
 const qr=await tab.evaluate(async({invite,token})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const client=nativeRpc({enabled:true,disposable:true,origin:location.origin,role:'player',room:invite.room,code:invite.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:token}}})}}});
  const req=QwizTeams.joinRequest(invite.code,'Browser QR guest','Fixture group');
  if(req.method!=='qwiz_join_team'||req.args.p_team!==invite.team||req.args.p_inviter!==invite.via)throw Error('wrong invitation contract');
  const reply=await client.rpc(req.method,req.args);
  if(reply.error)throw Error('QR join '+reply.error.code);
  return reply.data;
 },{invite,token:fixture.second});
 assert.equal(qr.team_id,fixture.invite.team);
 assert.equal(qr.code,fixture.invite.code);
 assert.ok(qr.player_id);
 assert.equal(seen.filter(x=>x.method==='qwiz_join_team'&&x.status===200).length,1);
 const beforeHandoff=seen.length;
 const after=await tab.evaluate(async({invite,token,lobbyHandler,target})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const client=nativeRpc({enabled:true,disposable:true,publicLobby:true,origin:location.origin,role:'player',room:invite.room,code:invite.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:token}}})}}});
  const ctx={client,room:{room_id:invite.room}};
  const refresh=async()=>{
   const state=await client.rpc('qwiz_party_state_read',{p_code:invite.code});
   if(state.error)throw Error('lobby state '+state.error.code);
   ctx.room=state.data;
  };
  let error;
  new Function('ctx','notice','signal','refreshRoom',lobbyHandler)(ctx,(_target,message,kind)=>{
    if(kind==='error')error=message;
  },()=>{},refresh);
  await window.QwizLobbyAction('rename',{name:'Северный ветер'});
  if(error||!ctx.room.teams.some(t=>t.name==='Северный ветер'))throw Error(error||'new name missing');
  await window.QwizLobbyAction('transfer',{player_id:target});
  if(error||ctx.room.team_lobby.my_captain)throw Error(error||'old captain still active');
  const stale=QwizTeams.joinRequest(invite.code,'Browser captain','Fixture group');
  const refusal=await client.rpc(stale.method,stale.args);
  if(refusal.error?.code!=='forbidden')throw Error('old QR still active');
  const newer=new URL(QwizTeams.url(invite.code,invite.team,target));
  history.replaceState(null,'','/roles'+newer.search);
  const updated=QwizTeams.joinRequest(invite.code,'Browser captain','Fixture group');
  const accepted=await client.rpc(updated.method,updated.args);
  if(accepted.error||accepted.data.team_id!==invite.team||accepted.data.player_id!==ctx.room.me.id)
    throw Error('new QR did not retain the original seat');
  return accepted.data.team_id;
 },{invite,token:fixture.player,lobbyHandler,target:qr.player_id});
 assert.equal(after,invite.team);
 assert.deepEqual(seen.slice(beforeHandoff).map(x=>[x.method,x.status]),[
  ['qwiz_lobby_action',200],['qwiz_party_state_read',200],['qwiz_lobby_action',200],['qwiz_party_state_read',200],
  ['qwiz_join_team',403],['qwiz_join_team',200]
 ]);
 console.log('PUBLIC_ANSWER_BROWSER_CAPTAIN_HANDOFF original_rename=1 original_transfer=1 old_qr_denied=1 new_qr_accepted=1 same_seat=1');
 const manual=fixture.manual;
 const manualContext=await browser.newContext({serviceWorkers:'block',viewport:{width:1366,height:840}});
 await manualContext.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
 const manualPage=await manualContext.newPage();manualPage.on('pageerror',()=>errors.push(true));
 await manualPage.goto(base+'/roles');
 const initialManual=await manualPage.evaluate(async({manual,token,rosterCode,assignCode,listener})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const client=nativeRpc({enabled:true,disposable:true,publicLobby:true,origin:location.origin,
    role:'host',room:manual.room,code:manual.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:token}}})}}});
  const $=id=>document.getElementById(id);
  const el=document.createElement('div');el.id='hostPlayers';document.body.appendChild(el);
  const rpc=async(method,args)=>{
   const reply=await client.rpc(method,args);
   if(reply.error)throw Error(method+' '+reply.error.code);
   return reply.data;
  };
  const ctx={room:null};
  const paint=new Function('s','$','esc',rosterCode);
  async function refreshRoom(){
   ctx.room=await rpc('qwiz_party_state_read',{p_code:manual.code});
   paint(ctx.room,$,QwizStage.esc);
   window.manualRoster=ctx.room.players;
  }
  const assign=new Function('ctx','rpc','signal','refreshRoom','notice',assignCode+'\nreturn assign;')(
   ctx,rpc,()=>{},refreshRoom,(_target,message)=>{window.manualError=message;});
  new Function('$','assign',listener)($,(...args)=>(window.manualPending=assign(...args)));
  await refreshRoom();
  return ctx.room.players[0];
 },{manual,token:fixture.host,rosterCode,assignCode,listener});
 assert.notEqual(initialManual.team_id,manual.team);
 const assignmentStart=seen.length;
 await manualPage.locator('[data-team-for]').selectOption(manual.team);
 await manualPage.evaluate(()=>window.manualPending);
 assert.equal(await manualPage.evaluate(()=>window.manualError??null),null);
 assert.equal(await manualPage.evaluate(()=>window.manualRoster[0].team_id),manual.team);
 assert.deepEqual(seen.slice(assignmentStart).map(x=>[x.method,x.status]),[
  ['org_next_assign',200],['qwiz_party_state_read',200]
 ]);
 console.log('PUBLIC_ANSWER_BROWSER_MANUAL original_roster=1 original_assignment=1 persisted_team=1 assign_posts=1');

 // Run the original form handler with real room creation and a fresh room binding.
 const createContext=await browser.newContext({serviceWorkers:'block',viewport:{width:1366,height:840}});
 await createContext.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
 const createPage=await createContext.newPage();createPage.on('pageerror',()=>errors.push(true));
 await createPage.goto(base+'/roles');
 const directory=fixture.election;
 await createPage.evaluate(async({directory,createHandler})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const login={rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:directory.host}}})}};
  const base={enabled:true,disposable:true,publicLobby:true,origin:location.origin,role:'host',client:login};
  const client=nativeRpc(base);
  const el=document.createElement('div');
  el.innerHTML='<form id="createRoomForm"><select id="roomQuizSelect"><option></option></select><input id="roomTitle"><button id="createRoomButton">Создать</button></form>';
  document.body.appendChild(el);
  const $=id=>document.getElementById(id);
  $('roomQuizSelect').options[0].value=directory.quiz;
  $('roomTitle').value='Новая комната выборов';
  const ctx={roomCode:null,room:null},storage=new Map();
  const rpc=async(method,args)=>{
   const reply=await client.rpc(method,args);
   if(reply.error)throw Error(method+' '+reply.error.code);
   return reply.data;
  };
  const refresh=async()=>{
   // The synthetic pane binds the host reader to the new room code.
   // Obtain the room UUID from the JSON response to the existing state read.
   const response=await fetch('/rest/v1/rpc/qwiz_party_state_read',{method:'POST',
    headers:{'content-type':'application/json',authorization:'Bearer '+directory.host},
    body:JSON.stringify({p_code:ctx.roomCode})});
   if(!response.ok)throw Error('created room unavailable');
   ctx.room=await response.json();
  };
  const createRoom=new Function('$','busy','notice','rpc','ctx','storage','renderQrPanels','refreshRoom','renderRoom',
   createHandler+'\nreturn createRoom;')(
   $, (button,on)=>{button.disabled=on;},(_target,message,kind)=>{if(kind==='error')window.creationError=message;},
   rpc,ctx,storage,()=>{},refresh,()=>{window.createdRoom=ctx.room;window.savedCode=storage.get('host-room');});
  $('createRoomForm').onsubmit=event=>{window.creationPending=createRoom(event);};
 },{directory,createHandler});
 const createStart=seen.length;
 await createPage.getByRole('button',{name:'Создать'}).click();
 await createPage.evaluate(()=>window.creationPending);
 assert.equal(await createPage.evaluate(()=>window.creationError??null),null);
 const created=await createPage.evaluate(()=>window.createdRoom);
 assert.equal(created.phase,'lobby');
 assert.equal(created.title,'Новая комната выборов');
 assert.equal(created.teams.length,1);
 assert.equal(created.team_lobby.confirmed,false);
 assert.equal(await createPage.evaluate(()=>window.savedCode),created.code);
 assert.deepEqual(seen.slice(createStart).map(x=>[x.method,x.status]),[
  ['org_next_create_room',200],['qwiz_party_state_read',200]
 ]);
 console.log('PUBLIC_ANSWER_BROWSER_CREATE original_create_handler=1 distinct_room=1 stored_code=1 teams=1 create_posts=1');
 
 // Render the untouched player's ballot block in separate mobile contexts.
 const election={room:created.room_id,code:created.code,late:directory.late};
 const electionStart=seen.length;
 async function ballotRole(role,token){
  const c=await browser.newContext({serviceWorkers:'block',viewport:{width:role==='player'?390:1366,height:844}});
  await c.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
  const page=await c.newPage();page.on('pageerror',()=>errors.push(true));
  await page.goto(base+'/roles');
  const joined=await page.evaluate(async({election,role,token,lobbyHandler,ballotBlock})=>{
   const {nativeRpc}=await import('/native-rpc.mjs');
   const client=nativeRpc({enabled:true,disposable:true,publicLobby:true,origin:location.origin,
    role,room:election.room,code:election.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:token?{access_token:token}:null}})}}});
   const call=async(method,args)=>{
    const r=await client.rpc(method,args);
    if(r.error)throw Error(method+' '+r.error.code);
    return r.data;
   };
   const ctx={client,room:{room_id:election.room}};
   const el=document.getElementById('gameContent');
   const render=new Function('s','lb','el','me','myTeam','esc','text',ballotBlock);
   const read=async()=>{
    ctx.room=await call(role==='projector'?'qwiz_party_projection_read':'qwiz_party_state_read',{p_code:election.code});
    if(role==='player'){
     const me=ctx.room.me;
     render(ctx.room,ctx.room.team_lobby,el,me,ctx.room.teams.find(t=>t.id===me?.team_id),QwizStage.esc,()=>{});
    }
    return ctx.room;
   };
   new Function('ctx','notice','signal','refreshRoom',lobbyHandler)(ctx,(_target,message,kind)=>{
    if(kind==='error')window.ballotFailure=message;
   },()=>{},read);
   const original=window.QwizLobbyAction;
   window.QwizLobbyAction=(...args)=>(window.ballotPending=original(...args));
   window.ballotRead=read;
   window.electionHostAction=p_action=>call('qwiz_lobby_action',{p_room:election.room,p_action,p_input:{}});
   window.enableElection=()=>call('qwiz_team_admin',{p_room:election.room,p_action:'settings',p_input:{mode:'election',count:1}});
   window.electionStart=async()=>{
    const s=await read();
    return call('qwiz_party_control_checked',{p_room:election.room,p_action:'start',p_revision:s.control_revision});
   };
   if(role!=='player')return null;
   const req=QwizTeams.joinRequest(election.code,'Browser voter','Fixture group');
   return call(req.method,req.args);
  },{election:{room:election.room,code:election.code},role,token,lobbyHandler,ballotBlock});
  return {page,joined};
 }
 const v1=await ballotRole('player',fixture.player),v2=await ballotRole('player',fixture.second);
 const teacherElection=await ballotRole('host',directory.host);
 const projectorElection=await ballotRole('projector',null);
 assert.equal(v1.joined.team_id,null);
 assert.equal(v2.joined.team_id,null);
 assert.deepEqual(await teacherElection.page.evaluate(()=>window.enableElection()),{ok:true});
 assert.equal((await teacherElection.page.evaluate(()=>window.electionHostAction('confirm'))).mode,'election');
 const lateVoter=await ballotRole('player',election.late);
 assert.ok(lateVoter.joined.team_id);
 const lateState=await lateVoter.page.evaluate(()=>window.ballotRead());
 assert.equal(lateState.team_lobby.can_vote,false);
 assert.equal(await lateVoter.page.locator('[data-captain-election]').count(),0);
 const choose=async ({page},id)=>{
  await page.evaluate(()=>window.ballotRead());
  const form=page.locator('[data-captain-election]');
  await form.locator('select').selectOption(id);
  await form.getByRole('button').click();
  await page.evaluate(()=>window.ballotPending);
  assert.equal(await page.evaluate(()=>window.ballotFailure??null),null);
 };
 await choose(v1,v1.joined.player_id);
 assert.equal((await v1.page.evaluate(()=>window.ballotRead())).team_lobby.captains_ready,false);
 await choose(v2,v1.joined.player_id);
 const completed=await projectorElection.page.evaluate(()=>window.ballotRead());
 assert.equal(completed.team_lobby.captains_ready,true);
 assert.deepEqual(completed.team_lobby.candidates,[]);
 assert.equal((await teacherElection.page.evaluate(()=>window.electionStart())).phase,'question');
 const requests=seen.slice(electionStart);
 assert.equal(requests.filter(x=>x.method==='qwiz_lobby_action'&&x.status===200).length,3);
 console.log('PUBLIC_ANSWER_BROWSER_ELECTION original_ballot=1 original_submit=1 strict_majority=1 late_guest_without_ballot=1 projector_candidates=0 starts=1 lobby_posts=3');
 const buildContext=await browser.newContext({serviceWorkers:'block',viewport:{width:1366,height:840}});
 await buildContext.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
 const buildPage=await buildContext.newPage();buildPage.on('pageerror',()=>errors.push(true));
 await buildPage.goto(base+'/roles');
 await buildPage.evaluate(async({fixture,launchHandler})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const client=nativeRpc({enabled:true,disposable:true,publicLobby:true,origin:location.origin,role:'host',
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:fixture.host}}})}}});
  const el=document.createElement('section');
  el.innerHTML='<select id="launchBuild"><option></option></select><input id="launchTitle">'+
   '<button id="launchButton">Открыть сборку</button><button id="restartLaunchButton">Новая комната</button><p id="launchMessage"></p>';
  document.body.appendChild(el);
  const $=id=>document.getElementById(id);
  $('launchBuild').options[0].value=fixture.build;
  $('launchTitle').value='Браузерная сборка';
  const state={buildId:null,room:null};
  const rpc=async(method,args)=>{
   const response=await client.rpc(method,args);
   if(response.error)throw Error(method+' '+response.error.code);
   window.latestLaunch=response.data;
   return response.data;
  };
  const selectRoom=async(code)=>{
   const response=await fetch('/rest/v1/rpc/qwiz_party_state_read',{method:'POST',
    headers:{'content-type':'application/json',authorization:'Bearer '+fixture.host},body:JSON.stringify({p_code:code})});
   if(!response.ok)throw Error('prepared room unavailable');
   state.room=await response.json();window.latestPreparedState=state.room;
  };
  const launch=new Function('$','disable','msg','state','buildSignature','rpc','loadRooms','selectRoom','audienceWindow','bindAudienceRealtime',
    launchHandler+'\nreturn launch;')($,(id,on)=>{$(id).disabled=on;},(id,value,err)=>{$(id).textContent=value;if(err)window.launchError=value;},
      state,()=>'',rpc,async()=>{},selectRoom,null,()=>{});
  $('launchButton').onclick=()=>{window.latestLaunchPending=launch(false);};
  $('restartLaunchButton').onclick=()=>{window.latestLaunchPending=launch(true);};
 },{fixture:fixture.prepared,launchHandler});
 const browserPrepareStart=seen.length;
 const invoke=async name=>{
  await buildPage.getByRole('button',{name}).click();
  await buildPage.evaluate(()=>window.latestLaunchPending);
  assert.equal(await buildPage.evaluate(()=>window.launchError??null),null);
  return buildPage.evaluate(()=>window.latestLaunch);
 };
 const reopened=await invoke('Открыть сборку');
 assert.equal(reopened.reused,true);
 const fresh=await invoke('Новая комната');
 assert.equal(fresh.reused,false);
 assert.notEqual(fresh.code,reopened.code);
 const same=await invoke('Открыть сборку');
 assert.equal(same.code,fresh.code);
 assert.equal(same.reused,true);
 const preparedState=await buildPage.evaluate(()=>window.latestPreparedState);
 assert.equal(preparedState.title,'Браузерная сборка');
 assert.equal(preparedState.phase,'lobby');
 assert.deepEqual(seen.slice(browserPrepareStart).map(x=>[x.method,x.status]),[
  ['qwiz_prepare_room',200],['qwiz_party_state_read',200],['qwiz_prepare_room_mode',200],['qwiz_party_state_read',200],
  ['qwiz_prepare_room',200],['qwiz_party_state_read',200]
 ]);
 console.log('PUBLIC_ANSWER_BROWSER_PREPARE original_launch_handler=1 reuse=1 force_new=1 reopened_same_room=1 prepare_posts=3');
 const introScope={room:preparedState.room_id,code:preparedState.code};
 async function introPane(role,token,viewport){
  const c=await browser.newContext({serviceWorkers:'block',viewport});
  await c.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
  const page=await c.newPage();page.on('pageerror',()=>errors.push(true));
  await page.goto(base+'/roles');
  await page.evaluate(async({introScope,role,token,phoneIntroCode,screenIntroCode,preparedRoundCode,finaleCode})=>{
   const {nativeRpc}=await import('/native-rpc.mjs');
   const client=nativeRpc({enabled:true,disposable:true,publicLobby:true,origin:location.origin,
    role,room:introScope.room,code:introScope.code,
    client:{rpc(){throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:token?{access_token:token}:null}})}}});
   const call=async(method,args)=>{
    const r=await client.rpc(method,args);
    if(r.error)throw Error(method+' '+r.error.code);
    return r.data;
   };
   const $=id=>document.getElementById(id);
   const seconds=iso=>Math.max(0,Math.ceil((Date.parse(iso)-Date.now())/1000));
   const player=new Function('QwizStage','esc','remaining',phoneIntroCode+'\nreturn roundIntroMarkup;')(QwizStage,QwizStage.esc,seconds);
   const screen=new Function('QwizStage','$','escapeText','seconds',screenIntroCode+'\nreturn roundIntroScene;')(QwizStage,$,QwizStage.esc,seconds);
   const results=new Function('QwizStage','$','escapeText','seconds',preparedRoundCode+'\nreturn automaticRoundStandings;')(QwizStage,$,QwizStage.esc,seconds);
   const finale=new Function('QwizStage','$','escapeText',finaleCode+'\nreturn finalShow;')(QwizStage,$,QwizStage.esc);
   window.introRead=async()=>{
    const s=await call(role==='projector'?'qwiz_party_projection_read':'qwiz_party_state_read',{p_code:introScope.code});
    if(s.phase==='countdown'&&role==='player')$('gameContent').innerHTML=player(s);
    if(role==='projector'){
     if(s.phase==='countdown')screen(s);
     if(s.activity?.type==='round_stats')results(s);
     if(s.phase==='finished')finale(s);
    }
    return s;
   };
   window.preparedAnswer=async(s,index)=>call('qwiz_submit_answer',{p_room:introScope.room,p_payload:{
    index,expected_question_index:s.index,expected_question_generation:s.question_generation}});
   window.preparedNext=async()=>{
    const s=await window.introRead();
    return call('qwiz_party_control_checked',{p_room:introScope.room,p_action:'next',p_revision:s.control_revision});
   };
   if(role==='host'){
    window.introConfirm=()=>call('qwiz_lobby_action',{p_room:introScope.room,p_action:'confirm',p_input:{}});
    window.introStart=async()=>{
     const s=await window.introRead();
     return call('qwiz_party_control_checked',{p_room:introScope.room,p_action:'start',p_revision:s.control_revision});
    };
   }
   if(role==='player'){
    const req=QwizTeams.joinRequest(introScope.code,'Browser intro','Fixture group');
    await call(req.method,req.args);
   }
  },{introScope,role,token,phoneIntroCode,screenIntroCode,preparedRoundCode,finaleCode});
  return page;
 }
 const introHost=await introPane('host',fixture.prepared.host,{width:1366,height:840});
 const phone=await introPane('player',fixture.player,{width:390,height:844});
 const projector=await introPane('projector',null,{width:1440,height:900});
 assert.equal((await introHost.evaluate(()=>window.introConfirm())).confirmed,true);
 assert.equal((await introHost.evaluate(()=>window.introStart())).phase,'countdown');
 const stageBegin=seen.length;
 const initial=await Promise.all([introHost,phone,projector].map(p=>p.evaluate(()=>window.introRead())));
 for(const pane of initial){
  assert.equal(pane.phase,'countdown');
  assert.equal(pane.question,null);
  assert.equal(pane.ends_at,initial[0].ends_at);
 }
 assert.equal(await phone.locator('#playerCountdown').count(),1);
 assert.equal(await projector.locator('#countdownNumber').count(),1);
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(initial[0].ends_at)-Date.now())+120));
 const afterIntro=await Promise.all([introHost,phone,projector].map(p=>p.evaluate(()=>window.introRead())));
 for(const pane of afterIntro){
  assert.equal(pane.phase,'question');
  assert.equal(pane.ends_at,afterIntro[0].ends_at);
 }
 assert.equal(afterIntro[1].question.correct,undefined);
 assert.ok(afterIntro[1].question_generation);
 assert.equal(seen.length-stageBegin,6);
 console.log('PUBLIC_ANSWER_BROWSER_PREPARED_INTRO original_phone=1 original_projector=1 same_deadline=1 first_question=1 browser_reads=6');
 assert.equal((await phone.evaluate(s=>window.preparedAnswer(s,0),afterIntro[1])).accepted,true);
 assert.equal((await introHost.evaluate(()=>window.preparedNext())).phase,'question');
 const secondPrepared=await phone.evaluate(()=>window.introRead());
 assert.equal(secondPrepared.index,1);
 assert.notEqual(secondPrepared.question_generation,afterIntro[1].question_generation);
 assert.equal((await phone.evaluate(s=>window.preparedAnswer(s,1),secondPrepared)).accepted,true);
 assert.equal((await introHost.evaluate(()=>window.preparedNext())).phase,'intermission');
 const interim=await projector.evaluate(()=>window.introRead());
 assert.equal(interim.round_results.teams[0].score,20);
 assert.deepEqual(interim.round_results.players,[]);
 assert.equal(await projector.getByRole('heading',{name:'Итоги раунда'}).count(),1);
 assert.equal(await projector.locator('.team-matrix-score').first().textContent(),'20');
 assert.equal((await introHost.evaluate(()=>window.preparedNext())).phase,'finished');
 const finalPrepared=await projector.evaluate(()=>window.introRead());
 assert.equal(finalPrepared.teams[0].score,20);
 assert.equal(await projector.locator('.projection-finale').count(),1);
 assert.equal(await projector.locator('.projection-finale .finale-rank-score').first().textContent(),'20');
 console.log('PUBLIC_ANSWER_BROWSER_PREPARED_FINALE original_projector_stats=1 original_projector_final=1 answered=2 score=20');
 const mixedStart=seen.length;
 await buildPage.evaluate(id=>{
  document.getElementById('launchBuild').options[0].value=id;
  document.getElementById('launchTitle').value='Дуэль в сборке из редактора';
 },fixture.prepared.mixed_build);
 const mixedNew=await invoke('Открыть сборку');
 const mixedReopened=await invoke('Открыть сборку');
 assert.equal(mixedNew.total_questions,2);
 assert.equal(mixedNew.reused,false);
 assert.equal(mixedReopened.reused,true);
 assert.equal(mixedReopened.code,mixedNew.code);
 const mixedStatus=await buildPage.evaluate(()=>window.latestPreparedState);
 assert.equal(mixedStatus.title,'Дуэль в сборке из редактора');
 assert.equal(mixedStatus.phase,'lobby');
 assert.deepEqual(seen.slice(mixedStart).map(x=>[x.method,x.status]),[
  ['qwiz_prepare_room',200],['qwiz_party_state_read',200],['qwiz_prepare_room',200],['qwiz_party_state_read',200]
 ]);
 console.log('PUBLIC_ANSWER_BROWSER_PREPARE_MIXED_CAPTAIN original_launch_handler=1 questions=2 reused=1 posts=2');
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
 console.log('PUBLIC_ANSWER_BROWSER_LOBBY original_claim_handler=1 from_empty_room=1 pending_identity=1 claim_requests=1 original_qr=1 qr_requests=1 external_requests=0');
 console.log('PUBLIC_ANSWER_BROWSER_LIFECYCLE role_clients=4 original_join_requests=2 choice_handlers=3 original_host_controls=6 original_projector_finale=1 score=30 pause_resume=1 reconnect=1 replay=0 external_requests=0');
}finally{
 await browser?.close();
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
