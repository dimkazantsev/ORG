import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const base=(process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/';
test('A cinema question plays a short clip in bank preview and saves in its own format',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 await page.goto(base+'workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(()=>{
  window.cinemaCalls=[];
  const q={id:'c1',topic_id:'cine',kind:'video',prompt:'Как называется мультфильм?',options:['Каток','Почта','Винтик','Сигнал'],
   solution:{correct:0,cinema:true,media_url:'https://dimkazantsev.github.io/ORG/next/media/cinema/clip-03.webm',source_urls:['https://commons.wikimedia.org/wiki/Category:Sovkino_animated_films']},
   difficulty:2,explanation:'Архивный фрагмент'};
  state.topics=[{id:'cine',name:'Стоп-кадр: кино и мультфильмы'}];updateSelectors();$('bankTopic').value='cine';configureBankModes();
  studio=async(action,input)=>{window.cinemaCalls.push([action,input]);return action==='questions'?{total:1,items:[q]}:{id:'c1'};};
  return loadQuestions();
 });
 await expect(page.locator('#bankHeading')).toHaveText('Стоп-кадр: кино и мультфильмы');
 await expect(page.locator('#bankItems')).toContainText('Кинофрагмент');
 const media=readFileSync(new URL('./media/cinema/clip-03.webm',import.meta.url));
 await page.context().route('https://dimkazantsev.github.io/ORG/next/media/cinema/clip-03.webm',r=>{
  const range=r.request().headers().range?.match(/^bytes=(\d+)-/);
  const offset=range?Number(range[1]):0,body=media.subarray(offset);
  return r.fulfill({status:range?206:200,body,contentType:'video/webm',headers:{'accept-ranges':'bytes','content-length':String(body.length),
   ...(range?{'content-range':'bytes '+offset+'-'+(media.length-1)+'/'+media.length}:{})}});
 });
 const opened=page.waitForEvent('popup');
 await page.locator('[data-preview-question="c1"]').click();
 const popup=await opened;
 await expect(popup.locator('#previewMode')).toHaveText('Стоп-кадр');
 await expect(popup.locator('video')).toBeVisible();
 await popup.locator('video').evaluate(v=>{v.muted=true;v.load();void v.play().catch(()=>{});});
 await expect.poll(()=>popup.locator('video').evaluate(v=>({duration:v.duration,error:v.error?.message||null}))).toEqual({duration:5,error:null});
 await popup.close();
 await page.locator('[data-edit-question="c1"]').click();
 await expect(page.locator('#editKind')).toHaveValue('cinema');
 await expect(page.locator('#cinemaClip')).toHaveValue(/clip-03\.webm$/);
 await page.locator('[data-cinema-option]').nth(3).fill('Зимний праздник');
 await page.locator('#questionForm button[type=submit]').click();
 await expect(page.locator('#questionDialog')).toBeHidden();
 const sent=await page.evaluate(()=>window.cinemaCalls.find(x=>x[0]==='question_save')[1]);
 expect(sent).toMatchObject({kind:'video',topic_id:'cine',solution:{correct:0,cinema:true}});
 expect(sent.options[3]).toBe('Зимний праздник');
});

for(const imageFile of ['frame-13.jpg','altai-shukshin-house.jpg','altai-food-illustration.jpg','orda.jpg','c100-ivan-grozny.jpg','c100-rybka.jpg','c100-shirli-myrli.jpg','c100-khitrovka-znak-chetyryekh.jpg','c100-an-2567.jpg','c100-sov-letyat-zhuravli.jpg'])
test('Image  '+imageFile+' loads on demand in the student device preview',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 const mediaBase='https://dimkazantsev.github.io/ORG/next/media/cinema/';
 const frames=[];
 await page.context().route(mediaBase+imageFile,route=>route.fulfill({
  contentType:'image/jpeg',body:readFileSync(new URL('./media/cinema/'+imageFile,import.meta.url))
 }));
 page.on('request',r=>{if(r.url().startsWith(mediaBase))frames.push(r.url())});
 await page.goto(base+'workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(url=>{
  const card={title:'Стоп-кадр',type:'round',settings:{}};
  const loadQuestions=async()=>[{
   id:'archive-frame',kind:'single',prompt:'Узнаёте кадр?',options:['А','Б','В','Г'],
   solution:{correct:0,cinema:true,illustration_url:url}
  }];
  void QwizCardSandbox.open({card,loadQuestions});
 },mediaBase+imageFile);
 await expect(page.locator('#cardPlaySteps option')).toHaveCount(4);
 expect(frames).toEqual([]);
 await page.locator('#cardPlaySteps').selectOption('1');
 const student=page.frameLocator('#cardStudentFrame');
 await expect(student.locator('.player-prompt h1')).toHaveText('Узнаёте кадр?');
 const still=student.locator('img[src$="/'+imageFile+'"]');
 await expect(still).toBeVisible();
 await expect.poll(()=>still.evaluate(img=>img.complete&&img.naturalWidth)).toBeGreaterThan(160);
 expect(frames).toEqual([mediaBase+imageFile]);
});
