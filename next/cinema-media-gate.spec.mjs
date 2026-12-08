import {test,expect} from '@playwright/test';
const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8092';
const embed='https://rutube.ru/play/embed/247f0fddd677ed87863155b513d52786?t=28&stopTime=38';
test('ad and seeking do not start clock; actual content emits once; error shows same-question frame',async({page})=>{
 await page.route('https://rutube.ru/**',r=>r.fulfill({contentType:'text/html',body:'<script>window.emit=(type,data)=>parent.postMessage(JSON.stringify({type,data}),"*")</script>'}));
 await page.route('https://example.com/frame.jpg',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="purple"/></svg>'}));
 await page.goto(origin+'/next/question-preview.html');await page.setContent('<main data-cinema-managed="true"></main>');await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(src=>{const root=document.querySelector('main');window.signals=[];root.addEventListener('qwiz-cinema-ready',e=>signals.push(e.detail.mode));root.innerHTML=QwizStage.videoMarkup(src,'rich-media','https://example.com/frame.jpg');QwizStage.hydrateIllustrations(root)},embed);
 const fr=page.frames().find(x=>x.url().startsWith('https://rutube.ru/'))||await page.waitForEvent('framenavigated',x=>x.url().startsWith('https://rutube.ru/'));
 const emit=(type,data)=>fr.evaluate(([t,d])=>window.emit(t,d),[type,data]);
 await emit('player:adStart',{});await emit('player:currentTime',{time:28});await expect.poll(()=>page.evaluate(()=>signals)).toEqual([]);
 await emit('player:adEnd',{});await emit('player:changeState',{state:'playing'});await emit('player:currentTime',{time:28});await emit('player:currentTime',{time:28.5});
 await expect.poll(()=>page.evaluate(()=>signals)).toEqual(['video']);await expect(page.locator('.rutube-countdown')).toHaveText('10');
 await emit('player:error',{});await expect(page.locator('.qwiz-cinema-fallback img')).toBeVisible();await expect(page.locator('iframe')).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>signals)).toEqual(['video','frame']);
});
test('pending clock stays at ten, fallback without a real frame emits skip',async({page})=>{
 await page.goto(origin+'/next/question-preview.html');await page.setContent('<main></main>');await page.addScriptTag({url:origin+'/next/stage.js'});
 const result=await page.evaluate(()=>{const root=document.querySelector('main');const s={phase:'question',duration:30,ends_at:null,cinema_wait_until:new Date().toISOString()};root.innerHTML=QwizStage.clockMarkup(s);const left=QwizStage.updateClock(s,0,root);const n=root.querySelector('#stageTimer').textContent;let mode;root.addEventListener('qwiz-cinema-ready',e=>mode=e.detail.mode);root.insertAdjacentHTML('beforeend',QwizStage.videoMarkup('','rich-media','',true));QwizStage.hydrateIllustrations(root);return {left,n,mode};});expect(result).toEqual({left:10,n:'10',mode:'skip'});
});

test('silent or blocked RUTUBE automatically shows the supplied frame without a retry click',async({page})=>{
 await page.route('https://rutube.ru/**',r=>r.fulfill({contentType:'text/html',body:'<p>Provider unavailable</p>'}));
 await page.route('https://example.com/frame.jpg',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="purple"/></svg>'}));
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<main data-cinema-managed="true"></main>');await page.addScriptTag({url:origin+'/next/stage.js'});await page.clock.install();
 await page.evaluate(src=>{const root=document.querySelector('main');window.signals=[];root.addEventListener('qwiz-cinema-ready',e=>signals.push(e.detail.mode));root.innerHTML=QwizStage.videoMarkup(src,'rich-media','https://example.com/frame.jpg');QwizStage.hydrateIllustrations(root)},embed);
 await expect(page.locator('iframe')).toHaveCount(1);
 await page.clock.fastForward(12001);
 await expect(page.locator('.qwiz-cinema-fallback img')).toBeVisible();
 await expect(page.locator('iframe')).toHaveCount(0);
 await expect.poll(()=>page.evaluate(()=>signals)).toEqual(['frame']);
});
test('missing native video URL switches immediately to the same question frame',async({page})=>{
 await page.route('https://example.com/frame.jpg',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="purple"/></svg>'}));
 await page.goto(origin+'/next/question-preview.html');await page.setContent('<main></main>');await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(()=>{const root=document.querySelector('main');window.signals=[];root.addEventListener('qwiz-cinema-ready',e=>signals.push(e.detail.mode));root.innerHTML=QwizStage.videoMarkup('','rich-media','https://example.com/frame.jpg');QwizStage.hydrateIllustrations(root)});
 await expect(page.locator('.qwiz-cinema-fallback img')).toBeVisible();await expect(page.locator('video')).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>signals)).toEqual(['frame']);
});
test('native media that never starts falls back on the bounded startup timeout',async({page})=>{
 await page.route('https://example.com/frame.jpg',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="purple"/></svg>'}));
 await page.route('https://example.com/never.mp4',r=>r.fulfill({status:200,contentType:'video/mp4',body:''}));
 await page.goto(origin+'/next/question-preview.html');await page.setContent('<main></main>');await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.clock.install();
 await page.evaluate(()=>{const root=document.querySelector('main');window.signals=[];root.addEventListener('qwiz-cinema-ready',e=>signals.push(e.detail.mode));root.innerHTML=QwizStage.videoMarkup('https://example.com/never.mp4','rich-media','https://example.com/frame.jpg');QwizStage.hydrateIllustrations(root)});
 await page.clock.fastForward(12001);
 await expect(page.locator('.qwiz-cinema-fallback img')).toBeVisible();await expect(page.locator('video')).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>signals)).toEqual(['frame']);
});
