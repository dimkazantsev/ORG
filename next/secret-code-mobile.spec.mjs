import {test,expect} from '@playwright/test';
const URL='http://127.0.0.1:8080/next/arcade-qa-fixture.html';
for(const [width,height] of [[320,480],[390,844],[568,320],[768,1024],[1440,850]]){
 test('Secret Code keeps compact and reachable answer controls at '+width+'×'+height,async({page})=>{
  await page.setViewportSize({width,height});
  await page.goto(URL);
  await page.evaluate(()=>{window.setFixturePlayer();window.mountExample('sequence_memory',false,true);});
  await expect(page.locator('[data-secret-choice]')).toHaveCount(8);
  await expect(page.locator('[data-secret-stage]')).toBeVisible();
  const dimensions=await page.evaluate(()=>{
   const panel=document.querySelector('#gameContent'),scene=document.querySelector('.arcade-scene'),
    symbol=document.querySelector('[data-secret-symbol]'),r=scene.getBoundingClientRect();
   const grid=document.querySelector('.arcade-secret-choices'),g=grid.getBoundingClientRect();
   const buttons=[...grid.querySelectorAll('button')].map(node=>node.getBoundingClientRect());
   return {overflow:getComputedStyle(panel).overflowY,scene:r.height,symbol:symbol.getBoundingClientRect().height,
    fit:buttons.every(b=>b.left>=g.left&&b.right<=g.right+1&&b.height>=44),grid:g.width,
    scrollWidth:document.documentElement.scrollWidth,windowWidth:innerWidth};
  });
  expect(dimensions.overflow).toBe('auto');
  expect(dimensions.scene).toBeLessThanOrEqual(84);
  expect(dimensions.symbol).toBe(0);
  expect(dimensions.fit).toBe(true);
  expect(dimensions.grid).toBeLessThanOrEqual(410);
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.windowWidth+2);
  const submit=page.locator('[data-secret-submit]');
  await submit.evaluate(el=>el.scrollIntoView({block:'end'}));
  const reachable=await page.evaluate(()=>{
   const outer=document.querySelector('#gameContent').getBoundingClientRect(),
    b=document.querySelector('[data-secret-submit]').getBoundingClientRect();
   return b.top>=outer.top-2&&b.bottom<=outer.bottom+2&&b.left>=outer.left-2&&b.right<=outer.right+2;
  });
  expect(reachable).toBe(true);
  await page.locator('[data-secret-choice="red"]').click();
  await page.locator('[data-secret-choice="blue"]').click();
  await expect(page.locator('.arcade-secret-slot.filled')).toHaveCount(2);
  if(width===390){await page.locator('#gameContent').evaluate(el=>{el.scrollTop=0});await page.screenshot({path:'/tmp/qwiz-secret-answer.png',animations:'disabled'});}
 });
}
test('Bonus modal closes upon a confirmed choice and stays closed after refresh',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto(URL);
 await page.evaluate(()=>window.mountExample('tug',true));
 const modal=page.locator('.arcade-boost-dialog');
 await expect(modal).toBeVisible();
 await modal.locator('[data-boost-choice="support"]').click();
 await expect.poll(()=>page.evaluate(()=>window.accepted.filter(x=>x.action==='boost-vote').length)).toBe(1);
 await expect(modal).not.toBeVisible();
 await page.waitForTimeout(3200);
 await expect(modal).not.toBeVisible();
});
test('Bonus modal remains visible through ten seconds and closes only at server stage deadline',async({page})=>{
 await page.setViewportSize({width:320,height:568});
 await page.goto(URL);
 await page.clock.install();
 await page.evaluate(()=>{window.setFixturePlayer();window.mountExample('tug',true)});
 const modal=page.locator('.arcade-boost-dialog');
 await expect(modal).toBeVisible();
 await page.clock.fastForward(10050);
 await expect(modal).toBeVisible(); // A ten-second local timeout must NOT hide an active vote.
 await page.clock.fastForward(15100); // Fixture's actual phase deadline is 25 seconds.
 await expect(modal).not.toBeVisible();
 await expect(page.locator('#test-root .arcade-player.is-vote-transition')).toBeVisible();
 await expect(page.locator('#test-root .arcade-ranks')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.accepted.filter(x=>x.action==='boost-vote').length)).toBe(0);
});

test('Secret Code displays rules for ten seconds without early symbol requests',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto(URL);
 await page.clock.install();
 await page.evaluate(()=>{window.setFixturePlayer();window.mountExample('sequence_memory',false,true,true)});
 const stage=page.locator('[data-secret-stage]');
 await expect(stage).toHaveAttribute('data-secret-state','ready');
 await expect(stage).toContainText('Запомните порядок');
 await expect(stage.locator('[data-secret-symbol]')).toHaveText('10 с');
 await page.screenshot({path:'/tmp/qwiz-secret-rules.png',animations:'disabled'});
 await page.clock.runFor(9400);
 await expect(stage).toHaveAttribute('data-secret-state','ready');
 expect(await page.evaluate(()=>window.accepted.filter(x=>x.action==='secret-read').length)).toBe(0);
 await page.clock.runFor(1700);
 await expect(stage).toHaveAttribute('data-secret-state','show');
 await expect(stage.locator('[data-secret-symbol]')).toHaveText('👑');
 expect(await stage.locator('[data-secret-symbol]').evaluate(n=>n.getBoundingClientRect().height)).toBeGreaterThan(36);
});

