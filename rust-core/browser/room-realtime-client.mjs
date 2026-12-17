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
