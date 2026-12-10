import {test,expect} from '@playwright/test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';

const sdk=`window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},rpc:async()=>({data:null,error:null}),channel:()=>({on(){return this},subscribe(){return this}}),removeChannel(){}})};`;
async function mockSite(first,second){
 let active=0;const routes=[];let corrupt=false,disconnected=false;
 const server=createServer(async(req,res)=>{
  if(disconnected){req.socket.destroy();return;}
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/set-live'){active=1;res.end('ok');return;}
  const folder=[first,second][active];
  let target=path.resolve(folder,'.'+url.pathname);
  if(!target.startsWith(path.resolve(folder)+path.sep)){res.writeHead(404).end();return;}
  try{
   if((await stat(target)).isDirectory())target=path.join(target,'index.html');
   let body=await readFile(target);
   const name=path.extname(target);
   if(corrupt&&url.pathname==='/next/index.html')body=Buffer.from('/* deliberately wrong cache fixture */');
   routes.push({count:active,path:url.pathname,query:url.search,bytes:body.length});
   res.writeHead(200,{'Cache-Control':'no-store','Content-Type':({'.js':'application/javascript','.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css','.svg':'image/svg+xml'})[name]||'application/octet-stream'});
   res.end(body);
  }catch{res.writeHead(404).end();}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 return {base:'http://127.0.0.1:'+server.address().port,go:()=>{active=1},wrong:value=>{corrupt=value},disconnect:()=>{disconnected=true},routes,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})};
}
const ready=page=>page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
const activeKeys=page=>page.evaluate(async()=>(await caches.keys()).filter(key=>key.endsWith('-static')));

test('warm PWA update reuses verified unchanged shell paths and opens all role shells offline',async({browser})=>{
 const site=await mockSite(process.env.QWIZ_PWA_FIRST,process.env.QWIZ_PWA_SECOND);
 const context=await browser.newContext({serviceWorkers:'allow'});
 try{
  await context.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
  const player=await context.newPage();
  await player.goto(site.base+'/next/',{waitUntil:'load'});await ready(player);
  const before=(await activeKeys(player))[0];expect(before).toBeTruthy();
  await player.reload({waitUntil:'load'});
  const g=await player.evaluate(()=>navigator.serviceWorker.controller&&true);
  expect(g).toBeTruthy();
  site.go();
  await player.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update()});
  await expect.poll(async()=>(await activeKeys(player)).filter(x=>x!==before).length,{timeout:14000}).toBe(1);
  await expect.poll(async()=>(await activeKeys(player)).includes(before),{timeout:14000}).toBe(false);
  const during=site.routes.filter(x=>x.count===1&&x.path.startsWith('/next/')&&!x.query);
  console.log({network:during.length,bytes:during.reduce((a,x)=>a+x.bytes,0),paths:during.map(x=>x.path)});
  expect(during.some(x=>x.path==='/next/workspace.css')).toBe(false);
  expect(during.some(x=>x.path==='/next/index.html')).toBe(true);
  site.disconnect();
  await player.reload({waitUntil:'domcontentloaded'});
  await expect(player.locator('#joinForm')).toBeVisible();
  for(const role of ['workspace','presenter','profile']){
   const page=await context.newPage();
   await page.goto(site.base+'/next/'+role+'.html',{waitUntil:'domcontentloaded'});
   await expect(page).toHaveTitle(/КВИЗ-ПРИЗ/);
   await expect.poll(()=>page.evaluate(()=>Boolean(window.QwizStage||window.QwizPWA))).toBeTruthy();
  }
 }finally{await context.close();await site.close();}
});

test('wrong CDN bytes cannot install a partial worker over the last working shell',async({browser})=>{
 const site=await mockSite(process.env.QWIZ_PWA_FIRST,process.env.QWIZ_PWA_SECOND);
 const context=await browser.newContext({serviceWorkers:'allow'});
 try{
  await context.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
  const page=await context.newPage();
  await page.goto(site.base+'/next/',{waitUntil:'load'});await ready(page);await page.reload({waitUntil:'load'});
  const before=await activeKeys(page);expect(before).toHaveLength(1);
  await page.evaluate(async()=>{
   const r=await navigator.serviceWorker.getRegistration();
   window.workerFixture='';
   r.addEventListener('updatefound',()=>{
    const w=r.installing; if(!w)return;
    w.addEventListener('statechange',()=>{window.workerFixture=w.state});
   });
  });
  site.go();site.wrong(true);
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update()});
  await expect.poll(()=>page.evaluate(()=>window.workerFixture),{timeout:14000}).toBe('redundant');
  expect(await activeKeys(page)).toEqual(before);
  site.disconnect();
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.locator('#joinForm')).toBeVisible();
 }finally{await context.close();await site.close();}
});

test('an open mobile game keeps its current worker while the new shell is waiting',async({browser})=>{
 const site=await mockSite(process.env.QWIZ_PWA_FIRST,process.env.QWIZ_PWA_SECOND);
 const context=await browser.newContext({serviceWorkers:'allow'});
 try{
  await context.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:sdk}));
  const page=await context.newPage();
  await page.goto(site.base+'/next/',{waitUntil:'load'});await ready(page);await page.reload({waitUntil:'load'});
  const before=(await activeKeys(page))[0];
  await page.evaluate(()=>{document.getElementById('gameView').hidden=false;window.playerFixture='draft-still-present'});
  site.go();
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update()});
  await expect.poll(()=>page.evaluate(async()=>Boolean((await navigator.serviceWorker.getRegistration()).waiting)),{timeout:12000}).toBe(true);
  expect((await activeKeys(page)).includes(before)).toBe(true);
  expect(await page.evaluate(()=>window.playerFixture)).toBe('draft-still-present');
  await page.evaluate(()=>{document.getElementById('gameView').hidden=true;document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(async()=>(await activeKeys(page)).includes(before),{timeout:12000}).toBe(false);
  expect(await page.evaluate(()=>window.playerFixture)).toBe('draft-still-present');
 }finally{await context.close();await site.close();}
});
