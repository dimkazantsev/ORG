import {test,expect} from '@playwright/test';

const base='http://127.0.0.1:8080/next/';
const excerpt=[
 'У лукоморья дуб зелёный;',
 'Златая цепь на дубе том:',
 'И днём и ночью кот учёный',
 'Всё ходит по цепи кругом;',
 'Идёт направо — песнь заводит,',
 'Налево — сказку говорит.'
].join('\n');
const prose=('Старый дом стоял у реки. В комнате было тихо и свежо. На окнах дрожали прозрачные тени. '+
 'У двери лежала незаконченная рукопись, а за раскрытым окном на берегу темнела мокрая от дождя лодка. '+
 'Когда стемнело, в доме зажгли свет, и через пустой сад поплыли длинные жёлтые полосы. '+
 'Никто, кроме хозяина, не знал, почему молодой гость ушёл, так и не попрощавшись.');
const data=(body=excerpt)=>({
 code:'ABCDEF12',room_id:'fixture',title:'Литературный квиз',phase:'question',index:0,total:1,ends_at:new Date(Date.now()+60000).toISOString(),duration:60,
 question:{kind:'single',prompt:'Кто написал этот отрывок?\n\n'+body,options:['Александр Пушкин','Михаил Лермонтов','Василий Жуковский','Фёдор Тютчев']},
 teams:[],players:[],public_stats:{}
});
async function sdk(page,s){
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.fixture='+JSON.stringify(s)+';window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async()=>({data:window.fixture}),channel:()=>({on(){return this},subscribe(){return this}})})};'}));
}
for(const [width,height,body] of [[320,568,prose],[390,844,excerpt],[680,390,prose]]){
 test('A participant can read the entire text and reach all four choices at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height});await sdk(page,data(body));await page.goto(base);
  await page.evaluate(()=>{ctx.room=window.fixture;showScreen('game');renderGame();});
  const text=page.locator('#gameContent .literature-excerpt');
  expect(await text.textContent()).toBe(body);
  await expect(text).toHaveCSS('white-space','pre-line');
  const opts=page.locator('#gameContent .option');
  await expect(opts).toHaveCount(4);
  await opts.last().scrollIntoViewIfNeeded();
  await expect(opts.last()).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
 });
}
for(const [width,height,body] of [[1440,900,excerpt],[1280,720,prose],[390,844,prose]]){
 test('Projection shows the excerpt and answer without overlap at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height});await sdk(page,data(body));await page.goto(base+'presenter.html?room=ABCDEF12');
  const text=page.locator('#projectionMain .literature-excerpt');
  expect(await text.textContent()).toBe(body);
  const opts=page.locator('.projection-public-options .projection-option');
  await expect(opts).toHaveCount(4);
  const start=await text.boundingBox(),end=await opts.first().boundingBox();
  expect(start.y+start.height).toBeLessThanOrEqual(end.y);
  const last=await opts.last().boundingBox();
  if(width>=1000)expect(last.y+last.height).toBeLessThanOrEqual(height+1);
  await page.evaluate(()=>render({...window.fixture,phase:'result',answer:{indices:[0],text:'Александр Пушкин',explanation:'«Руслан и Людмила»',sources:['https://ru.wikisource.org/wiki/Руслан_и_Людмила']}}));
  await expect(page.locator('.projection-answer-text')).toHaveText('Александр Пушкин');
  await expect(page.locator('.projection-answer-explanation')).toContainText('Руслан и Людмила');
  await expect(page.getByRole('link',{name:'Источник'})).toHaveCount(1);
 });
}
