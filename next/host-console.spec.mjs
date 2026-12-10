import {test,expect} from '@playwright/test';
const base=(process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/';
const teams=['Космос','Север','Горизонт','Полюс'].map((name,i)=>({id:'team'+i,name,score:240-i*25}));
const people=['Анна Михайлова','Иван Соколов','Лев Ёлкин','Виктория Васильева'].map((nickname,i)=>({nickname,score:80-i*10,position:i+1,answers:6,correct:5-i}));
const room={
 room_id:'sample-room',code:'AABBCCDD',title:'Семинар · ОРГ',phase:'result',index:5,total:12,teams,
 players:people.map((p,i)=>({id:'p'+i,name:p.nickname,team_id:teams[i].id})),
 question:{prompt:'Какой принцип лежит в основе командного решения?'},answers_count:4,
 public_stats:{teams,players:people},ends_at:'2099-01-01T00:00:00Z',control_revision:'fixture'
};
async function boot(page,width=1440){
 const errors=[],liveRequests=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(r.url().includes('.supabase.co/'))liveRequests.push(r.url())});
 await page.route('https://*.supabase.co/**',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};'}));
 await page.setViewportSize({width,height:840});
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto(base+'workspace.html',{waitUntil:'load'});
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(s=>{
  window.roomFixture=s;window.hostCalls=[];window.audioCalls=[];
  const mockState=()=>{
   window.hostCalls.push('state');return {data:{...window.roomFixture,_transition:{action:'none'}}};
  };
  state.db={rpc:async(name,args)=>{
   if(name==='qwiz_projector_settings'){
    window.audioCalls.push(args);
    if(window.audioError)return {error:{message:'Аудио временно недоступно'}};
    return {data:{sound_enabled:args.p_enabled??true,music_enabled:false,volume:args.p_volume??45}};
   }
   if((name==='qwiz_party_state'||name==='qwiz_party_state_read'))return mockState();
   window.hostCalls.push(name);
   if(name==='qwiz_host_slide_deck')return {data:{total:s.total,slides:[
    {kind:'question',index:4,prompt:'Предыдущий вопрос',options:['Альфа','Бета'],correct:1},
    {kind:'question',index:5,prompt:s.question.prompt,options:['Консенсус','Жребий','Чередование','Вето'],correct:0},
    {kind:'question',index:6,prompt:'Следующий вопрос',options:['Дельта','Гамма'],correct:'0'}
   ]}};
   if(name==='qwiz_party_control_checked')return {data:{phase:'result'}};
   return {data:[]};
  },channel:()=>({on(){return this},subscribe(){return this},send:async()=>{}}),removeChannel(){}};
  state.roomCode=s.code;state.room=s;
  section('rooms');$('liveConsole').hidden=false;connection('ready','Тестовые данные');
  let now=Date.now();
  s.ends_at=new Date(now+26000).toISOString();renderLive(s);
  $('liveConsole').scrollIntoView({block:'start',behavior:'instant'});
 },room);
 await expect(page.locator('#moderatorSlides .is-current')).toContainText('командного решения');
 await page.locator('#liveConsole').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
 return {errors,liveRequests};
}
test('Teacher preview tiles and rankings need no extra RPC',async({page})=>{
 const {liveRequests,errors}=await boot(page);
 await expect(page.locator('#moderatorSlides .moderator-slide')).toHaveCount(1);
 const prev=page.locator('#hostSlidePrev'),next=page.locator('#hostSlideNext'),center=page.locator('#hostSlideContent');
 await expect(prev).toContainText('Вопрос №5');
 await expect(next).toContainText('Вопрос №7');
 const [left,middle,right]=await Promise.all([prev.boundingBox(),center.boundingBox(),next.boundingBox()]);
 expect(left.x+left.width).toBeLessThan(right.x);
 expect(left.y).toBe(right.y);
 expect(left.y+left.height).toBeLessThan(middle.y);
 expect(middle.width).toBeGreaterThan(left.width+right.width);
 await expect(page.locator('#hostTeamTop li')).toHaveCount(await page.evaluate(()=>state.room.teams.length));
 await expect(page.locator('#hostPlayerTop li')).toHaveCount(3);
 await expect(page.locator('#liveRoundStats')).toHaveText('Личный рейтинг после вопроса №6');
 const [scene,ranks]=await Promise.all([page.locator('.host-stage').boundingBox(),page.locator('.host-rank').boundingBox()]);
 expect(Math.abs(scene.x-ranks.x)).toBeLessThanOrEqual(1);expect(Math.abs(scene.width-ranks.width)).toBeLessThanOrEqual(1);expect(scene.y+scene.height).toBeLessThan(ranks.y);
 const statistics=await page.locator('.host-statistics').boundingBox(),settings=await page.locator('#hostRoomSettings').boundingBox();
 expect(scene.y+scene.height).toBeLessThan(statistics.y);expect(statistics.y+statistics.height).toBeLessThan(ranks.y);expect(ranks.y+ranks.height).toBeLessThan(settings.y);
 await expect(page.locator('.host-command .live-metrics')).toHaveCount(0);
 await page.screenshot({path:'/tmp/qwiz-host-desktop.png',animations:'disabled'});
 const before=await page.evaluate(()=>window.hostCalls.slice());
 await prev.click();
 await expect(center).toContainText('Предыдущий вопрос');
 await expect(center.locator('.is-correct')).toContainText('Бета');
 await expect(prev).toHaveAttribute('aria-pressed','true');
 await expect(prev).toBeFocused();
 await next.press('Enter');
 await expect(center).toContainText('Следующий вопрос');
 await expect(center.locator('.is-correct')).toContainText('Дельта');
 await expect(next).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'К текущему этапу'}).click();
 await expect(center).toContainText('командного решения');
 await expect(center.getByRole('heading')).toBeFocused();
 await expect(page.locator('#livePhase')).toHaveText('Разбор ответа');
 await page.locator('#hostShowRanks').click();
 const dialog=page.locator('#hostRanksDialog');
 await expect(dialog).toBeVisible();
 await expect(dialog.locator('#liveRanking li')).toHaveCount(4);
 await expect(dialog.locator('#liveRoster li')).toHaveCount(4);
 await dialog.locator('#hostRankSearch').fill('ёлкин');
 await expect(dialog.locator('#liveRoster li')).toHaveCount(1);
 await expect(dialog.locator('#liveRoster')).toContainText('Лев Ёлкин');
 await dialog.locator('#hostRankSearch').fill('горизонт');
 await expect(dialog.locator('#liveRanking li')).toHaveCount(1);
 await expect(dialog.locator('#liveRoster')).toContainText('Ничего не найдено.');
 await dialog.getByRole('button',{name:'Закрыть'}).click();
 await expect(dialog).toBeHidden();
 expect(await page.evaluate(()=>window.hostCalls)).toEqual(before);
 await expect(page.locator('#liveConsole > #hostRoomSettings')).toBeVisible();
 await expect(page.locator('#teamManager')).toBeVisible();
 expect(liveRequests).toEqual([]);expect(errors).toEqual([]);
});
test('Personal scores hold the last revealed question and are not carried to another room',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  const s={...window.roomFixture,phase:'question',index:6,public_stats:{teams:window.roomFixture.teams,players:[]}};
  renderLive(s);
 });
 await expect(page.locator('#hostPlayerTop')).toContainText('Анна Михайлова');
 await expect(page.locator('#liveRoundStats')).toContainText('вопроса №6');
 await page.evaluate(()=>{
  const s={...window.roomFixture,room_id:'new-sample',code:'11223344',phase:'question',index:0,public_stats:{teams:[],players:[]}};
  state.roomCode=s.code;state.room=s;renderLive(s);
 });
 await expect(page.locator('#hostPlayerTop')).not.toContainText('Анна Михайлова');
 await expect(page.locator('#hostPlayerTop')).toContainText('после показа результатов');
});
for(const width of [320,390,768]){
 test('Controls and both ranking cards are usable at '+width+'px',async({page})=>{
  await boot(page,width);
  const actions=page.locator('.host-command .live-actions');
  await expect(page.locator('#liveNext')).toBeEnabled();
  await expect(page.locator('#livePause')).toBeEnabled();
  await expect(page.locator('#liveStart')).toBeHidden();
  await expect(page.locator('#hostRankHeading')).toBeVisible();
  await expect(page.locator('#liveConsole > #hostRoomSettings')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  const y=(await actions.boundingBox()).y;
  if(width<650){
   await page.evaluate(()=>window.scrollBy(0,240));
   expect((await actions.boundingBox()).y).toBeLessThanOrEqual(y+1);
   expect((await page.locator('#liveNext').boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  if(width===390){await page.evaluate(()=>$('liveConsole').scrollIntoView({block:'start',behavior:'instant'}));expect((await page.locator('#liveConsole').boundingBox()).y).toBeLessThanOrEqual(18);await page.screenshot({path:'/tmp/qwiz-host-phone.png',animations:'disabled'});}
  await page.locator('#hostShowRanks').click();
  await expect(page.locator('#hostRanksDialog')).toBeVisible();
  await page.locator('#hostRanksDialog [data-close]').click();
  await expect(page.locator('#hostRanksDialog')).toBeHidden();
   await expect(page.locator('#teamManager')).toBeVisible();
  const outside=await page.evaluate(()=>Array.from(document.querySelectorAll('main *')).filter(n=>{
   const r=n.getBoundingClientRect();
   return r.width>0&&r.right>innerWidth+1&&getComputedStyle(n).position!=='fixed';
  }).slice(0,15).map(n=>[n.id,n.className,n.getBoundingClientRect().right]));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),JSON.stringify(outside)).toBeLessThanOrEqual(1);
 });
}


test('Opening a different room hides the previous ranking and controls until a fresh snapshot arrives',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  const old=state.db.rpc;
  window.roomSwitchReads=[];
  state.db.rpc=(name,args)=>{
   if(args?.p_code!=='1234ABCD'||!['qwiz_party_state','qwiz_party_state_read'].includes(name))return old(name,args);
   window.roomSwitchReads.push(name);
   if(name!=='qwiz_party_state_read')return Promise.resolve({error:{message:'Unexpected legacy room RPC'}});
   return new Promise(resolve=>{window.resolveRoom=()=>resolve({data:{
    ...window.roomFixture,code:'1234ABCD',room_id:'new-room',phase:'lobby',title:'Другая игра',public_stats:{},players:[],
    _transition:{action:'none'}
   }})});
  };
  void selectRoom('1234ABCD');
 });
 await expect(page.locator('.host-live-grid')).toBeHidden();
 await expect(page.locator('#hostRoomSettings')).toBeHidden();
 await expect(page.locator('#liveNext')).toBeHidden();
 await expect.poll(()=>page.evaluate(()=>window.roomSwitchReads)).toEqual(['qwiz_party_state_read']);
 await page.evaluate(()=>window.resolveRoom());
 await expect(page.locator('#activeRoomName')).toHaveText('Другая игра');
 await expect(page.locator('#hostRoomSettings')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.audioCalls.map(x=>x.p_room))).toEqual(['sample-room','new-room']);
 await expect(page.locator('#hostPlayerTop')).not.toContainText('Анна Михайлова');
 await expect(page.locator('#liveStart')).toBeDisabled();
 expect(await page.evaluate(()=>window.roomSwitchReads)).toEqual(['qwiz_party_state_read']);
});

