import {test,expect} from '@playwright/test';

test('Host hides unfinished arcade scores, then displays one result without refetching when previewing other tiles',async({page})=>{
 const now=new Date('2026-12-09T12:00:00Z');
 await page.clock.install({time:now});
 await page.clock.pauseAt(new Date(+now+1000));
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://*.supabase.co/**',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto('http://127.0.0.1:8080/next/workspace.html',{waitUntil:'load'});
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{
  window.arcadeRequests=[];window.arcadeFinished=false;
  const s={room_id:'fixture-id',code:'AABBCCDD',title:'Испытание',phase:'intermission',index:1,total:3,teams:[],players:[],
   activity:{type:'round',title:'Тап-баттл',settings:{arcade_mode:'tug'}},ends_at:new Date(Date.now()+90000).toISOString()};
  state.db={rpc:async(name)=>{
   if(name==='qwiz_party_arcade'||name==='qwiz_party_arcade_read'){
    window.arcadeRequests.push(name);
    if(name!=='qwiz_party_arcade_read')return {error:{message:'Unexpected legacy arcade RPC'}};
    const done=window.arcadeFinished,serverNow=new Date().toISOString();
    return {data:{mode:'tug',running:!done,card_position:2,server_now:serverNow,ends_at:done?serverNow:s.ends_at,
     awarded_at:done?serverNow:null,teams:[{id:'t',name:'Север',points:17,taps:17}]}};
   }
   if(name==='qwiz_host_slide_deck')return {data:{total:3,slides:[
    {kind:'question',index:0,prompt:'Предыдущий вопрос',options:['Первый','Второй'],correct:0},
    {kind:'activity',type:'round',title:'Тап-баттл',mode:'tug',card_position:2},
    {kind:'question',index:2,prompt:'Следующий вопрос',options:['Первый','Второй'],correct:1}
   ]}};
   if(name==='qwiz_projector_settings')return {data:{sound_enabled:true,volume:45,music_enabled:false}};
   return {data:[]};
  }};
  state.roomCode=s.code;state.room=s;
  section('rooms');$('liveConsole').hidden=false;connection('ready','Тестовые данные');
  renderLive(s);
 });
 const slide=page.locator('#hostSlideContent');
 const stats=page.locator('#arcadeHostPanel [data-arcade-ranks]');
 await expect(slide).toContainText('итоги появятся после завершения');
 await expect.poll(()=>page.evaluate(()=>window.arcadeRequests)).toEqual(['qwiz_party_arcade_read']);
 await expect(stats).toBeHidden();
 await expect(page.locator('#arcadeHostPanel .arcade-scene')).toBeHidden();
 await expect(page.locator('#arcadeHostPanel .arcade-countdown')).toBeVisible();
 const [stage,statsPanel,ranks]=await Promise.all(['.host-stage','.host-statistics','.host-rank'].map(s=>page.locator(s).boundingBox()));
 expect(stage.y+stage.height).toBeLessThan(statsPanel.y);
 expect(statsPanel.y+statsPanel.height).toBeLessThan(ranks.y);

 await page.evaluate(()=>{window.arcadeFinished=true;});
 await page.clock.fastForward(6500);
 await expect(stats).toBeVisible();
 await expect(slide).toContainText('Итоги доступны в статистике игры');
 await expect(stats).toContainText('Север');
 await expect(stats).toContainText('17');
 const reads=['qwiz_party_arcade_read','qwiz_party_arcade_read'];
 expect(await page.evaluate(()=>window.arcadeRequests)).toEqual(reads);

 await page.locator('#hostSlidePrev').click();
 await expect(slide).toContainText('Предыдущий вопрос');
 await expect(stats).toContainText('17');
 await page.locator('#hostSlideCurrent').click();
 await expect(slide).toContainText('Тап-баттл');
 await expect(slide).toContainText('Итоги доступны в статистике игры');
 await expect(stats).toContainText('17');
 expect(await page.evaluate(()=>window.arcadeRequests)).toEqual(reads);
 expect(errors).toEqual([]);
});
