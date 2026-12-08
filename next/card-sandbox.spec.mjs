import {test,expect} from '@playwright/test';

const previewJsErrors=new WeakMap();
test.beforeEach(async({page})=>{
 const errors=[];
 previewJsErrors.set(page,errors);
 page.on('pageerror',e=>{errors.push(e.message);console.error('QWIZ CARD PREVIEW JS ERROR:',e.stack||e.message)});

 await page.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  status:200,contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 await page.goto((process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/workspace.html',{waitUntil:'load'});
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{document.querySelector('#builderPage').hidden=false;newBuild()});
});

test.afterEach(async({page})=>{
 expect(previewJsErrors.get(page)||[], 'Card preview must not throw browser runtime errors').toEqual([]);
});

test('Each builder card, including finale, has its own beautiful accessible Play control',async({page})=>{
 const cards=page.locator('#roundCards .round-card');
 await expect(cards).toHaveCount(3);
 for(const card of await cards.all())await expect(card.locator('[data-play-card]')).toHaveCount(1);
 const previous=await page.evaluate(()=>state.selectedCard);
 await cards.first().locator('[data-play-card]').click();
 await expect(page.locator('#cardPlayDialog')).toBeVisible();
 await expect(page.locator('#cardPlayTitle')).toHaveText('Начало игры');
 await expect(page.locator('#cardPlaySafety')).toContainText('без комнаты');
 await expect.poll(()=>page.evaluate(()=>state.selectedCard===null)).toBe(true);
 await page.locator('[data-card-close]').click();
 await cards.last().locator('[data-play-card]').click();
 await expect(page.locator('#cardPlayTitle')).toHaveText('Финал игры');
 await expect(page.locator('#roundCards [data-duplicate-card]')).toHaveCount(2);
 await expect(page.locator('#roundCards [data-delete-card]')).toHaveCount(2);
 expect(previous).toBe(null);
});


test('Intro and final show the exact participant renderer without Supabase or room sessions',async({page})=>{
 const liveRequests=[];
 page.on('request',r=>{if(r.url().includes('.supabase.co/'))liveRequests.push(r.url())});
 const student=page.frameLocator('#cardStudentFrame');
 await page.locator('[data-play-card="0"]').click();
 await expect(student.locator('#gameContent .shared-game-start h1')).toHaveText('Начало игры');
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(1);
 await expect(page.locator('#cardPlayStageNavigation')).toBeHidden();
 await expect(page.locator('#cardPlayPreviousCard')).toBeDisabled();
 await expect(page.locator('#cardPlayNextCard')).toBeEnabled();
 const child=await page.locator('#cardStudentFrame').evaluate(n=>({width:n.contentWindow.innerWidth,member:n.contentWindow.ctx?.roomCode??null}));
 expect(child.member).toBeNull();
 await page.locator('[data-card-close]').click();
 await page.locator('[data-play-card="2"]').click();
 await expect(student.locator('#gameContent .player-finale-screen h1')).toHaveText('Итоги всей игры');
 await expect(student.locator('#gameContent .player-final-results .finale-rank-list[aria-label="Личный рейтинг"] li')).toHaveCount(2);
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(1);
 expect(liveRequests).toEqual([]);
});


test('Student test opens real question controls and reveals the correct answer locally after shuffle',async({page})=>{
 const liveRequests=[];
 page.on('request',r=>{if(r.url().includes('.supabase.co/'))liveRequests.push(r.url())});
 await page.evaluate(()=>{
  state.topics=[{id:'flags',name:'Флаги мира'}];
  state.cards[1].topic_id='flags';state.cards[1].settings.count=2;state.cards[1].settings.flag_modes=['country'];
  window.bankReads=0;
  state.db={rpc(){throw new Error('Unexpected production request')}};
  loadSandboxQuestions=async()=>{window.bankReads++;return [{
   id:'q1',kind:'single',prompt:'Какой вариант правильный?',options:['Неверно 0','Неверно 1','Верно 2','Неверно 3'],
   solution:{correct:2,flag_mode:'country'},tags:['fw:published'],explanation:'Проверенный ответ'
  },{
   id:'q2',kind:'multi',prompt:'Второй вопрос',options:['А','Б','В','Г'],solution:{correct_indices:[0,2]},tags:['fw:published']
  }]};
  renderCards();
 });
 const student=page.frameLocator('#cardStudentFrame');
 await page.locator('[data-play-card="1"]').click();
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(6);
 await page.locator('#cardPlaySteps').selectOption('1');
 const options=student.locator('#gameContent .option');
 await expect(options).toHaveCount(4);
 await options.filter({hasText:'Неверно 1'}).click();
 await expect(student.locator('.player-answer-confirmation')).toContainText('Ответ принят');
 await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
 const tv=page.frameLocator('#cardAudienceFrame');
 await expect(tv.locator('#projectionMain')).toContainText('Какой вариант правильный?');
 await expect(tv.locator('#projectionMain')).not.toContainText('Проверенный ответ');
 await page.getByRole('button',{name:'iPad',exact:true}).click();
 await expect(student.locator('.player-answer-confirmation')).toContainText('Ответ принят');
 await page.locator('#cardPlayNext').click();
 await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
 await expect(tv.locator('#projectionMain')).toContainText('Проверенный ответ');
 await page.getByRole('button',{name:'iPhone',exact:true}).click();
 await expect(student.locator('.player-answer')).toContainText('Верно 2');
 await expect(student.locator('.player-answer')).toContainText('Проверенный ответ');
 await page.locator('#cardPlaySteps').selectOption('3');
 await expect(student.locator('.player-prompt h1')).toHaveText('Второй вопрос');
 await expect(student.locator('[data-multi]')).toHaveCount(4);
 await page.locator('#cardPlayNext').click();
 await expect(student.locator('.player-answer')).toBeVisible();
 await expect(student.locator('.round-results-page')).toHaveCount(0);
 await page.locator('#cardPlayNext').click();
 await expect(student.locator('.round-results-page h1')).toHaveText('Итоги раунда');
 await expect(student.locator('.round-results-page')).not.toContainText('РАУНД ЗАВЕРШЁН');
 await expect(page.locator('#cardPlaySteps option').filter({hasText:'Итоги'})).toHaveCount(1);
 await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
 await expect(tv.locator('.projection-round-results h1')).toHaveText('Итоги раунда');
 await expect(tv.locator('.projection-round-results')).not.toContainText('РАУНД ЗАВЕРШЁН');
 await page.locator('#cardPlayPrev').click();
 await expect(tv.locator('.projection-round-results')).toHaveCount(0);
 expect(await page.evaluate(()=>window.bankReads)).toBe(1);
 expect(liveRequests).toEqual([]);
});

test('Question loading and music breaks cannot show phantom completed rounds',async({page})=>{
 await page.evaluate(()=>{
  void QwizCardSandbox.open({card:{type:'round',title:'Пустая подборка'},loadQuestions:()=>new Promise(resolve=>window.doneLoading=resolve)});
 });
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(1);
 const student=page.frameLocator('#cardStudentFrame');
 await expect(student.locator('.round-intro')).toBeVisible();
 await expect(student.locator('.round-results-page')).toHaveCount(0);
 await page.evaluate(()=>window.doneLoading([]));
 await expect(page.locator('#cardPlaySafety')).toContainText('вопросы не найдены');
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(1);
 await page.evaluate(()=>QwizCardSandbox.open({card:{type:'break',title:'Музыкальная пауза'}}));
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(1);
 await expect(student.getByRole('heading',{name:'Музыкальная пауза'})).toBeVisible();
 await expect(student.locator('.round-results-page')).toHaveCount(0);
});

test('Tug game is tappable offline and results are shown on the next manual phase',async({page})=>{
 await page.evaluate(()=>{const c=appendCard('bonus','tug');state.selectedCard=c});
 const i=await page.evaluate(()=>state.cards.findIndex(x=>x.settings?.arcade_mode==='tug'));
 await page.locator('[data-play-card="'+i+'"]').click();
 await page.locator('#cardPlaySteps').selectOption('1');
 const screen=page.frameLocator('#cardStudentFrame').locator('#gameContent');
 const button=screen.locator('[data-arcade-tap]');
 await expect(button).toBeEnabled();
 await expect(screen.locator('.arcade-tap-stage')).toHaveCount(1);
 await button.evaluate(n=>{n.dataset.sandboxTapIdentity='retained';});
 for(let j=0;j<7;j++)await button.click();
 await expect(button).toHaveAttribute('data-sandbox-tap-identity','retained');
 await expect(screen.locator('[data-arcade-personal]')).toContainText('7');
 await expect(screen.locator('[data-arcade-personal]')).not.toContainText('отправляется');
 await expect.poll(()=>screen.locator('[data-arcade-personal]').textContent()).toContain('7');
 // The production control batches local RPC acknowledgements before showing scores.
 await page.waitForTimeout(700);
 await page.locator('#cardPlayNext').click();
 await expect(screen.locator('[data-arcade-ranks]')).toContainText('7');
 await page.locator('[data-card-restart]').click();
 await page.locator('#cardPlaySteps').selectOption('1');
 await expect(screen.locator('[data-arcade-personal]')).toContainText('0');
});

test('Captain memory simulator lets the teacher flip a tile without network calls',async({page})=>{
 await page.evaluate(()=>appendCard('duel','captain'));
 const i=await page.evaluate(()=>state.cards.findIndex(x=>x.settings?.arcade_mode==='captain'));
 await page.locator('[data-play-card="'+i+'"]').click();
 await page.locator('#cardPlayNext').click();
 const screen=page.frameLocator('#cardStudentFrame').locator('#gameContent');
 await expect(screen.locator('[data-arcade-tile]')).toHaveCount(12);
 await expect(screen.locator('.arcade-memory-hero')).toHaveCount(1);
 await screen.locator('[data-arcade-tile="0"]').click();
 await expect(screen.locator('[data-arcade-tile="0"]')).toHaveClass(/is-open/);
 await screen.locator('[data-arcade-tile="1"]').click();
 await expect(screen.locator('[data-memory-info]')).toContainText(/1/);
});


test('Roulette preview shows three stages and allows a local number selection',async({page})=>{
 await page.evaluate(()=>appendCard('bonus','blitz'));
 const i=await page.evaluate(()=>state.cards.findIndex(x=>x.settings?.arcade_mode==='blitz'));
 await page.locator('[data-play-card="'+i+'"]').click();
 const screen=page.frameLocator('#cardStudentFrame').locator('#gameContent');
 await expect(screen.locator('[data-roulette-stage="intro"]')).toBeVisible();
 await page.locator('#cardPlayNext').click();
 await expect(screen.locator('.roulette-art')).toHaveCount(1);
 await expect(screen.locator('[data-roulette-pick]')).toHaveCount(8);
 await screen.locator('[data-roulette-pick="3"]').click();
 await expect(screen.locator('[data-roulette-pick="3"]')).toHaveClass(/is-picked/);
 await page.locator('#cardPlayNext').click();
 await expect(screen.locator('[data-roulette-stage="result"]')).toBeVisible();
 await expect(screen.locator('.roulette-verdict')).toContainText(/ВЫЖИЛ|УБИТ/);
});

test('All eight geography mechanics display actual catalog-sourced interactive questions with answer reveal',async({page})=>{
 await page.evaluate(()=>{
  window.geoCatalogFixture=Array.from({length:89},(_,i)=>({
   id:String(i),name:'Регион '+i,capital:'Центр '+i,
   district:'Округ '+(i%8),region_type:'Область',
   flag:'test-'+i,neighbors:[String((i+1)%89),String((i+88)%89)]
  }));
  window.geoGeometryFixture=Array.from({length:89},(_,i)=>({
   id:String(i),name:'Регион '+i,
   path:'M'+((i%18)*57)+' '+(Math.floor(i/18)*82)+'h50v70h-50Z',
   box:[(i%18)*57,Math.floor(i/18)*82,50,70]
  }));
  window.geoPreviewReadCount=0;
  window.QwizCardSandbox.open({
   card:{type:'round',title:'География России',settings:{
    arcade_mode:'russia_map',geo_count:8,
    geo_modes:['locate','identify','capital','flag','silhouette','neighbour','detective','district']
   }},
   topic:'География России',
   loadQuestions:async()=>{throw Error('Unexpected normal-bank load')},
   loadMap:async()=>{window.geoPreviewReadCount++;return window.geoGeometryFixture},
   loadCatalog:async()=>{window.geoPreviewReadCount++;return window.geoCatalogFixture}
  });
 });

 const student=page.frameLocator('#cardStudentFrame');
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(18);
 for(let idx=0;idx<8;idx++){
  const step=1+idx*2;
  await page.locator('#cardPlaySteps').selectOption(String(step));
  await expect(student.locator('.geo-game h2')).not.toBeEmpty();
  if(idx===0){
   await expect(student.locator('.geo-map-svg path[data-region]')).toHaveCount(89);
   const first=student.locator('.geo-map-svg path[data-region]').first();
   await first.dispatchEvent('keydown',{key:'Enter'});
   await expect(student.locator('[data-geo-confirm]')).toBeEnabled();
   await student.locator('[data-geo-confirm]').click();
   await expect(student.locator('.geo-confirm-result')).toContainText('Правильный ответ');
  }else{
   await expect(student.locator('[data-geo-answer]')).toHaveCount(4);
   await page.locator('#cardPlayNext').click();
   await expect(student.locator('.geo-option-correct')).toHaveCount(1);
  }
 }
 await expect.poll(()=>page.evaluate(()=>window.geoPreviewReadCount)).toBe(2);
 await expect(page.locator('#cardPlaySafety')).toContainText('без комнаты');
});

test('Geography preview does not fabricate a question when catalog is inaccessible',async({page})=>{
 await page.evaluate(()=>QwizCardSandbox.open({
  card:{type:'round',title:'Субъекты',settings:{arcade_mode:'russia_map',geo_count:1,geo_modes:['capital']}},
  topic:'География России',loadMap:async()=>[],
  loadCatalog:async()=>{throw Error('Справочник недоступен')},
  loadQuestions:async()=>[]
 }));
 await expect(page.locator('#cardPlaySafety')).toContainText('Справочник недоступен');
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(1);
 await expect(page.locator('[data-card-geo-choice]')).toHaveCount(0);
});

test('Closing during a slow data read cannot revive the old card or overwrite a new session',async({page})=>{
 await page.evaluate(()=>{
  state.topics=[{id:'flags',name:'Флаги мира'}];
  state.cards[1].topic_id='flags';
  window.finishPreview=null;
  loadSandboxQuestions=()=>new Promise(resolve=>window.finishPreview=resolve);
  renderCards();
 });
 await page.locator('[data-play-card="1"]').click();
 await expect(page.locator('#cardPlaySafety')).toContainText('Загружаем');
 await page.locator('[data-card-close]').click();
 await page.locator('[data-play-card="2"]').click();
 await page.evaluate(()=>window.finishPreview([{id:'old',prompt:'Устаревший вопрос',options:[]}]));
 await expect(page.locator('#cardPlayTitle')).toHaveText('Финал игры');
 await expect(page.locator('#cardPlayDialog')).toBeVisible();
 await expect(page.locator('#cardPlayScreen')).not.toContainText('Устаревший вопрос');
});

for(const width of [320,390,768,1440]){
 test('Card tools and the sandbox fit inside viewport at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height:740});
  const cards=page.locator('#roundCards .round-card');
  const bounds=await cards.evaluateAll(nodes=>nodes.map(n=>{
   const r=n.getBoundingClientRect();
   return [...n.querySelectorAll('.round-card-tools > button, .round-card-tools summary')].map(b=>{
    const q=b.getBoundingClientRect();
    return {fits:q.left>=r.left-2&&q.right<=r.right+2&&q.top>=r.top-2&&q.bottom<=r.bottom+2,size:q.width};
   });
  }));
  expect(bounds.every(x=>x.every(b=>b.fits&&b.size>=34))).toBe(true);
  await cards.first().locator('[data-play-card]').click();
  const geometry=await page.locator('#cardPlayDialog').evaluate(n=>{
   const r=n.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,
    width:document.documentElement.clientWidth,height:innerHeight};
  });
  expect(geometry.left).toBeGreaterThanOrEqual(-2);
  expect(geometry.right).toBeLessThanOrEqual(geometry.width+2);
  expect(geometry.top).toBeGreaterThanOrEqual(-2);
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.height+2);
  await page.screenshot({path:'visual-artifacts/card-play-'+width+'.png',fullPage:true});
 });
}

