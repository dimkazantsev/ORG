import {test,expect} from '@playwright/test';
const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8092';
const embed='https://rutube.ru/play/embed/247f0fddd677ed87863155b513d52786';
for(const [width,height] of [[390,844],[820,1180],[1440,900]])
test('loads only the chosen 10s scene; handles playback, cleanup and viewport '+width,async({page})=>{
 await page.setViewportSize({width,height});
 const requests=[];
 await page.route('https://rutube.ru/**',async route=>{
  requests.push(route.request().url());
  await route.fulfill({contentType:'text/html',body:
   '<script>window.movieEvent=(type,data)=>parent.postMessage(JSON.stringify({type,data}),"*");movieEvent("player:ready");</script>'});
 });
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<link rel=stylesheet href="/next/stage.css"><main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 await page.evaluate(src=>{
  document.querySelector('main').innerHTML=QwizStage.videoMarkup(src+'?t=28&stopTime=38','rich-media');
 },embed);
 expect(requests).toEqual([]);
 await page.getByRole('button',{name:/Смотреть отрывок/}).click();
 const pane=page.getByRole('dialog');
 await expect(pane).toBeVisible();
 const dimensions=await pane.boundingBox();expect(dimensions).toEqual({x:0,y:0,width,height});
 const frame=page.frames().find(f=>f.url().startsWith(embed))||await page.waitForEvent('framenavigated',f=>f.url().startsWith(embed));
 const signal=(type,data)=>frame.evaluate(x=>window.movieEvent(...x),[type,data]);
 const url=new URL(requests[0]);
 expect(url.searchParams.get('t')).toBe('28');expect(url.searchParams.get('stopTime')).toBe('38');
 await signal('player:currentTime',{time:0});
 await expect(page.locator('iframe')).not.toHaveClass(/is-playing/);
 await signal('player:currentTime',{time:28});
 await expect(page.locator('iframe')).toHaveClass(/is-playing/);
 await signal('player:currentTime',{time:37.98});
 await expect(pane).toBeVisible();
 await signal('player:currentTime',{time:38});
 await expect(page.locator('iframe')).toHaveCount(0);
 await expect(page.locator('.rutube-note')).toHaveText('Отрывок просмотрен.');
 await page.getByRole('button',{name:/Повторить/}).click();
 await expect(pane).toBeVisible();
 await page.getByRole('button',{name:'Закрыть отрывок'}).click();
 await expect(page.locator('iframe')).toHaveCount(0);
 expect(requests).toHaveLength(2);
});
test('accepts only valid exact segments on the official embed domain',async({page})=>{
 await page.goto(origin+'/next/question-preview.html');
 await page.setContent('<main></main>');
 await page.addScriptTag({url:origin+'/next/stage.js'});
 const valid=await page.evaluate(src=>['?t=0','?t=12&stopTime=45','?t=20','?t=60&stopTime=70'].map(q=>Boolean(QwizStage.rutubeSegment(src+q))),embed);
 expect(valid).toEqual([false,false,true,true]);
 expect(await page.evaluate(src=>QwizStage.rutubeSegment(src.replace('rutube.ru','rutube.ru.example.com')+'?t=20'),embed)).toBeNull();
});
