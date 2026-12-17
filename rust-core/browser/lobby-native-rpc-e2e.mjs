// Real joinRoom and QwizTeams.joinRequest against disposable Rust/PostgreSQL.
// Authentication is fixture-provisioned; rendering and persistence are stubs.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const f=JSON.parse(process.env.QWIZ_BROWSER_FIXTURE);
delete process.env.QWIZ_BROWSER_FIXTURE;
const upstream=new URL(f.rust);
assert.equal(upstream.hostname,'127.0.0.1');
const source=name=>readFile(new URL('../../next/'+name,import.meta.url),'utf8');
const app=await source('app.js'),teams=await source('teams.js');
function extract(s,a,b){
 const start=s.indexOf(a),end=s.indexOf(b,start);
 assert.ok(start>=0&&end>start,'missing production join function');
 return s.slice(start,end);
}
const joinCode=extract(app,'let joinRequestBusy=false;','async function login(');
const rpcCode=app.split('\n').find(l=>l.startsWith('async function rpc(name,params='));
assert.ok(rpcCode);
const teamCode=extract(teams,' const uuid=',' const escape=')+extract(teams,' function intent(',' function url(');
const nativeSource=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
const seen=[];let dropped=false;
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(path==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}).end(nativeSource);
  if(path==='/page')return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><input id="joinCode"><input id="joinName"><input id="joinGroup"><button id="joinButton">Join</button>');
  const method=path.split('/').at(-1);
  if(req.method!=='POST'||path!=='/rest/v1/rpc/'+method||!['org_next_join','qwiz_join_team','qwiz_party_state_read'].includes(method))return res.writeHead(404).end();
  let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('body limit');}
  const auth=req.headers.authorization;
  const role=auth==='Bearer '+f.guest?'guest':auth==='Bearer '+f.invited?'invited':'unknown';
  const headers={'content-type':'application/json'};if(auth)headers.authorization=auth;
  const reply=await fetch(new URL(path,upstream),{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(8000)});
  const bytes=Buffer.from(await reply.arrayBuffer());
  seen.push({method,role,status:reply.status});
  res.writeHead(reply.status,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store'});
  if(!dropped&&role==='guest'&&method==='org_next_join'&&reply.ok){
   dropped=true;res.write(bytes.subarray(0,Math.min(5,bytes.length-1)),()=>res.destroy());return;
  }
  res.end(bytes);
 }catch{if(!res.headersSent)res.writeHead(502);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
let browser;
try{
 browser=await chromium.launch({headless:true,timeout:15000});
 const context=await browser.newContext({serviceWorkers:'block'});
 const base='http://127.0.0.1:'+server.address().port;
 const external=[];
 await context.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();external.push(true);return r.abort();});
 const page=await context.newPage();await page.goto(base+'/page');
 const result=await page.evaluate(async({f,joinCode,rpcCode,teamCode})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const QwizTeams=new Function(teamCode+'\nreturn {intent,joinRequest};')();
  const check=(v,m)=>{if(!v)throw Error(m);};
  const $=id=>document.getElementById(id);
  let legacy=0;
  function make(token){
   const session={access_token:token};
   const client=nativeRpc({enabled:true,disposable:true,origin:location.origin,role:'player',room:f.room,code:f.code,
    client:{rpc(){legacy++;throw Error('legacy replay');},auth:{getSession:async()=>({data:{session}})}}});
   const ctx={client,roomCode:null,resumePlayer:true};
   const calls={auth:0,remember:0,consume:0,screen:0,refresh:0,errors:[]};
   const fn=new Function('ctx','QwizTeams','$','busy','notice','ensureAuth','stopStartupRecovery','rememberPlayerRoom','consumePlayerInvite','showScreen','refreshRoom',
    'let startupGeneration=0;\n'+rpcCode+'\n'+joinCode+'\nreturn joinRoom;')(
     ctx,QwizTeams,$,(button,on)=>{button.disabled=on;},(_id,msg,kind)=>{if(kind==='error')calls.errors.push(msg);},
     async()=>{calls.auth++;return session;},()=>{},
     (code,s)=>{check(code===f.code&&s===session,'remember scope');calls.remember++;},
     code=>{check(code===f.code,'consume scope');calls.consume++;},
     screen=>{check(screen==='game','wrong screen');calls.screen++;},
     async()=>{const r=await client.rpc('qwiz_party_state_read',{p_code:f.code});check(!r.error&&r.data.phase==='lobby'&&r.data.me&&!r.data.question,'invalid lobby snapshot');ctx.room=r.data;calls.refresh++;});
   return {client,ctx,calls,join:()=>fn({preventDefault(){}})};
  }
  const guest=make(f.guest),invited=make(f.invited);
  const set=(query,code=f.code)=>{history.replaceState(null,'','/page'+query);$('joinCode').value=code;$('joinName').value='  Browser Player  ';$('joinGroup').value=' Browser Group ';};
  try{
   set('?room='+f.code+'&team=invalid');await guest.join();
   check(guest.calls.auth===0&&guest.calls.errors.length===1,'invalid QR reached auth');
   set('','bad');await guest.join();
   check(guest.calls.auth===0&&guest.calls.errors.length===2,'invalid code reached auth');
   set('');await Promise.all([guest.join(),guest.join()]);
   check(guest.calls.auth===1&&guest.calls.errors.length===3&&guest.ctx.roomCode===null&&!$('joinButton').disabled,'lost reply or busy guard');
   const committed=await guest.client.rpc('qwiz_party_state_read',{p_code:f.code});
   check(!committed.error&&committed.data.me.id,'lost reply did not commit');
   await guest.join();
   check(guest.calls.auth===2&&guest.calls.refresh===1&&guest.calls.remember===1&&guest.calls.consume===1&&guest.calls.screen===1,'explicit retry lifecycle');
   check(guest.ctx.room.me.id===committed.data.me.id&&guest.ctx.room.me.team_id===committed.data.me.team_id,'retry duplicated identity');
   set('?room='+f.code+'&team='+f.team+'&via='+f.inviter);await invited.join();
   check(invited.calls.errors.length===0&&invited.calls.refresh===1&&invited.ctx.room.me.id===f.invitedId&&invited.ctx.room.me.team_id===f.team,'QR reconnect identity');
   set('?room='+f.code+'&team='+f.otherTeam+'&via='+f.inviter);await invited.join();
   check(invited.calls.errors.length===1&&invited.calls.refresh===1,'foreign team accepted');
   return {legacy,guestAuth:guest.calls.auth,guestRefresh:guest.calls.refresh,invitedRefresh:invited.calls.refresh};
  }finally{guest.client.close();invited.client.close();}
 },{f,joinCode,rpcCode,teamCode});
 assert.deepEqual(result,{legacy:0,guestAuth:2,guestRefresh:1,invitedRefresh:1});
 assert.equal(external.length,0);assert.equal(dropped,true);
 assert.deepEqual(seen.filter(x=>x.method==='org_next_join').map(x=>[x.role,x.status]),[['guest',200],['guest',200]]);
 assert.deepEqual(seen.filter(x=>x.method==='qwiz_join_team').map(x=>[x.role,x.status]),[['invited',200],['invited',403]]);
 assert.equal(seen.filter(x=>x.method==='qwiz_party_state_read').length,3);
 console.log(JSON.stringify({nativeLobbyBrowser:'passed',dropped:1,explicitRetry:1,legacyReplays:0,qrReconnect:1,foreignTeamDenied:1}));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