test('Device lab preserves a real device viewport and previews a real read-only projector',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 const live=[];
 page.on('request',r=>{if(r.url().includes('.supabase.co/')||r.url().includes('/release.json'))live.push(r.url())});
 await page.locator('[data-play-card="0"]').click();
 const student=page.frameLocator('#cardStudentFrame'),tv=page.frameLocator('#cardAudienceFrame');
 const stage=page.locator('.card-preview-stage'),controls=page.locator('.card-preview-controls');
 const [a,b]=await Promise.all([stage.boundingBox(),controls.boundingBox()]);
 expect(a.x).toBeGreaterThanOrEqual(b.x+b.width);
 const intro=student.locator('#gameContent .shared-game-start');
 await expect(intro.locator('h1')).toHaveText('Начало игры');
 await expect(intro.locator('.welcome-orbit span')).toHaveCount(3);
 await expect(intro.locator('.welcome-dots i')).toHaveCount(5);
 await expect(intro.locator('.start-orbit')).toHaveCount(0);
 expect(await intro.locator('.welcome-orbit span').first().evaluate(n=>getComputedStyle(n).animationName)).toBe('qwiz-float');
 const viewport=frame=>frame.evaluate(e=>[e.contentWindow.innerWidth,e.contentWindow.innerHeight]);
 expect(await viewport(page.locator('#cardStudentFrame'))).toEqual([390,844]);
 const roster=await intro.evaluate(n=>({visible:n.querySelector('.start-team-list').getBoundingClientRect().bottom<=n.getBoundingClientRect().bottom+1}));
 expect(roster.visible).toBe(true);
 await page.screenshot({path:'/tmp/qwiz-device-iphone.png'});
 await page.getByRole('button',{name:'iPad',exact:true}).click();
 expect(await viewport(page.locator('#cardStudentFrame'))).toEqual([820,1180]);
 await expect(intro.locator('h1')).toHaveText('Начало игры');
 await page.screenshot({path:'/tmp/qwiz-device-ipad.png'});
 await page.getByRole('button',{name:'Компьютер',exact:true}).click();
 expect(await viewport(page.locator('#cardStudentFrame'))).toEqual([1280,800]);
 await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
 await expect(tv.locator('#projectionMain .shared-game-start h1')).toHaveText('Начало игры');
 await expect(tv.locator('#projectionMain .welcome-dots i')).toHaveCount(5);
 await page.emulateMedia({reducedMotion:'reduce'});
 expect(await tv.locator('#projectionMain .welcome-orbit span').first().evaluate(n=>getComputedStyle(n).animationName)).toBe('none');
 await expect(tv.locator('#projectionPlay')).toBeHidden();
 expect(await viewport(page.locator('#cardAudienceFrame'))).toEqual([1280,720]);
 await page.screenshot({path:'/tmp/qwiz-device-tv.png'});
 await page.setViewportSize({width:390,height:740});
 const [mobileStage,mobileControls]=await Promise.all([stage.boundingBox(),controls.boundingBox()]);
 expect(mobileControls.x+mobileControls.width).toBeLessThanOrEqual(mobileStage.x+1);
 expect(Math.abs(mobileStage.y-mobileControls.y)).toBeLessThan(1);
 await page.getByRole('button',{name:'iPhone',exact:true}).click();
 await expect(intro.locator('h1')).toHaveText('Начало игры');
 expect(live).toEqual([]);
});


