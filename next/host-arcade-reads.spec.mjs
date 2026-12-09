import {test,expect} from '@playwright/test';

test('Host slide and arcade panel render one response without refetching when previewing other tiles',async({page})=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://*.supabase.co/**',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto('http://127.0.0.1:8080/next/workspace.html',{waitUntil:'load'});
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{
  window.arcadeRequests=0;
  const s={room_id:'fixture-id',code:'AABBCCDD',title:'Испытание',phase:'intermission',index:1,total:3,teams:[],players:[],
   activity:{type:'round',title:'Тап-баттл',settings:{arcade_mode:'tug'}},ends_at:new Date(Date.now()+90000).toISOString()};
  state.db={rpc:async(name)=>{
   if((name==='qwiz_party_arcade'||name==='qwiz_party_arcade_read')){
    ++window.arcadeRequests;
    return {data:{mode:'tug',running:true,card_position:2,server_now:new Date().toISOString(),ends_at:s.ends_at,
     teams:[{id:'t',name:'Север',points:17,taps:17}]}};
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
 const stats=page.locator('#moderatorSlides .moderator-slide-live');
 await expect(stats).toContainText('Север');
 await expect(stats).toContainText('17');
 await expect(page.locator('#arcadeHostPanel [data-arcade-ranks]')).toContainText('Север');
 await expect(page.locator('#arcadeHostPanel .arcade-scene')).toBeHidden();
 await expect(page.locator('#arcadeHostPanel .arcade-countdown')).toBeVisible();
 const [stage,statsPanel,ranks]=await Promise.all(['.host-stage','.host-statistics','.host-rank'].map(s=>page.locator(s).boundingBox()));
 expect(stage.y+stage.height).toBeLessThan(statsPanel.y);
 expect(statsPanel.y+statsPanel.height).toBeLessThan(ranks.y);
 expect(await page.evaluate(()=>window.arcadeRequests)).toBe(1);
 await page.locator('#hostSlidePrev').click();
 await expect(page.locator('#hostSlideContent')).toContainText('Предыдущий вопрос');
 await expect(stats).toHaveCount(0);
 await page.locator('#hostSlideCurrent').click();
 await expect(stats).toContainText('17');
 expect(await page.evaluate(()=>window.arcadeRequests)).toBe(1);
 expect(errors).toEqual([]);
});
