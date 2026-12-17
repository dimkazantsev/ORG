// Full unchanged profile.html/profile.js rehearsal against disposable Rust/PostgreSQL.
// Only auth issuance is fixture-provisioned. No real Supabase or external requests.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const f=JSON.parse(process.env.QWIZ_BROWSER_FIXTURE);
delete process.env.QWIZ_BROWSER_FIXTURE;
const upstream=new URL(f.rust);
assert.equal(upstream.hostname,'127.0.0.1');
const root=fileURLToPath(new URL('../../',import.meta.url));
const native=await readFile(new URL('./native-rpc.mjs',import.meta.url));
const allowed=new Set(['profile.html','profile.js','profile.css','theme.css','motion.css','teams.css','teams.js','avatar-art.js','vendor/qrcode.min.js','manifest.webmanifest','pwa.js']);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
const seen=[];let badRequests=0;
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(req.method==='GET'){
   if(path==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}).end(native);
   const name=path.startsWith('/next/')?path.slice(6):null;
   if(path!=='/favicon.svg'&&(!name||!allowed.has(name)&&!/^assets\/[a-zA-Z0-9_./-]+\.(?:svg|webp|png|woff2)$/.test(name)))return res.writeHead(404).end();
   const file=resolve(root,'.'+path);
   if(!file.startsWith(resolve(root)+sep))return res.writeHead(404).end();
   let data;try{data=await readFile(file)}catch{return res.writeHead(404).end();}
   return res.writeHead(200,{'content-type':mime[extname(file)]||'application/octet-stream','cache-control':'no-store'}).end(data);
  }
  if(req.method!=='POST'||path!=='/rest/v1/rpc/qwiz_student_identity'){badRequests++;return res.writeHead(404).end();}
  let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('body limit');}
  const action=JSON.parse(body).p_action;
  const device=Object.keys(f.devices).find(k=>req.headers.authorization==='Bearer '+f.devices[k]);
  if(!device){badRequests++;return res.writeHead(403).end();}
  const reply=await fetch(new URL(path,upstream),{method:'POST',headers:{'content-type':'application/json',authorization:req.headers.authorization},body,redirect:'error',signal:AbortSignal.timeout(8000)});
  const bytes=Buffer.from(await reply.arrayBuffer());
  let parsed;try{parsed=JSON.parse(bytes.toString('utf8'))}catch{parsed=null;}
  const trace={device,action,status:reply.status};
  if(typeof parsed?.ok==='boolean')trace.ok=parsed.ok;
  if(typeof parsed?.registered==='boolean')trace.registered=parsed.registered;
  if(typeof parsed?.error==='string'&&/^[a-z_]{1,64}$/.test(parsed.error))trace.error=parsed.error;
  // Do not log bodies, password hashes, JWTs, login values or pairing tokens.
  seen.push(trace);
  res.writeHead(reply.status,{'content-type':'application/json','cache-control':'no-store'}).end(bytes);
 }catch{badRequests++;if(!res.headersSent)res.writeHead(502);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
let browser;
const contexts=[];
try{
 browser=await chromium.launch({headless:true,timeout:15000});
 const base='http://127.0.0.1:'+server.address().port;
 const pageUrl=base+'/next/profile.html';
 const errors=[],blocked=[],modules=[];
 // Actual deferred Supabase script is replaced with an isolated fixture
 // adapter. All original profile DOM, CSS, QR and event handlers run unchanged.
 const shim=`window.supabase={createClient(_url,_key,options){
  const isolated=options?.auth?.storageKey==='qwiz-player-auth-v1';
  const host=window.__profileFixture.host&&!isolated;
  window.__profileTrace.clients.push(isolated?'isolated':'default');
  let session=host?{access_token:'host-must-not-be-sent',user:{is_anonymous:false,email:'host@example.invalid'}}:
   window.__profileFixture.fresh?null:{access_token:window.__profileFixture.token,user:{is_anonymous:true}};
  const auth={async getSession(){return {data:{session}}},async signInAnonymously(){
   window.__profileTrace.anonymous++;
   session={access_token:window.__profileFixture.token,user:{is_anonymous:true}};return {data:{session}};
  }};
  let transport;
  return {auth,async rpc(method,args){
   if(host){window.__profileTrace.hostCalls++;throw Error('wrong auth context')}
   // This classic script is fulfilled at the CDN URL, not at pageUrl.
   // A root-relative dynamic import resolves against the script's origin.
   // Pin the module to the page's disposable loopback authority explicitly.
   transport??=import(new URL('/native-rpc.mjs',location.origin).href).then(({nativeRpc})=>nativeRpc({enabled:true,disposable:true,origin:location.origin,role:'profile',client:{auth,rpc(){window.__profileTrace.legacy++;throw Error('legacy replay')}}}));
   return (await transport).rpc(method,args);
  }};
 }};`;
 async function open(device,viewport,{host=false,fresh=false,suffix=''}={}){
  const context=await browser.newContext({viewport,serviceWorkers:'block',reducedMotion:'reduce'});
  contexts.push(context);
  await context.addInitScript(({token,host,fresh})=>{
   window.__profileFixture={token,host,fresh};
   window.__profileTrace={clients:[],anonymous:0,hostCalls:0,legacy:0};
  },{token:f.devices[device],host,fresh});
  await context.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.pathname==='/native-rpc.mjs'){
    modules.push({device,local:url.origin===base});
    if(url.origin!==base)return route.abort();
   }
   if(url.origin===base)return route.continue();
   if(url.origin==='https://cdn.jsdelivr.net'&&url.pathname==='/npm/@supabase/supabase-js@2')
    return route.fulfill({contentType:'text/javascript',body:shim});
   // The existing avatar renderer has external images and SVG fallbacks.
   // Keep this test offline; no external request is transmitted.
   blocked.push(url.hostname);return route.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(15000);
  page.on('pageerror',()=>errors.push(device));
  await page.addInitScript(()=>{
   window.__profileSubmits={};
   document.addEventListener('submit',e=>{
    if(e.target instanceof HTMLFormElement){
     const key=e.target.id;
     window.__profileSubmits[key]=(window.__profileSubmits[key]||0)+1;
    }
   },true);
  });
  await page.goto(pageUrl+suffix,{waitUntil:'domcontentloaded'});
  return page;
 }
 async function snapshot(page){
  return page.evaluate(()=>{
   const known=new Set(['invalid_session','invalid_request','forbidden','stand_unavailable','stand_busy','stand_timeout','unsupported_native_rpc','legacy_path_required','invalid_stand_configuration','Пароли не совпадают.','Логин уже занят','Профиль уже привязан','Регистрация не выполнена','Проверьте логин и пароль','На устройстве уже привязан другой профиль','QR-код истек или использован','Код недействителен']);
   const msg=id=>{const el=document.getElementById(id),v=el?.textContent||'';return {error:el?.classList.contains('error')||false,kind:known.has(v)?v:v?'other_message':'empty'};};
   const form=document.getElementById('studentRegister');
   return {auth:msg('authMessage'),profile:msg('profileMessage'),submits:window.__profileSubmits,
     trace:window.__profileTrace,validity:form?[...form.querySelectorAll('input')].map(e=>({id:e.id,valid:e.validity.valid,missing:e.validity.valueMissing,pattern:e.validity.patternMismatch,short:e.validity.tooShort})):[],
     selected:document.querySelector('#registerAvatars .avatar-pick.selected')?.dataset.avatar||null,
     dashboard:!document.getElementById('dashboard').hidden};
  });
 }
 async function panel(page,id){
  try{await page.waitForFunction(id=>!document.getElementById(id).hidden,id);}
  catch{throw Error('profile panel '+id+' not reached '+JSON.stringify({state:await snapshot(page),rpc:seen,proxyErrors:badRequests,pageErrors:errors}));}
 }
 async function submit(page,formId){
  const before=await page.evaluate(id=>window.__profileSubmits[id]||0,formId);
  const validity=await page.evaluate(id=>document.getElementById(id).checkValidity(),formId);
  assert.ok(validity,'invalid form '+formId+' '+JSON.stringify(await snapshot(page)));
  await page.locator('#'+formId+' button[type=submit]').click();
  try{await page.waitForFunction(({id,before})=>(window.__profileSubmits[id]||0)===before+1,{id:formId,before},{timeout:2000});}
  catch{throw Error('submit event missing '+formId+' '+JSON.stringify({state:await snapshot(page),rpc:seen}));}
 }
 async function text(page,id,expected){await page.waitForFunction(({id,expected})=>document.getElementById(id).textContent===expected,{id,expected});}
 async function error(page,id){await page.waitForFunction(id=>document.getElementById(id).classList.contains('error')&&document.getElementById(id).textContent.length>0,id);}
 async function layout(page){
  await page.evaluate(()=>document.fonts.ready);
  const x=await page.evaluate(()=>({
   width:innerWidth,scroll:document.documentElement.scrollWidth,
   viewport:document.querySelector('meta[name=viewport]')?.content,
   dashboard:document.querySelector('#dashboard').getBoundingClientRect().width
  }));
  assert.ok(x.scroll<=x.width+2,'horizontal page overflow');
  assert.ok(x.viewport.includes('width=device-width'));
  return x.width;
 }
 const desktop=await open('owner',{width:1280,height:900},{host:true,fresh:true});
 await panel(desktop,'authPanel');
 assert.deepEqual(modules.filter(x=>x.device==='owner'),[{device:'owner',local:true}],
  'auth adapter must import the module from loopback, not CDN '+JSON.stringify({modules,state:await snapshot(desktop),rpc:seen,proxyErrors:badRequests,pageErrors:errors}));
 assert.deepEqual(seen.filter(x=>x.device==='owner'),[{device:'owner',action:'me',status:200,registered:false}],
  'initial native identity read must succeed '+JSON.stringify({state:await snapshot(desktop),rpc:seen,proxyErrors:badRequests,pageErrors:errors}));
 assert.equal(await desktop.locator('#authMessage').textContent(),'');
 assert.deepEqual(await desktop.evaluate(()=>window.__profileTrace),{clients:['default','isolated'],anonymous:1,hostCalls:0,legacy:0});
 await desktop.locator('#authRegisterTab').click();
 await desktop.locator('#registerFullName').fill('Browser Student');
 await desktop.locator('#registerNickname').fill('Browser');
 await desktop.locator('#registerLogin').fill(f.login);
 await desktop.locator('#registerPassword').fill('fixture-browser-old-123');
 await desktop.locator('#registerPasswordConfirm').fill('fixture-browser-bad-123');
 await submit(desktop,'studentRegister');
 await text(desktop,'authMessage','Пароли не совпадают.');
 assert.equal(seen.filter(x=>x.action==='register').length,0);
 await desktop.locator('#registerPasswordConfirm').fill('fixture-browser-old-123');
 await desktop.locator('#registerAvatars details summary').click();
 await desktop.locator('#registerAvatars [data-avatar=zebra]').click();
 assert.equal(await desktop.locator('#registerAvatars .avatar-pick.selected').getAttribute('data-avatar'),'zebra');
 await submit(desktop,'studentRegister');
 // A failure here must expose the actual RPC outcome, rather than only a
 // dashboard timeout. Distinguish invalid form, lost transport and rejection.
 try{
  await desktop.waitForFunction(()=>!document.getElementById('dashboard').hidden||
    (document.getElementById('authMessage').classList.contains('error')&&!!document.getElementById('authMessage').textContent),null,{timeout:12000});
 }catch{throw Error('registration did not settle '+JSON.stringify({state:await snapshot(desktop),rpc:seen,proxyErrors:badRequests}));}
 assert.ok(await desktop.evaluate(()=>!document.getElementById('dashboard').hidden),
   'registration rejected '+JSON.stringify({state:await snapshot(desktop),rpc:seen,proxyErrors:badRequests}));
 assert.deepEqual(seen.filter(x=>x.device==='owner'&&x.action==='register'),[{device:'owner',action:'register',status:200,ok:true,registered:true}]);
 await panel(desktop,'dashboard');await text(desktop,'myLogin','@'+f.login);
 assert.equal(await desktop.locator('#registerPassword').inputValue(),'');
 assert.equal(await desktop.locator('#registerPasswordConfirm').inputValue(),'');
 await text(desktop,'statPoints','0');
 assert.equal(await desktop.locator('#myAvatar [data-animal]').getAttribute('data-animal'),'zebra');
 const widths=[await layout(desktop)];
 await desktop.locator('#myNameInput').fill('Updated Browser Student');
 await desktop.locator('#myNicknameInput').fill('Updated');
 await desktop.locator('#profileAvatars [data-avatar=fox]').click();
 await desktop.locator('#changeProfile button[type=submit]').click();
 await text(desktop,'myNickname','Updated');await text(desktop,'myFullName','Updated Browser Student');
 await desktop.locator('#oldPassword').fill('fixture-browser-wrong-123');
 await desktop.locator('#newPassword').fill('fixture-browser-new-456');
 await desktop.locator('#passwordForm button[type=submit]').click();await error(desktop,'profileMessage');
 await desktop.locator('#oldPassword').fill('fixture-browser-old-123');
 await desktop.locator('#passwordForm button[type=submit]').click();
 await desktop.waitForFunction(()=>!document.getElementById('profileMessage').classList.contains('error')&&document.getElementById('oldPassword').value==='');
 const phone=await open('login',{width:390,height:844},{fresh:true});
 await panel(phone,'authPanel');
 await phone.locator('#studentLoginName').fill(f.login);
 await phone.locator('#studentLoginPassword').fill('fixture-browser-old-123');
 await phone.locator('#studentLogin button[type=submit]').click();await error(phone,'authMessage');
 await phone.locator('#studentLoginPassword').fill('fixture-browser-new-456');
 await phone.locator('#studentLogin button[type=submit]').click();
 await panel(phone,'dashboard');await text(phone,'myNickname','Updated');
 assert.equal(await phone.locator('#studentLoginPassword').inputValue(),'');
 widths.push(await layout(phone));
 await desktop.locator('#createPair').click();
 await desktop.waitForFunction(()=>!!document.getElementById('pairQr').title);
 const qr=new URL(await desktop.locator('#pairQr').getAttribute('title'));
 assert.equal(qr.origin,base);assert.equal(qr.search,'');assert.match(qr.hash,/^#pair=[a-f0-9]{48}$/);
 assert.ok(await desktop.locator('#pairQr canvas, #pairQr img, #pairQr table').count()>0);
 const tablet=await open('paired',{width:768,height:1024},{suffix:qr.hash});
 await panel(tablet,'dashboard');await text(tablet,'myNickname','Updated');
 assert.equal(tablet.url(),pageUrl);widths.push(await layout(tablet));
 const replay=await open('replay',{width:390,height:844},{suffix:qr.hash});
 await panel(replay,'authPanel');await error(replay,'authMessage');
 assert.equal(replay.url(),pageUrl);
 const malformed=await open('malformed',{width:390,height:844},{suffix:'?pair=bad#pair=bad'});
 await panel(malformed,'authPanel');assert.equal(malformed.url(),pageUrl);
 assert.equal(seen.filter(x=>x.device==='malformed'&&x.action==='pair_claim').length,0);
 for(const page of [desktop,phone,tablet,replay,malformed]){
  const trace=await page.evaluate(()=>window.__profileTrace);assert.equal(trace.hostCalls,0);assert.equal(trace.legacy,0);
 }
 assert.equal(seen.filter(x=>x.action==='register').length,1);
 assert.equal(seen.filter(x=>x.action==='login').length,2);
 assert.equal(seen.filter(x=>x.action==='change_password').length,2);
 assert.equal(seen.filter(x=>x.action==='pair_claim').length,2);
 assert.equal(seen.filter(x=>x.action==='pair_create').length,1);
 assert.equal(badRequests,0);assert.equal(errors.length,0);
 assert.deepEqual(modules.map(x=>x.device).sort(),['login','malformed','owner','paired','replay']);
 assert.ok(modules.every(x=>x.local));
 console.log(JSON.stringify({nativeStudentProfileBrowser:'passed',viewports:widths,register:1,login:2,passwordChange:2,pairClaim:2,legacyReplays:0,hostRpc:0,pageErrors:0,blockedExternalResources:blocked.length}));
}finally{
 for(const context of contexts)await context.close();
 await browser?.close();
 await new Promise(resolve=>server.close(resolve));
}