test('Preview controls have centered SVGs in equally sized buttons at phone and desktop widths',async({page})=>{
 await page.evaluate(()=>{
  state.topics=[{id:'test-topic',name:'Тема для проверки навигации'}];
  state.cards[1].topic_id='test-topic';
  loadSandboxQuestions=async()=>[{kind:'single',prompt:'Тестовый вопрос',options:['А','Б'],solution:{correct:0}}];
 });
 for(const width of [320,768,1440]){
  await page.setViewportSize({width,height:800});
  await page.locator('[data-play-card="1"]').click();
  const buttons=page.locator('.card-play-header-actions button:visible');
  await expect(buttons).toHaveCount(2);
  const positions=await buttons.evaluateAll(nodes=>nodes.map(b=>{
   const r=b.getBoundingClientRect(),g=b.querySelector('svg').getBoundingClientRect();
   return {x:g.x+g.width/2-r.x-r.width/2,y:g.y+g.height/2-r.y-r.height/2,w:r.width,h:r.height,icon:g.width,row:r.y};
  }));
  for(const p of positions){
   expect(Math.abs(p.x)).toBeLessThanOrEqual(.5);
   expect(Math.abs(p.y)).toBeLessThanOrEqual(.5);
   expect(Math.abs(p.w-p.h)).toBeLessThanOrEqual(.5);
   expect(Math.abs(p.w-positions[0].w)).toBeLessThanOrEqual(.5);
   expect(Math.abs(p.row-positions[0].row)).toBeLessThanOrEqual(.5);
   expect(Math.abs(p.icon-20)).toBeLessThanOrEqual(.5);
  }
  await page.locator('[data-card-close]').click();
 }
});