test('Lobby, directory and tools do not stack or repeat',async({page})=>{
 const {liveRequests}=await boot(page,390);
 await page.evaluate(()=>{
  setHostRoomView(true);
  const lobby={...window.roomFixture,phase:'lobby',index:-1,players:[],public_stats:{}};
  state.room=lobby;renderLive(lobby);
 });
 await expect(page.locator('#liveConsole')).toBeVisible();
 await expect(page.locator('#hostRoomDirectory')).toBeHidden();
 await expect(page.locator('.host-stage')).toBeHidden();
 await expect(page.locator('.host-statistics')).toBeVisible();
 await expect(page.locator('.host-rank')).toBeHidden();
 await expect(page.locator('#roomReadiness')).toBeHidden();
 await expect(page.locator('#liveStart')).toHaveAccessibleDescription(/хотя бы один/);
 await expect(page.locator('#livePlayers')).toHaveText('0');
 await page.evaluate(()=>{
  state.room={...state.room,players:window.roomFixture.players};
  renderLive(state.room);
 });
 await expect(page.locator('#liveStart')).toBeEnabled();
 await expect(page.locator('#roomReadiness')).toBeHidden();
 await page.evaluate(()=>{
  state.room={...state.room,total:0,setup_issues:[{title:'Кино',reason:'Нет игровых вопросов'}]};
  renderLive(state.room);
 });
 await expect(page.locator('#roomReadiness')).toBeVisible();
 await expect(page.locator('#roomReadinessText')).toContainText('Нет игровых вопросов');
 await expect(page.locator('#refreshRoomContent')).toBeVisible();
 await expect(page.locator('#liveStart')).toBeDisabled();
 await expect(page.locator('#liveConsole #showRoomProjection')).toHaveCount(1);
 await expect(page.locator('#roomsPage #teamLab')).toHaveCount(0);
 await expect(page.locator('#hostRoomSettings')).toBeVisible();
 await expect(page.locator('#teamManager')).toBeVisible();
 await expect(page.locator('#hostRoomSettings #showRoomProjection')).toHaveCount(0);
 await expect(page.locator('#hostProjectorSound')).toBeVisible();
 await expect(page.getByRole('region',{name:'Настройки комнаты'})).toBeVisible();
 await expect(page.locator('#hostOpenSettings,dialog#hostRoomSettings,details#hostRoomSettings')).toHaveCount(0);
 await expect(page.locator('#teamCountWheel')).toBeVisible();
 await expect(page.locator('#teamCountWheel')).toBeVisible();
 await page.screenshot({path:'/tmp/qwiz-min-lobby-phone.png',animations:'disabled'});
 await page.locator('#hostBackRooms').click();
 await expect(page.locator('#liveConsole')).toBeHidden();
 await expect(page.locator('#hostRoomDirectory')).toBeVisible();
 expect(await page.evaluate(()=>sessionStorage.getItem('qwiz-host-room'))).toBeNull();
 expect(liveRequests).toEqual([]);
});

