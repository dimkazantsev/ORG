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
   if(args?.p_action==='build_delete')return {data:{ok:true}};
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
  await expect(rows.first().locator('input:visible')).toHaveCount(0);
  await expect(page.locator('#teamLabBonusPositive')).toBeHidden();
  await rows.last().locator('summary').click();
  await expect(rows.last().locator('input').first()).toBeVisible();
  const fields=rows.last().locator('.build-bonus-fields input');
  await expect(fields).toHaveCount(5);
  for(const field of await fields.all()){
   const hint=await field.getAttribute('aria-describedby');
   await expect(page.locator('#'+hint)).toBeVisible();
  }
  const positions=await fields.evaluateAll(nodes=>nodes.map(node=>({
   field:node.getBoundingClientRect().top,label:node.closest('label').getBoundingClientRect().top,
   height:node.getBoundingClientRect().height
  })));
  for(const field of positions){
   expect(field.height).toBe(44);
   expect(positions.filter(n=>Math.abs(n.label-field.label)<1).every(n=>Math.abs(n.field-field.field)<1)).toBe(true);
  }
  expect(await page.locator('#composer').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>window.calls)).toEqual([]);
 });
}
test('Shared time only changes the same draft on Apply and saves together, retaining game limits',async({page})=>{
 await boot(page);
 await bonusTab(page).click();
 const vote=page.locator('#buildVoteTime');
 await expect(vote).toHaveValue('');
 await expect(page.locator('#buildVoteCurrent')).toContainText('разное время по играм');
 await expect(page.locator('#buildApplyVote')).toBeDisabled();
 await vote.fill('1');
 await expect(page.locator('#buildVoteError')).toBeVisible();
 await expect(page.locator('#buildApplyVote')).toBeDisabled();
 await vote.fill('60');
 expect(await page.evaluate(()=>state.cards[1].settings.bonus_vote_seconds)).toBeUndefined();
 await page.locator('#buildApplyVote').click();
 const rows=page.locator('.build-bonus-row');
 await rows.last().locator('summary').click();
 await rows.last().locator('[data-bonus-key=bonus_vote_seconds]').fill('12');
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
 await expect(page.locator('#buildSaveToast')).toHaveText('Сборка сохранена');
 await expect(page.locator('#buildGoLaunch')).toBeEnabled();
 const calls=await page.evaluate(()=>window.calls);
 expect(calls.map(c=>c[1].p_action)).toEqual(['build_save']);
 const saved=calls[0][1].p_input;
 expect(saved.description).toBe('Не потерять');
 expect(saved.cards[1].settings).toEqual({arcade_mode:'blitz',arcade_score_points:7,bonus_min_points:1,bonus_vote_seconds:60});
 expect(saved.cards[2].settings).toMatchObject({bonus_min_points:3,bonus_percent:75,bonus_vote_seconds:12});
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

test('One round is edited on its card and shared timing lives in the launch tab',async({page})=>{
 await boot(page,390);
 await expect(page.locator('#generalSettings')).toBeHidden();
 await page.locator('#appendRound').click();
 const round=page.locator('#roundCards [data-type=round]').first();
 await round.getByRole('button',{name:'Настроить раунд',exact:true}).click();
 await expect(page.locator('#cardDialog')).toBeVisible();
 await page.locator('#cardDialog [data-close]').first().click();
 await checkTab(page).click();
 await expect(page.locator('#buildCheckStatus')).toContainText('Проверьте отмеченные карточки');
 await page.locator('#buildCheckCards [data-fix-build-card]').first().click();
 await expect(page.locator('#cardDialog')).toBeVisible();
 await page.locator('#cardDialog [data-close]').first().click();
 await checkTab(page).click();
 await page.getByRole('button',{name:'Настроить все раунды',exact:true}).click();
 await expect(page.locator('#generalDialog')).toBeVisible();
 await page.locator('#generalSeconds').fill('45');
 await page.locator('#generalForm button[type=submit]').click();
 await expect(page.locator('#buildCheck')).toBeVisible();
 await expect(page.locator('#buildSaveNotice')).toContainText('Настройки применены в редакторе');
 expect(await page.evaluate(()=>state.cards.find(c=>c.type==='round').settings.seconds)).toBe(45);
 expect(await page.evaluate(()=>window.calls)).toEqual([]);
});

test('One roster setting applies to all four mini-games without changing other cards or sending extra requests',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  for(const [title,arcade_mode] of [['Тап-баттл','tug'],['Мэмори капитанов','captain']]){
   state.cards.splice(-1,0,{type:'bonus',title,settings:{arcade_mode,arcade_score_points:15}});
  }
 });
 await bonusTab(page).click();
 const control=page.getByRole('checkbox',{name:/Подстраивать под размер команд/});
 await expect(control).not.toBeChecked();
 await control.check();
 await expect(page.locator('.build-bonus-row summary').filter({hasText:'Учёт размера команд'})).toHaveCount(4);
 expect(await page.evaluate(()=>window.calls)).toEqual([]);
 await page.locator('#saveBuild').click();
 await expect(page.locator('#buildSaveToast')).toHaveText('Сборка сохранена');
 const cards=await page.evaluate(()=>window.calls.find(([,args])=>args.p_action==='build_save')[1].p_input.cards);
 expect(cards.filter(c=>c.settings.adaptive_team_size).map(c=>c.settings.arcade_mode)).toEqual(['blitz','sequence_memory','tug','captain']);
 expect(cards[0].settings.adaptive_team_size).toBeUndefined();
 await control.uncheck();
 await expect(page.locator('.build-bonus-row summary').filter({hasText:'Учёт размера команд'})).toHaveCount(0);
});

