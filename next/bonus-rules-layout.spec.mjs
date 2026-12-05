import {test,expect} from '@playwright/test';
const width=390;
const stateFixture={
 build:{id:'saved',title:'ОРГ',description:'Не потерять'},
 cards:[
  {type:'intro',title:'Начало игры',settings:{}},
  {type:'bonus',title:'Блиц-консенсус',settings:{arcade_mode:'blitz',arcade_score_points:9,bonus_min_points:1}},
  {type:'bonus',title:'Секретный код',settings:{arcade_mode:'sequence_memory',arcade_score_points:8,bonus_min_points:3,bonus_percent:75,bonus_lead:0,bonus_vote_seconds:23}},
  {type:'finale',title:'Финал игры',settings:{}}
 ]
};
async function boot(page,screen=width){
 const production=[];
 page.on('request',r=>{if(r.url().includes('supabase.co'))production.push(r.url())});
 await page.route('https://*.supabase.co/**',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:`window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};`}));
 await page.setViewportSize({width:screen,height:900});
 await page.goto((process.env.QWIZ_TEST_URL||'http://127.0.0.1:8080/next/')+'workspace.html',{waitUntil:'load'});
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(async fixture=>{
  window.calls=[];
  state.builds=[fixture.build];state.buildsReady=true;
  state.db={rpc:async(method,args)=>{
   window.calls.push([method,structuredClone(args)]);
   if(args?.p_action==='build_get')return {data:fixture};
   if(args?.p_action==='build_save')return {data:{id:fixture.build.id}};
   if(args?.p_action==='overview')return {data:{builds:[fixture.build],topics:[]}};
   if(method==='qwiz_host_rooms')return {data:[]};
   if(method==='qwiz_clear_finished_rooms'&&args.p_confirm===false)return {data:{count:0}};
   throw Error('Unexpected '+method);
  }};
  await loadBuild(fixture.build.id);
  window.calls=[];
 },stateFixture);
 return production;
}
const bonusTab=p=>p.getByRole('button',{name:'Бонусы и штрафы',exact:true});
const checkTab=p=>p.getByRole('button',{name:'Проверка и запуск',exact:true});
for(const w of [320,768,1440]){
 test('Unified editor fits '+w+'px and only opens details on demand',async({page})=>{
  await boot(page,w);
  await bonusTab(page).click();
  await expect(page.locator('#roundCards')).toBeHidden();
  const rows=page.locator('.build-bonus-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator('summary')).toContainText('Правильный ответ');
  await expect(rows.first().locator('input')).toBeHidden();
  await expect(page.locator('#teamLabBonusPositive')).toBeHidden();
  await rows.last().locator('summary').click();
  await expect(rows.last().locator('input').first()).toBeVisible();
  expect(await page.locator('#composer').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>window.calls)).toEqual([]);
 });
}
test('Shared time only changes the same draft on Apply and saves together, retaining game limits',async({page})=>{
 await boot(page);
 await bonusTab(page).click();
 const vote=page.locator('#buildVoteTime');
 await expect(vote.locator('option:checked')).toHaveText('Разное по играм');
 await expect(page.locator('#buildApplyVote')).toBeDisabled();
 await vote.selectOption('20');
 expect(await page.evaluate(()=>state.cards[1].settings.bonus_vote_seconds)).toBeUndefined();
 await page.locator('#buildApplyVote').click();
 const rows=page.locator('.build-bonus-row');
 await rows.last().locator('summary').click();
 await rows.last().locator('select').selectOption('24');
 await rows.first().locator('summary').click();
 const reward=rows.first().locator('[data-bonus-key="arcade_score_points"]');
 await expect(reward).toHaveAttribute('max','10');
 await reward.fill('11');
 await page.locator('#saveBuild').click();
 await expect(page.locator('#buildSaveNotice')).toContainText('от 0 до 10');
 expect(await page.evaluate(()=>window.calls)).toEqual([]);
 await reward.fill('7');
 await checkTab(page).click();
 await expect(page.locator('#buildGoLaunch')).toBeDisabled();
 await page.locator('#saveBuild').click();
 await expect(page.locator('#buildSaveNotice')).toContainText('Сборка сохранена');
 await expect(page.locator('#buildGoLaunch')).toBeEnabled();
 const calls=await page.evaluate(()=>window.calls);
 expect(calls.map(c=>c[1].p_action)).toEqual(['build_save','overview']);
 const saved=calls[0][1].p_input;
 expect(saved.description).toBe('Не потерять');
 expect(saved.cards[1].settings).toEqual({arcade_mode:'blitz',arcade_score_points:7,bonus_min_points:1,bonus_vote_seconds:20});
 expect(saved.cards[2].settings).toMatchObject({bonus_min_points:3,bonus_percent:75,bonus_vote_seconds:24});
 await page.locator('#buildGoLaunch').click();
 await expect(page.locator('#launchBuild')).toHaveValue('saved');
 await expect(page.locator('#launchPlanCards li')).toHaveCount(4);
 expect((await page.evaluate(()=>window.calls)).some(([method])=>method==='qwiz_prepare_room')).toBe(false);
});
test('Student walkthrough changes cards and never creates a room',async({page})=>{
 const network=await boot(page);
 await checkTab(page).click();
 await page.locator('#buildTry').click();
 await expect(page.locator('#cardPlaySequenceCount')).toHaveText('Карточка 1 / 4');
 await expect(page.locator('#cardPlayPreviousCard')).toBeDisabled();
 await expect(page.locator('#cardStudentFrame')).toBeVisible();
 await page.locator('#cardPlayNextCard').click();
 await expect(page.locator('#cardPlayTitle')).toHaveText('Блиц-консенсус');
 await page.locator('#cardPlayNextCard').click();
 await expect(page.locator('#cardPlayTitle')).toHaveText('Секретный код');
 await page.locator('#cardPlayNextCard').click();
 await expect(page.locator('#cardPlayTitle')).toHaveText('Финал игры');
 await expect(page.locator('#cardPlayNextCard')).toBeDisabled();
 await expect(page.locator('#cardStudentFrame')).toBeVisible();
 await page.locator('[data-card-close]').click();
 await expect(page.locator('#buildCheck')).toBeVisible();
 expect(await page.evaluate(()=>window.calls)).toEqual([]);
 expect(network).toEqual([]);
});
