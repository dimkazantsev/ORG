import assert from 'node:assert/strict';

export const geoModeNames=Object.freeze({
 locate:{title:/^Найдите на карте:/,editor:'Найти субъект',fields:['name']},
 identify:{title:/^Как называется выделенный субъект\?$/,editor:'Угадать название',fields:['region','options']},
 capital:{title:/^Какой административный центр/,editor:'Административный центр',fields:['name','options']},
 flag:{title:/^Какому субъекту принадлежит этот флаг\?$/,editor:'Узнать по флагу',fields:['flag','options']},
 silhouette:{title:/^Какой субъект изображён по контуру\?$/,editor:'Угадать по силуэту',fields:['region','options']},
 neighbour:{title:/^Какой субъект граничит с/,editor:'Соседние субъекты',fields:['name','options']},
 detective:{title:/^Найдите субъект по подсказкам$/,editor:'Географический детектив',fields:['region_type','district','capital','options']},
 district:{title:/^К какому федеральному округу относится/,editor:'Федеральный округ',fields:['name','options']}
});

const keys=value=>Object.keys(value).sort().join(',');
export function questionExposesKey({question:q}){
 if(q==null)return false;
 const mode=Object.hasOwn(geoModeNames,q.mode)&&geoModeNames[q.mode];
 return !mode||keys(q)!==['mode',...mode.fields].sort().join(',')||
  (mode.fields.includes('options')&&(!Array.isArray(q.options)||q.options.length!==4||
   !q.options.every(opt=>opt&&keys(opt)==='id,text'&&/^[a-f0-9]{32}$/.test(opt.id)&&typeof opt.text==='string')));
}

const MAP='https://raw.githubusercontent.com/prokopenkoad42-creator/karta-rossii/ea0c39727c406603402ce35121cc5f52dcdc9e3a/data/regions.topojson';
const FLAGS='/russian-flags/regions/3c411c7b305c678c49798cc610538c66108adbde/assets/';
// Use the original repository geography asset through the pinned URL. The
// loopback stand uses a synthetic flag image only to test loading and role
// isolation; it does not certify third-party artwork or its availability.
export function geoVisualAssets(regionIds,topology){
 const actual=topology.objects.ru89.geometries.map(r=>r.properties.id);
 assert.equal(new Set(regionIds).size,89);
 assert.equal(regionIds.length,89);
 assert.deepEqual([...actual].sort(),[...regionIds].sort());
 const flag=url=>url.origin==='https://raw.githubusercontent.com'&&url.pathname.startsWith(FLAGS)&&
  /^[a-z0-9-]+\/index\.svg$/.test(url.pathname.slice(FLAGS.length))&&!url.search;
 const headers={'access-control-allow-origin':'*'};
 return {
  matches:url=>url.href===MAP||flag(url),
  fulfill:(route,url)=>route.fulfill(url.href===MAP?{headers,json:topology}:{headers,contentType:'image/svg+xml',
   body:'<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="#c8b6e2"/></svg>'})
 };
}

export async function observeGeoQuestion(panel,mode,index,total,points,count,timeout=10000){
 const opts={state:'visible',timeout};
 await panel.locator('.geo-header strong').filter({hasText:new RegExp('^'+index+' / '+total+' пройдено · '+points+' очков$')}).waitFor(opts);
 const heading=panel.locator('h2').filter({hasText:geoModeNames[mode].title});
 await heading.waitFor(opts);
 const buttons=panel.locator('[data-geo-answer]');
 let asset,options;
 if(mode==='locate'){
  const paths=panel.locator('.geo-map-frame .geo-region[role="button"][data-region]');
  await paths.first().waitFor(opts);
  assert.equal(await paths.count(),count);
  assert.equal(await panel.locator('[data-geo-confirm]').isDisabled(),true);
  assert.equal(await buttons.count(),0);
  asset=await paths.first().getAttribute('data-region');
 }else{
  await panel.locator('[data-geo-answer]:enabled').first().waitFor(opts);
  options=await buttons.evaluateAll(nodes=>nodes.map(n=>[n.dataset.geoAnswer,n.querySelector('.geo-choice-label')?.textContent]));
  assert.equal(options.length,4);
  assert.equal(new Set(options.map(([id])=>id)).size,4);
  assert.equal(new Set(options.map(([,text])=>text)).size,4);
  assert.equal(await panel.locator('[data-geo-confirm]').count(),0);
  if(mode==='identify'){
   const focus=panel.locator('.geo-map-frame .geo-region.geo-focus[data-region]');
   await focus.waitFor(opts);
   assert.equal(await focus.count(),1);
   assert.equal(await focus.getAttribute('role'),null);
   asset=await focus.getAttribute('data-region');
  }else if(mode==='flag'){
   const flag=panel.locator('.geo-visual-slot.is-flag > img.geo-flag[alt="Флаг субъекта России"]');
   await flag.waitFor(opts);
   await flag.evaluate(img=>img.decode());
   assert.ok(await flag.evaluate(img=>img.complete&&img.naturalWidth>0));
   asset=await flag.getAttribute('src');
  }else if(mode==='silhouette'){
   const outline=panel.locator('.geo-visual-slot.is-silhouette > svg.geo-silhouette[aria-label="Контур неизвестного субъекта"] path');
   await outline.waitFor(opts);
   asset=await outline.getAttribute('d');
   assert.ok(asset?.startsWith('M'));
  }else if(mode==='detective'){
   asset=await panel.locator('.geo-clues span').allTextContents();
   assert.equal(asset.length,3);
   for(const [i,text] of asset.entries())assert.match(text,new RegExp('^Подсказка '+(i+1)+': .+'));
  }
 }
 assert.equal(await panel.locator('.geo-option-correct,[aria-label^="Правильный ответ"]').count(),0);
 return {text:await heading.innerText(),options,asset};
}

