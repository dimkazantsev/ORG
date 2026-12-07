import {test,expect} from '@playwright/test';
const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8092';
const paneCover=iframe=>iframe.evaluate(el=>getComputedStyle(el.parentElement,'::after').visibility);
const embed='https://rutube.ru/play/embed/247f0fddd677ed87863155b513d52786';
async function mockPlayer(page,requests){
 await page.route('https://rutube.ru/**',async route=>{
  requests.push(route.request().url());
  await route.fulfill({contentType:'text/html',body:
   '<h1 id="spoiler">Movie title</h1><button type="button">Native play</button><script>window.commands=[];window.addEventListener("message",e=>{const m=JSON.parse(e.data);commands.push(m.type);if(m.type==="player:hideControls")document.getElementById("spoiler").hidden=true});window.movieEvent=(type,data)=>parent.postMessage(JSON.stringify({type,data}),"*");movieEvent("player:ready");</script>'});
 });
}
for(const [width,height] of [[390,844],[820,1180],[1440,900]])
test('inline autoplay, neutral title, exactly one player, cleanup and viewport '+width,async({page})=>{
 await page.setViewportSize({width,height});const requests=[];await mockPlayer(page,requests);await page.clock.install();
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<link rel=stylesheet href="/next/stage.css"><main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(src=>{
  let clicked=false;document.addEventListener('click',e=>{if(e.isTrusted)clicked=true},{capture:true});
  Object.defineProperty(navigator,'userActivation',{configurable:true,get:()=>({hasBeenActive:clicked})});
  const root=document.querySelector('main');
  root.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');
 },embed);
 const iframe=page.locator('main iframe');await expect(iframe).toHaveCount(1);
 await expect(iframe).toHaveAttribute('title','Видеофрагмент задания');
 await expect(iframe).toBeVisible();
 expect(await iframe.evaluate(el=>getComputedStyle(el).pointerEvents)).toBe('none');
 expect(await paneCover(iframe)).toBe('visible');
 const pane=page.locator('.qwiz-rutube');const box=await pane.boundingBox();
 expect(box.width).toBeLessThanOrEqual(width);expect(box.height).toBeGreaterThan(80);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>window.movieEvent(...x),[type,data]);
 await expect.poll(()=>requests.length).toBe(1);
 const url=new URL(requests[0]);
 expect(url.searchParams.get('t')).toBe('28');expect(url.searchParams.has('stopTime')).toBe(false);
 expect(url.searchParams.get('autoplay')).toBe('true');expect(url.searchParams.get('autostartmute')).toBe('false');
 await page.evaluate(()=>{const root=document.querySelector('main');QwizStage.hydrateRutube(root);QwizStage.hydrateRutube(root);});
 await signal('player:ready',{});
 await expect.poll(()=>frame.evaluate(()=>window.commands.includes('player:hideControls'))).toBe(true);
 await expect(frame.locator('#spoiler')).toBeHidden();
 await signal('player:changeState',{state:'seeking'});
 await signal('player:currentTime',{time:0});
 await signal('player:changeState',{state:'seeked'});
 await signal('player:currentTime',{time:28});
 await expect(pane).toHaveAttribute('data-playback','waiting');
 await signal('player:changeState',{state:'advert'});
 await signal('player:currentTime',{time:28.5});
 await expect(pane.getByRole('status')).toHaveText(/Реклама RUTUBE/);
 expect(await iframe.evaluate(el=>getComputedStyle(el).pointerEvents)).not.toBe('none');
 expect(await paneCover(iframe)).toBe('hidden');
 await expect(iframe).toBeVisible();
 await signal('player:volumeChange',{muted:true,volume:1});
 await signal('player:changeState',{state:'playing'});
 await signal('player:currentTime',{time:28});await signal('player:currentTime',{time:28.25});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await expect.poll(()=>frame.evaluate(()=>commands.filter(x=>x==='player:unMute'))).toEqual(['player:unMute']);
 await expect.poll(()=>frame.evaluate(()=>window.commands.includes('player:hideControls'))).toBe(true);
 await expect(pane.getByRole('button',{name:'Включить звук'})).toHaveCount(0);
 await expect(frame.locator('#spoiler')).not.toBeVisible();
 await expect.poll(()=>paneCover(iframe)).toBe('visible');
 const mask=await iframe.evaluate(el=>({height:parseFloat(getComputedStyle(el.parentElement,'::after').height),width:el.getBoundingClientRect().width}));
 expect(mask.height).toBeCloseTo(Math.max(22,Math.min(44,mask.width*.065)),0);
 if(width===390)expect(mask.height).toBeLessThan(30);
 await page.clock.runFor(9980);await signal('player:currentTime',{time:37.98});await expect(iframe).toBeVisible();
 await page.clock.runFor(20);await signal('player:currentTime',{time:38});
 await expect(iframe).toHaveCount(0);
 await expect(pane.getByRole('status')).toHaveText('Отрывок закончился.');
 expect(requests).toHaveLength(1);
});
test('accepts only valid exact segments on the official embed domain',async({page})=>{
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 const valid=await page.evaluate(src=>['?t=0','?t=12&stopTime=45','?t=20','?t=60&stopTime=70'].map(q=>Boolean(QwizStage.rutubeSegment(src+q))),embed);
 expect(valid).toEqual([false,false,true,true]);
 expect(await page.evaluate(src=>QwizStage.rutubeSegment(src.replace('rutube.ru','rutube.ru.example.com')+'?t=20'),embed)).toBeNull();
});
test('student keeps the clip when the room timer reveals results during a RUTUBE ad',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.addInitScript(()=>{Object.defineProperty(navigator,'userActivation',{get:()=>({hasBeenActive:false})});});
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 await page.goto(origin+'/next/');
 await page.clock.install();
 await page.evaluate(src=>{
  ctx.mode='game';
  ctx.room={phase:'question',code:'A0000001',room_id:'test',index:0,total:2,ends_at:new Date(Date.now()+30000).toISOString(),
   teams:[],question:{kind:'video',prompt:'Из какого фильма отрывок?',options:['А','Б','В','Г'],media_url:src+'?t=28&stopTime=38'}};
  renderGame();
 },embed);
 await expect(page.locator('.qwiz-rutube iframe')).toHaveCount(1);
 await expect.poll(()=>requests.length).toBe(1);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 expect(new URL(requests[0]).searchParams.get('autostartmute')).toBe('false');
 expect(await page.evaluate(()=>navigator.userActivation.hasBeenActive)).toBe(false);
 await frame.evaluate(()=>{movieEvent('player:volumeChange',{muted:true,volume:1});movieEvent('player:playStart',{});movieEvent('player:currentTime',{time:28.1})});
 await expect.poll(()=>frame.evaluate(()=>commands.filter(x=>x==='player:unMute'))).toEqual(['player:unMute']);
 await frame.evaluate(()=>movieEvent('player:volumeChange',{muted:false,volume:1}));
 await expect(page.locator('.qwiz-rutube')).toHaveAttribute('data-audio','audible');
 await page.evaluate(()=>{ctx.room.has_answer=true;renderGame()});
 await expect(page.locator('.qwiz-rutube iframe')).toHaveCount(1);
 await expect(page.locator('.player-answer-confirmation')).toHaveText('Ответ принят.');
 expect(requests).toHaveLength(1);
 const signal=(type,data)=>frame.evaluate(x=>movieEvent(...x),[type,data]);
 await signal('player:rollState',{state:'play'});
 await expect(page.locator('.qwiz-rutube')).toHaveAttribute('data-playback','ad');
 await page.evaluate(()=>{ctx.room.phase='result';ctx.room.answer={text:'А'};renderGame()});
 await expect(page.locator('.qwiz-rutube iframe')).toHaveCount(1);
 await expect(page.locator('.player-answer')).toHaveCount(0);
 await page.clock.fastForward(15000);
 await signal('player:rollState',{state:'complete'});
 await signal('player:playStart',{});
 await signal('player:currentTime',{time:28.1});
 const count=page.locator('.rutube-countdown');
 await expect(count).toHaveText('10');
 for(let i=1;i<=9;i++){
  await page.clock.runFor(1000);
  await signal('player:currentTime',{time:28.1+i});
  await expect(count).toHaveText(String(10-i));
 }
 await expect(page.locator('.player-answer')).toHaveCount(0);
 await page.clock.runFor(1000);
 await signal('player:currentTime',{time:38.1});
 await expect(page.locator('.qwiz-rutube iframe')).toHaveCount(0);
 await expect(page.locator('.player-answer')).toContainText('А');
 expect(requests).toHaveLength(1);
});