for(const width of [320,390,768,1440]){
 test('Compact demo stages scale to each device from '+width+'px',async({page})=>{
  await page.setViewportSize({width,height:820});
  await page.emulateMedia({reducedMotion:'reduce'});
  const i=await page.evaluate(()=>{appendCard('bonus','blitz');return state.cards.findIndex(c=>c.settings?.arcade_mode==='blitz')});
  await page.locator('[data-play-card="'+i+'"]').click();
  const picker=page.locator('#cardPlaySteps');
  await expect(picker.locator('option')).toHaveCount(3);
  for(const [device,w,h] of [['iPhone',390,844],['iPad',820,1180],['Компьютер',1280,800],['ТВ в аудитории',1280,720]]){
   await page.getByRole('button',{name:device,exact:true}).click();
   const audience=device==='ТВ в аудитории';
   const screen=page.frameLocator(audience?'#cardAudienceFrame':'#cardStudentFrame').locator(audience?'#projectionMain':'#gameContent');
   for(const step of ['0','1','2']){
    await picker.selectOption(step);
    await expect(screen.locator('[data-roulette-stage="'+['intro','betting','result'][Number(step)]+'"]')).toBeVisible();
    await expect(screen).toBeVisible();
    const fit=await screen.evaluate(n=>{
     const g=n.querySelector('.roulette-game'),title=n.querySelector('.roulette-head h1'),btn=n.querySelector('.roulette-choice');
     const box=g.getBoundingClientRect(),art=g.querySelector('.roulette-art').getBoundingClientRect(),count=g.querySelector('.roulette-count').getBoundingClientRect();
     const text=title.firstChild,words=text.textContent.split(' ');let offset=0;
     const intact=words.every(word=>{const r=document.createRange();r.setStart(text,offset);r.setEnd(text,offset+word.length);offset+=word.length+1;return r.getClientRects().length===1;});
     const inside=Array.from(g.children).filter(e=>getComputedStyle(e).display!=='none').every(e=>{const r=e.getBoundingClientRect();return r.top>=box.top-1&&r.bottom<=box.bottom+1&&r.left>=box.left-1&&r.right<=box.right+1;});
     return {w:innerWidth,h:innerHeight,scrollX:n.scrollWidth-n.clientWidth,scrollY:n.scrollHeight-n.clientHeight,
      gameX:g.scrollWidth-g.clientWidth,gameY:g.scrollHeight-g.clientHeight,intact,inside,
      separated:count.bottom<=art.top+1||count.right<=art.left+1||art.right<=count.left+1||art.bottom<=count.top+1,
      tap:btn?.offsetHeight??52};
    });
    expect([fit.w,fit.h]).toEqual([w,h]);
    expect(fit.scrollX).toBeLessThanOrEqual(1);expect(fit.scrollY).toBeLessThanOrEqual(1);
    expect(fit.gameX,device+' stage '+step+' horizontal').toBeLessThanOrEqual(1);expect(fit.gameY,device+' stage '+step+' vertical').toBeLessThanOrEqual(1);
    expect(fit.intact).toBe(true);expect(fit.inside).toBe(true);expect(fit.separated).toBe(true);
    expect(fit.tap).toBeGreaterThanOrEqual(44);
    if(step==='1'&&device!=='ТВ в аудитории'){
     await expect(screen.locator('[data-roulette-pick]')).toHaveCount(8);
     await screen.locator('[data-roulette-pick="4"]').click();
     await expect(screen.locator('[data-roulette-pick="4"]')).toHaveAttribute('aria-pressed','true');
    }
    if(width===1440)await screen.screenshot({path:'visual-artifacts/roulette-preview-'+w+'x'+h+'-'+step+'.png',animations:'disabled'});
   }
  }
 });
}
test('Secret Code remains interactive in iPad and computer preview',async({page})=>{
 await page.evaluate(()=>appendCard('bonus','sequence_memory'));
 const i=await page.evaluate(()=>state.cards.findIndex(c=>c.settings?.arcade_mode==='sequence_memory'));
 await page.locator('[data-play-card="'+i+'"]').click();
 const picker=page.locator('#cardPlaySteps'),student=page.frameLocator('#cardStudentFrame'),choices=student.locator('[data-secret-choice]');
 await picker.selectOption('2');
 await page.getByRole('button',{name:'iPad',exact:true}).click();
 await expect(choices.first()).toBeEnabled();
 await choices.first().click();
 await expect(student.locator('.arcade-secret-slot.filled')).toHaveCount(1);
 await page.getByRole('button',{name:'Компьютер',exact:true}).click();
 await choices.first().click();
 await expect(student.locator('.arcade-secret-slot.filled')).toHaveCount(2);
 await page.getByRole('button',{name:'ТВ в аудитории',exact:true}).click();
 await expect(page.frameLocator('#cardAudienceFrame').locator('[data-secret-choice]')).toHaveCount(0);
});


