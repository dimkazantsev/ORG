import {test,expect} from '@playwright/test';
const base='http://127.0.0.1:8080/next/';
const state={
 code:'ABCD0123',room_id:'test',title:'Политическое устройство России',phase:'question',index:0,total:10,
 ends_at:new Date(Date.now()+120000).toISOString(),teams:[],players:[],public_stats:{},
 question:{kind:'boolean',prompt:'В Государственной Думе 450 депутатских мандатов.',options:['Верно','Неверно']}
};
test('True/false works on a phone; explanation and legal text appear only after reveal',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto(base);
 await page.evaluate(s=>{ctx.room=s;showScreen('game');renderGame();},state);
 const game=page.locator('#gameContent');
 await expect(game.locator('.option')).toHaveCount(2);
 await expect(game.getByRole('button',{name:/Верно/}).first()).toBeEnabled();
 await expect(game.getByRole('link',{name:'Источник'})).toHaveCount(0);
 await page.evaluate(()=>{ctx.room={...ctx.room,phase:'result',
  answer:{indices:[0],text:'Верно',explanation:'Основание: Конституция РФ, ст. 95 ч. 7.',sources:['https://minjust.gov.ru/ru/documents/8011/']}};
  renderGame();
 });
 await expect(game.locator('.player-answer h2')).toHaveText('Верно');
 await expect(game.locator('.player-answer')).toContainText('ст. 95');
 await expect(game.getByRole('link',{name:'Источник'})).toHaveAttribute('href','https://minjust.gov.ru/ru/documents/8011/');
});
test('Unchanged browser snapshots cause no team progress mutations',async({page})=>{
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.goto(base);
 const stats=await page.evaluate(async()=>{
  const root=document.createElement('section');
  document.body.append(root);
  const teams=Array.from({length:15},(_,i)=>({id:'t'+i,position:i+1,name:'Команда '+i,answered:1,members:4}));
  QwizStage.progress(root,teams);
  const original=root.querySelector('[data-team="t5"]');
  let mutations=0;
  const observer=new MutationObserver(m=>{mutations+=m.length});
  observer.observe(root,{attributes:true,childList:true,characterData:true,subtree:true});
  for(let i=0;i<40;i++)QwizStage.progress(root,teams);
  await Promise.resolve();const same=mutations;
  teams[5].answered=2;QwizStage.progress(root,teams);await Promise.resolve();
  observer.disconnect();
  return {same,changed:mutations-same,stable:original===root.querySelector('[data-team="t5"]'),count:original.querySelector('.team-answered').textContent};
 });
 expect(stats).toEqual({same:0,changed:3,stable:true,count:'2'});
});