test('keeps the spoiler covered and reconnects only on demand after a provider error',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(src=>{const el=document.querySelector('main');el.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');QwizStage.hydrateRutube(el)},embed);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 await frame.evaluate(()=>movieEvent('player:error',{code:'403'}));
 await expect(page.getByRole('status').last()).toHaveText('RUTUBE не смог воспроизвести этот отрывок.');
 await expect(page.locator('main iframe')).toBeVisible();
 await page.getByRole('button',{name:'Повторить подключение'}).click();
 await expect(page.locator('main iframe')).toHaveCount(1);
 await expect.poll(()=>requests.length).toBe(2);
});

test('automatically retries once, then counts media time instead of network stalls',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<link rel=stylesheet href="/next/stage.css"><main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.clock.install();
 await page.evaluate(src=>{const el=document.querySelector('main');el.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');QwizStage.hydrateRutube(el)},embed);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>movieEvent(...x),[type,data]);
 const pane=page.locator('.qwiz-rutube');
 await signal('player:ready',{});
 await expect.poll(()=>frame.evaluate(()=>commands.includes('player:hideControls'))).toBe(true);
 await page.clock.fastForward(5201);
 await expect.poll(()=>frame.evaluate(()=>commands.filter(x=>x==='player:mute'||x==='player:play'))).toEqual(['player:mute','player:play']);
 await signal('player:currentTime',{time:28});
 await expect(pane).toHaveAttribute('data-playback','waiting');
 await signal('player:currentTime',{time:28.25});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await page.clock.runFor(4750);
 await signal('player:currentTime',{time:33});
 await signal('player:changeState',{state:'buffering'});
 await page.clock.fastForward(12000);
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await signal('player:changeState',{state:'playing'});
 await signal('player:currentTime',{time:33});
 await page.clock.runFor(5240);await signal('player:currentTime',{time:38.24});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await page.clock.runFor(10);await signal('player:currentTime',{time:38.25});
 await expect(pane).toHaveAttribute('data-playback','ended');
 await expect(pane.locator('iframe')).toHaveCount(0);
 expect(requests).toHaveLength(1);
});

test('ignores speculative advert states, waits through confirmed midroll and resumes the remaining scene',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<link rel=stylesheet href="/next/stage.css"><main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.clock.install();
 await page.evaluate(src=>{const el=document.querySelector('main');el.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');QwizStage.hydrateRutube(el)},embed);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>movieEvent(...x),[type,data]);
 const pane=page.locator('.qwiz-rutube');
 await signal('player:ready',{});
 await signal('player:changeState',{state:'playing'});
 await signal('player:currentTime',{time:28});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await signal('player:changeState',{state:'advert'});
 await page.clock.runFor(6500);await signal('player:currentTime',{time:34.5});
 await page.clock.runFor(120);
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await signal('player:rollState',{state:'play'});
 await signal('player:adStart',{});
 await expect(pane).toHaveAttribute('data-playback','ad');
 await page.clock.fastForward(15000);
 await expect(pane).toHaveAttribute('data-playback','ad');
 await expect(pane.locator('iframe')).toHaveCount(1);
 await signal('player:rollState',{state:'complete'});
 await signal('player:adEnd',{});
 await signal('player:changeState',{state:'playing'});
 await signal('player:currentTime',{time:35});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await expect(pane.locator('iframe')).toHaveCount(1);
 await signal('player:currentTime',{time:38});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await page.clock.runFor(3500);await signal('player:currentTime',{time:38.5});
 await expect(pane).toHaveAttribute('data-playback','ended');
 expect(requests).toHaveLength(1);
});

test('the normal cinema preview click enables audio in the inline preview without a second click',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'
 }));
 await page.goto(origin+'/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(src=>{
  const q={id:'rutube-test',topic_id:'cine',kind:'video',prompt:'Как называется фильм?',options:['Первый','Второй'],solution:{cinema:true,media_url:src+'?t=28&stopTime=38'},difficulty:2};
  state.topics=[{id:'cine',name:'Стоп-кадр: кино и мультфильмы'}];updateSelectors();$('bankTopic').value='cine';configureBankModes();
  studio=async()=>({total:1,items:[q]});
  return loadQuestions();
 },embed);
 await page.locator('[data-preview-question="rutube-test"]').click();
 const dialog=page.locator('#cinemaBankPreview');
 await expect(dialog).toBeVisible();
 await expect(dialog.locator('iframe')).toHaveAttribute('allow',/autoplay/);
 const preview=dialog.frameLocator('iframe');
 await expect(preview.locator('#previewPrompt')).toHaveText('Как называется фильм?');
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 await frame.evaluate(()=>{movieEvent('player:ready',{});movieEvent('player:volumeChange',{muted:true,volume:1});movieEvent('player:changeState',{state:'playing'});movieEvent('player:currentTime',{time:28.2})});
 await expect.poll(()=>frame.evaluate(()=>commands.filter(x=>x==='player:unMute'))).toEqual(['player:unMute']);
 expect(requests).toHaveLength(1);
 await preview.locator('#previewClose').click();
 await expect(dialog).toBeHidden();
 await expect(dialog.locator('iframe')).toHaveCount(0);
});

