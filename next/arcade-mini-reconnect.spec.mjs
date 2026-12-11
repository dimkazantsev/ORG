import {test,expect} from '@playwright/test';

const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080';
const base=origin+'/next/arcade-qa-fixture.html';
for(const kind of ['player','screen']){
 for(const way of ['reconnect','deadline']) test('a hung minigame read releases at '+way+' for '+kind, async({page,context})=>{
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(base);
  const time=new Date('2026-12-11T01:00:00Z');
  await page.clock.install({time});
  await page.clock.pauseAt(new Date(+time+50));
  await page.evaluate(kind=>{
   const make=(team,extra={})=>({mode:'tug',card_position:1,running:false,
    started_at:new Date(Date.now()-1000).toISOString(),ends_at:new Date(Date.now()+60000).toISOString(),server_now:new Date().toISOString(),
    teams:[{id:'t1',name:team,points:23,taps:23,place:1}],mine:{team_id:'t1',player_id:'p1',taps:0,credits:0,achievements:[]},
    awards:[],extra:{},...extra});
   const seen=window.miniTrace=[];
   const client={rpc(method){
    seen.push(method);
    if(method!=='qwiz_party_arcade_read')throw Error('unexpected RPC '+method);
    if(seen.length===1){
     const hold=new Promise(resolve=>window.releaseStaleMini=()=>resolve({data:make('Старый кадр',{_write_required:true})}));
     hold.abortSignal=signal=>{window.oldMiniSignal=signal;return hold;};
     return hold;
    }
    return Promise.resolve({data:make('Свежая команда')});
   }};
   const s={code:'ABCDEF12',room_id:'fixture-room',phase:'intermission',activity:{settings:{arcade_mode:'tug'}}};
   if(kind==='player'){QwizArcade.mountPlayer(document.querySelector('#test-root'),s,{client});}
   else{const root=document.querySelector('#projectionMain');root.hidden=false;QwizArcade.mountProjector(root,s,client);}
  },kind);
  await expect.poll(()=>page.evaluate(()=>window.miniTrace.length)).toBe(1);
  if(way==='reconnect'){
   await context.setOffline(true);
   await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false);
   await context.setOffline(false);
  }else{
   await page.clock.runFor(9000);
   await expect(page.locator('[data-arcade-alert]')).toHaveText('Сервер не ответил за 9 секунд');
   expect(await page.evaluate(()=>window.miniTrace.length)).toBe(1);
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  }
  await expect.poll(()=>page.evaluate(()=>window.miniTrace.length),{timeout:2000}).toBe(2);
  await expect(page.getByText('Свежая команда',{exact:true})).toBeVisible({timeout:2500});
  expect(await page.evaluate(()=>window.oldMiniSignal.aborted)).toBe(true);
  await page.evaluate(()=>window.releaseStaleMini());
  await page.clock.runFor(100);
  await expect(page.getByText('Свежая команда',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.miniTrace)).toEqual(['qwiz_party_arcade_read','qwiz_party_arcade_read']);
 });
}
