// Isolated browser contract: actual request/poll/consent/submit, synthetic
// microphone and rendering only. PostgreSQL owns timing and receipt identity.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const f=JSON.parse(process.env.QWIZ_BROWSER_FIXTURE);delete process.env.QWIZ_BROWSER_FIXTURE;
const upstream=new URL(f.rust);assert.equal(upstream.hostname,'127.0.0.1');
const source=async name=>readFile(new URL('../../next/'+name,import.meta.url),'utf8');
const noise=await source('noise-round.js'),score=await source('noise-score.js'),capture=await source('noise-capture.js');
const a=noise.indexOf('async function request(v,'),b=noise.indexOf('function renderRanks(',a);
assert.ok(a>=0&&b>a);
const code=noise.slice(a,b);
const native=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]();
async function step(command){
 console.log(JSON.stringify({command}));
 const result=await lines.next();assert.ok(!result.done);assert.equal(JSON.parse(result.value).ok,true);
}
const seen=[];let dropped=0;
const server=createServer(async(req,res)=>{
 try{
  const scripts={'/native-rpc.mjs':native,'/score.js':score,'/capture.js':capture};
  if(Object.hasOwn(scripts,req.url))return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}).end(scripts[req.url]);
  if(req.url==='/page')return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><script src="/score.js"></script><script src="/capture.js"></script><main></main>');
  const method=req.url?.match(/^\/rest\/v1\/rpc\/(qwiz_noise_snapshot|qwiz_noise_claim|qwiz_noise_submit)$/)?.[1];
  if(req.method!=='POST'||!method)return res.writeHead(404).end();
  let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error('body limit');}
  const auth=req.headers.authorization;
  const role=auth==='Bearer '+f.host?'host':auth==='Bearer '+f.player?'player':auth==='Bearer '+f.second?'second':!auth?'screen':'unknown';
  const headers={'content-type':'application/json'};if(auth)headers.authorization=auth;
  const reply=await fetch(new URL(req.url,upstream),{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(6000)});
  const bytes=Buffer.from(await reply.arrayBuffer()),data=JSON.parse(bytes.toString());
  seen.push({method,role,status:reply.status,accepted:data===true});
  res.writeHead(reply.status,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store'});
  if(!dropped&&method==='qwiz_noise_submit'&&data===true){dropped++;res.write(bytes.subarray(0,1),()=>res.destroy());return;}
  res.end(bytes);
 }catch{if(!res.headersSent)res.writeHead(502);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
let browser;
const timeout=setTimeout(()=>{console.error('noise browser contract timeout');process.exit(1);},45000);
try{
 browser=await chromium.launch({headless:true,timeout:15000});
 const context=await browser.newContext({serviceWorkers:'block'}),base='http://127.0.0.1:'+server.address().port;
 let external=0;
 await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():(external++,r.abort()));
 const page=await context.newPage();await page.goto(base+'/page');
 await page.evaluate(async({f,code})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const check=(v,m)=>{if(!v)throw Error(m)};
  let legacy=0,stops=0,destroys=0;
  const make=(role,token,source)=>({
   role,code:f.code,source,offset:0,bestRtt:Infinity,failures:0,levels:[],bars:[],sent:new Set(),pending:new Map(),nextSend:new Map(),firstSend:new Map(),
   client:nativeRpc({enabled:true,disposable:true,origin:location.origin,role:role==='screen'?'projector':role,room:f.room,code:f.code,
    client:{rpc(){legacy++;throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:token}}})}}})
  });
  const mic={create:({onState})=>({async start(){onState('ready');return true;},stop(){stops++},destroy(){destroys++}})};
  const api=new Function('QwizNoiseMic','canConsent','readyRust','paint','queuePoll','pollDelay','boundary','text','signalLevel','paintSignal',
   code+'\nreturn {request,poll,consent,submit};')(mic,(role,mode,phase)=>role!=='screen'&&(role!=='host'||mode==='hall')&&['rules','permission'].includes(phase),()=>null,()=>{},()=>{},()=>0,()=>{},()=>{},()=>null,()=>{});
  const host=make('host',f.host,f.source),player=make('player',f.player,f.source),other=make('player',f.second,f.other),screen=make('screen',null,f.other);
  const target=f.hall?host:player,views=[host,player,other,screen];
  const pollAll=async()=>{for(const v of views){await api.poll(v);check(!v.error&&v.snapshot?.attempt===f.attempt,'snapshot failed');}};
  await pollAll();
  check(screen.snapshot.mode===(f.hall?'hall':'devices')&&!('hall_source' in screen.snapshot),'public projection');
  await api.consent(target);
  check(target.micState==='ready'&&(!f.hall||target.claimed),'consent or hall claim failed');
  const forbidden=await (f.hall?player:host).client.rpc('qwiz_noise_submit',{p_attempt:f.attempt,p_instance:f.source,p_slot:0,p_quiet:20,p_observed:25});
  check(forbidden.error?.code==='unsupported_native_rpc','wrong role passed');
  window.lab={api,views,target,screen,pollAll,check,stats:()=>({legacy,stops,destroys})};
 },{f,code});
 await step('settle');
 await page.evaluate(async({hall})=>{
  const {api,target,pollAll,check}=lab;
  await pollAll(); // changed server start invalidates capture and claim
  if(hall)target.claimed=true; // existing server claim retained in this time-warp fixture
  const slot=target.schedule.slots[0];
  target.capture={snapshot:()=>({quiet:20,observed:25}),invalidate(){}};
  target.firstSend.set(slot.index,0);await api.submit(target,slot);
  check(!target.sent.has(0)&&target.pending.size===0,'lost reply incorrectly accepted');
  // The actual retry path is same attempt/slot/counts, never another authority.
  target.nextSend.set(0,0);await api.submit(target,slot);
  check(target.sent.has(0)&&target.pending.size===0,'idempotent receipt not recovered');
 },{hall:f.hall});
 await step('restart');
 await page.evaluate(async()=>{
  const {target,pollAll,check}=lab;await pollAll();
  check(target.sent.size===0&&target.pending.size===0&&!target.claimed,'attempt restart retained stale state');
 });
 await step('expired');
 await page.evaluate(async({f})=>{
  const {api,target,pollAll,check}=lab;await pollAll();
  const late=await api.request(target,'qwiz_noise_submit',{p_attempt:f.attempt,p_instance:f.source,p_slot:0,p_quiet:20,p_observed:25});
  check(late===false,'expired receipt accepted');
 },{f});
 await step('cancelled');
 const result=await page.evaluate(async({f})=>{
  const {target,pollAll,check,views,stats}=lab;await pollAll();
  const denied=await target.client.rpc('qwiz_noise_submit',{p_attempt:f.attempt,p_instance:f.source,p_slot:0,p_quiet:20,p_observed:25});
  check(denied.error?.code==='unsupported_native_rpc','cancelled binding accepted');
  for(const v of views)v.client.close();
  return stats();
 },{f});
 assert.equal(external,0);assert.equal(result.legacy,0);assert.equal(dropped,1);
 const writes=seen.filter(x=>x.method==='qwiz_noise_submit');
 assert.equal(writes.length,3);assert.deepEqual(writes.map(x=>x.accepted),[true,true,false]);
 assert.ok(writes.every(x=>x.role===(f.hall?'host':'player')));
 assert.equal(seen.filter(x=>x.method==='qwiz_noise_claim'&&x.accepted).length,f.hall?1:0);
 console.log(JSON.stringify({nativeNoiseBrowser:'passed',mode:f.hall?'hall':'devices',dropped,acceptedReplies:2,expiredDenied:1,legacyReplays:0}));
}finally{clearTimeout(timeout);await browser?.close();await new Promise(resolve=>server.close(resolve));}
