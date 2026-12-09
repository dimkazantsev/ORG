import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {legacyMemory} from './legacy-flag-memory.fixture.mjs';
const {rows}=createRequire(import.meta.url)('./scripts/build-flags-six.cjs');
test.use({serviceWorkers:'block'}); // Keep mocked RPCs under the browser test router.
const base='http://127.0.0.1:8080/next/';
async function setup(page){
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:'window.sent=[];window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async(name,args)=>{window.sent.push({name,args});if(name==="qwiz_arcade_tap_once")return {data:{ok:true,batch_id:args.p_batch}};return {data:["qwiz_party_arcade_read","qwiz_party_arcade"].includes(name)&&window.arcadeFixture?window.arcadeFixture:window.fixture||{registered:false}}}})};'}));
 await page.route('https://dimkazantsev.github.io/ORG/next/assets/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#7040db"/></svg>'}));
 await page.goto(base);
 await page.waitForFunction(()=>Boolean(ctx.client));
}
async function question(page,q,phase='question'){
 await page.evaluate(({q,phase})=>{window.fixture={code:'ABCDEF12',room_id:'room',title:'Флаги мира',phase,index:0,total:12,duration:60,ends_at:new Date(Date.now()+60000).toISOString(),question:q,teams:[{id:'t',name:'Исследователи',score:125,members:2}],public_stats:{teams:[{id:'t',name:'Исследователи',score:125,members:2}],players:[]},me:{id:'p',team_id:'t'},answer:phase==='result'?{text:'Франция'}:undefined};ctx.room=window.fixture;ctx.gameRenderKey='';showScreen('game');renderGame()},{q,phase});
}
async function fits(page){
 await expect(page.locator('html')).toHaveClass(/player-compact/);
 await expect.poll(()=>page.evaluate(()=>Math.max(document.documentElement.scrollHeight-innerHeight,document.documentElement.scrollWidth-innerWidth))).toBeLessThanOrEqual(1);
 const overflow=await page.locator('#gameContent').evaluate(el=>{const box=el.getBoundingClientRect();return Array.from(el.querySelectorAll('h1,.question-picture,.option,.rich-choice,.rich-row,.rich-send,.assembly-preview,.player-answer')).filter(x=>x.getClientRects().length&&getComputedStyle(x).visibility!=='hidden').map(x=>{const r=x.getBoundingClientRect();return {tag:x.className||x.tagName,bottom:r.bottom-box.bottom,right:r.right-box.right,left:box.left-r.left,overflow:x.scrollHeight-x.clientHeight}}).filter(x=>x.bottom>2||x.right>2||x.left>2||x.overflow>2)});
 const where=await page.evaluate(()=>({width:innerWidth,height:innerHeight,
  kind:ctx.room?.question?.kind,prompt:ctx.room?.question?.prompt?.slice(0,70),
  phase:ctx.room?.phase,answer:ctx.room?.has_answer,
  layout:document.querySelector('#gameContent .option-list')?.className}));
 expect(overflow,JSON.stringify(where)).toEqual([]);
}
for(const [width,height] of [[320,480],[320,568],[390,844],[768,1024],[667,375],[568,320]])test('All flag answers fit one screen at '+width+'×'+height,async({page})=>{
 await page.setViewportSize({width,height});await setup(page);
 for(const mode of ['similar','assemble','multiple','memory','geo','history']){
  const row=mode==='memory'?legacyMemory:rows.find(x=>x.mode===mode),q={kind:row.kind,prompt:row.prompt,options:row.options,media_url:row.solution.media_url,flag_memory:row.solution.flag_memory,flag_assembly:row.solution.flag_assembly,memory_until:new Date(Date.now()-1).toISOString()};
  await question(page,q);await fits(page);
  await page.evaluate(()=>{ctx.room.has_answer=true;ctx.gameRenderKey='';renderGame();notice('gameNotice','Ответ сохранён.','success')});await fits(page);await expect(page.locator('.player-responses .player-answer-confirmation')).toContainText('Ответ принят.');await expect(page.locator('#playerAccepted')).toHaveCount(0);
 }
 await page.mouse.wheel(0,600);expect(await page.evaluate(()=>scrollY)).toBe(0);
 await page.screenshot({path:'visual-artifacts/player-compact-'+width+'x'+height+'.png'});
});
test('Bottom panel traps focus, shows live details and restores the selected answer',async({page})=>{
 await page.setViewportSize({width:390,height:700});await setup(page);const row=rows.find(x=>x.mode==='multiple');await question(page,{kind:'multi',prompt:row.prompt,options:row.options});
 await page.locator('[data-multi="1"]').check();await page.locator('#playerMore').click();await expect(page.locator('#playerDetails')).toBeVisible();await expect(page.locator('#playerDetails #playerScoreboard')).toContainText('Исследователи');
 await page.screenshot({path:'visual-artifacts/player-bottom-sheet.png'});
 await page.keyboard.press('Tab');expect(await page.evaluate(()=>document.getElementById('playerDetails').contains(document.activeElement))).toBe(true);
 await page.evaluate(()=>{ctx.room.teams[0].score=200;renderGame()});await expect(page.locator('#playerDetails #playerScoreboard')).toContainText('200');
 await page.keyboard.press('Escape');await expect(page.locator('#playerDetails')).not.toBeVisible();await expect(page.locator('#playerMore')).toBeFocused();await expect(page.locator('[data-multi="1"]')).toBeChecked();
 await page.locator('[data-submit-rich]').click();expect(await page.evaluate(()=>window.sent.find(x=>x.name==='qwiz_submit_answer')?.args.p_payload.indices)).toEqual([1]);
});
test('Older flag formats and long answer labels remain entirely visible',async({page})=>{
 await setup(page);const image='https://dimkazantsev.github.io/ORG/next/assets/flags-world/fr.svg',labels=['Французская Республика','Итальянская Республика','Соединённое Королевство Великобритании и Северной Ирландии','Федеративная Республика Германия'];
 const variants=[{kind:'flag',prompt:'Какому государству принадлежит этот флаг?',media_url:image,options:labels},{kind:'flag',prompt:'Выберите флаг Франции',options:[0,1,2,3].map(()=>({image_url:image}))},{kind:'flag',prompt:'Выберите порядок полос',options:[0,1,2,3].map(()=>({orientation:'vertical',stripes:['#0000ff','#ffffff','#ff0000']}))},...['symbol','crop','pixel'].map(type=>({kind:'flag',prompt:'Определите государство по показанной детали флага',media_url:image,flag_visual:{type},options:labels}))];
 for(const [width,height] of [[320,480],[667,375]]){await page.setViewportSize({width,height});for(const q of variants){await question(page,q);await fits(page);await expect(page.locator('#gameContent [data-answer]')).toHaveCount(4)}}
 await page.screenshot({path:'visual-artifacts/player-flag-landscape.png'});
});
test('Keyboard-sized viewport, waiting phases and timer changes keep the page fixed',async({page})=>{
 await page.setViewportSize({width:390,height:650});await setup(page);
 await question(page,{kind:'text',prompt:'Назовите государство, флаг которого изображён на экране'});await page.locator('#richTextAnswer').fill('Франция');await page.setViewportSize({width:390,height:350});await fits(page);await expect(page.locator('#richTextAnswer')).toHaveValue('Франция');
 await page.setViewportSize({width:390,height:650});for(const phase of ['lobby','countdown','finished']){await question(page,{},phase);await fits(page)}
 await question(page,{prompt:'Выберите страну',options:['Франция','Италия','Канада','Греция']});const initial=await page.locator('#playerTimer').textContent();await expect.poll(()=>page.locator('#playerTimer').textContent()).not.toBe(initial);await fits(page);
});
test('Panel closes by its button, background tap and downward swipe',async({page})=>{
 await page.setViewportSize({width:390,height:700});await setup(page);await question(page,{prompt:'Выберите страну',options:['Франция','Италия','Канада','Греция']});
 for(const mode of ['button','backdrop','swipe']){await page.locator('#playerMore').click();if(mode==='button')await page.locator('#playerDetailsClose').click();else if(mode==='backdrop')await page.mouse.click(4,4);else await page.locator('.player-sheet-head').evaluate(el=>{el.dispatchEvent(new TouchEvent('touchstart',{touches:[new Touch({identifier:1,target:el,clientY:100})]}));el.dispatchEvent(new TouchEvent('touchend',{changedTouches:[new Touch({identifier:1,target:el,clientY:190})]}))});await expect(page.locator('#playerDetails')).not.toBeVisible()}
});
test('Team tapping stays on screen and shows fifteen team scores only at the end',async({page})=>{
 await page.setViewportSize({width:320,height:480});await setup(page);await question(page,{});
 await page.evaluate(()=>{window.arcadeFixture={mode:'tug',running:true,server_now:new Date().toISOString(),ends_at:new Date(Date.now()+30000).toISOString(),teams:Array.from({length:15},(_,i)=>({id:'t'+i,name:'Команда '+(i+1),points:i,taps:i,place:i+1})),mine:{team_id:'t0',credits:0},awards:[]};ctx.room.phase='intermission';ctx.room.activity={title:'Командная тапалка',settings:{arcade_mode:'tug'}};ctx.gameRenderKey='';renderGame()});
 const tap=page.locator('[data-arcade-tap]'), ranks=page.locator('#gameContent [data-arcade-ranks]');
 await expect(tap).toBeInViewport();await expect(ranks).toBeHidden();
 await tap.click();
 await expect.poll(()=>page.evaluate(()=>window.sent.some(x=>x.name==='qwiz_arcade_tap_once'&&x.args.p_count===1&&Boolean(x.args.p_batch)))).toBe(true);
 await page.evaluate(()=>{window.arcadeFixture.teams[0].taps=250;window.arcadeFixture.running=false});
 await page.locator('#playerMore').click();
 const results=page.locator('#playerArcadeDetails [data-arcade-ranks]');
 await expect(results).toBeVisible({timeout:9000});
 await expect(results.locator('.team-matrix-card')).toHaveCount(15);
 await expect(results.getByText('250 тапов',{exact:true})).toHaveCount(1);
 expect(await page.evaluate(()=>scrollY)).toBe(0);
});
test('Rotation and desktop restore preserve controls and result details',async({page})=>{
 await page.setViewportSize({width:390,height:844});await setup(page);await question(page,{prompt:'Выберите страну',options:['Франция','Италия','Канада','Греция']},'result');await fits(page);
 await page.locator('#playerMore').click();await expect(page.locator('#playerDetails .personal-results')).toBeVisible();await page.locator('#playerDetailsClose').click();await page.setViewportSize({width:844,height:390});await fits(page);
 await page.setViewportSize({width:1440,height:1000});await expect(page.locator('html')).not.toHaveClass(/player-compact/);await expect(page.locator('#playerMore')).not.toBeVisible();await expect(page.locator('#gameView .game-top #gameFullscreen')).toBeVisible();await expect(page.locator('#gameContent .personal-results')).toBeVisible();
 await page.setViewportSize({width:390,height:700});await fits(page);await page.locator('#playerMore').click();await page.locator('#leaveGame').click();await expect(page.locator('html')).not.toHaveClass(/player-compact/);await expect(page.locator('#playerDetails')).not.toBeVisible();
});


