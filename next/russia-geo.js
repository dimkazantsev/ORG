'use strict';
// QWIZ-PARTY interactive Russia geography game.
// Geography facts/scoring are server-owned. Map source is external and replaceable.
// Shape geometry source (provisional): prokopenkoad42-creator/karta-rossii; verify upstream reuse terms.
(()=>{
 const MAP_URL='https://raw.githubusercontent.com/prokopenkoad42-creator/karta-rossii/ea0c39727c406603402ce35121cc5f52dcdc9e3a/data/regions.topojson';
 const sessions=new Map();
 const FULL_MAP='0 0 1120 480';
 const tapSlop=e=>e.pointerType==='touch'||e.pointerType==='pen'?12:7;
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const labels={locate:'Найди субъект',identify:'Определи субъект',capital:'Административный центр',flag:'Узнай по флагу',
  silhouette:'Узнай по контуру',neighbour:'Соседние субъекты',detective:'Географический детектив',district:'Федеральный округ',coat:'Герб субъекта'};
 let geometry=null,loadPromise=null,geoKernel=null;
 // A separate instance keeps this public buffer independent of noise/ranking.
 function configureGeometry(module){
  geoKernel=null;
  try{
   if(!(module instanceof WebAssembly.Module))return false;
   const w=new WebAssembly.Instance(module,{}).exports;
   if(typeof w.qwiz_geo_project!=='function'||typeof w.qwiz_geo_bounds!=='function'||typeof w.qwiz_frame_ptr!=='function'||!(w.memory instanceof WebAssembly.Memory))return false;
   geoKernel={w,ptr:w.qwiz_frame_ptr(),view:null};return true;
  }catch{return false;}
 }
 function geoBuffer(k){
  if(!k.view||k.view.buffer!==k.w.memory.buffer)k.view=new Float64Array(k.w.memory.buffer,k.ptr,4096);
  return k.view;
 }
 function nativeArc(t,arc){
  const k=geoKernel;if(!k)return null;
  const [sx,sy]=t.transform.scale,[tx,ty]=t.transform.translate;
  if(![sx,sy,tx,ty].every(Number.isFinite))return null;
  try{
   const b=geoBuffer(k),pts=[];b[0]=0;b[1]=0;
   for(let start=0;start<arc.length;start+=2047){
    const count=Math.min(2047,arc.length-start);
    for(let i=0;i<count;i++){
     const p=arc[start+i];if(!Number.isFinite(p[0])||!Number.isFinite(p[1]))return null;
     b[2+i*2]=p[0];b[3+i*2]=p[1];
    }
    if(k.w.qwiz_geo_project(count,sx,sy,tx,ty)!==1)return null;
    for(let i=0;i<count;i++)pts.push([b[2+i*2],b[3+i*2]]);
   }
   return pts;
  }catch{geoKernel=null;return null;}
 }
 function roundedBounds(points){
  const k=geoKernel;
  if(k)try{
   const b=geoBuffer(k);b.set([Infinity,Infinity,-Infinity,-Infinity]);
   let valid=true;
   for(let start=0;start<points.length;start+=2046){
    const count=Math.min(2046,points.length-start);
    for(let i=0;i<count;i++){
     const p=points[start+i];b[4+i*2]=p[0];b[5+i*2]=p[1];
     if(!Number.isFinite(p[0])||!Number.isFinite(p[1]))valid=false;
    }
    if(!valid||k.w.qwiz_geo_bounds(count)!==1){valid=false;break;}
   }
   if(valid)return Array.from(b.subarray(0,4));
  }catch{geoKernel=null;}
  return points.reduce((a,p)=>[Math.min(a[0],p[0]),Math.min(a[1],p[1]),Math.max(a[2],p[0]),Math.max(a[3],p[1])],[Infinity,Infinity,-Infinity,-Infinity]);
 }
 const project=([lon,lat])=>[(lon-19.5)*6.55,(82-lat)*11.6];
 function arcCoords(t,idx){
  const rev=idx<0,arc=t.arcs[rev?~idx:idx];if(!arc)return [];
  let x=0,y=0;const pts=nativeArc(t,arc)??arc.map(p=>{x+=p[0];y+=p[1];return project([x*t.transform.scale[0]+t.transform.translate[0],y*t.transform.scale[1]+t.transform.translate[1]])});
  return rev?pts.reverse():pts;
 }
 function ring(t,ids){
  const coords=[];for(const id of ids){const a=arcCoords(t,id);if(coords.length)a.shift();coords.push(...a)}
  return coords.length?'M'+coords.map(x=>x.map(z=>z.toFixed(1)).join(',')).join('L')+'Z':'';
 }
 function shape(t,g){
  const polys=g.type==='Polygon'?[g.arcs]:g.arcs;
  return polys.map(p=>p.map(a=>ring(t,a)).join('')).join('');
 }
 async function loadMap(){
  if(geometry)return geometry;
  if(loadPromise)return loadPromise;
  loadPromise=fetch(MAP_URL,{mode:'cors',cache:'force-cache'}).then(r=>{if(!r.ok)throw Error('Карта временно недоступна');return r.json()})
   .then(t=>{
    const item=t.objects.ru89;
    if(item.geometries.length!==89)throw Error('В картографическом наборе нет 89 регионов');
    geometry=item.geometries.map(g=>{const path=shape(t,g),n=[...path.matchAll(/(-?\d+\.\d+),(-?\d+\.\d+)/g)].map(m=>[Number(m[1]),Number(m[2])]);
     const bounds=roundedBounds(n);
     const x=bounds[0],y=bounds[1],w=Math.max(8,bounds[2]-x),h=Math.max(8,bounds[3]-y);
     const padding=Math.max(10,Math.max(w,h)*.22);
     return{id:g.properties.id,path,name:g.properties.name_full,box:[x-padding,y-padding,w+2*padding,h+2*padding].map(z=>+z.toFixed(1)),
      cx:project([g.properties.clon,g.properties.clat])[0],cy:project([g.properties.clon,g.properties.clat])[1]}});
    return geometry;
   }).catch(e=>{loadPromise=null;throw e});
  return loadPromise;
 }
 // Centre the selected region in a readable viewport, including very small subjects.
 function regionViewBox(regionId){
  const g=geometry?.find(item=>String(item.id)===String(regionId));
  if(!g)return null;
  const [bx,by,bw,bh]=g.box;
  const w=Math.min(960,Math.max(135,bw*1.45,bh*1120/480*1.45));
  const h=w*480/1120;
  const cx=bx+bw/2,cy=by+bh/2;
  return [Math.max(0,Math.min(1120-w,cx-w/2)),Math.max(0,Math.min(480-h,cy-h/2)),w,h]
   .map(n=>+n.toFixed(2)).join(' ');
 }
 function revealTarget(t,selector){
  const node=t.root?.querySelector(selector);
  if(!node||!node.isConnected)return;
  // The mobile geography UI fits its viewport; scrolling it would hide other controls.
  if(window.matchMedia('(max-width:680px)').matches&&document.documentElement.classList.contains('player-compact'))return;
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  node.scrollIntoView?.({block:'center',inline:'nearest',behavior:reduced?'instant':'smooth'});
 }
 function mapMarkup(active=null,interactive=false,silhouette=false){
  if(!geometry)return '<div class="geo-map-loading">Загружаем карту субъектов России…</div>';
  if(silhouette){
    const g=geometry.find(z=>z.id===active);
    return g?'<svg class="geo-map-svg geo-silhouette" viewBox="'+g.box.join(' ')+'" role="img" aria-label="Контур неизвестного субъекта"><path d="'+g.path+'"/></svg>':'';
  }
  const paths=geometry.map(g=>'<path class="geo-region '+(g.id===active?'geo-focus':'')+'" data-region="'+esc(g.id)+'" d="'+g.path+'" aria-label="'+(interactive?'Выбрать субъект на карте':'Субъект на карте')+'" '+(interactive?'role="button" tabindex="0"':'')+'/>').join('');
  // Avoid overlapping transparent hit targets that select neighboring regions.
  return '<div class="geo-map-frame"><svg class="geo-map-svg" viewBox="0 0 1120 480" preserveAspectRatio="xMidYMid meet" role="group" aria-label="Интерактивная карта субъектов России"><g>'+paths+'</g></svg>'+
    '</div>';
 }
 function options(q,t=null,feedbackActive=false){
  const correct=feedbackActive?String(t?.lastAnswer?.correct_text||'').trim():null;
  return '<div class="geo-options'+(feedbackActive?' is-revealed':'')+'">'+(q.options||[]).map((x,index)=>{
    const right=Boolean(correct&&String(x.text||'').trim()===correct);
    const wrong=Boolean(feedbackActive&&!right&&String(t?.chosenAnswerId||'')===String(x.id));
    const css=right?'geo-option-correct':wrong?'geo-option-wrong':'';
    const explanation=right?'Правильный ответ':'Вариант ответа';
    return '<button type="button" data-geo-answer="'+esc(x.id)+'" class="'+css+'" aria-label="'+explanation+': '+esc(x.text)+'"'+
      (feedbackActive||t?.reconcile?' disabled':'')+'><span class="geo-choice-number" aria-hidden="true">'+String.fromCharCode(65+index)+'</span><span class="geo-choice-label">'+esc(x.text)+'</span>'+(right?'<span class="geo-result-mark" aria-hidden="true">✓</span>':'')+'</button>';
   }).join('')+'</div>';
 }
 function prompt(q){
  switch(q.mode){
   case 'locate':return 'Найдите на карте: '+q.name;
   case 'identify':return 'Как называется выделенный субъект?';
   case 'capital':return 'Какой административный центр у субъекта «'+q.name+'»?';
   case 'flag':return 'Какому субъекту принадлежит этот флаг?';
   case 'silhouette':return 'Какой субъект изображён по контуру?';
   case 'neighbour':return 'Какой субъект граничит с «'+q.name+'»?';
   case 'detective':return 'Найдите субъект по подсказкам';
   case 'district':return 'К какому федеральному округу относится «'+q.name+'»?';
   default:return 'Определите субъект';
  }
 }
 // Include opaque option tokens so an open question in a different run
 // cannot be mistaken for the previous question just because its title matches.
 function questionKey(v){
  const q=v?.question;
  return q?JSON.stringify([v.index,q.mode,q.name,q.region,q.flag,q.options?.map(x=>x.id)]):null;
 }
 function roundState(t){
  const v=t.view;if(!v)return;
  const root=t.root;
  if(!root?.isConnected){stop(t.kind);return}
  const feedbackActive=Boolean(t.lastAnswer&&Date.now()<t.feedbackUntil);
  // The final answer must be revealed even when the server closes the round.
  if(!v.active&&!feedbackActive){root.innerHTML='<div class="geo-wait">Раунд карты завершён.</div>';return}
   const q=feedbackActive?(t.revealQuestion||v.question):v.question,done=!q||(!v.open&&!feedbackActive);
   const key=[v.index,q?.mode,q?.name,q?.region,feedbackActive,done].join(':');
   const taskKey=questionKey({index:v.index,question:q});
   if(t.taskKey!==undefined&&t.taskKey!==taskKey&&!feedbackActive){t.selectedRegion=null;t.message='';t.pointers?.clear();}
   if(!feedbackActive)t.taskKey=taskKey;
   if(t.renderKey===key&&root.querySelector('.geo-game')){
     const time=root.querySelector('.geo-footer>span');if(time)time.textContent='Осталось '+Math.max(0,v.remaining)+' сек.';
     return;
   }
   t.renderKey=key;
   const oldSvg=root.querySelector('.geo-map-frame .geo-map-svg');
   if(oldSvg&&!oldSvg.classList.contains('geo-silhouette'))t.zoomBox=oldSvg.getAttribute('viewBox');
   // A new "find this region" task must not inherit the previous answer's zoom.
   if(t.viewportTaskKey!==taskKey){
     t.viewportTaskKey=taskKey;
     if(q?.mode==='locate'&&!feedbackActive){t.zoomBox=null;t.zoomAnchor=null;}
   }
  let hint='';
  if(q?.mode==='detective')hint='<div class="geo-clues"><span>Подсказка 1: '+esc(q.region_type)+'</span><span>Подсказка 2: '+esc(q.district)+'</span><span>Подсказка 3: центр — '+esc(q.capital)+'</span></div>';
  const img=q?.mode==='flag'&&q.flag?'<img class="geo-flag" loading="lazy" decoding="async" alt="Флаг субъекта России" src="https://raw.githubusercontent.com/russian-flags/regions/3c411c7b305c678c49798cc610538c66108adbde/assets/'+encodeURIComponent(q.flag)+'/index.svg">':'';
  const qmode=q?.mode||'locate';const interactive=qmode==='locate',silhouette=qmode==='silhouette';const showMap=['locate','identify','silhouette'].includes(qmode);
  const correctName=String(t.lastAnswer?.correct_text||((q?.mode==='locate')?q?.name:'')||'').trim();
  const feedback=feedbackActive?
   '<span class="geo-result-label '+(t.lastAnswer.correct?'is-correct':'is-wrong')+'">'+(t.lastAnswer.correct?'Верно!':'Неверно')+'</span>':'';
  // The image box stays mounted at a constant size for the whole question.
  // Only the correct answer tile changes its appearance during reveal.
  const visual=(qmode==='flag'||qmode==='silhouette')?'<div class="geo-visual-slot is-'+qmode+'">'+
   (qmode==='flag'?img:(geometry?mapMarkup(q.region,false,true):'<div class="geo-map-loading">Загружаем контур…</div>'))+'</div>':img+
   (showMap?(t.mapError?'<div class="geo-map-loading">Не удалось загрузить карту. <button type="button" data-geo-map-retry>Повторить загрузку</button></div>':mapMarkup(qmode==='identify'?q.region:null,interactive&&!feedbackActive)):'');
   root.innerHTML='<section class="geo-game"><div class="geo-header"><span>КАРТА РОССИИ / '+esc(labels[qmode]||'Знание регионов')+'</span><strong>'+v.index+' / '+v.total+' пройдено · '+v.score+' очков</strong></div>'+
   '<div class="geo-progress"><span style="width:'+Math.min(100,100*v.index/Math.max(1,v.total))+'%"></span></div>'+
   (done?'<div class="geo-done"><h2>'+(v.finished?'Готово!':'Время вышло')+'</h2><p>Верно: '+v.correct+' из '+v.total+'. Баллы сохранены на сервере.</p></div>':
   '<h2>'+esc(prompt(q))+'</h2>'+hint+visual+
   (showMap&&qmode!=='silhouette'?'<div class="geo-map-toolbar" aria-label="Масштаб карты"><button type="button" data-geo-zoom="in" aria-label="Увеличить">＋</button><button type="button" data-geo-zoom="out" aria-label="Уменьшить">−</button><button type="button" data-geo-zoom="reset">Вся карта</button></div>':'')+
   (interactive?'<p class="geo-tip">Коснитесь региона, затем подтвердите. Перемещайте карту пальцем, приближайте двумя или кнопкой «+».</p>'+
     '<button type="button" class="geo-confirm" data-geo-confirm '+(feedbackActive||!t.selectedRegion||t.busy||t.reconcile?'disabled':'')+' aria-label="Подтвердить выбранный регион">Подтвердить выбор</button>'
    :options(q,t,feedbackActive)))+
   '<p class="geo-message" role="status" aria-live="polite">'+(feedbackActive?
    (interactive?'<span class="geo-confirm-result '+(t.lastAnswer.correct?'is-correct':'is-wrong')+'">'+(t.lastAnswer.correct?'Верно!':'Неверно!')+' Правильный ответ: '+esc(correctName||'выделенный зелёным регион')+'</span>':feedback+' Правильный ответ: '+esc(correctName||'см. выделенный вариант'))
    :esc(t.message||''))+'</p>'+
   '<div class="geo-footer"><span>Осталось '+v.remaining+' сек.</span><small>Результат каждого игрока индивидуален</small></div></section>';
  const nextSvg=root.querySelector('.geo-map-frame .geo-map-svg');
   if(nextSvg&&!nextSvg.classList.contains('geo-silhouette')){
     // Fill the available phone viewport without distorting the outline.
     // Touch drag and zoom controls expose regions outside the initial crop.
     nextSvg.setAttribute('preserveAspectRatio','xMidYMid meet');
     if(t.zoomBox)nextSvg.setAttribute('viewBox',t.zoomBox);
     if(t.selectedRegion&&!feedbackActive)nextSvg.querySelectorAll('.geo-region').forEach(p=>p.classList.toggle('geo-selected',p.dataset.region===t.selectedRegion));
     const correctId=feedbackActive?(t.lastAnswer.correct_region_id||(qmode==='identify'?q?.region:null)):null;
     if(correctId){
       nextSvg.querySelectorAll('[data-region]').forEach(n=>{
         if(String(n.dataset.region)===String(correctId))n.classList.add('geo-correct-answer');
         else if(n.dataset.region===t.lastAnswer.selected_region_id)n.classList.add('geo-wrong-answer');
       });
     }
     const focusId=correctId||(qmode==='identify'&&!feedbackActive?q?.region:null);
     const focusKey=focusId?taskKey+':'+(feedbackActive?'answer:':'question:')+focusId:null;
     if(focusId&&t.focusKey!==focusKey){
       const focusBox=regionViewBox(focusId);
       if(focusBox){
         t.focusKey=focusKey;t.zoomBox=focusBox;nextSvg.setAttribute('viewBox',focusBox);
         if(qmode!=='locate')requestAnimationFrame(()=>{if(!t.closed&&t.focusKey===focusKey)revealTarget(t,'.geo-map-frame')});
       }
     }
   }
   if(feedbackActive&&!t.lastAnswer.correct_region_id&&t.feedbackScrollKey!==key){
     t.feedbackScrollKey=key;
     requestAnimationFrame(()=>{if(!t.closed)revealTarget(t,t.root.querySelector('.geo-option-correct')?'.geo-option-correct':'.geo-answer-feedback')});
   }
   if(showMap&&!geometry&&!done&&!t.mapPending&&!t.mapError){t.mapPending=true;loadMap().then(()=>{t.mapPending=false;t.renderKey=null;roundState(t)}).catch(e=>{t.mapPending=false;t.mapError=true;t.renderKey=null;t.message='Геометрия недоступна: '+e.message;roundState(t)})}
 }
 async function boundedViewRequest(t,kind,invoke){
  const controller=new AbortController(),slot=kind+'Controller';
  t[slot]=controller;
  let timer;
  try{
   const canceled=new Promise((_,reject)=>{
    controller.signal.addEventListener('abort',()=>reject(Error('Сервер карты не ответил')),{once:true});
    timer=setTimeout(()=>controller.abort(),4500);
   });
   const call=(name,args)=>{
    if(t.closed||controller.signal.aborted)throw Error('Запрос отменён');
    const request=t.client.rpc(name,args);
    return typeof request?.abortSignal==='function'?request.abortSignal(controller.signal):request;
   };
   return await Promise.race([canceled,invoke(call)]);
  }finally{clearTimeout(timer);if(t[slot]===controller)t[slot]=null;}
 }
 async function fetchView(t,answer=null){
  if(t.closed||t.busy)return;
  if(answer===null){
   if(!t.reading)t.reading=queryView(t,null).finally(()=>{t.reading=null;});
   return t.reading;
  }
  if(t.reconcile||t.roomPaused||t.view?.paused)return;
  const key=questionKey(t.view),index=t.view?.index;
  t.busy=true;
  try{
   // A delayed poll can verify this question but must not send the answer to
   // the next question. A transport timeout does not tell us what committed.
   await t.reading;
   if(t.closed)return;
   if(t.view?.open&&!t.view.paused&&!t.roomPaused&&questionKey(t.view)===key&&Date.now()>=t.feedbackUntil){
    await queryView(t,answer);
   }else{
    t.renderKey=null;
    t.busy=false;
    roundState(t);
   }
  }catch{
   if(t.closed)return;
   t.reconcile={key,index};
   t.message='Уточняем статус ответа…';
   t.renderKey=null;
   roundState(t);
  }finally{t.busy=false;}
  // Never replay a possibly accepted write. A new snapshot alone decides
  // whether this question is still open or the server has already moved on.
  if(t.reconcile&&!t.closed&&navigator.onLine)void fetchView(t);
 }
 async function queryView(t,answer){
  try{
   const read=answer===null,args={p_room:t.roomId};
   const result=await boundedViewRequest(t,read?'read':'write',async call=>{
    if(!read)return call('qwiz_geo_play',{...args,p_answer:answer});
    if(t.legacyGeoRead)return call('qwiz_geo_play',{...args,p_answer:null});
    const res=await call('qwiz_geo_read',args);
    if(!t.closed&&(res.error?.code==='PGRST202'||res.error?.code==='42883')){
     t.legacyGeoRead=true;return call('qwiz_geo_play',{...args,p_answer:null});
    }
    if(res.error||!res.data?._write_required)return res;
    return call('qwiz_geo_play',{...args,p_answer:null});
   });
   if(t.closed)return;
   if(result?.error)throw result.error;
   const data=result?.data;
   if(typeof data?.active!=='boolean')throw Error('Сервер карты не вернул состояние');
   if(read&&t.reconcile){
    const sameOpen=data.active&&data.open&&!data.paused&&!t.roomPaused&&Number(data.remaining)>0
      &&questionKey(data)===t.reconcile.key;
    const moved=Number.isInteger(data.index)&&Number.isInteger(t.reconcile.index)&&data.index>t.reconcile.index;
    const ended=!data.active||data.finished||data.open===false;
    if(sameOpen||moved||ended){
     t.reconcile=null;t.renderKey=null;
     t.message=sameOpen?'Не удалось подтвердить ответ. Можно ответить снова.':'';
    }
   }
   if(data.last_answer&&(answer!==null||data.timed_out===true)){
     t.revealQuestion=t.view?.question;
     t.lastAnswer=data.last_answer;t.feedbackUntil=Date.now()+1750;
     if(t.feedbackTimer)clearTimeout(t.feedbackTimer);
     t.feedbackTimer=setTimeout(()=>{if(!t.closed&&Date.now()>=t.feedbackUntil){
       t.lastAnswer=null;t.revealQuestion=null;t.renderKey=null;t.feedbackScrollKey=null;
       roundState(t);
     }},1770);
   }
   t.view=data;t.receivedAt=Date.now();t.failures=0;
   // The server returns the previous question's remaining time after an answer.
   // Reconcile on the next bounded read; never increment the server deadline.
   t.deadline=t.receivedAt+Math.max(0,Number(data.remaining)||0)*1000;
   t.lastRead=t.receivedAt;
   if(answer!==null)t.message=data.last_correct?'Верно! +10 очков':'Нет, этот ответ неверный.';
   roundState(t);
  }catch(e){
   if(t.closed)return;
   if(answer!==null)throw e;
   if(t.busy)return;
   t.failures=(t.failures||0)+1;t.lastRead=Date.now();
   t.message=t.reconcile?'Не удалось проверить статус ответа. Ждём связи…':e.message||'Нет связи. Попробуйте ещё раз.';
   const notice=t.root?.querySelector('.geo-message');
   if(notice)notice.textContent=t.message;
  }
 }
 function bindZoom(root){
  const svg=root.querySelector('.geo-map-svg');if(!svg)return;
  let box=[0,0,1120,480];
  const update=()=>svg.setAttribute('viewBox',box.join(' '));
  root.addEventListener('click',e=>{
   const z=e.target.closest('[data-geo-zoom]');if(!z)return;
   const a=z.dataset.geoZoom;
   if(a==='reset')box=[0,0,1120,480];
   else{const k=a==='in'?.72:1.38,w=Math.max(62,Math.min(1120,box[2]*k)),h=w*480/1120;
    box=[Math.max(0,Math.min(1120-w,box[0]+(box[2]-w)/2)),Math.max(0,Math.min(480-h,box[1]+(box[3]-h)/2)),w,h];}
   update();
  });
 }
 function modifyView(svg,scale=1,dx=0,dy=0,px=null,py=null){
  if(!svg)return;
  const rect=svg.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  let [x,y,w,h]=svg.getAttribute('viewBox').split(' ').map(Number);
  const fit=Math.min(rect.width/w,rect.height/h),mapW=w*fit,mapH=h*fit;
  const u=px===null?.5:Math.max(0,Math.min(1,(px-rect.left-(rect.width-mapW)/2)/mapW));
  const v=py===null?.5:Math.max(0,Math.min(1,(py-rect.top-(rect.height-mapH)/2)/mapH));
  const nw=Math.max(55,Math.min(1120,w/Math.max(.4,Math.min(2.5,scale)))),nh=nw*480/1120;
  x=Math.max(0,Math.min(1120-nw,x+(w-nw)*u-dx*nw/mapW));
  y=Math.max(0,Math.min(480-nh,y+(h-nh)*v-dy*nh/mapH));
  svg.setAttribute('viewBox',[x,y,nw,nh].join(' '));
 }
 function selectRegion(t,node){
  const selected=node?.dataset?.region;
  if(!selected||t.busy||t.reconcile||t.view?.paused||t.roomPaused||!t.view?.open||t.view?.question?.mode!=='locate')return false;
  t.selectedRegion=selected;
  const previous=t.root.querySelector('.geo-region.geo-selected');
  if(previous!==node)previous?.classList.remove('geo-selected');
  node.classList.add('geo-selected');
  const button=t.root.querySelector('[data-geo-confirm]');
  if(button){button.disabled=false;button.textContent='Подтвердить выбор';button.setAttribute('aria-label','Подтвердить выбранный регион');}
  t.message='Регион выбран. Нажмите «Подтвердить».';
  const label=t.root.querySelector('.geo-message');if(label)label.textContent=t.message;
  // Keep confirmation fixed in the same place; selection must never scroll or reveal it.
  return true;
 }
 function mountPlayer(root,s,ctx){
  if(s.phase!=='intermission'||s.activity?.settings?.arcade_mode!=='russia_map')return false;
  const key=JSON.stringify([s.code,s.room_id,s.activity?.card_position,s.activity?.settings?.round_card,s.index,s.activity?.entered_at,s.me?.id,'player']),existing=sessions.get(key);
  if(existing&&!existing.closed&&existing.root===root&&existing.client===(ctx.client||ctx.db)){if(existing.roomPaused!==!!s.paused){existing.roomPaused=!!s.paused;void fetchView(existing);}return true;}
  stop('player');
  const t={root,client:ctx.client||ctx.db,roomId:s.room_id,roomPaused:!!s.paused,kind:'player',closed:false,view:null,busy:false,message:'',mapPending:false,pointers:new Map(),suppressUntil:0,zoomBox:null,selectedRegion:null,lastAnswer:null,feedbackUntil:0,revealQuestion:null,renderKey:null,gestureMoved:false,focusKey:null};sessions.set(key,t);
  root.innerHTML='<section class="geo-game"><h2>Карта России</h2><p>Готовим вашу индивидуальную карту…</p></section>';
  t.onClick=e=>{
   if(e.target.closest('[data-geo-map-retry]')){t.mapError=false;t.message='Повторяем загрузку карты…';roundState(t);return}
   const zoom=e.target.closest('[data-geo-zoom]');
   if(zoom){const svg=root.querySelector('.geo-map-frame .geo-map-svg');if(!svg)return;
    const action=zoom.dataset.geoZoom;
    if(action==='reset'){t.zoomAnchor=null;svg.setAttribute('viewBox',FULL_MAP);}
    else modifyView(svg,action==='in'?1/.72:1/1.38,0,0,t.zoomAnchor?.x??null,t.zoomAnchor?.y??null);
    t.zoomBox=svg.getAttribute('viewBox');return;
   }
   if(Date.now()<t.feedbackUntil||t.busy||t.reconcile||t.view?.paused||t.roomPaused)return;
   // Map dragging suppression never blocks an ordinary answer or Confirm button.
   const confirm=e.target.closest('[data-geo-confirm]');
   if(confirm){
     if(t.selectedRegion&&t.view?.open&&!confirm.disabled){
       confirm.disabled=true;confirm.setAttribute('aria-busy','true');confirm.textContent='Проверяем…';confirm.classList.add('geo-option-pending');
       const status=root.querySelector('.geo-message');if(status)status.textContent='Проверяем ответ…';
       fetchView(t,t.selectedRegion);
     }
     return;
   }
   const b=e.target.closest('[data-geo-answer],[data-region]');
   if(!b||!t.view?.open||!t.view?.question)return;
   if(b.dataset.region){
     // Pointer selection happens exactly once on release; click is a
     // keyboard-only fallback. Prevent synthetic touch clicks choosing a
     // second neighbouring path when mobile browsers retarget the event.
     if(e.detail!==0||Date.now()<t.suppressUntil||t.pointers.size)return;
     selectRegion(t,b);return;
   }
   if(b.disabled)return;
   const selected=b.dataset.geoAnswer;
   t.chosenAnswerId=selected;
   b.classList.add('geo-option-pending');b.setAttribute('aria-busy','true');
   root.querySelectorAll('[data-geo-answer]').forEach(button=>button.disabled=true);
   const message=root.querySelector('.geo-message');if(message)message.textContent='Проверяем ответ…';
   fetchView(t,selected);
  };
  root.addEventListener('click',t.onClick);
  t.onPointerDown=e=>{
   const svg=e.target.closest?.('.geo-map-frame .geo-map-svg');if(!svg||t.busy||Date.now()<t.feedbackUntil||e.button!==0)return;
   // Keep tracking the gesture if the pointer leaves the map frame.
   try{svg.setPointerCapture(e.pointerId)}catch{}
   t.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,region:e.target.closest?.('[data-region]')||null});
   if(t.pointers.size===1)t.gestureMoved=false;
   else t.gestureMoved=true;
    // A drag or pinch must not submit a region as an answer.
  };
  t.onPointerMove=e=>{
   if(!t.pointers.has(e.pointerId))return;
   const svg=root.querySelector('.geo-map-frame .geo-map-svg');if(!svg)return;
   const before=[...t.pointers.values()].map(p=>({...p}));
   const old=t.pointers.get(e.pointerId);const dx=e.clientX-old.x,dy=e.clientY-old.y;
   t.pointers.set(e.pointerId,{...old,x:e.clientX,y:e.clientY});
   const now=[...t.pointers.values()];
   const dragDistance=Math.hypot(e.clientX-old.startX,e.clientY-old.startY);
   if(before.length===1&&!t.gestureMoved&&dragDistance<=tapSlop(e))return;
   if(Math.abs(dx)+Math.abs(dy)<.5)return;
   t.gestureMoved=true;t.suppressUntil=Date.now()+850;e.preventDefault();
   if(before.length===1)modifyView(svg,1,dx,dy);
   else{
    const dist=p=>Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
    const centre=p=>({x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2});
    const previous=centre(before),next=centre(now);
    modifyView(svg,Math.max(.5,Math.min(2,dist(now)/Math.max(1,dist(before)))),next.x-previous.x,next.y-previous.y,previous.x,previous.y);
   }
   t.zoomBox=svg.getAttribute('viewBox');
  };
   t.onPointerUp=e=>{
   const pointer=t.pointers.get(e.pointerId);
   t.pointers.delete(e.pointerId);
   if(e.type==='pointercancel'||!pointer)return;
   const traveled=Math.hypot(e.clientX-pointer.startX,e.clientY-pointer.startY);
   if(t.gestureMoved||traveled>tapSlop(e)||t.pointers.size){
     t.suppressUntil=Date.now()+550;return;
   }
   // For a short tap, keep the polygon actually pressed; a finger may
   // drift a few pixels across its border. Never infer a nearby region.
   t.zoomAnchor={x:e.clientX,y:e.clientY};
   if(pointer.region&&t.root.contains(pointer.region))selectRegion(t,pointer.region);
  };
  t.onWheel=e=>{
   const svg=e.target.closest?.('.geo-map-frame .geo-map-svg');if(!svg)return;
   e.preventDefault();t.suppressUntil=Date.now()+600;
   modifyView(svg,e.deltaY<0?1.23:.81,0,0,e.clientX,e.clientY);
   t.zoomBox=svg.getAttribute('viewBox');
  };
  t.onKeyDown=e=>{
   if((e.key!=='Enter'&&e.key!==' ')||!e.target.matches?.('.geo-region[data-region]'))return;
   e.preventDefault();if(t.busy||!t.view?.open||t.view?.question?.mode!=='locate')return;
   if(selectRegion(t,e.target))root.querySelector('[data-geo-confirm]')?.focus({preventScroll:true});
  };
  root.addEventListener('pointerdown',t.onPointerDown);
  root.addEventListener('pointermove',t.onPointerMove);
  root.addEventListener('pointerup',t.onPointerUp);
  root.addEventListener('pointercancel',t.onPointerUp);
  root.addEventListener('wheel',t.onWheel,{passive:false});
  root.addEventListener('keydown',t.onKeyDown);

  fetchView(t);
  t.pollOffset=350+Math.floor(Math.random()*850);
  t.interval=setInterval(()=>{
   if(document.hidden||t.busy||!navigator.onLine||t.closed)return;
   const now=Date.now(),v=t.view;
   if(v&&!v.paused&&!t.roomPaused&&Number.isFinite(t.deadline)){
    const left=Math.max(0,Math.ceil((t.deadline-now)/1000));
    if(v.remaining!==left){v.remaining=left;const foot=root.querySelector('.geo-footer>span');if(foot)foot.textContent='Осталось '+left+' сек.';}
   }
   if(v&&(v.finished||v.active===false))return;
   const age=now-(t.lastRead||0);
   const cadence=t.failures?Math.min(15000,4000*2**Math.min(2,t.failures-1)):4000;
   if(t.reading)return;
    // One eager deadline check per server question; after that use the normal
    // watchdog. A closed question must not trigger a retry every second.
    const deadlineKey=v?[v.index,v.question?.mode,v.question?.name,v.question?.region].join(':'):null;
    const eager=!t.failures&&v?.open&&!v.paused&&!t.roomPaused&&v.remaining===0&&deadlineKey!==t.deadlineReadKey&&age>=t.pollOffset+500;
    if(eager)t.deadlineReadKey=deadlineKey;
    if(eager||age>=cadence+t.pollOffset)void fetchView(t);
  },250);
  return true;
 }
 function mountProjector(root,s,client){
  if(s.phase!=='intermission'||s.activity?.settings?.arcade_mode!=='russia_map')return false;
  const key=s.code+':screen',existing=sessions.get(key);if(existing&&!existing.closed&&existing.root===root)return true;
  stop('screen');
  const t={root,client,kind:'screen',closed:false};sessions.set(key,t);
  root.innerHTML='<section class="geo-projector"><span class="geo-kicker">ГЕОГРАФИЧЕСКИЙ РАУНД</span><h1>'+esc(s.activity?.title||'Карта России')+'</h1><p>У каждого игрока — индивидуальная карта и случайные задания.</p>'+
   '<div class="round-live-art" aria-hidden="true"><svg viewBox="0 0 240 160" fill="none"><circle cx="120" cy="80" r="65" fill="#e8ddfc"/><path d="M120 20C93 20 72 41 72 67c0 35 48 74 48 74s48-39 48-74c0-26-21-47-48-47Z" fill="#9c73e8" stroke="#6a39bd" stroke-width="4"/><circle cx="120" cy="67" r="19" fill="#fff"/></svg></div>'+
   '<p>Найдите регион, столицу, флаг, контур или соседа на своём телефоне. Ответы на общий экран не выводятся.</p></section>';
  // This static scene does not consume geo projection data. The room watchdog
  // already advances the authoritative round; no additional RPC is needed.
  return true;
 }
 function stop(kind){for(const [key,t] of sessions){if(t.kind!==kind)continue;t.closed=true;t.readController?.abort();t.writeController?.abort();clearInterval(t.interval);if(t.feedbackTimer)clearTimeout(t.feedbackTimer);if(t.onClick)t.root?.removeEventListener('click',t.onClick);for(const [event,handler] of [['pointerdown',t.onPointerDown],['pointermove',t.onPointerMove],['pointerup',t.onPointerUp],['pointercancel',t.onPointerUp],['wheel',t.onWheel],['keydown',t.onKeyDown]])if(handler)t.root?.removeEventListener(event,handler);sessions.delete(key)}}
 function usePreviewGeometry(regions){
  if(window.parent!==window&&new URLSearchParams(location.search).get('card-preview')==='1')geometry=regions;
 }
 window.QwizGeo=Object.freeze({mountPlayer,mountProjector,stop,loadMap,configureGeometry,usePreviewGeometry,labels,MAP_URL});
})();
