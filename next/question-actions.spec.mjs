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


test('Universal question editor follows selected topic and saves different supported answer structures',async({page})=>{
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto((process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{state.topics=[{id:'flags',name:'Флаги мира'},{id:'history',name:'История'},{id:'music',name:'Музыка'}];updateSelectors();window.saved=[];studio=async(action,data)=>{if(action==='question_save')window.saved.push(data);return action==='questions'?{items:[],total:0}:{id:'test'}};document.querySelector('#bankTopic').value='history'});
 async function open(kind){await page.locator('#newQuestion').click();await expect(page.locator('#editTopic')).toHaveValue('history');await page.locator('#editKind').selectOption('general:'+kind);await page.locator('#editPrompt').fill('Тестовый вопрос');}
 async function save(){await page.locator('#questionSubmit').click();await expect(page.locator('#questionDialog')).toBeHidden();}
 await open('single');await page.locator('#qeAdd').click();for(let i=0;i<5;i++)await page.locator('[data-bank-option]').nth(i).fill('Ответ '+i);await page.locator('[data-qe-correct]').nth(3).check();await save();
 await open('multi');for(let i=0;i<4;i++)await page.locator('[data-bank-option]').nth(i).fill('Ответ '+i);await page.locator('[data-qe-correct]').nth(0).check();await page.locator('[data-qe-correct]').nth(2).check();await save();
 await open('match');for(let i=0;i<3;i++){await page.locator('[data-bank-option]').nth(i).fill('Понятие '+i);await page.locator('[data-qe-pair]').nth(i).fill('Определение '+i)}await save();
 await open('estimate');await page.locator('#qeAnswer').fill('12,5');await page.locator('#qeTolerance').fill('0.5');await save();
 await open('hotspot');await page.locator('#bankMedia').fill('https://example.org/map.png');await page.locator('#qeX').fill('42');await save();
 const saved=await page.evaluate(()=>window.saved);
 expect(saved.map(x=>x.kind)).toEqual(['single','multi','match','estimate','hotspot']);
 expect(saved[0]).toMatchObject({topic_id:'history',solution:{correct:3}});expect(saved[0].options).toHaveLength(5);
 expect(saved[1].solution.correct_indices).toEqual([0,2]);expect(saved[2].options[0]).toBe('Понятие 0=Определение 0');expect(saved[3].solution).toMatchObject({answer:'12.5',tolerance:0.5});expect(saved[4].solution).toMatchObject({x:42,y:50,radius:10});
 await open('single');for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:800});expect(await page.locator('#questionDialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true)}
});

test('Universal tools preserve a draft on mode changes and preview without saving',async({page})=>{
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto((process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{state.topics=[{id:'history',name:'История'}];updateSelectors();window.saved=[];studio=async(action,data)=>{if(action==='question_save')window.saved.push(data);return {items:[],total:0}}});
 await page.locator('#newQuestion').click();
 await page.locator('#editKind').selectOption('general:single');
 await page.locator('#editPrompt').fill('Тестовый вопрос');
 await expect(page.locator('#qePromptCount')).toHaveText('15 / 3000');
 await page.locator('#qeAdd').click();
 await page.locator('[data-bank-option]').nth(4).fill('Пятый вариант');
 await page.locator('[data-qe-correct]').nth(4).check();
 await page.locator('#editKind').selectOption('general:text');
 await page.locator('#qeAnswer').fill('Текстовый ответ');
 await page.locator('#editKind').selectOption('general:single');
 await expect(page.locator('[data-bank-option]').nth(4)).toHaveValue('Пятый вариант');
 await expect(page.locator('[data-qe-correct]').nth(4)).toBeChecked();
 await page.locator('#qeDraftPreview').click();
 await expect(page.locator('#qePreviewDialog')).toBeVisible();
 await expect(page.locator('#qePreviewCanvas')).toContainText('Пятый вариант');
 await expect(page.locator('.qe-preview-choice.correct')).toHaveCount(0);
 await page.locator('#qeReveal').check();
 await expect(page.locator('.qe-preview-choice.correct')).toHaveCount(1);
 await page.locator('[data-qe-device=phone]').click();
 await expect(page.locator('#qePreviewCanvas')).toHaveAttribute('data-device','phone');
 await page.locator('#qePreviewClose').click();
 await expect(page.locator('#questionDialog')).toBeVisible();
 await page.locator('#qeCheckAllMedia').click();
 await expect(page.locator('#qeAllMedia')).toContainText('Нет ссылок');
 expect(await page.evaluate(()=>window.saved.length)).toBe(0);
});
