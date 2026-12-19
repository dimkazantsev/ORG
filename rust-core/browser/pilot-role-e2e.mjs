/* Approved local pilot only. Never substitute SDK, session, HTML, engine or
 * WebSocket in the browser. The keys enter via the server's real private gate. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';

const load=createRequire(import.meta.url);
const rules=new Set(['qwiz_prepare_room','org_next_join','qwiz_lobby_action','qwiz_party_control_checked','qwiz_submit_answer']);
const compact=v=>JSON.parse(JSON.stringify(v));
const phase=async(page,expected)=>{
 try{await page.locator('#liveConsole[data-host-phase="'+expected+'"]').waitFor({state:'visible',timeout:19000});}
 catch{
  const actual=await page.locator('#liveConsole').getAttribute('data-host-phase').catch(()=>null);
  const notices=await page.locator('#launchMessage,#liveMessage').allTextContents();
  throw Error('host phase expected '+expected+' got '+actual+'; '+notices.filter(Boolean).join(' | ').slice(0,200));
 }
};
const wait=async(f,label,ms=12000)=>{
 const deadline=Date.now()+ms;
 do{if(await f())return;await delay(60);}while(Date.now()<deadline);
 throw new Error(label);
};
async function admit(page,origin,key){
 // Navigate to the live authority (bad method gets a normal same-origin
 // response), then submit an operator-issued access key through the browser.
 // No cookie, Supabase SDK, bearer session or page is injected by Playwright.
 await page.goto(origin+'/pilot/access',{waitUntil:'domcontentloaded'});
 assert.equal(new URL(page.url()).origin,origin);
 const status=await page.evaluate(async invite=>{
  const reply=await fetch('/pilot/access',{method:'POST',headers:{authorization:'Bearer '+invite},
   credentials:'same-origin',cache:'no-store',redirect:'error'});
  return reply.status;
 },key);
 assert.equal(status,204,'synthetic pilot gate must issue the bound cookie');
}

export async function acceptPilot({origin:configured,pin,invites},readPg){
 const site=new URL(configured);
 assert.equal(site.protocol,'https:');assert.equal(site.hostname,'127.0.0.1');
 assert.ok(site.port);assert.equal(site.pathname,'/');assert.equal(site.search,'');
 assert.match(pin,/^[A-Za-z0-9+/]{43}=$/);assert.equal(typeof readPg,'function');
 for(const role of ['host','player','projector'])assert.equal(typeof invites?.[role],'string');
 const origin=site.origin,{chromium}=load(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
 // Trust only this supervisor-issued disposable certificate's SPKI. Do not
 // use ignoreHTTPSErrors or a catch-all browser flag.
 const browser=await chromium.launch({headless:true,
  ...(process.env.QWIZ_PILOT_CHROMIUM?{executablePath:process.env.QWIZ_PILOT_CHROMIUM}:{}),
  args:['--ignore-certificate-errors-spki-list='+pin]});
 const seen=[],foreign=[],sockets=[],errors=[],failures=[];
 function roleOf(page,base){
  return page?.url().includes('/next/presenter.html')?'projector':base;
 }
 function monitor(context,base){
  context.on('request',req=>{
   const u=new URL(req.url());
   if(['https:','http:'].includes(u.protocol)&&u.origin!==origin)foreign.push(u.origin);
   const method=u.pathname.match(/^\/rest\/v1\/rpc\/([a-z0-9_]+)$/)?.[1];
   if(!method||req.method()!=='POST')return;
   const args=req.postDataJSON()||{};
   seen.push({role:roleOf(req.frame().page(),base),method,
    action:method==='qwiz_party_control_checked'||method==='qwiz_lobby_action'?args.p_action:undefined,
    index:method==='qwiz_submit_answer'?args.p_payload?.expected_question_index:undefined});
  });
  context.on('response',resp=>{
   const m=new URL(resp.url()).pathname.match(/^\/rest\/v1\/rpc\/([a-z0-9_]+)$/)?.[1];
   if(m&&resp.status()>=400)failures.push([m,resp.status()]);
  });
  context.on('page',page=>{
   page.on('pageerror',error=>errors.push(String(error.message).slice(0,200)));
   page.on('websocket',socket=>{
    const row={role:roleOf(page,base),url:socket.url(),credential:null,signals:0};sockets.push(row);
    socket.on('framesent',({payload})=>{
     if(typeof payload!=='string')return;
     try{const p=JSON.parse(payload);if(p.auth)row.credential=p.auth.kind;}catch{}
    });
    socket.on('framereceived',({payload})=>{
     if(typeof payload!=='string')return;
     try{
      const p=JSON.parse(payload);
      if(Array.isArray(p.events)&&p.events.every(e=>Object.keys(e).sort().join(',')==='kind,seq,source'))row.signals+=p.events.length;
     }catch{}
    });
   });
  });
 }
 try{
  const hostContext=await browser.newContext({serviceWorkers:'block',viewport:{width:1250,height:850}});
  const playerContext=await browser.newContext({serviceWorkers:'block',viewport:{width:420,height:850},hasTouch:true});
  // Separate read-only guest session (not the host-context display popup).
  const guestContext=await browser.newContext({serviceWorkers:'block'});
  monitor(hostContext,'host');monitor(playerContext,'player');
  const host=await hostContext.newPage(),phone=await playerContext.newPage(),guest=await guestContext.newPage();
  await Promise.all([admit(host,origin,invites.host),admit(phone,origin,invites.player),admit(guest,origin,invites.projector)]);
  const denied=await guest.evaluate(async ()=>{
   const session=await (await fetch('/pilot/session/projector')).json();
   const checks=[await fetch('/pilot/session'),await fetch('/rest/v1/rpc/qwiz_room_projector_ticket',
    {method:'POST',headers:{'content-type':'application/json'},body:'{}'}),
    await fetch('/rest/v1/rpc/qwiz_party_control_checked',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})];
   return {role:session.role,token:session.token,user:session.user,status:checks.map(r=>r.status),
    broadSession:(await checks[0].json()).token??null};
  });
  assert.deepEqual({role:denied.role,token:denied.token,user:denied.user,broadSession:denied.broadSession},
   {role:'projector',token:null,user:null,broadSession:null});
  assert.ok(denied.status.slice(1).every(n=>n===401||n===403||n===404),'read-only guest may not issue tickets or write');
  assert.equal((await host.goto(origin+'/next/workspace.html#rooms',{waitUntil:'domcontentloaded'})).status(),200);
  const picker=host.locator('#launchBuild');
  await wait(async()=>await picker.locator('option:not([value=""])').count()===1,'test build not offered in original workspace');
  const value=await picker.locator('option:not([value=""])').first().getAttribute('value');
  assert.match(value,/^[a-f0-9-]{36}$/i);
  await picker.selectOption(value);
  await host.locator('#launchPlanCards li').first().waitFor({state:'visible'});
  await wait(async()=>await host.locator('#launchPlanCards li .launch-plan-detail strong').count()>=2,'original launch plan not rendered');
  await host.locator('#launchPlanEdit').click();
  await host.locator('#composer').waitFor({state:'visible',timeout:10000});
  assert.ok((await host.locator('#buildTitle').inputValue()).trim(),'original saved build did not load');
  // The read-only editor may visually normalize the implicit finale. Discard
  // that unsaved draft before launching the real persisted synthetic build.
  await host.locator('button[data-section="rooms"]').click();
  await host.reload({waitUntil:'domcontentloaded'});
  await wait(async()=>await picker.locator('option:not([value=""])').count()===1,'saved test build not restored after editor preview');
  await picker.selectOption(value);
  await host.locator('#launchPlanCards li .launch-plan-detail strong').first().waitFor({state:'visible',timeout:10000});
  await host.locator('#launchButton').click();await phase(host,'lobby');
  assert.equal(await host.locator('#liveStart').isDisabled(),true,'empty pilot room cannot start');
  const code=(await host.locator('#activeRoomCode').textContent()).trim();
  assert.match(code,/^[A-F0-9]{8}$/);
  assert.equal((await phone.goto(origin+'/next/index.html?room='+code,{waitUntil:'domcontentloaded'})).status(),200);
  await phone.locator('#joinName').fill('Контрольный игрок');await phone.locator('#joinButton').click();
  await wait(()=>seen.some(r=>r.role==='player'&&r.method==='org_next_join'),'original player did not join');
  await host.locator('#confirmTeams').click();
  await wait(()=>seen.some(r=>r.role==='host'&&r.method==='qwiz_lobby_action'&&r.action==='confirm'),'host confirmation did not reach Rust');
  const popup=host.waitForEvent('popup',{timeout:14000});
  await host.locator('#liveStart').click();
  const screen=await popup;
  await screen.waitForLoadState('domcontentloaded');
  const screenURL=new URL(screen.url());assert.equal(screenURL.origin,origin);assert.equal(screenURL.pathname,'/next/presenter.html');
  assert.equal(screenURL.searchParams.get('room'),code);
  await wait(()=>['host','player','projector'].every(role=>sockets.some(s=>s.role===role&&s.credential===(role==='projector'?'projector':'member'))),
   'same-origin credentials not delivered to all three actual sockets');
  const next=async expected=>{await host.locator('#liveNext').click();await phase(host,expected);};
  const answer=async(prompt,index,choice)=>{
   await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:18000});
   await host.locator('#hostSlideContent').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:8000});
   if(index===0){
    // Separate invited guest has no ambient host token and may only see the
    // same aggregate snapshot. This is separate from the host-issued WSS
    // ticket in the actual popup, and excluded from the three-page budget.
    const peek=await guest.evaluate(async p_code=>{
     const response=await fetch('/rest/v1/rpc/qwiz_party_projection_read',{method:'POST',
      headers:{'content-type':'application/json'},body:JSON.stringify({p_code})});
     if(!response.ok)return {status:response.status};
     const data=await response.json();
     return {status:response.status,phase:data.phase,question:!!data.question,
      leaked:!!(data.host||data.me||data.players||data.question?.correct!==undefined||data.answer)};
    },code);
    assert.deepEqual(peek,{status:200,phase:'question',question:true,leaked:false});
    await guestContext.close();
   }
   await phone.locator('#gameContent').filter({hasText:prompt}).locator('[data-answer="'+choice+'"]').click({timeout:15000});
   await wait(()=>seen.filter(r=>r.method==='qwiz_submit_answer').length===index+1,'unexpected answer writes');
   await phase(host,'result');
  };
  await answer('Pick an option',0,1);
  const playerSockets=sockets.filter(s=>s.role==='player').length;
  // Close the live document and rejoin without pressing Join or Confirm.
  // This tests real WSS teardown/reopen and state restoration from durable data.
  await playerContext.setOffline(true);
  await playerContext.setOffline(false);
  await phone.reload({waitUntil:'domcontentloaded'});
  await wait(()=>sockets.filter(s=>s.role==='player'&&s.credential==='member').length>playerSockets,'original player did not reconnect');
  assert.equal(seen.filter(r=>r.method==='org_next_join').length,1);
  assert.equal(seen.filter(r=>r.method==='qwiz_submit_answer').length,1);
  await next('intermission');await screen.locator('.projection-round-results').waitFor({state:'visible'});
  await next('countdown');
  await answer('Pick an option again',1,0);
  await next('intermission');await screen.locator('.projection-round-results').waitFor({state:'visible'});
  await next('finished');await screen.locator('.projection-finale').waitFor({state:'visible'});
  assert.equal((await screen.locator('.projection-finale .finale-rank-score').first().textContent()).trim(),'20');
  assert.deepEqual(compact(await readPg(code)),{phase:'finished',score:20,raw_receipts:2});
  const mutations=seen.filter(r=>rules.has(r.method)).map(r=>[r.role,r.method,r.action??r.index??null]);
  // Action-level parity with the existing ordinary editor journey. Background
  // reads additionally reported per role, not treated as identical after reload.
  assert.deepEqual(mutations,[
   ['host','qwiz_prepare_room',null],['player','org_next_join',null],
   ['host','qwiz_lobby_action','confirm'],['host','qwiz_party_control_checked','start'],
   ['player','qwiz_submit_answer',0],['host','qwiz_party_control_checked','next'],
   ['host','qwiz_party_control_checked','next'],['player','qwiz_submit_answer',1],
   ['host','qwiz_party_control_checked','next'],['host','qwiz_party_control_checked','next']
  ]);
  assert.equal(seen.filter(r=>r.method==='qwiz_room_projector_ticket'&&r.role==='host').length,1);
  assert.ok(seen.filter(r=>r.role==='projector').every(r=>r.method==='qwiz_party_projection_read'));
  assert.ok(sockets.every(s=>s.url===origin.replace('https:','wss:')+'/stand/room-events/ws'));
  assert.ok(sockets.some(s=>s.role==='projector'&&s.signals>0));
  assert.deepEqual(foreign,[]);
  assert.deepEqual(failures,[]);
  assert.deepEqual(errors,[]);
  const counts={};
  for(const row of seen){const key=row.role+':'+row.method;counts[key]=(counts[key]??0)+1;}
  console.log('QWIZ_PILOT_ORIGINAL_ROLES original_pages=3 verified_tls=1 real_host_projector_ticket=1 same_origin_wss=1 reconnect=1 mutations=10 receipts=2 final_score=20 external_requests=0');
  console.log('QWIZ_PILOT_RPC_COUNTS '+JSON.stringify(counts));
 }finally{await browser.close();}
}