test('Save and delete refresh the build list without fetching the question bank or overview',async({page})=>{
 await boot(page);
 await page.locator('#buildTitle').fill('ОРГ короткий');
 await page.locator('#saveBuild').click();
 await expect(page.locator('#buildSaveToast')).toHaveText('Сборка сохранена');
 await expect(page.locator('#savedBuilds [data-load-build="saved"]')).toContainText('ОРГ короткий');
 await expect(page.locator('#launchBuild option[value=saved]')).toHaveText('ОРГ короткий');
 await page.locator('#showBuildLibrary').click();
 page.once('dialog',dialog=>dialog.accept());
 await page.locator('#savedBuilds [data-delete-build="saved"]').click();
 await expect(page.locator('#savedBuilds [data-load-build]')).toHaveCount(0);
 await expect(page.locator('#launchBuild option[value=saved]')).toHaveCount(0);
 expect(await page.evaluate(()=>window.calls.map(([,args])=>args.p_action))).toEqual(['build_save','build_delete']);
});

for (const w of [320,768,1440]) {
 test('Save confirmation is transient, button-free and does not cover the update notice at '+w+'px',async({page})=>{
  await boot(page,w);
  await page.clock.install();
  await page.evaluate(()=>{
   const update=document.createElement('aside');
   update.id='qwizUpdateBanner';
   update.style.cssText='position:fixed;bottom:12px;left:50%;transform:translateX(-50%);width:220px;height:48px';
   update.append(Object.assign(document.createElement('button'),{textContent:'Обновить'}));
   document.body.append(update);
  });
  await page.locator('#renameBuild').click();
  await page.locator('#buildTitle').fill('ОРГ новая');
  await page.locator('#saveBuild').click();
  const notice=page.locator('#buildSaveToast');
  await expect(notice).toHaveText('Сборка сохранена');
  await expect(notice).toHaveAttribute('role','status');
  await expect(notice.getByRole('button')).toHaveCount(0);
  await expect(page.locator('#buildSaveNotice')).toBeHidden();
  await expect(page.getByRole('button',{name:'Обновить',exact:true})).toBeVisible();
  const toast=await notice.boundingBox(), update=await page.locator('#qwizUpdateBanner').boundingBox();
  expect(toast.x).toBeGreaterThanOrEqual(0);
  expect(toast.x+toast.width).toBeLessThanOrEqual(w);
  expect(toast.y+toast.height).toBeGreaterThan(800);
  expect(toast.y+toast.height).toBeLessThan(update.y);
  await page.clock.fastForward(5000);
  await expect(notice).toBeEmpty();
  expect((await page.evaluate(()=>window.calls)).map(c=>c[1].p_action)).toEqual(['build_save']);
 });
}

test('A slow save shows progress only in the floating notification',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  const rpc=state.db.rpc;
  state.db.rpc=(method,args)=>args.p_action==='build_save'
   ?new Promise(resolve=>{window.finishSaving=()=>rpc(method,args).then(resolve)})
   :rpc(method,args);
 });
 await page.locator('#buildTitle').fill('ОРГ новая');
 await page.locator('#saveBuild').click();
 await expect(page.locator('#buildSaveToast')).toHaveText('Сохранение сборки…');
 await expect(page.locator('#buildSaveNotice')).toBeHidden();
 await expect(page.locator('#saveBuild')).toHaveText('Сохранить');
 await expect(page.locator('#saveBuild')).toBeDisabled();
 await page.evaluate(()=>window.finishSaving());
 await expect(page.locator('#buildSaveToast')).toHaveText('Сборка сохранена');
 await expect(page.locator('#saveBuild')).toBeEnabled();
});