test('Room settings stay aligned and only save volume once; copied link does not move the panel',async({page})=>{
 await boot(page,390);
 await page.evaluate(()=>{
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>{window.copiedRoomURL=url}}});

 });
 const panel=page.locator('#hostRoomSettings'), range=page.locator('#hostProjectorVolume');
 await expect(range).toBeEnabled();
 const [sound,music,copy]=await Promise.all(
  ['#hostProjectorSound','#hostProjectorMusic','#copyRoomUrl'].map(x=>panel.locator(x).boundingBox()));
 expect(sound.y+sound.height/2).toBe(music.y+music.height/2);
 expect(copy.height).toBe(sound.height);
 expect(await panel.locator('#hostProjectorSound svg').evaluate(n=>getComputedStyle(n).width)).toBe('24px');
 const teamTop=()=>panel.locator('#teamSettings').evaluate(n=>n.getBoundingClientRect().top+scrollY);
 const before=await teamTop();
 await panel.locator('#copyRoomUrl').click();
 await expect(panel.locator('#hostCopyStatus')).toHaveText('Скопировано');
 expect(await teamTop()).toBe(before);
 expect(await page.evaluate(()=>window.copiedRoomURL)).toContain('room=AABBCCDD');
 await expect(panel.locator('#copyRoomUrl')).toHaveText('Ссылка для входа');
 // Multiple keyboard steps coalesce into a single room write.
 await range.press('ArrowDown');
 await range.press('ArrowDown');
 await range.press('ArrowDown');
 await expect.poll(()=>page.evaluate(()=>window.audioCalls)).toEqual([{p_room:'sample-room'},{p_room:'sample-room',p_volume:48}]);
 await expect(range).toHaveAttribute('aria-valuetext','48%');
 await range.evaluate(n=>{n.scrollTop=55*44;n.dispatchEvent(new Event('scroll'));});
 await expect.poll(()=>page.evaluate(()=>window.audioCalls.at(-1))).toEqual({p_room:'sample-room',p_volume:55});
 await expect(range).toHaveAttribute('aria-valuetext','55%');
 await page.waitForTimeout(270);
 expect((await page.evaluate(()=>window.audioCalls)).length).toBe(3);
 await page.screenshot({path:'/tmp/qwiz-wheel-audio.png',animations:'disabled'});
});
test('Room team wheels use local navigation, align actions and hide unsupported elections',async({page})=>{
 await boot(page,1050);
 await page.evaluate(()=>{
  setHostRoomView(true);
  const s={...window.roomFixture,phase:'lobby',index:-1,team_mode:'random',public_stats:{},team_lobby:{mode:'random',confirmed:false}};
  state.room=s;renderLive(s);
 });
 const count=page.locator('#teamCountWheel'),mode=page.locator('#teamModeWheel');
 await expect(count.getByRole('option')).toHaveCount(15);
 await expect(mode.getByRole('option',{name:'Выборы',exact:true})).toHaveCount(0);
 const before=await page.evaluate(()=>window.hostCalls.length);
 await count.press('End');
 await count.press('ArrowUp');
 await expect(page.locator('#teamCount')).toHaveValue('14');
 await count.evaluate(n=>{n.scrollTop=88;n.dispatchEvent(new Event('scroll'));});
 await expect(page.locator('#teamCount')).toHaveValue('3');
 await mode.press('ArrowDown');
 await expect(page.locator('#teamMode')).toHaveValue('captain');
 await expect(page.locator('#teamModeHelp')).toContainText('по QR');
 expect(await page.evaluate(()=>window.hostCalls.length)).toBe(before);
 expect((await page.locator('.team-setup-actions button:visible').evaluateAll(nodes=>nodes.map(n=>Math.round(n.getBoundingClientRect().height)))).every((x,i,a)=>x===a[0])).toBe(true);
 await page.evaluate(()=>{state.room.team_lobby.election_supported=true;renderLive(state.room)});
 await expect(mode.getByRole('option',{name:'Выборы',exact:true})).toHaveCount(1);
 await mode.press('End');
 await expect(page.locator('#teamMode')).toHaveValue('election');
 await expect(page.locator('#teamModeHelp')).toContainText('голосуют');
 await page.screenshot({path:'/tmp/qwiz-compact-teams-wide.png',animations:'disabled'});
 for(const width of [320,390,768,1050,1440]){
  await page.setViewportSize({width,height:850});
  const boxes=()=>page.evaluate(()=>['#teamSettings','#teamCountWheel','#teamModeWheel','#applyTeamSettings','#shuffleTeams','#confirmTeams','#teamGrid'].map(id=>{
   const r=document.querySelector(id).getBoundingClientRect();return [r.x+scrollX,r.y+scrollY,r.width,r.height];
  }));
  await mode.press('Home');
  const random=await boxes();
  await page.locator('[data-team-wheel-next=teamMode]').click();
  await expect(mode.getByRole('option',{name:'Капитаны',selected:true})).toHaveCount(1);
  expect(await boxes()).toEqual(random);
  await page.locator('[data-team-wheel-next=teamMode]').click();
  await expect(mode.getByRole('option',{name:'Выборы',selected:true})).toHaveCount(1);
  expect(await boxes()).toEqual(random);
  expect(random.slice(1,6).map(r=>r[3])).toEqual([44,44,44,44,44]);
  if(width<1300)expect(random[3][1]).toBeGreaterThan(random[2][1]);
  else expect(random[3][1]).toBe(random[2][1]);
  expect(random[3][1]).toBe(random[5][1]);
  expect(await page.evaluate(()=>document.querySelector('#hostRoomSettings').scrollWidth-document.querySelector('#hostRoomSettings').clientWidth)).toBeLessThanOrEqual(1);
  if(width===390||width===1050||width===1440)await page.screenshot({path:'/tmp/qwiz-fauna-teams-'+width+'.png',animations:'disabled'});
 }
 expect(await page.evaluate(()=>window.hostCalls.length)).toBe(before);
});

