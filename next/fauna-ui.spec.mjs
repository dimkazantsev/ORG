import {test,expect} from '@playwright/test';

const site='http://127.0.0.1:8080/next/';
async function open(page,path){
 await page.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.route('https://*.supabase.co/**',route=>route.abort());
 await page.goto(site+path);
}
test('Own room animal is visible at phone width and survives a same-room state refresh',async({page})=>{
 await page.setViewportSize({width:390,height:780});
 await open(page,'');
 await page.evaluate(()=>{
  ctx.room={code:'1256AABB',room_id:'sample',title:'Квиз · Животные',phase:'lobby',index:-1,total:7,
   teams:[],players:[],me:{id:'player-1',avatar:'fauna-33'}};
  showScreen('game');renderGame();
 });
 const badge=page.locator('#playerRoomAvatar'),photo=badge.locator('img');
 await expect(badge.locator('[data-animal="fauna-33"]')).toBeVisible();
 await expect.poll(()=>photo.evaluate(n=>n.naturalWidth)).toBeGreaterThan(0);
 const photoBefore=await photo.elementHandle();
 await page.evaluate(()=>{ctx.room={...ctx.room};renderGame();});
 expect(await photoBefore.evaluate(n=>n.isConnected)).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
 await page.evaluate(()=>{ctx.room={...ctx.room,me:{id:'legacy-player'}};renderGame();});
 await expect(badge).toBeHidden();
});

test('50 different room animal images load from the game site in one teacher roster',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await open(page,'workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 const src=await page.evaluate(async()=>{
  const base=location.origin;
  const teams=Array.from({length:5},(_,i)=>({id:'team-'+i,position:i+1,name:'Команда '+(i+1),score:0}));
  const players=Array.from({length:50},(_,i)=>({
   id:'player-'+i,team_id:teams[i%teams.length].id,name:'Участник '+(i+1),avatar:'fauna-'+String(i+1).padStart(2,'0')
  }));
  const s={code:'1256AABB',phase:'lobby',total:7,teams,players,team_lobby:{mode:'random',confirmed:true}};
  section('rooms');setHostRoomView(true);renderTeamManager(s);
  const imgs=Array.from(document.querySelectorAll('#teamGrid .team-member .animal-photo'));
  imgs.forEach(n=>n.loading='eager');
  await Promise.all(imgs.map(n=>n.decode()));
  return imgs.map(n=>({src:n.src,w:n.naturalWidth,h:n.naturalHeight,local:new URL(n.src).origin===base}));
 });
 expect(src).toHaveLength(50);
 expect(new Set(src.map(x=>x.src)).size).toBe(50);
 expect(src.every(x=>x.local&&x.w>=96&&x.h===x.w)).toBe(true);
});