test('Stage arrows label a card boundary and card arrows reuse question reads',async({page})=>{
 await page.evaluate(()=>{
  state.topics=[{id:'flags',name:'Флаги мира'}];state.cards[1].topic_id='flags';
  window.backTestReads=0;
  loadSandboxQuestions=async()=>{window.backTestReads++;return [{
   id:'question',kind:'single',prompt:'Локальный вопрос',options:['Да','Нет'],solution:{correct:0}
  }]};
 });
 await page.locator('[data-play-card="1"]').click();
 const prev=page.locator('#cardPlayPrev'),next=page.locator('#cardPlayNext');
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(4);
 await next.click();
 await expect(page.locator('#cardPlayStageCount')).toHaveText('Этап 2 / 4');
 await prev.click();
 await expect(page.locator('#cardPlayStageCount')).toHaveText('Этап 1 / 4');
 await expect(prev).toHaveAccessibleName('К предыдущей карточке · последний этап');
 await expect(prev).toHaveAttribute('data-card-boundary','');
 await prev.click();
 await expect(page.locator('#cardPlayTitle')).toHaveText('Начало игры');
 await expect(page.locator('#cardPlayStageNavigation')).toBeHidden();
 await expect(page.locator('#cardPlayPreviousCard')).toBeDisabled();
 await page.locator('#cardPlayNextCard').click();
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(4);
 await expect(page.locator('#cardPlayStageCount')).toHaveText('Этап 1 / 4');
 await page.locator('#cardPlaySteps').selectOption('3');
 await expect(next).toHaveAccessibleName('К следующей карточке · первый этап');
 await expect(page.locator('#cardPlayTitle')).not.toHaveText('Финал игры');
 expect(await page.evaluate(()=>window.backTestReads)).toBe(1);
});

test('Back replays the Secret Code reveal, even after the old reveal timed out',async({page})=>{
 await page.clock.install();
 await page.evaluate(async()=>{
  await QwizCardSandbox.open({card:{title:'Секретный код',type:'round',settings:{
   arcade_mode:'sequence_memory',secret_challenge:1
  }}});
 });
 await page.locator('#cardPlayNext').click();
 await expect(page.locator('#cardPlaySteps')).toHaveValue('1');
 await page.clock.fastForward(30000);
 await expect(page.locator('#cardPlaySteps')).toHaveValue('2');
 await page.locator('#cardPlayPrev').click();
 await expect(page.locator('#cardPlaySteps')).toHaveValue('1');
});

test('Geography editor lists eight usable map modes without coat-of-arms or license placeholder',async({page})=>{
 const panel=page.locator('#cardGeoSettings');
 expect(await panel.locator('#cardGeoModes input:not(:disabled)').count()).toBe(8);
 expect(await panel.locator('#cardGeoModes input[value=coat]').count()).toBe(0);
 expect(await panel.textContent()).not.toMatch(/герб|лицензи/i);
});


