import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
export async function browserRoomEvents(fixture){
 const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><meta charset="utf-8"><main></main>'));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 let browser;
 try{
  browser=await chromium.launch({headless:true,timeout:15000});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.addScriptTag({path:fileURLToPath(new URL('../../next/room-read.js',import.meta.url))});
  await page.evaluate(f=>{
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
    const counters={legacy:0,auth:0,removed:0,sends:0,signals:0,subscriptions:0};
    const client=clientFor(role==='host'?f.host:f.member,counters);
    const channel=QwizRoomEvents.channel(client,'TEST',role==='projector'?null:f.room,role)
     .on('broadcast',{event:'phase'},()=>counters.signals++)
     .subscribe(s=>{if(s==='SUBSCRIBED')counters.subscriptions++});
    roles[role]={client,channel,counters};
   }
   window.testRoomEvents={roles,sockets};
  },fixture);
  await page.waitForFunction(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.signals===1&&r.counters.subscriptions===1),null,{timeout:10000});
  assert(await page.evaluate(()=>Object.values(testRoomEvents.roles).every(r=>r.counters.legacy===0)));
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
   },
   async disconnect(){
    // Member auth frames are sent in creation order; locate player by
    // intercepting its second socket (host, player, projector).
    await page.evaluate(()=>testRoomEvents.sockets[1].close());
    await page.waitForFunction(()=>testRoomEvents.roles.player.counters.legacy===1,null,{timeout:5000});
   },
   async recovered(){
    await waitSignals(3);
    await page.waitForFunction(()=>testRoomEvents.roles.player.counters.removed===1&&testRoomEvents.roles.player.counters.subscriptions>=3,null,{timeout:10000});
    const stats=await page.evaluate(()=>Object.fromEntries(Object.entries(testRoomEvents.roles).map(([k,v])=>[k,v.counters])));
    assert.equal(stats.host.legacy,0);assert.equal(stats.projector.legacy,0);
    assert.equal(stats.player.legacy,1);assert.equal(stats.player.removed,1);assert.equal(stats.player.auth,2);
    assert.equal(stats.player.signals,3);
   },
   async close(){
    try{await page.evaluate(()=>Promise.all(Object.values(testRoomEvents.roles).map(r=>QwizRoomEvents.remove(r.client,r.channel))))}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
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
 let issued=0;
 const upstream=new URL(fixture.ws);upstream.protocol='http:';upstream.pathname='/rest/v1/rpc/qwiz_room_projector_ticket';
 const server=createServer(async(req,res)=>{
  try{
   if(req.method==='POST'&&req.url==='/ticket'){
    let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error('body limit')}
    const upstreamReply=await fetch(upstream,{method:'POST',headers:{authorization:'Bearer '+fixture.host,'content-type':'application/json'},body});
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
   res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><script src="/room-read.js"></script><script>window.QwizRustRealtime='+configuration+';const state={roomCode:"'+code+'",room:{room_id:'+JSON.stringify(fixture.room)+'},db:{}};async function rpc(name,args){if(name!=="qwiz_room_projector_ticket")throw Error("unexpected rpc");const r=await fetch("/ticket",{method:"POST",body:JSON.stringify(args)});if(!r.ok)throw Error("ticket denied");return r.json()} function msg(){throw Error("popup failed")}</script><script src="/host.js"></script><button onclick="projection()">open</button>');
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