test('Finished arcade boost ballot stays entirely visible and accepts a vote at 390x650 and 320x480',async({page})=>{
 for(const [width,height] of [[390,650],[320,480]]){
  await page.setViewportSize({width,height});
  await setup(page);
  await page.evaluate(()=>{
   showScreen('game');
   const now=Date.now();
   const view={code:'ABCDEF12',mode:'tug',running:false,
    server_now:new Date(now).toISOString(),
    started_at:new Date(now-13000).toISOString(),
    ends_at:new Date(now-1000).toISOString(),
    mine:{team_id:'team-a',captain:false},
    teams:[{id:'team-a',name:'Несгибаемые',points:8,place:1}],
    awards:[],vote:{winner_team:'team-a',can_vote:true,open:true,stage:'strategy',strategy:null,target_name:'Соперники',
      vote_ends_at:new Date(now+30000).toISOString(),counts:{},my_choice:null}};
   window.boostVoteFixture=view;
   const client={rpc:async(name,args)=>{if(name==='qwiz_vote_boost')window.voteChoiceFixture=args.p_choice;
    if(name==='qwiz_vote_boost'){
     if(window.voteChoiceFixture==='support'){view.vote.stage='option';view.vote.strategy='support';view.vote.my_choice=null;view.vote.counts={};}
     else {view.vote.my_choice='headstart';view.vote.counts.headstart=1;}
     return {data:{ok:true},error:null}
    }
    return {data:view,error:null};
   }};
   QwizArcade.mountPlayer(document.querySelector('#gameContent'),{
     code:'ABCDEF12',room_id:'00000000-0000-4000-8000-000000000091',
     activity:{settings:{arcade_mode:'tug'}}}, {client});
  });
  await expect(page.locator('.arcade-player.is-boost-voting')).toBeVisible();
  await expect(page.locator('[data-boost-choice]')).toHaveCount(2);
  await expect(page.locator('[data-boost-choice="support"]')).toBeEnabled();
  await page.locator('[data-boost-choice="support"]').click();
  await expect(page.locator('[data-boost-choice]')).toHaveCount(3);
  const bounds=await page.evaluate(()=>{
   const container=document.querySelector('.arcade-boost-dialog[open]').getBoundingClientRect();
   return [...document.querySelectorAll('[data-boost-choice]')].map(b=>{
    const r=b.getBoundingClientRect();
    return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,hostTop:container.top,hostBottom:container.bottom,
      hostLeft:container.left,hostRight:container.right};
   });
  });
  for(const r of bounds){
   expect(r.top).toBeGreaterThanOrEqual(r.hostTop-2);
   expect(r.bottom).toBeLessThanOrEqual(r.hostBottom+2);
   expect(r.left).toBeGreaterThanOrEqual(r.hostLeft-2);
   expect(r.right).toBeLessThanOrEqual(r.hostRight+2);
  }
  await expect(page.locator('[data-boost-choice="headstart"]')).toBeEnabled();
  await page.locator('[data-boost-choice="headstart"]').click();
  await expect(page.locator('[data-boost-choice="headstart"]')).toHaveClass(/selected/);
 }
});


