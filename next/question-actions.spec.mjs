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
   {id:'geo',topic_id:topic,kind:'single',prompt:'Назовите регион.',solution:{geo_mode:'capital'}}
  ].map(q=>({...q,difficulty:2,tags:[]}));
  document.querySelector('#bankPage').hidden=false;
  renderQuestions();
 });
 await expect(page.locator('.question-actions')).toHaveCount(4);
 for(const width of [320,390,561,801,1440]){
  await page.setViewportSize({width,height:900});
  const groups=await page.locator('.question-actions').evaluateAll(nodes=>nodes.map(n=>{
   const row=n.closest('.question-row'),card=row.getBoundingClientRect(),style=getComputedStyle(row);
   const buttons=Array.from(n.querySelectorAll('button'),b=>b.getBoundingClientRect());
   return {run:buttons.length,aligned:buttons.every(b=>Math.abs(b.top-buttons[0].top)<1),
    fits:buttons.every(b=>b.height>=43.9&&b.left>=card.left+parseFloat(style.paddingLeft)-1&&b.right<=Math.min(innerWidth,card.right-parseFloat(style.paddingRight)+1)),
    noOverlap:buttons.every((b,i)=>!i||buttons[i-1].right<=b.left),
    labels:Array.from(n.querySelectorAll('button'),b=>getComputedStyle(b).whiteSpace)};
  }));
  expect(groups.map(g=>g.run)).toEqual([2,2,3,1]);
  expect(groups.every(g=>g.aligned&&g.fits&&g.noOverlap&&g.labels.every(v=>v==='nowrap')),'width '+width+': '+JSON.stringify(groups)).toBe(true);
 }
});
