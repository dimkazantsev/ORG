import {test,expect} from '@playwright/test';

test.use({serviceWorkers:'block'});
test('flag verdict is loaded once for result updates and refreshed if the same question reopens',async({page})=>{
 const code='AABB1234';
 await page.context().route('https://**/*',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:`
  const user={id:'player-session',is_anonymous:true};
  window.fixture={phase:'result',correct:true,change:0,calls:0};
  window.supabase={createClient:()=>({
   auth:{getSession:async()=>({data:{session:{user}}})},
   rpc:async(name)=>{
    if(name==='qwiz_my_question_result'){
     fixture.calls++;
     return {data:{answered:true,correct:fixture.correct}};
    }
    if(name==='qwiz_party_state_read')return {data:{code:'${code}',room_id:'synthetic',index:0,phase:fixture.phase,
     title:'Тест',total:1,teams:[{id:'team',name:'Команда',score:fixture.change}],
     me:{id:'player',team_id:'team'},eligible:true,has_answer:true,_transition:{action:'none'},
     question:{kind:'order',prompt:'Соберите флаг',options:['белый','синий','красный'],
      flag_assembly:{orientation:'horizontal',colors:{белый:'#ffffff',синий:'#0000ff',красный:'#ff0000'}}},
     public_stats:{change:fixture.change},answer:{text:'белый, синий, красный'}}};
    return {data:null};
   },
   channel:topic=>({topic:'realtime:'+topic,on(){return this},subscribe(){return this}}),removeChannel(){}
  })};
 `}));
 await page.addInitScript(code=>localStorage.setItem('org2:player-room',JSON.stringify({code,user:'player-session'})),code);
 await page.goto('http://127.0.0.1:8080/next/?room='+code);
 const verdict=page.locator('#assemblyVerdict');
 await expect(verdict).toHaveText('Ваш ответ правильный');
 expect(await page.evaluate(()=>fixture.calls)).toBe(1);
 await page.evaluate(async()=>{for(let i=0;i<4;i++){fixture.change++;await refreshRoom(false);}});
 await expect(verdict).toHaveText('Ваш ответ правильный');
 expect(await page.evaluate(()=>fixture.calls)).toBe(1);
 await page.evaluate(async()=>{fixture.phase='question';await refreshRoom(false);});
 await expect(verdict).toHaveCount(0);
 await page.evaluate(async()=>{fixture.phase='result';fixture.correct=false;await refreshRoom(false);});
 await expect(verdict).toHaveText('Ваш ответ неправильный');
 expect(await page.evaluate(()=>fixture.calls)).toBe(2);
});