test('Repeated Secret Code symbols have distinct frame transitions and preparation does not expose the code',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto(URL);
 const value=await page.evaluate(()=>{
  const root=document.createElement('section');
  root.innerHTML='<div data-secret-stage><span data-secret-phase></span><span data-secret-symbol></span><span data-secret-progress></span></div><div data-secret-panel></div>';
  document.body.append(root);
  const tr={root,kind:'screen',mode:'sequence_memory',offset:0},symbol=root.querySelector('[data-secret-symbol]');
  let animations=0;symbol.animate=()=>{animations++;return {cancel(){}}};
  QwizSecretCode.render(tr,{phase:'prepare',started_at:new Date().toISOString(),ready_ms:3000});
  const prep=symbol.textContent;
  QwizSecretCode.render(tr,{phase:'show',index:1,length:8,symbol:'red'});
  QwizSecretCode.render(tr,{phase:'show',index:1,length:8,symbol:'red'});
  QwizSecretCode.render(tr,{phase:'show',index:2,length:8,symbol:'red'});
  return {prep,animations,frame:symbol.dataset.symbolFrame,progress:root.querySelector('[data-secret-progress]').textContent};
 });
 expect(value).toEqual({prep:'3 с',animations:2,frame:'2',progress:'2 / 8'});
});

test('Secret Code rejects stale snapshots, skips an already current frame and isolates pending requests by card',async({page})=>{
 await page.goto(URL);
 const result=await page.evaluate(async()=>{
  const now=Date.now(),iso=n=>new Date(n).toISOString();
  const state={phase:'show',index:2,length:8,show_ms:2000,ready_ms:5000,started_at:iso(now-7500),server_now:iso(now)};
  let calls=0,resolve;
  const tr={root:document.createElement('div'),mode:'sequence_memory',offset:0,view:{mode:'sequence_memory',running:true,card_position:1},client:{rpc:()=>{calls++;return new Promise(r=>resolve=r)}}};
  QwizSecretCode.accept(tr,state);
  await QwizSecretCode.refresh(tr);
  const skipped=calls===0;
  const rejectedOld= !QwizSecretCode.accept(tr,{...state,index:1,server_now:iso(now-2000)});
  const rejectedEarlierPhase= !QwizSecretCode.accept(tr,{...state,phase:'prepare'});
  tr.secretState={...state,index:1};
  const pending=QwizSecretCode.refresh(tr);
  tr.view={...tr.view,card_position:2};
  tr.secretBusyPoll=false;tr.secretState=null;
  QwizSecretCode.accept(tr,{phase:'prepare',started_at:iso(now+1000)});
  resolve({data:state,error:null});await pending;
  const isolated=tr.secretState.phase==='prepare';
  QwizSecretCode.accept(tr,{phase:'answer',submitted:true});
  QwizSecretCode.accept(tr,{phase:'answer',submitted:false});
  const submitted=tr.secretState.submitted;
  QwizSecretCode.accept(tr,{phase:'result'});
  const noReopen=!QwizSecretCode.accept(tr,{phase:'answer'});
  return {skipped,rejectedOld,rejectedEarlierPhase,isolated,submitted,noReopen,calls};
 });
 expect(result).toEqual({skipped:true,rejectedOld:true,rejectedEarlierPhase:true,isolated:true,submitted:true,noReopen:true,calls:1});
});

