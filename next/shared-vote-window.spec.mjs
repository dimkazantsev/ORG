import {test,expect} from '@playwright/test';
const org=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080';
const old=process.env.QWIZ_VOTE_BASELINE||'';
for(const kind of ['player','screen','host']){
 test('Auto budget uses fewer arcade reads even with a longer window: '+kind,async({page,context})=>{
  const scenarios=old?[[old,18,false],[org,60,true]]:[[org,60,true]];
  const counts=[];
  for(const [origin,seconds,auto] of scenarios){
   const tab=await context.newPage();
   await tab.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
   const now=new Date('2026-12-11T01:00:00Z');
   await tab.clock.install({time:now});await tab.clock.pauseAt(new Date(+now+60));
   await tab.goto(origin+'/next/arcade-qa-fixture.html');
   await tab.evaluate(({kind,seconds,auto})=>{
    const start=Date.now(),end=start+seconds*1000;
    window.reads=[];
    const client={rpc(method){
     window.reads.push([method,Date.now()-start]);
     if(method!=='qwiz_party_arcade_read')throw Error('Unexpected '+method);
     const phase=Date.now()<start+Math.ceil(seconds*.46)*1000?'strategy':'option';
     const vote=Date.now()>=end?null:{winner_team:'t',counts:{},team_members:6,can_vote:kind==='player',open:true,stage:phase,
      strategy:phase==='option'?'support':null,auto_vote_seconds:auto?seconds:null,
      vote_ends_at:new Date(phase==='strategy'?start+Math.ceil(seconds*.46)*1000:end).toISOString(),
      full_vote_ends_at:new Date(end).toISOString()};
     return Promise.resolve({data:{mode:'tug',card_position:1,running:false,awarded_at:new Date(start).toISOString(),
      started_at:new Date(start-46000).toISOString(),ends_at:new Date(start-1000).toISOString(),server_now:new Date().toISOString(),
      teams:[{id:'t',name:'Проверочная команда',points:20,taps:20,place:1}],mine:{team_id:'t',player_id:'p',taps:3},awards:[],extra:{},vote}});
    }};
    const s={code:'ABCDEF12',room_id:'fixture-room',phase:'intermission',activity:{settings:{arcade_mode:'tug'}}};
    Math.random=()=>.31;
    if(kind==='player')QwizArcade.mountPlayer(document.querySelector('#test-root'),s,{client});
    else if(kind==='screen'){const el=document.querySelector('#projectionMain');el.hidden=false;QwizArcade.mountProjector(el,s,client);}
    else QwizArcade.mountHost(document.querySelector('#test-root'),s,client);
   },{kind,seconds,auto});
   await expect.poll(()=>tab.evaluate(()=>window.reads.length)).toBe(1);
   await tab.clock.runFor(seconds*1000+1200);
   const trace=await tab.evaluate(()=>window.reads);
   expect(trace.every(x=>x[0]==='qwiz_party_arcade_read')).toBe(true);
   counts.push(trace.length);
   await tab.close();
  }
  console.log(kind+' fallback RPCs: '+counts.join(' -> '));
  if(old)expect(counts[1]).toBeLessThan(counts[0]);
  else expect(counts[0]).toBeLessThanOrEqual(10);
 });
}
test('Empty editor exposes a common Auto setting with no save request',async({page})=>{
 await page.route('https://*.supabase.co/**',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto(org+'/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(async()=>{
  window.trace=[];
  const build={id:'fixture',title:'Пустая сборка',description:''};
  state.builds=[build];state.buildsReady=true;
  state.db={rpc:async(method,args)=>{
   window.trace.push([method,args]);
   if(args?.p_action==='build_get')return {data:{build,cards:[{type:'intro',settings:{}},{type:'finale',settings:{}}]}};
   throw Error('Unexpected '+method);
  }};
  await loadBuild(build.id);
  window.trace=[];
 });
 await page.getByRole('button',{name:'Бонусы и штрафы',exact:true}).click();
 const timer=page.locator('#buildVoteTime');
 await expect(timer).toBeVisible();
 await expect(timer).toHaveAttribute('placeholder','Авто: 60 сек.');
 await expect(page.locator('#sharedBonusHelp')).toContainText('не добавляется');
 await timer.fill('62');await page.locator('#buildApplyVote').click();
 await expect(timer).toHaveValue('62');
 expect(await page.evaluate(()=>[state.commonSettings.bonus.bonus_vote_seconds,window.trace.length])).toEqual([62,0]);
 await page.locator('#buildVoteAuto').click();await page.locator('#buildApplyVote').click();
 expect(await page.evaluate(()=>[state.commonSettings.bonus.bonus_vote_seconds,window.trace.length])).toEqual([null,0]);
});
