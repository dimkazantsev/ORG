import {test,expect} from '@playwright/test';
const url='http://127.0.0.1:8080/next/arcade-qa-fixture.html';
for(const [width,height] of [[320,568],[390,844],[820,1180]])test('Captain field is stable, reachable and correctly sized '+width+'×'+height,async({page})=>{
 await page.setViewportSize({width,height});
 await page.goto(url);
 await page.evaluate(()=>{window.setFixturePlayer();window.mountExample('captain');});
 const root=page.locator('#test-root');
 const tiles=root.locator('[data-arcade-tile]');
 await expect(tiles).toHaveCount(12);
 await expect(root.locator('.captain-progress-track i')).toHaveCount(6);
 const geo=await tiles.evaluateAll(items=>items.map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,bottom:r.bottom}}));
 expect(new Set(geo.map(x=>Math.round(x.x))).size).toBe(4);
 expect(new Set(geo.map(x=>Math.round(x.y))).size).toBe(3);
 for(const g of geo){expect(g.w).toBeGreaterThanOrEqual(44);expect(g.h).toBeGreaterThanOrEqual(44);expect(g.x+g.w).toBeLessThanOrEqual(width+1);expect(g.bottom).toBeLessThanOrEqual(height+1)}
 await tiles.first().evaluate(e=>window.originalCaptainTile=e);
 await tiles.first().click();
 await expect(tiles.first()).toHaveClass(/is-open/);
 expect(await tiles.first().evaluate(e=>e===window.originalCaptainTile)).toBe(true);
});
test('Audience sees stable artwork for 15 teams and only displays rankings after completion',async({page})=>{
 await page.setViewportSize({width:1280,height:720});
 await page.goto(url);
 await page.evaluate(()=>{
  window.mountProjectorGame('captain');
 });
 const root=page.locator('#projectionMain');
 await expect(root.locator('.captain-hero')).toBeVisible();
 await page.evaluate(()=>{fake.teams=Array.from({length:15},(_,i)=>({id:'team'+(i+1),name:'Team '+(i+1),points:i,place:15-i}));fake.extra={players:fake.teams.map((t,i)=>({team_id:t.id,pairs:i%7,moves:12,completed_ms:null}))};window.dispatchEvent(new Event('online'));});
 await expect(root.locator('[data-arcade-ranks]')).toBeHidden();
 await expect(root.locator('.captain-team-row')).toHaveCount(0);
 await page.evaluate(()=>{fake.running=false;window.dispatchEvent(new Event('online'));});
 await expect(root.locator('[data-arcade-ranks]')).toBeVisible({timeout:12000});
 await expect(root.locator('[data-arcade-ranks] .team-matrix-card')).toHaveCount(15);
 await expect(root.locator('[data-arcade-tile]')).toHaveCount(0);
});
test('Non-captain sees own progress without the live team list or private field',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto(url);
 await page.evaluate(()=>{
  window.setFixturePlayer();window.mountExample('captain');
 });
 const root=page.locator('#test-root');
 await expect(root.locator('[data-arcade-tile]')).toHaveCount(12);
 await page.evaluate(()=>{fake.extra={captain:false,tiles:[],players:[{team_id:'team1',pairs:3,moves:8,completed_ms:null}]};window.dispatchEvent(new Event('online'));});
 await expect(root.locator('.is-captain-spectator')).toBeVisible({timeout:12000});
 await expect(root.locator('[data-arcade-memory]')).toBeHidden();
 await expect(root.locator('.captain-progress-track .is-found')).toHaveCount(3);
 await expect(root.locator('.captain-team-row')).toHaveCount(0);
 await expect(root.locator('[data-arcade-ranks]')).toBeHidden();
});