test('Inline audio recovers after a failed read without reloading the room',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  window.audioError=true;
  const s={...window.roomFixture,room_id:'retry-room',code:'1234ABCD',phase:'lobby',players:[]};
  state.room=s;state.roomCode=s.code;renderLive(s);
 });
 const levels=page.locator('#hostProjectorVolume'),retry=page.locator('#hostRetryAudio');
 await expect(retry).toBeVisible();
 await expect(levels).toBeDisabled();
 await expect(page.locator('#teamCountWheel')).toBeVisible();
 await page.evaluate(()=>{renderLive(state.room);window.audioError=false;});
 expect(await page.evaluate(()=>window.audioCalls.filter(x=>x.p_room==='retry-room'))).toHaveLength(1);
 await retry.click();
 await expect(levels).toBeEnabled();
 await expect(retry).toBeHidden();
 await expect(page.locator('#hostSettingsNotice')).toBeEmpty();
 expect(await page.evaluate(()=>window.audioCalls.filter(x=>x.p_room==='retry-room'))).toEqual([
  {p_room:'retry-room'},{p_room:'retry-room'}
 ]);
});


test('Team settings stay visible on start and the final screen only shows one ranking',async({page})=>{
 await boot(page,390);
 await page.evaluate(()=>{
  state.room={...window.roomFixture,phase:'lobby',index:-1};
  renderLive(state.room);
 });
 await expect(page.locator('#teamSettings')).toBeVisible();
 await page.evaluate(()=>renderLive(state.room));
 await expect(page.locator('#teamSettings')).toBeVisible();
 await page.evaluate(()=>{
  state.room={...state.room,phase:'countdown',index:0};
  renderLive(state.room);
 });
 await expect(page.locator('#teamSettings')).toBeVisible();
 await expect(page.locator('#hostSlidePrev')).toBeVisible();
 const [prev,next]=await Promise.all(['#hostSlidePrev','#hostSlideNext'].map(id=>page.locator(id).boundingBox()));
 expect(prev.x+prev.width).toBeLessThan(next.x);
 expect(prev.y).toBe(next.y);
 await page.evaluate(()=>{
  state.room={...state.room,phase:'finished'};
  renderLive(state.room);
 });
 await expect(page.locator('.host-stage')).toBeHidden();
 await expect(page.getByRole('heading',{name:'Рейтинг',exact:true})).toBeVisible();
 await expect(page.locator('#hostTeamTop li')).toHaveCount(await page.evaluate(()=>state.room.teams.length));
 await expect(page.locator('#teamSettings')).toBeVisible();
});

