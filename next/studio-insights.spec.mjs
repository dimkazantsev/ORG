import {test,expect} from '@playwright/test';

const long='Длинное название '+('квиз'.repeat(36))+' с пояснением';
const fixture={
 overview:{rooms:14,completed:12},
 students:[
  {name:long,group:long,games:12,answers:26,correct:21,accuracy:81,score:204},
  {name:'Михаил',group:'Группа Б',games:2,answers:10,correct:10,accuracy:100,score:300},
  {name:'Вера',group:'Группа Б',games:1,answers:0,correct:0,accuracy:0,score:0}
 ],
 groups:[{name:long,answers:26,correct:21}],
 by_topic:[{topic:long,answers:36,correct:31}],
 by_question:[{prompt:long,answers:10,correct:10}]
};
async function boot(page,width){
 await page.setViewportSize({width,height:900});
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})}'}));
 await page.route('**/*.supabase.co/**',r=>r.abort());
 await page.goto('http://127.0.0.1:8080/next/workspace.html');
 await expect(page.locator('#workspaceLoading')).toBeHidden();
 await page.evaluate(data=>{
  window.analyticsCalls=0;window.analyticsFixture=data;
  rpc=async method=>{
   if(method!=='qwiz_teacher_stats')throw Error('Unexpected method '+method);
   window.analyticsCalls++;
   await new Promise(r=>setTimeout(r,80));
   return window.analyticsFixture;
  };
  section('insights');
 },fixture);
 await expect(page.locator('#insightMetrics')).toContainText('36');
}
for(const width of [320,390,768,1440]){
 test('Analytics fits and tabs reuse a single read at '+width,async({page})=>{
  await boot(page,width);
  await expect(page.locator('#studentRows tr').first()).toContainText('Михаил');
  await page.locator('#studentSort').selectOption('correct');
  await expect(page.locator('#studentRows tr').first()).toContainText(long);
  await expect(page.locator('#studentRows tr').last()).toContainText('—');
  for(const id of ['insightGroups','insightTopics','insightQuestions']){
   await page.locator('[data-insight-tab='+id+']').click();
   await expect(page.locator('#'+id)).toBeVisible();
   await expect(page.locator('#'+id+' .insight-bar-head span')).toHaveText(long);
   await expect(page.locator('#'+id+' .insight-count')).toContainText('из');
   expect(await page.locator('#'+id).evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  }
  await page.locator('[data-insight-tab=insightStudents]').click();
  expect(await page.locator('#insightStudents').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
  expect(await page.evaluate(()=>window.analyticsCalls)).toBe(1);
 });
}
test('Analytics coalesces requests and distinguishes registration from results',async({page})=>{
 await boot(page,390);
 await page.evaluate(()=>{
  window.analyticsFixture={students:[{name:'Анна',games:1,answers:0}]};
  return Promise.all([loadInsights(),loadInsights(),loadInsights()]);
 });
 expect(await page.evaluate(()=>window.analyticsCalls)).toBe(2);
 await expect(page.locator('#insightDataNotice')).toContainText('ни одного ответа');
 await expect(page.locator('#studentRows')).toContainText('рейтинг не сформирован');
});

for(const width of [320,768,1440]){
 test('Previous game uses a single lazy read per finished room at '+width,async({page})=>{
  await boot(page,width);
  await page.evaluate(()=>{
   window.roomReads={catalog:0,snapshot:[]};
   const previous=rpc;
   rpc=async method=>{
    if(method!=='qwiz_host_rooms')return previous(method);
    window.roomReads.catalog++;
    return [
     {title:'Действующая',code:'LIVE',phase:'question'},
     {title:'Последняя завершённая',code:'FINAL1',phase:'finished'},
     {title:'Более ранняя',code:'FINAL2',phase:'finished'}
    ];
   };
   boundedRoomRpc=async(method,args)=>{
    if(method!=='qwiz_party_state_read')throw Error('Unexpected method '+method);
    const code=args.p_code;
    window.roomReads.snapshot.push(code);
    return {host:true,code,phase:'finished',teams:[{name:'Север',score:15},{name:'Юг',score:-2}],
     public_stats:{players:code==='FINAL1'?[{nickname:'Анна',score:15,answers:6,correct:5}]:[]}};
   };
  });
  expect(await page.evaluate(()=>window.roomReads)).toEqual({catalog:0,snapshot:[]});
  await page.getByRole('button',{name:'Достижения'}).click();
  await expect(page.locator('#studentChart')).toBeVisible();
  await page.getByRole('button',{name:'Прошлые игры'}).click();
  await expect(page.locator('#insightRoom option')).toHaveCount(2);
  await expect(page.locator('#insightRoom')).toHaveValue('FINAL1');
  await expect(page.locator('#insightRoomResults')).toContainText('Верных: 5 из 6');
  await expect(page.locator('#insightRoomResults')).toContainText('Север');
  await expect(page.locator('#insightRoomResults')).toContainText('-2');
  await page.locator('#insightRoom').selectOption('FINAL2');
  await expect(page.locator('#insightRoomResults')).toContainText('Нет сохранённых личных итогов.');
  await page.locator('#insightRoom').selectOption('FINAL1');
  await expect(page.locator('#insightRoomResults')).toContainText('Анна');
  await page.getByRole('button',{name:'Достижения'}).click();
  await page.getByRole('button',{name:'Прошлые игры'}).click();
  await expect(page.locator('#insightRoomResults')).toContainText('Анна');
  expect(await page.locator('#insightHistory').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>window.roomReads)).toEqual({catalog:1,snapshot:['FINAL1','FINAL2']});
  if(width===1440)await page.screenshot({path:'/tmp/qwiz-compact-analytics.png',animations:'disabled'});
  expect(await page.evaluate(()=>window.analyticsCalls)).toBe(1);
 });
}
