import {test,expect} from '@playwright/test';

const base='http://127.0.0.1:8080/next/';
const code='ABCDEF12';
const player={id:'device-player',team_id:'t'};
const room={code,room_id:'room',title:'Игра',phase:'lobby',index:-1,total:2,me:player,teams:[]};

async function mockRoom(context,{start='active',user='same-device'}={}){
 const calls=[];
 let status=start;
 await context.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',
  body:`window.supabase={createClient:()=>({
   auth:{getSession:async()=>({data:{session:${JSON.stringify(user?{user:{id:user}}:null)}}})},
   rpc:async(name)=>await (await fetch('/mock-test-rpc/'+name)).json(),
   channel:name=>({topic:"realtime:"+name,on(){return this},subscribe(){return this}}),
   removeChannel(){}
  })};`
 }));
 await context.route('**/mock-test-rpc/*',async route=>{
  const name=new URL(route.request().url()).pathname.split('/').at(-1);
  calls.push(name);
  let data=true,error=null;
  if(name==='qwiz_student_identity')data={registered:true,full_name:'Игрок'};
  if(name==='qwiz_party_state'){
   if(status==='active')data=room;
   if(status==='removed'){data=null;error={message:'Нет доступа к комнате'};}
   if(status==='no-player') data={...room,host:true,me:null};
   if(status==='transient'){data=null;error={message:'Network request failed'};}
  }
  await route.fulfill({json:{data,error}});
 });
 return {calls,status:value=>{status=value;}};
}

const mark=page=>page.addInitScript(({code})=>{
 if(!sessionStorage.getItem('resume-test-boot')){
  sessionStorage.setItem('resume-test-boot','1');
  localStorage.setItem('org2:player-room',JSON.stringify({code,user:'same-device'}));
 }
},{code});

test.use({serviceWorkers:'block'});

test('a reload restores the same player from one snapshot, not an invitation join',async({page,context})=>{
 const mock=await mockRoom(context);
 await mark(page);
 await page.goto(base+'?room='+code);
 await expect(page.locator('#gameView')).toBeVisible();
 expect(new URL(page.url()).searchParams.has('room')).toBe(false);
 expect(await page.evaluate(()=>ctx.room.me.id)).toBe(player.id);
 await page.reload();
 await expect(page.locator('#gameView')).toBeVisible();
 expect(await page.evaluate(()=>ctx.room.me.id)).toBe(player.id);
 expect(mock.calls).toEqual(['qwiz_party_state','qwiz_party_state']);
});

test('transient failure uses existing reconnect backoff and the original player',async({page,context})=>{
 const mock=await mockRoom(context,{start:'transient'});
 await page.clock.install();
 await mark(page);
 await page.goto(base);
 await expect.poll(()=>mock.calls.length).toBe(1);
 await expect(page.locator('#homeView')).toBeVisible();
 await expect(page.locator('#resumeGame')).toBeVisible();
 mock.status('active');
 await page.clock.runFor(2800);
 await expect(page.locator('#gameView')).toBeVisible();
 expect(mock.calls).toEqual(['qwiz_party_state','qwiz_party_state']);
});

for(const start of ['removed','no-player']){
 test('expired membership / host-only state cannot resume: '+start,async({page,context})=>{
  const mock=await mockRoom(context,{start});
  await mark(page);
  await page.goto(base+'?room='+code);
  await expect(page.locator('#joinNotice')).toContainText('Вход в эту игру больше недоступен');
  await expect(page.locator('#gameView')).toBeHidden();
  expect(new URL(page.url()).searchParams.has('room')).toBe(false);
  expect(await page.evaluate(()=>localStorage.getItem('org2:player-room'))).toBeNull();
  await page.reload();
  await expect.poll(()=>mock.calls.length).toBe(2);
  expect(mock.calls).toEqual(['qwiz_party_state','org_quiz_is_admin_check']);
 });
}

test('another Supabase identity cannot silently take over the stored membership',async({page,context})=>{
 const mock=await mockRoom(context,{user:'other-device-user'});
 await mark(page);
 await page.goto(base);
 await expect.poll(()=>mock.calls.length).toBe(1);
 await expect(page.locator('#gameView')).toBeHidden();
 expect(mock.calls).toEqual(['org_quiz_is_admin_check']);
});

test('explicit leave clears the marker and does not automatically return',async({page,context})=>{
 const mock=await mockRoom(context);
 await mark(page);
 await page.goto(base);
 await expect(page.locator('#gameView')).toBeVisible();
 await page.locator('#leaveGame').click();
 await expect(page.locator('#homeView')).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem('org2:player-room'))).toBeNull();
 await page.reload();
 await expect.poll(()=>mock.calls.length).toBe(2);
 await expect(page.locator('#gameView')).toBeHidden();
 expect(mock.calls).toEqual(['qwiz_party_state','org_quiz_is_admin_check']);
});

test('a fresh team QR is honored once for a student already in the same room',async({page,context})=>{
 const mock=await mockRoom(context);
 await mark(page);
 await page.goto(base+'?room='+code+'&team=00000000-0000-4000-8000-000000000001');
 await expect(page.locator('#gameView')).toBeVisible();
 expect(new URL(page.url()).searchParams.has('team')).toBe(false);
 await page.reload();
 await expect(page.locator('#gameView')).toBeVisible();
 expect(mock.calls).toEqual(['qwiz_student_identity','qwiz_join_team','qwiz_party_state','qwiz_party_state']);
});

test('captain ballot renders only own team candidates and skips repeated vote',async({page,context})=>{
 await mockRoom(context);
 await mark(page);
 await page.goto(base);
 await expect(page.locator('#gameView')).toBeVisible();
 await page.evaluate(()=>{
  const team={id:'own',name:'Горизонт',score:0};
  ctx.room={...ctx.room,teams:[team],me:{id:'device-player',team_id:team.id},
   team_lobby:{mode:'election',confirmed:true,captains_ready:false,can_vote:true,captain_count:0,team_count:2,
    candidates:[{id:'a',name:'Анна'},{id:'b',name:'Борис'}]}};
  window.ballots=[];window.QwizLobbyAction=async(action,args)=>{
   window.ballots.push({action,args});ctx.room.team_lobby.my_vote=args.player_id;renderGame();
  };
  renderGame();
 });
 const ballot=page.locator('[data-captain-election]');
 await expect(ballot.locator('option')).toHaveCount(3);
 await ballot.locator('select').selectOption('b');
 await ballot.getByRole('button',{name:'Проголосовать'}).click();
 await expect(ballot.getByRole('button',{name:'Изменить голос'})).toBeVisible();
 await ballot.getByRole('button',{name:'Изменить голос'}).click();
 expect(await page.evaluate(()=>window.ballots)).toEqual([{action:'elect',args:{player_id:'b'}}]);
 await page.evaluate(()=>{ctx.room.team_lobby.captains_ready=true;ctx.room.team_lobby.can_vote=false;renderGame();});
 await expect(ballot).toBeHidden();
 await expect(page.locator('.player-captain-election h1')).toHaveText('Капитаны избраны');
});