test('Phone displays synchronized card introductions, round rankings and full finale with thumb-zone statistics',async({page})=>{
 for(const [width,height] of [[320,480],[390,700]]){
  await page.setViewportSize({width,height});await setup(page);
  await page.evaluate(()=>{
   const teams=Array.from({length:5},(_,i)=>({id:'t'+i,name:'Команда '+(i+1),score:400-i*50,members:2,rank:i+1}));
   const players=Array.from({length:10},(_,i)=>({nickname:'Участник '+(i+1),score:160-i*8,position:i+1}));
   const room={code:'A1B2C3D4',room_id:'00000000-0000-4000-8000-000000001321',title:'Тест раундов',
     phase:'intermission',index:2,total:10,me:{id:'me',team_id:'t0'},teams,public_stats:{teams,players},
     activity:{type:'card_intro',title:'География России',icon:'map',settings:{queued_icon:'map'}},
     ends_at:new Date(Date.now()+4500).toISOString()};
   ctx.room=room;window.roundFixture=room;ctx.gameRenderKey='';
   showScreen('game');renderGame();
  });
  await expect(page.locator('#gameContent .round-intro')).toBeVisible();
  await expect(page.locator('#gameContent .round-intro h1')).toContainText('География России');
  const low=await page.locator('#playerMore').boundingBox();
  expect(low).not.toBeNull();expect(low.y+low.height).toBeLessThanOrEqual(height+2);
  expect(low.y).toBeGreaterThan(height*0.67);
  await expect(page.locator('#playerMore .player-more-label')).toHaveText('Статистика');
  await page.evaluate(()=>{
   const r=window.roundFixture;r.activity={type:'round_stats',title:'Итоги раунда'};
   r.round_results={teams:r.teams.map(t=>({...t,score:9999999999+t.rank})),
     players:r.public_stats.players.map(p=>({...p,score:5555555555-p.score}))};
   ctx.gameRenderKey='';renderGame();
  });
  await expect(page.locator('.round-results-grid .round-score-list')).toHaveCount(2);
  await expect(page.locator('.round-results-grid .round-score-list li')).toHaveCount(8);
  await expect(page.locator('.round-results-grid .round-more-count')).toHaveCount(1);
  await page.evaluate(()=>{window.roundFixture.phase='finished';ctx.gameRenderKey='';renderGame()});
  await expect(page.locator('#gameContent .player-final-results')).toBeVisible();
  await expect(page.locator('#gameContent .player-final-results .finale-rank-list[aria-label="Рейтинг команд"] li')).toHaveCount(5);
 }
});


test('Two-stage penalty vote opens a red majority choice then lets players choose a specific hindrance',async({page})=>{
 for(const [width,height] of [[320,480],[390,700]]){
  await page.setViewportSize({width,height});
  await setup(page);
  await page.evaluate(()=>{
   showScreen('game');
   const now=Date.now();
   const vote={winner_team:'team-a',can_vote:true,open:true,
    stage:'strategy',strategy:null,counts:{},my_choice:null,
    target_name:'Команда-соперник',vote_ends_at:new Date(now+14000).toISOString()};
   window.penaltyFixture={code:'ABCDEF12',mode:'tug',running:false,
    server_now:new Date(now).toISOString(),started_at:new Date(now-12000).toISOString(),
    ends_at:new Date(now-1000).toISOString(),mine:{team_id:'team-a'},
    teams:[{id:'team-a',name:'Лидеры',points:90,place:1},
           {id:'team-b',name:'Соперники',points:12,place:2}],
    awards:[],vote};
   window.penaltyCalls=[];
   const client={rpc:async(name,args)=>{
    if(name==='qwiz_vote_boost'){
     window.penaltyCalls.push(args.p_choice);
     if(args.p_choice==='sabotage'){vote.strategy='sabotage';vote.stage='option';
      vote.my_choice=null;vote.counts={};}
     else {vote.my_choice=args.p_choice;vote.counts[args.p_choice]=1;}
     return {data:{ok:true},error:null};
    }
    return {data:window.penaltyFixture,error:null};
   }};
   QwizArcade.mountPlayer(document.querySelector('#gameContent'),{
    code:'ABCDEF12',room_id:'00000000-0000-4000-8000-000000000091',
    activity:{settings:{arcade_mode:'tug'}}},{client});
  });
  await expect(page.locator('[data-boost-choice]')).toHaveCount(2);
  await expect(page.locator('[data-boost-choice="sabotage"]')).toBeVisible();
  await page.locator('[data-boost-choice="sabotage"]').click();
  await expect(page.locator('[data-boost-choice]')).toHaveCount(3);
  await expect(page.locator('[data-boost-choice="time_fog"]')).toBeVisible();
  await expect(page.locator('[data-boost-choice="blind_zone"]')).toBeVisible();
  await expect(page.locator('[data-boost-choice="resource_intercept"]')).toBeVisible();
  // The second-stage choices must fit inside the live modal BEFORE selection.
  const bounds=await page.locator('dialog.arcade-boost-dialog[open] .arcade-vote-effects').boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+2);
  expect(bounds.y+bounds.height).toBeLessThanOrEqual(height+2);
  await page.locator('[data-boost-choice="blind_zone"]').click();
  await expect.poll(()=>page.evaluate(()=>window.penaltyCalls)).toEqual(['sabotage','blind_zone']);
  // The accepted vote intentionally closes its modal immediately.
  await expect(page.locator('dialog.arcade-boost-dialog[open]')).toHaveCount(0);
 }
});


test('Centered lobby constellation is visible without Play and the signal caption never overlaps decoration',async({page})=>{
 for(const [width,height] of [[320,480],[360,640],[390,844]]){
  await page.setViewportSize({width,height});
  await setup(page);
  await page.evaluate(()=>{
   window.fixture={code:'ABCDEF12',title:'Тест игры',phase:'lobby',index:0,total:5,me:{id:'p1',team_id:'t1'},
    teams:[{id:'t1',name:'Несгибаемые',score:0,players:1}],public_stats:{teams:[],players:[]},
    ends_at:null,activity:null,has_answer:false,eligible:true};
   ctx.room=window.fixture;
   ctx.gameRenderKey='';
   showScreen('game');
   renderGame();
  });
  const lobby=page.locator('.game-lobby-wait');
  await expect(lobby).toBeVisible();
  await expect(lobby.locator('.lobby-play-mark')).toHaveCount(0);
  await expect(lobby.locator('.lobby-signal-center')).toBeVisible();
  await expect(lobby.locator('.lobby-signal-node')).toHaveCount(4);
  await expect(lobby.locator('.lobby-ambient span')).toHaveCount(0);
  await expect(lobby.locator('.lobby-people')).toContainText('Ожидайте сигнала преподавателя');
  const coords=await page.evaluate(()=>{
   const find=q=>{const r=document.querySelector(q).getBoundingClientRect();
     return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}};
   return {caption:find('.lobby-people'),progress:find('.lobby-progress'),
      icon:find('.lobby-signal'),game:find('#gameContent'),height:innerHeight};
  });
  expect(coords.caption.top).toBeGreaterThanOrEqual(coords.progress.bottom-1);
  expect(coords.caption.bottom).toBeLessThanOrEqual(coords.game.bottom+2);
  expect(coords.caption.left).toBeGreaterThanOrEqual(coords.game.left-2);
  expect(coords.caption.right).toBeLessThanOrEqual(coords.game.right+2);
  expect(coords.icon.bottom).toBeLessThan(coords.caption.top);
 }
});