export async function submitGeoQuestion(panel,mode,answer,numWrites,index){
 if(mode!=='locate'){
  await panel.locator('[data-geo-answer='+JSON.stringify(answer)+']').click();
  return;
 }
 const map=panel.locator('.geo-map-frame .geo-map-svg');
 const fullView=await map.getAttribute('viewBox');
 await panel.getByRole('button',{name:'Увеличить',exact:true}).click();
 assert.notEqual(await map.getAttribute('viewBox'),fullView);
 await panel.getByRole('button',{name:'Вся карта',exact:true}).click();
 assert.equal(await map.getAttribute('viewBox'),'0 0 1120 480');
 assert.equal(numWrites(),index,'map viewport controls must not submit an answer');
 const region=map.locator('[data-region='+JSON.stringify(answer)+']');
 // Sample the real path's interior. Bounding-box centers can fall in the
 // sea or another polygon, and small shapes may be subpixel on the phone.
 await map.scrollIntoViewIfNeeded();
 const tappable=async target=>target.evaluate(path=>{
  const box=path.getBBox(),matrix=path.getScreenCTM();
  if(!matrix)return null;
  const ratios=[0.5,0.25,0.75,0.125,0.375,0.625,0.875];
  for(const rx of ratios)for(const ry of ratios){
   const p=new DOMPoint(box.x+rx*box.width,box.y+ry*box.height);
   const v=p.matrixTransform(matrix);
   const x=Math.round(v.x),y=Math.round(v.y);
   // A mouse hit at one CSS pixel is not a reliable finger target. Chromium
   // may adjust a touch to an adjacent polygon. Require a clear 24px-wide
   // interior around the tap; otherwise use the accessibility path below.
   const offsets=[-12,-6,0,6,12];
   if(path.isPointInFill(p)&&offsets.every(dx=>offsets.every(dy=>
    document.elementFromPoint(x+dx,y+dy)===path)))return {x,y};
  }
  return null;
 });
 let point=await tappable(region);
 // Use the original map's anchored zoom instead of trusting a retargeted
 // touch on a tiny full-map polygon. A wheel only changes the local view.
 for(let i=0;!point&&i<12;i++){
  const center=await region.evaluate(path=>{
   const box=path.getBBox(),m=path.getScreenCTM();
   if(!m)return null;
   const p=new DOMPoint(box.x+box.width/2,box.y+box.height/2).matrixTransform(m);
   return document.elementFromPoint(p.x,p.y)?.closest('.geo-map-svg')===path.ownerSVGElement?{x:p.x,y:p.y}:null;
  });
  if(!center)break;
  const before=await map.getAttribute('viewBox');
  await panel.page().mouse.move(center.x,center.y);
  await panel.page().mouse.wheel(0,-100);
  await panel.page().evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  if(await map.getAttribute('viewBox')===before)break;
  point=await tappable(region);
 }
 assert.equal(numWrites(),index,'targeted zoom must not submit an answer');
 if(point){
  await panel.page().touchscreen.tap(point.x,point.y);
 }else{
  // Exercise an actual touch selection before the keyboard accessibility
  // fallback for an unusually small or fragmented target.
  await panel.getByRole('button',{name:'Вся карта',exact:true}).click();
  await map.scrollIntoViewIfNeeded();
  const large=map.locator('[data-region="sakha"]');
  const reachable=await tappable(large);
  assert.ok(reachable,'the original map is not touch-selectable');
  await panel.page().touchscreen.tap(reachable.x,reachable.y);
  assert.equal(await map.locator('.geo-selected').getAttribute('data-region'),'sakha');
  assert.equal(numWrites(),index,'a touch on another region still must not submit');
  await region.press('Enter');
 }
 assert.equal(await map.locator('.geo-selected').getAttribute('data-region'),answer);
 assert.match(await panel.locator('.geo-message').innerText(),/Регион выбран/);
 const confirm=panel.getByRole('button',{name:'Подтвердить выбранный регион'});
 assert.equal(await confirm.isEnabled(),true);
 assert.equal(numWrites(),index,'locate touch selection must not submit before confirmation');
 await confirm.tap();
}
