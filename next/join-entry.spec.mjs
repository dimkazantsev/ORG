import {test,expect} from '@playwright/test';
test.use({serviceWorkers:'block'});
const base='http://127.0.0.1:8080/next/';
const code='ABCD1234';
async function open(page,fail=false){
 await page.context().route('https://**/*',r=>r.abort());
 await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({
 contentType:'application/javascript',body:`
 window.calls={login:0,join:0,read:0};
 let session=null;
 window.supabase={createClient:()=>({
  auth:{getSession:async()=>({data:{session}}),signInAnonymously:async()=>{
   window.calls.login++;
   await new Promise(resolve=>window.finishLogin=resolve);
   if(${fail})return {error:{status:429,code:'over_request_rate_limit',message:'Too many requests'}};
   session={user:{id:'synthetic',is_anonymous:true}};return {data:{session}};
  }},
  rpc:async(name)=>{
   if(name==='org_next_join'){window.calls.join++;return {data:{code:'${code}'}}}
   if(name==='qwiz_party_state_read'){
    window.calls.read++;return {data:{code:'${code}',room_id:'fixture',title:'Тестовое лобби',phase:'lobby',index:-1,teams:[],me:{id:'p'}}}
   }
   return {data:null};
  },
  channel:topic=>({topic:'realtime:'+topic,on(){return this},subscribe(){return this}}),removeChannel(){}
 })};
 `}));
 await page.goto(base);
 await page.waitForFunction(()=>!!ctx.client);
}
async function input(page,params){
 await page.evaluate(data=>{for(const [id,value] of Object.entries(data))document.getElementById(id).value=value;},params);
}
const submit=page=>page.evaluate(()=>{document.getElementById('joinForm').dispatchEvent(new Event('submit',{cancelable:true}));});
test('malformed room costs no anonymous sign-in; a corrected duplicate burst joins exactly once',async({page})=>{
 await open(page);
 await input(page,{joinCode:'123',joinName:'Тестовый игрок'});
 await submit(page);
 await expect(page.locator('#joinNotice')).toContainText('восемь символов');
 expect(await page.evaluate(()=>calls)).toEqual({login:0,join:0,read:0});
 await input(page,{joinCode:code});
 await page.evaluate(()=>{for(let i=0;i<10;i++)document.getElementById('joinForm').dispatchEvent(new Event('submit',{cancelable:true}));});
 await expect.poll(()=>page.evaluate(()=>calls.login)).toBe(1);
 await page.evaluate(()=>finishLogin());
 await expect(page.locator('#gameView')).toBeVisible();
 expect(await page.evaluate(()=>calls)).toEqual({login:1,join:1,read:1});
});
test('HTTP 429 is explained and never automatically retried',async({page})=>{
 await open(page,true);
 await input(page,{joinCode:code,joinName:'Тестовый игрок'});
 await submit(page);
 await expect.poll(()=>page.evaluate(()=>calls.login)).toBe(1);
 await page.evaluate(()=>finishLogin());
 await expect(page.locator('#joinNotice')).toContainText('Слишком много новых входов');
 await expect(page.locator('#joinButton')).toBeEnabled();
 expect(await page.evaluate(()=>calls)).toEqual({login:1,join:0,read:0});
});
