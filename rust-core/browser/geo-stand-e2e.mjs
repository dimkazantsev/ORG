import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium,webkit}=require(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const fixture=JSON.parse(process.env.QWIZ_BROWSER_FIXTURE);
delete process.env.QWIZ_BROWSER_FIXTURE;
const rust=new URL(fixture.rust);
assert.equal(rust.hostname,'127.0.0.1');
const files=new Map([
 ['/next/russia-geo.js',[new URL('../../next/russia-geo.js',import.meta.url),'text/javascript']],
 ['/next/russia-geo.css',[new URL('../../next/russia-geo.css',import.meta.url),'text/css']],
 ['/adapter.mjs',[new URL('./geo-transport.mjs',import.meta.url),'text/javascript']]
]);
const workspace=await readFile(new URL('../../next/workspace.js',import.meta.url),'utf8');
const first=workspace.indexOf('const pendingRoomControls=new Set();');
const end=workspace.indexOf('let audienceWindow=',first);
assert.ok(first>=0&&end>first);
const seen=[];
let dropped=false;
const app=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(path==='/page'){
   return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/next/russia-geo.css"><main id="root"></main><script src="/next/russia-geo.js"></script></html>');
  }
  if(path==='/host-control.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(workspace.slice(first,end));
  if(files.has(path)){
   const [url,type]=files.get(path);
   return res.writeHead(200,{'content-type':type+'; charset=utf-8'}).end(await readFile(url));
  }
  if(req.method!=='POST'||!/^\/rest\/v1\/rpc\/qwiz_[a-z_]+$/.test(path))return res.writeHead(404).end();
  let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)return res.writeHead(413).end();}
  const auth=req.headers.authorization;
  const role=auth==='Bearer '+fixture.host?'host':auth==='Bearer '+fixture.a?'a':auth==='Bearer '+fixture.b?'b':'none';
  const headers={'content-type':'application/json'};
  for(const name of ['authorization','if-match','idempotency-key'])if(req.headers[name])headers[name]=req.headers[name];
  const upstream=await fetch(new URL(path,rust),{method:'POST',body:raw,headers});
  const bytes=Buffer.from(await upstream.arrayBuffer());
  const name=path.split('/').at(-1);
  seen.push({name,role,status:upstream.status,tag:headers['if-match'],id:headers['idempotency-key']});
  const reply={'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store'};
  for(const key of ['etag','x-qwiz-replayed'])if(upstream.headers.has(key))reply[key]=upstream.headers.get(key);
  res.writeHead(upstream.status,reply);
  if(!dropped&&name==='qwiz_geo_play'&&role==='a'&&upstream.ok){
   dropped=true;
   res.write(bytes.subarray(0,5),()=>res.destroy());
   return;
  }
  res.end(bytes);
 }catch{ if(!res.headersSent)res.writeHead(502);res.end(); }
});
app.listen(0,'127.0.0.1');
await once(app,'listening');
const base='http://127.0.0.1:'+app.address().port;
let browser;
const networkLeaks=[];
try{
 browser=await (process.env.QWIZ_BROWSER_ENGINE==='webkit'?webkit:chromium).launch({headless:true,timeout:15000});
 async function page(width,height){
  const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
  await context.route('**/*',route=>{
   if(!route.request().url().startsWith(base+'/')){networkLeaks.push(route.request().url());return route.abort();}
   return route.continue();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(9000);
  p.on('pageerror',error=>networkLeaks.push(error.message));
  await p.goto(base+'/page');
  return p;
 }
 async function adapter(p,role,token){
  await p.evaluate(async o=>{
   const {geographyTransport}=await import('/adapter.mjs');
   const fallback={data:'legacy-unchanged',error:null};
   const legacy={rpc(name,args){window.legacyCall=[name,args];return fallback}};
   window.client=geographyTransport({...o,legacy});
  },{room:fixture.room,code:fixture.code,role,token});
 }
 const host=await page(1280,850);
 await adapter(host,'host',fixture.host);
 await host.evaluate(o=>{
  window.state={roomCode:o.code,roomChannelGeneration:1,channel:{send:event=>{window.phaseHint=event;return Promise.resolve()}}};
  window.refreshLive=async()=>{const r=await window.client.rpc('qwiz_party_state',{p_code:o.code});if(r.error)throw Error(r.error.message);
   return (state.room={...r.data,room_id:o.room});};
  window.boundedRoomRpc=async(name,args)=>{const r=await window.client.rpc(name,args);if(r.error)throw Error(r.error.message);return r.data;};
  window.disable=()=>{};window.roomReadiness=()=>{};window.renderLive=()=>{};window.msg=(id,text)=>window.hostMessage=text;
  const button=document.createElement('button');button.textContent='Далее';button.id='liveNext';
  button.onclick=async()=>{await window.control('next');window.hostDone=(window.hostDone||0)+1};
  root.append(button);
 },fixture);
 await host.addScriptTag({url:base+'/host-control.js'});
 await host.evaluate(()=>refreshLive());
 await host.locator('#liveNext').click();
 await host.waitForFunction(()=>window.hostDone===1);
 assert.equal(await host.evaluate(()=>state.room.activity.type),'round');
 assert.equal(await host.evaluate(()=>phaseHint.event),'phase');
 const legacy=await host.evaluate(async()=>await client.rpc('ordinary_round',{p_code:'unchanged'}));
 assert.equal(legacy.data,'legacy-unchanged');
 assert.deepEqual(await host.evaluate(()=>legacyCall),['ordinary_round',{p_code:'unchanged'}]);

 const initial={code:fixture.code,room_id:fixture.room,phase:'intermission',
  activity:{title:'Карта России',type:'round',card_position:6,settings:{arcade_mode:'russia_map'}}};
 const p1=await page(390,844),p2=await page(430,932),projector=await page(1440,900);
 const mount=async(p,role,token)=>{
  await adapter(p,role,token);
  await p.evaluate(({o,role})=>{
   if(role==='projector')QwizGeo.mountProjector(root,o,client);
   else QwizGeo.mountPlayer(root,o,{client});
  },{o:initial,role});
 };
 await Promise.all([mount(p1,'player',fixture.a),mount(p2,'player',fixture.b),mount(projector,'projector')]);
 const answer=p=>p.locator('[data-geo-answer]').filter({has:p.getByText('Верный',{exact:true})});
 const progress=(p,n)=>p.waitForFunction(n=>document.querySelector('.geo-header strong')?.textContent.includes(n+' / 2'),n);
 await Promise.all([progress(p1,0),progress(p2,0)]);
 await projector.locator('.geo-projector h1').waitFor();
 assert.equal(await projector.locator('.geo-projector h1').textContent(),'Карта России');
 assert.equal(await projector.locator('[data-geo-answer],#geoProjAnswered').count(),0);
 await Promise.all([answer(p1).click(),answer(p2).click()]);
 await Promise.all([progress(p1,1),progress(p2,1)]);
 assert.ok(dropped);
 // Persisted progress must survive a real browser offline/online/reload cycle.
 await p2.context().setOffline(true);
 await p2.waitForFunction(()=>!navigator.onLine);
 await p2.context().setOffline(false);
 await p2.reload();
 await mount(p2,'player',fixture.b);
 await progress(p2,1);
 await Promise.all([answer(p1).click(),answer(p2).click()]);
 await Promise.all([progress(p1,2),progress(p2,2)]);
 await host.evaluate(()=>refreshLive());
 assert.equal(await host.evaluate(()=>state.room.activity.type),'round_stats');
 // Deliver the existing phase hint synthetically to projector; no new channel.
 await projector.evaluate(()=>{QwizGeo.stop('screen');root.replaceChildren();});
 assert.equal(await projector.locator('.geo-projector').count(),0);
 await host.locator('#liveNext').click();
 await host.waitForFunction(()=>window.hostDone===2);
 assert.equal(await host.evaluate(()=>state.room.phase),'finished');
 const writes=seen.filter(r=>r.name==='qwiz_geo_play');
 assert.equal(writes.length,4);
 assert.equal(new Set(writes.map(r=>r.id)).size,4);
 assert.ok(writes.every(r=>r.tag?.startsWith('"qg:')&&r.status===200));
 assert.equal(seen.filter(r=>r.name==='qwiz_party_control_checked').length,2);
 assert.equal(seen.filter(r=>r.name==='qwiz_geo_projection').length,0);
 const reads=seen.filter(r=>r.name==='qwiz_geo_read').length;
 assert.ok(reads>=4&&reads<=9,'actual watchdog reads: '+reads);
 assert.deepEqual(networkLeaks,[]);
 console.log(JSON.stringify({engine:process.env.QWIZ_BROWSER_ENGINE||'chromium',reads,plays:writes.length,hostControls:2,projectorRequests:0,droppedResponses:1}));
}finally{
 await browser?.close();
 app.closeAllConnections();
 await new Promise(resolve=>app.close(resolve));
}
