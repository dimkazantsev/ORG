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
  await expect(rows.first().locator('summary')).toContainText('Пропуск одного раунда');
  for(const row of await rows.all()){
   await expect(row).not.toHaveAttribute('open','');
   await expect(row.locator('summary strong')).not.toHaveText(/^\d+\./);
  }
  await expect(rows.first().locator('input:visible')).toHaveCount(0);
  await rows.first().locator('summary').click();
  await expect(rows.first().locator('input:visible')).toHaveCount(1);
  await rows.first().locator('summary').click();
  await expect(rows.first().locator('input:visible')).toHaveCount(0);
  await expect(page.locator('#teamLabBonusPositive')).toBeHidden();
  await expect(page.locator('#buildBonuses .build-bonus-guide')).toHaveCount(0);
  await expect(page.locator('#buildCheck #buildTeamSimulation #buildBonusGuide')).toHaveCount(1);
  await expect(page.locator('#buildBonusGuide')).toHaveJSProperty('open',false);
  await expect(page.locator('[data-shared-bonus="arcade_score_points"]')).toHaveCount(0);
  await expect(page.locator('[data-shared-bonus="arcade_seconds"]')).toBeVisible();
  await rows.last().locator('summary').click();
  await expect(rows.last().locator('[data-special-challenge]')).toBeVisible();
  await expect(rows.last().locator('[data-bonus-key]')).toHaveCount(4);
  await expect(rows.last().locator('[data-bonus-key="arcade_score_points"]')).toHaveCount(1);
  await expect(page.locator('[data-shared-bonus="bonus_vote_seconds"]')).toHaveCount(1);
  for(const field of await rows.last().locator('[data-bonus-key]').all()){
   const hint=await field.getAttribute('aria-describedby');
   await expect(page.locator('#'+hint)).toBeVisible();
  }
  expect(await page.locator('#composer').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>window.calls)).toEqual([]);
 });
}
test('Common edits only apply to supported games and survive saving',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  state.cards.splice(-1,0,{type:'bonus',title:'Тап-баттл',settings:{arcade_mode:'tug',bonus_percent:95}});
  state.cards.splice(-1,0,{type:'duel',title:'Дуэль капитанов',settings:{arcade_mode:'captain'}});
 });
 await bonusTab(page).click();
 const vote=page.locator('#buildVoteTime'),apply=page.locator('#buildApplyVote');
 await expect(vote).toHaveValue('');
 await expect(page.locator('#buildVoteCurrent')).toContainText('Разные значения');
 await expect(apply).toBeDisabled();
 await vote.fill('1');
 await expect(page.locator('#buildVoteError')).toBeVisible();
 await expect(apply).toBeDisabled();
 await vote.fill('60');
 const duration=page.locator('[data-shared-bonus="arcade_seconds"]');
 await expect(duration).toHaveAttribute('min','5');
 await duration.fill('3600');
 const score=page.locator('[data-shared-bonus="arcade_score_points"]');
 await expect(score).toHaveAttribute('max','10');
 await score.fill('7');
 await page.locator('[data-shared-bonus="bonus_percent"]').fill('5');
 await page.locator('[data-shared-bonus="bonus_lead"]').fill('6');
 await page.locator('[data-shared-bonus="bonus_min_points"]').fill('2');
 expect(await page.evaluate(()=>state.cards[1].settings.bonus_vote_seconds)).toBeUndefined();
 await apply.click();
 await expect(page.locator('[data-shared-bonus="arcade_seconds"]')).toHaveValue('3600');
 const rows=page.locator('.build-bonus-row');
 await expect(rows).toHaveCount(4);
 await rows.nth(1).locator('summary').click();
 const challenge=rows.nth(1).locator('[data-special-challenge]');
 await expect(challenge).toBeVisible();
 await challenge.selectOption('4');
 await expect(rows.locator('[data-bonus-key]')).toHaveCount(1);
 await page.locator('#saveBuild').click();
 await expect(page.locator('#buildSaveToast')).toHaveText('Сборка сохранена');
 const calls=await page.evaluate(()=>window.calls);
 expect(calls.map(c=>c[1].p_action)).toEqual(['build_save']);
 const saved=calls[0][1].p_input;
 expect(saved.description).toBe('Не потерять');
 const [intro,blitz,secret,tug,captain,finale]=saved.cards.map(c=>c.settings);
 expect(blitz).toMatchObject({arcade_score_points:9,arcade_seconds:3600});
 expect(saved.cards.slice(1,-1).map(c=>c.settings.bonus_vote_seconds)).toEqual([60,60,60,60]);
 expect(blitz.bonus_percent).toBeUndefined();
 expect(secret).toMatchObject({bonus_percent:5,bonus_lead:6,bonus_min_points:2,arcade_seconds:3600,secret_challenge:4});
 expect(tug).toMatchObject({bonus_percent:5,bonus_lead:6,bonus_min_points:2,arcade_seconds:3600});
 expect(captain).toMatchObject({bonus_lead:6,bonus_min_points:2,arcade_seconds:3600});
 expect(captain.bonus_percent).toBeUndefined();
 expect(intro.arcade_seconds).toBeUndefined();
 expect(finale.arcade_seconds).toBeUndefined();
});
test('Student walkthrough changes cards and never creates a room',async({page})=>{
 const network=await boot(page);
 await checkTab(page).click();
 await page.locator('#buildCheckLaunch summary').click();
 await page.locator('#buildTry').click();
 await expect(page.locator('#cardPlaySequenceCount')).toHaveText('Карточка 1 / 4');
 await expect(page.locator('#cardPlayPreviousCard')).toBeDisabled();
 await expect(page.locator('#cardStudentFrame')).toBeVisible();
 await page.locator('#cardPlayNextCard').click();
 await expect(page.locator('#cardPlayTitle')).toHaveText('Русская рулетка');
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

test('Round timing is inline while the plan and launch tools start collapsed',async({page})=>{
 await boot(page,390);
 await expect(page.locator('#generalForm')).toBeHidden();
 await page.locator('#appendRound').click();
 await checkTab(page).click();
 await expect(page.locator('#generalForm')).toBeVisible();
 await expect(page.locator('#buildCheckStatus')).toBeHidden();
 await expect(page.locator('#buildTry')).toBeHidden();
 await expect(page.locator('#teamLab')).toBeHidden();
 await page.locator('#generalSeconds').fill('45');
 await page.locator('#generalForm button[type=submit]').click();
 await expect(page.locator('#generalSettingsNotice')).toContainText('Применено');
 expect(await page.evaluate(()=>state.cards.find(c=>c.type==='round').settings.seconds)).toBe(45);
 await page.locator('#buildCheckPlan summary').click();
 await expect(page.locator('#buildCheckStatus')).toContainText('Проверьте отмеченные карточки');
 await page.locator('#buildCheckCards [data-fix-build-card]').first().click();
 await expect(page.locator('#cardDialog')).toBeVisible();
 expect(await page.evaluate(()=>window.calls)).toEqual([]);
});

test('One roster setting applies to all four mini-games without changing other cards or sending extra requests',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  for(const [title,arcade_mode] of [['Тап-баттл','tug'],['Дуэль капитанов','captain']]){
   state.cards.splice(-1,0,{type:'bonus',title,settings:{arcade_mode,arcade_score_points:15}});
  }
 });
 await bonusTab(page).click();
 const control=page.getByRole('checkbox',{name:/Подстраивать под размер команд/});
 await expect(control).not.toBeChecked();
 await control.check();
 await expect(page.locator('.build-bonus-row summary').filter({hasText:'Учёт размера команд'})).toHaveCount(3);
 expect(await page.evaluate(()=>window.calls)).toEqual([]);
 await page.locator('#saveBuild').click();
 await expect(page.locator('#buildSaveToast')).toHaveText('Сборка сохранена');
 const cards=await page.evaluate(()=>window.calls.find(([,args])=>args.p_action==='build_save')[1].p_input.cards);
 expect(cards.filter(c=>c.settings.adaptive_team_size).map(c=>c.settings.arcade_mode)).toEqual(['sequence_memory','tug','captain']);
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

test('Mobile settings stay compact and secondary sections stay easy to reach',async({page})=>{
 await boot(page,390);
 await page.evaluate(()=>{
  state.cards.splice(-1,0,{type:'round',title:'Раунд',settings:{seconds:30,count:5}});
  state.cards.splice(-1,0,{type:'duel',title:'Дуэль капитанов',settings:{arcade_mode:'captain'}});
  state.cards.splice(-1,0,{type:'bonus',title:'Тап-баттл',settings:{arcade_mode:'tug'}});
 });
 await bonusTab(page).click();
 await expect(page.locator('#buildSharedBonusFields input')).toHaveCount(6);
 const rect=await page.locator('#buildSharedBonusFields input').evaluateAll(inputs=>inputs.map(e=>e.getBoundingClientRect().toJSON()));
 expect(rect.every(r=>r.height>=44&&r.left>=0&&r.right<=390)).toBe(true);
 expect(Math.abs(rect[0].top-rect[1].top)).toBeLessThanOrEqual(1);
 await expect(page.locator('#sharedBonusHelp')).toBeHidden();
 await page.getByText('Что меняет каждый параметр',{exact:true}).click();
 await expect(page.locator('#sharedBonusHelp')).toContainText('Для игр:');
 await checkTab(page).click();
 const panel=page.locator('#generalDialog');
 await expect(panel).toBeVisible();await expect(page.locator('#generalLeadSeconds')).toBeVisible();
 expect((await panel.boundingBox()).height).toBeLessThan(470);
 await expect(page.locator('#generalCount')).toBeVisible();
 await page.locator('#generalCount').fill('9');
 await page.locator('#generalForm button[type=submit]').click();
 expect(await page.evaluate(()=>state.cards.find(c=>c.type==='round').settings.count)).toBe(9);
 await page.locator('#generalOpenBonusRules').click();
 await expect(page.locator('#buildSharedBonusFields')).toBeVisible();
});

for(const width of [320,390,768,1440]){
 test('All six round controls are visible and editable without opening anything at '+width+'px',async({page})=>{
  await boot(page,width);
  await page.locator('#appendRound').click();
  await checkTab(page).click();
  const panel=page.locator('#generalDialog'),fields=panel.locator('input,select');
  await expect(fields).toHaveCount(6);
  for(const field of await fields.all()){
   await expect(field).toBeVisible();await expect(field).toBeEnabled();
  }
  await expect(panel.locator('details')).toHaveCount(0);
  const boxes=await fields.evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().toJSON()));
  expect(boxes.every(r=>r.height>=44&&r.left>=0&&r.right<=width)).toBe(true);
  expect(new Set(boxes.map(r=>Math.round(r.top))).size).toBe(width>=1200?1:width>=700?2:3);
  await expect(page.locator('#buildCheckPlan')).toHaveJSProperty('open',false);
 });
}

