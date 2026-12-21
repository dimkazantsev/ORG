/* КВИЗ-ПРИЗ PWA v1: static shell only; never cache Supabase, RPC or private answers. */
'use strict';
const PACKAGED_SHELL=null; // Populated only by the Pages build.
const VERSION='qwiz-pwa-shell-20261214-v1'+(PACKAGED_SHELL?'-'+PACKAGED_SHELL.release:'');
const STATIC=VERSION+'-static';
const PAGES=VERSION+'-pages';
const FRAMES=VERSION+'-frames';
const SDK='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1';
const SDK_INTEGRITY='sha384-V+KTTH5qFQ2FKXkwDJbJkd5KhuoOBeWMCGwL6IS/ahG129RyLqS6OGJVfo2DPCyJ';
const readableSdk=sdk=>sdk?.ok&&sdk.type==='cors'&&!sdk.redirected&&sdk.url===SDK;
const fetchSdk=signal=>fetch(SDK,{mode:'cors',credentials:'omit',redirect:'error',integrity:SDK_INTEGRITY,signal});
async function cachedSdk(cache){
 try{
  const hit=await cache?.match(SDK);
  if(!readableSdk(hit)||!self.crypto?.subtle)return null;
  const digest=await self.crypto.subtle.digest('SHA-384',await hit.clone().arrayBuffer());
  return 'sha384-'+btoa(String.fromCharCode(...new Uint8Array(digest)))===SDK_INTEGRITY?hit:null;
 }catch{return null;}
}
const ROOT=new URL('./',self.registration.scope);
const SHELL=['./noise-score.js','./noise-mic.js','./noise-meter-worklet.js','./noise-capture.js','./noise-round.js','./noise-round.css','./','./index.html','./workspace.html','./presenter.html','./profile.html','./manifest.webmanifest','./pwa.js','./pwa-icon.svg','../favicon.svg','./assets/manrope-variable.woff2','./theme.css','./stage.css','./stage.js','./room-read.js','./app.js','./app.css','./arcade.js','./secret-code.js','./arcade.css','./qa-polish.css','./round-results.css','./card-sandbox.js','./card-geo-preview.js','./memory-challenges.plan.json','./player-layout.js','./player-layout.css','./russia-geo.js','./russia-geo.css','./lobby.css','./motion.css','./teams.js','./teams.css','./avatar-art.js','./workspace.js','./workspace.css','./workspace-teams.js','./team-lab.js','./team-lab-bonuses.js','./bonus-rules.js','./team-lab.css','./presenter.js','./presenter.css','./profile.js','./profile.css','./vendor/qrcode.min.js'];
const assetPaths=new Set(SHELL.map(p=>new URL(p,ROOT).pathname));
const pagePaths=new Set(['./','./index.html','./workspace.html','./presenter.html','./profile.html'].map(p=>new URL(p,ROOT).pathname));
async function installExactShell({paths,assets,home,prior,next,subtle,fetcher}){
 const count={reused:0,fetched:0};
 if(paths.some(path=>!/^[a-f0-9]{64}$/.test(assets?.[path]||'')))throw Error('Invalid shell manifest');
 const digest=async res=>Array.from(new Uint8Array(await subtle.digest('SHA-256',await res.clone().arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
 // Small worker pool avoids 51 concurrent fetches on a cold install.
 let cursor=0;
 const work=async()=>{
  while(cursor<paths.length){
   const path=paths[cursor++],url=new URL(path,home).href,expected=assets[path];
   let verified=null;
   for(const previous of prior){
    const hit=await previous.match(url);
    if(hit?.ok&&await digest(hit)===expected){verified=hit;count.reused++;break;}
   }
   if(!verified){
    verified=await fetcher(url,{cache:'no-cache'});
    if(!verified.ok||await digest(verified)!==expected)throw Error('Shell digest mismatch: '+path);
    count.fetched++;
   }
   await next.put(url,verified);
  }
 };
 const results=await Promise.allSettled(Array.from({length:Math.min(paths.length,6)},work));
 const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
 return count;
}
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(STATIC);
  // Static shell must be complete before an offline install is usable.
  if(PACKAGED_SHELL&&self.crypto?.subtle){
   try{
    const keys=(await caches.keys()).filter(key=>key!==STATIC&&key.startsWith('qwiz-pwa-shell-')&&key.endsWith('-static')).slice(-2).reverse();
    const prior=await Promise.all(keys.map(key=>caches.open(key)));
    await installExactShell({paths:SHELL,assets:PACKAGED_SHELL.hashes,home:ROOT,prior,next:cache,subtle:self.crypto.subtle,fetcher:(url,opts)=>fetch(url,opts)});
   }catch(error){
    // Do not leave a partial new cache or disturb the active release.
    await caches.delete(STATIC);throw error;
   }
  }else{
   await cache.addAll(SHELL.map(p=>new URL(p,ROOT).href));
  }
  // Only the public JS SDK (never Supabase API data) can be available offline.
  try{const sdk=await fetchSdk(AbortSignal.timeout(4500));if(readableSdk(sdk))await cache.put(SDK,sdk);}catch{ /* Optional CDN cache may fail without blocking PWA installation. */ }
  // No skipWaiting: an active game must not swap worker versions mid-round.
 })());
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k.startsWith('qwiz-pwa-')&&!k.startsWith(VERSION)).map(k=>caches.delete(k)));
 })());
});
self.addEventListener('message',event=>{
 if(event.data?.type==='SKIP_WAITING')self.skipWaiting();
 if(event.data?.type==='CACHE_READY'&&event.ports?.[0]){
  event.waitUntil(caches.has(STATIC).then(ok=>event.ports[0].postMessage({ready:ok})));
 }
});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET')return;
 const url=new URL(req.url);
 if(url.href===SDK&&req.destination==='script'&&req.mode==='cors'){
  // Store only the integrity-checked readable response for this exact public SDK.
  event.respondWith((async()=>{
   let cache=null;try{cache=await caches.open(STATIC);}catch{}
   try{
    const response=await fetchSdk(req.signal);
    if(!readableSdk(response))return await cachedSdk(cache)||Response.error();
    if(cache)try{await cache.put(SDK,response.clone());}catch{}
    return response;
   }catch{return await cachedSdk(cache)||Response.error();}
  })());return;
 }
 if(url.origin!==self.location.origin)return; // all API/auth/other CDN traffic is network-only
 if(!url.pathname.startsWith(ROOT.pathname))return;
 // Cache only public local cinema stills, never video or answers. Bound the cache.
 if(!req.headers.has('range')&&req.destination==='image'&&url.pathname.startsWith(new URL('./media/cinema/',ROOT).pathname)&&/\.(?:jpe?g|webp|png)$/i.test(url.pathname)){
  event.respondWith((async()=>{const c=await caches.open(FRAMES);const hit=await c.match(req);if(hit)return hit;const res=await fetch(req);if(res.ok&&res.type==='basic'){try{await c.put(req,res.clone());const keys=await c.keys();await Promise.all(keys.slice(0,Math.max(0,keys.length-32)).map(k=>c.delete(k)));}catch{}}return res;})());return;
 }
 // Native media must use HTTP byte ranges; Cache.put rejects partial 206 responses.
 if(req.headers.has('range')||req.destination==='video'||url.pathname.startsWith(new URL('./media/cinema/',ROOT).pathname)||url.pathname.startsWith(new URL('./assets/music-v1/',ROOT).pathname))return;
 if(url.pathname.includes('/rest/')||url.pathname.includes('/auth/')||url.pathname.includes('/realtime/'))return;
 // Installation metadata must be revalidated, not pinned to an old shell.
 if(url.pathname===new URL('./manifest.webmanifest',ROOT).pathname){
  event.respondWith((async()=>{
   try{const res=await fetch(req,{cache:'no-cache'});if(res.ok)return res;}catch{}
   const c=await caches.open(STATIC);
   return await c.match(new URL('./manifest.webmanifest',ROOT).href)||Response.error();
  })());return;
 }
 if(req.mode==='navigate'){
  if(!pagePaths.has(url.pathname))return;
  event.respondWith((async()=>{
   try{const res=await fetch(req);if(res.ok){const c=await caches.open(PAGES);await c.put(url.pathname,res.clone());}return res;}
   catch{const c=await caches.open(PAGES);return await c.match(url.pathname)||await caches.match(url.pathname)||Response.error();}
  })());
  return;
 }
 if(assetPaths.has(url.pathname)||url.pathname.startsWith(new URL('./assets/',ROOT).pathname)){
  event.respondWith((async()=>{
   const c=await caches.open(STATIC);
   // Versioned URLs always use their own cache key: never combine a new HTML
   // with stale JS/CSS from an older deployment. Keep offline fallback shell.
   const key=url.pathname+url.search;
   const hit=await c.match(key);
   if(hit)return hit;
   try{const res=await fetch(req);if(res.ok&&res.type==='basic')await c.put(key,res.clone());return res;}
   catch{return await c.match(url.pathname)||Response.error();}
  })());
 }
});