test('Tug mini-game gets a playable portrait-height viewport, without hiding the tap control',async({page})=>{
 await page.setViewportSize({width:390,height:844});await setup(page);await question(page,{prompt:'Тест мини-игры',options:['1','2']});
 await page.evaluate(()=>{
  window.arcadeFixture={mode:'tug',running:true,server_now:new Date().toISOString(),
   ends_at:new Date(Date.now()+45000).toISOString(),teams:[{id:'t',name:'Исследователи',points:5,place:1}],
   mine:{team_id:'t',credits:0},awards:[]};
  ctx.room.phase='intermission';ctx.room.activity={title:'Тап-баттл',
   settings:{arcade_mode:'tug'}};ctx.gameRenderKey='';renderGame();
 });
 const scene=page.locator('.arcade-player .arcade-scene:has(.arcade-tap-stage)');
 await expect(scene).toBeVisible();
 await expect.poll(()=>scene.evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(118);
 await expect(page.locator('[data-arcade-tap]')).toBeInViewport();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
});

test('Personal round totals stay horizontal on narrow phones',async({page})=>{
 for(const width of [320,360,390,465]){
  await page.setViewportSize({width,height:790});
  await setup(page);
  await page.evaluate(()=>{
   window.fixture={
    code:'ABCDEF12',room_id:'fixture-room',phase:'intermission',title:'ОРГ',index:0,total:2,
    ends_at:new Date(Date.now()+15000).toISOString(),
    activity:{type:'round_stats',title:'Итоги раунда',settings:{stats_seconds:7}},
    round_results:{
     teams:[{id:'fixture-team',name:'Пружинистые',score:700}],
     players:[{id:'fixture-player',name:'Дима',score:700}],
     team_unit:'баллы раунда',player_unit:'баллы раунда'
    },
    teams:[{id:'fixture-team',name:'Пружинистые',score:700}],
    me:{id:'fixture-player',team_id:'fixture-team'},public_stats:{teams:[],players:[]},
    server_now:new Date().toISOString()
   };
   ctx.room=window.fixture;ctx.gameRenderKey='';
   showScreen('game');renderGame();
  });
  const numbers=page.locator('#gameContent .round-self-summary strong');
  await expect(numbers).toHaveCount(2);
  for(const number of await numbers.all()){
   await expect(number).toHaveText('700');
   const geometry=await number.evaluate(el=>{
    const parent=el.closest('.round-self-summary>div');
    const range=document.createRange();range.selectNodeContents(el);
    const textRect=range.getBoundingClientRect();
    const parentRect=parent.getBoundingClientRect();
    return {top:textRect.top,bottom:textRect.bottom,width:textRect.width,available:parentRect.width};
   });
   expect(geometry.bottom-geometry.top,JSON.stringify({width,geometry})).toBeLessThan(75);
   expect(geometry.width,JSON.stringify({width,geometry})).toBeLessThan(geometry.available+1);
  }
 }
});

test('Answer confirmation remains at bottom without resizing choice buttons or header',async({page})=>{
 for(const [width,height] of [[320,480],[390,844],[667,375]]){
  await page.setViewportSize({width,height});
  await setup(page);
  await question(page,{kind:'single',prompt:'Выберите государство на карте',options:['Россия','Канада','Италия','Франция']});
  await expect(page.locator('html')).toHaveClass(/player-compact/);
  const before=await page.evaluate(()=>{
   const rect=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height}};
   return {
    cards:[...document.querySelectorAll('#gameContent [data-answer]')].map(rect),
    card:rect(document.querySelector('#gameContent')),
    team:rect(document.querySelector('#playerTeamName')),
    footer:rect(document.querySelector('#gameContent .player-answer-confirmation'))
   };
  });
  await page.evaluate(()=>{
   ctx.room.has_answer=true;ctx.gameRenderKey='';renderGame();
   notice('gameNotice','Ответ сохранён.','success');
  });
  await expect(page.locator('.player-responses>.player-answer-confirmation')).toBeVisible();
  await expect(page.locator('.player-responses>.player-answer-confirmation')).toContainText('Ответ принят.');
  await expect(page.locator('#playerAccepted')).toHaveCount(0);
  await expect(page.locator('#playerTeamName')).toBeVisible();
  await expect(page.locator('#gameNotice')).toBeHidden();
  const after=await page.evaluate(()=>{
   const rect=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height}};
   return {
    cards:[...document.querySelectorAll('#gameContent [data-answer]')].map(rect),
    card:rect(document.querySelector('#gameContent')),
    team:rect(document.querySelector('#playerTeamName')),
    footer:rect(document.querySelector('#gameContent .player-answer-confirmation'))
   };
  });
  expect(after.cards).toHaveLength(4);
  for(let i=0;i<4;i++){
   expect(Math.abs(after.cards[i].top-before.cards[i].top)).toBeLessThanOrEqual(1);
   expect(Math.abs(after.cards[i].height-before.cards[i].height)).toBeLessThanOrEqual(1);
  }
  expect(Math.abs(after.card.height-before.card.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.team.height-before.team.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.footer.height-before.footer.height)).toBeLessThanOrEqual(1);
  await fits(page);
 }
});

test('No sending or acceptance popup appears above mobile answer cards',async({page})=>{
 for(const [width,height] of [[320,480],[390,844],[667,375]]){
  await page.setViewportSize({width,height});
  await setup(page);
  await question(page,{kind:'single',prompt:'Кому принадлежит этот государственный флаг?',options:['Армения','Доминика','Камбоджа','Науру']});
  await page.evaluate(()=>{
   const original=ctx.client.rpc.bind(ctx.client);
   window.__releaseAnswer=null;
   ctx.client.rpc=(name,args)=>name==='org_next_answer'
    ?new Promise(resolve=>{window.__releaseAnswer=()=>resolve({data:{accepted:true},error:null})})
    :original(name,args);
  });
  const before=await page.locator('#gameContent [data-answer]').evaluateAll(nodes=>nodes.map(el=>{
   const r=el.getBoundingClientRect();return {top:r.top,height:r.height};
  }));
  await page.locator('#gameContent [data-answer]').first().click();
  await expect.poll(()=>page.evaluate(()=>ctx.answerPending)).toBe(true);
  await expect(page.locator('#gameNotice')).toBeHidden();
  expect(await page.locator('#gameNotice').textContent()).not.toMatch(/Отправляем|Ответ сохран|Ответ принят сервером/);
  const whileSending=await page.locator('#gameContent [data-answer]').evaluateAll(nodes=>nodes.map(el=>{
   const r=el.getBoundingClientRect();return {top:r.top,height:r.height};
  }));
  expect(whileSending).toEqual(before);
  await page.evaluate(()=>window.__releaseAnswer());
  await expect.poll(()=>page.evaluate(()=>ctx.answerPending)).toBe(false);
  await page.evaluate(()=>{ctx.room.has_answer=true;ctx.gameRenderKey='';renderGame()});
  await expect(page.locator('.player-answer-confirmation')).toContainText('Ответ принят.');
  await expect(page.locator('#gameNotice')).toBeHidden();
  const after=await page.locator('#gameContent [data-answer]').evaluateAll(nodes=>nodes.map(el=>{
   const r=el.getBoundingClientRect();return {top:r.top,height:r.height};
  }));
  for(let i=0;i<before.length;i++){
   expect(Math.abs(after[i].top-before[i].top)).toBeLessThanOrEqual(1);
   expect(Math.abs(after[i].height-before[i].height)).toBeLessThanOrEqual(1);
  }
  // Real validation errors remain visible, but are anchored below (never above).
  await page.evaluate(()=>notice('gameNotice','Проверьте соединение.','error'));
  const placement=await page.locator('#gameNotice').evaluate(el=>{
   const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,screen:innerHeight};
  });
  expect(placement.bottom).toBeLessThanOrEqual(placement.screen+1);
  expect(placement.top).toBeGreaterThan(height*.60);
 }
});

