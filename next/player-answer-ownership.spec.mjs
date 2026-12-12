import {test,expect} from '@playwright/test';
const origin=process.env.QWIZ_TEST_ORIGIN||'http://127.0.0.1:8080';
test.use({serviceWorkers:'block'});
const ordinary='[data-answer="0"]',rich='#gameContent [data-submit-rich]',receipt='.player-answer-confirmation';
async function boot(page){
 await page.route('**/*',r=>{
  const u=new URL(r.request().url()), o=new URL(origin);
  return u.origin===o.origin?r.continue():r.abort();
 });
 await page.route('https://*.supabase.co/**',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',
  body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async()=>({data:null,error:null}),channel:name=>({topic:"realtime:"+name,on(kind,filter,cb){if(filter?.event==="phase")window.testPhaseChange=cb;return this},subscribe(){return this}}),removeChannel(){}})};'}));
 const now=new Date('2026-12-09T12:00:00Z');
 await page.clock.install({time:now});
 await page.clock.pauseAt(new Date(+now+1000));
 await page.goto(origin+'/next/');
 await page.waitForFunction(()=>!!ctx.client);
 await page.evaluate(()=>{
  window.answerLab={writes:[],reads:[],heldReads:[],holdReads:false,sounds:[]};
  const lab=window.answerLab;
  QwizStage.audio.play=sound=>lab.sounds.push(sound);
  lab.set=(index,kind='single',phase='question',code='ABCDEF12')=>{
   lab.snapshot={code,room_id:'room-'+code,phase,index,total:3,duration:90,
    ends_at:new Date(Date.now()+90000).toISOString(),title:'Проверка ответа',has_answer:false,
    question:{kind,prompt:'Вопрос '+index,options:['А','Б']},
    public_stats:{teams:[]},teams:[],me:{id:'p',team_id:'t'},eligible:true,_transition:{action:'none'}};
   ctx.roomCode=code;
   dataState({...lab.snapshot});
  };
  ctx.client.rpc=(name,args)=>{
   if(['org_next_answer','qwiz_submit_answer'].includes(name)){
    const write={name,args,index:ctx.room.index,aborted:false};
    const pending=new Promise(resolve=>{write.resolve=resolve;});
    lab.writes.push(write);
    return {abortSignal(signal){signal.addEventListener('abort',()=>{write.aborted=true},{once:true});return pending;}};
   }
   if(['qwiz_party_state_read','qwiz_party_state'].includes(name)){
    lab.reads.push(ctx.room.index);
    if(lab.holdReads)return new Promise(resolve=>lab.heldReads.push(resolve));
    return Promise.resolve({data:{...lab.snapshot},error:null});
   }
   return Promise.resolve({data:null,error:null});
  };
  showScreen('game');lab.set(0);
 });
}
const count=page=>page.evaluate(()=>window.answerLab.writes.length);
async function resolveWrite(page,i,accepted){await page.evaluate(([idx,ok])=>{
 window.answerLab.writes[idx].resolve(ok?{data:{accepted:true},error:null}:{data:null,error:{message:'Старая ошибка'}});
},[i,accepted]);}
async function resolveRead(page,i,answered){await page.evaluate(([idx,ok])=>{
 const lab=window.answerLab;lab.heldReads[idx]({data:{...lab.snapshot,has_answer:ok},error:null});
},[i,answered]);}

