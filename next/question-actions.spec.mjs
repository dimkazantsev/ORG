import {test,expect} from '@playwright/test';

test('Bank controls stay in one row with long titles, on phones and desktop',async({page})=>{
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto((process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{
  const topic='cinema';
  state.topics=[{id:topic,name:'Стоп-кадр: кино и мультфильмы'}];
  state.questions=[
   {id:'long',topic_id:topic,kind:'single',prompt:'В каком из этих фильмов персонаж впервые появляется в необычном костюме? '.repeat(8),solution:{cinema:true}},
   {id:'short',topic_id:topic,kind:'single',prompt:'Назовите фильм.',solution:{cinema:true}},
   {id:'draft',topic_id:topic,kind:'single',prompt:'Длинноесловобезпробелов'.repeat(8),solution:{}},
   {id:'geo',topic_id:topic,kind:'single',prompt:'Назовите регион.',solution:{geo_mode:'capital'}},
   {id:'painting',topic_id:topic,kind:'image',prompt:'Назовите картину.',solution:{},tags:['paintings:20261206','paintings:published']},
   {id:'music',topic_id:topic,kind:'audio',prompt:'Назовите исполнителя.',solution:{},tags:['music:20261206']},
   {id:'anthem',topic_id:topic,kind:'audio',prompt:'Гимн какого государства?',solution:{},tags:['anthem:published']},
   {id:'portrait',topic_id:topic,kind:'portrait',prompt:'Кто изображён?',solution:{},tags:['portraits:published']},
   {id:'landmark',topic_id:topic,kind:'image',prompt:'Где это находится?',solution:{},tags:['landmarks:20261206']},
   ...['boolean','multi','match','order','text','number','video','flag','map','date','estimate','sequence','hotspot','puzzle','riddle','auction','blitz','poll'].map(kind=>({id:kind,topic_id:topic,kind,prompt:'Новый вопрос',solution:{}}))
  ].map(q=>({difficulty:2,tags:[],...q}));
  document.querySelector('#bankPage').hidden=false;
  renderQuestions();
 });
 await expect(page.locator('.question-actions')).toHaveCount(27);
 for(const width of [320,390,561,801,1440]){
  await page.setViewportSize({width,height:900});
  const groups=await page.locator('.question-actions').evaluateAll(nodes=>nodes.map(n=>{
   const row=n.closest('.question-row'),card=row.getBoundingClientRect(),style=getComputedStyle(row);
   const buttons=Array.from(n.querySelectorAll('button'),b=>b.getBoundingClientRect());
   return {labelsText:[...row.querySelectorAll('button,a,[role=button],input')].map(a=>a.textContent.trim()),aligned:buttons.every(b=>Math.abs(b.top-buttons[0].top)<1),
    fits:buttons.every(b=>b.height>=43.9&&b.left>=card.left+parseFloat(style.paddingLeft)-1&&b.right<=Math.min(innerWidth,card.right-parseFloat(style.paddingRight)+1)),
    noOverlap:buttons.every((b,i)=>!i||buttons[i-1].right<=b.left),
    labels:Array.from(n.querySelectorAll('button'),b=>getComputedStyle(b).whiteSpace)};
  }));
  expect(groups.every(g=>JSON.stringify(g.labelsText)===JSON.stringify(['Предпросмотр','Изменить']))).toBe(true);
  expect(groups.every(g=>g.aligned&&g.fits&&g.noOverlap&&g.labels.every(v=>v==='nowrap')),'width '+width+': '+JSON.stringify(groups)).toBe(true);
 }
});

test('Both controls work, and editing an imported audio question keeps its kind and source',async({page})=>{
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 await page.goto((process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 const audio={id:'anthem',topic_id:'anthems',kind:'audio',prompt:'Чей гимн звучит?',options:['Чили','Куба','Перу','Канада'],difficulty:2,explanation:'Источник',
  solution:{correct:0,media_url:'https://audio.example/anthem.mp3',anthem_iso:'cl',source_urls:['https://archive.example/record']},tags:['anthem:published']};
 await page.evaluate(q=>{
  state.topics=[{id:'anthems',name:'Гимны государств — членов ООН'}];updateSelectors();
  window.calls=[];studio=async(action,data)=>{window.calls.push([action,data]);return action==='questions'?{items:[q],total:1}:{id:q.id}};
  return loadQuestions();
 },audio);
 const popupEvent=page.waitForEvent('popup');
 await page.getByRole('button',{name:'Предпросмотр',exact:true}).click();
 const popup=await popupEvent;
 await expect(popup.locator('#previewPrompt')).toHaveText(audio.prompt);
 await popup.close();
 await page.getByRole('button',{name:'Изменить',exact:true}).click();
 await expect(page.getByText('Редактирование вопроса')).toBeVisible();
 await expect(page.locator('#editPublish')).toBeHidden();
 await expect(page.locator('#bankMedia')).toHaveValue(audio.solution.media_url);
 await page.locator('#editPrompt').fill('Гимн какого государства звучит?');
 await page.locator('[data-bank-option]').nth(1).fill('Бразилия');
 await page.locator('#questionSubmit').click();
 await expect(page.locator('#questionDialog')).toBeHidden();
 const saved=await page.evaluate(()=>window.calls.find(([action])=>action==='question_save')[1]);
 expect(saved).toMatchObject({id:audio.id,kind:audio.kind,topic_id:audio.topic_id,solution:audio.solution,
  prompt:'Гимн какого государства звучит?',options:['Чили','Бразилия','Перу','Канада']});
});

test('New questions use the same two actions and flags can be published from the editor',async({page})=>{
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 await page.goto((process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{
  state.topics=[{id:'flags',name:'Флаги мира'}];updateSelectors();
  window.calls=[];let saved;
  studio=async(action,data)=>{
   window.calls.push([action,data]);
   if(action==='questions')return {items:saved?[saved]:[],total:Number(!!saved)};
   if(action==='question_save')saved={...data,id:'new-flag',tags:[]};
   if(action==='flag_publish')saved.tags=['fw:published'];
   return {id:'new-flag'};
  };
 });
 await page.locator('#newQuestion').click();
 await page.locator('#editPrompt').fill('Какой стране принадлежит флаг?');
 for(const [i,name] of ['Перу','Чили','Мексика','Панама'].entries())await page.locator('[data-option]').nth(i).fill(name);
 await page.locator('#questionMediaUrl').fill('https://example.org/pe.svg');
 await page.locator('#editPublish').check();
 await page.locator('#questionSubmit').click();
 await expect(page.locator('#questionDialog')).toBeHidden();
 await expect(page.locator('#bankItems .question-row button')).toHaveText(['Предпросмотр','Изменить']);
 expect(await page.evaluate(()=>window.calls.filter(([name])=>name==='flag_publish'))).toEqual([['flag_publish',{id:'new-flag'}]]);
});

test('Question preview contains long content and video without clipping on small screens',async({page})=>{
 const base=(process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/';
 await page.goto(base+'question-preview.html');
 const long='СверхдлиннаяПодпись'.repeat(16);
 for(const [width,height] of [[320,568],[390,844],[844,390],[768,1024],[1920,1080]]){
  await page.setViewportSize({width,height});
  await page.locator('#previewPrompt').evaluate((node,text)=>{
   node.textContent=text;
   document.querySelector('#previewChoices').innerHTML='<div class="preview-choice"><b class="preview-letter">А</b><span></span></div>';
   document.querySelector('.preview-choice span').textContent=text;
   document.querySelector('#previewMedia').innerHTML='<video controls playsinline aria-label="Фрагмент к вопросу"></video>';
  },long);
  const view=await page.locator('#previewMedia video').evaluate(video=>{
   const r=video.getBoundingClientRect(),box=video.parentElement.getBoundingClientRect();
   return {contain:getComputedStyle(video).objectFit, width:r.width,inside:r.left>=box.left&&r.right<=box.right+.5,overflow:document.documentElement.scrollWidth-innerWidth};
  });
  expect(view.contain).toBe('contain');
  expect(view.width).toBeGreaterThan(150);
  expect(view.inside).toBe(true);
  expect(view.overflow).toBe(0);
  await expect(page.locator('.brand-preview small')).toHaveText('Предпросмотр');
 }
});