test('Chosen answer has pale grey selected state during send, after acceptance and after a read refresh',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await setup(page);
 await question(page,{kind:'flag',prompt:'Какой это флаг?',options:['Армения','Италия','Франция','Науру']});
 await expect(page.locator('#gameContent .option.is-picked')).toHaveCount(0);
 await page.evaluate(()=>{
  window.releaseChoice=null;
  const previous=ctx.client.rpc.bind(ctx.client);
  ctx.client.rpc=(name,args)=>name==='org_next_answer'
   ?new Promise(resolve=>{window.releaseChoice=()=>resolve({data:{accepted:true},error:null})})
   :previous(name,args);
 });
 const before=await page.locator('#gameContent [data-answer]').evaluateAll(items=>items.map(el=>el.getBoundingClientRect().height));
 await page.locator('#gameContent [data-answer="2"]').click();
 const selected=page.locator('#gameContent [data-answer="2"]');
 await expect(selected).toHaveClass(/is-picked/);
 await expect(selected).toHaveAttribute('aria-pressed','true');
 await expect.poll(()=>selected.evaluate(el=>getComputedStyle(el).backgroundColor),{timeout:1600}).toBe('rgb(238, 240, 243)');
 await expect(page.locator('#gameContent .option.is-picked')).toHaveCount(1);
 await expect(page.locator('#gameNotice')).toBeHidden();
 const during=await page.locator('#gameContent [data-answer]').evaluateAll(items=>items.map(el=>el.getBoundingClientRect().height));
 expect(during).toEqual(before);
 await page.evaluate(()=>window.releaseChoice());
 await expect.poll(()=>page.evaluate(()=>ctx.answerPending)).toBe(false);
 await expect(page.locator('#gameContent [data-answer="2"]')).toHaveClass(/is-picked/);
 await expect(page.locator('.player-answer-confirmation')).toContainText('Ответ принят');
 await page.evaluate(()=>{ctx.gameRenderKey='';renderGame()});
 await expect(page.locator('#gameContent [data-answer="2"]')).toHaveClass(/is-picked/);
 await expect(page.locator('#gameNotice')).toBeHidden();
 const after=await page.locator('#gameContent [data-answer]').evaluateAll(items=>items.map(el=>el.getBoundingClientRect().height));
 expect(after).toEqual(before);
 await page.evaluate(()=>{ctx.room.index=1;ctx.room.has_answer=false;ctx.room.ends_at=new Date(Date.now()+60000).toISOString();ctx.gameRenderKey='';renderGame()});
 await expect(page.locator('#gameContent .option.is-picked')).toHaveCount(0);
});

test('Legacy sending or saved status cannot create a top answer notification',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await setup(page);
 await question(page,{kind:'single',prompt:'Выберите ответ',options:['А','Б','В','Г']});
 for(const phrase of ['Отправляем ответ…','Отправка ответа','Ответ записан','Ответ сохранён','Ответ принят сервером']){
  await page.evaluate(value=>notice('gameNotice',value,'error'),phrase);
  await expect(page.locator('#gameNotice')).toBeEmpty();
  await expect(page.locator('#gameNotice')).toBeHidden();
 }
 await page.evaluate(()=>notice('gameNotice','Неверный формат ответа.','error'));
 await expect(page.locator('#gameNotice')).toContainText('Неверный формат ответа.');
 await expect(page.locator('#gameNotice')).toBeVisible();
});

test('Phone keeps answer and ratings visible in main screen; results refresh when arriving late',async({page})=>{
 await page.setViewportSize({width:390,height:750});
 await setup(page);
 await question(page,{kind:'single',prompt:'Какой флаг перед вами?',options:['А','Б','В','Г']},'result');
 await expect(page.locator('#gameContent .player-answer')).toBeVisible();
 await expect(page.locator('#gameContent .personal-results')).toBeVisible();
 await expect(page.locator('#gameContent .personal-results h2')).toContainText(['Скорость команд','Личный рейтинг']);
 await page.locator('#playerMore').click();
 await expect(page.locator('#playerDetails .personal-results')).toBeVisible();
 await expect(page.locator('#gameContent .personal-results')).toBeAttached();
 await page.locator('#playerDetailsClose').click();
 await page.evaluate(()=>{
  ctx.room.phase='intermission';ctx.room.activity={type:'round_stats',title:'Итоги раунда'};
  ctx.room.round_results={teams:[],players:[]};ctx.gameRenderKey='';renderGame();
 });
 await expect(page.locator('#gameContent')).toContainText('Результаты обрабатываются сервером');
 await page.evaluate(()=>{
  ctx.room.round_results={teams:[{id:'team',name:'Гравитационные',score:200}],
    players:[{id:'player',name:'Игрок',score:180}]};
  renderGame(); // Must re-render without manually clearing the cache key.
 });
 await expect(page.locator('#gameContent .round-score-list')).toHaveCount(2);
 await expect(page.locator('#gameContent')).toContainText('Гравитационные');
 await expect(page.locator('#gameContent')).toContainText('Игрок');
});
test('Tap battle freezes five seconds before deadline and drains queued packets',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await setup(page);
 await question(page,{prompt:'Игра',options:['A','B','C','D']});
 await page.evaluate(()=>{
  showScreen('game');
  window.tapFixture={mode:'tug',running:true,card_position:12,
   server_now:new Date().toISOString(),
   ends_at:new Date(Date.now()+6700).toISOString(),
   mine:{team_id:'team-1'},teams:[{id:'team-1',name:'Гравитационные',taps:0,points:0,place:1}],awards:[]};
  window.tapPackets=[];
  const client={rpc:async(name,args)=>{
   if(name==='qwiz_arcade_tap_once'){
    window.tapPackets.push(args);
    await new Promise(resolve=>setTimeout(resolve,75));
    return {data:{ok:true,batch_id:args.p_batch},error:null};
   }
   return {data:window.tapFixture,error:null};
  }};
  QwizArcade.mountPlayer(document.getElementById('gameContent'),
   {code:'ABCDEF12',room_id:'00000000-0000-4000-8000-000000000091',
    activity:{settings:{arcade_mode:'tug'}}},{client});
 });
 const button=page.locator('#gameContent [data-arcade-tap]');
 await expect(button).toBeEnabled();
 for(let i=0;i<14;i++)await button.dispatchEvent('pointerdown',{pointerType:'touch',isPrimary:true});
 await expect.poll(()=>page.locator('#gameContent [data-arcade-personal]').innerText()).toContain('Подтверждено');
 await expect(button).toBeDisabled({timeout:5000});
 await expect.poll(async()=>page.locator('#gameContent [data-arcade-personal]').innerText(),{timeout:4500})
  .toContain('Приём нажатий завершён');
 const packets=await page.evaluate(()=>window.tapPackets);
 expect(packets.length).toBeGreaterThan(0);
 for(const p of packets)expect(p.p_count).toBeLessThanOrEqual(5);
 await expect(page.locator('#gameContent [data-arcade-alert]')).not.toContainText('Не удалось подтвердить часть');
});

