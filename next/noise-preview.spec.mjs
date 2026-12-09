import {test,expect} from '@playwright/test';
const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080';
for(const mode of ['hall','devices']){
 test(`Шум и гам: ${mode}, студия, телефон и экран аудитории без захвата звука`,async({page})=>{
  const errors=[],outputs=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().includes('.supabase.co'))outputs.push(r.url())});
  await page.addInitScript(()=>{
   window.micRequests=0;
   if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=async()=>{window.micRequests++;throw new Error('Preview must not request audio');};
  });
  await page.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({contentType:'application/javascript',
   body:"window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};"}));
  await page.setViewportSize({width:1220,height:860});
  await page.goto(origin+'/next/workspace.html');
  await expect(page.locator('#workspaceLoading')).toBeHidden();
  await page.evaluate(mode=>{
   document.querySelector('#builderPage').hidden=false;newBuild();
   state.cards[1].type='bonus';state.cards[1].title='Шум и гам';state.cards[1].icon='arcade_noise';
   state.cards[1].settings={arcade_mode:'noise',noise_mode:mode,arcade_seconds:20};renderCards();
  },mode);
  await page.locator('[data-play-card="1"]').click();
  const phone=page.frameLocator('#cardStudentFrame'),tv=page.frameLocator('#cardAudienceFrame');
  await expect(phone.getByRole('heading',{name:'Шум и гам'})).toBeVisible();
  await expect(phone.locator('[data-noise-phase]')).toContainText('ПРАВИЛА');
  await expect(phone.locator('.noise-round.mini-rules .mini-rules-list>div')).toHaveCount(3);
  await expect(phone.locator('.mini-rules-timer strong')).toHaveText('10');
  if(mode==='hall')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/noise-rules.png',animations:'disabled'});
  await expect(phone.locator('[data-noise-allow]')).toBeHidden();
  await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
  await expect(tv.locator('.noise-round.mini-rules .mini-rules-list>div')).toHaveCount(3);
  await expect(tv.locator('.mini-rules-timer strong')).toHaveText('10');
  if(mode==='hall')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/noise-tv-rules.png',animations:'disabled'});
  await page.getByRole('button',{name:'iPhone',exact:true}).click();
  await page.locator('#cardPlaySteps').selectOption('1');
  await expect(phone.locator('[data-noise-phase]')).toContainText('ПОДГОТОВКА');
  await expect(phone.getByRole('heading',{name:'Настройка микрофона'})).toBeVisible();
  await expect(phone.locator('.noise-round.mini-rules .mini-rules-timer strong')).toHaveText('7');
  if(mode==='hall')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/noise-mic-setup.png',animations:'disabled'});
  await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
  await expect(tv.locator('.noise-round.mini-rules .mini-rules-timer strong')).toHaveText('7');
  await expect(tv.locator('[data-noise-allow]')).toBeHidden();
  if(mode==='hall')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/noise-tv-mic-setup.png',animations:'disabled'});
  await page.getByRole('button',{name:'iPhone',exact:true}).click();
  await page.locator('#cardPlaySteps').selectOption('2');
  await expect(phone.locator('[data-noise-phase]')).toContainText('КАЛИБРОВКА');
  await expect(phone.locator('.noise-round.mini-rules .mini-rules-timer strong')).toHaveText('3');
  await expect(phone.locator('.noise-visual')).toBeVisible();
  await page.locator('#cardPlaySteps').selectOption('3');
  await expect(phone.locator('[data-noise-phase]')).toContainText('ИДЁТ ЗАМЕР');
  await expect(phone.locator('.noise-meter i')).toHaveCount(12);
  await expect(phone.locator('.noise-visual')).toBeVisible();
  expect(await phone.locator('.noise-meter').evaluate(el=>{const a=el.getBoundingClientRect(),b=el.closest('.noise-scene').getBoundingClientRect();return a.height>=50&&a.bottom<=b.bottom+1;})).toBe(true);
  await expect.poll(()=>phone.locator('.noise-meter i').nth(7).evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThan(25);
  await expect(phone.locator('.arcade-shell.noise-round .arcade-head')).toBeVisible();
  if(mode==='hall')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/noise-phone-preview.png',animations:'disabled'});
  await expect(phone.locator('[data-noise-detail]')).toContainText(mode==='hall'?'Тестовая команда А':'Сохраняйте тишину');
  await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
  await expect(tv.locator('[data-noise-phase]')).toContainText('ИДЁТ ЗАМЕР');
  await expect(tv.locator('.noise-visual')).toBeHidden();
  expect(await tv.locator('.noise-round').evaluate(el=>getComputedStyle(el).zoom)).toBe('1');
  expect(await tv.locator('[data-noise-title]').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(25);
  await page.locator('#cardPlaySteps').selectOption('4');
  await expect(tv.locator('[data-noise-phase]')).toContainText('ПРОВЕРКА РЕЗУЛЬТАТОВ');
  await page.locator('#cardPlaySteps').selectOption('5');
  await expect(tv.locator('[data-noise-ranks]')).toContainText('92%');
  await expect(tv.locator('[data-noise-ranks]')).toContainText('80%');
  await expect(tv.locator('.noise-rank.is-leader')).toHaveCount(1);
  await expect(tv.locator('.projection-round-results.noise-round .projection-round-leaders')).toBeVisible();
  expect(await tv.locator('.noise-round h1').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(48);
  expect(await tv.locator('.noise-round .noise-next').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(20);
  if(mode==='hall')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/noise-tv-results.png',animations:'disabled'});
  await page.getByRole('button',{name:'iPhone',exact:true}).click();
  await expect(phone.locator('.noise-rank.is-mine')).toContainText('Ваша команда');
  await expect(phone.locator('.round-results-page.noise-round .round-score-list')).toBeVisible();
  await expect(phone.locator('.round-self-summary.noise-self')).toBeVisible();
  expect(await phone.locator('.noise-round h1').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(32);
  expect(await phone.locator('.noise-self strong').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(32);
  if(mode==='hall')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/noise-phone-results.png',animations:'disabled'});
  expect(await phone.locator('.noise-round').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  const frames=page.frames();
  for(const frame of frames)expect(await frame.evaluate(()=>window.micRequests)).toBe(0);
  expect(errors).toEqual([]);expect(outputs).toEqual([]);
 });
}

test('Browser opens a synthetic microphone only after consent, reports power and stops the track',async({browser})=>{
 const context=await browser.newContext({permissions:['microphone']});
 try{
  const page=await context.newPage();
  await page.route('**/noise-fixture.html',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><body></body>'}));
  await page.goto(origin+'/next/noise-fixture.html');
  await page.evaluate(()=>document.body.innerHTML='<button id="allow">Включить микрофон</button>');
  await page.addScriptTag({url:origin+'/next/noise-mic.js'});
  await page.evaluate(()=>{
   window.fixture={frames:[],tracks:[],ctx:null,calls:0};
   fixture.mic=QwizNoiseMic.create({media:{async getUserMedia(opts){
    fixture.calls++;
    if(opts.video!==false)throw new Error('Never capture video');
    const ctx=new AudioContext(),osc=ctx.createOscillator(),volume=ctx.createGain(),out=ctx.createMediaStreamDestination();
    fixture.ctx=ctx;volume.gain.value=.05;osc.connect(volume);volume.connect(out);osc.start();await ctx.resume();
    fixture.tracks=out.stream.getTracks();return out.stream;
   }},onSample:x=>fixture.frames.push(x)});
   document.querySelector('#allow').addEventListener('click',()=>fixture.mic.start());
  });
  expect(await page.evaluate(()=>fixture.calls)).toBe(0);
  await page.locator('#allow').click();
  await expect.poll(()=>page.evaluate(()=>fixture.frames.length)).toBeGreaterThan(1);
  expect(await page.evaluate(()=>fixture.frames.every(x=>x.power>0&&Object.keys(x).length===3))).toBe(true);
  expect(await page.evaluate(()=>{fixture.mic.destroy();fixture.ctx.close();return fixture.tracks.every(t=>t.readyState==='ended');})).toBe(true);
 }finally{await context.close();}
});

test('Live player meter follows actual audio even when no scoring frame is accepted',async({browser})=>{
 const context=await browser.newContext({permissions:['microphone']});
 try{
  const page=await context.newPage();
  await page.route('**/noise-fixture.html',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><body></body>'}));
  await page.goto(origin+'/next/noise-fixture.html');
  await page.evaluate(()=>document.body.innerHTML='<main id="gameContent"></main>');
  for(const name of ['noise-score.js','noise-mic.js','noise-round.js'])await page.addScriptTag({url:origin+'/next/'+name});
  await page.evaluate(()=>{
   window.fixture={calls:0,tracks:[]};
   // Deliberately reject every scoring frame. Display must remain live.
   window.QwizNoiseCapture={create:()=>({add:()=>undefined,snapshot:()=>null,invalidate(){}})};
   window.QwizStage={miniRulesMarkup:()=>'<section class="mini-rules"><div class="mini-rules-timer"><strong></strong></div><div class="mini-rules-title"><span></span><h1></h1></div></section>'};
   const mic=QwizNoiseMic;
   window.QwizNoiseMic={create:opts=>mic.create({...opts,media:{async getUserMedia(){
    fixture.calls++;
    const ctx=new AudioContext(),osc=ctx.createOscillator(),volume=ctx.createGain(),out=ctx.createMediaStreamDestination();
    fixture.ctx=ctx;fixture.volume=volume;volume.gain.value=.002;osc.connect(volume);volume.connect(out);osc.start();await ctx.resume();
    fixture.tracks=out.stream.getTracks();return out.stream;
   }}})};
   const start=new Date(Date.now()-11500).toISOString();
   const client={rpc:async method=>({data:method==='qwiz_noise_snapshot'?{now:new Date().toISOString(),attempt:'test',start,mode:'devices',seconds:20,teams:[{id:'a',name:'A'}],paused:false,cancelled:false}:true})};
   QwizNoiseRound.mount('player',document.querySelector('#gameContent'),{code:'test',phase:'intermission',activity:{settings:{arcade_mode:'noise',_noise_attempt:'test'}},me:{team_id:'a'}},client);
  });
  expect(await page.evaluate(()=>fixture.calls)).toBe(0);
  await page.locator('[data-noise-allow]').click();
  await expect(page.locator('[data-noise-phase]')).toContainText('ИДЁТ ЗАМЕР',{timeout:13000});
  const latest=()=>page.locator('.noise-meter i').last().evaluate(el=>Number(el.style.getPropertyValue('--level')));
  await expect.poll(latest).toBeGreaterThan(.1);
  const before=await latest();
  await page.evaluate(()=>fixture.volume.gain.value=.25);
  await expect.poll(latest).toBeGreaterThan(before+.3);
  await expect(page.locator('[data-noise-threshold]')).toContainText('dBFS');
  await expect(page.locator('[data-noise-live]')).toContainText('уровень не равен зачёту');
  await page.evaluate(()=>fixture.volume.gain.value=.002);
  await expect.poll(latest).toBeLessThan(before+.1);
  expect(await page.evaluate(()=>{QwizNoiseRound.stop('player');fixture.ctx.close();return fixture.tracks.every(t=>t.readyState==='ended')})).toBe(true);
 }finally{await context.close();}
});

test('Live results list stays visible while waiting and updates all teams from server',async({page})=>{
 await page.route('**/noise-fixture.html',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><main id="projectionMain"></main>'}));
 await page.goto(origin+'/next/noise-fixture.html');
 for(const name of ['noise-score.js','noise-capture.js','noise-round.js'])await page.addScriptTag({url:origin+'/next/'+name});
 await page.evaluate(()=>{
  const start=new Date(Date.now()-30500).toISOString();
  window.resultReady=false;
  const teams=[{id:'a',name:'Команда А'},{id:'b',name:'Команда Б'},{id:'c',name:'Команда В'}];
  const client={rpc:async()=>({data:{now:new Date().toISOString(),start,attempt:'attempt',mode:'devices',seconds:5,settle_ms:5000,teams,paused:false,cancelled:false,rating:resultReady?[{...teams[0],score:79,valid:1,total:1},{...teams[1],score:0,valid:1,total:1},{...teams[2],score:null,valid:0,total:1}]:null}})};
  QwizNoiseRound.mount('screen',document.querySelector('#projectionMain'),{code:'ABCDEF12',phase:'intermission',activity:{settings:{arcade_mode:'noise',_noise_attempt:'attempt'}}},client);
 });
 await expect(page.locator('.noise-rank')).toHaveCount(3);
 await expect(page.locator('.noise-rank').first()).toContainText('Ожидаем сервер');
 await page.evaluate(()=>window.resultReady=true);
 await expect(page.locator('.noise-rank').first()).toContainText('79%');
 await expect(page.locator('.noise-rank').nth(1)).toContainText('0%');
 await expect(page.locator('.noise-rank').nth(2)).toContainText('Нет зачёта');
 await expect(page.locator('.noise-rank').nth(2)).toContainText('0 из 1 замеров');
});