test('Team explanations and successful actions only show by the relevant hovered or focused control',async({page})=>{
 await boot(page,1440);
 await page.evaluate(()=>{
  const s={...window.roomFixture,phase:'lobby',index:-1,team_mode:'random',
   team_lobby:{mode:'random',confirmed:false}};
  window.roomFixture=s;state.room=s;renderLive(s);
 });
 const help=page.locator('#teamModeTip'), mode=page.locator('#teamModeWheel');
 const success=page.locator('#teamMessage'),shuffle=page.locator('#shuffleTeams');
 await expect(help).toHaveCSS('opacity','0');
 const initial=await page.locator('#teamManager').evaluate(n=>n.offsetHeight);
 await expect(mode).toHaveAccessibleDescription(/случайно/);
 await mode.hover();
 await expect(help).toHaveCSS('opacity','1');
 expect(await page.locator('#teamManager').evaluate(n=>n.offsetHeight)).toBe(initial);
 await page.mouse.move(0,0);
 await expect(help).toHaveCSS('opacity','0');
 await mode.press('Home');
 await expect(help).toHaveCSS('opacity','1');
 await shuffle.click();
 await expect(success).toHaveText('Участники распределены случайно и поровну.');
 await expect(success).toHaveCSS('opacity','1');
 await page.locator('#copyRoomUrl').hover();
 await expect(success).toHaveCSS('opacity','0');
 await page.evaluate(()=>msg('teamMessage','Не удалось сохранить команды.',true));
 await expect(success).toBeVisible();
 await expect(success).toHaveCSS('opacity','1');
});

test('Room settings reserve room for copy confirmation and changing hints without moving the roster',async({page})=>{
 await boot(page,1440);
 await page.evaluate(()=>{
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{}}});
  const s={...window.roomFixture,phase:'lobby',index:-1,team_mode:'random',team_lobby:{mode:'random',confirmed:false}};
  window.roomFixture=s;state.room=s;renderLive(s);
 });
 const measure=()=>page.evaluate(()=>{
  const rect=id=>{const {top,bottom,left,right,height}=document.getElementById(id).getBoundingClientRect();return {top:top+scrollY,bottom:bottom+scrollY,left,right,height};};
  return {strip:rect('teamModeTip'),roster:rect('teamGrid'),confirmation:rect('hostCopyStatus'),form:rect('teamSettings'),button:rect('copyRoomUrl')};
 });
 for(const width of [320,390,1050,1440]){
  await page.setViewportSize({width,height:860});
  await page.mouse.move(2,2);
  await expect(page.locator('#teamModeTip')).toHaveCSS('opacity','0');
  const before=await measure();
  await page.locator('#copyRoomUrl').click();
  await expect(page.locator('#hostCopyStatus')).toHaveText('Скопировано');
  const after=await measure();
  expect(after.confirmation.top).toBeGreaterThan(after.button.bottom);
  expect(after.roster.top-after.confirmation.bottom).toBeGreaterThan(4);
  if(width<500)expect(after.form.top-after.confirmation.bottom).toBeGreaterThan(0);
  await page.locator('#teamModeWheel').hover();
  await expect(page.locator('#teamModeTip')).toHaveCSS('opacity','1');
  const shown=await measure();
  expect(shown.strip.top).toBeGreaterThanOrEqual(shown.form.bottom);
  expect(shown.roster.top-shown.strip.bottom).toBeGreaterThanOrEqual(4);
  expect(shown.roster.top).toBe(before.roster.top);
 }
});