test('Consensus unlocks choices after confirmation and allows a changed vote',async({page})=>{
 await page.goto(URL);
 await page.evaluate(()=>{
  const deadline=new Date(Date.now()+60000).toISOString();
  const view={mode:'blitz',running:true,card_position:1,ends_at:deadline,
   started_at:new Date().toISOString(),teams:[{id:'t',name:'Команда',points:0,place:1}],mine:{team_id:'t'},awards:[],extra:{},
   question:{prompt:'Вопрос',options:['A','B','C','D']},
   consensus:{stage:'voting',my_team_id:'t',my_choice:null,vote_ends_at:deadline}};
  const calls=[];window.consensusCalls=calls;
  const client={rpc:async(method,params)=>{
   if(method==='qwiz_party_arcade_read'||method==='qwiz_party_arcade')return {data:{...view,consensus:{...view.consensus},server_now:new Date().toISOString()},error:null};
   if(method==='qwiz_consensus_vote'){calls.push(params.p_choice);view.consensus.my_choice=params.p_choice;return {data:{ok:true},error:null};}
   return {data:{ok:true},error:null};
  }};
  QwizArcade.mountPlayer(document.querySelector('#test-root'),{phase:'intermission',code:'1A2B3C4D',room_id:'room-id',activity:{settings:{arcade_mode:'blitz'}}},{client});
 });
 const a=page.locator('[data-consensus-choice="0"]'),b=page.locator('[data-consensus-choice="1"]');
 await expect(a).toBeEnabled();await a.click();
 await expect(a).toHaveAttribute('aria-pressed','true');await expect(b).toBeEnabled();
 await b.click();await expect(b).toHaveAttribute('aria-pressed','true');await expect(a).toBeEnabled();
 expect(await page.evaluate(()=>window.consensusCalls)).toEqual([0,1]);
});
test('A delayed strategy vote cannot close the next bonus stage',async({page})=>{
 await page.goto(URL);
 await page.clock.install();
 await page.evaluate(()=>{
  const deadline=()=>new Date(Date.now()+60000).toISOString();
  const view={mode:'tug',running:false,card_position:1,ends_at:deadline(),started_at:new Date().toISOString(),
   teams:[{id:'t',name:'Команда',points:10,place:1}],mine:{team_id:'t'},awards:[],extra:{},
   vote:{open:true,can_vote:true,stage:'strategy',winner_team:'t',target_name:'Соперник',counts:{},vote_ends_at:deadline()}};
  const client={rpc:async(method,params)=>{
   if(method==='qwiz_party_arcade_read'||method==='qwiz_party_arcade')return {data:{...view,vote:{...view.vote},server_now:new Date().toISOString()},error:null};
   if(method==='qwiz_vote_boost')return new Promise(resolve=>{window.finishOldVote=()=>resolve({data:{ok:true},error:null});});
   return {data:{ok:true},error:null};
  }};
  window.nextVoteStage=()=>{view.vote={...view.vote,stage:'effect',strategy:'support',vote_ends_at:deadline()};};
  QwizArcade.mountPlayer(document.querySelector('#test-root'),{phase:'intermission',code:'1A2B3C4D',room_id:'room-id',activity:{settings:{arcade_mode:'tug'}}},{client});
 });
 const modal=page.locator('.arcade-boost-dialog');
 await expect(modal).toBeVisible();
 await modal.locator('[data-boost-choice="support"]').click();
 await expect.poll(()=>page.evaluate(()=>typeof window.finishOldVote)).toBe('function');
 await page.evaluate(()=>window.nextVoteStage());
 await page.clock.runFor(4500);
 const next=modal.locator('[data-boost-choice="headstart"]');
 await expect(next).toBeEnabled();
 await page.evaluate(()=>window.finishOldVote());
 await expect(modal).toBeVisible();await expect(next).toBeEnabled();
});

test('Secret Code recovers from a hung symbol request without accepting the stale frame',async({page})=>{
 await page.goto(URL);
 await page.clock.install();
 await page.evaluate(()=>{
  const root=document.createElement('section');
  root.innerHTML='<div data-secret-stage><span data-secret-phase></span><span data-secret-symbol></span><span data-secret-progress></span></div><div data-secret-panel></div>';
  document.body.append(root);
  const trace=window.symbolRecovery={reads:0,abort:null,release:null};
  const started=new Date(Date.now()-1000).toISOString();
  const payload={phase:'show',index:1,length:8,symbol:'red',show_ms:1600,ready_ms:0,started_at:started,server_now:started};
  const t={root,kind:'screen',mode:'sequence_memory',offset:0,code:'ABCDEF12',view:{running:true,mode:'sequence_memory',card_position:1},
   client:{rpc(name){
    if(name!=='qwiz_secret_code_state')throw Error('Unexpected request');
    trace.reads++;
    if(trace.reads===1){
     const pending=new Promise(resolve=>{trace.release=()=>resolve({data:payload,error:null})});
     return {then:pending.then.bind(pending),abortSignal(signal){trace.abort=signal;return this;}};
    }
    return Promise.resolve({data:{...payload,index:3,symbol:'blue',server_now:new Date().toISOString()},error:null});
   }}};
  trace.t=t;
  QwizSecretCode.start(t);
 });
 await page.clock.runFor(750);
 expect(await page.evaluate(()=>window.symbolRecovery.reads)).toBe(1);
 await page.clock.runFor(3150);
 expect.soft(await page.evaluate(()=>window.symbolRecovery.reads)).toBe(2);
 expect.soft(await page.evaluate(()=>window.symbolRecovery.abort?.aborted??false)).toBe(true);
 const symbol=page.locator('section').filter({has:page.locator('[data-secret-stage]')}).last().locator('[data-secret-symbol]');
 expect.soft(await symbol.textContent()).toBe('🔵');
 await page.evaluate(()=>{const o=window.symbolRecovery;o.release();QwizSecretCode.stop(o.t)});
 await page.clock.runFor(1700);
 expect.soft(await symbol.textContent()).toBe('🔵');
 expect(await page.evaluate(()=>window.symbolRecovery.reads)).toBe(2);
});
