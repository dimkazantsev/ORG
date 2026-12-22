'use strict';
// Shared question visuals and audio; scoring and phase transitions stay on the server.
window.QwizStage=(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const miniGameRules={
 tug:{title:'Тап-баттл',who:'Все участники каждой команды.',how:'После отсчёта быстро нажимайте кнопку «ЖМИ» на своём телефоне.',goal:'Наберите как можно больше нажатий. Если включён учёт размера команд, применяется поправка на состав.'},
 captain:{title:'Дуэль капитанов',who:'Играют капитаны. Остальные участники наблюдают за прогрессом.',how:'Открывайте по две плитки и находите одинаковые символы. Всего 12 плиток и 6 пар.',goal:'Найдите все пары быстрее соперников. При равном времени учитывается число ходов.'},
 sequence_memory:{title:'Секретный код',who:'Каждый участник играет за свою команду.',how:'После 5 секунд подготовки запомните порядок символов, затем воспроизведите его и нажмите «Подтвердить».',goal:'За точное восстановление кода начисляются очки. Команды сравниваются по результату.'},
 russia_map:{title:'Карта России',who:'Каждый участник выполняет свои задания.',how:'Читайте вопрос, выбирайте регион на карте или вариант ответа и подтверждайте выбор.',goal:'Правильно решите как можно больше заданий за время раунда.'},
 rocket:{title:'Дино-забег',who:'Участники выбранных команд.',how:'Следите за препятствиями и нажимайте кнопку прыжка вовремя.',goal:'Преодолейте как можно больше препятствий.'},
 blitz:{title:'Русская рулетка',who:'Все допущенные к раунду участники.',how:'После отсчёта выберите один номер от 1 до 8. Выбор можно изменить до конца ставок.',goal:'Зелёная позиция — продолжаете игру. Красная — пропускаете следующий раунд.'}
 };
 function miniRulesList(mode,override){const r=override||miniGameRules[mode];if(!r)return '';return '<dl class="mini-rules-list">'+(r.rows||[['Кто играет',r.who],['Что делать',r.how],['Каков результат',r.goal]]).map(([label,value],i)=>'<div><span aria-hidden="true">0'+(i+1)+'</span><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>';}
 function miniRulesMarkup(mode,seconds=10,clockId='',options={}){
  const r=options.rules||miniGameRules[mode];if(!r)return '';
  return '<section class="mini-rules" data-mini-rules="'+esc(mode)+'" aria-label="'+esc(options.label||'Правила игры')+'"><div class="mini-rules-timer" data-round-intro-count><span>'+esc(options.clockLabel||'ДО НАЧАЛА')+'</span><strong'+(clockId?' id="'+esc(clockId)+'"':'')+'>'+Math.max(0,Number(seconds)||0)+'</strong><small>секунд</small></div><div class="mini-rules-title"><span>'+esc(options.eyebrow||'КВИЗ-ПРИЗ · ПРАВИЛА ИГРЫ')+'</span><h1>'+esc(r.title)+'</h1></div>'+miniRulesList(mode,r)+'<p class="mini-rules-foot">'+esc(options.foot||'Игра начнётся автоматически после отсчёта.')+'</p></section>';
 }
 const literaturePrefix='Кто написал этот отрывок?\n\n';
 const isLiteraturePrompt=p=>typeof p==='string'&&p.startsWith(literaturePrefix)&&p.length>literaturePrefix.length;
 const promptContent=p=>isLiteraturePrompt(p)
  ?esc(literaturePrefix.trim())+'<span class="literature-excerpt">'+esc(p.slice(literaturePrefix.length))+'</span>'
  :esc(p);
 // Keep full labels, shrinking only when their actual available width requires it.
 const fitSelector=".team-matrix-name,.habitat-team>strong,.team-confirm-card strong,.my-team-identity strong,.team-board-heading strong,.projection-ready-team strong,.host-rank-label,.host-rank-name:not(:has(.host-rank-label)),.team-card-head h4,.moderator-slide-metrics>div>span,.moderator-choice:not(.has-flag):not(.has-stripes)>span:not(.host-correct-label),#playerTeamName,.my-team-identity strong,.finale-rank-name>strong,.round-score-list>li>strong,.team-row>div>strong,.projection-answer-text,.option>span:last-child:not(.letter),.rich-choice>span:last-child:not(.letter),.projection-option>span:last-child:not(.letter),.card-play-answer>span:last-child:not(.card-play-letter),.flag-choice-label,.arcade-rank-name,.geo-choice-label,.arcade-choices button>span:last-child:not(.arcade-choice-letter),.moderator-live-team>span,.moderator-option-text,.card-play-choice,.projection-ranking li>strong,.start-team-list strong";
 const fitCache=new WeakMap();
 const fitContext=document.createElement?.('canvas')?.getContext?.('2d')||null;
 let fitFrame=0;
 function fitLabels(){
  fitFrame=0;if(!fitContext)return;
  for(const el of document.querySelectorAll(fitSelector)){
   if(!el.getClientRects().length||el.querySelector('img,svg,canvas,.flag-stripe-art'))continue;
   const label=el.textContent.trim(),width=el.clientWidth;
   if(!label||width<1)continue;
   const key=width+'|'+label+'|'+innerWidth+'|'+innerHeight;
   if(fitCache.get(el)===key)continue;
   el.style.removeProperty('font-size');
   const cs=getComputedStyle(el),base=parseFloat(cs.fontSize);
   if(!Number.isFinite(base))continue;
   const available=el.clientWidth-(parseFloat(cs.paddingLeft)||0)-(parseFloat(cs.paddingRight)||0);
   if(available<1)continue;
   fitContext.font=[cs.fontStyle,cs.fontWeight,base+'px',cs.fontFamily].join(' ');
   const measured=fitContext.measureText(label.replace(/\s+/g,' ')).width;
   const min=Math.min(base,Math.max(9,base*.60));
   if(measured>available-1){
    const size=Math.max(min,Math.min(base,Math.floor(base*(available-1)/measured*10)/10));
    el.style.setProperty('font-size',size+'px','important');
   }
   fitCache.set(el,el.clientWidth+'|'+label+'|'+innerWidth+'|'+innerHeight);
  }
 }
 function scheduleLabelFit(){if(!fitFrame)fitFrame=requestAnimationFrame(fitLabels)}
 function initLabelFit(){
  scheduleLabelFit();
  new MutationObserver(scheduleLabelFit).observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden']});
  if(typeof ResizeObserver==='function'){
   const ro=new ResizeObserver(scheduleLabelFit);
   for(const id of ['gameContent','projectionMain','hostLive','workspace','liveConsole','hostRanksDialog','teamGrid']){const el=document.getElementById(id);if(el)ro.observe(el)}
  }
  window.addEventListener('resize',scheduleLabelFit,{passive:true});
  document.fonts?.ready.then(()=>{for(const el of document.querySelectorAll(fitSelector))fitCache.delete(el);scheduleLabelFit()});
 }
 if(fitContext){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initLabelFit,{once:true});else initLabelFit();}
 const fmt=n=>Math.round(Number(n)||0).toLocaleString('ru-RU',{maximumFractionDigits:0});
 const capitalize=value=>{const text=String(value??'');return text.charAt(0).toLocaleUpperCase('ru-RU')+text.slice(1)};
 const countLabel=(value,forms)=>Number(value||0).toLocaleString('ru-RU')+' '+forms[new Intl.PluralRules('ru').select(Number(value)||0)];
 const phaseLabel=phase=>({lobby:'Ожидание участников',question:'Вопрос',result:'Разбор ответа',finished:'Игра завершена',countdown:'Подготовка',intermission:'Перерыв'})[phase]||'Ожидание данных';
 const habitats=[['forest','Лес','#278563'],['reef','Коралловый риф','#bb537e'],['savanna','Саванна','#a97920'],['mountains','Горы','#6962c4'],['arctic','Арктика','#2484a6'],['desert','Пустыня','#c46b38'],['jungle','Джунгли','#4b872c'],['ocean','Океан','#356cc1'],['wetland','Болото','#80822b'],['island','Остров','#229b8e'],['cave','Пещера','#8b678c'],['river','Река','#3494bc'],['meadow','Луг','#bb5b38'],['volcano','Вулкан','#c34d59'],['mangrove','Мангры','#97673e']];
 const fillCut=t=>{const size=Math.max(0,Number(t.members??t.players)||0),answered=Math.min(size,Math.max(0,Number(t.answered)||0));return size&&answered?Math.max(0,94-88*answered/size):100};
 function icon(t,full=false){
  const [id,label,color]=habitats[(Math.max(1,Number(t.position)||1)-1)%15],size=Math.max(0,Number(t.members??t.players)||0),answered=Math.min(size,Math.max(0,Number(t.answered)||0));
  const seams=Array.from({length:Math.max(0,Math.min(80,size)-1)},(_,i)=>'<path d="M4 '+(94-88*(i+1)/size).toFixed(3)+'H96"/>').join('');
  return '<svg class="habitat-icon" viewBox="0 0 100 100" role="img" aria-label="'+esc(label)+': '+answered+' из '+size+' ответили" style="--team-color:'+color+'"><use class="habitat-base" href="./assets/habitats.svg#'+id+'"/><g class="habitat-color" style="clip-path:inset('+(full?0:fillCut(t))+'% 0 0)"><use href="./assets/habitats.svg#'+id+'"/></g><g class="habitat-seams" aria-hidden="true">'+seams+'</g></svg>';
 }
 function teamTile(t,{full=false,ranked=false}={}){
  const d=t.speed_delta==null?null:Number(t.speed_delta);
  const badge=d==null?'<span class="speed-delta neutral" title="Сравнение появится после второго вопроса">—</span>':'<span class="speed-delta '+(d>0?'faster':d<0?'slower':'neutral')+'" title="Изменение скорости относительно прошлого вопроса">'+(d>0?'↑ +':d<0?'↓ −':'')+fmt(Math.abs(d))+'%</span>';
  return '<li class="habitat-team" data-team="'+esc(t.id||t.position)+'">'+(ranked?'<span class="team-place">'+fmt(t.rank||1)+'</span>':'')+'<div class="habitat-wrap">'+icon(t,full)+(ranked?badge:'')+'</div>'+(t.boost?'<span class="team-boost-chip" title="'+esc(t.boost.title||'Усиление следующего раунда')+'">✦ '+esc(t.boost.title||'Усиление')+'</span>':'')+'<strong title="'+esc(t.name)+'">'+esc(t.name)+'</strong><span class="team-detail">'+(ranked?(t.mean_seconds==null?'Время не записано':Number(t.mean_seconds).toLocaleString('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1})+' с / чел.'):'<b class="team-answered">'+fmt(t.answered)+'</b> / '+fmt(t.members??t.players)+' ответили')+'</span>'+(ranked?'<span class="team-points">'+fmt(t.score)+' баллов</span>':'')+'</li>';
 }
 function explicitRank(value,i){const n=Number(value);return Number.isInteger(n)&&n>0?n:i+1}
 function rankOf(row,isTeam,i){return explicitRank(isTeam?(row.rank||row.position):(row.rank||row.position),i)}
 function rankingList(rows,{isTeam=false,limit=Infinity,dense=false,showCorrect=false,showTime=false}={}){
  const ordered=[...(rows||[])].sort((a,b)=>{const ar=Number(a.rank||a.position),br=Number(b.rank||b.position);return ar>0&&br>0?ar-br:(Number(b.score)||0)-(Number(a.score)||0)});
  if(!ordered.length)return '<p class="projection-final-empty">Результаты пока недоступны.</p>';
  const visible=ordered.slice(0,limit);
  return '<ol class="finale-rank-list'+(isTeam&&dense&&visible.length>6?' is-dense':'')+'" aria-label="'+(isTeam?'Рейтинг команд':'Личный рейтинг')+'">'+visible.map((r,i)=>{
   const place=rankOf(r,isTeam,i),name=isTeam?(r.name||r.label||'Команда'):(r.nickname||r.name||'Участник');
   const details=[];if(isTeam&&r.boost?.title)details.push(r.boost.title);
   if(isTeam&&showTime&&r.mean_seconds!=null&&Number.isFinite(Number(r.mean_seconds)))details.push(Number(r.mean_seconds).toLocaleString('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1})+' с / чел.');
   if(!isTeam&&showCorrect&&r.correct!=null)details.push(fmt(r.correct)+' верных');
   return '<li class="finale-rank-row'+(place===1?' is-leader':'')+'"><span class="finale-rank-place" aria-label="Место '+place+'">'+place+'</span><div class="finale-rank-name"><strong>'+esc(name)+'</strong>'+(details.length?'<small>'+esc(details.join(' · '))+'</small>':'')+'</div><b class="finale-rank-score">'+fmt(r.score)+'</b></li>';
  }).join('')+'</ol>'+(ordered.length>visible.length?'<p class="projection-rank-more">Ещё '+(ordered.length-visible.length)+' · полный рейтинг на устройствах игроков</p>':'');
 }
 function matrixCols(n){return n<=2?n||1:n===3?3:n===4?2:n<=6?3:n<=8?4:n===9?3:n===10?5:n<=12?4:5}
 function teamMatrix(rows,{ranked=false,value=t=>fmt(t.score),details=t=>t.boost?.title||''}={}){
  const items=[...(rows||[])];if(ranked)items.sort((a,b)=>{const ar=Number(a.rank||a.position),br=Number(b.rank||b.position);return ar>0&&br>0?ar-br:(Number(b.score)||0)-(Number(a.score)||0)});
  if(!items.length)return '<p class="round-empty">Результаты пока недоступны</p>';
  return '<ol class="team-matrix team-matrix-results" aria-label="Все команды" style="--matrix-cols:'+matrixCols(items.length)+'">'+items.map((t,i)=>{
   const detail=details(t),place=ranked?rankOf(t,true,i):explicitRank(t.rank,i);return '<li class="team-matrix-card'+(place===1?' is-leader':'')+'" data-team-id="'+esc(t.id??i)+'"><span class="team-matrix-rank">'+place+'</span><strong class="team-matrix-name">'+esc(t.name||t.label||'Команда')+'</strong><b class="team-matrix-score">'+esc(value(t))+'</b>'+(detail?'<small class="team-matrix-detail">'+esc(detail)+'</small>':'')+'</li>';
  }).join('')+'</ol>';
 }
 function teams(rows,options={}){return '<ol class="habitat-grid'+(options.ranked?' ranked':'')+'" style="--team-count:'+Math.max(1,Math.min(15,rows?.length||0))+'">'+(rows||[]).map(t=>teamTile(t,options)).join('')+'</ol>'}
 function patchTeams(root,rows){
  if(!rows?.length)return;
  // Index the existing grid once. Keep unchanged rows and their DOM properties
  // untouched, even when a fallback snapshot repeats the same state.
  const nodes=new Map();
  for(const el of root.querySelectorAll('[data-team]'))if(!nodes.has(el.dataset.team))nodes.set(el.dataset.team,el);
  for(const t of rows){
   const el=nodes.get(String(t.id||t.position));if(!el)continue;
   const fill=el.querySelector('.habitat-color'),clip='inset('+fillCut(t)+'% 0 0)';
   if(fill&&fill.style.clipPath.replace(/\b0px\b/g,'0')!==clip)fill.style.clipPath=clip;
   const count=el.querySelector('.team-answered'),answer=String(Number(t.answered||0));
   if(count&&count.textContent!==answer)count.textContent=answer;
   const label=habitats[(Math.max(1,Number(t.position)||1)-1)%15][1]+': '+answer+' из '+Number(t.members??t.players??0)+' ответили';
   const icon=el.querySelector('svg');
   if(icon&&icon.getAttribute('aria-label')!==label)icon.setAttribute('aria-label',label);
  }
 }
 function progress(root,rows){
  if(!root)return;const key=rows.map(t=>t.id||t.position).join(':');
  if(root.dataset.progressKey!==key||!root.querySelector('.habitat-grid')){root.innerHTML=teams(rows);root.dataset.progressKey=key}else patchTeams(root,rows);
 }
 function leaderboard(rows,limit=10){return rows?.length?'<ol class="player-leaderboard">'+rows.slice(0,limit).map((p,i)=>'<li><span class="player-place">'+(p.position||i+1)+'</span><strong>'+esc(p.nickname||'Игрок')+'</strong><span class="player-correct">'+fmt(p.correct)+' верных</span><b>'+fmt(p.score)+'</b></li>').join('')+'</ol>':'<p class="stage-empty">Рейтинг появится после первых ответов.</p>'}
 function flagVisualContent(url,visual,revealed=false){
  if(typeof url!=='string'||!/^https:\/\//i.test(url)||!visual||!['symbol','crop','pixel'].includes(visual.type))return '';
  const x=Math.max(10,Math.min(90,Number(visual.x)||50)),y=Math.max(10,Math.min(90,Number(visual.y)||50));
  const zoom=Math.max(1.5,Math.min(4,Number(visual.zoom)||2.5));
  const pixels=Math.max(14,Math.min(48,Number(visual.pixels)||24));
  const style='--focus-x:'+x+'%;--focus-y:'+y+'%;--focus-zoom:'+zoom+';';
  return '<div class="flag-visual-frame '+(revealed?'is-revealed':'is-obscured')+'" data-visual="'+esc(visual.type)+'" style="'+style+'">'+
    '<img class="flag-visual-image" src="'+esc(url)+'" alt="'+(revealed?'Полный флаг государства':'Фрагмент флага без названия государства')+'" decoding="async" loading="eager">'+
    (!revealed&&visual.type==='pixel'?'<canvas class="flag-pixel-canvas" data-pixels="'+pixels+'" role="img" aria-label="Пикселизированный флаг"></canvas>':'')+'</div>';
 }
 function hydrateFlagVisuals(root=document){
  for(const canvas of root.querySelectorAll('.flag-pixel-canvas:not([data-ready])')){
   const image=canvas.parentElement?.querySelector('.flag-visual-image');
   if(!image)continue;
   const draw=()=>{
    if(!image.naturalWidth||!image.naturalHeight)return;
    const w=480,h=260,small=document.createElement('canvas');
    const size=Math.max(14,Math.min(48,Number(canvas.dataset.pixels)||24));
    small.width=size;small.height=Math.max(8,Math.round(size*h/w));canvas.width=w;canvas.height=h;
    const low=small.getContext('2d'),large=canvas.getContext('2d');
    if(!low||!large)return;
    low.fillStyle='#ffffff';low.fillRect(0,0,small.width,small.height);
    const scale=Math.min(small.width/image.naturalWidth,small.height/image.naturalHeight);
    const iw=image.naturalWidth*scale,ih=image.naturalHeight*scale;
    low.drawImage(image,(small.width-iw)/2,(small.height-ih)/2,iw,ih);
    large.imageSmoothingEnabled=false;large.drawImage(small,0,0,w,h);
    canvas.dataset.ready='true';
   };
   if(image.complete)draw();else image.addEventListener('load',draw,{once:true});
  }
 }
 const rutubeOrigin='https://rutube.ru';
 const sceneSeconds=10;
 const appleTouchMedia=typeof navigator!=='undefined'&&(/iPhone|iPad|iPod/i.test(navigator.userAgent||'')||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const cinemaHolds=new WeakMap();
 function stampCinema(root,room,index){
  if(!root.querySelector('.qwiz-rutube'))return;
  root.dataset.cinemaRoom=String(room);root.dataset.cinemaIndex=String(index);
 }
 function holdCinema(root,room,index,phase,resume){
  // The authoritative room transition always wins over a stalled third-party player.
  if(root.dataset.cinemaRoom!==String(room)||root.dataset.cinemaIndex!==String(index)||phase!=='result')return false;
  const box=root.querySelector('.qwiz-rutube[data-mounted]:not([data-playback="ended"]):not([data-cinema-error]):not([data-cinema-expired])');
  if(!box)return false;
  const pending=cinemaHolds.get(box);
  if(pending){pending.resume=resume;return true;}
  const entry={resume};
  cinemaHolds.set(box,entry);
  root.dataset.cinemaHold='true';
  const release=()=>{
   clearTimeout(timeout);box.removeEventListener('qwiz-cinema-settled',release);cinemaHolds.delete(box);
   if(root.contains(box)){delete root.dataset.cinemaHold;entry.resume();}
  };
  // Allow a started scene or confirmed ad to finish on the result screen, but never hold a new question.
  const timeout=setTimeout(()=>{box.dataset.cinemaExpired='true';release();},box.dataset.playback==='ad'?30000:box.dataset.playback==='quiz'?15000:8000);
  box.addEventListener('qwiz-cinema-settled',release,{once:true});
  return true;
 }
 function rutubeSegment(value){
  if(typeof value!=='string')return null;
  try{
   const url=new URL(value);
   if(url.origin!==rutubeOrigin||url.username||url.password||!/^\/play\/embed\/[a-f0-9]{32}\/?$/.test(url.pathname))return null;
   const raw=url.searchParams.get('t');
   if(!/^\d{1,6}$/.test(raw||''))return null;
   const start=Number(raw),end=start+sceneSeconds;
   if(start<3||url.searchParams.has('stopTime')&&url.searchParams.get('stopTime')!==String(end))return null;
   return {start,end,url:rutubeOrigin+url.pathname.replace(/\/$/,'')+'?t='+start+'&autoplay=true&autostartmute='+(appleTouchMedia?'true':'false')};
  }catch{return null}
 }
 function startRutube(box){
  if(box.dataset.mounted)return;
  const segment=rutubeSegment(box.dataset.scene);
  let frame=box.querySelector('iframe');
  if(!segment||!frame)return;
  box.dataset.mounted='true';
  if(appleTouchMedia)box.dataset.touchMedia='true';
  const status=box.querySelector('[role="status"]'),retry=box.querySelector('.rutube-retry');
  const countdown=box.querySelector('.rutube-countdown');
  const settled=()=>box.dispatchEvent(new Event('qwiz-cinema-settled'));
  const session=new AbortController(),opts={signal:session.signal};
  let finished=false,started=false,resuming=false,ad=false,confirmedAd=false,last=null,anchor=null,elapsed=0,error=false,ready=false;
  let shownSince=null,shownTotal=0;
  function freeze(){if(shownSince!==null){shownTotal+=Math.max(0,performance.now()-shownSince)/1000;shownSince=null;}}
  const hasFallback=typeof box.dataset.fallback==='string'&&/^https:\/\//i.test(box.dataset.fallback);
  if(hasFallback)preloadCinemaFrame(box.dataset.fallback);
  let startupTimer=0;
  let phase='',watchdog=0,nudge=0,stallTimer=0,autoNudged=false,muted=null,soundRequested=false,soundRecovered=false,stallRecovered=false,interruptedTime=null;
  const command=(type,data={})=>frame.contentWindow?.postMessage(JSON.stringify({type,data}),rutubeOrigin);
  function requestSound(){
   if(appleTouchMedia||!started||ad||resuming||finished||error||soundRequested||muted===false)return;
   soundRequested=true;command('player:unMute');
  }
  function show(message='',action=''){
   if(status.textContent!==message)status.textContent=message;
   retry.hidden=!action;
   if(action)retry.textContent=action;
  }
  function mode(value){
   box.dataset.playback=value;
   if(value==='ad'||value==='waiting'||appleTouchMedia&&value==='quiz'){frame.removeAttribute('aria-hidden');frame.removeAttribute('tabindex');}
   else frame.setAttribute('aria-hidden','true');
  }
  function failToFrame(){
   if(!hasFallback||finished||error||!box.isConnected)return false;
   error=true;box.dataset.cinemaError='true';
   clearTimeout(startupTimer);clearTimeout(watchdog);clearTimeout(nudge);clearTimeout(stallTimer);
   session.abort();observer.disconnect();settled();replaceCinema(box);return true;
  }
  function monitor(){
   clearTimeout(watchdog);
   watchdog=setTimeout(()=>{
    if(finished||started&&!resuming||error)return;
    if(ad)show('RUTUBE ещё показывает рекламу.');
    else if(failToFrame())return;
    else if(ready&&!autoNudged){kick();monitor();}
    else if(ready){box.dataset.manualMedia='true';command('player:showControls');show('Нажмите ▶ непосредственно в плеере.','Повторить подключение');}
    else {box.dataset.manualMedia='true';command('player:showControls');if(!autoNudged)kick();show('Нет ответа от RUTUBE. Нажмите ▶ в плеере.','Повторить подключение');}
   },12000);
  }
  function kick(){autoNudged=true;command('player:mute');command('player:play');}
  function queueAutoplay(){
   if(autoNudged||nudge||!ready||started||ad||finished||error)return;
   nudge=setTimeout(()=>{
    nudge=0;
    // If audible autoplay is rejected, keep the clip playable without a second iframe.
    if(autoNudged||started||ad||finished||error||['advert','buffering','seeking','playing'].includes(phase))return;
    kick();
   },5200);
  }
  // A provider can stop delivering frames without emitting an error.
  // Keep the authoritative room responsive; allow a deliberate retry.
  function monitorFrames(){
   clearTimeout(stallTimer);
   stallTimer=setTimeout(()=>{
    if(finished||ad||error||!started)return;
    if(failToFrame())return;
    freeze();anchor=null;last=null;interruptedTime=null;
    if(!stallRecovered){
     // One in-place recovery preserves the existing iframe and avoids replaying preroll.
     stallRecovered=true;resuming=true;phase='';soundRecovered=true;mode('waiting');
     box.dataset.manualMedia='true';command('player:showControls');
     command('player:mute');command('player:play');
     show('Восстанавливаем воспроизведение…','Повторить подключение');
     monitorFrames();return;
    }
    error=true;mode('waiting');
    box.dataset.manualMedia='true';box.dataset.cinemaError='true';
    command('player:showControls');
    if(box.dataset.fallback||box.closest('[data-cinema-managed]')){settled();session.abort();observer.disconnect();replaceCinema(box);return;}
    show('Воспроизведение остановилось. Попробуйте подключиться снова.','Повторить подключение');
    settled();
   },hasFallback?4000:stallRecovered&&resuming?6000:16000);
  }
  function end(){
   if(finished)return;clearTimeout(stallTimer);
   finished=true;clearTimeout(watchdog);clearTimeout(nudge);
   command('player:pause');frame.remove();mode('ended');
   show('Отрывок закончился.');settled();session.abort();observer.disconnect();
   if(box.closest('[data-cinema-managed]')&&box.dataset.fallback)replaceCinema(box);
  }
  function armStartupFallback(){
   clearTimeout(startupTimer);
   // Provider ready/ad/buffering messages can repeat indefinitely; bound the total wait.
   if(hasFallback)startupTimer=setTimeout(()=>{if(!started)failToFrame();},25000);
  }
  session.signal.addEventListener('abort',()=>clearTimeout(startupTimer),{once:true});
  mode('waiting');monitor();armStartupFallback();
  frame.addEventListener('error',failToFrame,opts);
  retry.addEventListener('click',()=>{
   if(ad||finished||started&&!resuming&&!error)return;
   clearTimeout(nudge);clearTimeout(stallTimer);nudge=0;const next=frame.cloneNode(false);frame.replaceWith(next);frame=next;
   started=false;resuming=false;last=null;anchor=null;elapsed=0;shownSince=null;shownTotal=0;error=false;delete box.dataset.cinemaError;ready=false;autoNudged=false;phase='';muted=null;soundRequested=false;soundRecovered=false;stallRecovered=false;interruptedTime=null;ad=false;confirmedAd=false;
   delete box.dataset.manualMedia;mode('waiting');show();monitor();armStartupFallback();frame.addEventListener('error',failToFrame,opts);
  },opts);
  const observer=new MutationObserver(()=>{
   if(!box.isConnected){session.abort();clearTimeout(watchdog);clearTimeout(nudge);clearTimeout(stallTimer);observer.disconnect();}
  });
  observer.observe(document.body,{childList:true,subtree:true});
  window.addEventListener('message',event=>{
   if(finished||event.origin!==rutubeOrigin||event.source!==frame.contentWindow)return;
   let msg=event.data;
   try{if(typeof msg==='string')msg=JSON.parse(msg)}catch{return}
   if(!msg||typeof msg!=='object')return;
   const type=msg.type,data=msg.data;
   if(type==='player:ready'||type==='player:init'&&!ready){
    ready=true;
    if(!ad){
     if(appleTouchMedia){show('Нажмите ▶ в плеере, если отрывок не запустился.','Повторить подключение');command('player:showControls');kick();}
     else {show('Подключаем отрывок…');command('player:hideControls');}
     monitor();queueAutoplay();
    }
   }
   if(type==='player:error'){
    error=true;clearTimeout(watchdog);clearTimeout(nudge);clearTimeout(stallTimer);box.dataset.cinemaError='true';settled();
    if(box.hasAttribute('data-fallback')&&(box.dataset.fallback||box.closest('[data-cinema-managed]'))){session.abort();observer.disconnect();replaceCinema(box);return;}
    mode('waiting');show('RUTUBE не смог воспроизвести этот отрывок.','Повторить подключение');return;
   }
   if(type==='player:volumeChange'&&typeof data?.muted==='boolean'){muted=data.muted;box.dataset.audio=muted?'muted':'audible';}
   const state=type==='player:changeState'?String(data?.state||''):'';
   const adStart=type==='player:adStart'||type==='player:rollState'&&data?.state==='play';
   if(adStart||!started&&state==='advert'){
    confirmedAd ||= adStart;
    if(!ad){
     ad=true;resuming=started;last=null;anchor=null;freeze();clearTimeout(stallTimer);autoNudged=false;soundRequested=false;soundRecovered=false;
     mode('ad');show(started?'RUTUBE вставил рекламу. Отрывок продолжится.':'Реклама RUTUBE перед отрывком.');monitor();
    }
    return;
   }
   if(type==='player:adEnd'||(type==='player:rollState'&&data?.state==='complete')){
    if(!ad)return;
    ad=false;confirmedAd=false;last=null;phase='';mode('waiting');if(!appleTouchMedia)command('player:hideControls');
    show();monitor();queueAutoplay();return;
   }
   if(confirmedAd)return;
   if(state&&state!=='advert')phase=state;
   if(type==='player:playStart'||state==='playing'){
    ad=false;phase='playing';if(!appleTouchMedia)command('player:hideControls');clearTimeout(nudge);nudge=0;
   }
   const interrupted=['buffering','seeking','pause','paused','stopped'].includes(phase);
   if(interrupted&&state){anchor=null;last=null;interruptedTime=null;freeze();}
   if(['pause','paused','stopped'].includes(state)&&!ad){
    // Some browsers pause when the provider unmutes without a user gesture.
    if(started&&!resuming&&soundRequested&&!soundRecovered&&state!=='stopped'){
     soundRecovered=true;resuming=true;monitor();command('player:mute');command('player:play');
    }
    if(!appleTouchMedia)command('player:hideControls');queueAutoplay();
   }
   if(type==='player:playComplete'&&started&&!ad&&!resuming){
    error=true;box.dataset.cinemaError='true';settled();
    if(box.dataset.fallback||box.closest('[data-cinema-managed]')){clearTimeout(watchdog);clearTimeout(nudge);clearTimeout(stallTimer);session.abort();observer.disconnect();replaceCinema(box);return;}
    mode('waiting');show('RUTUBE закончил ролик раньше, чем отыграли 10 секунд.','Повторить подключение');return;
   }
   if(type==='player:currentTime'&&!ad&&!error&&Number.isFinite(data?.time)){
    // Safari may resume without delivering a new changeState event. Require two
    // advancing timestamps after a pause/buffer; never accept a single seek jump.
    if(interrupted){
     const prior=interruptedTime;interruptedTime=data.time;
     if(phase==='seeking'||prior===null||data.time<=prior||data.time-prior>2.5)return;
     phase='playing';anchor=null;last=null;interruptedTime=null;
    }
    const prev=last;last=data.time;
    if(last<segment.start)return;
    if(phase!=='playing'&&!(prev>=segment.start&&last>prev&&last-prev<=2.5))return;
    phase='playing';
    if(!started||resuming){
     resuming=false;started=true;mode('quiz');clearTimeout(startupTimer);clearTimeout(watchdog);clearTimeout(nudge);
     delete box.dataset.manualMedia;show();if(!appleTouchMedia)command('player:hideControls');
     requestSound();cinemaSignal(box,'video');
    }
    // Only advancing content between confirmed interruptions counts.
    if(shownSince===null)shownSince=performance.now();
    if(prev===null||last>prev||!stallTimer)monitorFrames();
    if(anchor!==null&&last>anchor)elapsed+=last-anchor;
    anchor=last;
    // A provider timestamp can jump forward after ads. Never charge time that
    // wasn't actually visible on this screen, even if the provider jumps.
    const played=Math.min(elapsed,shownTotal+Math.max(0,performance.now()-shownSince)/1000);
    const number=String(Math.max(1,Math.ceil(sceneSeconds-played-1e-7)));
    if(countdown.textContent!==number)countdown.textContent=number;
    if(played>=sceneSeconds-1e-7)end();
   }
  },opts);
 }
 function hydrateRutube(root){
  for(const box of root.querySelectorAll('.qwiz-rutube:not([data-mounted])'))startRutube(box);
 }
 function audioMarkup(url,cls){
  if(typeof url!=='string'||!/^https:\/\//i.test(url))return '';
  const clip=/\/assets\/music-v1\/m[0-9a-f]{16}\.mp3(?:$|[?#])/.test(url);
  return (clip&&cls!=='projection-audio'?'<span class="music-clip-label">Музыкальный отрывок · 15 с</span>':'')+
   '<audio class="qwiz-question-audio '+esc(cls)+'" controls preload="'+(cls==='projection-audio'?'auto':'none')+'" controlslist="nodownload" aria-label="'+(clip?'Прослушать отрывок, 15 секунд':'Прослушать отрывок')+'" src="'+esc(url)+'"></audio>';
 }
 function cinemaSignal(el,mode){
  if(el.dataset.cinemaSignal===mode)return;
  el.dataset.cinemaSignal=mode;
  el.dispatchEvent(new CustomEvent('qwiz-cinema-ready',{bubbles:true,detail:{mode}}));
 }
 function preloadCinemaFrame(url){
  if(typeof url!=='string'||!/^https:\/\//i.test(url))return;
  const image=new Image();image.decoding='async';image.src=url;
 }
 function cinemaFrameMarkup(url,cls){
  const safe=typeof url==='string'&&/^https:\/\//i.test(url);
  return '<figure class="qwiz-cinema-fallback '+esc(cls)+'" data-cinema-frame="'+esc(safe?url:'')+'">'+
   (safe?'<img src="'+esc(url)+'" alt="Кадр из произведения" loading="eager" fetchpriority="high" decoding="async" width="640" height="360">':'<span role="status">Отрывок недоступен</span>')+'</figure>';
 }
 function mountCinemaFrame(box){
  if(box.dataset.mounted)return;box.dataset.mounted='true';
  const img=box.querySelector('img');
  if(!img){cinemaSignal(box,'skip');return;}
  let done=false,timer;
  const finish=mode=>{
   if(done)return;done=true;clearTimeout(timer);
   img.removeEventListener('load',ok);img.removeEventListener('error',bad);
   if(!box.isConnected)return;
   if(mode==='skip'){box.replaceChildren();box.textContent='Кадр недоступен';}
   cinemaSignal(box,mode);
  };
  const ok=()=>finish('frame'),bad=()=>finish('skip');
  timer=setTimeout(()=>{if(box.classList.contains('rich-media'))return;bad();},10000);
  img.addEventListener('load',ok,{once:true});img.addEventListener('error',bad,{once:true});
  if(img.complete){if(img.naturalWidth)ok();else bad();}
 }
 function replaceCinema(box){
  if(!box.isConnected)return;
  const cls=box.classList.contains('projection-video')?'projection-video':box.classList.contains('preview-video')?'preview-video':'rich-media';
  const template=document.createElement('template');template.innerHTML=cinemaFrameMarkup(box.dataset.fallback||'',cls);
  const next=template.content.firstElementChild;box.replaceWith(next);mountCinemaFrame(next);
 }
 function videoMarkup(url,cls,fallback='',forceFrame=false){
  if(forceFrame)return cinemaFrameMarkup(fallback,cls);
  const attr=' data-fallback="'+esc(typeof fallback==='string'?fallback:'')+'"';
  const segment=rutubeSegment(url);
  if(segment)return '<section class="qwiz-rutube '+esc(cls)+'"'+attr+' data-scene="'+esc(segment.url)+'" data-playback="waiting" aria-label="Кинофрагмент">'+
   '<div class="rutube-screen"><iframe src="'+esc(segment.url)+'" title="Видеофрагмент задания" tabindex="-1" aria-hidden="true" '+
   'allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe><span class="rutube-countdown" aria-label="Секунд до конца отрывка">10</span></div>'+
   '<div class="rutube-feedback"><span role="status"></span>'+
   '<button class="rutube-retry" type="button" hidden>Повторить подключение</button></div></section>';

  if(typeof url!=='string'||!/^https:\/\//i.test(url))return fallback?cinemaFrameMarkup(fallback,cls):'';
  // The curated same-origin copies include a fallback for players without WebM.
  if(/^https:\/\/dimkazantsev\.github\.io\/ORG\/next\/media\/cinema\/clip-[0-9]{2}\.webm$/.test(url)){
   return '<video class="'+esc(cls)+'" controls autoplay muted playsinline webkit-playsinline preload="auto" data-qwiz-cinema-video'+attr+' aria-label="Кинофрагмент">'+
    '<source src="'+esc(url.replace(/\.webm$/,'.mp4'))+'" type="video/mp4"><source src="'+esc(url)+'" type="video/webm"></video>';
  }
  return '<video class="'+esc(cls)+'" controls autoplay muted playsinline webkit-playsinline preload="auto" data-qwiz-cinema-video'+attr+' src="'+esc(url)+'" aria-label="Фрагмент к вопросу"></video>';
 }
 function illustration(q,answer,content=''){
  // Memory mechanic: show the source flag first, then hide it at the shared
  // absolute deadline. Never generate a new deadline during a re-render.
  if(q.flag_memory&&!answer){
   const image=typeof q.media_url==='string'&&/^https:\/\//i.test(q.media_url)?q.media_url:'';
   const open=Number.isFinite(Date.parse(q.memory_until))&&Date.parse(q.memory_until)>Date.now();
   return '<figure class="question-frame memory-frame" data-memory-study '+(!open?'hidden':'')+'>'+
    '<div class="question-picture">'+(image?'<img class="question-art" src="'+esc(image)+'" alt="Запомните флаг">':'')+'</div>'+
    '<figcaption>Запомните флаг до появления вариантов ответа</figcaption></figure>';
  }
  // A flag-identification question must keep the flag visible until the answer; never replace it with a recall placeholder.
  if(Array.isArray(q.options)&&q.options.some(x=>x&&typeof x==='object'&&typeof x.image_url==='string')&&!q.media_url&&!q.illustration_url)return '';
  if(q.flag_assembly&&!answer)return '';
  const source=q.flag_visual?.type?q.media_url:q.kind==='hotspot'?q.media_url:q.illustration_url||(!['audio','video'].includes(q.kind)?q.media_url:'');
  if(q.flag_visual?.type&&typeof source==='string'&&/^https:\/\//i.test(source)){
   const revealed=!!answer;
   return '<figure class="question-frame flag-question-frame"><div class="question-picture">'+flagVisualContent(source,q.flag_visual,revealed)+'</div><figcaption>'+(revealed?'Полный флаг государства':'Определите государство по детали флага')+'</figcaption></figure>';
  }
  const url=typeof source==='string'&&/^https:\/\//i.test(source)?source:'';
  const drawing='<svg class="question-art quiz-drawing" viewBox="0 0 640 260" aria-hidden="true"><path d="M95 214c-23-39 10-71 30-99s-2-66 40-78 64 9 97-3 92-8 123 15 73-1 105 19 31 62 49 82-2 62-34 69-375 17-410-5Z" fill="#e8ddfc"/><ellipse cx="320" cy="220" rx="128" ry="12" fill="#d5c4f4"/><path d="m232 65 170-13 17 150-169 13-18-150Z" fill="#fff"/><path d="m232 65 18 150 77-24 75 11 17-150-88 24-99-11Z" fill="none" stroke="#7646cd" stroke-width="5" stroke-linejoin="round"/><path d="m327 191 4-115M267 100l39 7m-35 16 31 6m-28 16 30 5m49-49 36-9m-36 31 39-9m-39 32 42-9" stroke="#b49adf" stroke-width="5" stroke-linecap="round"/><path d="m171 152 5-18 5 18 18 5-18 5-5 18-5-18-18-5 18-5Zm288-87 3-13 4 13 13 4-13 3-4 13-3-13-13-3 13-4Z" fill="#a27adf"/><circle cx="443" cy="185" r="11" fill="#f2bb62"/><circle cx="206" cy="53" r="7" fill="#9165d5"/></svg>';
  const spot=answer?.hotspot,marker=spot?'<span class="answer-hotspot" data-x="'+Math.max(0,Math.min(100,Number(spot.x)))+'" data-y="'+Math.max(0,Math.min(100,Number(spot.y)))+'" data-radius="'+Math.max(0,Math.min(50,Number(spot.radius)))+'" aria-label="Правильная область"></span>':'';
  return '<figure class="question-frame'+(url?' flag-media-frame':'')+'">'+(url?'':'<div class="frame-orbit" aria-hidden="true"><i></i><i></i></div>')+'<div class="question-picture">'+(content||(url?'<img class="question-art" src="'+esc(url)+'" alt="Изображение задания">':drawing))+marker+'</div>'+(url?'':'<figcaption>Время открытий</figcaption>')+'</figure>';
 }
 function hydrateIllustrations(root=document){
  hydrateRutube(root);
  for(const frame of root.querySelectorAll('.qwiz-cinema-fallback:not([data-mounted])'))mountCinemaFrame(frame);
  for(const video of root.querySelectorAll('video:not([data-qwiz-hydrated])')){
   video.dataset.qwizHydrated='true';
   video.playsInline=true;
   if(video.hasAttribute('data-qwiz-cinema-video')){
    // Set the attributes before attaching the video; leave native controls available
    // if iOS low-power mode or browser preferences deny autoplay.
    video.muted=true;video.defaultMuted=true;
    const hasFallback=typeof video.dataset.fallback==='string'&&/^https:\/\//i.test(video.dataset.fallback);
    if(hasFallback)preloadCinemaFrame(video.dataset.fallback);
    let started=false,attempting=false,failed=false,watchdog=0,lastTime=0;
    const fail=()=>{
     if(failed||!video.isConnected||(!hasFallback&&!video.closest('[data-cinema-managed]')))return;
     failed=true;clearTimeout(watchdog);video.pause();replaceCinema(video);
    };
    const arm=delay=>{clearTimeout(watchdog);if(hasFallback)watchdog=setTimeout(()=>{if(video.isConnected&&!video.ended)fail();},delay);};
    arm(12000);
    const start=()=>{
     if(started||attempting||!video.isConnected||document.hidden)return;
     attempting=true;
     Promise.resolve(video.play()).catch(()=>{}).finally(()=>{attempting=false;});
    };
    video.addEventListener('playing',()=>{started=true;},{once:true});
    video.addEventListener('error',fail,{once:true});
    video.addEventListener('timeupdate',()=>{
     if(video.currentTime>lastTime&&!video.paused){lastTime=video.currentTime;cinemaSignal(video,'video');arm(4000);}
     if(video.currentTime>=sceneSeconds){clearTimeout(watchdog);video.pause();if(video.closest('[data-cinema-managed]'))replaceCinema(video);}
    });
    video.addEventListener('ended',()=>{clearTimeout(watchdog);if(video.closest('[data-cinema-managed]'))replaceCinema(video);},{once:true});
    if(video.error)fail();
    video.addEventListener('canplay',start,{once:true});start();
   }
  }
  hydrateFlagVisuals(root);
  for(const img of root.querySelectorAll('.question-picture img')){
   const picture=img.closest('.question-picture'),marker=picture.querySelector('.answer-hotspot');
   const fit=()=>{if(!marker||!img.naturalWidth)return;const box={width:picture.clientWidth,height:picture.clientHeight},scale=Math.min(box.width/img.naturalWidth,box.height/img.naturalHeight),w=img.naturalWidth*scale,h=img.naturalHeight*scale;
    Object.assign(marker.style,{left:(box.width-w)/2+w*Number(marker.dataset.x)/100+'px',top:(box.height-h)/2+h*Number(marker.dataset.y)/100+'px',width:w*Number(marker.dataset.radius)/50+'px',height:h*Number(marker.dataset.radius)/50+'px'})};
   img.onload=fit;img.onerror=()=>{const fallback=document.createElement('div');fallback.innerHTML=illustration({});picture.replaceChildren(fallback.querySelector('svg'));(()=>{const figure=picture.closest('figure');let caption=figure?.querySelector('figcaption');if(figure&&!caption){caption=document.createElement('figcaption');figure.appendChild(caption)}if(caption)caption.textContent='Иллюстрация недоступна';})()};
   if(img.complete){if(img.naturalWidth)fit();else img.onerror()}
   if(marker){const observer=new ResizeObserver(()=>{if(picture.isConnected)fit();else observer.disconnect()});observer.observe(picture)}
  }
 }
 const duration=s=>Number(s.duration||s.question?.duration)||Math.max(1,Math.ceil((Date.parse(s.ends_at)-Date.now())/1000))||30;
 function clockMarkup(s,id='stageTimer'){return '<div class="stage-clock" data-phase="'+esc(s.phase)+'"><div class="clock-label">'+(s.phase==='result'?'Следующий этап через':'Время на ответ')+'</div><div class="clock-value"><strong id="'+id+'">0</strong><span>сек.</span></div><div class="clock-track" role="progressbar" aria-label="Оставшееся время" aria-valuemin="0" aria-valuemax="'+duration(s)+'"><span></span></div><span class="clock-warning" aria-live="polite"></span></div>'}
 const audio={context:null,enabled:(()=>{try{return localStorage.getItem('qwiz-audio-preference-v1')!=='off'}catch{return true}})(),volume:.45,voices:new Set(),lastTick:'',unlocking:null,activated:false,audioEpoch:0,shotBuffer:null,musicTimer:null,musicKey:'',themeTimer:null,themeWanted:false,themeStep:0,
  // Do not create or resume Web Audio before a trusted user action. Safari can
  // leave resume() pending indefinitely; a later trusted gesture must retry.
  unlock(gesture=false){
   if(!this.enabled||document.hidden)return Promise.resolve(false);
   if(gesture)this.activated=true;
   if(!this.activated)return Promise.resolve(false);
   if(this.context?.state==='running')return Promise.resolve(true);
   if(this.unlocking&&!gesture)return this.unlocking;
   let context;
   try{
    if(!this.context||this.context.state==='closed'){
     const AudioContextClass=window.AudioContext||window.webkitAudioContext;
     if(!AudioContextClass)return Promise.resolve(false);
     this.context=new AudioContextClass();this.shotBuffer=null;
    }
    context=this.context;
    // resume() and the silent source both execute synchronously inside the gesture.
    const resumed=context.resume();
    if(gesture){
     try{const warm=context.createBufferSource();warm.buffer=context.createBuffer(1,1,context.sampleRate);
      warm.connect(context.destination);warm.onended=()=>{try{warm.disconnect()}catch{}};warm.start(0);
     }catch{}
    }
    let timer;
    const request=Promise.race([Promise.resolve(resumed),new Promise(resolve=>{timer=setTimeout(resolve,650)})])
     .then(()=>this.enabled&&!document.hidden&&this.context===context&&context.state==='running',()=>false)
     .finally(()=>{clearTimeout(timer);if(this.unlocking===request)this.unlocking=null});
    this.unlocking=request;return request;
   }catch{return Promise.resolve(false)}
  },
  async toggle(){
   if(this.enabled){this.enabled=false;this.stop();try{localStorage.setItem('qwiz-audio-preference-v1','off')}catch{}return false}
   this.enabled=true;try{localStorage.setItem('qwiz-audio-preference-v1','on')}catch{}
   if(await this.unlock(true))this.play('start');
   return true;
  },
  stop(){this.audioEpoch++;this.stopMusic();this.stopTheme();for(const o of this.voices){try{o.stop()}catch{}}this.voices.clear()},
  stopMusic(){if(this.musicTimer)clearInterval(this.musicTimer);this.musicTimer=null;this.musicKey=''},
  music(kind='arcade',id='',durationMs=16000){
   if(!this.enabled||document.hidden)return;
   const key=kind+':'+id;if(this.musicTimer&&this.musicKey===key)return;
   this.stopMusic();this.musicKey=key;
   let beat=0;const melody=kind==='intro'?['sunrise','sparkle','bells','fanfare']:kind==='victory'?['victory','sparkle','triumphant','bells']:['arcade','retro','synth','sprint'];
   const playBeat=()=>{if(document.hidden||!this.enabled){this.stopMusic();return}this.play(melody[beat++%melody.length]);if(durationMs&&beat*2350>=durationMs)this.stopMusic()};
   playBeat();this.musicTimer=setInterval(playBeat,2350);
  },
  async startTheme(){
   this.themeWanted=true;
   if(!this.enabled||this.themeTimer||document.hidden)return;
   if(!(await this.unlock())||!this.themeWanted||this.themeTimer)return;
   const progression=[0,7,9,5],base=[48,55,57,53],scale=[0,2,4,7,9,12,14,16];
   const notes=[0,2,4,7,9,7,4,2,7,9,12,9,7,4,2,4,9,12,14,12,9,7,4,7,7,9,7,4,2,4,7,2];
   const play=()=>{
    if(!this.enabled||!this.themeWanted){this.stopTheme();return}if(document.hidden||!this.volume)return;
    const context=this.context;if(!context||context.state!=='running')return;
    const n=this.themeStep++,bar=Math.floor(n/8)%4,root=base[bar],when=context.currentTime+.02;
    const tone=(midi,len,kind,vol)=>{
     if(this.voices.size>28)return;
     const osc=context.createOscillator(),gain=context.createGain();
     osc.type=kind;osc.frequency.setValueAtTime(440*Math.pow(2,(midi-69)/12),when);
     gain.gain.setValueAtTime(.0001,when);
     gain.gain.linearRampToValueAtTime(Math.max(.0002,this.volume*vol),when+.02);
     gain.gain.exponentialRampToValueAtTime(.0001,when+len);
     osc.connect(gain);gain.connect(context.destination);this.voices.add(osc);
     osc.onended=()=>{this.voices.delete(osc);try{osc.disconnect();gain.disconnect()}catch{}};
     osc.start(when);osc.stop(when+len+.025);
    };
    tone(root+12+notes[n%notes.length],.36,'triangle',.09);
    if(n%4===0)tone(root-.5,.83,'sine',.075);
    if(n%2===0)tone(root+7,.25,'triangle',.028);
   };
   this.themeStep=0;play();this.themeTimer=setInterval(play,380);
  },
  stopTheme(){this.themeWanted=false;if(this.themeTimer)clearInterval(this.themeTimer);this.themeTimer=null;},
  setVolume(v){this.volume=Math.max(0,Math.min(1,Number(v)||0))},
  play(kind){
   if(!this.enabled||document.hidden||!this.volume||kind==='none'||!this.activated)return;
   if(this.context?.state!=='running'){
    const epoch=this.audioEpoch,started=Date.now();
    void this.unlock().then(ok=>{if(ok&&this.audioEpoch===epoch&&Date.now()-started<=650)this.play(kind)});
    return;
   }
   if(kind==='shot'){this.playShot();return;}

   const patterns={tick:[[880,0,.1]],timeup:[[587,0,.22],[740,.12,.26],[880,.27,.5]],reveal:[[523,0,.2],[659,.09,.22],[784,.18,.24],[1047,.3,.5]],start:[[659,0,.13],[988,.13,.3]],accept:[[698,0,.12],[1047,.12,.25]],pop:[[784,0,.12]],round:[[523,0,.15],[784,.16,.3]],fanfare:[[523,0,.18],[659,.15,.18],[784,.3,.2],[1047,.5,.5]],synth:[[440,0,.16],[659,.16,.2],[988,.35,.4]],funny:[[659,0,.13],[523,.14,.13],[880,.3,.28]],
   victory:[[523,0,.16],[659,.14,.16],[784,.3,.16],[1047,.46,.2],[1319,.67,.65]],
   sparkle:[[1047,0,.11],[1319,.12,.14],[1568,.25,.18],[2093,.45,.35]],
   arcade:[[392,0,.1],[494,.11,.1],[587,.22,.1],[784,.33,.1],[988,.44,.4]],
   mystery:[[392,0,.3],[370,.24,.25],[311,.5,.3],[233,.8,.65]],
   cosmic:[[440,0,.4],[554,.28,.35],[659,.62,.35],[880,1,.58]],
   retro:[[523,0,.11],[659,.13,.11],[523,.26,.11],[784,.4,.13],[1047,.59,.4]],
   triumphant:[[392,0,.2],[523,.19,.2],[659,.38,.2],[784,.57,.2],[1047,.78,.7]],
   heartbeat:[[220,0,.12],[220,.19,.18],[294,.55,.25],[392,.82,.4]],
   bells:[[784,0,.25],[1047,.21,.27],[1319,.49,.28],[1568,.83,.7]],
   sprint:[[659,0,.09],[784,.1,.09],[880,.2,.09],[988,.3,.09],[1175,.4,.4]],
   sunrise:[[330,0,.28],[440,.24,.29],[554,.51,.29],[659,.79,.29],[880,1.1,.75]],
   jazz:[[392,0,.15],[466,.14,.15],[587,.3,.17],[740,.48,.25],[659,.75,.45]],
   suspense:[[246,0,.18],[277,.2,.18],[311,.4,.18],[349,.6,.18],[370,.8,.5]]},now=this.context.currentTime+.015;
   for(const [pitch,delay,len]of patterns[kind]||patterns.round){if(this.voices.size>=16)break;const osc=this.context.createOscillator(),gain=this.context.createGain();osc.type='sine';osc.frequency.value=pitch;
    gain.gain.setValueAtTime(.0001,now+delay);gain.gain.linearRampToValueAtTime(this.volume*(kind==='tick'?.12:.18),now+delay+.012);gain.gain.exponentialRampToValueAtTime(.0001,now+delay+len);
    osc.connect(gain);gain.connect(this.context.destination);this.voices.add(osc);osc.onended=()=>{this.voices.delete(osc);osc.disconnect();gain.disconnect()};osc.start(now+delay);osc.stop(now+delay+len+.03)}
  },
  playShot(){
   const c=this.context;if(!c||c.state!=='running'||!this.enabled||document.hidden||!this.volume)return;
   try{
    if(!this.shotBuffer){const length=Math.max(1,Math.floor(c.sampleRate*.36)),b=c.createBuffer(1,length,c.sampleRate),d=b.getChannelData(0);
     for(let i=0;i<length;i++)d[i]=((Math.random()*2-1)*.8+Math.sin(2*Math.PI*95*i/c.sampleRate)*.2)*Math.exp(-i/(length*.12));
     this.shotBuffer=b;
    }
    const src=c.createBufferSource(),gain=c.createGain(),filter=c.createBiquadFilter();
    src.buffer=this.shotBuffer;filter.type='lowpass';filter.frequency.value=3100;
    gain.gain.value=Math.min(.85,Math.max(0,this.volume)*1.25);
    src.connect(filter);filter.connect(gain);gain.connect(c.destination);
    this.voices.add(src);src.onended=()=>{this.voices.delete(src);try{src.disconnect();filter.disconnect();gain.disconnect()}catch{}};
    src.start();
   }catch{}
  },
  countdown(s,left){if(s.phase!=='question'||left>10||left<0)return;const key=[s.code,s.index,s.ends_at,left].join(':');if(this.lastTick===key)return;this.lastTick=key;this.play(left===0?'timeup':'tick')}
 };
 // A browser blocks autoplay until a real key/pointer gesture. Keep audio preference ON
 // by default, but unlock the AudioContext only after the first deliberate interaction.
 const resumeTheme=()=>{if(audio.themeWanted&&!audio.themeTimer)void audio.startTheme()};
 const unlockOnGesture=event=>{
  if(!event.isTrusted||!audio.enabled)return;
  if(event.type==='pointerdown'&&event.pointerType!=='mouse')return;
  void audio.unlock(true).then(ok=>{if(ok)resumeTheme()});
 };
 for(const type of ['pointerdown','pointerup','touchend','click','keydown'])
  document.addEventListener(type,unlockOnGesture,{capture:true,passive:true});
 const recoverAudio=()=>{
  if(document.hidden){audio.audioEpoch++;return;}
  if(audio.activated&&audio.enabled)void audio.unlock().then(ok=>{if(ok)resumeTheme()});
 };
 document.addEventListener('visibilitychange',recoverAudio);
 window.addEventListener?.('pageshow',recoverAudio);
 const roundArtPaths={
  flag:'<path d="M5 22V3m0 2c5-3 8 2 15-1v12c-7 3-10-2-15 1"/>',
  round:'<path d="M5 22V3m0 2c5-3 8 2 15-1v12c-7 3-10-2-15 1"/>',
  map:'<circle cx="12" cy="12" r="9"/><path d="m16.5 7.5-3.3 6-5.7 3 3-5.7z"/>',
  arcade_rocket:'<path d="M4 16c-1.8 1.5-2 5-2 5s3.5-.2 5-2a2 2 0 0 0-3-3Z"/><path d="m12 15-3-3c1-3 2.6-5.6 5.5-7.5C16.8 3 19 2 22 2c0 3-1 5.2-2.5 7.5C17.6 12.4 15 14 12 15Z"/><path d="M9 12H4c.5-3 2.3-5.5 6-5.5M12 15v5c3-.5 5.5-2.3 5.5-6"/><circle cx="16.2" cy="7.8" r="1.2"/>',
  arcade_blitz:'<circle cx="12" cy="12.5" r="8"/><path d="M10 2h4m-2 2v2m6.5 0L20 4.5M12.5 8l-4 6h4l-1 4 5-7h-4z"/>',
  arcade_tug:'<path d="M2 12h7m6 0h7M7 8l-4 4 4 4m10-8 4 4-4 4"/><path d="m9.5 11 2.5-3 2.5 3v3L12 17l-2.5-3z"/>',
  arcade_secret:'<rect x="4" y="9" width="16" height="12" rx="2"/><path d="M8 9V6a4 4 0 0 1 8 0v3m-4 5v3m-1-2h2"/>',
  arcade_captain:'<path d="M5 3 19 17m-5 3 6-6m-15 2 3 3m-3 2 3-3M19 3 5 17m5 3-6-6m15 2-3 3m3 2-3-3"/>',
  intro:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
  finale:'<path d="M7 4h10v7c0 7-10 7-10 0V4ZM7 7H3v3c0 3 3 5 6 5m8-8h4v3c0 3-3 5-6 5m-3 2v4m-4 0h8"/>'
 };
 function roundIconSvg(key){
  if(key==='arcade_roulette')return window.QwizArcade?.previewArt?.('blitz')||'<svg viewBox="0 0 160 130" aria-hidden="true"><circle cx="80" cy="65" r="53" fill="#b69ae7" stroke="#6a45a2" stroke-width="5"/></svg>';
  if(key==='arcade_consensus')return '<svg class="round-art-svg round-consensus-svg" viewBox="0 0 160 130" fill="none" aria-hidden="true">'+
   '<defs><linearGradient id="consensusIntroCard" x1="12" y1="5" x2="147" y2="125" gradientUnits="userSpaceOnUse"><stop stop-color="#b18af6"/><stop offset="1" stop-color="#713bcf"/></linearGradient></defs>'+
   '<rect x="16" y="22" width="61" height="83" rx="13" transform="rotate(-13 16 22)" fill="#e6d6ff" stroke="#8f62db" stroke-width="3"/>'+
   '<rect x="88" y="12" width="61" height="83" rx="13" transform="rotate(12 88 12)" fill="#e6d6ff" stroke="#8f62db" stroke-width="3"/>'+
   '<rect x="51" y="18" width="59" height="91" rx="13" fill="url(#consensusIntroCard)" stroke="#d8c0ff" stroke-width="3"/>'+
   '<path d="m65 62 11 11 22-27" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>'+
   '<path d="M63 88h36" stroke="#e6d8ff" stroke-width="4" stroke-linecap="round"/></svg>';

  // A sculpted, layered waving pennant instead of the primitive outline.
  if(key==='flag'||key==='round')return '<svg class="round-art-svg round-flag-sculpture" viewBox="0 0 240 160" fill="none" aria-hidden="true">'+
   '<defs><linearGradient id="qwizFlagMaterial" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#C8B0FF"/><stop offset=".28" stop-color="#8D5BE8"/><stop offset=".63" stop-color="#6A38C8"/><stop offset="1" stop-color="#A985F3"/></linearGradient>'+
   '<linearGradient id="qwizFlagSheen" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#fff" stop-opacity=".56"/><stop offset=".38" stop-color="#fff" stop-opacity=".03"/><stop offset=".76" stop-color="#fff" stop-opacity=".3"/><stop offset="1" stop-color="#30146e" stop-opacity=".17"/></linearGradient></defs>'+
   '<path d="M42 21v128" stroke="#5E389C" stroke-width="7" stroke-linecap="round"/><circle cx="42" cy="19" r="6" fill="#B98AF3"/>'+
   '<g class="flag-sculpture-cloth"><path d="M46 33C92 8 116 48 157 31c20-9 36-12 53-6v94c-23-7-40-2-58 7-39 18-67-21-106 0Z" fill="url(#qwizFlagMaterial)"/>'+
   '<path d="M46 33C92 8 116 48 157 31c20-9 36-12 53-6v94c-23-7-40-2-58 7-39 18-67-21-106 0Z" fill="url(#qwizFlagSheen)"/>'+
   '<path d="M46 62c42-23 74 17 111-2 17-9 35-10 53-7M46 93c42-20 74 19 111 0 17-9 35-10 53-6" stroke="#F2E9FF" stroke-opacity=".66" stroke-width="5"/>'+
   '<path d="M158 31c-15 18-13 75-6 95" stroke="#291255" stroke-opacity=".15" stroke-width="12"/></g></svg>';
  return '<svg class="round-art-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
    (roundArtPaths[key]||roundArtPaths.flag)+'</svg>';
 }
 const topicArt={
  'флаги мира':['flags','<path d="M10 41V8" stroke-width="3.4"/><path d="M12 10c9-7 17 6 25 0v18c-8 6-16-7-25 0Z" fill="currentColor" stroke="none"/><path d="M15 15c5-2 10 3 16 2" class="topic-detail"/>'],
  'география россии':['geography','<path d="m6 20 11-4 14 4 11-4v21l-11 4-14-4-11 4Z" class="topic-secondary" stroke="none"/><path d="M17 17v18m14-14v18" class="topic-cut"/><path d="M34 16c0 6-10 15-10 15s-10-9-10-15a10 10 0 0 1 20 0Z" fill="currentColor" stroke="none"/><circle cx="24" cy="16" r="3.3" class="topic-hole"/>'],
  'гимны государств — членов оон':['anthems','<circle cx="20" cy="21" r="12" fill="currentColor" stroke="none"/><path d="M8 21h24M20 9c-7 5-7 19 0 24m0-24c7 5 7 19 0 24" class="topic-cut"/><path d="M36 35V19l7 3" stroke-width="3.2"/><ellipse cx="32.5" cy="35.5" rx="5" ry="3.5" fill="currentColor" stroke="none"/>'],
  'достопримечательности россии':['landmarks','<path d="M5 40V23h9v-9h7V8h6v6h7v9h9v17Z" fill="currentColor" stroke="none"/><path d="M19 40v-8a5 5 0 0 1 10 0v8Zm-8-11h3v5h-3Zm23 0h3v5h-3Z" class="topic-hole"/><path d="M17 19h14" class="topic-cut"/>'],
  'картины русских художников':['paintings','<rect x="6" y="8" width="36" height="32" rx="5" fill="currentColor" stroke="none"/><rect x="11" y="13" width="26" height="22" rx="2" class="topic-hole"/><circle cx="31" cy="19" r="3" class="topic-secondary" stroke="none"/><path d="m12 32 8-10 7 7 4-3 5 6v2H12Z" fill="currentColor" stroke="none"/>'],
  'кино и мультфильмы':['cinema','<path class="topic-ticket" d="M9 11h30a4 4 0 0 1 4 4v5a4 4 0 0 0 0 8v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4v-5a4 4 0 0 0 0-8v-5a4 4 0 0 1 4-4Z" fill="currentColor" stroke="none"/><path d="M14 16v16" class="topic-cut" stroke-dasharray="1 4"/><path d="m22 18 10 6-10 6Z" class="topic-hole"/>'],
  'лица и портреты':['portraits','<path d="M7 17v-6a4 4 0 0 1 4-4h6m14 0h6a4 4 0 0 1 4 4v6m0 14v6a4 4 0 0 1-4 4h-6m-14 0h-6a4 4 0 0 1-4-4v-6" class="topic-detail"/><circle cx="24" cy="18" r="7" fill="currentColor" stroke="none"/><path d="M12 36a12 11 0 0 1 24 0Z" fill="currentColor" stroke="none"/>'],
  'политическое устройство россии':['politics','<path d="M24 8v31M9 13h30M16 40h16" stroke-width="3.2"/><circle cx="24" cy="9" r="3" fill="currentColor" stroke="none"/><path d="m11 14-6 13h12Zm26 0-6 13h12Z" class="topic-detail"/><path d="M4 27h14a7 7 0 0 1-14 0Zm26 0h14a7 7 0 0 1-14 0Z" fill="currentColor" stroke="none"/>'],
  'русские композиторы и музыканты':['music','<path d="M8 30v-7a16 16 0 0 1 32 0v7" stroke-width="3.8"/><rect x="6" y="25" width="9" height="14" rx="4" fill="currentColor" stroke="none"/><rect x="33" y="25" width="9" height="14" rx="4" fill="currentColor" stroke="none"/><path d="M20 28v5m4-10v15m4-10v5" class="topic-detail"/>'],
  'русские писатели и поэты':['literature','<path d="M24 12c-6-4-12-5-19-3v27c7-2 13 0 19 4 6-4 12-6 19-4V9c-7-2-13-1-19 3Z" fill="currentColor" stroke="none"/><path d="M24 12v27M11 16c3 0 5 1 7 2m-7 4c3 0 5 1 7 2m12-6c2-1 4-2 7-2m-7 8c2-1 4-2 7-2" class="topic-cut"/>']
 };
 function roundTopicCover(title){
  const name=String(title||'Тематический раунд').trim()||'Тематический раунд';
  const normalized=name.toLocaleLowerCase('ru-RU').replace(/\s*[-–—]\s*/g,' — ').replace(/\s+/g,' ');
  const known=Object.hasOwn(topicArt,normalized)?topicArt[normalized]:null;
  const initials=(name.match(/[\p{L}\p{N}]+/gu)||['?']).slice(0,2).map(w=>Array.from(w)[0]).join('').toLocaleUpperCase('ru-RU');
  const center=known?known[1]:'<text x="24" y="32" text-anchor="middle" font-family="var(--font, sans-serif)" font-size="24" font-weight="800" fill="currentColor" stroke="none">'+esc(initials)+'</text>';
  return '<svg class="round-topic-cover" data-topic-art="twist" data-topic-cover="'+(known?known[0]:'custom')+'" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><g class="topic-glyph" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'+center+'</g></svg>';
 }
 function roundPresentation(s){
  const a=s?.activity||{},mode=a.settings?.arcade_mode||a.settings?.queued_settings?.arcade_mode;
  const arcadeTitles={blitz:'Русская рулетка',captain:'Дуэль капитанов',tug:'Тап-баттл',sequence_memory:'Секретный код'};
  if(arcadeTitles[mode])return {title:arcadeTitles[mode],art:roundIconSvg(mode==='blitz'?'arcade_roulette':mode==='sequence_memory'?'arcade_secret':'arcade_'+mode)};
  const title=String(a.topic_name||(mode==='russia_map'?'География России':'')||s?.question?.topic||a.title||'Тематический раунд').trim();
  const generic=/^(?:раунд вопросов|новый раунд|следующий раунд|раунд)$/iu.test(title);
  const named=generic?'Тематический раунд':title;
  return {title:named,art:roundTopicCover(named)};
 }
 const uiPaths={
  volume:'<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 9a5 5 0 0 1 0 6M18 6a9 9 0 0 1 0 12"/>',
  muted:'<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m16 9 5 6m0-6-5 6"/>',
  play:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
  music:'<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/>',
  users:'<path d="M16 20v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="3.5"/><path d="M20 20v-2a4 4 0 0 0-3-3.9M16 3.2a3.5 3.5 0 0 1 0 6.6"/>',
  user:'<circle cx="12" cy="7" r="4"/><path d="M4.5 21v-2c0-4.2 3-7 7.5-7s7.5 2.8 7.5 7v2"/>',
  sparkles:'<path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z"/>',
  arrows:'<path d="m8 4-4 4 4 4M4 8h16m-4 4 4 4-4 4M20 16H4"/>',
  add:'<path d="M12 5v14M5 12h14"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M20 12a8 8 0 0 0-.2-1.5L22 9l-2-3.5-2.5.8a8 8 0 0 0-2.5-1.5L14.5 2h-5L9 4.8a8 8 0 0 0-2.5 1.5L4 5.5 2 9l2.2 1.5a8 8 0 0 0 0 3L2 15l2 3.5 2.5-.8A8 8 0 0 0 9 19.2l.5 2.8h5l.5-2.8a8 8 0 0 0 2.5-1.5l2.5.8L22 15l-2.2-1.5A8 8 0 0 0 20 12Z"/>',
  monitor:'<rect x="3" y="3" width="18" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  copy:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  refresh:'<path d="M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5M4 13a8 8 0 0 0 14 5l3-3m0 5v-5h-5"/>',
  pause:'<rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/>',
  qr:'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14v2m4-2v2m-4 4h7m-3-7v7"/>',
  forward:'<path d="M4 12h16m-7-7 7 7-7 7"/>',
  search:'<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  flag:'<path d="M5 21V3m0 1c5-3 8 2 15-1v11c-7 3-10-2-15 1"/>',
  full:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  trash:'<path d="M4 7h16M10 4h4m-7 3 1 13h8l1-13M10 11v6m4-6v6"/>',
  chart:'<path d="M4 20V10M12 20V4M20 20v-7"/>',
  close:'<path d="M5 5 19 19M19 5 5 19"/>'
 };
 function uiIcon(name){return '<svg class="ui-icon unified-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(uiPaths[name]||uiPaths.sparkles)+'</svg>'}
 const iconLabels=new WeakMap();
 function iconLabel(el,label,name){
  if(!el)return;
  const value=String(label??''),old=iconLabels.get(el);
  if(old&&old.name===name&&old.value===value&&old.first===el.firstChild&&old.last===el.lastChild&&el.childNodes?.length===2&&el.lastChild?.textContent===value)return;
  el.innerHTML=uiIcon(name)+'<span>'+esc(label)+'</span>';
  iconLabels.set(el,{name,value,first:el.firstChild,last:el.lastChild});
 }
 function decorateControls(root=document){
  const mapped={studioSound:audio.enabled?'volume':'muted',gameSound:audio.enabled?'volume':'muted',projectionSound:audio.enabled?'volume':'muted',
   cardSoundPreview:'volume',generalSettings:'settings',addCard:'add',appendRound:'add',saveBuild:'check',
   launchButton:'play',reloadRooms:'refresh',copyRoomUrl:'copy',openScreen:'monitor',showPublicScreen:'monitor',
   refreshRoomContent:'refresh',addRoomQuestions:'add',shuffleTeams:'users',manageTeams:'users',
   showTeamBoard:'qr',reloadInsights:'refresh',liveStart:'play',liveReveal:'check',liveNext:'forward',
   liveFinish:'close',projectionFullscreen:'full',openPresenterSide:'monitor',openPresenter:'monitor',
   refreshCatalog:'refresh',refreshRoom:'refresh',hostStart:'play',hostReveal:'check',hostNext:'forward',
   createRoomButton:'play',addQuestion:'add',createQuizToggle:'add',importQuiz:'add',copyInvite:'copy',
   resumeGameButton:'forward',joinButton:'play',newBuild:'add',newQuestion:'add'};
  for(const [id,name]of Object.entries(mapped)){
   const el=root.getElementById?.(id);if(!el||el.querySelector('svg'))continue;
   const first=el.firstChild;
   if(first?.nodeType===3&&/^\s*[♫◫▦▥✦⇄▶↻+]/.test(first.textContent))first.textContent=first.textContent.replace(/^\s*[♫◫▦▥✦⇄▶↻+]\s*/,'');
   el.insertAdjacentHTML('afterbegin',uiIcon(name));
  }
 }
 // Public display kernel. The default path is JS; a verified, explicitly
 // enabled module may replace only these stateless calculations.
 const jsCountdownMs=(end,now,offset)=>Math.max(0,end-now-offset);
 const jsCountdownSeconds=(end,now,offset)=>Math.max(0,Math.ceil((end-now-offset)/1000));
 let countdownMs=jsCountdownMs,countdownSeconds=jsCountdownSeconds;
 let rankKernel=null,roomKernel=null;
 function configureRoomReconciliation(module){
  roomKernel=null;
  try{
   if(!(module instanceof WebAssembly.Module))return false;
   const w=new WebAssembly.Instance(module,{}).exports;
   if(typeof w.qwiz_room_reconcile_flags!=='function')return false;
   roomKernel=w.qwiz_room_reconcile_flags;return true;
  }catch{return false;}
 }
 // Return undefined to keep the original fast JS path when not opted in.
 // Never pass IDs, tokens, answer contents or mutable claims into WASM.
 function roomReconcileFlags(previous,next,ack,generation){
  if(!roomKernel)return undefined;
  try{
   const sameRoom=Boolean(previous&&next&&next.room_id===previous.room_id);
   const sameIndex=sameRoom&&next.index===previous.index;
   const code=r=>r?.phase==='question'?1:r?.phase==='countdown'?2:0;
   const oldPhase=code(previous),newPhase=code(next);
   const changed=sameIndex&&oldPhase===1&&newPhase===1&&generation(next)!==generation(previous);
   const ackMatches=Boolean(ack&&next&&next.room_id===ack.room_id&&next.index===ack.index);
   const flags=roomKernel(sameRoom,sameIndex,changed,oldPhase,newPhase,
    sameRoom?Number(previous.index):NaN,sameRoom?Number(next.index):NaN,ackMatches);
   if(Number.isInteger(flags)&&flags>=0&&flags<=7)return flags;
  }catch{roomKernel=null;}
  return undefined;
 }
 function configureRankProgress(module){
  rankKernel=null;
  try{
   if(!(module instanceof WebAssembly.Module))return false;
   const w=new WebAssembly.Instance(module,{}).exports;
   if(typeof w.qwiz_rank_percentages!=='function'||typeof w.qwiz_frame_ptr!=='function'||!(w.memory instanceof WebAssembly.Memory))return false;
   rankKernel={w,ptr:w.qwiz_frame_ptr(),view:null};return true;
  }catch{return false;}
 }
 function rankPercentages(points){
  if(rankKernel&&points.length<=15){
   const k=rankKernel;
   try{
    if(!k.view||k.view.buffer!==k.w.memory.buffer)k.view=new Float64Array(k.w.memory.buffer,k.ptr,15);
    k.view.set(points,0);
    if(k.w.qwiz_rank_percentages(points.length)===1)return Array.from(k.view.subarray(0,points.length));
   }catch{rankKernel=null;}
  }
  const max=Math.max(1,...points);
  return points.map(p=>Math.max(0,100*p/max));
 }
 function configureCountdown(module){
  countdownMs=jsCountdownMs;countdownSeconds=jsCountdownSeconds;
  try{
   if(!(module instanceof WebAssembly.Module))return false;
   const w=new WebAssembly.Instance(module,{}).exports;
   if(typeof w.qwiz_countdown_ms!=='function'||typeof w.qwiz_countdown_seconds!=='function')return false;
   countdownMs=w.qwiz_countdown_ms;countdownSeconds=w.qwiz_countdown_seconds;return true;
  }catch{return false;}
 }
 function remainingSeconds(date,offset=0,now=Date.now()){
  if(!date)return 0;
  return countdownSeconds(Date.parse(date),now,offset);
 }
 // Preserve unchanged DOM text and accessibility state on timer ticks.
 function clockText(el,value){const next=String(value);if(el&&el.textContent!==next)el.textContent=next;}
 function clockAttr(el,name,value){if(el&&el.getAttribute(name)!==value)el.setAttribute(name,value);}
 function clockTransform(el,value){if(el&&el.style.transform!==value)el.style.transform=value;}
 function updateClock(s,offset=0,root=document,id='stageTimer',withSound=true){
  updateMemory(root,s,offset);
  if(s.phase==='question'&&s.cinema_wait_until&&!s.ends_at){
   const number=root.querySelector('#'+id);clockText(number,duration(s));
   const clock=root.querySelector('.stage-clock');if(clock){clock.classList.remove('is-urgent');const label=clock.querySelector('.clock-warning');clockText(label,'Отвечать уже можно · таймер от проектора');const bar=clock.querySelector('.clock-track');clockAttr(bar,'aria-valuenow',String(duration(s)));clockTransform(bar?.firstElementChild,'scaleX(1)');}
   return duration(s);
  }
  const ms=countdownMs(Date.parse(s.ends_at),Date.now(),offset)||0,left=Math.ceil(ms/1000),total=duration(s);
  const number=root.querySelector('#'+id);clockText(number,left);
  const clock=root.querySelector('.stage-clock');if(clock){clock.classList.toggle('is-urgent',s.phase==='question'&&left<=10);const bar=clock.querySelector('.clock-track');clockAttr(bar,'aria-valuenow',String(Math.min(total,left)));clockTransform(bar?.firstElementChild,'scaleX('+Math.min(1,ms/(total*1000))+')');const label=clock.querySelector('.clock-warning');clockText(label,s.phase==='question'&&left<=10?(left?'Осталось '+left+' сек.':'Время вышло'):'')}
  if(withSound)audio.countdown(s,left);return left;
 }
 function stripeOption(value){
  if(!value||!Array.isArray(value.stripes)||![2,3,4].includes(value.stripes.length)
   ||!value.stripes.every(v=>typeof v==='string'&&/^#[a-fA-F0-9]{6}$/.test(v))
   ||!['horizontal','vertical'].includes(value.orientation))return '';
  const vertical=value.orientation==='vertical';
  return '<span class="flag-stripe-art '+(vertical?'vertical':'horizontal')+'" role="img" aria-label="Полосы флага">'+
    value.stripes.map(color=>'<span style="background:'+esc(color)+'"></span>').join('')+'</span>';
 }
 // The authoritative answer indices are provided by the server after reveal.
 // For colour-order questions, the correct answer is a flag drawing, never
 // a label such as "синий — жёлтый — красный".
 function correctFlagMarkup(question,answer){
  if(question?.flag_assembly){
   // A finished assembly reveals the actual country flag, never the answer as words.
   const prompt=String(question.prompt||'');
   const country=/государств[ао]\s+[«"]([^»"]+)[»"]/iu.exec(prompt)?.[1]?.toLocaleLowerCase('ru-RU');
   const iso={'германия':'de','россия':'ru','венгрия':'hu','болгария':'bg','нидерланды':'nl',
    'эстония':'ee','литва':'lt','люксембург':'lu','йемен':'ye','габон':'ga','армения':'am',
    'сьерра-леоне':'sl','франция':'fr','италия':'it','ирландия':'ie','бельгия':'be',
    'румыния':'ro','мали':'ml','гвинея':'gn','чад':'td'}[country];
   if(iso)return '<div class="correct-flag-art"><img src="./assets/flags-world/'+iso+'.svg" alt="Правильный флаг: '+esc(country)+'" loading="eager" decoding="async"></div>';
   const sequence=Array.isArray(question.solution?.order)?question.solution.order:[];
   const palette=question.flag_assembly.colors||{};
   const stripes=sequence.map(name=>palette[name]);
   if(stripes.length>=2&&stripes.every(hex=>/^#[0-9a-f]{6}$/i.test(hex))){
    return '<div class="correct-flag-art">'+stripeOption({orientation:question.flag_assembly.orientation,stripes})+'</div>';
   }
  }

  const opts=Array.isArray(question?.options)?question.options:[];
  const idx=Array.isArray(answer?.indices)&&answer.indices.length===1?Number(answer.indices[0]):NaN;
  const item=Number.isInteger(idx)&&idx>=0&&idx<opts.length?opts[idx]:null;
  const wrap=art=>'<div class="correct-flag-art" role="group" aria-label="Правильный флаг">'+art+'</div>';
  // First use precisely the stripe colours returned by the server.
  const flag=stripeOption(item);
  if(flag)return wrap(flag);
  const svgUrl=v=>typeof v==='string'&&/^https:\/\/[^\s]+[.]svg(?:\?[^\s]*)?$/i.test(v)?v:'';
  const image=svgUrl(item&&typeof item==='object'?item.image_url:null)||svgUrl(answer?.image_url);
  if(image)return wrap('<img src="'+esc(image)+'" alt="Правильный флаг" loading="eager" decoding="async">');
  // Legacy questions sometimes store colour-order answers as text, not stripe objects.
  // Only treat these as flag artwork when the question explicitly asks about flag stripes.
  const prompt=String(question?.prompt||'');
  if(question?.kind!=='flag'||!/цвет|полос|порядок/iu.test(prompt))return '';
  const raw=typeof item==='string'?item:String(answer?.text||'');
  const words=raw.split(/\s*(?:—|–|→|,|;|\s-\s)\s*/u).map(x=>x.trim().toLocaleLowerCase('ru-RU'));
  const palette={'красный':'#CE293D','белый':'#FFFFFF','зелёный':'#477050',
   'синий':'#0039A6','голубой':'#4891D9','чёрный':'#000000','черный':'#000000',
   'жёлтый':'#FCD116','желтый':'#FCD116','золотой':'#FFCE00','оранжевый':'#FF883E'};
  if(words.length<2||words.length>4||words.some(w=>!palette[w]))return '';
  // Approved flags already exist in the local asset library: use the actual
  // national SVG when the country is named, rather than approximate colours.
  const country=/государств[ао]\s+[«"]([^»"]+)[»"]/iu.exec(prompt)?.[1]?.toLocaleLowerCase('ru-RU');
  const iso={'германия':'de','россия':'ru','венгрия':'hu','болгария':'bg',
   'нидерланды':'nl','эстония':'ee','литва':'lt','люксембург':'lu',
   'йемен':'ye','габон':'ga','армения':'am','сьерра-леоне':'sl',
   'франция':'fr','италия':'it','ирландия':'ie','бельгия':'be',
   'румыния':'ro','мали':'ml','гвинея':'gn','чад':'td'}[country];
  if(iso)return wrap('<img src="./assets/flags-world/'+iso+'.svg" alt="Правильный флаг государства" loading="eager" decoding="async">');
  const orientation=/вертикальн|слева направо/iu.test(prompt)?'vertical':'horizontal';
  const stripes=stripeOption({orientation,stripes:words.map(w=>palette[w])});
  return stripes?wrap(stripes):'';
 }
 // The client does not choose the deadline; the server supplies memory_until.
 // On resume, compare the absolute deadline instead of restarting study time.
 function updateMemory(root,s,offset=0){
  const q=s?.question;
  if(!q?.flag_memory||s?.phase!=='question')return;
  const until=Date.parse(q.memory_until);
  const studying=Number.isFinite(until)&&until>Date.now()+Number(offset||0);
  for(const study of root.querySelectorAll('[data-memory-study]'))study.hidden=!studying;
  for(const answers of root.querySelectorAll('[data-memory-answer]')){
   answers.hidden=studying;
   answers.setAttribute('aria-hidden',String(studying));
   for(const control of answers.querySelectorAll('button,input,select')){
    if(control.dataset.memoryWasDisabled===undefined)control.dataset.memoryWasDisabled=String(control.disabled);
    control.disabled=studying||control.dataset.memoryWasDisabled==='true';
   }
  }
 }
 function assemblyPalette(q){return '';} // The colors now belong below the flag, never above the question.
 function assemblyMarkup(q,locked=false){
  const colors=q.flag_assembly?.colors||{}, vertical=q.flag_assembly?.orientation==='vertical';
  const options=Array.isArray(q.options)?q.options:[];
  const colorHex=name=>{
   const raw=colors[name]||name;
   return /^#[0-9a-f]{6}$/i.test(raw)?raw:'#999999';
  };
  const choice=(name,i)=>'<button type="button" class="assembly-color" aria-label="Цветная полоса '+String.fromCharCode(65+i)+'" data-assembly-color="'+i+'" draggable="'+(!locked)+'"'+(locked?' disabled':'')+'><i class="assembly-swatch" aria-hidden="true" style="background:'+esc(colorHex(name))+'"></i><span class="assembly-grip" aria-hidden="true">⠿</span></button>';
  return '<div class="assembly-builder" data-assembly-builder data-assembly-locked="'+Boolean(locked)+'">'+
   '<div class="assembly-preview '+(vertical?'vertical':'horizontal')+'" aria-label="Соберите флаг: '+(vertical?'полосы слева направо':'полосы сверху вниз')+'">'+
    options.map((_,i)=>'<button type="button" class="assembly-slot" data-assembly-slot="'+i+'" data-value=""'+(locked?' disabled':'')+' aria-label="Поместить цвет в полосу '+(i+1)+'"><span aria-hidden="true">↓</span></button>').join('')+
   '</div><div class="assembly-colors" aria-label="Цвета для перетаскивания">'+options.map(choice).join('')+'</div>'+
   '<p class="assembly-hint">Перетащите цвет пальцем или мышью на нужную полосу. До нажатия «ОК» можно перемещать цвета.</p></div>';
 }
 function assemblyItems(root,q){
  const slots=[...root.querySelectorAll('[data-assembly-slot]')];
  if(slots.length!==(q?.options||[]).length)return null;
  const values=slots.map(s=>s.dataset.value);
  if(values.some(v=>v==='')||new Set(values).size!==values.length)return null;
  return values.map(v=>q.options[Number(v)]);
 }
 const assemblyDrags=new WeakMap();
 function cancelAssemblyDrag(root){assemblyDrags.get(root)?.();}
 function hydrateAssembly(root,q){
  cancelAssemblyDrag(root);
  if(!q?.flag_assembly)return;
  const builder=root.querySelector('[data-assembly-builder]');
  if(!builder||builder.dataset.assemblyLocked==='true')return;
  const slots=[...builder.querySelectorAll('[data-assembly-slot]')];
  const colors=[...builder.querySelectorAll('[data-assembly-color]')];
  const submit=root.querySelector('[data-submit-rich]');
  const palette=q.flag_assembly.colors||{};
  const state=Array(slots.length).fill(null);
  const timer=root.querySelector('#playerTimer');
  let dragging=null,pointer=null,ghost=null,touchEvents=null,dropTarget=null;
  const paint=()=>{
   slots.forEach((slot,i)=>{
    const n=state[i],name=n===null?'':q.options[n],hex=palette[name]||'';
    slot.dataset.value=n===null?'':String(n);
    slot.style.background=n===null?'':(/^#[0-9a-f]{6}$/i.test(hex)?hex:'');
    slot.classList.toggle('is-filled',n!==null);
    slot.textContent=n===null?'↓':'';
    slot.draggable=n!==null;
    slot.setAttribute('aria-label',n===null?'Полоса '+(i+1)+': пусто':'Полоса '+(i+1)+': цвет установлен. Перетащите для изменения');
   });
   colors.forEach((b,i)=>{b.hidden=state.includes(i)});
   if(submit)submit.disabled=state.includes(null);
  };
  const place=(target,n)=>{
   if(!Number.isInteger(target)||target<0||target>=slots.length||
      !Number.isInteger(n)||n<0||n>=colors.length)return;
   const current=state.indexOf(n);
   if(current===target)return;
   const prev=state[target];
   if(current>=0)state[current]=prev;
   state[target]=n;paint();
  };
  const sourceIndex=target=>{
   const color=target.closest('[data-assembly-color]');
   if(color)return Number(color.dataset.assemblyColor);
   const slot=target.closest('[data-assembly-slot]');
   if(slot&&slot.dataset.value!=='')return Number(slot.dataset.value);
   return null;
  };
  builder.addEventListener('dragstart',event=>{
   if(pointer||timer?.textContent==='0'){event.preventDefault();return;}
   const n=sourceIndex(event.target);
   if(n===null)return;
   dragging=n;event.dataTransfer.setData('text/plain',String(n));
   event.dataTransfer.effectAllowed='move';
  });
  builder.addEventListener('dragover',event=>{
   if(event.target.closest('[data-assembly-slot]')){
    event.preventDefault();event.dataTransfer.dropEffect='move';
   }
  });
  builder.addEventListener('drop',event=>{
   const target=event.target.closest('[data-assembly-slot]');
   if(!target||dragging===null)return;
   event.preventDefault();place(Number(target.dataset.assemblySlot),dragging);dragging=null;
  });
  builder.addEventListener('dragend',()=>{dragging=null});
  // A touch drag belongs to this question, never to document.body.
  const cleanup=()=>{
   const id=pointer?.id;
   pointer=null;ghost?.remove();ghost=null;
   dropTarget?.classList.remove('is-drop-target');dropTarget=null;
   touchEvents?.abort();touchEvents=null;
   assemblyDrags.delete(root);
   if(id!==undefined&&builder.hasPointerCapture(id))builder.releasePointerCapture(id);
  };
  const endTouch=event=>{
   if(!pointer||event.pointerId!==pointer.id)return;
   const {moved,n}=pointer;
   const slot=event.type==='pointerup'&&moved&&timer?.textContent!=='0'
    ?document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-assembly-slot]'):null;
   cleanup();
   if(slot&&builder.isConnected&&builder.contains(slot))place(Number(slot.dataset.assemblySlot),n);
  };
  builder.addEventListener('pointerdown',event=>{
   if(event.pointerType==='mouse'||pointer||timer?.textContent==='0')return;
   const n=sourceIndex(event.target);
   if(n===null)return;
   const rect=builder.getBoundingClientRect();
   pointer={id:event.pointerId,n,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false};
   assemblyDrags.set(root,cleanup);
   touchEvents=new AbortController();
   const options={capture:true,signal:touchEvents.signal};
   window.addEventListener('pointerup',endTouch,options);
   window.addEventListener('pointercancel',endTouch,options);
   window.addEventListener('blur',cleanup,options);
   window.addEventListener('pagehide',cleanup,options);
   window.addEventListener('resize',cleanup,options);
   document.addEventListener('visibilitychange',()=>{if(document.hidden)cleanup();},options);
   try{builder.setPointerCapture(event.pointerId)}catch{}
  },{passive:true});
  builder.addEventListener('pointermove',event=>{
   if(!pointer||event.pointerId!==pointer.id)return;
   if(timer?.textContent==='0'){cleanup();return;}
   if(Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)<7&&!pointer.moved)return;
   event.preventDefault();pointer.moved=true;
   if(!ghost){
    ghost=document.createElement('div');ghost.className='assembly-drag-ghost';
    ghost.setAttribute('aria-hidden','true');
    ghost.innerHTML='<span class="assembly-swatch" style="background:'+
      esc(palette[q.options[pointer.n]]||q.options[pointer.n]||'#999')+'"></span>';
    builder.append(ghost);
   }
   ghost.style.transform='translate3d('+(event.clientX-pointer.left-62)+'px,'+(event.clientY-pointer.top-24)+'px,0)';
   const hit=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-assembly-slot]');
   const target=hit&&builder.contains(hit)?hit:null;
   if(target!==dropTarget){
    dropTarget?.classList.remove('is-drop-target');
    target?.classList.add('is-drop-target');
    dropTarget=target;
   }
  },{passive:false});
  builder.addEventListener('lostpointercapture',endTouch);
  // Accessible keyboard alternative; touch remains drag-only.
  let keyboardColor=null;
  builder.addEventListener('keydown',event=>{
   if(event.key!=='Enter'&&event.key!==' ')return;
   const color=event.target.closest('[data-assembly-color]');
   const slot=event.target.closest('[data-assembly-slot]');
   if(color){event.preventDefault();keyboardColor=Number(color.dataset.assemblyColor);return}
   if(slot&&keyboardColor!==null){
    event.preventDefault();place(Number(slot.dataset.assemblySlot),keyboardColor);keyboardColor=null;
   }
  });
  paint();
 }
 function sourceLinks(answer){
  const urls=(Array.isArray(answer?.sources)?answer.sources:[]).filter(url=>typeof url==='string'&&/^https:\/\//i.test(url));
  return urls.length?'<p class="answer-sources">'+urls.map((url,i)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">Источник'+(urls.length>1?' '+(i+1):'')+'</a>').join(' · ')+'</p>':'';
 }
 async function exitFullscreen(){
  document.documentElement.classList.remove('quiz-focus');
  if(document.fullscreenElement)try{await document.exitFullscreen()}catch{}
  document.dispatchEvent(new Event('quizfullscreenchange'));
 }
 function bindFullscreen(button){
  if(!button)return;
  const root=document.documentElement;
  const active=()=>!!document.fullscreenElement||root.classList.contains('quiz-focus');
  const update=()=>{iconLabel(button,active()?'Вернуть обычный вид':'На весь экран','full');button.setAttribute('aria-pressed',String(active()))};
  button.onclick=async()=>{
   if(active())await exitFullscreen();
   else if(root.requestFullscreen&&document.fullscreenEnabled!==false){try{await root.requestFullscreen()}catch{root.classList.add('quiz-focus')}}
   else root.classList.add('quiz-focus');
   update();
  };
  document.addEventListener('fullscreenchange',update);
  document.addEventListener('quizfullscreenchange',update);
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&root.classList.contains('quiz-focus')){root.classList.remove('quiz-focus');update()}});
  update();
 }
 function questionStats(rows){
  const scored=(rows||[]).filter(x=>x.participants>0&&x.correct_rate!=null);
  const items=(list,errors=false)=>list.map(x=>'<li><span class="insight-question-number">'+(Number(x.index)+1)+'</span><div><strong>'+esc(x.prompt)+'</strong><small>'+x.correct+' из '+x.participants+' верно · '+x.incorrect+' ошибок · '+x.unanswered+' без ответа</small></div><b title="'+(errors?'Доля ошибочных ответов':'Доля правильных ответов')+'">'+fmt(errors?(x.incorrect_rate??100-x.correct_rate):x.correct_rate)+'%</b></li>').join('');
  const best=scored.slice().sort((a,b)=>b.correct_rate-a.correct_rate||a.index-b.index).slice(0,3);
  const hardest=scored.filter(x=>x.answered>0).sort((a,b)=>(b.incorrect_rate??100-b.correct_rate)-(a.incorrect_rate??100-a.correct_rate)||b.incorrect-a.incorrect||a.index-b.index).slice(0,3);
  return '<div class="question-insights"><section><h2>Знаем лучше всего</h2><p>Три вопроса с наибольшей долей верных ответов.</p><ol>'+items(best)+'</ol></section><section><h2>Чаще ошибались</h2><p>Три вопроса с наибольшей долей ошибок. Пропуски считаются отдельно.</p><ol>'+items(hardest,true)+'</ol></section></div><details class="all-question-stats"><summary>Все вопросы · '+rows.length+'</summary><ol>'+items(rows)+'</ol></details>';
 }
 return{miniGameRules,miniRulesMarkup,miniRulesList,esc,fmt,isLiteraturePrompt,promptContent,habitats,icon,roundIconSvg,roundTopicCover,roundPresentation,teamTile,teams,matrixCols,teamMatrix,rankingList,explicitRank,patchTeams,progress,leaderboard,rutubeSegment,stampCinema,holdCinema,videoMarkup,audioMarkup,hydrateRutube,illustration,hydrateIllustrations,clockMarkup,updateClock,remainingSeconds,configureCountdown,rankPercentages,configureRankProgress,roomReconcileFlags,configureRoomReconciliation,audio,questionStats,stripeOption,correctFlagMarkup,flagVisualContent,hydrateFlagVisuals,uiIcon,iconLabel,decorateControls,updateMemory,assemblyPalette,assemblyMarkup,assemblyItems,hydrateAssembly,cancelAssemblyDrag,sourceLinks,capitalize,countLabel,phaseLabel,bindFullscreen,exitFullscreen};
})();
