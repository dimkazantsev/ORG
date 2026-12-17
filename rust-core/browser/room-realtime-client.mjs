import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
export async function browserRoomEvents(fixture){
 const {readFile}=await import('node:fs/promises');
 const schedulers={};
 for(const [role,file,first,last] of [
  ['player','app.js','function scheduleRefresh(','async function refreshRoom('],
  ['host','workspace.js','function scheduleRoomRefresh(','function subscribeRoom('],
  ['projector','presenter.js','function scheduleProjectionRefresh(','function scheduleProjectionPoll(']
 ]){
  const text=await readFile(new URL('../../next/'+file,import.meta.url),'utf8');
  const a=text.indexOf(first),b=text.indexOf(last,a);
  assert(a>=0&&b>a);schedulers[role]=text.slice(a,b);
 }
 const upstream=new URL(fixture.ws);upstream.protocol='http:';
 const reads={host:0,player:0,projector:0};
 const nativeSource=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
 const server=createServer(async(req,res)=>{
  try{
   if(req.url==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}).end(nativeSource);
   const method=req.url?.match(/^\/rest\/v1\/rpc\/(qwiz_party_state_read|qwiz_party_projection_read)$/)?.[1];
   if(req.method==='POST'&&method){
    const auth=req.headers.authorization;
    const role=method==='qwiz_party_projection_read'&&!auth?'projector':auth==='Bearer '+fixture.host?'host':auth==='Bearer '+fixture.member?'player':null;
    if(!role)return res.writeHead(401).end();
    const url=new URL('/rest/v1/rpc/'+method,upstream);
    const headers={'content-type':'application/json'};
    if(auth)headers.authorization=auth;
    let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error('body limit');}
    const reply=await fetch(url,{method:'POST',headers,body});
    reads[role]++;
    res.writeHead(reply.status,{'content-type':'application/json','cache-control':'no-store'}).end(await reply.text());return;
   }
   res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><meta charset="utf-8"><main></main>');
  }catch{if(!res.headersSent)res.writeHead(502);res.end()}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 let browser;
 try{
  browser=await chromium.launch({headless:true,timeout:15000});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.addScriptTag({path:fileURLToPath(new URL('../../next/room-read.js',import.meta.url))});
  await page.evaluate(async({f,schedulers})=>{
   const {nativeRpc}=await import('/native-rpc.mjs');
   const Original=window.WebSocket;
   const sockets=[];
   window.WebSocket=class extends Original{constructor(...args){super(...args);sockets.push(this)}};
   const roles={};
   function clientFor(token,counters){
    return {
     auth:{async getSession(){counters.auth++;return {data:{session:{access_token:token}}}}},
     channel(code){
      counters.legacy++;
      return {topic:'realtime:'+code,on(){return this},subscribe(cb){queueMicrotask(()=>cb('SUBSCRIBED'));return this},send(){counters.sends++;return Promise.resolve('ok')}};
     },
     removeChannel(){counters.removed++;return Promise.resolve()}
    };
   }
   const baseline={legacy:0,auth:0,removed:0,sends:0};
   const disabled=clientFor(f.host,baseline);
   let handle=QwizRoomEvents.channel(disabled,'TEST',f.room,'host');
   if(baseline.legacy!==1||baseline.auth!==0)throw Error('disabled mode changed');
   QwizRoomEvents.remove(disabled,handle);
   window.QwizRustRealtime={enabled:true,nativeRpc:true,endpoint:'wss://example.invalid/stand/room-events/ws'};
   handle=QwizRoomEvents.channel(disabled,'TEST',f.room,'host');
   if(baseline.legacy!==2||baseline.auth!==0||sockets.length!==0)throw Error('untrusted endpoint accepted');
   QwizRoomEvents.remove(disabled,handle);
   window.QwizRustRealtime={enabled:true,nativeRpc:true,endpoint:f.ws,projectorCredential:async()=>({room:f.room,ticket:f.ticket})};
   for(const role of ['host','player','projector']){
    const counters={legacy:0,auth:0,removed:0,sends:0,signals:0,subscriptions:0,reads:0,completed:0,errors:0};
    const client=clientFor(role==='host'?f.host:f.member,counters);
    // Invoke the actual existing role scheduler, but count its snapshot
    // requests rather than mounting the unrelated full UI.
    const transport=nativeRpc({enabled:true,disposable:true,origin:location.origin,role,room:f.room,code:f.code,
     client:{auth:{getSession:async()=>({data:{session:{access_token:role==='host'?f.host:f.member}}})}}});
    const read=async()=>{
     counters.reads++;
     try{
      const {data:state,error}=await transport.rpc(role==='projector'?'qwiz_party_projection_read':'qwiz_party_state_read',{p_code:f.code});
      if(error||state.code!==f.code)throw Error('snapshot failed');
      counters.completed++;
     }catch{counters.errors++;}
    };
    const prelude={
     player:'const ctx={roomCode:code,connectionEpoch:0};const refreshRoom=read;',
     host:'const state={roomCode:code,connectionEpoch:0};let roomEventTimer=null;const refreshLive=read;',
     projector:'const ctx={};let room=code,presenterEventTimer=null;const refresh=read;'
    }[role];
    const name={player:'scheduleRefresh',host:'scheduleRoomRefresh',projector:'scheduleProjectionRefresh'}[role];
    const schedule=new Function('read','code',prelude+schedulers[role]+';return '+name)(read,f.code);
    const channel=QwizRoomEvents.channel(client,'TEST',role==='projector'?null:f.room,role)
     .on('broadcast',{event:'phase'},()=>{counters.signals++;schedule()})
     .subscribe(s=>{if(s==='SUBSCRIBED'){counters.subscriptions++;schedule()}});
    roles[role]={client,channel,counters,transport};
   }
   window.testRoomEvents={roles,sockets};
  },{f:fixture,schedulers});
  await page.waitForFunction(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.signals===1&&r.counters.subscriptions===1),null,{timeout:10000});
  assert(await page.evaluate(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.legacy===0)));
  await page.waitForFunction(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.completed===1),null,{timeout:10000});
  assert.deepEqual(reads,{host:1,player:1,projector:1});
  // The server transport is read-only; best-effort UI broadcast does not
  // create a second subscription or send a gameplay command.
  await page.evaluate(()=>testRoomEvents.roles.player.channel.send({type:'broadcast',event:'phase'}));
  async function waitSignals(n){
   await page.waitForFunction(n=>Object.values(testRoomEvents.roles).every(r=>r.counters.signals>=n),n,{timeout:10000});
  }
  return {
   async committed(){
    await waitSignals(2);
    assert(await page.evaluate(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.signals===2&&r.counters.legacy===0&&r.counters.sends===0)));
    await page.waitForFunction(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.completed===2),null,{timeout:10000});
    assert.deepEqual(reads,{host:2,player:2,projector:2});
   },
   async burst(){
    await waitSignals(3);
    await page.waitForFunction(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.completed===3),null,{timeout:10000});
    assert.deepEqual(reads,{host:3,player:3,projector:3});
    assert(await page.evaluate(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.errors===0&&r.counters.signals===3)));
    return {host:reads.host-2,player:reads.player-2,projector:reads.projector-2};
   },
   async disconnect(){
    // Member auth frames are sent in creation order; locate player by
    // intercepting its second socket (host, player, projector).
    await page.evaluate(()=>testRoomEvents.sockets[1].close());
    await page.waitForFunction(()=>testRoomEvents.roles.player.counters.legacy===1,null,{timeout:5000});
   },
   async recovered(){
    await waitSignals(4);
    await page.waitForFunction(()=>testRoomEvents.roles.player.counters.removed===1&&testRoomEvents.roles.player.counters.subscriptions>=3,null,{timeout:10000});
    const stats=await page.evaluate(()=>Object.fromEntries(Object.entries(testRoomEvents.roles).map(([k,v])=>[k,v.counters])));
    assert.equal(stats.host.legacy,0);assert.equal(stats.projector.legacy,0);
    assert.equal(stats.player.legacy,1);assert.equal(stats.player.removed,1);assert.equal(stats.player.auth,2);
    assert.equal(stats.player.signals,4);
   },
   async close(){
    try{await page.evaluate(()=>Promise.all(Object.values(testRoomEvents.roles).map(r=>{r.transport.close();return QwizRoomEvents.remove(r.client,r.channel)})))}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
   }
  };
 }catch(error){await browser?.close();await new Promise(resolve=>server.close(resolve));throw error}
}

 
// Real same-origin popup with the actual workspace projection function.
// Only the unrelated legacy channel and screen rendering are stubbed.
export async function projectorPopup(fixture){
 const {readFile}=await import('node:fs/promises');
 const script=await readFile(new URL('../../next/room-read.js',import.meta.url),'utf8');
 const workspace=await readFile(new URL('../../next/workspace.js',import.meta.url),'utf8');
 const begin=workspace.indexOf('let audienceWindow=null,stopAudienceRealtime=null;');
 const end=workspace.indexOf('let copyRoomTimer=',begin);
 assert(begin>=0&&end>begin);
 const presenter=await readFile(new URL('../../next/presenter.js',import.meta.url),'utf8');
 const start=presenter.indexOf('function subscribe(){');
 const finish=presenter.indexOf('async function init(){',start);
 assert(start>=0&&finish>start);
 const nativeSource=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
 let issued=0;
 const upstream=new URL(fixture.ws);upstream.protocol='http:';upstream.pathname='/rest/v1/rpc/qwiz_room_projector_ticket';
 const server=createServer(async(req,res)=>{
  try{
   if(req.url==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}).end(nativeSource);
   if(req.method==='POST'&&req.url==='/rest/v1/rpc/qwiz_room_projector_ticket'){
    let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error('body limit')}
    if(req.headers.authorization!=='Bearer '+fixture.host)return res.writeHead(401).end();
    const upstreamReply=await fetch(upstream,{method:'POST',headers:{authorization:req.headers.authorization,'content-type':'application/json'},body,redirect:'error'});
    if(upstreamReply.ok)issued++;
    res.writeHead(upstreamReply.status,{'content-type':'application/json','cache-control':'no-store'}).end(await upstreamReply.text());return;
   }
   if(req.url==='/room-read.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(script);
   if(req.url==='/host.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(workspace.slice(begin,end));
   if(req.url==='/presenter.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(presenter.slice(start,finish));
   const code='ABCD1234';
   const configuration=JSON.stringify({enabled:true,nativeRpc:true,endpoint:fixture.ws});
   if(req.url?.startsWith('/presenter.html')){
    res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><script src="/room-read.js"></script><script>window.QwizRustRealtime='+configuration+';let room="'+code+'";let count=0,legacy=0;const ctx={client:{channel(code){legacy++;return {topic:"realtime:"+code,on(){return this},subscribe(){return this}}},removeChannel(){return Promise.resolve()}}};function scheduleProjectionRefresh(){count++}</script><script src="/presenter.js"></script><script>subscribe()</script>');return;
   }
   res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><script src="/room-read.js"></script><script>window.QwizRustRealtime='+configuration+';const state={roomCode:"'+code+'",room:{room_id:'+JSON.stringify(fixture.room)+'},db:{}};let transport;async function rpc(name,args){transport??=import("/native-rpc.mjs").then(({nativeRpc})=>nativeRpc({enabled:true,disposable:true,origin:location.origin,role:"host",room:state.room.room_id,code:state.roomCode,client:{auth:{getSession:async()=>({data:{session:{access_token:'+JSON.stringify(fixture.host)+'}}})}}}));const r=await (await transport).rpc(name,args);if(r.error)throw Error(r.error.code);return r.data} function msg(){throw Error("popup failed")}</script><script src="/host.js"></script><button onclick="projection()">open</button>');
  }catch{if(!res.headersSent)res.writeHead(502);res.end()}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 let browser;
 try{
  browser=await chromium.launch({headless:true,timeout:15000});
  const context=await browser.newContext();
  const host=await context.newPage();
  const base='http://127.0.0.1:'+server.address().port;
  await host.goto(base);
  const popupEvent=host.waitForEvent('popup');
  await host.locator('button').click();
  const popup=await popupEvent;
  await popup.waitForFunction(()=>count>=2,null,{timeout:10000});
  assert.equal(issued,1);
  assert(await popup.evaluate(()=>opener===null&&location.hash===''&&location.search==='?room=ABCD1234'&&localStorage.length===0&&sessionStorage.length===0&&legacy===0));
  const sibling=await context.newPage();await sibling.goto(base);
  // An unrelated same-origin page can send a connect message to the host
  // only through a different WindowProxy. It must not be accepted.
  const denied=await host.evaluate(async()=>{
   const frame=document.createElement('iframe');frame.src='about:blank';document.body.append(frame);
   const ch=new MessageChannel();let response=false;ch.port1.onmessage=()=>response=true;
   window.dispatchEvent(new MessageEvent('message',{origin:location.origin,source:frame.contentWindow,data:{type:'qwiz-projector-connect',code:state.roomCode},ports:[ch.port2]}));
   await new Promise(r=>setTimeout(r,100));ch.port1.close();ch.port2.close();frame.remove();return !response;
  });
  assert(denied);assert.equal(issued,1);await sibling.close();
  return {
   async renewed(){
    await popup.waitForFunction(()=>count>=4,null,{timeout:12000});
    assert.equal(issued,2);
    assert(await popup.evaluate(()=>opener===null&&localStorage.length===0&&sessionStorage.length===0));
    await popup.reload();
    await popup.waitForFunction(()=>count>=2,null,{timeout:12000});
    assert.equal(issued,3);
   },
   async close(){try{await host.evaluate(()=>stopAudienceRealtime?.())}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}}
  };
 }catch(e){await browser?.close();await new Promise(resolve=>server.close(resolve));throw e}
}