test('Teacher rankings patch only changed rows for 15 teams and 40 participants',async({page})=>{
 await boot(page,390);
 const result=await page.evaluate(()=>{
  const teams=Array.from({length:15},(_,i)=>({id:'t'+i,name:'Команда '+(i+1),score:150-i*5}));
  const players=Array.from({length:40},(_,i)=>({id:'p'+i,nickname:'Участник '+(i+1),position:i+1,score:100-i,answers:8,correct:5}));
  const s={...window.roomFixture,teams,players,public_stats:{teams,players}};
  renderHostRanks(s);$('hostRankSearch').value='';renderFullHostRanks();$('hostRanksDialog').showModal();
  const top=$('hostTeamTop'),full=$('liveRanking'),people=$('liveRoster'),first=full.querySelector('li'),other=first.nextElementSibling,child=other.firstChild;
  const nodes=[top,full,people,$('hostTeamCount'),$('hostPlayerCount')];
  const observer=new MutationObserver(()=>{});for(const n of nodes)observer.observe(n,{subtree:true,childList:true,characterData:true});
  const before=window.hostCalls.length;
  for(let i=0;i<40;i++)renderHostRanks({...s,server_now:String(i)});
  const unchanged=observer.takeRecords().length;
  const changed=s.teams.map((t,i)=>i===0?{...t,score:151}:t);renderHostRanks({...s,teams:changed});
  const retained=first===full.querySelector('li')&&other===first.nextElementSibling&&child===other.firstChild;
  const reorder=changed.map((t,i)=>i===14?{...t,score:200}:t);const oldLast=full.querySelector('li:last-child');renderHostRanks({...s,teams:reorder});
  const reordered=full.querySelector('li')===oldLast&&oldLast.textContent.includes('200');
  observer.disconnect();
  return {unchanged,retained,reordered,teams:full.querySelectorAll('li').length,players:people.querySelectorAll('li').length,requests:window.hostCalls.length-before,teamCount:$('hostTeamCount').textContent,playerCount:$('hostPlayerCount').textContent};
 });
 expect(result).toEqual({unchanged:0,retained:true,reordered:true,teams:15,players:40,requests:0,teamCount:'15',playerCount:'3 из 40'});
});


test('Roulette starts automatically with optional checked Next control',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  const waiting={...window.roomFixture,phase:'intermission',ends_at:new Date(Date.now()+10000).toISOString(),activity:{type:'card_intro',title:'Русская рулетка',settings:{queued_kind:'bonus',queued_settings:{arcade_mode:'blitz'}}},control_revision:'roulette-ready'};
  const old=state.db.rpc;window.rouletteStarts=[];
  state.db.rpc=async(name,args)=>{
   if(name==='qwiz_party_control_checked'){window.rouletteStarts.push(args);window.roomFixture={...waiting,activity:{type:'bonus',title:'Русская рулетка',settings:{arcade_mode:'blitz'}},control_revision:'roulette-running'};return {data:{phase:'intermission'}};}
   if((name==='qwiz_party_state'||name==='qwiz_party_state_read'))return {data:window.roomFixture};
   if(name==='qwiz_host_slide_deck')return {data:{total:12,slides:[{kind:'activity',title:'Previous'},{kind:'activity',title:'Русская рулетка',mode:'blitz'},{kind:'activity',title:'Next'}]}};
   return old(name,args);
  };
  window.roomFixture=waiting;state.room=waiting;renderLive(waiting);
 });
 await expect(page.locator('#liveNext')).toHaveText('Далее');
 await expect(page.locator('#liveNext')).toBeEnabled();
 await expect(page.locator('#livePause')).toBeEnabled();
 await expect(page.locator('#liveQuestion')).toContainText('автоматически');
 await expect(page.locator('#hostSlideContent [data-mini-rules="blitz"]')).toBeVisible();
 await page.locator('#liveNext').click();
 await expect(page.locator('#liveNext')).toHaveText('Далее');
 expect(await page.evaluate(()=>window.rouletteStarts)).toEqual([{p_room:'sample-room',p_action:'next',p_revision:'roulette-ready'}]);
});