test('a stalled ordinary answer cannot steal a rich answer after an actual phase change',async({page})=>{
 await boot(page);
 await page.locator(ordinary).click();
 await expect(page.locator(ordinary)).toBeDisabled();
 expect(await count(page)).toBe(1);
 await page.evaluate(()=>{answerLab.set(0,'single','result');answerLab.set(1,'multi');});
 await expect(page.locator('#gameContent h1')).toHaveText('Вопрос 1');
 await page.locator('[data-multi="0"]').check();
 await page.locator(rich).click();
 expect(await count(page)).toBe(2);
 await page.evaluate(()=>{void submitRichAnswer();});
 expect(await count(page)).toBe(2);
 await resolveWrite(page,0,true);
 await expect(page.locator(rich)).toBeDisabled();
 await expect(page.locator(receipt)).not.toContainText('Ответ принят');
 expect(await page.evaluate(()=>({oldAborted:answerLab.writes[0].aborted,accepts:answerLab.sounds.filter(s=>s==='accept').length}))).toEqual({oldAborted:true,accepts:0});
 await resolveWrite(page,1,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят.');
 await expect(page.locator(rich)).toBeDisabled();
 expect(await count(page)).toBe(2);
 expect(await page.evaluate(()=>answerLab.writes.map(x=>[x.name,x.index]))).toEqual([['org_next_answer',0],['qwiz_submit_answer',1]]);
});

test('a stale rich error cannot clear a pending ordinary answer after leaving a room',async({page})=>{
 await boot(page);
 await page.evaluate(()=>answerLab.set(0,'multi'));
 await page.locator('[data-multi="0"]').check();
 await page.locator(rich).click();
 await page.evaluate(()=>{cleanupRoom();answerLab.set(0,'single','question','ABCD1111');});
 await page.locator(ordinary).click();
 await resolveWrite(page,0,false);
 await expect(page.locator(ordinary)).toBeDisabled();
 await expect(page.locator('#gameNotice')).not.toContainText('Старая ошибка');
 expect(await page.evaluate(()=>ctx.answerPending)).toBe(true);
 await resolveWrite(page,1,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят');
 expect(await page.evaluate(()=>answerLab.writes.map(x=>x.args.p_room))).toEqual(['room-ABCDEF12','room-ABCD1111']);
});

test('a lost confirmation locks retry until fresh server state, then shows the accepted answer',async({page})=>{
 await boot(page);
 await page.locator(ordinary).click();
 await page.evaluate(()=>{answerLab.holdReads=true;void refreshRoom(false);});
 await expect.poll(()=>page.evaluate(()=>answerLab.heldReads.length)).toBe(1);
 await page.clock.fastForward(9001);
 await expect(page.locator(receipt)).toContainText('Проверяем, принят ли ответ');
 await resolveRead(page,0,false);
 await expect.poll(()=>page.evaluate(()=>answerLab.heldReads.length)).toBe(2);
 await page.evaluate(()=>{void submitAnswer(1);});
 await expect(page.locator(ordinary)).toBeDisabled();
 expect(await count(page)).toBe(1);
 await resolveRead(page,1,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят');
 expect(await count(page)).toBe(1);
});

test('after a failed reconciliation only a successful negative read reopens the rich draft',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{answerLab.set(0,'multi');answerLab.holdReads=true;});
 await page.locator('[data-multi="1"]').check();
 await page.locator(rich).click();
 await page.clock.fastForward(9001);
 await expect.poll(()=>page.evaluate(()=>answerLab.heldReads.length)).toBe(1);
 await page.evaluate(()=>answerLab.heldReads[0]({data:null,error:{message:'Временный сбой чтения'}}));
 await expect(page.locator(rich)).toBeDisabled();
 await page.evaluate(()=>{void refreshRoom(false);});
 await expect.poll(()=>page.evaluate(()=>answerLab.heldReads.length)).toBe(2);
 await resolveRead(page,1,false);
 await expect(page.locator(rich)).toBeEnabled();
 await expect(page.locator('[data-multi="1"]')).toBeChecked();
 expect(await count(page)).toBe(1);
 await page.locator(rich).click();
 expect(await count(page)).toBe(2);
 expect(await page.evaluate(()=>answerLab.writes.map(x=>x.args.p_payload))).toEqual([{indices:[1]},{indices:[1]}]);
});

test('an accepted ordinary answer and early phase signal share one state read',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{ctx.lastRealtimeStatus='SUBSCRIBED';ctx.lastRefresh=Date.now();});
 await page.locator(ordinary).click();
 await page.evaluate(()=>{answerLab.snapshot={...answerLab.snapshot,has_answer:true};});
 await resolveWrite(page,0,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят');
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([]);
 await page.clock.runFor(200);
 await page.evaluate(()=>{
  answerLab.snapshot={...answerLab.snapshot,phase:'result',answer:{text:'А'}};
  window.testPhaseChange();
 });
 await page.clock.runFor(1300);
 await expect.poll(()=>page.evaluate(()=>ctx.room.phase)).toBe('result');
 await page.clock.runFor(1300);
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([0]);
 expect(await count(page)).toBe(1);
});
test('an accepted answer still checks by 2.5 seconds when no phase signal arrives',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{ctx.lastRealtimeStatus='SUBSCRIBED';ctx.lastRefresh=Date.now();});
 await page.locator(ordinary).click();
 await page.evaluate(()=>{answerLab.snapshot={...answerLab.snapshot,phase:'result',has_answer:true,answer:{text:'А'}};});
 await resolveWrite(page,0,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят');
 await page.clock.runFor(1600);
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([]);
 await page.clock.runFor(900);
 await expect.poll(()=>page.evaluate(()=>ctx.room.phase)).toBe('result');
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([0]);
});
for(const risk of ['socket-lost','near-deadline','rich','uncertain'])test('answers still read immediately when '+risk,async({page})=>{
 await boot(page);
 await page.evaluate(risk=>{
  if(risk==='rich')answerLab.set(0,'multi');
  ctx.lastRealtimeStatus=risk==='socket-lost'?'CHANNEL_ERROR':'SUBSCRIBED';
  if(risk==='near-deadline'){
   const ends_at=new Date(Date.now()+2100).toISOString();
   ctx.room.ends_at=ends_at;answerLab.snapshot.ends_at=ends_at;
  }
  answerLab.holdReads=true;
 },risk);
 if(risk==='rich'){await page.locator('[data-multi="0"]').check();await page.locator(rich).click();}
 else await page.locator(ordinary).click();
 await resolveWrite(page,0,risk!=='uncertain');
 await expect.poll(()=>page.evaluate(()=>answerLab.heldReads.length)).toBe(1);
 expect(await count(page)).toBe(1);
 await resolveRead(page,0,risk!=='uncertain');
});

