import {test,expect} from '@playwright/test';
const ORIGIN='http://127.0.0.1:8080/next/';
for(const width of [320,390,1280]){
 test('shared choice indicators at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.goto(ORIGIN+'arcade-qa-fixture.html');
  await page.evaluate(()=>{
   const section=document.createElement('section');
   section.id='choiceIndicatorTest';
   section.innerHTML='<label class="rich-choice"><input type="checkbox" id="ci-check">Multiple</label><label><input type="radio" id="ci-radio" name="ci-radio">Single</label><label><input type="checkbox" id="ci-partial">Partial</label><label><input type="checkbox" id="ci-disabled" disabled>Disabled</label><div class="consensus-option" id="ci-vote"><span class="consensus-selected" aria-hidden="true">✓</span></div><span class="card-play-mark" aria-label="Верно">✓</span><span class="geo-result-mark" aria-hidden="true">✓</span>';
   Object.assign(section.style,{position:'fixed',inset:'0',zIndex:'99999',background:'white',display:'grid',alignContent:'start',gap:'8px'});
   document.body.append(section);
   section.querySelector('#ci-partial').indeterminate=true;
  });
  const check=page.locator('#ci-check'),radio=page.locator('#ci-radio'),partial=page.locator('#ci-partial');
  for(const control of [check,radio,partial,page.locator('#ci-disabled')]){
   await expect(control).toHaveCSS('width','20px');
   await expect(control).toHaveCSS('height','20px');
  }
  await expect(check).toHaveCSS('background-image','none');
  await check.check();
  await expect(check).toBeChecked();
  await expect(check).toHaveCSS('background-color','rgb(112, 64, 219)');
  expect(await check.evaluate(el=>getComputedStyle(el).backgroundImage)).toContain('data:image/svg+xml');
  await radio.check();
  await expect(radio).toBeChecked();
  await expect(radio).toHaveCSS('border-radius','50%');
  expect(await radio.evaluate(el=>getComputedStyle(el).backgroundImage)).toContain('circle');
  expect(await partial.evaluate(el=>getComputedStyle(el).backgroundImage)).toContain('M6');
  await expect(page.locator('#ci-disabled')).toBeDisabled();
  await expect(page.locator('#ci-disabled')).toHaveCSS('opacity','0.58');
  await check.focus();
  await page.keyboard.press('Space');
  await expect(check).not.toBeChecked();
  const vote=page.locator('#ci-vote .consensus-selected');
  await expect(vote).toHaveCSS('visibility','hidden');
  await page.locator('#ci-vote').evaluate(el=>el.classList.add('is-chosen'));
  await expect(vote).toHaveCSS('visibility','visible');
  await expect(vote).toHaveCSS('background-color','rgb(112, 64, 219)');
  for(const mark of ['.card-play-mark','.geo-result-mark']){
   await expect(page.locator('#choiceIndicatorTest '+mark)).toHaveCSS('background-color','rgb(36, 102, 71)');
   await expect(page.locator('#choiceIndicatorTest '+mark)).toHaveCSS('width','20px');
  }
 });
}
