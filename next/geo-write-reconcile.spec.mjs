import {test,expect} from '@playwright/test';

const home='http://127.0.0.1:8080/next/';
const view=(index=0,letter='a')=>({
 active:true,open:true,index,total:3,remaining:65,score:0,correct:0,
 question:{mode:'capital',name:'Область '+letter,options:[{id:letter+'1',text:'Алтайск'},{id:letter+'2',text:'Томск'}]}
});
async function boot(page){
 await page.route('**/geo-write-harness',r=>r.fulfill({contentType:'text/html',
  body:'<!doctype html><meta charset=utf-8><div id="game"></div><script src="./russia-geo.js"></script>'}));
 await page.goto(home+'geo-write-harness');
 await page.clock.install();
 await page.evaluate(snapshot=>{
  const calls=window.geoCalls=[];
  const control=window.geoControl={snapshot,read:'ok',write:'hang'};
  const client={rpc:(name,args)=>{
   calls.push({name,...args});
   if(args.p_answer==null){
    if(control.read==='error')return Promise.resolve({error:{message:'Нет связи'}});
    return Promise.resolve({data:control.snapshot});
   }
   if(control.write==='error')return Promise.resolve({error:{message:'Соединение закрыто'}});
   if(control.write==='ok')return Promise.resolve({data:control.snapshot});
   if(control.write==='plain')return new Promise(resolve=>{control.late=resolve;});
   // Model an abortable request whose transport ignores cancellation and
   // may still deliver its response much later.
   const pending=new Promise(resolve=>{control.late=resolve;});
   pending.abortSignal=signal=>{
    signal.addEventListener('abort',()=>{control.aborted=(control.aborted||0)+1;});
    return pending;
   };
   return pending;
  }};
  window.mountGeo=(index,player='player')=>window.QwizGeo.mountPlayer(
   document.getElementById('game'),{code:'WRECON01',room_id:'room-fixture',index,me:{id:player},
    phase:'intermission',activity:{settings:{arcade_mode:'russia_map',round_card:index}}},{client});
  window.mountGeo(3);
 },view());
 await expect(page.locator('[data-geo-answer=a1]')).toBeEnabled();
}
async function counts(page){return page.evaluate(()=>({
 reads:geoCalls.filter(x=>x.p_answer==null).length,
 writes:geoCalls.filter(x=>x.p_answer!=null).map(x=>x.p_answer),
 aborted:geoControl.aborted||0
}));}

test('hung answer aborts, reads status, and unlocks only the verified same open Geography question',async({page})=>{
 await boot(page);
 await page.locator('[data-geo-answer=a1]').click();
 await expect(page.locator('[data-geo-answer=a1]')).toBeDisabled();
 await page.clock.fastForward(6500);
 await expect.poll(()=>counts(page)).toEqual({reads:2,writes:['a1'],aborted:1});
 await expect(page.locator('.geo-message')).toContainText('Можно ответить снова');
 await expect(page.locator('[data-geo-answer=a1]')).toBeEnabled();
 await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
});

test('lost response with accepted answer advances once without resubmitting or inventing correctness',async({page})=>{
 await boot(page);
 await page.locator('[data-geo-answer=a1]').click();
 const late=view(1,'b');
 await page.evaluate(snapshot=>{geoControl.snapshot=snapshot;},{...late,score:10,correct:1});
 await page.clock.fastForward(6500);
 await expect(page.locator('[data-geo-answer=b1]')).toBeEnabled();
 await expect(page.locator('.geo-header strong')).toContainText('1 / 3 пройдено · 10 очков');
 await expect(page.locator('.geo-option-correct, .geo-option-wrong')).toHaveCount(0);
 expect((await counts(page)).writes).toEqual(['a1']);
 await page.evaluate(snapshot=>geoControl.late({data:snapshot}),view());
 await expect(page.locator('[data-geo-answer=b1]')).toBeEnabled();
});

test('uncertain result keeps options locked until a successful fresh server read',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{geoControl.read='error';geoControl.write='error';});
 await page.locator('[data-geo-answer=a1]').click();
 await expect(page.locator('.geo-message')).toContainText('Не удалось проверить');
 await expect(page.locator('[data-geo-answer=a2]')).toBeDisabled();
 expect((await counts(page)).writes).toEqual(['a1']);
 await page.evaluate(()=>{geoControl.read='ok';});
 await page.clock.fastForward(6000);
 await expect(page.locator('[data-geo-answer=a2]')).toBeEnabled();
 await expect(page.locator('.geo-message')).toContainText('Можно ответить снова');
 expect((await counts(page)).writes).toEqual(['a1']);
});

test('a plain hung promise is bounded even without AbortSignal support',async({page})=>{
 await boot(page);
 await page.evaluate(()=>{geoControl.write='plain';});
 await page.locator('[data-geo-answer=a1]').click();
 await page.clock.fastForward(6500);
 await expect(page.locator('[data-geo-answer=a2]')).toBeEnabled();
 expect(await counts(page)).toEqual({reads:2,writes:['a1'],aborted:0});
});

test('a late write from an older card cannot render on a subsequent card in the same room',async({page})=>{
 await boot(page);
 await page.locator('[data-geo-answer=a1]').click();
 await page.evaluate(snapshot=>{geoControl.snapshot=snapshot; mountGeo(4);},view(0,'b'));
 await expect(page.locator('[data-geo-answer=b1]')).toBeEnabled();
 expect((await counts(page)).aborted).toBe(1);
 await page.evaluate(snapshot=>geoControl.late({data:snapshot}),view(1,'c'));
 await expect(page.locator('[data-geo-answer=b1]')).toBeEnabled();
 await expect(page.locator('[data-geo-answer=c1]')).toHaveCount(0);
 expect((await counts(page)).writes).toEqual(['a1']);
});

test('a paused snapshot does not authorize a second answer',async({page})=>{
 await boot(page);
 await page.evaluate(snapshot=>{geoControl.snapshot={...snapshot,paused:true};},view());
 await page.locator('[data-geo-answer=a1]').click();
 await page.clock.fastForward(6500);
 await expect.poll(()=>counts(page)).toEqual({reads:2,writes:['a1'],aborted:1});
 await expect(page.locator('[data-geo-answer=a2]')).toBeDisabled();
 await page.evaluate(snapshot=>{geoControl.snapshot=snapshot;},view());
 await page.clock.fastForward(6000);
 await expect(page.locator('[data-geo-answer=a2]')).toBeEnabled();
 expect((await counts(page)).writes).toEqual(['a1']);
});

test('a different player in the same card does not inherit a pending answer',async({page})=>{
 await boot(page);
 await page.locator('[data-geo-answer=a1]').click();
 await page.evaluate(snapshot=>{geoControl.snapshot=snapshot;mountGeo(3,'new-player');},view(0,'b'));
 await expect(page.locator('[data-geo-answer=b1]')).toBeEnabled();
 expect((await counts(page)).aborted).toBe(1);
 await page.evaluate(snapshot=>geoControl.late({data:snapshot}),view(1,'c'));
 await expect(page.locator('[data-geo-answer=b1]')).toBeEnabled();
 expect((await counts(page)).writes).toEqual(['a1']);
});
