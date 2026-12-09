'use strict';
/* КВИЗ-ПРИЗ isolated card test runner.
   Never joins/creates a room, subscribes to realtime, submits an answer or writes a score.
   All gameplay actions stay in memory; questions are fetched once, read-only, on open. */
window.QwizCardSandbox=(()=>{
 const el=id=>document.getElementById(id);
 const previewRelease=document.querySelector('meta[name="qwiz-release"]')?.content||
  new URL(document.currentScript?.src||location.href).searchParams.get('v');
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const icon=n=>window.QwizStage?.uiIcon(n)||'';
 const names={locate:'Найти субъект',identify:'Угадать название',capital:'Административный центр',flag:'Флаг субъекта',silhouette:'Угадать по контуру',neighbour:'Соседи',detective:'Географический детектив',district:'Федеральный округ'};
 const secretGlyphs={red:'🔴',blue:'🔵',yellow:'🟡',green:'🟢',ru:'🇷🇺',cn:'🇨🇳',br:'🇧🇷',jp:'🇯🇵',fr:'🇫🇷',de:'🇩🇪',it:'🇮🇹',star:'⭐',shield:'🛡️',crown:'👑',eagle:'🦅',globe:'🌐',torch:'🔥',letter:'📜',dove:'🕊️',key:'🔑',seal:'📩'};
 const secretGlyph=value=>secretGlyphs[value]||'◆';
 const SECRET_PREPARE_MS=3000,SECRET_DISPLAY_MS=16000; // Shared rules precede preparation.
 let session=null,seq=0,dataQueue=Promise.resolve();
 const devices={player:[390,844,'iPhone'],tablet:[820,1180,'iPad'],desktop:[1280,800,'Компьютер'],audience:[1280,720,'ТВ в аудитории']};
 function fitDevice(){
  if(!session||!el('cardPlayDialog').open)return;
  const [width,height]=devices[session.view]||devices.player;
  const fit=el('cardPreviewFit'),device=el('cardPreviewDevice');
  const style=getComputedStyle(fit);
  const w=fit.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-18;
  const h=fit.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)-20;
  const scale=Math.max(.01,Math.min(1,w/width,h/height));
  device.style.setProperty('--preview-w',width*scale+'px');
  device.style.setProperty('--preview-h',height*scale+'px');
  const frame=el(session.view==='audience'?'cardAudienceFrame':'cardStudentFrame');
  frame.style.width=width+'px';frame.style.height=height+'px';
  frame.style.transform='scale('+scale+')';
  // Local roulette scenes use the same logical viewport and scale as the iframes.
  const screen=el('cardPlayScreen');
  screen.style.setProperty('--roulette-preview-width',width+'px');
  screen.style.setProperty('--roulette-preview-height',height+'px');
  screen.style.setProperty('--roulette-preview-scale',String(scale));
 }
 const safeImage=url=>typeof url==='string'&&(/^https:\/\//i.test(url)||/^\.\/assets\//.test(url))?url:'';
 const cap=(x,min,max)=>Math.min(max,Math.max(min,Number(x)||min));
 const unique=items=>items.filter((x,i)=>items.indexOf(x)===i);
 function shuffle(values){const arr=values.slice();for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]]}return arr}
 function resetRound(){
  if(!session)return;
  session.draw=(session.draw||0)+1;
  session.picks=new Map();session.mapPicks=new Map();session.geoPicks=new Map();session.taps=0;session.blitzVote=null;session.captainVote=null;session.roulettePick=null;session.rouletteBlocked=shuffle([1,2,3,4,5,6,7,8]).slice(0,1+Math.floor(Math.random()*7));
  session.arcadeStageKey=null;session.previewBoostChoice=null;session.previewStrategy=null;session.previewBatches=new Set();
  session.faces=shuffle(['◆','✦','☼','●','▲','♣','◆','✦','☼','●','▲','♣']);
  session.faceUp=[];session.matched=[];session.moves=0;
  clearTimeout(session.secretTimer);session.secretTimer=null;session.secretShowStart=0;
  session.secretAnswer=[];session.secretSubmitted=false;session.secretPoints=0;session.secretExact=0;
  if(session.secretTemplate)session.secretCode=buildSecretCode(session.secretTemplate);
 }
 function isArcade(s){return ['tug','captain','blitz','sequence_memory'].includes(s.card.settings?.arcade_mode)}
 function stages(s){
  const c=s.card,settings=c.settings||{},mode=settings.arcade_mode;
  if(mode==='noise')return [{kind:'noise-rules',label:'Правила'},{kind:'noise-permission',label:'Подготовка'},{kind:'noise-calibration',label:'Калибровка'},{kind:'noise-measure',label:'Замер'},{kind:'noise-settle',label:'Проверка'},{kind:'noise-results',label:'Итоги'}];
  if(mode==='russia_map'){
   const steps=[{kind:'intro',label:'Правила'}];
   s.geoQuestions.forEach((q,i)=>{steps.push({kind:'geo-question',i,label:'Вопрос '+(i+1)});steps.push({kind:'geo-answer',i,label:'Ответ '+(i+1)})});
   if(s.geoQuestions.length)steps.push({kind:'summary',i:s.geoQuestions.length-1,label:'Итоги'});
   return steps;
  }
  if(mode==='sequence_memory')return [
   {kind:'intro',label:'Правила'},
   {kind:'secret-show',label:'Показ кода'},
   {kind:'secret-answer',label:'Ввод кода'},
   {kind:'secret-result',label:'Результат'},
   {kind:'bonus',label:'Бонус'}];
  if(mode==='blitz')return [{kind:'roulette-intro',label:'Правила'},{kind:'roulette-betting',label:'Ставки'},{kind:'roulette-result',label:'Итоги'}];
  if(isArcade(s)){
   const types=mode==='blitz'?['intro','vote','captain-vote','arcade-result','bonus']:['intro','arcade','arcade-result','bonus'];
   return types.map((kind,i)=>({kind,label:['Правила',mode==='blitz'?'Голосование':'Игра',mode==='blitz'?'Капитан':'Результат',mode==='blitz'?'Результат':'Бонус', 'Бонус'][i]}));
  }
  if(c.type==='round'){
   const steps=[{kind:'intro',label:'Правила'}];
   s.questions.forEach((q,i)=>{steps.push({kind:'question',i,label:'Вопрос '+(i+1)});steps.push({kind:'answer',i,label:'Ответ '+(i+1)})});
   if(s.questions.length)steps.push({kind:'summary',i:s.questions.length-1,label:'Итоги'});
   return steps;
  }
  if(c.type==='intro')return[{kind:'intro',label:'Начало игры'}];
  if(c.type==='finale')return[{kind:'summary',label:'Общий зачёт'}];
  return [{kind:'generic',label:'Показ карточки'}];
 }
 function answerKeys(q){
  const solution=q.solution||{};
  if(Array.isArray(solution.correct_indices))return solution.correct_indices.filter(Number.isInteger);
  if(Number.isInteger(solution.correct))return [solution.correct];
  if(Number.isInteger(q.correct))return [q.correct];
  return [];
 }
 function displayed(q,s){
  if(!s.optionOrder.has(q)){
   const order=Array.from({length:Math.min(20,(q.options||[]).length)},(_,i)=>i);
   s.optionOrder.set(q,shuffle(order));
  }
  return s.optionOrder.get(q);
 }
 function optionHtml(value){
  if(value&&typeof value==='object'){
   if(safeImage(value.image_url))return '<img class="card-play-flag" src="'+esc(value.image_url)+'" loading="lazy" decoding="async" alt="'+esc(value.label||'Изображение варианта')+'">'+(value.label?'<span>'+esc(value.label)+'</span>':'');
   if(Array.isArray(value.stripes))return window.QwizStage?.stripeOption(value)||esc(value.label||'Вариант');
   return esc(value.text||value.label||'Вариант');
  }
  return esc(value);
 }
 function mediaHtml(q){
  const src=safeImage(q.media_url||q.solution?.media_url||q.solution?.illustration_url||q.illustration_url);
  return src?'<div class="card-play-media"><img src="'+esc(src)+'" alt="Иллюстрация вопроса" loading="lazy"></div>':'';
 }
 function questionHtml(s,step,reveal){
  const q=s.questions[step.i];if(!q)return '<p class="card-play-note">Вопрос не загружен.</p>';
  const order=displayed(q,s),chosen=s.picks.get(step.i)||new Set(),correct=answerKeys(q);
  const multi=Array.isArray(q.solution?.correct_indices),hasKey=correct.length>0;
  const selectedText=q.options&&q.options.length?'':'<p class="card-play-note">Вопрос без вариантов. Проверьте настройки в банке.</p>';
  return '<div class="card-play-question">'+
   '<div class="card-play-overline">ВОПРОС '+(step.i+1)+' ИЗ '+s.questions.length+' · '+esc(q.solution?.flag_mode||q.solution?.geo_mode||s.topic||'Квиз')+'</div>'+
   mediaHtml(q)+'<h3>'+esc(q.prompt||'Текст вопроса отсутствует')+'</h3>'+
   '<div class="card-play-answers">'+order.map((original,displayIndex)=>{
    const value=q.options[original],picked=chosen.has(original),right=hasKey&&correct.includes(original);
    const color=reveal?(right?' is-correct':picked?' is-wrong':''):picked?' is-picked':'';
    return '<button type="button" data-card-pick="'+step.i+':'+original+'" class="card-play-answer'+color+'" aria-pressed="'+picked+'" '+(reveal||s.view==='audience'?'disabled':'')+'>'+
     '<span class="card-play-letter">'+String.fromCharCode(65+displayIndex)+'</span><span class="card-play-choice">'+optionHtml(value)+'</span>'+
     (reveal&&right?'<span class="card-play-mark" aria-label="Верно">✓</span>':'')+'</button>';
   }).join('')+'</div>'+selectedText+
   (reveal?'<div class="card-play-reveal"><strong>'+(hasKey?'Правильный ответ выделен зелёным':'Ключ ответа не предоставлен библиотекой')+'</strong>'+
    (q.explanation?'<p>'+esc(q.explanation)+'</p>':'')+'</div>':
    '<p class="card-play-note">'+(s.view==='audience'?'Вид аудитории: варианты показываются без возможности голосовать.':multi?'Выберите несколько вариантов. Ответ никуда не отправляется.':'Выберите вариант для локальной проверки. Ответ никуда не отправляется.')+'</p>')+
   '</div>';
 }
 function mapHtml(s,step,reveal){
  const q=s.geoQuestions[step.i],regions=s.mapRegions;
  if(!q)return '<p class="card-play-note">Географический вопрос не загружен. Проверьте справочник.</p>';
  if(!regions.length)return '<p class="card-play-note">Карта недоступна. Проверьте источник геометрии.</p>';
  const region=regions.find(x=>String(x.id)===String(q.region));
  const selectedMap=s.mapPicks.get(step.i),selectedOption=s.geoPicks.get(step.i);
  const selected=q.mode==='locate'?selectedMap:selectedOption;
  const success=selected!=null&&String(selected)===String(q.correctId);
  const targetBox=region?.box||[0,0,1120,480];
  const image=q.flag&&/^[\w.-]{1,140}$/u.test(q.flag)
   ?'<div class="card-play-geo-media"><img alt="Флаг субъекта России" src="https://raw.githubusercontent.com/russian-flags/regions/3c411c7b305c678c49798cc610538c66108adbde/assets/'+encodeURIComponent(q.flag)+'/index.svg" loading="lazy" decoding="async"></div>':'';
  const outlines=q.silhouette&&region?[region]:regions;
  const paths=outlines.map(g=>{
   const id=String(g.id),correct=reveal&&id===String(q.region);
   const isChosen=!reveal&&q.mode==='locate'&&id===String(selectedMap);
   const isWrong=reveal&&q.mode==='locate'&&selectedMap&&id===String(selectedMap)&&id!==String(q.region);
   const isFocused=!reveal&&q.focus!=null&&id===String(q.focus);
   const style=correct?' is-right':isWrong?' is-wrong':isChosen?' is-selected':isFocused?' is-focused':'';
   const active=q.mode==='locate'&&!reveal&&s.view!=='audience';
   return '<path class="'+style+'" d="'+esc(g.path)+'"'+
    (active?' data-card-region="'+esc(id)+'" role="button" tabindex="0" aria-label="'+esc(g.name)+'" aria-pressed="'+(isChosen?'true':'false')+'"':' aria-hidden="true"')+'/>';
  }).join('');
  const map=q.showMap?'<div class="card-play-map-wrap"><svg class="card-play-map" viewBox="'+
   (q.silhouette?targetBox.join(' '):'0 0 1120 480')+
   '" preserveAspectRatio="xMidYMid meet" role="'+(q.mode==='locate'&&!reveal?'group':'img')+
   '" aria-label="Карта 89 субъектов России"><g>'+paths+'</g></svg></div>':'';
  const options=q.options?.length?'<div class="card-play-answers">'+q.options.map((o,i)=>{
   const picked=String(selectedOption)===String(o.id),right=String(q.correctId)===String(o.id);
   const style=reveal?(right?' is-correct':picked?' is-wrong':''):picked?' is-picked':'';
   return '<button type="button" class="card-play-answer'+style+'" data-card-geo-choice="'+step.i+':'+esc(o.id)+
    '" aria-pressed="'+picked+'" '+(reveal||s.view==='audience'?'disabled':'')+'>'+
    '<span class="card-play-letter">'+String.fromCharCode(65+i)+'</span><span class="card-play-choice">'+esc(o.text)+'</span>'+
    (reveal&&right?'<span class="card-play-mark">✓</span>':'')+'</button>';
  }).join('')+'</div>':'';
  const clues=q.clues?.length?'<div class="card-play-geo-clues">'+q.clues.map(t=>'<span>'+esc(t)+'</span>').join('')+'</div>':'';
  const revealHtml=reveal?'<div class="card-play-reveal" role="status"><strong>'+
   (selected==null?'Правильный ответ':success?'Верно!':'Неверно. Правильный ответ')+': '+esc(q.correctText)+
   '</strong><p>'+esc(q.explanation)+(selected==null?' Ответ не был выбран.':'')+'</p></div>':'';
  return '<section class="card-play-question card-play-geography"><div class="card-play-overline">ГЕОГРАФИЯ РОССИИ · '+
   esc(names[q.mode]||q.mode)+' · ВОПРОС '+(step.i+1)+' ИЗ '+s.geoQuestions.length+'</div>'+
   '<h3>'+esc(q.prompt)+'</h3>'+clues+image+map+options+
   (selectedMap&&!reveal&&q.mode==='locate'?'<p class="card-play-map-choice" role="status">Выбрано: '+
      esc(regions.find(g=>String(g.id)===String(selectedMap))?.name||'Субъект')+'</p>':'')+
   (!reveal&&q.mode==='locate'&&s.view!=='audience'?
      '<button type="button" class="card-play-confirm" data-card-confirm '+(!selectedMap?'disabled':'')+'>Подтвердить выбор</button>':'')+
   (!reveal&&q.mode!=='locate'?'<p class="card-play-note">'+(s.view==='audience'?
      'Экран аудитории: демонстрация вопроса без выбора ответа.':
      'Выберите ответ. Для проверки перейдите к следующему этапу.')+'</p>':'')+
   revealHtml+'</section>';
 }


 // The sandbox uses the public catalogue, but invents only a LOCAL practice sequence.
 // It never requests the server's secret, affects a real session, or awards points.
 function buildSecretCode(template){
  const palette=unique((template.palette||[]).filter(id=>Object.hasOwn(secretGlyphs,id)));
  const length=cap(template.symbols,4,8);
  if(palette.length<2)throw Error('У испытания отсутствует палитра символов.');
  const variant=template.variant||'basic';
  const repeats=variant==='one_repeat'?1:variant==='two_repeats'?2:0;
  if((variant==='all_unique'||repeats>0)&&palette.length<length-repeats)
   throw Error('Недостаточно символов для испытания.');
  const code=shuffle(palette).slice(0,Math.min(palette.length,length-repeats));
  if(repeats){
   const repeated=shuffle(code).slice(0,repeats);
   code.push(...repeated);
  }
  while(code.length<length)code.push(palette[Math.floor(Math.random()*palette.length)]);
  return shuffle(code.slice(0,length));
 }
 function secretHtml(s,kind){
  const template=s.secretTemplate,code=s.secretCode||[];
  if(!template||!code.length)return '<div class="card-play-intro"><h3>'+(s.error?'Испытание недоступно':'Загружаем испытание…')+'</h3><p>'+esc(s.error||'Получаем выбранный шаблон из каталога 30 испытаний.')+'</p></div>';
  const showing=kind==='secret-show',answering=kind==='secret-answer',result=kind==='secret-result';
  let index=0,preparing=false,prepLeft=0;
  if(showing){
   if(!s.secretShowStart)s.secretShowStart=Date.now();
   const elapsed=Date.now()-s.secretShowStart;
   const symbolMs=SECRET_DISPLAY_MS/code.length;
   preparing=elapsed<SECRET_PREPARE_MS;
   prepLeft=Math.ceil(Math.max(0,SECRET_PREPARE_MS-elapsed)/1000);
   const shown=Math.max(0,elapsed-SECRET_PREPARE_MS);
   index=Math.min(code.length-1,Math.floor(shown/symbolMs));
   const remaining=preparing?Math.min(1000,SECRET_PREPARE_MS-elapsed):symbolMs-(shown%symbolMs);
   clearTimeout(s.secretTimer);
   s.secretTimer=setTimeout(()=>{if(session===s&&s.step===1)paint()},Math.max(20,remaining+12));
  }
  const resultIcon=s.secretSubmitted?'m5 12 4 4 10-10':'M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';
  const glyph=preparing?prepLeft+' с':showing?secretGlyph(code[index]):answering?'🔒':result?'<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="'+resultIcon+'" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>':'✦';
  const label=preparing?'ПРИГОТОВЬТЕСЬ':showing?'ЗАПОМНИТЕ СИМВОЛ':answering?'ВОССТАНОВИТЕ КОД':'РЕЗУЛЬТАТ';
  const progress=preparing?'Первый символ появится через несколько секунд':showing?(Math.min(code.length,index+1)+' / '+code.length):
   answering?'Введите символы в показанном порядке':s.secretSubmitted?'Ответ подтверждён':'Ожидает подтверждения';
  let panel='';
  if(answering){
   const chosen=s.secretAnswer||[];
   panel='<p class="arcade-secret-hint">'+(s.view==='audience'?'Участники восстанавливают последовательность на телефонах.':
    'Вспомните порядок символов. Нажимайте кнопки ниже; повторы допускаются.')+'</p>'+
    '<div class="arcade-secret-slots" style="--secret-cols:'+Math.min(5,code.length)+'" aria-label="Ваш код">'+Array.from({length:code.length},(_,i)=>
     '<span class="arcade-secret-slot'+(chosen[i]?' filled':'')+'">'+(chosen[i]&&s.view!=='audience'?secretGlyph(chosen[i]):i+1)+'</span>').join('')+'</div>';
   if(s.view!=='audience'&&!s.secretSubmitted)panel+='<div class="arcade-secret-choices" role="group" aria-label="Кнопки кода">'+
    template.palette.map(id=>'<button type="button" data-card-secret-choice="'+esc(id)+'" aria-label="Добавить символ '+esc(id)+'" '+(chosen.length>=code.length?'disabled':'')+'>'+secretGlyph(id)+'</button>').join('')+'</div>'+
    '<div class="arcade-secret-actions"><button type="button" data-card-secret-undo '+(!chosen.length?'disabled':'')+'>Удалить</button>'+
    '<button type="button" data-card-secret-submit '+(chosen.length!==code.length?'disabled':'')+'>Подтвердить</button></div>';
   if(s.secretSubmitted)panel+='<p class="arcade-secret-done">Демонстрационный ответ подтверждён.</p>';
  }else if(result){
   panel=s.secretSubmitted?'<p class="arcade-secret-done">В тесте: '+s.secretPoints+' / 10 · совпало '+s.secretExact+' из '+code.length+'</p>'+
    '<p class="arcade-secret-hint">Правильный код: '+code.map(secretGlyph).join(' ')+'</p>':
    '<p class="arcade-secret-hint">Ответ ещё не подтверждён. Вернитесь к этапу «Ввод кода», затем нажмите «Подтвердить».</p>';
  }
  return '<section class="card-play-arcade card-play-secret"><div class="arcade-shell arcade-player" data-arcade-root="sequence_memory">'+
   '<p class="card-play-overline">'+esc(template.name)+' · уровень '+Number(template.level||1)+' · '+code.length+' символов</p>'+
   '<div class="arcade-scene"><div class="arcade-secret-scene" data-secret-state="'+(preparing?'prepare':showing?'show':answering?'answer':'result')+'"'+(result&&s.secretSubmitted?' data-secret-confirmed':'')+' role="status" aria-live="off">'+
   '<span class="arcade-secret-eyebrow">'+label+'</span><span class="arcade-secret-symbol"'+(showing&&!preparing?' data-symbol-frame="'+(index+1)+'"':'')+'>'+glyph+'</span>'+
   '<span class="arcade-secret-progress">'+progress+'</span></div></div>'+
   '<div class="arcade-secret-panel">'+panel+'</div></div></section>';
 }

 function memoryHtml(s){
  const api=window.QwizArcade;
  const pairs=s.matched.length/2;
  return '<div class="arcade-memory-info">'+api.captainProgressMarkup(pairs,s.moves,pairs===6?'Все пары найдены':'Найдите все пары')+'</div>'+
   (s.view==='audience'?'<div class="captain-preview-audience-note">Локальный тест · прогресс капитана</div>':'<div class="card-play-memory arcade-memory-board">'+s.faces.map((symbol,i)=>api.captainTileMarkup(i,s.matched.includes(i)||s.faceUp.includes(i)?symbol:'',s.matched.includes(i),s.faceUp.includes(i),true)).join('')+'</div>');
 }

 function arcadeHtml(s,kind){
  const mode=s.card.settings.arcade_mode;
  const originalArt=window.QwizArcade?.previewArt?.(mode)||'';
  if(mode==='tug')return '<div class="card-play-arcade">'+
    '<div class="arcade-shell arcade-player card-play-arcade-shell" data-arcade-root="tug"><div class="arcade-scene">'+originalArt+
    '<button class="arcade-tap-btn arcade-tap-center" type="button" data-card-tap '+(s.view==='audience'?'disabled':'')+'>ЖМИ</button></div></div>'+
    '<div class="card-play-tap-art"><span>✦</span><strong>'+s.taps+'</strong><small>нажатий в тесте</small></div>'+
    '<p>Нажимайте сколько угодно раз. Это локальный счетчик одного игрока, не командный результат.</p></div>';
  if(mode==='captain')return '<section class="arcade-shell captain-preview '+(s.view==='audience'?'arcade-projection':'arcade-player')+'" data-arcade-root="captain"><header class="arcade-head"><div><span class="arcade-kicker">КВИЗ-ПРИЗ · КОМАНДНОЕ ИСПЫТАНИЕ</span><h2>Дуэль капитанов</h2></div><span class="arcade-countdown">'+Number(s.card.settings?.arcade_seconds||100)+' сек.</span></header><p class="arcade-lead">Открывайте по две плитки. Найдите 6 пар быстрее соперников.</p><div class="arcade-scene">'+originalArt+'</div>'+memoryHtml(s)+'</section>';
  const options=['A','B','C','D'];
  const captain=kind==='captain-vote',chosen=captain?s.captainVote:s.blitzVote;
  return '<div class="card-play-question"><div class="card-play-arcade-blitz-hero arcade-shell" data-arcade-root="blitz"><div class="arcade-scene">'+originalArt+'</div></div>'+
    '<div class="card-play-overline">'+(captain?'РЕШЕНИЕ КАПИТАНА':'ГОЛОС УЧАСТНИКА')+'</div>'+
    '<h3>'+(captain?'Итоговый ответ команды':'Выберите вариант')+'</h3>'+
    '<p class="card-play-note">A–D — тестовые варианты.</p>'+
    '<div class="card-play-answers">'+options.map((v,i)=>'<button type="button" data-card-vote="'+(captain?'captain':'player')+':'+i+'" class="card-play-answer'+(chosen===i?' is-picked':'')+'" aria-label="Выбрать '+v+'" aria-pressed="'+(chosen===i)+'" '+(s.view==='audience'?'disabled':'')+'><span class="card-play-letter">'+v+'</span></button>').join('')+'</div></div>';
 }
 function introHtml(s){
  const mode=s.card.settings?.arcade_mode,meta={russia_map:'Карта России',tug:'Тап-баттл',blitz:'Русская рулетка',captain:'Дуэль капитанов',sequence_memory:'Секретный код'};
  const title=s.card.title||'Новый этап';
  return '<div class="card-play-intro"><div class="card-play-orb" aria-hidden="true">'+icon(mode==='russia_map'?'flag':mode?'play':'sparkles')+'</div>'+
    '<span class="card-play-overline">КВИЗ-ПРИЗ · '+esc(mode&&meta[mode]||s.topic||'КВИЗ')+'</span><h3>'+esc(title)+'</h3>'+
    '<p>'+esc(mode==='russia_map'?'У каждого участника индивидуальные задания на карте.':s.card.type==='finale'?'Показываются финальные результаты игры.':isArcade(s)?'Командное испытание начинается с заставки.':'Стартовая анимация и объявление темы.')+'</p></div>';
 }
 function summaryHtml(s,kind){
  const mode=s.card.settings?.arcade_mode;
  if(kind==='bonus')return '<div class="card-play-intro"><h3>Командные усиления</h3><p>Победители выбирают бонус или помеху.</p>'+
    '<div class="card-play-kpis"><span>Фора +12</span><span>Командный рывок</span><span>Импульс +15%</span></div></div>';
  const label=kind==='arcade-result'?'Результат испытания':s.card.type==='finale'?'Финальный рейтинг':'Итоги этапа';
  return '<div class="card-play-intro"><div class="card-play-orb">'+icon('chart')+'</div><span class="card-play-overline">ТЕСТОВЫЙ ЭКРАН</span><h3>'+label+'</h3>'+
     (mode==='tug'?'<p>Личные нажатия в тесте: <strong>'+s.taps+'</strong>.</p>':mode==='captain'?'<p>Найдено пар: '+(s.matched.length/2)+' из 6.</p>':mode==='blitz'?'<p>Голос участника: '+(s.blitzVote==null?'не выбран':String.fromCharCode(65+s.blitzVote))+'. Капитан: '+(s.captainVote==null?'не выбрал':String.fromCharCode(65+s.captainVote))+'.</p>':'<p>Рейтинг команд и личная статистика рассчитываются сервером только в настоящей игре. Здесь они не подменяются выдуманными цифрами.</p>')+
     '</div>';
 }
 function genericHtml(s){
  return '<div class="card-play-intro"><span class="card-play-overline">РАУНД</span><h3>'+esc(s.card.title||'Карточка')+'</h3><p>'+esc(
   s.card.type==='break'?'Музыкальная пауза: преподаватель продолжает игру вручную.':
   ['bonus','duel'].includes(s.card.type)?'У этой карточки не выбрана действующая мини-игра. Выберите её в настройках перед запуском.':
   ['team_stats','player_stats'].includes(s.card.type)?'Устаревший тип статистики, отдельный раунд больше не используется.':'Элемент игровой программы')+'</p></div>';
 }
 function scene(s,step){
  if(step.kind.startsWith('roulette-')){const stage=step.kind.slice(9),done=stage==='result';return window.QwizArcade.rouletteMarkup({stage,blocked_count:s.rouletteBlocked.length,blocked_slots:done?s.rouletteBlocked:null,accepted:s.roulettePick?1:0,eligible_count:1,survived:done&&s.roulettePick&&!s.rouletteBlocked.includes(s.roulettePick)?1:0,eliminated:done&&s.roulettePick&&s.rouletteBlocked.includes(s.roulettePick)?1:0,can_pick:s.view!=='audience',my_pick:s.roulettePick,my_result:!s.roulettePick?'no_pick':s.rouletteBlocked.includes(s.roulettePick)?'eliminated':'survived'},s.view==='audience'?'screen':'player',stage==='intro'?10:stage==='betting'?Number(s.card.settings.arcade_seconds||60):6);}
  switch(step.kind){
   case 'question':return questionHtml(s,step,false);
   case 'answer':return questionHtml(s,step,true);
   case 'geo-question':return mapHtml(s,step,false);
   case 'geo-answer':return mapHtml(s,step,true);
   case 'arcade':case 'vote':case 'captain-vote':return arcadeHtml(s,step.kind);
   case 'secret-show':case 'secret-answer':case 'secret-result':return secretHtml(s,step.kind);
   case 'arcade-result':case 'summary':case 'bonus':return summaryHtml(s,step.kind);
   case 'generic':return genericHtml(s);
   default:return introHtml(s);
  }
 }