test('The preview sidebar keeps card and stage controls on the left at all sizes',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.evaluate(()=>{
  state.cards[1].title='Политический анализ · раунд 1';
  state.topics=[{id:'politics',name:'Политический анализ'}];state.cards[1].topic_id='politics';
  loadSandboxQuestions=async()=>[{id:'q-demo',kind:'single',prompt:'Что измеряет явку?',options:['Долю участников','Размер выборки'],solution:{correct:0}}];
 });
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:850});
  await page.locator('[data-play-card="1"]').click();
  await expect(page.getByRole('group',{name:'Карточки сборки'})).toBeVisible();
  await expect(page.getByRole('group',{name:'Этапы карточки'})).toBeVisible();
  await page.locator('#cardPlayNext').click();
  await expect(page.frameLocator('#cardStudentFrame').locator('.player-prompt h1')).toHaveText('Что измеряет явку?');
  const groups=await page.locator('.card-preview-nav-group').evaluateAll(nodes=>nodes.map(n=>{
   const r=n.getBoundingClientRect();
   return {x:r.x,y:r.y,r:r.right,b:r.bottom,
    fits:[...n.querySelectorAll('button,select')].every(e=>{
     const x=e.getBoundingClientRect();
     return x.left>=r.left-.5&&x.right<=r.right+.5&&x.top>=r.top-.5&&x.bottom<=r.bottom+.5&&parseFloat(getComputedStyle(e).height)>=44;
    })};
  }));
  expect(groups.every(g=>g.fits&&g.x>=0&&g.r<=width)).toBe(true);
  expect(groups[0].b).toBeLessThan(groups[1].y);
  const stage=await page.locator('.card-preview-stage').boundingBox();
  expect(groups[0].r).toBeLessThan(stage.x);
  expect(groups[0].y).toBeGreaterThanOrEqual(stage.y);
  expect(await page.locator('#cardPreviewDevice').evaluate(n=>n.clientHeight)).toBeGreaterThan(300);
  if(width===390||width===1440)await page.locator('#cardPlayDialog').screenshot({
   path:'/tmp/qwiz-preview-nav-'+width+'.png',animations:'disabled'
  });
  await page.locator('[data-card-close]').click();
 }
});


test('Wheel in the left sidebar steps through stages and opens adjacent cards at first or last question',async({page})=>{
 await page.evaluate(()=>{
  const round=(title)=>({type:'round',title,settings:{}});
  window.wheelReads=0;
  const loadQuestions=async()=>{window.wheelReads++;return [0,1].map(i=>({
   id:'wheel-'+i,prompt:'Вопрос '+(i+1),options:['Да','Нет'],solution:{correct:0}
  }))};
  const sequence=['Первый раунд','Второй раунд'].map(title=>({card:round(title),loadQuestions}));
  void QwizCardSandbox.open({...sequence[0],sequence});
 });
 const card=page.locator('#cardPlaySequence'),stage=page.locator('#cardPlayStageNavigation');
 const picker=page.locator('#cardPlaySteps'),title=page.locator('#cardPlayTitle');
 await expect(picker.locator('option')).toHaveCount(6);
 await card.hover();
 await page.mouse.wheel(0,120);
 await expect(title).toHaveText('Второй раунд');
 await expect(picker).toHaveValue('1');
 await stage.hover();
 await page.mouse.wheel(0,120);
 await expect(picker).toHaveValue('2');
 await card.hover();
 await page.mouse.wheel(0,-120);
 await expect(title).toHaveText('Первый раунд');
 await expect(picker).toHaveValue('3');
 await stage.hover();
 await page.mouse.wheel(0,-120);
 await expect(picker).toHaveValue('2');
 const caption=page.locator('#cardPreviewCaption');
 await caption.hover();
 await page.mouse.wheel(0,120);
 await expect(picker).toHaveValue('2');
 expect(await page.evaluate(()=>window.wheelReads)).toBe(2);
});

test('Secret Code keypad and result badge fit the preview at phone, tablet and desktop widths',async({page})=>{
 const backend=[];
 await page.route('https://*.supabase.co/**',route=>{backend.push(route.request().url());return route.abort()});
 await page.evaluate(()=>QwizCardSandbox.open({card:{title:'Секретный код',type:'round',
  settings:{arcade_mode:'sequence_memory',secret_challenge:7}}}));
 const picker=page.locator('#cardPlaySteps');
 const screen=page.frameLocator('#cardStudentFrame').locator('#gameContent');
 const choice=screen.locator('[data-secret-choice]');
 const badge=screen.locator('[data-secret-state="result"] .arcade-secret-symbol');
 for(const [width,device] of [[320,'iPhone'],[768,'iPad'],[1440,'Компьютер'],[1440,'iPhone']]){
  await page.setViewportSize({width,height:850});
  await page.getByRole('button',{name:device,exact:true}).click();
  await picker.selectOption('2');
  await expect(screen.locator('[data-secret-state="answer"]')).toBeVisible();
  await expect(choice).toHaveCount(7);
  const fits=await screen.evaluate(el=>{
   const actions=[...el.querySelectorAll('.arcade-secret-actions button')];
   const keys=[...el.querySelectorAll('.arcade-secret-choices button')];
   return el.scrollWidth<=el.clientWidth+1&&actions.length===2&&actions.every(b=>{
    const range=document.createRange();range.selectNodeContents(b);
    return range.getClientRects().length===1&&range.getBoundingClientRect().width<=b.clientWidth-6&&b.offsetHeight>=44;
   })&&keys.every(b=>b.offsetHeight===keys[0].offsetHeight&&b.offsetHeight>=44&&b.offsetWidth===keys[0].offsetWidth);
  });
  expect(fits,device+' at '+width).toBe(true);
  await picker.selectOption('3');
  await expect(screen.locator('[data-secret-state="result"]')).toBeVisible();
  await expect(badge.locator('svg')).toBeVisible();
  expect((await badge.boundingBox()).height).toBeLessThanOrEqual(60);
 }
 await picker.selectOption('2');
 for(let n=0;n<5;n++)await choice.first().click();
 await screen.locator('[data-secret-undo]').click();
 await expect(screen.locator('[data-secret-submit]')).toBeDisabled();
 await choice.first().click();
 await screen.locator('[data-secret-submit]').click();
 await expect(screen.locator('[data-secret-state="result"] .arcade-secret-symbol svg path')).toBeVisible();
 await expect(screen).toContainText('Ваш результат:');
 expect(backend).toEqual([]);
});