test('gives ten seconds from the first displayed scene frame, never from preroll or the URL timestamp',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.clock.install();
 await page.evaluate(src=>{const el=document.querySelector('main');el.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');QwizStage.hydrateRutube(el)},embed);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>movieEvent(...x),[type,data]);
 const pane=page.locator('.qwiz-rutube');
 await signal('player:rollState',{state:'play'});
 await signal('player:playStart',{});
 await signal('player:currentTime',{time:36});
 await page.clock.fastForward(16000);
 await expect(pane).toHaveAttribute('data-playback','ad');
 await signal('player:rollState',{state:'complete'});
 await signal('player:changeState',{state:'playing'});
 await signal('player:currentTime',{time:32.5});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await signal('player:currentTime',{time:38});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await signal('player:currentTime',{time:42.49});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 // A media timestamp alone must not end a clip that was visible for under ten seconds.
 await signal('player:currentTime',{time:42.5});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await page.clock.runFor(10000);
 await signal('player:currentTime',{time:42.51});
 await expect(pane).toHaveAttribute('data-playback','ended');
 expect(requests).toHaveLength(1);
});

test('the classroom projector keeps one iframe through results but obeys the next question immediately',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.goto(origin+'/next/presenter.html');
 await page.clock.install();
 await page.evaluate(src=>{
  window.testRoom={phase:'question',code:'AB000001',index:0,total:2,ends_at:new Date(Date.now()+15000).toISOString(),teams:[],
    question:{kind:'video',prompt:'Первый вопрос',options:['А','Б','В','Г'],media_url:src+'?t=28&stopTime=38'}};
  render(window.testRoom);
 },embed);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>movieEvent(...x),[type,data]);
 await signal('player:playStart',{});
 await signal('player:currentTime',{time:28});
 const pane=page.locator('#projectionMain .qwiz-rutube');
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await page.evaluate(()=>{
  render({...window.testRoom,phase:'result',answer:{text:'Спойлер'}});
 });
 await expect(pane.locator('iframe')).toHaveCount(1);
 await page.evaluate(()=>{
  render({...window.testRoom,index:1,question:{kind:'single',prompt:'Следующий вопрос',options:['А','Б']}});
 });
 await expect(pane.locator('iframe')).toHaveCount(0);
 await expect(page.getByText('Следующий вопрос',{exact:true})).toBeVisible();
 expect(requests).toHaveLength(1);
});