for(const width of [320,390,768,1440]){
 test('Compact host stage keeps its height during previews and asynchronous phase changes at '+width+'px',async({page})=>{
  await boot(page,width);
  const viewport=page.locator('#hostSlideContent'),deck=page.locator('#moderatorSlides');
  const before=await deck.boundingBox(),center=await viewport.boundingBox();
  const prev=page.locator('#hostSlidePrev'),next=page.locator('#hostSlideNext');
  const nav=await prev.boundingBox();
  expect(nav.y+nav.height).toBeLessThan(center.y);
  await prev.click();expect((await deck.boundingBox()).height).toBeCloseTo(before.height,0);
  await next.click();expect((await viewport.boundingBox()).height).toBeCloseTo(center.height,0);
  await page.getByRole('button',{name:'К текущему этапу'}).click();
  await page.evaluate(()=>{
   const old=state.db.rpc;
   state.db.rpc=async(name,args)=>{
    if(name==='qwiz_host_slide_deck'){await new Promise(r=>setTimeout(r,300));return {data:{total:12,slides:[{kind:'empty'},{kind:'activity',title:'Секретный код',mode:'sequence_memory'},{kind:'activity',title:'Финал'}]}};}
    return old(name,args);
   };
   const s={...window.roomFixture,phase:'intermission',activity:{type:'card_intro',title:'Секретный код',settings:{arcade_mode:'sequence_memory'}},ends_at:new Date(Date.now()+10000).toISOString()};
   window.roomFixture=s;state.room=s;renderLive(s);
  });
  await expect(viewport).toContainText('Загрузка текущего этапа');
  expect((await deck.boundingBox()).height).toBeCloseTo(before.height,0);
  await expect(viewport.locator('[data-mini-rules="sequence_memory"]')).toBeVisible();
  expect((await deck.boundingBox()).height).toBeCloseTo(before.height,0);
  expect((await viewport.boundingBox()).height).toBeCloseTo(center.height,0);
  expect(await viewport.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  await expect(page.locator('#hostSlidePrev')).toBeHidden();
  await expect(page.locator('#hostSlideNext')).toBeVisible();
  await page.screenshot({path:'/tmp/qwiz-host-compact-'+width+'.png',animations:'disabled'});
 });
}
test('Changing 100 answers does not recreate the 100 roster rows',async({page})=>{
 const {errors,liveRequests}=await boot(page);
 const result=await page.evaluate(()=>{
  const seed=window.roomFixture;
  const teams=Array.from({length:15},(_,i)=>({id:'t-'+i,name:'Команда '+i,score:0,position:i+1,members:6+(i<10?1:0)}));
  const players=Array.from({length:100},(_,i)=>({id:'p-'+i,name:'Участник '+i,team_id:teams[i%15].id,avatar:'fox'}));
  const grid=$('teamGrid'),pool=$('teamPool');
  const s={...seed,phase:'question',answers_count:0,teams,players,public_stats:{teams:[],players:[]},team_effects:[]};
  state.room=s;renderLive(s);
  const row=grid.querySelector('[data-player-id="p-0"]'),select=row.querySelector('select');
  const observer=new MutationObserver(()=>{});
  observer.observe(grid,{childList:true});observer.observe(pool,{childList:true});
  for(let i=1;i<=100;i++){
   const answered=teams.map((t,k)=>({...t,answered:Math.min(t.members,Math.floor((i+14-k)/15)),score:i}));
   state.room={...s,answers_count:i,teams:answered,public_stats:{teams:answered,players:[]}};renderLive(state.room);
  }
  const replacements=observer.takeRecords().length;
  const same=row===grid.querySelector('[data-player-id="p-0"]')&&select===row.querySelector('select');
  const accessible=grid.querySelector('svg').getAttribute('aria-label');
  const liveAnswers=$('liveAnswers').textContent;
  const renamed=teams.map((t,k)=>k? t:{...t,name:'Новое название'});
  renderTeamManager({...s,teams:renamed,players:players.map((p,k)=>k?p:{...p,name:'Ирина',team_id:'t-1'}),team_effects:[{team_id:'t-1',choice:'teamwork',applied_at:'now',points_awarded:2}]});
  const setup={changed:grid.querySelector('[data-drop-team="t-1"] [data-player-id="p-0"]')?.textContent.includes('Ирина'),name:grid.querySelector('h4')?.textContent,effect:grid.textContent.includes('Командный рывок')};
  const currentRow=grid.querySelector('[data-player-id="p-0"]');
  renderTeamManager({...s,code:'11223344'});
  const differentRoom=currentRow!==grid.querySelector('[data-player-id="p-0"]');
  return {replacements,same,accessible,liveAnswers,setup,differentRoom};
 });
 expect(result).toEqual({replacements:0,same:true,accessible:'Лес: 7 из 7 ответили',liveAnswers:'100',setup:{changed:true,name:'Новое название',effect:true},differentRoom:true});
 expect(errors).toEqual([]);expect(liveRequests).toEqual([]);
});
test('A stalled slide preview cannot block moving forward or returning to a previously loaded question',async({page})=>{
 const {errors,liveRequests}=await boot(page);
 await page.evaluate(()=>{
  let deckCalls=0;
  window.deckCalls=()=>deckCalls;
  const old=state.db.rpc;
  state.db.rpc=(name,args)=>{
   if(name!=='qwiz_host_slide_deck')return old(name,args);
   const result={data:{total:12,slides:[{kind:'empty'},{kind:'question',index:state.room.index,prompt:'Этап '+state.room.index,options:['Да','Нет']},{kind:'empty'}]}};
   if([1,3].includes(++deckCalls))return new Promise(resolve=>{window.resolveOldPreview=()=>resolve(result);});
   return Promise.resolve(result);
  };
  window.advancePreview=i=>{
   const s={...window.roomFixture,phase:'question',index:i,question:{prompt:'Фаза '+i}};
   state.room=s;renderLive(s);
  };
  window.advancePreview(6);
  window.advancePreview(7);
 });
 const content=page.locator('#hostSlideContent');
 await expect(content).toContainText('Этап 7',{timeout:2300});
 await page.evaluate(async()=>{
  window.resolveOldPreview();
  await new Promise(r=>setTimeout(r,40));
  window.advancePreview(7);window.advancePreview(7);
 });
 await expect(content).toContainText('Этап 7');
 expect(await page.evaluate(()=>window.deckCalls())).toBe(2);
 await page.evaluate(()=>{window.advancePreview(8);window.advancePreview(7);});
 await expect(content).toContainText('Этап 7');
 await page.evaluate(()=>window.resolveOldPreview());
 await expect(content).toContainText('Этап 7');
 expect(await page.evaluate(()=>window.deckCalls())).toBe(4);
 expect(errors).toEqual([]);expect(liveRequests).toEqual([]);
});
test('A stalled current preview times out without a tight retry loop',async({page})=>{
 const {errors,liveRequests}=await boot(page);
 await page.clock.install();
 await page.evaluate(()=>{
  let requests=0;
  const old=state.db.rpc;
  window.previewRequests=()=>requests;
  state.db.rpc=(name,args)=>{
   if(name!=='qwiz_host_slide_deck')return old(name,args);
   requests++;
   if(requests===1)return {abortSignal(signal){signal.addEventListener('abort',()=>{window.previewAborted=true;});return new Promise(()=>{});}};
   return Promise.resolve({data:{total:12,slides:[{kind:'empty'},{kind:'question',index:6,prompt:'Предпросмотр вернулся',options:['Да','Нет']},{kind:'empty'}]}});
  };
  state.room={...window.roomFixture,phase:'question',index:6};renderLive(state.room);
 });
 const content=page.locator('#hostSlideContent');
 await expect(content).toContainText('Загрузка текущего этапа');
 await page.clock.fastForward(5050);
 await expect(content).toContainText('Сервер не ответил за 5 секунд');
 await page.evaluate(()=>{for(let i=0;i<75;i++)renderLive(state.room);});
 expect(await page.evaluate(()=>[window.previewRequests(),window.previewAborted])).toEqual([1,true]);
 await page.clock.fastForward(2000);
 await page.evaluate(()=>renderLive(state.room));
 await expect(content).toContainText('Предпросмотр вернулся');
 expect(await page.evaluate(()=>window.previewRequests())).toBe(2);
 expect(errors).toEqual([]);expect(liveRequests).toEqual([]);
});

test('Identical lobby and question snapshots do not rewrite team controls',async({page})=>{
 await boot(page);
 const data=await page.evaluate(()=>{
  const s={...window.roomFixture,phase:'lobby',total:3,team_mode:'random',team_lobby:{mode:'random',confirmed:false,election_supported:true}};
  const read=fixture=>{
   renderTeamManager(fixture);
   const nodes=[$('teamSettings'),$('roomReadiness'),$('teamEditHint'),$('confirmTeams'),$('liveStart'),$('liveControlsHint')];
   const observer=new MutationObserver(()=>{});
   for(const node of nodes)observer.observe(node,{subtree:true,childList:true,attributes:true,characterData:true});
   for(let i=0;i<30;i++)renderTeamManager(fixture);
   const records=observer.takeRecords();observer.disconnect();
   return {length:records.length,attributes:records.filter(r=>r.type==='attributes').length};
  };
  const lobby=read(s),question=read({...s,phase:'question'});
  renderTeamManager({...s,team_lobby:{...s.team_lobby,confirmed:true}});
  const confirmed={hidden:$('confirmTeams').hidden,ready:!$('liveStart').disabled,text:$('teamEditHint').textContent};
  return {lobby,question,confirmed};
 });
 expect(data).toEqual({lobby:{length:0,attributes:0},question:{length:0,attributes:0},confirmed:{hidden:true,ready:true,text:'Распределение подтверждено.'}});
});

test('A pending command in another room does not lock Next or publish an obsolete update',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  const old=state.db.rpc;window.commands=[];window.commandReads=[];
  window.releaseCommand={};
  state.db.rpc=(name,args)=>{
   if(name==='qwiz_party_control_checked'){
    window.commands.push([args.p_room,args.p_action]);
    return new Promise(resolve=>window.releaseCommand[args.p_room]=()=>resolve({data:{}}));
   }
   if(name==='qwiz_party_state_read'){
    window.commandReads.push(args.p_code);
    if(args.p_code==='1234ABCD')return Promise.resolve({data:{
     ...window.roomFixture,code:'1234ABCD',room_id:'new-room',title:'Другая игра',_transition:{action:'none'}
    }});
   }
   return old(name,args);
  };
 });
 await page.locator('#liveNext').click();
 await expect.poll(()=>page.evaluate(()=>window.commands)).toEqual([['sample-room','next']]);
 await page.evaluate(()=>{void selectRoom('1234ABCD')});
 await expect(page.locator('#activeRoomName')).toHaveText('Другая игра');
 await expect(page.locator('#liveNext')).toBeEnabled({timeout:1500});
 await page.locator('#liveNext').click();
 await expect.poll(()=>page.evaluate(()=>window.commands)).toEqual([['sample-room','next'],['new-room','next']]);
 await page.evaluate(()=>window.releaseCommand['sample-room']());
 await expect(page.locator('#liveNext')).toBeDisabled();
 await page.evaluate(()=>window.releaseCommand['new-room']());
 await expect(page.locator('#liveNext')).toBeEnabled();
 expect(await page.evaluate(()=>window.commandReads)).toEqual(['1234ABCD','1234ABCD']);
 await expect(page.locator('#activeRoomName')).toHaveText('Другая игра');
});

