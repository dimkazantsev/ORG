// Existing arcade component and styles, with the original RPC shape and real
// Rust/PostgreSQL transport. This is not a full-page/public-schema test.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';

const f=JSON.parse(process.env.QWIZ_BROWSER_FIXTURE);
delete process.env.QWIZ_BROWSER_FIXTURE;
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const upstream=new URL(f.rust);
assert.equal(upstream.hostname,'127.0.0.1');
const scripts=new Map(await Promise.all(['arcade.js','theme.css','arcade.css'].map(async name=>
 ['/'+name,await readFile(new URL('../../next/'+name,import.meta.url))])));
const seen=[],errors=[],external=[];
const server=createServer(async(req,res)=>{
 try{
  if(req.method==='GET'&&req.url==='/fixture'){
   return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/arcade.css"><main></main><script src="/arcade.js"></script>');
  }
  if(req.method==='GET'&&scripts.has(req.url)){
   return res.writeHead(200,{'content-type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(scripts.get(req.url));
  }
  const method=req.url?.match(/^\/rest\/v1\/rpc\/(qwiz_party_state_read|qwiz_party_projection_read|qwiz_party_arcade_read|qwiz_arcade_play|qwiz_vote_boost)$/)?.[1];
  if(req.method!=='POST'||!method)return res.writeHead(404).end();
  let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error('body too large');}
  const headers={'content-type':'application/json'};
  const auth=req.headers.authorization;
  if(auth)headers.authorization=auth;
  const role=['captain','teammate','host'].find(x=>auth==='Bearer '+f[x])||'screen';
  const reply=await fetch(new URL(req.url,upstream),{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(6000)});
  const data=await reply.json();
  seen.push({role,method,status:reply.status,body:JSON.parse(body),data});
  res.writeHead(reply.status,{'content-type':'application/json'}).end(JSON.stringify(data));
 }catch(e){errors.push(String(e));if(!res.headersSent)res.writeHead(502);res.end('{}');}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({headless:true,timeout:15000});
 const open=async(role)=>{
  const mobile=['captain','teammate'].includes(role);
  const c=await browser.newContext({viewport:{width:mobile?392:1280,height:mobile?800:720},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  await c.route('**/*',r=>{
   const url=new URL(r.request().url());
   if(url.origin===origin)return r.continue();
   // Font fetching from the original stylesheet is not required for this release contract.
   if(r.request().resourceType()==='font'||url.hostname==='fonts.googleapis.com')return r.fulfill({status:200,body:''});
   external.push(url.origin+url.pathname);return r.abort();
  });
  const page=await c.newPage();
  page.on('pageerror',err=>errors.push(role+': '+err.message));
  await page.goto(origin+'/fixture');
  await page.evaluate(async({role,code,token})=>{
   const client={async rpc(method,args){
    try{
     const headers={'content-type':'application/json'};
     if(token)headers.authorization='Bearer '+token;
     const r=await fetch('/rest/v1/rpc/'+method,{method:'POST',headers,body:JSON.stringify(args)});
     const data=await r.json();return r.ok?{data,error:null}:{data:null,error:{code:data.error}};
    }catch(error){return {data:null,error};}
   }};
   const {data:s,error}=await client.rpc(role==='screen'?'qwiz_party_projection_read':'qwiz_party_state_read',{p_code:code});
   if(error||s.phase!=='intermission'||s.activity?.settings?.arcade_mode!=='captain')throw Error('Expected the active captain card');
   const root=document.querySelector('main');
   if(role==='screen')QwizArcade.mountProjector(root,s,client);
   else if(role==='host')QwizArcade.mountHost(root,s,client);
   else QwizArcade.mountPlayer(root,s,{client});
  },{role,code:f.code,token:f[role]||null});
  await page.getByText('Дуэль капитанов',{exact:true}).first().waitFor({state:f.bonus_vote?'attached':'visible',timeout:8000});
  return page;
 };
 const [captain,teammate,screen,host]=await Promise.all(['captain','teammate','screen','host'].map(open));
 if(f.bonus_vote){
  await screen.getByRole('heading',{name:'Как поступит команда-победитель?'}).waitFor({state:'visible',timeout:8000});
  assert.equal(await host.locator('dialog[open]').count(),0);
  for(const page of [captain,teammate])
   await page.locator('dialog[open] [data-boost-choice="support"]').click({timeout:8000});
  for(const page of [captain,teammate])
   await page.locator('dialog[open] [data-boost-choice="headstart"]').click({timeout:11000});
  await screen.locator('[data-arcade-ranks]').waitFor({state:'visible',timeout:10000});
  const votes=seen.filter(x=>x.method==='qwiz_vote_boost');
  assert.deepEqual(votes.map(x=>[x.role,x.status,x.body.p_choice]),[
   ['captain',200,'support'],['teammate',200,'support'],['captain',200,'headstart'],['teammate',200,'headstart']
  ]);
  assert.equal(seen.filter(x=>x.method==='qwiz_arcade_play').length,0);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PUBLIC_ANSWER_BROWSER_CAPTAIN_BALLOT original_dialog=1 projector=1 votes=4 repeats=0');
 }else if(Number.isInteger(f.settled_pairs)){
  const progress=screen.getByLabel(f.settled_pairs+' из 6 пар',{exact:true});
  await progress.waitFor({state:'visible',timeout:8000});
  assert.equal(await progress.locator('.is-found').count(),f.settled_pairs);
  await captain.locator('[data-arcade-tile]').first().waitFor({state:'attached',timeout:8000});
  assert.equal(await captain.locator('[data-arcade-tile]:enabled').count(),0);
  assert.equal(await screen.locator('[data-arcade-tile]').count(),0);
  assert.ok(seen.some(x=>x.role==='screen'&&x.method==='qwiz_party_arcade_read'&&
   x.status===200&&x.data.awarded_at&&x.data.winner_team));
  assert.equal(seen.filter(x=>x.method==='qwiz_arcade_play').length,0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  console.log('PUBLIC_ANSWER_BROWSER_CAPTAIN_RESULT original_projector_ranks=1 closed_board=1 writes=0');
 }else{
 const tiles=captain.locator('[data-arcade-tile]');
 await tiles.first().waitFor({state:'visible',timeout:8000});
 await teammate.getByText('Играет капитан вашей команды',{exact:true}).waitFor({state:'visible',timeout:8000});
 await host.waitForFunction(()=>QwizArcade.isArcade({settings:{arcade_mode:'captain'}}));
 assert.equal(await tiles.count(),12);
 assert.equal(await captain.locator('[data-arcade-tile] .arcade-memory-front:not(:empty)').count(),0);
 for(const page of [teammate,screen,host])assert.equal(await page.locator('[data-arcade-tile]:visible').count(),0);
 for(const index of f.pair)await captain.locator('[data-arcade-tile="'+index+'"]').tap();
 await captain.waitForFunction(()=>document.querySelectorAll('[data-arcade-tile].is-matched').length===2,undefined,{timeout:8000});
 const reads=()=>seen.filter(x=>x.role==='captain'&&x.method==='qwiz_party_arcade_read'&&x.status===200).length;
 await captain.context().setOffline(true);
 await captain.waitForFunction(()=>!navigator.onLine);
 const before=reads();
 await captain.context().setOffline(false);
 const start=Date.now();
 while(reads()<=before&&Date.now()-start<8000)await new Promise(r=>setTimeout(r,25));
 assert.ok(reads()>before,'connection did not recover an authoritative board snapshot');
 assert.equal(await captain.locator('[data-arcade-tile].is-matched').count(),2);
 const writes=seen.filter(x=>x.method==='qwiz_arcade_play');
 assert.deepEqual(writes.map(x=>[x.role,x.status,x.body.p_action,x.body.p_tile]),
  f.pair.map(index=>['captain',200,'flip',index]));
 for(const role of ['teammate','screen','host']){
  const view=seen.find(x=>x.role===role&&x.method==='qwiz_party_arcade_read'&&x.status===200)?.data;
  assert.ok(view,'missing observed arcade snapshot: '+role);
  assert.deepEqual(view.extra.tiles,[],'private tiles escaped to '+role);
 }
 assert.deepEqual(errors,[]);
 assert.deepEqual(external,[]);
 console.log('CAPTAIN_BROWSER_COMPONENT original_tiles=12 private_roles=3 matched_pair=1 online_recovery=1 flips=2 repeat_flips=0');
 }
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