test('Two-stage bonus never leaves a blank phone viewport after accepted strategy vote',async({page})=>{
 await page.setViewportSize({width:390,height:800});
 await setup(page);
 await page.evaluate(()=>{
  showScreen('game');
  const now=Date.now();
  const view={code:'ABCDEF12',mode:'tug',running:false,card_position:2,
   server_now:new Date(now).toISOString(),
   started_at:new Date(now-32000).toISOString(),
   ends_at:new Date(now-1000).toISOString(),
   mine:{team_id:'team-a'},awards:[],
   teams:[{id:'team-a',name:'Гравитационные',points:75,taps:75,place:1},
          {id:'team-b',name:'Исследователи',points:48,taps:48,place:2}],
   vote:{winner_team:'team-a',stage:'strategy',strategy:null,
    can_vote:true,open:true,target_name:'Исследователи',my_choice:null,
    vote_ends_at:new Date(now+20000).toISOString(),counts:{}}};
  window.bonusBetweenFixture=view;
  const client={rpc:async(name)=>{
   if(name==='qwiz_vote_boost')return {data:{ok:true},error:null};
   return {data:view,error:null};
  }};
  QwizArcade.mountPlayer(document.getElementById('gameContent'),{
   code:'ABCDEF12',room_id:'00000000-0000-4000-8000-000000000091',
   activity:{settings:{arcade_mode:'tug'}}},{client});
 });
 await expect(page.locator('.arcade-boost-dialog[open]')).toBeVisible();
 await page.locator('[data-boost-choice="support"]').click();
 await expect(page.locator('.arcade-boost-dialog[open]')).toHaveCount(0);
 await expect(page.locator('#gameContent .arcade-player.is-vote-transition')).toBeVisible();
 await expect(page.locator('#gameContent .arcade-player.is-boost-voting')).toHaveCount(0);
 await expect(page.locator('#gameContent .arcade-ranks')).toBeVisible();
 await expect(page.locator('#gameContent')).toContainText('Гравитационные');
 await expect(page.locator('#gameContent')).toContainText('75 тапов');
 await expect(page.locator('#gameContent [data-arcade-vote-transition]')).toBeVisible();
 expect(await page.locator('#gameContent .arcade-ranks').evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThan(60);
});
test('Intro mobile and projector show matching server-timed welcome and countdown',async({page})=>{
 await page.setViewportSize({width:390,height:740});
 await setup(page);
 const endsAt=new Date(Date.now()+8900).toISOString();
 const payload={code:'ABCDEF12',room_id:'00000000-0000-4000-8000-000000000091',
   title:'ОРГ',phase:'intermission',index:0,total:12,ends_at:endsAt,
   activity:{type:'intro',title:'Начало игры'},
   me:{id:'player',team_id:'team-a'},
   team_lobby:{mode:'random',confirmed:true},
   teams:[{id:'team-a',name:'Гравитационные',score:0,players:5},
          {id:'team-b',name:'Исследователи',score:0,players:5}],
   public_stats:{teams:[],players:[]}};
 await page.evaluate(s=>{ctx.room=s;ctx.gameRenderKey='';ctx.clockOffset=0;showScreen('game');renderGame()},payload);
 const intro=page.locator('#gameContent .shared-game-start');
 await expect(intro).toBeVisible();
 await expect(intro).toContainText('Начало игры');
 await expect(intro).toContainText('Гравитационные');
 await expect(intro.locator('#playerCountdown')).toBeVisible();
 expect(Number(await intro.locator('#playerCountdown').innerText())).toBeGreaterThan(0);
 await page.goto(base+'presenter.html?room=ABCDEF12');
 await page.evaluate(s=>{ctx.renderKey='';ctx.offset=0;render(s)},payload);
 const projector=page.locator('#projectionMain .shared-game-start');
 await expect(projector).toBeVisible();
 await expect(projector).toContainText('Начало игры');
 await expect(projector.locator('#countdownNumber')).toBeVisible();
 expect(Number(await projector.locator('#countdownNumber').innerText())).toBeGreaterThanOrEqual(0);
});
test('Captain name input matches the full save button width on phone',async({page})=>{
 await page.setViewportSize({width:390,height:800});
 await setup(page);
 await page.evaluate(()=>{
  ctx.room={code:'ABCDEF12',room_id:'00000000-0000-4000-8000-000000000091',
   title:'ОРГ',phase:'lobby',index:-1,total:12,
   me:{id:'player',team_id:'team-a'},
   team_lobby:{mode:'captain',captains_ready:true,my_captain:true,
    team_count:1,captain_count:1,team_members:[]},
   teams:[{id:'team-a',name:'Гравитационные',position:1,players:1}],
   public_stats:{teams:[],players:[]}};
  ctx.gameRenderKey='';showScreen('game');renderGame();
 });
 await page.locator('#playerMore').click();
 const input=page.locator('#playerDetails #playerTeamPanel [data-captain-name]');
 const button=page.locator('#playerDetails #playerTeamPanel .captain-rename-form button');
 await expect(input).toBeVisible();
 await expect(button).toBeVisible();
 const a=await input.boundingBox(),b=await button.boundingBox();
 expect(Math.abs(a.x-b.x)).toBeLessThanOrEqual(2);
 expect(Math.abs(a.width-b.width)).toBeLessThanOrEqual(2);
 expect(a.width).toBeGreaterThan(280);
});

test('Question and game results stay separated across phone, tablet and desktop',async({page})=>{
 test.setTimeout(90000);
 await page.emulateMedia({reducedMotion:'reduce'});
 const image='https://dimkazantsev.github.io/ORG/next/assets/flags-world/az.svg';
 const flag={kind:'flag',prompt:'Какой стране принадлежит изображённый флаг?',media_url:image,options:['Азербайджан','Турция','Казахстан','Узбекистан']};
 for(const [width,height] of [[372,660],[320,480],[667,375],[768,1024],[1440,900]]){
  await page.setViewportSize({width,height});
  await setup(page);
  const card=page.locator('#gameContent');
  const compact=width<=800;
  for(const q of [flag,...['single','multi','match','order','poll','text','hotspot'].map(kind=>({...flag,kind,media_url:kind==='hotspot'?image:undefined}))]){
   await question(page,q);
   await page.evaluate(()=>{
    const teams=Array.from({length:5},(_,i)=>({id:'team-'+i,name:'Команда '+(i+1),score:100-i*10,members:4,avg_seconds:4+i}));
    const players=Array.from({length:10},(_,i)=>({id:'player-'+i,nickname:'Участник '+(i+1),score:20-i,correct:2}));
    ctx.room.phase='result';ctx.room.answer={text:'Азербайджан'};
    ctx.room.public_stats={teams,players};
    renderGame();
   });
   await expect(card.locator('.personal-results .player-leaderboard li')).toHaveCount(10);
   const pos=await card.evaluate(el=>{
    const r=s=>el.querySelector(s).getBoundingClientRect();
    const [prompt,answer,stats,timer]=['.player-prompt>h1','.player-answer','.personal-results','.player-question-top'].map(r);
    const image=r('.player-prompt .question-frame');
    const overlaps=(a,b)=>a.width>0&&a.height>0&&a.left<b.right-1&&a.right>b.left+1&&a.top<b.bottom-1&&a.bottom>b.top+1;
    return {overlap:overlaps(prompt,answer)||overlaps(prompt,stats)||overlaps(image,answer)||overlaps(image,stats),answerBeforeStats:answer.bottom<=stats.top+1,belowTimer:answer.top>=timer.bottom-1,overflow:getComputedStyle(el).overflowY,horizontalOverflow:el.scrollWidth-el.clientWidth};
   });
   expect(pos.overlap,JSON.stringify({width,height,kind:q.kind,pos})).toBe(false);
   expect(pos.answerBeforeStats).toBe(true);
   expect(pos.belowTimer).toBe(true);
   if(compact)expect(pos.overflow).toBe('auto');
   expect(pos.horizontalOverflow).toBeLessThanOrEqual(1);
   const last=card.locator('.personal-results .player-leaderboard li').last();
   await last.scrollIntoViewIfNeeded();
   await expect(last).toBeInViewport();
   if(compact)expect(await card.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
   await question(page,flag);
   await expect(card.locator('.option').first()).toBeInViewport();
   expect(await card.evaluate(el=>el.scrollTop)).toBe(0);
  }
  await page.evaluate(()=>{
   const teams=Array.from({length:5},(_,i)=>({id:'team-'+i,name:'Команда '+(i+1),score:100-i*10,members:4}));
   const players=Array.from({length:10},(_,i)=>({id:'player-'+i,nickname:'Участник '+(i+1),score:20-i,correct:2}));
   ctx.room.phase='intermission';ctx.room.public_stats={teams,players};ctx.room.activity={type:'round_stats',title:'Итоги раунда'};
   ctx.room.round_results={mode:'tug',teams,players};
   renderGame();
  });
  await expect(card.locator('.round-results-grid .round-score-list')).toHaveCount(2);
  const noRoundOverlap=await card.locator('.round-results-grid .round-score-list').evaluateAll(els=>{
   const [a,b]=els.map(x=>x.getBoundingClientRect());return a.bottom<=b.top+1||a.right<=b.left+1;
  });
  expect(noRoundOverlap,JSON.stringify({width,height})).toBe(true);
  await page.evaluate(()=>{ctx.room.phase='finished';renderGame()});
  await expect(card.locator('.player-final-results .finale-rank-list[aria-label="Личный рейтинг"] li')).toHaveCount(10);
  const last=card.locator('.player-final-results .finale-rank-list[aria-label="Личный рейтинг"] li').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
 }
});

test('Flag drag chip disappears on deadline, interrupted touch and question changes',async({page})=>{
 await page.setViewportSize({width:390,height:690});
 await setup(page);
 const row=rows.find(x=>x.mode==='assemble');
 const q={kind:row.kind,prompt:row.prompt,options:row.options,flag_assembly:row.solution.flag_assembly};
 const ghost=page.locator('.assembly-drag-ghost');
 async function startDrag(){
  await question(page,q);
  await page.evaluate(()=>{
   const source=document.querySelector('[data-assembly-color="0"]');
   const r=source.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
   const send=(type,x,y)=>source.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:7,pointerType:'touch',button:0,clientX:x,clientY:y}));
   send('pointerdown',x,y);send('pointermove',x+16,y-14);
  });
  await expect(ghost).toHaveCount(1);
 }
 await startDrag();
 await question(page,{kind:'single',prompt:'Следующий вопрос',options:['А','Б','В','Г']});
 await expect(ghost).toHaveCount(0);
 for(const reason of ['lostpointercapture','pointercancel','blur','pagehide','resize','deadline','reveal']){
  await startDrag();
  await page.evaluate(reason=>{
   const builder=document.querySelector('[data-assembly-builder]');
   if(reason==='deadline'){ctx.room.ends_at=new Date(Date.now()-100).toISOString();updateClocks();}
   else if(reason==='reveal'){ctx.room.phase='result';ctx.room.answer={text:'Флаг'};renderGame();}
   else if(reason==='blur'||reason==='pagehide'||reason==='resize')window.dispatchEvent(new Event(reason));
   else builder.dispatchEvent(new PointerEvent(reason,{bubbles:true,pointerId:7,pointerType:'touch'}));
  },reason);
  await expect(ghost,reason).toHaveCount(0);
  await expect(page.locator('.is-drop-target'),reason).toHaveCount(0);
 }
 await startDrag();
 await page.evaluate(()=>{
  const slot=document.querySelector('[data-assembly-slot="0"]');const r=slot.getBoundingClientRect();
  window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:7,pointerType:'touch',clientX:r.x+r.width/2,clientY:r.y+r.height/2}));
 });
 await expect(ghost).toHaveCount(0);
 await expect(page.locator('[data-assembly-slot="0"]')).toHaveAttribute('data-value','0');
 await expect(page.locator('[data-submit-rich]')).toBeDisabled();
});