test('Reopening the same room while Next is pending does not send it twice or display its old error',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{
  const old=state.db.rpc;window.commands=[];window.commandReads=[];
  state.db.rpc=(name,args)=>{
   if(name==='qwiz_party_control_checked'){
    window.commands.push([args.p_room,args.p_action]);
    return new Promise(resolve=>{window.finishOld=()=>resolve({error:{message:'Состояние игры изменилось'}})});
   }
   if(name==='qwiz_party_state_read'){
    window.commandReads.push(args.p_code);
    if(args.p_code==='1234ABCD')return Promise.resolve({data:{
     ...window.roomFixture,code:'1234ABCD',room_id:'new-room',title:'Другая игра',_transition:{action:'none'}
    }});
   }
   return old(name,args);
  };
 });
 await page.locator('#liveNext').click();
 await expect.poll(()=>page.evaluate(()=>window.commands)).toEqual([['sample-room','next']]);
 await page.evaluate(async()=>{await selectRoom('1234ABCD');await selectRoom('AABBCCDD')});
 await expect(page.locator('#activeRoomName')).toHaveText('Семинар · ОРГ');
 await expect(page.locator('#liveNext')).toBeDisabled();
 await page.evaluate(async()=>{await control('next');window.finishOld()});
 await expect(page.locator('#liveNext')).toBeEnabled();
 await expect(page.locator('#liveMessage')).not.toContainText('Состояние игры изменилось');
 const result=await page.evaluate(()=>({commands:window.commands,reads:window.commandReads}));
 expect(result).toEqual({commands:[['sample-room','next']],reads:['1234ABCD','AABBCCDD']});
});