const genA='33333333-3333-4333-8333-333333333333';
const genB='55555555-5555-4555-8555-555555555555';
function setGeneration(page,generation,addTime=0){
 return page.evaluate(([g,ms])=>{
  answerLab.snapshot={...answerLab.snapshot,question_generation:g,ends_at:new Date(Date.parse(answerLab.snapshot.ends_at)+ms).toISOString(),has_answer:false};
  dataState({...answerLab.snapshot});
 },[generation,addTime]);
}
test('@generation Time-only extension retains pending answer but generation change frees same-index controls',async({page})=>{
 await boot(page);
 await setGeneration(page,genA);
 await page.locator(ordinary).click();
 await expect(page.locator(ordinary)).toBeDisabled();
 await setGeneration(page,genA,10000);
 await expect(page.locator(ordinary)).toBeDisabled();
 expect(await page.evaluate(()=>answerLab.writes[0].aborted)).toBe(false);
 await setGeneration(page,genB);
 await expect(page.locator(ordinary)).toBeEnabled({timeout:1500});
 expect(await page.evaluate(()=>answerLab.writes[0].aborted)).toBe(true);
 await page.locator(ordinary).click();
 await resolveWrite(page,0,true);
 await expect(page.locator(receipt)).not.toContainText('Ответ принят');
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([]);
 await resolveWrite(page,1,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят');
 expect(await page.evaluate(()=>answerLab.writes.map(x=>[x.name,x.args.p_payload]))).toEqual([
  ['qwiz_submit_answer',{index:0,expected_question_index:0,expected_question_generation:genA}],
  ['qwiz_submit_answer',{index:0,expected_question_index:0,expected_question_generation:genB}]
 ]);
});
test('@generation An acknowledged answer does not make a reused index look answered',async({page})=>{
 await boot(page);await setGeneration(page,genA);
 await page.evaluate(()=>ctx.lastRealtimeStatus='SUBSCRIBED');
 await page.locator(ordinary).click();await resolveWrite(page,0,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят');
 await setGeneration(page,genB);
 await expect(page.locator(ordinary)).toBeEnabled({timeout:1500});
 await expect(page.locator(receipt)).not.toContainText('Ответ принят');
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([]);
});
test('@generation Rich answer carries guarded generation without a capability lookup',async({page})=>{
 await boot(page);
 await page.evaluate(()=>answerLab.set(0,'multi'));
 await setGeneration(page,genA);
 await page.locator('[data-multi="0"]').check();
 await page.locator(rich).click();
 expect(await page.evaluate(()=>answerLab.writes.map(x=>[x.name,x.args.p_payload]))).toEqual([
  ['qwiz_submit_answer',{indices:[0],expected_question_index:0,expected_question_generation:genA}]
 ]);
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([]);
});

test('@generation legacy ordinary submit uses one existing RPC when capability is absent', async ({page})=>{
 await boot(page);
 await page.evaluate(()=>ctx.lastRealtimeStatus='SUBSCRIBED');
 await page.locator(ordinary).click();
 expect(await page.evaluate(()=>answerLab.writes.map(w=>[w.name,w.args]))).toEqual([['org_next_answer',{p_room:'room-ABCDEF12',p_choice:0}]]);
 await resolveWrite(page,0,true);
 await expect(page.locator(receipt)).toContainText('Ответ принят');
 expect(await count(page)).toBe(1);
 expect(await page.evaluate(()=>answerLab.reads)).toEqual([]);
});
