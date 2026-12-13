import {test,expect} from '@playwright/test';
const base='http://127.0.0.1:8080/next/';
const sdkStub=`window.supabase={createClient:()=>({
 auth:{getSession:async()=>({data:{session:null},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
 rpc:async()=>({data:null,error:null}),channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:()=>{}
})};`;
test('PWA installs static shell and opens after internet is disabled',async({browser})=>{
 const context=await browser.newContext({serviceWorkers:'allow'});
 const page=await context.newPage();
 await page.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({status:200,contentType:'application/javascript',body:sdkStub}));
 await page.goto(base,{waitUntil:'load'});
 await page.waitForFunction(()=>Boolean(navigator.serviceWorker?.controller||navigator.serviceWorker?.ready));
 await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
 await page.reload({waitUntil:'load'});
 const cachesBefore=await page.evaluate(async()=>await caches.keys());
 expect(cachesBefore.some(x=>x.startsWith('qwiz-pwa-shell-'))).toBeTruthy();
 await page.unroute('https://cdn.jsdelivr.net/**');
 await context.setOffline(true);
 await page.reload({waitUntil:'domcontentloaded'});
 await expect(page).toHaveTitle(/КВИЗ-ПРИЗ/);
 await expect(page.locator('#joinForm')).toBeVisible();
 const cacheHasApi=await page.evaluate(async()=>{
  const keys=await caches.keys();
  for(const k of keys){const c=await caches.open(k);const requests=await c.keys();
   if(requests.some(r=>r.url.includes('.supabase.co/rest/')||r.url.includes('.supabase.co/auth/')))return true;
  }return false;
 });
 expect(cacheHasApi).toBe(false);
 await context.close();
});
test('A deployed release offers a manual refresh without interrupting the current page',async({browser})=>{
 const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
 try{
  const page=await context.newPage();
  let version='a'.repeat(64);
  let requests=0;
  const start=new Date('2026-12-13T11:00:00Z');
  await page.clock.install({time:start});
  await page.clock.pauseAt(new Date(+start+100));
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:'application/javascript',body:sdkStub});
   if(url.hostname!=='127.0.0.1')return route.abort();
   if(url.pathname==='/next/release.json'){requests++;return route.fulfill({json:{version}});}
   if(route.request().isNavigationRequest()&&url.pathname==='/next/'){
    const res=await route.fetch();
    const body=(await res.text()).replace('<!-- qwiz-release -->','<meta name="qwiz-release" content="'+version+'">');
    return route.fulfill({response:res,body});
   }
   return route.continue();
  });
  const initial=page.waitForResponse(r=>r.url().includes('/next/release.json'));
  await page.goto(base,{waitUntil:'load'});
  await initial;
  const banner=page.locator('#qwizUpdateBanner');
  await expect(banner).toHaveCount(1);
  await expect(banner).toBeHidden();
  await page.locator('#joinCode').fill('ABCDEF12');
  version='b'.repeat(64);
  await page.evaluate(()=>{
   for(let i=0;i<5;i++){
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
   }
  });
  await page.waitForTimeout(100);
  await expect(banner).toBeHidden();
  expect(requests).toBe(1);
  const next=page.waitForResponse(r=>r.url().includes('/next/release.json'));
  await page.clock.runFor(120000);
  await next;
  await expect(banner).toBeVisible();
  expect(requests).toBe(2);
  await expect(page.locator('#joinCode')).toHaveValue('ABCDEF12');
  await expect(page.locator('meta[name="qwiz-release"]')).toHaveAttribute('content','a'.repeat(64));
  await Promise.all([page.waitForNavigation({waitUntil:'load'}),banner.getByRole('button').click()]);
  await expect(page.locator('meta[name="qwiz-release"]')).toHaveAttribute('content','b'.repeat(64));
  await expect(banner).toBeHidden();
 }finally{await context.close()}
});