test('Mixed question counts and sounds stay untouched until edited explicitly',async({page})=>{
 const production=await boot(page);
 await page.evaluate(()=>{
  state.cards.splice(-1,0, ...[4,7].map((count,i)=>({
   type:'round',title:'Раунд '+i,settings:{count,sound:i?'retro':'fanfare',seconds:25}
  })));
  renderCards();
 });
 await checkTab(page).click();
 const set=page.locator('#generalForm button[type=submit]');
 await expect(page.locator('#generalCount')).toHaveAttribute('placeholder','Разные значения');
 await expect(page.locator('#generalSound')).toHaveValue('');
 await expect(page.locator('#generalSound option:checked')).toHaveText('Разные значения');
 await page.locator('#generalSeconds').fill('40');
 await set.click();
 const values=()=>page.evaluate(()=>state.cards.filter(c=>c.type==='round').map(({settings:s})=>[s.count,s.sound,s.seconds]));
 expect(await values()).toEqual([[4,'fanfare',40],[7,'retro',40]]);
 await page.locator('#generalCount').fill('12');
 await set.click();
 expect(await values()).toEqual([[12,'fanfare',40],[12,'retro',40]]);
 await page.locator('#generalSound').selectOption('none');
 await set.click();
 expect(await values()).toEqual([[12,'none',40],[12,'none',40]]);
 expect(await page.evaluate(()=>window.calls)).toEqual([]);
 expect(production).toEqual([]);
});