test('Round preview requests a fresh server draw, and editor has no legacy order or offset controls',async({page})=>{
 await page.evaluate(()=>{
  state.accountId='teacher';
  state.topics=[{id:'art',name:'Картины русских художников'}];
  state.cards[1].topic_id='art';Object.assign(state.cards[1].settings,{count:1,order:'sequential',offset:197});
  window.roundSampleCalls=[];
  state.db={rpc:async(name,args)=>{
   if(name!=='qwiz_preview_round_sample')return {data:{},error:null};
   const n=window.roundSampleCalls.push(args);
   return {data:{items:[{id:'art-'+n,kind:'image',prompt:'Выборка '+n,options:['А','Б','В','Г'],solution:{correct:0}}]},error:null};
  }};
  renderCards();
 });
 await page.locator('[data-edit-card="1"]').click();
 await expect(page.locator('#cardDialog')).toBeVisible();
 await expect(page.locator('.card-order-explainer')).toContainText('из всей темы');
 await expect(page.locator('#cardOrder,#cardOffset')).toHaveCount(0);
 await page.locator('#cardDialog [data-close="cardDialog"]').first().click();
 for(let i=1;i<=2;i++){
  await page.locator('[data-play-card="1"]').click();
  await expect(page.locator('#cardPlaySteps option')).toHaveCount(4);
  await page.locator('#cardPlaySteps').selectOption('1');
  await expect(page.frameLocator('#cardStudentFrame').locator('.player-prompt h1')).toHaveText('Выборка '+i);
  await page.locator('[data-card-close]').click();
 }
 expect(await page.evaluate(()=>window.roundSampleCalls)).toEqual(Array(2).fill({p_topic:'art',p_modes:[],p_cinema:'',p_count:1}));
});

test('Captain preview fits all device canvases and preserves progress when switching devices',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await page.evaluate(()=>appendCard('duel','captain'));
 const i=await page.evaluate(()=>state.cards.findIndex(x=>x.settings?.arcade_mode==='captain'));
 await page.locator('[data-play-card="'+i+'"]').click();
 await page.locator('#cardPlayNext').click();
 for(const [device,w,h] of [['iPhone',390,844],['iPad',820,1180],['Компьютер',1280,800],['ТВ в аудитории',1280,720]]){
  await page.getByRole('button',{name:device,exact:true}).click();
  const audience=device==='ТВ в аудитории',screen=page.frameLocator(audience?'#cardAudienceFrame':'#cardStudentFrame').locator(audience?'#projectionMain':'#gameContent');
  const shell=screen.locator('[data-arcade-root="captain"]');await expect(shell).toBeVisible();
  const fit=await shell.evaluate(n=>[innerWidth,innerHeight,n.scrollWidth-n.clientWidth]);
  expect(fit.slice(0,2)).toEqual([w,h]);expect(fit[2]).toBeLessThanOrEqual(2);
  if(audience)await expect(screen.locator('[data-arcade-tile]')).toHaveCount(0);
  else await expect(screen.locator('[data-arcade-tile]')).toHaveCount(12);
  if(device==='iPhone')await screen.locator('[data-arcade-tile="0"]').click();
  if(device==='iPad')await expect(screen.locator('[data-arcade-tile="0"]')).toHaveClass(/is-open/);
 }
});

for(const [width,height] of [[320,568],[390,844],[844,390],[768,1024],[1280,800],[1920,1080]]){
 test('Standard preview keeps each screen proportionate at '+width+'×'+height,async({page})=>{
  await page.setViewportSize({width,height});
  await page.evaluate(()=>{
   state.topics=[{id:'plain',name:'Тестовая тема'}];
   state.cards[1].topic_id='plain';
   loadSandboxQuestions=async()=>[{id:'test',kind:'single',prompt:'Какой вариант правильный?',options:['Первый','Второй'],solution:{correct:0}}];
  });
  await page.locator('[data-play-card="1"]').click();
  await expect(page.locator('#cardPlayDialog .card-play-label')).toHaveText('Предпросмотр');
  await expect(page.locator('#cardPlaySteps option').nth(1)).toHaveText('Вопрос 1');
  await page.locator('#cardPlaySteps').selectOption('1');
  for(const [view,w,h] of [['player',390,844],['tablet',820,1180],['desktop',1280,800],['audience',1280,720]]){
   await page.locator('[data-card-view="'+view+'"]').click();
   const id=view==='audience'?'cardAudienceFrame':'cardStudentFrame';
   const frame=page.frameLocator('#'+id);
   await expect(frame.getByText('Какой вариант правильный?',{exact:true})).toBeVisible();
   const m=await page.locator('#'+id).evaluate(node=>{
    const area=document.querySelector('#cardPreviewFit').getBoundingClientRect();
    const frame=node.getBoundingClientRect(), glass=node.parentElement.getBoundingClientRect();
    const controls=document.querySelector('.card-preview-controls');
    const caption=document.querySelector('#cardPreviewCaption').getBoundingClientRect();
    const visible=document.querySelector('#cardPlayDialog').getBoundingClientRect();
    return {
     logical:[node.contentWindow.innerWidth,node.contentWindow.innerHeight],w:frame.width,h:frame.height,
     glassW:glass.width,glassH:glass.height,
     within:frame.left>=area.left-1&&frame.right<=area.right+1&&frame.top>=area.top-1&&frame.bottom<=area.bottom+1,
     caption:caption.bottom<=visible.bottom&&caption.bottom<=innerHeight,
     overflow:controls.scrollWidth-controls.clientWidth
    };
   });
   expect(m.logical).toEqual([w,h]);
   expect(Math.abs(m.w*h/w-m.h)).toBeLessThan(1);
   expect(Math.abs(m.w-m.glassW)).toBeLessThan(1);
   expect(Math.abs(m.h-m.glassH)).toBeLessThan(1);
   expect(m.within&&m.caption).toBe(true);
   expect(m.overflow).toBeLessThanOrEqual(1);
  }
 });
}


