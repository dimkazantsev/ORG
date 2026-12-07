import {test,expect} from '@playwright/test';
const base='http://127.0.0.1:8080/next/';
async function mount(page,kind='player'){
 await page.goto(base+'arcade-qa-fixture.html');
 await page.evaluate(kind=>{
  const now=Date.now(),r={stage:'intro',blocked_count:3,accepted:0,eligible_count:40,can_pick:true,my_pick:null,blocked_slots:null,my_result:null};
  window.rouletteQA={mode:'blitz',card_position:2,running:true,server_now:new Date(now).toISOString(),ends_at:new Date(now+10000).toISOString(),roulette:r,teams:[],awards:[],vote:null};
  window.rouletteRequests=[];
  const client={rpc:async(name,args)=>{
   if(name==='qwiz_roulette_pick'){window.rouletteRequests.push(args);r.my_pick=args.p_slot;r.accepted=1;return {data:{ok:true,slot:args.p_slot},error:null};}
   return {data:{...window.rouletteQA,server_now:new Date().toISOString()},error:null};
  }};
  const room={code:'ABCDEF12',room_id:'00000000-0000-4000-8000-000000000091',activity:{settings:{arcade_mode:'blitz'}}};
  if(kind==='player'){window.setFixturePlayer();QwizArcade.mountPlayer(document.getElementById('test-root'),room,{client});}
  else {document.documentElement.classList.add('fixture-projection');const root=document.getElementById('projectionMain');root.hidden=false;QwizArcade.mountProjector(root,room,client);}
  window.setRoulettePhase=stage=>{
   r.stage=stage;window.rouletteQA.ends_at=new Date(Date.now()+(stage==='result'?6000:30000)).toISOString();
   if(stage==='result'){r.blocked_slots=[1,3,5];r.survived=25;r.eliminated=15;r.my_result=r.my_pick===3?'eliminated':'survived';}
   window.dispatchEvent(new Event('online'));
  };
 },kind);
}
for(const [width,height] of [[320,568],[390,844],[768,1024]])test('roulette phone phases and eight reachable selections '+width+'×'+height,async({page})=>{
 await page.setViewportSize({width,height});await mount(page);
 const root=page.locator('#test-root');
 await expect(root.locator('[data-roulette-stage="intro"]')).toBeVisible();
 await expect(root.locator('[data-roulette-position]')).toHaveCount(8);
 await expect(root.locator('.roulette-cell.is-red')).toHaveCount(0);
 await expect(root.locator('[data-roulette-pick]')).toHaveCount(0);
 await page.evaluate(()=>window.setRoulettePhase('betting'));
 await expect(root.locator('[data-roulette-pick]')).toHaveCount(8);
 await root.locator('[data-roulette-pick="3"]').click();
 await expect(root.locator('[data-roulette-pick="3"]')).toHaveAttribute('aria-pressed','true');
 expect(await page.evaluate(()=>window.rouletteRequests.length)).toBe(1);
 await page.evaluate(()=>window.setRoulettePhase('result'));
 await expect(root.locator('.roulette-verdict')).toContainText('УБИТ');
 await expect(root.locator('.roulette-cell.is-red')).toHaveCount(3);
 await expect(root.locator('.roulette-cell.is-green')).toHaveCount(5);
 await expect(root.locator('[data-roulette-pick]')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
});
test('projector displays synchronized results, no voting controls',async({page})=>{
 await page.setViewportSize({width:1280,height:720});await mount(page,'screen');
 const root=page.locator('#projectionMain');
 await expect(root.locator('[data-roulette-stage="intro"]')).toBeVisible();
 await page.evaluate(()=>window.setRoulettePhase('betting'));
 await expect(root.locator('[data-roulette-stage="betting"]')).toBeVisible();
 await expect(root.locator('[data-roulette-pick]')).toHaveCount(0);
 await page.evaluate(()=>window.setRoulettePhase('result'));
 await expect(root.locator('.roulette-cell.is-red')).toHaveCount(3);
 await expect(root.locator('.roulette-cell.is-green')).toHaveCount(5);
 await expect(root.locator('.roulette-totals')).toContainText('25');
 await expect(root.locator('.roulette-totals')).toContainText('15');
 const box=await root.boundingBox(),scene=await root.locator('.roulette-game').boundingBox();
 expect(scene.bottom??(scene.y+scene.height)).toBeLessThanOrEqual(box.y+box.height+2);
});
test('one-round skip screen overrides answers, returns to questions automatically',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async()=>({data:{registered:false}})})}'}));
 await page.goto(base);
 await page.evaluate(()=>{
  ctx.room={code:'ABCDEF12',room_id:'room',title:'ОРГ',phase:'question',index:0,total:3,duration:60,ends_at:new Date(Date.now()+60000).toISOString(),question:{kind:'single',prompt:'QA question',options:['A','B','C','D']},teams:[{id:'t',name:'QA',score:0,players:1}],public_stats:{teams:[],players:[]},me:{id:'p',team_id:'t'},eligible:false,roulette_skip:true};ctx.gameRenderKey='';showScreen('game');renderGame();
 });
 await expect(page.locator('#gameContent .roulette-skip')).toBeVisible();
 await expect(page.locator('#gameContent [data-answer]')).toHaveCount(0);
 await page.evaluate(()=>{ctx.room.index=2;ctx.room.roulette_skip=false;ctx.room.eligible=true;renderGame();});
 await expect(page.locator('#gameContent .roulette-skip')).toHaveCount(0);
 await expect(page.locator('#gameContent [data-answer]')).toHaveCount(4);
});

test('Frontal emblem has one axis, unique paint IDs and eight evenly spaced positions',async({page})=>{
 await page.goto(base+'arcade-qa-fixture.html');
 const result=await page.evaluate(()=>{
  const host=document.createElement('div');
  host.innerHTML=QwizArcade.previewArt('blitz')+QwizArcade.previewArt('blitz');
  const svgs=[...host.querySelectorAll('svg.roulette-art')];
  return {count:svgs.length,unique:new Set([...host.querySelectorAll('[id]')].map(e=>e.id)).size===host.querySelectorAll('[id]').length,
   front:svgs.every(s=>s.getAttribute('data-roulette-perspective')==='front'&&s.getAttribute('viewBox')==='0 0 280 280'&&!s.querySelector('.roulette-prop')),
   positions:svgs.every(s=>[...s.querySelectorAll('[data-roulette-position]')].length===8&&[...s.querySelectorAll('.roulette-cell-face')].every(c=>Math.abs(Math.hypot(Number(c.getAttribute('cx'))-140,Number(c.getAttribute('cy'))-140)-80)<.02))};
 });
 expect(result).toEqual({count:2,unique:true,front:true,positions:true});
});
