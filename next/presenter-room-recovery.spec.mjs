import {test,expect} from '@playwright/test';

const base='http://127.0.0.1:8080/next/presenter.html';
const missing='DEAD0001',active='BEEF0002',other='C0DE0003';
test.use({serviceWorkers:'block'});

async function open(page,context,code){
 await context.route('https://**/*',route=>route.abort());
 await page.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',body:`
  window.projectorQA={reads:[],removed:0,status:'ok',scene:'question',listeners:[]};
  window.supabase={createClient:()=>({
   rpc:async(name,args={})=>{
    const f=window.projectorQA;
    f.reads.push({name,code:args.p_code,at:Date.now()});
    if(name==='qwiz_audience_active_room')return {data:null};
    if(name==='qwiz_tick'&&f.status==='tick-denied')return {status:403,error:{code:'42501',message:'Недостаточно прав'}};
    if(name==='qwiz_tick'&&f.status==='tick-hung')return new Promise(resolve=>{f.finishTick=resolve;});
    if(name!=='qwiz_party_projection_read')throw Error('Unexpected RPC '+name);
    if(args.p_code===${JSON.stringify(missing)})return {status:400,error:{code:'P0001',message:'Комната не найдена'}};
    if(f.status==='denied')return {status:403,error:{code:'42501',message:'Нет доступа к комнате'}};
    if(f.status==='server')return {status:503,error:{message:'Maintenance'}};
    if(f.status==='network')throw new TypeError('Failed to fetch');
    return {data:{code:args.p_code,room_id:'fixture-'+args.p_code,title:'Проверка проектора',
     phase:f.scene,index:0,total:1,duration:60,ends_at:new Date(Date.now()+60000).toISOString(),
     question:{kind:'single',prompt:f.status.startsWith('tick-')?'Свежий вопрос':'Какой это экран?',options:['Общий','Личный']},
     teams:[],lobby_teams:[],_transition:{action:f.status.startsWith('tick-')?'tick':'none'}}};
   },
   channel:name=>({topic:'realtime:'+name,on(_type,{event},callback){window.projectorQA.listeners.push({event,callback});return this;},
    subscribe(callback){callback('SUBSCRIBED');return this;}}),
   removeChannel:async()=>{window.projectorQA.removed++;}
  })};`}));
 const time=new Date('2026-12-09T12:00:00Z');
 await page.clock.install({time});
 await page.clock.pauseAt(new Date(+time+50));
 await page.goto(base+'?room='+code);
}
const reads=page=>page.evaluate(()=>window.projectorQA.reads);
function online(){window.dispatchEvent(new Event('online'));}
function burst(){
 for(let i=0;i<20;i++){
  for(const {callback} of window.projectorQA.listeners)callback();
  window.dispatchEvent(new Event('online'));
 }
}

test('Unavailable room tears down both timers and offers a working manual room switch',async({page,context})=>{
 await open(page,context,missing);
 await expect(page.locator('#projectionError')).toContainText('Комната не найдена');
 await expect(page.locator('#projectionCode')).toBeVisible();
 expect(new URL(page.url()).searchParams.has('room')).toBe(false);
 await page.evaluate(burst);
 await page.clock.runFor(22500);
 expect((await reads(page)).map(x=>x.code)).toEqual([missing]);
 expect(await page.evaluate(()=>window.projectorQA.removed)).toBe(1);
 await page.locator('#projectionCode').fill(other);
 await page.locator('#projectionJoin button').click();
 await expect(page.locator('#projectionActiveCode')).toHaveText(other);
 await page.locator('#projectionOpenGame').click();
 await expect(page.locator('#projectionRoom')).toHaveText(other);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
});

test('A permanent authorization failure removes the formerly visible scene and room subscription',async({page,context})=>{
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.status='denied';window.dispatchEvent(new Event('online'));});
 await expect(page.locator('#projectionError')).toContainText('Доступ к комнате закрыт');
 await expect(page.locator('main h1')).not.toHaveText('Какой это экран?');
 await expect(page.locator('#projectionRoom')).toBeEmpty();
 await page.evaluate(burst);
 await page.clock.runFor(60000);
 expect((await reads(page)).map(x=>x.code)).toEqual([active,active]);
 expect(await page.evaluate(()=>window.projectorQA.removed)).toBe(1);
});

test('Transient 503 and network errors preserve the frame, back off, and recover to the new phase',async({page,context})=>{
 await open(page,context,active);
 const frame=page.locator('main h1');
 await expect(frame).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.status='server';window.dispatchEvent(new Event('online'));});
 await expect(page.locator('#projectionError')).toContainText('Пробуем восстановить');
 await expect(frame).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.status='network';});
 await page.evaluate(burst);
 await page.clock.runFor(1500);
 expect(await reads(page)).toHaveLength(2);
 await page.clock.runFor(600);
 await expect.poll(async()=>(await reads(page)).length).toBe(3);
 await expect(frame).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.status='ok';window.projectorQA.scene='result';});
 await page.evaluate(burst);
 await page.clock.runFor(3500);
 expect(await reads(page)).toHaveLength(3);
 await page.clock.runFor(600);
 await expect(page.locator('#projectionError')).toBeHidden();
 await expect(frame).toHaveText('Какой это экран?');
 const calls=await reads(page);
 expect(calls).toHaveLength(4);
 expect(calls[2].at-calls[1].at).toBeGreaterThanOrEqual(2000);
 expect(calls[3].at-calls[2].at).toBeGreaterThanOrEqual(4000);
 expect(await page.evaluate(()=>window.projectorQA.removed)).toBe(0);
 expect(await page.evaluate(()=>ctx.last.phase)).toBe('result');
 await page.evaluate(online);
 await expect.poll(async()=>(await reads(page)).length).toBe(5);
});

test('The backoff is capped and runs as one timer even with reconnect event bursts',async({page,context})=>{
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.status='server';window.dispatchEvent(new Event('online'));});
 await expect(page.locator('#projectionError')).toBeVisible();
 for(const delay of [2000,4000,8000,16000,20000,20000]){
  const before=(await reads(page)).length;
  await page.evaluate(burst);
  await page.clock.runFor(delay-100);
  expect(await reads(page)).toHaveLength(before);
  await page.clock.runFor(100);
  await expect.poll(async()=>(await reads(page)).length).toBe(before+1);
 }
 expect(await page.evaluate(()=>window.projectorQA.removed)).toBe(0);
});

test('A finished room stops routine reads but still handles explicit and realtime refreshes',async({page,context})=>{
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.scene='finished';window.dispatchEvent(new Event('online'));});
 await expect(page.locator('.projection-finale')).toBeVisible();
 await page.clock.runFor(22500);
 expect(await reads(page)).toHaveLength(2);
 await page.evaluate(online);
 await expect.poll(async()=>(await reads(page)).length).toBe(3);
 await page.evaluate(()=>{
  window.projectorQA.scene='question';
  window.projectorQA.listeners.find(x=>x.event==='phase').callback();
 });
 await page.clock.runFor(700);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 expect(await reads(page)).toHaveLength(4);
 await page.clock.runFor(7600);
 await expect.poll(async()=>(await reads(page)).length).toBe(5);
});


test('A denied transition does not eject a projector that still has read access',async({page,context})=>{
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.status='tick-denied';window.dispatchEvent(new Event('online'));});
 await expect(page.locator('main h1')).toHaveText('Свежий вопрос');
 await expect(page.locator('#projectionError')).toBeHidden();
 expect((await reads(page)).map(x=>x.name)).toEqual(['qwiz_party_projection_read','qwiz_party_projection_read','qwiz_tick']);
 expect(await page.evaluate(()=>window.projectorQA.removed)).toBe(0);
 await page.evaluate(()=>{window.projectorQA.status='ok';window.dispatchEvent(new Event('online'));});
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 expect(await reads(page)).toHaveLength(4);
});

test('A stalled transition releases a confirmed projector frame after its own two-second budget',async({page,context})=>{
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.status='tick-hung';window.dispatchEvent(new Event('online'));});
 await expect.poll(async()=>(await reads(page)).at(-1)?.name).toBe('qwiz_tick');
 await page.clock.runFor(1999);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.clock.runFor(1);
 await expect(page.locator('main h1')).toHaveText('Свежий вопрос');
 await expect(page.locator('#projectionError')).toBeHidden();
 await page.evaluate(()=>window.projectorQA.finishTick({data:true}));
 expect((await reads(page)).map(x=>x.name)).toEqual(['qwiz_party_projection_read','qwiz_party_projection_read','qwiz_tick']);
 await page.evaluate(()=>{window.projectorQA.status='ok';window.dispatchEvent(new Event('online'));});
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 expect(await reads(page)).toHaveLength(4);
});

test('Projector reconnect supersedes an obsolete pending snapshot without blanking the stage',async({page,context})=>{
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 const epoch=await page.evaluate(()=>{
  const original=ctx.client.rpc;
  window.pendingProjectionCalls=0;
  ctx.client.rpc=(name,args)=>{
   if(name==='qwiz_party_projection_read'&&++window.pendingProjectionCalls===1)return {abortSignal(signal){
    window.projectionAbortSignal=signal;
    return new Promise(resolve=>{window.completeOldProjection=()=>resolve({data:{...ctx.last,phase:'question',index:9},error:null});});
   }};
   return original(name,args);
  };
  window.dispatchEvent(new Event('online'));
  return ctx.connectionEpoch||0;
 });
 await expect.poll(()=>page.evaluate(()=>window.pendingProjectionCalls)).toBe(1);
 await context.setOffline(true);
 await expect.poll(()=>page.evaluate(()=>ctx.connectionEpoch)).toBe(epoch+1);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.projectorQA.scene='result'});
 await context.setOffline(false);
 await page.clock.runFor(500);
 await expect.poll(()=>page.evaluate(()=>ctx.last.phase),{timeout:2000}).toBe('result');
 await page.evaluate(()=>window.completeOldProjection());
 expect(await page.evaluate(()=>[window.pendingProjectionCalls,window.projectionAbortSignal.aborted,ctx.last.phase])).toEqual([2,true,'result']);
});

test('A pending projector read leaves queued work until the window is visible again',async({page,context})=>{
 await page.addInitScript(()=>{
  window.fixtureHidden=false;
  Object.defineProperty(document,'hidden',{get:()=>window.fixtureHidden});
 });
 await open(page,context,active);
 const frame=page.locator('main h1');
 await expect(frame).toHaveText('Какой это экран?');
 await page.evaluate(()=>{
  const original=ctx.client.rpc;
  let hold=true;
  ctx.client.rpc=(name,args)=>{
   if(!hold||name!=='qwiz_party_projection_read')return original(name,args);
   hold=false;
   const oldResponse=original(name,args);
   return new Promise(resolve=>window.releaseProjectorRead=()=>resolve(oldResponse));
  };
  window.firstProjectorRead=refresh();
 });
 await expect.poll(async()=>(await reads(page)).length).toBe(2);
 await page.evaluate(()=>window.projectorQA.listeners.find(l=>l.event==='phase').callback());
 await page.clock.runFor(650);
 expect(await page.evaluate(()=>ctx.refreshQueued)).toBe(true);
 await page.evaluate(async()=>{
  window.fixtureHidden=true;document.dispatchEvent(new Event('visibilitychange'));
  window.projectorQA.scene='result';
  window.releaseProjectorRead();await window.firstProjectorRead;
 });
 await page.clock.runFor(1000);
 expect(await reads(page)).toHaveLength(2);
 await expect(frame).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.fixtureHidden=false;document.dispatchEvent(new Event('visibilitychange'))});
 await expect.poll(async()=>(await reads(page)).length).toBe(3);
});

test('The background projector waits until it is visible to read after a network reconnect',async({page,context})=>{
 await page.addInitScript(()=>{
  window.fixtureHidden=false;
  Object.defineProperty(document,'hidden',{get:()=>window.fixtureHidden});
 });
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(()=>{window.fixtureHidden=true;document.dispatchEvent(new Event('visibilitychange'))});
 await context.setOffline(true);
 await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false);
 await context.setOffline(false);
 await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(true);
 await page.clock.runFor(1200);
 expect(await reads(page)).toHaveLength(1);
 await page.evaluate(()=>{window.fixtureHidden=false;document.dispatchEvent(new Event('visibilitychange'))});
 await expect.poll(async()=>(await reads(page)).length).toBe(2);
});

test('Projector advances round standings promptly at zero without waiting for a socket event',async({page,context})=>{
 await open(page,context,active);
 await expect(page.locator('main h1')).toHaveText('Какой это экран?');
 await page.evaluate(code=>{
  window.boundaryTrace=[];
  const deadline=new Date(Date.now()+3200).toISOString();
  ctx.client.rpc=async(name)=>{
   window.boundaryTrace.push([name,Date.now()]);
   const due=Date.now()>=Date.parse(deadline);
   const common={code,room_id:'fixture-'+code,index:0,total:2,title:'Тест перехода',teams:[],server_now:new Date().toISOString()};
   if(name==='qwiz_party_projection'&&due)return {data:{...common,index:1,phase:'question',
    question:{kind:'single',prompt:'Следующий вопрос',options:['Да','Нет']},ends_at:new Date(Date.now()+60000).toISOString()},error:null};
   return {data:{...common,phase:'intermission',activity:{type:'round_stats'},round_results:{teams:[],players:[]},
    ends_at:deadline,_transition:{action:'legacy'}},error:null};
  };
  return refresh();
 },active);
 await expect(page.locator('main h1')).toHaveText('Итоги раунда');
 await page.clock.runFor(1500);
 expect.soft(await page.locator('#projectorResultCountdown').textContent()).toBe('2');
 await page.clock.runFor(2100);
 expect.soft(await page.locator('main h1').textContent()).toBe('Следующий вопрос');
 expect(await page.evaluate(()=>window.boundaryTrace.map(x=>x[0]))).toEqual([
  'qwiz_party_projection_read','qwiz_party_projection','qwiz_party_projection_read','qwiz_party_projection'
 ]);
});