// Use the real student page with a local room snapshot, not another template.
 function studentScene(s,step){
  const c=s.card;
  const isGeo=step.kind==='geo-question'||step.kind==='geo-answer';
  const isQuestion=step.kind==='question'||step.kind==='answer';
  const noiseStep=step.kind.startsWith('noise-');
  const arcadeStep=step.kind.startsWith('roulette-')||['arcade','arcade-result','bonus','secret-show','secret-answer','secret-result','vote','captain-vote'].includes(step.kind);
  if(!isGeo&&!isQuestion&&!arcadeStep&&!noiseStep&&!['intro','summary','generic'].includes(step.kind))return null;
  if(step.kind.startsWith('secret-')&&!s.secretCode?.length)return null;
  const i=step.i??0,raw=isQuestion?s.questions[i]:null,g=isGeo?s.geoQuestions[i]:null;
  if(isQuestion&&!raw||isGeo&&!g)return null;
  const teams=[{id:'preview-a',name:'Тестовая команда А',score:120,players:2,members:2},{id:'preview-b',name:'Тестовая команда Б',score:80,players:2,members:2}];
  const players=[{id:'preview-player',nickname:'Тестовый участник',score:30,correct:3,position:1},{id:'preview-peer',nickname:'Второй участник',score:20,correct:2,position:2}];
  const final=c.type==='finale';
  const phase=final?'finished':step.kind==='question'?'question':step.kind==='answer'?'result':'intermission';
  const activity={...c,type:isGeo?'round':step.kind==='summary'?'round_stats':step.kind==='intro'&&c.type!=='intro'?'card_intro':c.type};
  if(c.type==='round'&&!c.settings?.arcade_mode&&s.topic)activity.topic_name=s.topic;
  if(step.kind==='summary'&&!final)activity.settings={}; // The live renderer checks active mini-games first.
  const solution=raw?.solution||{};
  const order=raw?displayed(raw,s):[];
  const indices=raw?answerKeys(raw).map(index=>order.indexOf(index)).filter(index=>index>=0):[];
  const q=raw?{...raw,kind:raw.kind||'single',options:order.map(index=>raw.options[index]),
   flag_assembly:raw.flag_assembly||solution.flag_assembly,flag_memory:raw.flag_memory||solution.flag_memory,
   flag_visual:raw.flag_visual||solution.flag_visual,match_choices:raw.match_choices||solution.match_choices,
   illustration_url:raw.illustration_url||solution.illustration_url,media_url:raw.media_url||solution.media_url,
   memory_until:raw.flag_memory||solution.flag_memory?new Date(Date.now()+5000).toISOString():undefined,
   solution:phase==='result'?{...solution,correct_indices:indices}:undefined,correct:phase==='result'?(indices[0]??null):null}:null;
  const state={room_id:s.previewId,code:'DEADC0DE',title:s.topic||'Тестовая игра',phase,index:i,
   total:Math.max(1,s.questions.length,s.geoQuestions.length),activity,question:q,
   eligible:true,has_answer:false,me:{id:players[0].id,team_id:teams[0].id},teams,
   public_stats:{teams,players},round_results:!final&&step.kind==='summary'?{teams,players}:null,
   ends_at:new Date(Date.now()+1000*(step.kind==='intro'?(c.settings?.arcade_mode?10:Math.max(4,Number(c.seconds)||8)):Math.max(10,Number(c.settings?.question_seconds)||30))).toISOString()};
  if(phase==='result'&&q){
   const first=q.options[q.correct];
   const answerText=typeof first==='string'?first:first?.label||first?.text;
   state.answer={text:typeof solution.answer==='string'?solution.answer:!['multi','match','order','sequence','poll','hotspot'].includes(q.kind)?answerText:undefined,correct_indices:indices,
    image_url:solution.image_url||first?.image_url,hotspot:solution.hotspot,sources:solution.source_urls,explanation:raw.explanation};
  }
  const revealing=step.kind==='geo-answer';
  const geo=g?{active:!revealing,open:!revealing,finished:revealing,index:i,total:s.geoQuestions.length,
   remaining:30,score:0,correct:{id:g.correctId,text:g.correctText},question:g.playerQuestion,
   timed_out:revealing,last_answer:revealing?{correct:false,correct_region_id:g.correctId,correct_text:g.correctText}:null}:null;
  let rpc=arcadeStep?arcadePreviewRpc(s,step,teams):null;
  if(noiseStep){
   state.activity.settings={...state.activity.settings,noise_preview:true};
   const mode=c.settings?.noise_mode==='devices'?'devices':'hall';
   const seconds=Math.max(5,Math.min(120,Number(c.settings?.arcade_seconds)||20));
   const now=Date.now(),schedule=QwizNoiseScore.timeline(0,mode,teams.map(t=>t.id),seconds);
   const elapsed=({ 'noise-rules':0,'noise-permission':schedule.permission,'noise-calibration':schedule.calibration,'noise-measure':schedule.measurement+1000,'noise-settle':schedule.settle+500,'noise-results':schedule.results+500 })[step.kind]??1500;
   const start=new Date(now-elapsed).toISOString();
   rpc=async name=>name==='qwiz_noise_snapshot'?{error:null,data:{
    attempt:s.previewId,start,now:new Date(now).toISOString(),mode,seconds,teams:teams.map(({id,name})=>({id,name})),
    rating:step.kind==='noise-results'?teams.map(({id,name},i)=>({id,name,score:i?80:92,valid:mode==='hall'?1:2,total:mode==='hall'?1:2})):null,
   }}:{data:null,error:{message:'Предпросмотр не включает микрофон и не отправляет замеры'}};
  }
  if(isGeo)state.activity.settings={...state.activity.settings,arcade_mode:'russia_map'};
  return {state,geo,geometry:isGeo?s.mapRegions:null,expected:Array.isArray(solution.order)?solution.order:solution.flag_assembly?raw.options:null,rpc};
 }
 // The production mini-game renderer receives a local, isolated RPC transport.
 // Test data never leaves this dialog; no authenticated Supabase client is used.
 function arcadePreviewRpc(s,step,teams){
  const mode=s.card.settings?.arcade_mode,kind=step.kind;
  const stageIndex=s.step, key=s.draw+':'+stageIndex;
  if(s.arcadeStageKey!==key){s.arcadeStageKey=key;s.arcadeStarted=Date.now();}
  const started=s.arcadeStarted, duration=kind==='roulette-intro'?10:kind==='roulette-result'?6:kind==='bonus'?30:Math.max(10,Number(s.card.settings?.arcade_seconds)||60);
  const ends=new Date(started+duration*1000).toISOString();
  const running=!['arcade-result','bonus','secret-result','roulette-result'].includes(kind);
  const secret=()=>{
   const code=s.secretCode||[], elapsed=Date.now()-(s.secretShowStart||Date.now());
   const index=Math.min(code.length-1,Math.max(0,Math.floor((elapsed-SECRET_PREPARE_MS)/(SECRET_DISPLAY_MS/Math.max(1,code.length)))));
   const phase=kind==='secret-show'?(elapsed<SECRET_PREPARE_MS?'prepare':'show'):kind==='secret-answer'?'answer':'result';
   return {phase,template:s.secretTemplate?.name,level:s.secretTemplate?.level||1,length:code.length,choices:s.secretTemplate?.palette||[],index:index+1,symbol:code[index],started_at:new Date(s.secretShowStart||started).toISOString(),ready_ms:SECRET_PREPARE_MS,submitted:s.secretSubmitted,answer_count:s.secretSubmitted?1:0,my_points:s.secretPoints,my_exact:s.secretExact,solution:phase==='result'?code:undefined};
  };
  return async(name,args={},audience=false)=>{
   if(session!==s||s.step!==stageIndex)return {data:null,error:{message:'Предпросмотр закрыт или этап изменён'}};
   const snapshot=()=>{
    const roulette=kind.startsWith('roulette-'),stage=roulette?kind.slice(9):null,done=stage==='result';
    const points=mode==='tug'?s.taps:mode==='captain'?s.matched.length/2:s.secretPoints||0;
    const ranked=teams.map((t,i)=>({...t,points:i?0:points,taps:i?0:s.taps,place:i+1}));
    const extra=mode==='captain'?{captain:!audience,pairs:s.matched.length/2,moves:s.moves,completed_ms:s.matched.length===12?Math.max(1,Date.now()-started):null,tiles:audience?[]:s.faces.map((icon,index)=>({index,icon:s.matched.includes(index)||s.faceUp.includes(index)?icon:null,matched:s.matched.includes(index),open:s.faceUp.includes(index)})),players:ranked.map((t,i)=>({team_id:t.id,pairs:i?0:s.matched.length/2,moves:i?0:s.moves}))}:{};
    const vote=kind==='bonus'?{open:true,can_vote:!audience&&!s.previewBoostChoice,stage:s.previewStrategy?'option':'strategy',strategy:s.previewStrategy||null,winner_team:teams[0].id,target_name:teams[1].name,team_members:2,counts:s.previewBoostChoice?{[s.previewBoostChoice]:1}:{},my_choice:s.previewBoostChoice||null,vote_ends_at:ends,full_vote_ends_at:ends}:null;
    return {mode,running,card_position:s.sequenceIndex+1,started_at:new Date(started).toISOString(),ends_at:ends,server_now:new Date().toISOString(),teams:ranked,mine:{team_id:teams[0].id,player_id:'preview-player',captain:!audience,credits:0,achievements:[]},awards:[],extra,vote,
     secret_code:mode==='sequence_memory'?secret():null,
     roulette:roulette?{stage,blocked_count:s.rouletteBlocked.length,blocked_slots:done?s.rouletteBlocked:null,accepted:s.roulettePick?1:0,eligible_count:1,survived:done&&s.roulettePick&&!s.rouletteBlocked.includes(s.roulettePick)?1:0,eliminated:done&&s.roulettePick&&s.rouletteBlocked.includes(s.roulettePick)?1:0,can_pick:!audience,my_pick:audience?null:s.roulettePick,my_result:!s.roulettePick?'no_pick':s.rouletteBlocked.includes(s.roulettePick)?'eliminated':'survived'}:null};
   };
   const ok=data=>({data,error:null});
   if(name==='qwiz_party_arcade_read'||name==='qwiz_party_arcade')return ok(snapshot());
   if(name==='qwiz_secret_code_state')return ok(secret());
   if(audience)return {data:null,error:{message:'Общий экран только для просмотра'}};
   if(name==='qwiz_roulette_pick'){s.roulettePick=Number(args.p_slot);return ok({ok:true});}
   if(name==='qwiz_arcade_tap_once'){s.previewBatches??=new Set();if(!s.previewBatches.has(args.p_batch)){s.previewBatches.add(args.p_batch);s.taps+=Number(args.p_count)||0;}return ok({ok:true});}
   if(name==='qwiz_arcade_play'&&args.p_action==='flip'){
    const i=Number(args.p_tile);if(!Number.isInteger(i)||i<0||i>=12||s.matched.includes(i)||s.faceUp.includes(i))return ok({ok:false});
    if(!s.faceUp.length){s.faceUp=[i];return ok({ok:true,icon:s.faces[i]});}
    const first=s.faceUp[0],match=s.faces[first]===s.faces[i];s.moves++;s.faceUp=[];
    if(match)s.matched.push(first,i);
    return ok({ok:true,icon:s.faces[i],first_icon:s.faces[first],match,hide_ms:640,completed:s.matched.length===12});
   }
   if(name==='qwiz_secret_code_submit'){
    s.secretAnswer=Array.isArray(args.p_answer)?args.p_answer.slice():[];s.secretExact=s.secretAnswer.filter((id,i)=>id===s.secretCode[i]).length;
    s.secretPoints=s.secretExact===s.secretCode.length?10:s.secretExact===s.secretCode.length-1?6:s.secretExact>=Math.ceil(s.secretCode.length/2)?3:0;
    s.secretSubmitted=true;
    setTimeout(()=>{if(session===s&&s.step===stageIndex)goToStep(s,3)},100);
    return ok({ok:true});
   }
   if(name==='qwiz_vote_boost'){const choice=args.p_choice;if(['support','sabotage'].includes(choice)){s.previewStrategy=choice;s.previewBoostChoice=null;}else s.previewBoostChoice=choice;return ok({ok:true});}
   return {data:null,error:{message:'Действие недоступно в локальном тесте'}};
  };
 }
 function paintDevice(s,current){
  const audience=s.view==='audience';
  const student=el('cardStudentFrame'),projector=el('cardAudienceFrame'),screen=el('cardPlayScreen');
  const data=studentScene(s,current);
  const frame=audience?projector:student;
  student.hidden=audience||!data;projector.hidden=!audience||!data;screen.hidden=!!data;
  if(!data){for(const [f,m] of [[student,'QwizStudentPreview'],[projector,'QwizAudiencePreview']]){f.contentWindow?.[m]?.clear();delete f.dataset.scene;}return false;}
  const method=audience?'QwizAudiencePreview':'QwizStudentPreview';
  const key=[s.previewId,s.draw,current.kind,current.i??''].join('/');
  const other=audience?student:projector;
  if(other.dataset.scene&&other.dataset.scene!==key){other.contentWindow?.[audience?'QwizStudentPreview':'QwizAudiencePreview']?.clear();delete other.dataset.scene;}
  function show(){
   if(session!==s||frame.hidden||frame.dataset.scene===key)return;
   const api=frame.contentWindow?.[method];if(!api)return;
   if(audience){
    const snapshot=data.state;
    api.show({...snapshot,players:snapshot.public_stats.players,
     answer:snapshot.answer?{...snapshot.answer,indices:snapshot.answer.correct_indices,explanation:snapshot.question?.explanation}:null},data.rpc);
   }else api.show(data.state,data.geo,data.geometry,data.expected,data.rpc);
   frame.dataset.scene=key;
   // A local renderer is allowed to retain responses while the device changes.
   screen.replaceChildren();
  }
  frame.onload=show;
  if(!frame.getAttribute('src')){
   const url=new URL(audience?'./presenter.html':'./index.html',location.href);
   url.searchParams.set('card-preview','1');
   if(previewRelease)url.searchParams.set('v',previewRelease);
   frame.src=url.href;
  }else show();
  return true;
 }
 function paint(){
  const s=session;if(!s)return;
  const dialog=el('cardPlayDialog');if(!dialog?.open)return;
  const steps=stages(s);s.step=cap(s.step,0,steps.length-1);
  if(s.step===1&&steps[1]?.kind==='secret-show'&&s.secretShowStart&&s.secretCode?.length&&
     Date.now()-s.secretShowStart>=SECRET_PREPARE_MS+SECRET_DISPLAY_MS){s.step=2;}
  clearTimeout(s.secretTimer);s.secretTimer=null;
  const current=steps[s.step];
  dialog.toggleAttribute('data-standard-preview',true);
  if(current.kind==='secret-show'&&s.secretCode?.length){
   s.secretShowStart ||= Date.now();
   s.secretTimer=setTimeout(()=>{if(session===s&&s.step===1)paint()},Math.max(1,s.secretShowStart+SECRET_PREPARE_MS+SECRET_DISPLAY_MS-Date.now()));
  }
  const visibleStep=s.step+':'+s.view;
  const changed=s.visibleStep!==visibleStep;s.visibleStep=visibleStep;
  const hasCards=(s.sequence?.length||0)>1,hasStages=steps.length>1;
  el('cardPlayNavigation').hidden=!hasCards&&!hasStages;
  el('cardPlaySequence').hidden=!hasCards;
  el('cardPlayStageNavigation').hidden=!hasStages;
  if(hasCards){
   el('cardPlaySequenceCount').textContent='Карточка '+(s.sequenceIndex+1)+' / '+s.sequence.length;
   el('cardPlayPreviousCard').disabled=s.sequenceIndex===0;
   el('cardPlayNextCard').disabled=s.sequenceIndex===s.sequence.length-1;
  }
  el('cardPlayTitle').textContent=s.card.title||'Проверка карточки';
  el('cardPlayMeta').textContent=s.topic||'Конструктор';
  el('cardPlaySafety').textContent=s.loading?'Загружаем данные для локальной проверки…':s.error?
   'Данные частично недоступны: '+s.error:s.card.settings?.arcade_mode==='sequence_memory'?
   'Локальная демонстрация · код создаётся только для теста · без комнаты, сервера и начисления баллов':
   'Тест без комнаты и начисления баллов · переходы вручную';
  el('cardPlaySafety').classList.toggle('is-error',!!s.error);
  const picker=el('cardPlaySteps');
  const options=steps.map((step,i)=>'<option value="'+i+'">'+esc(step.label)+'</option>').join('');
  if(picker.previewOptions!==options){picker.innerHTML=options;picker.previewOptions=options;}
  picker.value=String(s.step);
  el('cardPlayStageCount').textContent='Этап '+(s.step+1)+' / '+steps.length;
  const first=s.step===0,last=s.step===steps.length-1;
  for(const [id,enabled,cross,label] of [
   ['cardPlayPrev',!first||!!s.sequence?.[s.sequenceIndex-1],first&&!!s.sequence?.[s.sequenceIndex-1],'Предыдущий этап'],
   ['cardPlayNext',!last||!!s.sequence?.[s.sequenceIndex+1],last&&!!s.sequence?.[s.sequenceIndex+1],'Следующий этап']
  ]){
   const button=el(id),hint=cross?(id==='cardPlayPrev'?'К предыдущей карточке · последний этап':'К следующей карточке · первый этап'):label;
   button.disabled=!enabled;
   if(cross)button.dataset.cardBoundary='';else delete button.dataset.cardBoundary;
   button.setAttribute('aria-label',hint);button.title=hint;
  }
  for(const b of dialog.querySelectorAll('[data-card-view]'))b.setAttribute('aria-pressed',String(b.dataset.cardView===s.view));
  el('cardPlayScreen').classList.toggle('is-audience',s.view==='audience');
  el('cardPlayScreen').classList.toggle('is-player',s.view!=='audience');
  el('cardPlayScreen').dataset.step=current.kind;
  el('cardPlayScreen').dataset.mechanic=s.card.settings?.arcade_mode||'';
  const [w,h,label]=devices[s.view]||devices.player;
  el('cardPreviewFit').parentElement.dataset.device=s.view;
  el('cardPreviewCaption').textContent=label+' · '+w+' × '+h;
  fitDevice();
  if(!paintDevice(s,current)){
   el('cardPlayScreen').innerHTML='<div class="card-play-intro" role="status"><h3>'+esc(s.loading?'Загрузка игрового экрана':s.error?'Данные недоступны':'Нет данных для игрового экрана')+'</h3><p>'+esc(s.error||'Предпросмотр использует только настоящий игровой интерфейс.')+'</p></div>';
  }
  if(changed)el('cardPlayScreen').scrollTop=0;

 }
 function close(){
  if(session)clearTimeout(session.secretTimer);
  ++seq;session=null;
  for(const [id,method] of [['cardStudentFrame','QwizStudentPreview'],['cardAudienceFrame','QwizAudiencePreview']]){
   const frame=el(id);frame.hidden=true;delete frame.dataset.scene;frame.contentWindow?.[method]?.clear();
  }
  const dialog=el('cardPlayDialog');if(dialog?.open)dialog.close();
  if(el('cardPlayScreen'))el('cardPlayScreen').replaceChildren();
 }
 async function open({card,topic,loadQuestions,loadMap,loadCatalog,sequence,sequenceIndex=0,view="player",previewCache=new Map(),edge=0}){
  const dialog=el('cardPlayDialog');if(!dialog)return;
  if(session)clearTimeout(session.secretTimer);
  const token=++seq;
  session={previewId:'card-preview-'+token,card:JSON.parse(JSON.stringify(card)),topic:String(topic||''),view,sequence,sequenceIndex,previewCache,step:0,questions:[],geoQuestions:[],mapRegions:[],optionOrder:new WeakMap(),loading:false,error:''};
  resetRound();
  const s=session;
  const mode=s.card.settings?.arcade_mode;
  const needsData=mode==='sequence_memory'||(s.card.type==='round'&&(!mode||mode==='russia_map'));
  const cached=previewCache.get(sequenceIndex);
  if(cached)Object.assign(s,cached);
  s.loading=needsData&&!cached;
  if(!dialog.open)dialog.showModal();
  if(edge&&!s.loading)s.step=edgeStep(s,edge);
  paint();
  if(!s.loading)return;
  const queued=dataQueue.then(async()=>{
  if(token!==seq||session!==s)return;
  try{
   if(mode==='sequence_memory'){
    // Only the public 30-template catalogue is read; never a real game session.
    const response=await fetch(new URL('./memory-challenges.plan.json',location.href),{cache:'force-cache'});
    if(!response.ok)throw Error('Не удалось загрузить каталог «Секретного кода».');
    const plan=await response.json();
    const items=(plan.levels||[]).flatMap(level=>level.items||[]);
    if(items.length!==30)throw Error('В каталоге должно быть 30 испытаний.');
    const requested=Number(s.card.settings?.secret_challenge)||0;
    const chosen=requested>=1&&requested<=30?items[requested-1]:items[Math.floor(Math.random()*items.length)];
    if(!chosen)throw Error('Выбранное испытание недоступно.');
    if(token!==seq||session!==s)return;
    s.secretTemplate=chosen;s.secretCode=buildSecretCode(chosen);
   }else if(mode==='russia_map'){
    // Read the catalogue and geometry in order, only when this card needs them.
    // All eight question modes are generated from the verified catalog and real SVG paths.
    const catalog=await loadCatalog();
    if(token!==seq||session!==s)return;
    const mapRegions=await loadMap();
    if(token!==seq||session!==s)return;
    s.mapRegions=mapRegions;
    s.geoQuestions=window.QwizCardGeoPreview.build({card:s.card,catalog,geometry:mapRegions});
   }else{
    const questions=await loadQuestions(s.card,()=>token===seq&&session===s);
    if(token!==seq||session!==s)return;
    s.questions=(Array.isArray(questions)?questions:[]).map(q=>({...q,options:Array.isArray(q.options)?q.options:[]}));
    if(!s.questions.length)s.error='Для выбранной темы и механик вопросы не найдены. Сначала добавьте или опубликуйте вопросы.';
   }
   if(!s.error)previewCache.set(sequenceIndex,{questions:s.questions,geoQuestions:s.geoQuestions,
    mapRegions:s.mapRegions,optionOrder:s.optionOrder,secretTemplate:s.secretTemplate,secretCode:s.secretCode});
  }catch(e){s.error=e?.message||'Не удалось получить вопросы'}
  finally{if(token===seq&&session===s){
   s.loading=false;
   if(edge&&s.step===0)s.step=edgeStep(s,edge);
   paint();
  }}
  });
  dataQueue=queued.catch(()=>{});
  return queued;
 }
 function goToStep(s,step){
  if(step!==s.step&&stages(s)[step]?.kind==='secret-show')s.secretShowStart=0;
  s.step=step;paint();
 }
 function edgeStep(s,edge){
  const steps=stages(s);
  if(Math.abs(edge)===2){
   const questions=steps.map((step,i)=>['question','geo-question'].includes(step.kind)?i:-1).filter(i=>i>=0);
   if(questions.length)return questions[edge<0?questions.length-1:0];
  }
  return edge<0?steps.length-1:0;
 }
 function changeCard(s,direction,edge=0){
  const sequenceIndex=s.sequenceIndex+direction,entry=s.sequence?.[sequenceIndex];
  if(entry)void open({...entry,sequence:s.sequence,sequenceIndex,view:s.view,previewCache:s.previewCache,edge});
 }
 function changeStage(s,direction,wheel=false){
  if(s.loading)return;
  const next=s.step+direction;
  if(next>=0&&next<stages(s).length)goToStep(s,next);
  else changeCard(s,direction,wheel?2*direction:direction);
 }
 function init(){
  const dialog=el('cardPlayDialog');if(!dialog)return;
  if(typeof ResizeObserver==='function')new ResizeObserver(fitDevice).observe(el('cardPreviewFit'));
  else window.addEventListener('resize',fitDevice);
  dialog.addEventListener('close',()=>{if(!dialog.open)close()});
  for(const [id,advance] of [
   ['cardPlaySequence',(s,d)=>changeCard(s,d,2*d)],
   ['cardPlayStageNavigation',(s,d)=>changeStage(s,d,true)]
  ]){
   let last=-Infinity,delta=0;
   el(id).addEventListener('wheel',e=>{
    if(!session||e.ctrlKey||!e.deltaY||Math.abs(e.deltaX)>Math.abs(e.deltaY))return;
    e.preventDefault();
    if(Math.sign(delta)!==Math.sign(e.deltaY))delta=0;
    delta+=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?100:1);
    if(Math.abs(delta)<24||e.timeStamp-last<170)return;
    const direction=Math.sign(delta);
    delta=0;last=e.timeStamp;advance(session,direction);
   },{passive:false});
   el(id).addEventListener('pointerleave',()=>{delta=0});
  }
  el('cardPlaySteps').onchange=e=>{if(session)goToStep(session,Number(e.target.value))};
  dialog.addEventListener('click',e=>{
   if(e.target===dialog){close();return}
   const button=e.target.closest('button');
   if(!button||!session)return;
   const s=session;
   if(s.sequence&&['cardPlayPreviousCard','cardPlayNextCard'].includes(button.id)){
    changeCard(s,button.id==='cardPlayNextCard'?1:-1);
    return;
   }
   if(button.matches('[data-card-close]')){close();return}
   if(button.id==='cardPlayPrev'){
    changeStage(s,-1);
    return;
   }
   if(button.id==='cardPlayNext'){
    changeStage(s,1);
    return;
   }
   if(button.hasAttribute('data-card-view')){s.view=button.dataset.cardView;paint();return}
   if(button.hasAttribute('data-card-restart')){s.step=0;resetRound();paint();return}
   if(button.hasAttribute('data-card-pick')){
    const [idx,orig]=button.dataset.cardPick.split(':').map(Number);
    const selected=s.picks.get(idx)||new Set(),multiple=Array.isArray(s.questions[idx]?.solution?.correct_indices);
    if(!multiple)selected.clear();
    if(multiple&&selected.has(orig))selected.delete(orig);else selected.add(orig);
    s.picks.set(idx,selected);paint();return;
   }
   if(button.hasAttribute('data-card-region')){
    const svg=button.closest('svg');if(svg)return; // region SVG paths are handled below
   }
   if(button.hasAttribute('data-card-geo-choice')){
    const pair=button.dataset.cardGeoChoice.split(':');s.geoPicks.set(Number(pair[0]),pair.slice(1).join(':'));paint();return;
   }
   if(button.hasAttribute('data-card-confirm')){s.step=Math.min(s.step+1,stages(s).length-1);paint();return}
   if(s.card.settings?.arcade_mode==='sequence_memory'&&s.view!=='audience'&&stages(s)[s.step]?.kind==='secret-answer'&&!s.secretSubmitted){
    if(button.hasAttribute('data-card-secret-choice')&&s.secretAnswer.length<s.secretCode.length){
     const choice=button.dataset.cardSecretChoice;
     if(s.secretTemplate.palette.includes(choice)){s.secretAnswer.push(choice);paint()}
     return;
    }
    if(button.hasAttribute('data-card-secret-undo')){s.secretAnswer.pop();paint();return}
    if(button.hasAttribute('data-card-secret-submit')&&s.secretAnswer.length===s.secretCode.length){
     s.secretExact=s.secretAnswer.filter((id,i)=>id===s.secretCode[i]).length;
     s.secretPoints=s.secretExact===s.secretCode.length?10:s.secretExact===s.secretCode.length-1?6:
      s.secretExact>=Math.ceil(s.secretCode.length/2)?3:0;
     s.secretSubmitted=true;s.step=3;paint();return;
    }
   }
   if(button.hasAttribute('data-card-tap')){if(s.view==='audience')return;s.taps+=1;const count=el('cardPlayScreen')?.querySelector('.card-play-tap-art strong');if(count)count.textContent=String(s.taps);return}
   if(button.hasAttribute('data-roulette-pick')){if(s.view!=='audience'){s.roulettePick=Number(button.dataset.roulettePick);paint();}return;}
   if(button.hasAttribute('data-card-vote')){const [kind,num]=button.dataset.cardVote.split(':');if(kind==='captain')s.captainVote=Number(num);else s.blitzVote=Number(num);paint();return}
   if(button.hasAttribute('data-card-flip')){
    if(s.view==='audience')return;
    const index=Number(button.dataset.cardFlip);
    if(s.matched.includes(index)||s.faceUp.includes(index))return;
    if(s.faceUp.length===2)s.faceUp=[];
    s.faceUp.push(index);
    if(s.faceUp.length===2){s.moves++;if(s.faces[s.faceUp[0]]===s.faces[s.faceUp[1]]){s.matched.push(...s.faceUp);s.faceUp=[]}}
    paint();
   }
  });
  dialog.addEventListener('click',e=>{
   const path=e.target.closest('[data-card-region]');if(!path||!session||session.view==='audience')return;
   const current=stages(session)[session.step];if(current?.kind!=='geo-question'||session.geoQuestions[current.i]?.mode!=='locate')return;
   session.mapPicks.set(current.i,path.dataset.cardRegion);paint();
  });
  dialog.addEventListener('keydown',e=>{
   const path=e.target.closest('[data-card-region]');
   if(path&&(e.key==='Enter'||e.key===' ')){e.preventDefault();path.dispatchEvent(new MouseEvent('click',{bubbles:true}))}
  });
 }
 document.addEventListener('DOMContentLoaded',init);
 return Object.freeze({open,close});
})();