test('Captain QR keeps the preceding scene background and a centered square on compact phones',async({page})=>{
 for(const [width,height] of [[320,568],[390,844],[430,932]]){
  await page.setViewportSize({width,height});await setup(page);
  await page.evaluate(()=>{
   ctx.room={code:'ABCDEF12',room_id:'room',title:'КВИЗ-ПРИЗ',phase:'lobby',index:-1,total:12,me:{id:'player',team_id:'team-a'},team_lobby:{mode:'captain',captains_ready:false,my_captain:true,team_count:1,captain_count:1,team_members:[]},teams:[{id:'team-a',name:'Очень длинное название команды исследователей',position:1,players:1}],public_stats:{teams:[],players:[]}};
   ctx.gameRenderKey='';showScreen('game');renderGame();
  });
  const scene=page.locator('#gameContent>.player-team-building');
  await expect(scene).toBeVisible();
  const background=await scene.evaluate(e=>getComputedStyle(e).backgroundImage);
  await page.evaluate(()=>{ctx.room.team_lobby.captains_ready=true;renderGame()});
  const qr=scene.locator('.captain-scene-qr');
  await expect(qr).toBeVisible();
  await expect.poll(()=>qr.evaluate(e=>{const r=e.getBoundingClientRect(),p=e.closest('.player-team-building').getBoundingClientRect();return Math.abs((r.left+r.right-p.left-p.right)/2)})).toBeLessThanOrEqual(2);
  const bounds=await qr.evaluate(e=>{const r=e.getBoundingClientRect(),p=e.closest('.player-team-building').getBoundingClientRect();return {w:r.width,h:r.height,within:r.top>=p.top-1&&r.bottom<=p.bottom+1,background:getComputedStyle(e.closest('.player-team-building')).backgroundImage}});
  expect(Math.abs(bounds.w-bounds.h)).toBeLessThanOrEqual(1);expect(bounds.w).toBeLessThanOrEqual(221);expect(bounds.w).toBeGreaterThanOrEqual(90);expect(bounds.within).toBe(true);expect(bounds.background).toBe(background);
 }
});

