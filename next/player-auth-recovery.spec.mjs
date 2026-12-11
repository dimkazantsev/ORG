import {test,expect} from '@playwright/test';

const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080';
const code='ABCDEF12', markerKey='org2:player-room';
test.use({serviceWorkers:'block'});

async function setup(page,context,{plan=['same'],isolated=[],mark=true,url='',storedIsolated=false}={}){
 await context.route('https://**/*',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:`
  const plan=${JSON.stringify(plan)}, alternate=${JSON.stringify(isolated)};
  window.authTrace=[];window.resumeCalls=[];
  const data=id=>({data:{session:id?{user:{id,is_anonymous:id!=='owner',email:id==='owner'?'teacher@example.org':null}}:null}});
  window.supabase={createClient:(u,k,options)=>{
   const split=!!options?.auth?.storageKey;
   let identity=null;
   return {
    auth:{getSession:async()=>{
     window.authTrace.push(split?'split':'primary');
     const list=split?alternate:plan, next=list.length>1?list.shift():list[0];
     if(next==='error')return {data:{session:null},error:{message:'Timed out'}};
     if(next==='hang')return new Promise(resolve=>window.finishAuth=()=>{identity='same';resolve(data(identity));});
     identity=next||null;return data(identity);
    },signInAnonymously:async()=>{window.resumeCalls.push(['NEW_SESSION',identity]);throw Error('Unexpected')}},
    rpc:async(name)=>{
     window.resumeCalls.push([name,identity]);
     if(name==='org_quiz_is_admin_check')return {data:identity==='owner'};
     if(name==='qwiz_party_state_read'&&identity==='same')return {data:{code:'ABCDEF12',room_id:'room',title:'Своя игра',phase:'lobby',index:-1,total:1,me:{id:'kept-player',team_id:'kept-team'},teams:[],_transition:{action:'none'}},error:null};
     if(name==='qwiz_party_state_read')return {data:null,error:{message:'Нет доступа к комнате'}};
     return {data:{registered:false},error:null};
    },
    channel:name=>({topic:'realtime:'+name,on(){return this},subscribe(){return this}}),removeChannel(){}
   };
  }};
 `}));
 await page.addInitScript(({code,mark,storedIsolated})=>{
  if(mark)localStorage.setItem('org2:player-room',JSON.stringify({code,user:'same'}));
  if(storedIsolated)localStorage.setItem('qwiz-player-auth-v1','existing-marker');
 },{code,mark,storedIsolated});
 await page.clock.install({time:new Date('2026-12-11T00:00:00Z')});
 await page.goto(origin+'/next/'+url);
 await expect.poll(()=>page.evaluate(()=>window.authTrace?.length||0)).toBeGreaterThan(0);
}
const reads=page=>page.evaluate(()=>window.resumeCalls);

for(const incident of ['error',null]){
 test('restores same member after transient auth '+incident,async({page,context})=>{
  await setup(page,context,{plan:[incident,'same']});
  await expect(page.locator('#gameView')).toBeHidden();
  await page.clock.runFor(2500);
  await expect(page.locator('#gameView')).toBeVisible({timeout:2000});
  expect(await page.evaluate(()=>[ctx.room.me.id,ctx.room.me.team_id])).toEqual(['kept-player','kept-team']);
  expect(await reads(page)).toEqual([['qwiz_party_state_read','same']]);
 });
}

test('retries a held SDK request without making another auth call or using stale results',async({page,context})=>{
 await setup(page,context,{plan:['hang']});
 await page.clock.runFor(6500);
 await expect(page.locator('#joinNotice')).toContainText('Восстанавливаем сохранённый вход');
 await expect(page.locator('#gameView')).toBeHidden();
 expect(await page.evaluate(()=>window.authTrace)).toEqual(['primary']);
 await page.evaluate(()=>window.finishAuth());
 await expect(page.locator('#gameView')).toBeVisible({timeout:2000});
 expect(await reads(page)).toEqual([['qwiz_party_state_read','same']]);
});

test('a stale isolated session does not block the already bound anonymous identity',async({page,context})=>{
 await setup(page,context,{plan:['same'],isolated:[null],storedIsolated:true});
 await expect(page.locator('#gameView')).toBeVisible({timeout:2000});
 expect(await page.evaluate(()=>window.authTrace)).toEqual(['primary']);
 expect(await reads(page)).toEqual([['qwiz_party_state_read','same']]);
});

test('a new identity after retry cannot restore the stored player or create a new membership',async({page,context})=>{
 await setup(page,context,{plan:['error','other']});
 await page.clock.runFor(2500);
 await expect.poll(()=>page.evaluate(()=>window.authTrace.length)).toBe(2);
 await expect(page.locator('#gameView')).toBeHidden();
 expect(await reads(page)).toEqual([['org_quiz_is_admin_check','other']]);
 expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).user,markerKey)).toBe('same');
});

test('a different explicit room invitation is never replaced by a remembered room',async({page,context})=>{
 await setup(page,context,{plan:['error','same'],url:'?room=1122AAEE'});
 await page.clock.runFor(20000);
 await expect(page.locator('#gameView')).toBeHidden();
 await expect(page.locator('#joinCode')).toHaveValue('1122AAEE');
 expect(await page.evaluate(()=>window.authTrace)).toEqual(['primary']);
 expect(await reads(page)).toEqual([]);
});

test('missing session ends bounded recovery without creating an account',async({page,context})=>{
 await setup(page,context,{plan:[null]});
 await page.clock.runFor(25000);
 await expect(page.locator('#gameView')).toBeHidden();
 expect(await reads(page)).toEqual([]);
 expect(await page.evaluate(()=>window.authTrace.length)).toBe(4);
 expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).user,markerKey)).toBe('same');
});

test('late auth cannot replace a room that the user started entering',async({page,context})=>{
 await setup(page,context,{plan:['hang']});
 await page.locator('#joinCode').fill('1122AAEE');
 await page.evaluate(()=>window.finishAuth());
 await page.clock.runFor(2500);
 await expect(page.locator('#joinCode')).toHaveValue('1122AAEE');
 await expect(page.locator('#gameView')).toBeHidden();
 expect(await reads(page)).toEqual([]);
});

test('retry does not revive membership when the browser marker was cleared',async({page,context})=>{
 await setup(page,context,{plan:['error','same']});
 await page.evaluate(key=>localStorage.removeItem(key),markerKey);
 await page.clock.runFor(10000);
 await expect(page.locator('#gameView')).toBeHidden();
 expect(await reads(page)).toEqual([]);
 expect(await page.evaluate(()=>window.authTrace.length)).toBe(1);
});
