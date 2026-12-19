// Disposable real browser/Rust/PostgreSQL contract, not production UI.
// Execute the actual player claim/reconciliation and host control functions,
// with only rendering, timers unrelated to this scenario and UI stubs.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const fixture=JSON.parse(process.env.QWIZ_BROWSER_FIXTURE);
delete process.env.QWIZ_BROWSER_FIXTURE;
const upstream=new URL(fixture.rust);
assert.equal(upstream.hostname,'127.0.0.1');
const source=async name=>readFile(new URL('../../next/'+name,import.meta.url),'utf8');
const app=await source('app.js'),workspace=await source('workspace.js');
function extract(s,first,last){
 const a=s.indexOf(first),b=s.indexOf(last,a);
 assert.ok(a>=0&&b>a,'missing client function');
 return s.slice(a,b);
}
const playerCode=[
 extract(app,'async function sendAnswerOnce(','// Player RPCs must never'),
 extract(app,'function questionGeneration(','// Preserve draft inputs'),
 extract(app,'function matchesAnswerQuestion(','function lockClaimControls('),
 extract(app,'async function completeAnswerClaim(','async function submitAnswer(')
].join('\n');
const verdictCode=extract(app,'async function requestAssemblyVerdict(','function assemblyVerdictKey(');
const hostCode=[
 extract(workspace,'async function boundedRoomRpc(','async function readLiveRoom('),
 extract(workspace,'const pendingRoomControls=new Set();','let audienceWindow=null')
].join('\n');
const nativeSource=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
const methods=new Set(['qwiz_party_state_read','qwiz_party_projection_read','qwiz_submit_answer','qwiz_party_control_checked','qwiz_my_question_result']);
const seen=[],drops=new Set();
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}).end(nativeSource);
  if(req.url==='/page')return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><main></main>');
  const method=req.url?.split('/').at(-1);
  if(req.method!=='POST'||req.url!=='/rest/v1/rpc/'+method||!methods.has(method))return res.writeHead(404).end();
  let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('body limit');}
  const args=JSON.parse(body),auth=req.headers.authorization;
  const role=auth==='Bearer '+fixture.host?'host':auth==='Bearer '+fixture.player?'player':auth==='Bearer '+fixture.other?'other':auth==='Bearer '+fixture.outsider?'outsider':!auth?'public':'unknown';
  const headers={'content-type':'application/json'};if(auth)headers.authorization=auth;
  const reply=await fetch(new URL(req.url,upstream),{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(8000)});
  const bytes=Buffer.from(await reply.arrayBuffer());
  const action=args.p_action||null;
  seen.push({method,role,action,status:reply.status});
  res.writeHead(reply.status,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store'});
  const drop=reply.ok&&(method==='qwiz_submit_answer'&&role==='player'?'answer':method==='qwiz_party_control_checked'&&role==='host'&&action==='resume'?'resume':null);
  if(drop&&!drops.has(drop)){drops.add(drop);res.write(bytes.subarray(0,Math.min(5,bytes.length-1)),()=>res.destroy());return;}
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
 const result=await page.evaluate(async({f,playerCode,hostCode,verdictCode})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const requestVerdict=new Function(verdictCode+'\nreturn requestAssemblyVerdict;')();
  const check=(v,message)=>{if(!v)throw Error(message);};
  let legacy=0,locks=0,reconciles=0,accepted=0;
  const make=(role,token)=>nativeRpc({enabled:true,disposable:true,origin:location.origin,role,room:f.room,code:f.code,
   client:{rpc(){legacy++;throw Error('unexpected legacy replay');},auth:{getSession:async()=>({data:{session:{access_token:token}}})}}});
  const player=make('player',f.player),host=make('host',f.host),other=make('player',f.other),outsider=make('player',f.outsider),screen=make('projector',null),falseHost=make('host',f.player);
  const clients=[player,host,other,outsider,screen,falseHost];
  const snapshot=async api=>{const r=await api.rpc('qwiz_party_state_read',{p_code:f.code});if(r.error)throw Error(r.error.code);return r.data;};
  const messages=[];
  const state={db:host,roomCode:f.code,roomChannelGeneration:1,room:await snapshot(host)};
  const hostFns=new Function('state','refreshLive','disable','msg','roomReadiness','renderLive',
   hostCode+'\nreturn {control,boundedRoomRpc};')(state,async()=>{
    const s=await snapshot(host);check(s.host===true&&s.room_id===f.room,'host read scope');state.room=s;return s;
   },()=>{},(_id,message,error)=>messages.push({message,error}),()=>{},()=>{});
  try{
   check(state.room.host===true,'host scope missing');
   const rev=state.room.control_revision;
   check((await falseHost.rpc('qwiz_party_control_checked',{p_room:f.room,p_action:'pause',p_revision:rev})).error?.code==='forbidden','server accepted player as host');
   check((await outsider.rpc('qwiz_party_state_read',{p_code:f.code})).error?.code==='forbidden','server accepted outsider');
   check((await player.rpc('qwiz_submit_answer',{p_room:'other',p_payload:{}})).error?.code==='unsupported_native_rpc','wrong room allowed');
   await hostFns.control('pause');check(state.room.paused===true,'pause did not reach actual controller');
   await hostFns.control('resume');
   // The existing controller reports the lost reply; the next normal
   // authoritative read confirms the commit. It never repeats the command.
   check(messages.some(m=>m.error),'lost control reply not reported');
   state.room=await snapshot(host);check(state.room.paused===false,'resume not committed');
   const ctx={client:player,roomCode:f.code,room:await snapshot(player),mode:'game',playerRoomUser:'fixture-user',clockOffset:0};
   const playerFns=new Function('ctx','refreshRoom','lockClaimControls','reopenCheckedAnswer','notice','renderGame','renderQrPanels','connectRoom','assemblyVerdictKey','playerArcadeActivity',
    playerCode+'\nreturn {completeAnswerClaim,dataState,guardedChoice,questionGeneration};')(ctx,async()=>{
      reconciles++;playerFns.dataState(await snapshot(player),ctx.answerClaim);
    },()=>locks++,()=>{throw Error('confirmed response reopened');},()=>{},()=>{},()=>{},()=>{},()=>null,a=>a);
   check(playerFns.questionGeneration(ctx.room)===f.generation,'fixture generation is not browser-compatible');
   const verdictArgs={p_room:f.room,p_index:0};
   const verdict=api=>api.rpc('qwiz_my_question_result',verdictArgs);
   check((await verdict(player)).error?.code==='round_closed','early verdict leaked');
   check((await verdict(outsider)).error?.code==='forbidden','outsider verdict leaked');
   check((await verdict(host)).error?.code==='unsupported_native_rpc','host transport verdict allowed');
   check((await verdict(screen)).error?.code==='unsupported_native_rpc','projector verdict allowed');
   const claim={room:f.room,code:f.code,index:ctx.room.index,generation:playerFns.questionGeneration(ctx.room),member:ctx.room.me.id,
    boundCode:ctx.roomCode,user:ctx.playerRoomUser,client:player,controller:new AbortController(),checking:false};
   ctx.answerClaim=claim;
   const args={p_room:f.room,p_payload:playerFns.guardedChoice(claim,{index:1})};
   await playerFns.completeAnswerClaim(claim,'qwiz_submit_answer',args,()=>{accepted++;ctx.answerAck={room_id:f.room,index:claim.index};},true);
   check(ctx.room.has_answer===true&&ctx.answerClaim===null&&ctx.answerAck?.scope?.generation===f.generation,'lost answer was not reconciled');
   check(locks===1&&reconciles===1&&accepted===0&&claim.controller.signal.aborted,'unexpected answer claim path');
   check((await snapshot(other)).has_answer===false,'other participant inherited answer');
   const projected=await screen.rpc('qwiz_party_projection_read',{p_code:f.code});
   check(!projected.error&&!('me' in projected.data)&&!('question_generation' in projected.data),'projector private data');
   await hostFns.control('reveal');check(state.room.phase==='result','host reveal failed');
   check((await snapshot(player)).phase==='result','player result not visible');
   // Execute the exact production read function against the live transport.
   const own=await requestVerdict(player,await snapshot(player));
   const absent=await requestVerdict(other,await snapshot(other));
   check(own.answered===true&&own.correct===true&&Object.keys(own).length===2,'own verdict mismatch');
   check(absent.answered===false&&absent.correct===false&&Object.keys(absent).length===2,'unanswered verdict mismatch');
   check((await player.rpc('qwiz_my_question_result',{...verdictArgs,p_index:1})).error?.code==='round_closed','wrong index leaked');
   check((await verdict(outsider)).error?.code==='forbidden','outsider result leaked');
   return {legacy,locks,reconciles,accepted,phase:state.room.phase};
  }finally{for(const api of clients)api.close();}
 },{f:fixture,playerCode,hostCode,verdictCode});
 assert.deepEqual(result,{legacy:0,locks:1,reconciles:1,accepted:0,phase:'result'});
 assert.equal(external.length,0);
 assert.deepEqual([...drops].sort(),['answer','resume']);
 assert.deepEqual(seen.filter(x=>x.method==='qwiz_submit_answer'),[{method:'qwiz_submit_answer',role:'player',action:null,status:200}]);
 assert.deepEqual(seen.filter(x=>x.method==='qwiz_party_control_checked'&&x.role==='host').map(x=>[x.action,x.status]),[['pause',200],['resume',200],['reveal',200]]);
 assert.equal(seen.filter(x=>x.method==='qwiz_party_state_read'&&x.role==='outsider'&&x.status===403).length,1);
 console.log(JSON.stringify({nativeOrdinaryBrowser:'passed',dropped:2,answerWrites:1,hostWrites:3,legacyReplays:0,reconciles:1,privateVerdict:'passed'}));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
