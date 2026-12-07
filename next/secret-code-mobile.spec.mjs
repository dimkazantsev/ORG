import {test,expect} from '@playwright/test';
const URL='http://127.0.0.1:8080/next/arcade-qa-fixture.html';
for(const [width,height] of [[320,480],[390,844],[568,320],[768,1024],[1440,850]]){
 test('Secret Code keeps compact and reachable answer controls at '+width+'×'+height,async({page})=>{
  await page.setViewportSize({width,height});
  await page.goto(URL);
  await page.evaluate(()=>{window.setFixturePlayer();window.mountExample('sequence_memory',false,true);});
  await expect(page.locator('[data-secret-choice]')).toHaveCount(8);
  await expect(page.locator('[data-secret-stage]')).toBeVisible();
  const dimensions=await page.evaluate(()=>{
   const panel=document.querySelector('#gameContent'),scene=document.querySelector('.arcade-scene'),
    symbol=document.querySelector('[data-secret-symbol]'),r=scene.getBoundingClientRect();
   const grid=document.querySelector('.arcade-secret-choices'),g=grid.getBoundingClientRect();
   const buttons=[...grid.querySelectorAll('button')].map(node=>node.getBoundingClientRect());
   return {overflow:getComputedStyle(panel).overflowY,scene:r.height,symbol:symbol.getBoundingClientRect().height,
    fit:buttons.every(b=>b.left>=g.left&&b.right<=g.right+1&&b.height>=44),grid:g.width,
    scrollWidth:document.documentElement.scrollWidth,windowWidth:innerWidth};
  });
  expect(dimensions.overflow).toBe('auto');
  expect(dimensions.scene).toBeLessThanOrEqual(84);
  expect(dimensions.symbol).toBe(0);
  expect(dimensions.fit).toBe(true);
  expect(dimensions.grid).toBeLessThanOrEqual(410);
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.windowWidth+2);
  const submit=page.locator('[data-secret-submit]');
  await submit.evaluate(el=>el.scrollIntoView({block:'end'}));
  const reachable=await page.evaluate(()=>{
   const outer=document.querySelector('#gameContent').getBoundingClientRect(),
    b=document.querySelector('[data-secret-submit]').getBoundingClientRect();
   return b.top>=outer.top-2&&b.bottom<=outer.bottom+2&&b.left>=outer.left-2&&b.right<=outer.right+2;
  });
  expect(reachable).toBe(true);
  await page.locator('[data-secret-choice="red"]').click();
  await page.locator('[data-secret-choice="blue"]').click();
  await expect(page.locator('.arcade-secret-slot.filled')).toHaveCount(2);
  if(width===390){await page.locator('#gameContent').evaluate(el=>{el.scrollTop=0});await page.screenshot({path:'/tmp/qwiz-secret-answer.png',animations:'disabled'});}
 });
}
test('Bonus modal closes upon a confirmed choice and stays closed after refresh',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto(URL);
 await page.evaluate(()=>window.mountExample('tug',true));
 const modal=page.locator('.arcade-boost-dialog');
 await expect(modal).toBeVisible();
 await modal.locator('[data-boost-choice="support"]').click();
 await expect.poll(()=>page.evaluate(()=>window.accepted.filter(x=>x.action==='boost-vote').length)).toBe(1);
 await expect(modal).not.toBeVisible();
 await page.waitForTimeout(3200);
 await expect(modal).not.toBeVisible();
});
test('Bonus modal remains visible through ten seconds and closes only at server stage deadline',async({page})=>{
 await page.setViewportSize({width:320,height:568});
 await page.goto(URL);
 await page.clock.install();
 await page.evaluate(()=>{window.setFixturePlayer();window.mountExample('tug',true)});
 const modal=page.locator('.arcade-boost-dialog');
 await expect(modal).toBeVisible();
 await page.clock.fastForward(10050);
 await expect(modal).toBeVisible(); // A ten-second local timeout must NOT hide an active vote.
 await page.clock.fastForward(15100); // Fixture's actual phase deadline is 25 seconds.
 await expect(modal).not.toBeVisible();
 await expect(page.locator('#test-root .arcade-player.is-vote-transition')).toBeVisible();
 await expect(page.locator('#test-root .arcade-ranks')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.accepted.filter(x=>x.action==='boost-vote').length)).toBe(0);
});

test('Secret Code displays rules for ten seconds without early symbol requests',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto(URL);
 await page.clock.install();
 await page.evaluate(()=>{window.setFixturePlayer();window.mountExample('sequence_memory',false,true,true)});
 const stage=page.locator('[data-secret-stage]');
 await expect(stage).toHaveAttribute('data-secret-state','ready');
 await expect(stage).toContainText('Запомните порядок');
 await expect(stage.locator('[data-secret-symbol]')).toHaveText('10 с');
 await page.screenshot({path:'/tmp/qwiz-secret-rules.png',animations:'disabled'});
 await page.clock.runFor(9400);
 await expect(stage).toHaveAttribute('data-secret-state','ready');
 expect(await page.evaluate(()=>window.accepted.filter(x=>x.action==='secret-read').length)).toBe(0);
 await page.clock.runFor(1700);
 await expect(stage).toHaveAttribute('data-secret-state','show');
 await expect(stage.locator('[data-secret-symbol]')).toHaveText('👑');
 expect(await stage.locator('[data-secret-symbol]').evaluate(n=>n.getBoundingClientRect().height)).toBeGreaterThan(36);
});

test('Repeated Secret Code symbols have distinct frame transitions and preparation does not expose the code',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto(URL);
 const value=await page.evaluate(()=>{
  const root=document.createElement('section');
  root.innerHTML='<div data-secret-stage><span data-secret-phase></span><span data-secret-symbol></span><span data-secret-progress></span></div><div data-secret-panel></div>';
  document.body.append(root);
  const tr={root,kind:'screen',mode:'sequence_memory',offset:0},symbol=root.querySelector('[data-secret-symbol]');
  let animations=0;symbol.animate=()=>{animations++;return {cancel(){}}};
  QwizSecretCode.render(tr,{phase:'prepare',started_at:new Date().toISOString(),ready_ms:3000});
  const prep=symbol.textContent;
  QwizSecretCode.render(tr,{phase:'show',index:1,length:8,symbol:'red'});
  QwizSecretCode.render(tr,{phase:'show',index:1,length:8,symbol:'red'});
  QwizSecretCode.render(tr,{phase:'show',index:2,length:8,symbol:'red'});
  return {prep,animations,frame:symbol.dataset.symbolFrame,progress:root.querySelector('[data-secret-progress]').textContent};
 });
 expect(value).toEqual({prep:'3 с',animations:2,frame:'2',progress:'2 / 8'});
});