test('Real device preview uses the production mini-game and audience pages',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 const outbound=[];page.on('request',r=>{if(r.url().includes('.supabase.co/'))outbound.push(r.url())});
 const student=page.frameLocator('#cardStudentFrame'),tv=page.frameLocator('#cardAudienceFrame');
 for(const mode of ['tug','captain','blitz','sequence_memory']){
  await page.evaluate(async mode=>{await QwizCardSandbox.open({card:{type:'bonus',title:mode,settings:{arcade_mode:mode,arcade_seconds:60,secret_challenge:1}}})},mode);
  await page.locator('#cardPlaySteps').selectOption(mode==='sequence_memory'?'2':'1');
  for(const [label,w,h] of [['iPhone',390,844],['iPad',820,1180],['Компьютер',1280,800],['ТВ в аудитории',1280,720]]){
   await page.getByRole('button',{name:label,exact:true}).click();
   const audience=label==='ТВ в аудитории',frame=audience?tv:student,root=frame.locator(audience?'#projectionMain':'#gameContent');
   const scene=root.locator(mode==='blitz'?'.roulette-game[data-roulette-stage="betting"]':'[data-arcade-root="'+mode+'"]');
   await expect(scene).toBeVisible();
   await expect(page.locator('#cardPlayScreen')).toBeHidden();
   expect(await page.locator(audience?'#cardAudienceFrame':'#cardStudentFrame').evaluate(n=>[n.contentWindow.innerWidth,n.contentWindow.innerHeight])).toEqual([w,h]);
   expect(await scene.evaluate(n=>n.scrollWidth-n.clientWidth)).toBeLessThanOrEqual(2);
   if(audience){await expect(tv.locator('.projection-footer')).toBeHidden();expect(await tv.locator('body').evaluate(n=>n.classList.contains('projection-embedded'))).toBe(false);await expect(root.locator('[data-roulette-pick],[data-secret-choice],[data-arcade-tile]')).toHaveCount(0);}
   await page.screenshot({path:'visual-artifacts/real-preview-'+mode+'-'+w+'x'+h+'.png',animations:'disabled'});
  }
  await page.locator('[data-card-close]').click();
 }
 expect(outbound).toEqual([]);
});


test('Round introduction aligns its actual icon, text and timer on every participant device',async({page})=>{
 await page.setViewportSize({width:1440,height:900});await page.emulateMedia({reducedMotion:'reduce'});
 await page.evaluate(async()=>{await QwizCardSandbox.open({card:{type:'round',title:'Раунд вопросов',icon:'flag',settings:{}},loadQuestions:async()=>[{id:'q',kind:'single',prompt:'Вопрос',options:['А','Б'],solution:{correct:0}}]})});
 const intro=page.frameLocator('#cardStudentFrame').locator('#gameContent>.round-intro');
 for(const label of ['iPhone','iPad','Компьютер']){
  await page.getByRole('button',{name:label,exact:true}).click();await expect(intro).toBeVisible();
  const fit=await intro.evaluate(n=>{const box=n.getBoundingClientRect(),cx=(box.left+box.right)/2;return [...n.querySelectorAll(':scope>.round-intro-symbol,:scope>.eyebrow,:scope>h1,:scope>p,:scope>.round-intro-count')].map(el=>{const r=el.getBoundingClientRect();return Math.abs((r.left+r.right)/2-cx)})});
  expect(fit.length).toBe(5);for(const offset of fit)expect(offset).toBeLessThanOrEqual(2);
 }
});

test('Studio preview renders the new cinema badge on every device',async({page})=>{
 await page.evaluate(()=>{
  state.topics=[{id:'cinema',name:'Кино и мультфильмы'}];
  state.cards[1].topic_id='cinema';
  loadSandboxQuestions=async()=>[{id:'cinema-q',kind:'single',prompt:'Тестовый вопрос',options:['А','Б'],solution:{correct:0}}];
  renderCards();
 });
 const badge='[data-topic-cover="cinema"][data-topic-art="twist"]';
 await expect(page.locator('#roundCards .round-card').nth(1).locator(badge)).toBeVisible();
 await page.locator('[data-play-card="1"]').click();
 for(const device of ['iPhone','iPad','Компьютер','ТВ в аудитории']){
  await page.getByRole('button',{name:device,exact:true}).click();
  const frameId=device==='ТВ в аудитории'?'#cardAudienceFrame':'#cardStudentFrame';
  await expect(page.locator(frameId)).toHaveAttribute('src',/[?&]v=[^&]+/);
  const frame=page.frameLocator(frameId);
  const mark=frame.locator(badge);
  await expect(mark).toBeVisible();
  await expect(frame.getByRole('heading',{name:'Кино и мультфильмы',exact:true})).toBeVisible();
  const bounds=await mark.evaluate(svg=>{const r=svg.getBoundingClientRect();return [r.width,r.height,innerWidth]});
  expect(bounds[0]).toBeGreaterThan(40);
  expect(Math.abs(bounds[0]-bounds[1])).toBeLessThan(1);
  expect(bounds[0]).toBeLessThan(bounds[2]/2);
  expect(await mark.evaluate(svg=>getComputedStyle(svg.parentElement).backgroundColor)).toBe('rgb(112, 64, 219)');
  if(device==='iPhone')await page.locator('#cardPreviewDevice').screenshot({path:'visual-artifacts/topic-cover-studio-phone.png',animations:'disabled'});
 }
});
