import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8194';
const doc=JSON.parse(readFileSync(new URL('./portrait-catalog.json',import.meta.url),'utf8'));
test('catalog has 200 unique credits and contains playable local WebP assets per era',()=>{
 expect(doc.cards).toHaveLength(200);
 expect(new Set(doc.cards.map(x=>x.id)).size).toBe(200);
 expect(new Set(doc.cards.map(x=>x.name)).size).toBe(200);
 expect(new Set(doc.cards.map(x=>x.source)).size).toBe(200);
 expect(new Set(doc.cards.map(x=>x.era)).size).toBe(7);
 const names=new Map(doc.cards.map(q=>[q.name,q.answerGroup]));
 expect(doc.cards.filter(q=>q.answerGroup==='women')).toHaveLength(33);
 for(const q of doc.cards){
  expect(['men','women']).toContain(q.answerGroup);
  expect(q.options.map(name=>names.get(name))).toEqual(Array(4).fill(q.answerGroup));
  expect(new Set(q.options).size).toBe(4);
  expect(q.options[q.correct]).toBe(q.name);
  expect(q.source).toMatch(/^https:\/\/commons.wikimedia.org\/wiki\/File:/);
  expect(q.licenseUrl).toMatch(/^https:\/\/creativecommons.org\//);
  const f=readFileSync(new URL('./assets/portraits-v1/'+q.image.split('/').pop(),import.meta.url));
  expect(f.toString('ascii',8,12)).toBe('WEBP');
  expect(f.length).toBe(q.bytes);expect(f.length).toBeLessThan(110000);
 }
});
for(const width of [390,820,1440])test('playable catalog at viewport '+width,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.goto(origin+'/next/portrait-catalog.html');
 const panel=page.locator('#panel');
 await expect(panel.getByRole('heading',{name:'Кто на портрете?'})).toBeVisible();
 await page.getByLabel('Эпоха').selectOption('6');
 await expect(panel.getByRole('button',{name:'Следующий портрет'})).toBeDisabled();
 await expect(panel.getByRole('img')).toBeVisible();
 await expect.poll(()=>panel.getByRole('img').evaluate(x=>x.naturalWidth)).toBeGreaterThan(195);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
 const first=doc.cards.find(q=>q.era===6);
 await panel.getByRole('button',{name:first.name}).click();
 await expect(panel.getByText('Верно: '+first.name)).toBeVisible();
 await expect(panel.getByRole('link',{name:'страница файла'})).toHaveAttribute('href',first.source);
 await panel.getByRole('button',{name:'Следующий портрет'}).click();
 await expect(panel.getByText(new RegExp("2 из "+doc.cards.filter(q=>q.era===6).length+"$"))).toBeVisible();
});
