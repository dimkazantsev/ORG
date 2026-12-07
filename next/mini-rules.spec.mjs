import {test,expect} from '@playwright/test';
for(const width of [320,390,820,1440])test('All mini-game rule panels have timer first and three readable instructions at '+width+'px',async({page})=>{
 await page.setViewportSize({width,height:844});
 await page.goto('http://127.0.0.1:8080/next/question-preview.html');
 await page.evaluate(()=>{document.body.innerHTML='<main id="rules-test"></main>';});
 for(const mode of ['tug','captain','sequence_memory','russia_map','rocket','blitz']){
  await page.evaluate(m=>{document.getElementById('rules-test').innerHTML=QwizStage.miniRulesMarkup(m,10,'test-clock')},mode);
  const panel=page.locator('.mini-rules');
  await expect(panel.locator('#test-clock')).toHaveText('10');
  await expect(panel.locator('dt')).toHaveText(['Кто играет','Что делать','Каков результат']);
  const [timer,heading,rule]=await Promise.all([panel.locator('.mini-rules-timer').boundingBox(),panel.locator('h1').boundingBox(),panel.locator('dl').boundingBox()]);
  expect(timer.y+timer.height).toBeLessThan(heading.y);
  expect(heading.y+heading.height).toBeLessThan(rule.y);
  expect(await panel.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
 }
});
