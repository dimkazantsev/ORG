import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createRenderRelease,readRenderReleaseEnv} from './provider.mjs';
import {launchDurableOwnerPreview} from '../pilot/durable-owner-edge.mjs';

const root=fileURLToPath(new URL('../..',import.meta.url));
const hostname='website-teacher-fixture.onrender.com',origin='https://'+hostname,service='srv-teacherfixture123';
const canonical='https://website-teacher-fixture.onrender.com';
const room=randomUUID(),code='AB22EF19',email='fixture@example.invalid',password='synthetic only fixture';
const jwt='abc.synthetic_owner.def', ticket='c'.repeat(64), secret=()=>randomBytes(32).toString('base64url');
const base={RENDER:'true',IS_PULL_REQUEST:'false',RENDER_SERVICE_TYPE:'web',RENDER_EXTERNAL_URL:origin,
 RENDER_EXTERNAL_HOSTNAME:hostname,RENDER_SERVICE_ID:service,QWIZ_RENDER_EXPECT_SERVICE_ID:service,
 QWIZ_RENDER_EXPECT_ORIGIN:origin,QWIZ_RENDER_DB_PROFILE:'isolated-neon-v1',PORT:'10000'};
async function listen(s){s.listen(0,'127.0.0.1');await once(s,'listening');return s.address().port;}
const close=async s=>{s.closeAllConnections();if(s.listening)await new Promise(r=>s.close(r));};
const bytes=async req=>{const b=[];for await(const item of req)b.push(item);return Buffer.concat(b);};
const ack=(res,status,value)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(value));
function call(port,path,x={}){
 return new Promise((ok,no)=>{
  const data=x.body===undefined?undefined:JSON.stringify(x.body);
  const headers={host:hostname,'x-forwarded-proto':'https',origin:canonical,...(x.headers??{}),
    ...(data===undefined?{}:{'content-type':'application/json','content-length':Buffer.byteLength(data)}),
    ...(x.ws?{connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13','sec-websocket-key':randomBytes(16).toString('base64')}:{})};
  const q=request({host:'127.0.0.1',port,path,method:x.method??(data!==undefined?'POST':'GET'),headers,timeout:6000,agent:false},async r=>{
    try{ok({status:r.statusCode,headers:r.headers,body:await bytes(r)});}catch(e){no(e);}
  });
  q.on('upgrade',(r,s)=>ok({status:r.statusCode,s}));q.on('timeout',()=>q.destroy(Error('local deadline')));q.on('error',no);q.end(data);
 });
}
async function fixture(t,{ttl=240,question}={}){
 const discovery=createServer();const port=await listen(discovery);await close(discovery);
 const env={...base,PORT:String(port),QWIZ_RENDER_RELEASE_PROFILE:'classroom-dynamic-v1'},access=secret(),edgeSecret=secret();
 const gate=createRenderRelease(env,{accessKey:access});
 const playerCookie=secret(),user=randomUUID(),actor=randomUUID(),issued=new Map(),peers=new Set(),browser=new Set();
 const log={website:0,private:0,session:0,logout:0,guest:0,forward:[],upgrade:0};
 const auth=createServer(async(q,r)=>{
   assert.equal(q.headers['x-qwiz-owner-edge'],edgeSecret);
   const v=JSON.parse(await bytes(q));
   if(q.url==='/__owner/site-login'||q.url==='/__owner/login'){
     const web=q.url==='/__owner/site-login';log[web?'website':'private']++;
     if(v.email!==email||v.password!==password)return ack(r,401,{error:'private failure that must be omitted'});
     if(v.prior)issued.delete(v.prior);
     const cookie=secret(),response={cookie,token:jwt,user,...(web?{not_after:Math.floor(Date.now()/1000)+ttl}:{})};
     issued.set(cookie,response);return ack(r,200,response);
   }
   if(q.url==='/__owner/session'){log.session++;return ack(r,issued.has(v.cookie)?200:401,issued.get(v.cookie)??{});}
   if(q.url==='/__owner/logout'){log.logout++;issued.delete(v.cookie);return ack(r,204,undefined);}
   if(q.url==='/__owner/guest'){log.guest++;return ack(r,200,{cookie:playerCookie,token:'aaa.synthetic_guest.bbb',user:actor,room,code});}
   return ack(r,401,{});
 });
 const game=createServer(async(q,r)=>{
   const payload=await bytes(q);
   log.forward.push({path:q.url,owner:q.headers.authorization==='Bearer '+jwt,projection:q.headers['x-qwiz-projector-ticket']===ticket});
   if(question&&q.url.endsWith('/qwiz_studio')){
     const action=JSON.parse(payload).p_action;
     if(action==='overview')return ack(r,200,{topics:[{id:question.topic_id,name:'Кино и мультфильмы',category:'Кино и музыка'}],builds:[]});
     if(action==='questions')return ack(r,200,{total:1,items:[question]});
   }
   return ack(r,200,q.url.endsWith('/qwiz_prepare_room')?{room_id:room,code}:{ok:true});
 });
 game.on('upgrade',(q,s)=>{
   assert.equal(q.headers.cookie,undefined);log.upgrade++;
   const accept=createHash('sha1').update(q.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
   peers.add(s);s.on('close',()=>peers.delete(s));s.on('error',()=>s.destroy());s.resume();
   s.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
 });
 const [authPort,upstreamPort]=await Promise.all([listen(auth),listen(game)]);
 gate.setBackends({authPort,upstreamPort});
 const front=await launchDurableOwnerPreview({repo:root,renderGate:gate,enablePlay:true,edgeSecret,loopbackOnly:true,
  committedPrepare:async({room:r,code:c})=>{
   assert.equal(r,room);assert.equal(c,code);
   const now=Math.floor(Date.now()/1000);
   gate.openScope({generation:randomUUID(),room,code,capacity:100,admitUntil:now+60,expiresAt:now+180},{authPort,upstreamPort});return true;
  }});
 t.after(async()=>{for(const socket of browser)socket.destroy();for(const socket of peers)socket.destroy();await front.close();await close(auth);await close(game);});
 return {perform:(path,opts)=>call(port,path,opts),log,access,browser,gate};
}
function scopedCookie(r){
 assert.equal(r.status,200);assert.equal(r.headers['set-cookie']?.length,1);
 const original=r.headers['set-cookie'][0],cookie=original.split(';',1)[0];
 assert.match(original,/^__Host-qwiz-preview-owner=/);
 assert.match(original,/; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/);
 assert.doesNotMatch(original,/release-preview|first-group-entry|Domain=/);
 const pub=JSON.parse(r.body);assert.deepEqual(Object.keys(pub).sort(),['token','user']);
 return cookie;
}
test('website login is a dynamic profile release property only, not a provider env switch',()=>{
 assert.equal(readRenderReleaseEnv({...base,QWIZ_RENDER_RELEASE_PROFILE:'classroom-dynamic-v1'}).websiteTeacher,true);
 assert.equal(readRenderReleaseEnv({...base,QWIZ_RENDER_RELEASE_PROFILE:'owner-continuity-v1'}).websiteTeacher,undefined);
 assert.equal(readRenderReleaseEnv({...base,QWIZ_RENDER_DB_PROFILE:undefined}).websiteTeacher,undefined);
 assert.throws(()=>readRenderReleaseEnv({...base,QWIZ_RENDER_RELEASE_PROFILE:'classroom-dynamic-v1',QWIZ_RENDER_WEBSITE_TEACHER:'1'}));
});
test('anonymous stock shell, same-origin native website login, scoped teacher assets/rooms/projector/WS, logout and visitors stay separate',async t=>{
 const {perform,log,browser,gate}=await fixture(t);
 const landing=await perform('/next/');assert.equal(landing.status,200);assert.equal(landing.headers['set-cookie'],undefined);
 assert.match(landing.body.toString(),/\/owner\/client\.js/);
 for(const p of ['/owner/session','/owner/entry-session','/next/workspace.html','/next/workspace.js','/next/presenter.html?room='+code,
   '/next/?room='+code])assert.equal((await perform(p)).status,401,p);
 const login=body=>perform('/owner/login',{body});
 const provided={email,password};
 assert.equal((await perform('/owner/login',{body:provided,headers:{origin:'https://elsewhere.invalid'}})).status,403);
 assert.equal((await perform('/owner/login',{body:provided,headers:{'sec-fetch-site':'cross-site'}})).status,403);
 assert.equal((await perform('/owner/login?alias=1',{body:provided})).status,401);
 const forged={cookie:'__Host-qwiz-preview-owner='+secret()};
 assert.equal((await perform('/next/workspace.html',{headers:forged})).status,401);
 assert.equal((await perform('/owner/session',{headers:forged})).status,401);
 assert.equal((await perform('/stand/room-events/ws',{headers:forged,ws:true})).status,401);
 assert.equal(log.session,0);assert.equal(log.website,0);assert.equal(log.upgrade,0);
 const cookie=scopedCookie(await login(provided));assert.equal(log.website,1);assert.equal(log.private,0);
 const headers={cookie,authorization:'Bearer '+jwt,'x-qwiz-preview-role':'host'};
 assert.equal((await perform('/owner/session',{headers:{cookie}})).status,200);
 assert.equal((await perform('/next/workspace.html',{headers:{cookie}})).status,200);
 assert.equal((await perform('/next/workspace.js?v=vote-window-20261211-v1',{headers:{cookie}})).status,200);
 assert.equal((await perform('/next/presenter.html?card-preview=1',{headers:{cookie}})).status,200);
 assert.equal((await perform('/__owner/session',{body:{},headers})).status,401);
 assert.equal((await perform('/__qwiz_release_access',{method:'POST',headers:{cookie}})).status,401);
 const rpc=(method,body,over=headers)=>perform('/rest/v1/rpc/'+method,{body,headers:over});
 assert.equal((await rpc('qwiz_studio',{p_action:'overview',p_input:{}})).status,200);
 assert.equal((await rpc('qwiz_clear_finished_rooms',{p_confirm:true})).status,403);
 assert.equal((await rpc('qwiz_prepare_room',{p_build:randomUUID()})).status,200);
 assert.equal((await perform('/next/?room='+code)).status,200);
 const guest=await perform('/owner/guest',{body:{code,name:'Synthetic student'}});
 assert.equal(guest.status,200);assert.equal(log.guest,1);
 const gc=guest.headers['set-cookie'].map(x=>x.split(';')[0]).join('; ');
 assert.equal((await rpc('qwiz_studio',{p_action:'overview',p_input:{}},{cookie:gc,authorization:'Bearer aaa.synthetic_guest.bbb','x-qwiz-preview-role':'player'})).status,401);
 assert.equal((await perform('/next/presenter.html?room='+code,{headers:{cookie}})).status,200);
 assert.equal((await rpc('qwiz_party_projection_read',{p_code:code},{cookie,'x-qwiz-projector-ticket':ticket})).status,200);
 assert.equal((await rpc('qwiz_party_projection_read',{p_code:code},{cookie})).status,401);
 assert.equal((await perform('/stand/room-events/ws',{ws:true})).status,401);
 const real=await perform('/stand/room-events/ws',{headers:{cookie},ws:true});assert.equal(real.status,101);browser.add(real.s);real.s.resume();
 assert.equal(log.upgrade,1);
 // Exhaust only the synthetic student response budget. It cannot revoke a
 // verified teacher, widen guest admission, or move teacher to release admin.
 assert.equal(gate.reserve(257*1024*1024),false);
 assert.equal((await perform('/owner/session',{headers:{cookie}})).status,200);
 assert.equal((await perform('/__qwiz_release_access',{method:'POST',headers:{cookie}})).status,401);
 gate.withdrawScope(); // Observe ordinary post-logout denial without the independent guest-budget 503.
 const after=once(real.s,'close');
 const out=await perform('/owner/logout',{body:{},headers:{cookie}});
 assert.equal(out.status,204);assert.equal(log.logout,1);await after;
 assert.equal((await perform('/next/workspace.html',{headers:{cookie}})).status,401);
 assert.equal((await rpc('qwiz_studio',{p_action:'overview'})).status,401);
 assert.equal((await perform('/stand/room-events/ws',{headers:{cookie},ws:true})).status,401);
 assert.deepEqual(log.forward.map(x=>[x.path,x.owner,x.projection]),[
  ['/rest/v1/rpc/qwiz_studio',true,false],['/rest/v1/rpc/qwiz_prepare_room',true,false],
  ['/rest/v1/rpc/qwiz_party_projection_read',false,true]
 ]);
});
test('public failures are generic and bounded, private release plane and ordinary private login remain independent',async t=>{
 const {perform,log,access}=await fixture(t);
 const visitor=await perform('/owner/login',{body:{email,password:'fixture invalid'}});
 assert.equal(visitor.status,401);assert.equal(visitor.headers['set-cookie'],undefined);
 assert.deepEqual(JSON.parse(visitor.body),{error:'owner_access_unavailable'});
 const again=await perform('/owner/login',{body:{email:'other@example.invalid',password:'fixture invalid'}});
 assert.equal(again.status,429);assert.equal(again.headers['retry-after'],'8');assert.equal(log.website,1);assert.equal(log.private,0);
 const op=await perform('/__qwiz_release_access',{method:'POST',headers:{authorization:'Bearer '+access}});
 assert.equal(op.status,204);
 const operator=op.headers['set-cookie'][0].split(';')[0];assert.match(operator,/^__Host-qwiz-release-preview=/);
 const c=scopedCookie(await perform('/owner/login',{body:{email,password},headers:{cookie:operator}}));
 assert.equal(log.private,1);assert.equal((await perform('/next/workspace.html',{headers:{cookie:operator+'; '+c}})).status,200);
 assert.equal((await perform('/next/workspace.html',{headers:{cookie:c}})).status,401,'private login is not promoted to website scope');
});
test('website cookie without an active server-issued wrapper lifetime never permits workspace or an upgrade',async t=>{
 const {perform,log}=await fixture(t,{ttl:2});
 const cookie=scopedCookie(await perform('/owner/login',{body:{email,password}}));
 assert.equal((await perform('/next/workspace.html',{headers:{cookie}})).status,200);
 const before=log.session;
 await delay(2150);
 assert.equal((await perform('/next/workspace.html',{headers:{cookie}})).status,401);
 assert.equal((await perform('/stand/room-events/ws',{ws:true,headers:{cookie}})).status,401);
 assert.equal(log.session,before);
});

test('stock bank preview admits only the exact website teacher destination and frame policies',async t=>{
 const {perform,log,access}=await fixture(t);
 const page='/next/question-preview.html?v=bank-two-actions-20261206-v1';
 const script='/next/question-preview.js?v=universal-editor-20261208-v2';
 const css='/next/question-preview.css?v=preview-fit-20261208-v2';
 for(const path of [page,script,css])assert.equal((await perform(path)).status,401);
 const cookie=scopedCookie(await perform('/owner/login',{body:{email,password}})),headers={cookie};
 const sessions=log.session;
 const result=await perform(page,{headers});assert.equal(result.status,200);
 assert.equal(log.session,sessions+1,'private authority verifies the session for the preview document');
 const preview=await (await import('node:fs/promises')).readFile(new URL('../../next/question-preview.html',import.meta.url));
 assert.deepEqual(result.body,preview);
 assert.match(result.headers['content-security-policy'],/; frame-ancestors 'self'; frame-src https:\/\/rutube\.ru\/play\/embed\/;/);
 assert.match(result.headers['content-security-policy'],/; connect-src 'none';/);
 assert.equal((await perform(script,{headers})).status,200);assert.equal((await perform(css,{headers})).status,200);
 for(const path of [page+'&id=unapproved',page.split('?')[0],script+'-unapproved',css.split('?')[0]] )assert.equal((await perform(path,{headers})).status,401);
 const shell=await perform('/next/',{headers});assert.match(shell.headers['content-security-policy'],/; frame-ancestors 'none'; frame-src 'none';/);
 const workspace=await perform('/next/workspace.html',{headers});
 assert.match(workspace.headers['content-security-policy'],/; frame-ancestors 'none';/);
 assert.ok(workspace.headers['content-security-policy'].includes('frame-src https://rutube.ru/play/embed/ '+origin+'/next/question-preview.html;'));
 const presenter=await perform('/next/presenter.html',{headers});
 assert.match(presenter.headers['content-security-policy'],/; frame-ancestors 'none'; frame-src https:\/\/rutube\.ru\/play\/embed\/;/);
 assert.equal((await perform('/next/question-preview.html',{body:{prompt:'do not accept inputs'},headers})).status,401);
 assert.equal(log.forward.length,0);
 const hostHeaders={cookie,authorization:'Bearer '+jwt,'x-qwiz-preview-role':'host'};
 assert.equal((await perform('/rest/v1/rpc/qwiz_prepare_room',{body:{p_build:randomUUID()},headers:hostHeaders})).status,200);
 const guest=await perform('/owner/guest',{body:{code,name:'Synthetic preview student'}});assert.equal(guest.status,200);
 const guestHeaders={cookie:guest.headers['set-cookie'].map(x=>x.split(';')[0]).join('; ')};
 for(const path of [page,css,script])assert.equal((await perform(path,{headers:guestHeaders})).status,401);
 const grant=await perform('/__qwiz_release_access',{method:'POST',headers:{authorization:'Bearer '+access}});
 assert.equal(grant.status,204);
 assert.equal((await perform(page,{headers:{cookie:grant.headers['set-cookie'][0].split(';')[0]}})).status,401);
 assert.equal((await perform('/owner/logout',{body:{},headers})).status,204);
 assert.equal((await perform(page,{headers})).status,401);
});

// The browser uses only an intercepted synthetic HTTPS origin. It never uses
// personal profiles, hosted service endpoints, real media or saved credentials.
const playwrightModule=process.env.QWIZ_PLAYWRIGHT_MODULE;
test('stock browser sign-in and cinema Preview button render an isolated same-origin iframe',
 {skip:!playwrightModule,timeout:30000},async t=>{
 const {chromium}=createRequire(import.meta.url)(playwrightModule);
 const question={id:randomUUID(),topic_id:randomUUID(),kind:'video',prompt:'Синтетический вопрос для предпросмотра?',difficulty:1,
   options:['Вариант один','Вариант два'],solution:{correct:1,cinema:true,media_url:'https://rutube.ru/play/embed/'+ '1'.repeat(32)+'?t=12&stopTime=22'}};
 const {perform,log}=await fixture(t,{question});
 const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']});
 t.after(()=>browser.close());
 const context=await browser.newContext({serviceWorkers:'block'}),foreign=origin+':444';
 const previewPath='/next/question-preview.html?v=bank-two-actions-20261206-v1',statuses=[];
 await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===foreign&&u.pathname==='/foreign'){
     return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><iframe src="'+origin+previewPath+'"></iframe>'});
   }
   if(u.origin!==origin)return route.abort('blockedbyclient');
   const headers=await req.allHeaders(),forward={};
   for(const name of ['cookie','authorization','x-qwiz-preview-role','sec-fetch-site'])if(headers[name]!==undefined)forward[name]=headers[name];
   const body=req.postData(),result=await perform(u.pathname+u.search,{method:req.method(),headers:forward,body:body===null?undefined:JSON.parse(body)});
   if(u.pathname+u.search===previewPath)statuses.push(result.status);
   const responseHeaders={};
   for(const name of ['cache-control','content-type','content-security-policy','referrer-policy','x-content-type-options','set-cookie'])
     if(result.headers[name]!==undefined)responseHeaders[name]=Array.isArray(result.headers[name])?result.headers[name][0]:result.headers[name];
   return route.fulfill({status:result.status,headers:responseHeaders,body:result.body});
 });
 const page=await context.newPage();
 assert.equal((await page.goto(origin+previewPath)).status(),401);
 await page.goto(origin+'/next/');
 await page.locator('#roleHost').click();
 await page.locator('#loginEmail').fill(email);await page.locator('#loginPassword').fill(password);
 await Promise.all([page.waitForURL(origin+'/next/workspace.html'),page.locator('#loginButton').click()]);
 assert.equal(log.website,1);assert.equal(log.private,0);
 await page.locator('[data-preview-question]').waitFor();
 const stockBankReads=log.forward.length;
 await page.locator('[data-preview-question]').click();
 const frame=page.frameLocator('#cinemaBankPreview > iframe');
 await frame.locator('#previewPrompt').getByText(question.prompt,{exact:true}).waitFor();
 assert.equal(await frame.locator('.preview-choice').count(),2);
 assert.equal(await frame.locator('.preview-choice[aria-checked=true]').count(),0);
 assert.ok(statuses.includes(200));
 assert.equal(log.forward.length,stockBankReads,'preview uses the already selected teacher record, not another RPC');
 await frame.locator('#previewClose').click();
 await page.locator('#cinemaBankPreview').waitFor({state:'hidden'});
 const other=await context.newPage(),priorCount=statuses.length;
 const denied=other.waitForEvent('console',{predicate:m=>m.text().includes('frame-ancestors'),timeout:6000});
 await other.goto(foreign+'/foreign');
 await denied;
 assert.equal(statuses.length,priorCount+1);assert.equal(statuses.at(-1),200,'same site cookie is valid, only other origin frame is stopped');
 assert.equal(other.frames().some(f=>f.url()===origin+previewPath),false);
});