for(const [width,height] of [[320,568],[390,844],[472,857],[680,390]])
test(`mobile video keeps 16:9 during a RUTUBE ad at ${width}×${height}`,async({page})=>{
 await page.setViewportSize({width,height});
 await mockPlayer(page,[]);
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto(origin+'/next/');
 await page.evaluate(src=>{
  showScreen('game');
  ctx.room={phase:'question',code:'A0000001',room_id:'test',index:0,total:2,ends_at:new Date(Date.now()+30000).toISOString(),
   teams:[],question:{kind:'video',prompt:'Из какого фильма этот отрывок?',options:['Война и мир','Сталкер','Калина красная','Человек с бульвара Капуцинов'],media_url:src+'?t=28&stopTime=38'}};
  renderGame();
 },embed);
 await expect(page.locator('html')).toHaveClass(/player-compact/);
 const iframe=page.locator('.rutube-screen iframe');
 await expect(iframe).toBeVisible();
 const before=await iframe.boundingBox();
 const frame=page.frameLocator('.rutube-screen iframe');
 await frame.locator('body').evaluate(()=>movieEvent('player:rollState',{state:'play'}));
 await expect(page.locator('.rutube-feedback')).toBeVisible();
 const ad=await iframe.boundingBox(),status=await page.locator('.rutube-feedback').boundingBox();
 expect(Math.abs(ad.width/ad.height-16/9)).toBeLessThan(0.015);
 expect(ad.height).toBeGreaterThan(125);
 expect(ad.height).toBe(before.height);
 expect(status.y).toBeGreaterThanOrEqual(ad.y+ad.height-1);
 expect(ad.x+ad.width).toBeLessThanOrEqual(width);
 await expect(page.locator('#gameContent .option')).toHaveCount(4);
 const last=page.locator('#gameContent .option').last();
 await last.scrollIntoViewIfNeeded();
 await expect(last).toBeInViewport();
});

