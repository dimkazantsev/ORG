import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
const root='http://127.0.0.1:8080/next/';
for(const target of ['player','projector']){
 test(target+' countdown writes only when the visible number changes',async({page})=>{
  const code='AA11BB22';
  const now=new Date('2026-12-09T12:00:00Z');
  await page.clock.install({time:now});
  await page.clock.pauseAt(new Date(+now+10));
  await page.context().route('https://**/*',r=>r.abort());
  await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:`
   let user={id:'s',is_anonymous:true};
   window.supabase={createClient:()=>({
    auth:{getSession:async()=>({data:{session:{user}}})},
    rpc:async(name)=>['qwiz_party_projection_read','qwiz_party_state_read'].includes(name)?{data:{
     code:'${code}',room_id:'fixture',title:'Таймер',phase:'countdown',index:0,total:1,duration:10,
     ends_at:'2026-12-09T12:00:10.000Z',teams:[],lobby_teams:[],me:{id:'p'},
     _transition:{action:'none'}
    }}:{data:null},
    channel:topic=>({topic:'realtime:'+topic,on(){return this},subscribe(){return this}}),removeChannel(){}
   })};
  `}));
  if(target==='player')await page.addInitScript(code=>localStorage.setItem('org2:player-room',JSON.stringify({code,user:'s'})),code);
  await page.goto(root+(target==='projector'?'presenter.html':'')+'?room='+code);
  const id=target==='projector'?'countdownNumber':'playerCountdown';
  const clock=page.locator('#'+id);
  await expect(clock).toHaveText('10');
  await page.evaluate(id=>{
   const el=document.getElementById(id);
   window.timerMutations=0;
   new MutationObserver(list=>{window.timerMutations+=list.length}).observe(el,{childList:true,characterData:true,subtree:true});
  },id);
  await page.clock.runFor(2900);
  await expect(clock).toHaveText('8');
  expect(await page.evaluate(()=>window.timerMutations)).toBe(2);
 });
}
