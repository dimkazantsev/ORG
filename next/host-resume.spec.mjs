import {test,expect} from '@playwright/test';

test.use({serviceWorkers:'block'});
const base=(process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080')+'/next/workspace.html';
const saved='CAFE0001', linked='CAFE0002', old='CAFE0003';
const key='qwiz-studio-last-opened-room-v1:teacher-A';
const fixture=code=>({code,room_id:code,host:true,title:'Комната '+code,phase:'lobby',total:3, index:-1,teams:[],players:[]});
async function mock(page,{known=[saved,linked],seed=saved,section=null,status='Комната не найдена',legacy=false}={}){
 const log=[];
 await page.context().route('https://cdn.jsdelivr.net/**',route=>route.fulfill({
  contentType:'application/javascript',
  body:`window.supabase={createClient:()=>({
   auth:{getSession:async()=>({data:{session:{user:{id:'teacher-A'}}}})},
   rpc:(name,args)=>fetch('/__host_rpc/'+name,{method:'POST',body:JSON.stringify(args||{})}).then(r=>r.json()),
   channel:()=>({on(){return this},subscribe(fn){fn('SUBSCRIBED');return this},send:async()=>{}}),
   removeChannel(){}
  })};`
 }));
 await page.context().route('**/__host_rpc/**',async route=>{
  const command=new URL(route.request().url()).pathname.split('/').at(-1);
  const input=route.request().postDataJSON();
  log.push([command,input.p_code||null]);
  let data=[],error=null;
  if(command==='org_quiz_is_admin_check')data=true;
  if(command==='qwiz_studio')data={topics:[],builds:[]};
  if(command==='qwiz_host_rooms')data=known.map(fixture);
  if(command==='qwiz_clear_finished_rooms')data={count:0};
  if(command==='qwiz_party_state_read'||command==='qwiz_party_state'){
   if(command==='qwiz_party_state_read'&&legacy){data=null;error={code:'PGRST202',message:'RPC unavailable'};}
   else if(command==='qwiz_party_state'&&!legacy){data=null;error={message:'Unexpected legacy room RPC'};}
   else if(known.includes(input.p_code))data={...fixture(input.p_code),_transition:{action:'none'}};
   else{data=null;error={message:status};}
  }
  await route.fulfill({json:{data,error}});
 });
 await page.addInitScript(({key,seed,section})=>{
  if(sessionStorage.getItem('host-resume-test-initialized'))return;
  sessionStorage.setItem('host-resume-test-initialized','1');
  if(seed)localStorage.setItem(key,seed);
  if(section)sessionStorage.setItem('qwiz-studio-position-v3',JSON.stringify({section}));
 },{key,seed,section});
 return log;
}
const calls=(log,name)=>log.filter(([command])=>command===name).map(([,arg])=>arg);
async function opened(page,code){
 await expect(page.locator('#activeRoomName')).toHaveText('Комната '+code);
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await expect(page.locator('#liveConsole')).toBeVisible();
 await expect(page.locator('#hostRoomDirectory')).toBeHidden();
}

test('known last room opens on ordinary entry without loading a directory or repeating the snapshot',async({page})=>{
 const log=await mock(page);
 await page.goto(base);
 await opened(page,saved);
 await page.waitForTimeout(800); // The initial socket-subscribe must not duplicate the fresh read.
 expect(calls(log,'qwiz_party_state_read')).toEqual([saved]);
 expect(calls(log,'qwiz_party_state')).toHaveLength(0);
 expect(calls(log,'qwiz_host_rooms')).toHaveLength(0);
 expect(calls(log,'qwiz_clear_finished_rooms')).toHaveLength(0);
});

test('an explicit room link overrides saved room and saved builder',async({page})=>{
 const log=await mock(page,{section:'builder'});
 await page.goto(base+'?room='+linked.toLowerCase()+'#builder');
 await opened(page,linked);
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(linked);
 expect(calls(log,'qwiz_party_state_read')).toEqual([linked]);
 expect(calls(log,'qwiz_host_rooms')).toHaveLength(0);
});

test('removed remembered room falls back to the directory with one load',async({page})=>{
 const log=await mock(page,{seed:old});
 await page.goto(base);
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await expect(page.locator('#hostRoomDirectory')).toBeVisible();
 await expect(page.locator('#launchMessage')).toContainText('Комната не найдена');
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBeNull();
 expect(calls(log,'qwiz_party_state_read')).toEqual([old]);
 expect(calls(log,'qwiz_host_rooms')).toHaveLength(1);
});

test('temporary failed direct link does not erase another last room',async({page})=>{
 const log=await mock(page,{status:'Network request failed'});
 await page.goto(base+'?room='+old);
 await expect(page.locator('#hostRoomDirectory')).toBeVisible();
 await expect(page.locator('#launchMessage')).toContainText('Network request failed');
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(saved);
 expect(calls(log,'qwiz_party_state_read')).toEqual([old]);
});

test('the back button keeps explicit directory after an ordinary refresh',async({page})=>{
 const log=await mock(page);
 await page.goto(base);
 await opened(page,saved);
 await page.locator('#hostBackRooms').click();
 await expect(page.locator('#hostRoomDirectory')).toBeVisible();
 await page.reload();
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await expect(page.locator('#hostRoomDirectory')).toBeVisible();
 expect(calls(log,'qwiz_party_state_read')).toEqual([saved]);
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(saved);
});

test('deliberately leaving an explicitly linked room removes the link for refresh',async({page})=>{
 const log=await mock(page);
 await page.goto(base+'?room='+linked);
 await opened(page,linked);
 await page.locator('#hostBackRooms').click();
 expect(new URL(page.url()).searchParams.has('room')).toBe(false);
 await page.reload();
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await expect(page.locator('#hostRoomDirectory')).toBeVisible();
 expect(calls(log,'qwiz_party_state_read')).toEqual([linked]);
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(linked);
});


test('remembered room still opens when the read-first RPC is not installed',async({page})=>{
 const log=await mock(page,{legacy:true});
 await page.goto(base);
 await opened(page,saved);
 expect(log.filter(([command])=>command==='qwiz_party_state_read'||command==='qwiz_party_state')).toEqual([
  ['qwiz_party_state_read',saved],['qwiz_party_state',saved],
 ]);
 expect(calls(log,'qwiz_host_rooms')).toHaveLength(0);
});

test('Teacher reconnect supersedes an obsolete pending snapshot without repeating a write',async({page,context})=>{
 await mock(page);
 await page.goto(base);
 await opened(page,saved);
 const epoch=await page.evaluate(()=>{
  const old=state.db.rpc;
  window.obsoleteHostReads=0;
  state.db.rpc=(name,args)=>{
   if(name!=='qwiz_party_state_read')return old(name,args);
   if(++window.obsoleteHostReads===1)return {abortSignal(signal){
    window.hostAbortSignal=signal;
    return new Promise(resolve=>{window.completeOldHost=()=>resolve({data:{...state.room,title:'Старый снимок'},error:null});});
   }};
   return old(name,args).then(r=>({...r,data:{...r.data,title:'Свежий снимок'}}));
  };
  void refreshLive();
  return state.connectionEpoch||0;
 });
 await expect.poll(()=>page.evaluate(()=>window.obsoleteHostReads)).toBe(1);
 await context.setOffline(true);
 await expect.poll(()=>page.evaluate(()=>state.connectionEpoch)).toBe(epoch+1);
 await expect(page.locator('#activeRoomName')).toHaveText('Комната '+saved);
 await context.setOffline(false);
 await expect(page.locator('#activeRoomName')).toHaveText('Свежий снимок',{timeout:2800});
 await page.evaluate(()=>window.completeOldHost());
 expect(await page.evaluate(()=>[window.obsoleteHostReads,window.hostAbortSignal.aborted,state.room.title])).toEqual([2,true,'Свежий снимок']);
});

test('Host round-statistics timeout opens the next question without a socket or periodic fallback',async({page})=>{
 await mock(page);
 await page.clock.install({time:new Date('2026-12-10T10:00:00Z')});
 await page.goto(base+'?room='+saved);
 await opened(page,saved);
 await page.evaluate(code=>{
  window.boundaryTrace=[];
  const deadline=new Date(Date.now()+3200).toISOString();
  const backup=state.db.rpc;
  state.db.rpc=async(name,args)=>{
   if(name==='qwiz_party_state_read'||name==='qwiz_party_state'){
    window.boundaryTrace.push(name);
    const common={code,room_id:code,host:true,index:0,total:2,title:'Комната '+code,teams:[],players:[],server_now:new Date().toISOString()};
    if(name==='qwiz_party_state'&&Date.now()>=Date.parse(deadline))return {data:{...common,index:1,phase:'question',
     question:{kind:'single',prompt:'Следующий вопрос',options:['Да','Нет']},ends_at:new Date(Date.now()+60000).toISOString()},error:null};
    return {data:{...common,phase:'intermission',activity:{type:'round_stats'},round_results:{teams:[],players:[]},
     ends_at:deadline,_transition:{action:'legacy'}},error:null};
   }
   return backup(name,args);
  };
  return refreshLive(true);
 },saved);
 expect(await page.evaluate(()=>state.room?.activity?.type)).toBe('round_stats');
 await page.clock.runFor(3550);
 expect.soft(await page.evaluate(()=>state.room?.phase)).toBe('question');
 expect(await page.evaluate(()=>window.boundaryTrace)).toEqual([
  'qwiz_party_state_read','qwiz_party_state','qwiz_party_state_read','qwiz_party_state'
 ]);
});