test('iOS allows a real tap on the embedded player and starts muted',async({page})=>{
 await page.addInitScript(()=>{Object.defineProperty(navigator,'userAgent',{get:()=> 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1'})});
 const requests=[];await mockPlayer(page,requests);
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<link rel=stylesheet href="/next/stage.css"><main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(src=>{const root=document.querySelector('main');root.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');QwizStage.hydrateRutube(root)},embed);
 const iframe=page.locator('main iframe');
 await expect(iframe).toHaveCount(1);
 await expect.poll(()=>requests.length).toBe(1);
 expect(new URL(requests[0]).searchParams.get('autostartmute')).toBe('true');
 expect(await iframe.evaluate(el=>getComputedStyle(el).pointerEvents)).toBe('auto');
 await expect(page.locator('.qwiz-rutube')).toHaveAttribute('data-touch-media','true');
});


test('cinema stall recovers in the same iframe, then exposes a usable retry',async({page})=>{
 const requests=[];await mockPlayer(page,requests);
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<link rel=stylesheet href="/next/stage.css"><main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});await page.clock.install();
 await page.evaluate(src=>{const root=document.querySelector('main');root.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','projection-video');QwizStage.hydrateRutube(root)},embed);
 const pane=page.locator('.qwiz-rutube');
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>movieEvent(...x),[type,data]);
 await signal('player:playStart',{});await signal('player:currentTime',{time:28});
 await expect(pane).toHaveAttribute('data-playback','quiz');
 await page.clock.runFor(16001);
 await expect(pane).toHaveAttribute('data-manual-media','true');
 await expect(pane.getByRole('status')).toHaveText(/Восстанавливаем/);
 expect(requests).toHaveLength(1);
 await expect.poll(()=>frame.evaluate(()=>commands.includes('player:play'))).toBe(true);
 await page.clock.runFor(6001);
 await expect(pane).toHaveAttribute('data-cinema-error','true');
 await expect(pane.locator('iframe')).toHaveCSS('pointer-events','auto');
 await pane.getByRole('button',{name:'Повторить подключение'}).click();
 await expect.poll(()=>requests.length).toBe(2);
 await expect(pane.locator('iframe')).toHaveCount(1);
});

test('cinema resumes from advancing timestamps without a second playing notification',async({page})=>{
 await mockPlayer(page,[]);
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(src=>{const root=document.querySelector('main');root.innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');QwizStage.hydrateRutube(root)},embed);
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>movieEvent(...x),[type,data]);
 await signal('player:changeState',{state:'paused'});
 await signal('player:currentTime',{time:28});await signal('player:currentTime',{time:28.5});
 await expect(page.locator('.qwiz-rutube')).toHaveAttribute('data-playback','quiz');
});

test('native cinema prefers MP4, autoplays muted inline and keeps real controls',async({page})=>{
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.route('https://dimkazantsev.github.io/ORG/next/media/cinema/**',r=>r.abort());
 await page.evaluate(()=>{const root=document.querySelector('main');root.innerHTML=QwizStage.videoMarkup('https://dimkazantsev.github.io/ORG/next/media/cinema/clip-03.webm','rich-media');QwizStage.hydrateIllustrations(root)});
 const v=page.locator('main video');
 for(const attr of ['autoplay','muted','playsinline','controls'])await expect(v).toHaveAttribute(attr,'');
 await expect(v.locator('source').first()).toHaveAttribute('type','video/mp4');
 await expect(v.locator('source').last()).toHaveAttribute('type','video/webm');
 expect(await v.evaluate(el=>el.muted&&el.playsInline)).toBe(true);
});