for(const [width,height] of [[320,568],[390,844],[430,932],[768,1024],[1280,720]])test('Captain election geometry and vote at '+width+'x'+height,async({page})=>{
 await page.setViewportSize({width,height});await setup(page);
 await page.evaluate(()=>{
  ctx.room={code:'ABCDEF12',room_id:'room',title:'КВИЗ-ПРИЗ',phase:'lobby',index:-1,total:12,me:{id:'p',team_id:'t'},team_lobby:{mode:'election',confirmed:true,can_vote:true,captains_ready:false,team_count:4,captain_count:1,candidates:[{id:'p',name:'Александр Константинович'},{id:'q',name:'Александра Максимилиановна Константинопольская-СверхдлиннаяФамилия'}]},teams:[{id:'t',name:'Исследователи невероятно длинных междисциплинарных названий команд',position:1,players:2}],public_stats:{teams:[],players:[]}};
  window.QwizLobbyAction=(action,args)=>{if(action==='elect'){ctx.room.team_lobby.my_vote=args.player_id;renderGame()}};
  ctx.gameRenderKey='';showScreen('game');renderGame();
 });
 const ballot=page.locator('#gameContent>.player-captain-election');
 const select=ballot.locator('select'),button=ballot.locator('button');
 await expect(ballot).toBeVisible();await expect(select).toBeVisible();await expect(button).toBeVisible();
 const check=async()=>{
  const bad=await ballot.evaluate(e=>{
   const b=e.getBoundingClientRect(),items=[...e.querySelectorAll(':scope>p,:scope>h1,form label,form select,form button')].map(x=>({el:x,r:x.getBoundingClientRect()}));
   const out=items.filter(({r})=>r.left<b.left-1||r.right>b.right+1||r.left<0||r.right>innerWidth+1).map(({el})=>el.tagName);
   const blocks=[...e.children].map(x=>x.getBoundingClientRect());
   for(let i=1;i<blocks.length;i++)if(blocks[i].top<blocks[i-1].bottom-1)out.push('overlap');
   return {out,overflow:Math.max(document.documentElement.scrollWidth-innerWidth,e.scrollWidth-e.clientWidth)};
  });
  expect(bad.out).toEqual([]);expect(bad.overflow).toBeLessThanOrEqual(1);
 };
 await check();
 await page.screenshot({path:'visual-artifacts/captain-election-'+width+'x'+height+'-before.png'});
 await select.selectOption('q');await button.click();
 await expect(button).toHaveText('Изменить голос');await expect(select).toHaveValue('q');await check();
 await page.screenshot({path:'visual-artifacts/captain-election-'+width+'x'+height+'-voted.png'});
 await page.evaluate(()=>{ctx.room.team_lobby.captains_ready=true;ctx.room.team_lobby.can_vote=false;renderGame()});
 await expect(ballot.locator('h1')).toHaveText('Капитаны избраны');await expect(ballot.locator('form')).toHaveCount(0);await check();
 await page.screenshot({path:'visual-artifacts/captain-election-'+width+'x'+height+'-complete.png'});
});


test('Blind zone leaves exactly the two server-selected options and keeps them frozen after rerender',async({page})=>{
 await page.setViewportSize({width:390,height:844});await setup(page);await question(page,{kind:'single',prompt:'Выберите ответ',options:['А','Б','В','Г']});
 await page.evaluate(()=>{ctx.room.penalty={kind:'blind_zone',allowed_indices:[1,3],remaining:3};ctx.gameRenderKey='';renderGame()});
 const answers=page.locator('#gameContent [data-answer]');await expect(answers).toHaveCount(4);
 await expect(answers.nth(0)).toBeDisabled();await expect(answers.nth(2)).toBeDisabled();await expect(answers.nth(1)).toBeEnabled();await expect(answers.nth(3)).toBeEnabled();
 await page.evaluate(()=>{ctx.gameRenderKey='';renderGame()});await expect(answers.nth(0)).toBeDisabled();await expect(answers.nth(3)).toBeEnabled();
 await expect(page.locator('#gameContent')).toContainText('Слепая зона');
});


test('Blind zone freezes exactly the two unavailable checkboxes in a multi-answer question',async({page})=>{
 await page.setViewportSize({width:390,height:844});await setup(page);await question(page,{kind:'multi',prompt:'Выберите ответы',options:['А','Б','В','Г']});
 await page.evaluate(()=>{ctx.room.penalty={kind:'blind_zone',allowed_indices:[0,2],remaining:2};renderGame()});
 const answers=page.locator('#gameContent [data-multi]');await expect(answers).toHaveCount(4);await expect(answers.nth(0)).toBeEnabled();await expect(answers.nth(1)).toBeDisabled();await expect(answers.nth(2)).toBeEnabled();await expect(answers.nth(3)).toBeDisabled();
});

 test('Topic cover and actual title fit a compact phone',async({page})=>{await page.setViewportSize({width:320,height:568});await setup(page);await page.evaluate(()=>{ctx.room={code:'A1B2C3D4',room_id:'00000000-0000-4000-8000-000000001321',phase:'intermission',index:0,total:5,me:{id:'me',team_id:'t0'},teams:[],activity:{type:'card_intro',title:'Раунд вопросов',topic_name:'Новая тема — длинное название пользовательского раунда'},ends_at:new Date(Date.now()+60000).toISOString()};ctx.gameRenderKey='';showScreen('game');renderGame()});await expect(page.locator('.round-intro h1')).toHaveText('Новая тема — длинное название пользовательского раунда');await expect(page.locator('.round-topic-cover')).toBeVisible();await expect(page.locator('.round-intro-sparks')).toHaveCount(0);const bounds=await page.locator('.round-topic-cover').evaluate(svg=>{const b=svg.getBoundingClientRect(),p=svg.parentElement.getBoundingClientRect();return {square:Math.abs(b.width-b.height)<2,inside:b.left>=p.left&&b.right<=p.right&&b.top>=p.top&&b.bottom<=p.bottom,center:Math.abs(b.x+b.width/2-p.x-p.width/2)<2&&Math.abs(b.y+b.height/2-p.y-p.height/2)<2}});expect(bounds.square&&bounds.inside&&bounds.center).toBe(true);const b=await page.locator('.round-intro h1').boundingBox();expect(b.x).toBeGreaterThanOrEqual(0);expect(b.x+b.width).toBeLessThanOrEqual(322);await page.screenshot({path:'visual-artifacts/topic-cover-phone-custom.png'});});
