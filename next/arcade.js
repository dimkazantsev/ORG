'use strict';
/* КВИЗ-ПРИЗ: synchronised team arcade. Client shows state; Postgres owns scores, boosts and achievements. */
window.QwizArcade=(()=>{
 const META={
  blitz:{title:'Блиц-консенсус',desc:'Сначала голосует каждый участник. Затем капитан видит мнения команды и выбирает окончательный ответ.',cta:'ГОЛОСОВАТЬ'},
  tug:{title:'Тап-баттл',desc:'Все участники нажимают кнопку одновременно. Итоги появятся после завершения. Если преподаватель включил учёт размера команд, результат сравнивается с поправкой на состав.',cta:'ЖМИ'},
  captain:{title:'Дуэль капитанов',desc:'Открывайте по две плитки и собирайте пары. Быстрее всех!',cta:'ОТКРЫТЬ ПЛИТКУ'},
   sequence_memory:{title:'Секретный код',desc:'Запомните последовательность символов и воспроизведите весь порядок. Каждый участник играет за свою команду.',cta:'ПОДТВЕРДИТЬ'}
 };
 const COLORS=['#9470e2','#b58add','#e6a95d','#76ad83','#ea7f9b','#a78be5','#bb86c8'];
 const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const BOOSTS=[['headstart','Фора +12','+12 очков вашей команде'],['teamwork','Командный рывок','+3 за каждого участника, до 24'],['momentum','Импульс','+15% к текущим очкам, до 30']];
 const HINDRANCES=[['time_fog','Туман времени','−25% времени на следующие 3 вопроса'],['blind_zone','Слепая зона','Только 2 случайных варианта в следующих 3 подходящих вопросах'],['resource_intercept','Перехват ресурсов','10% очков соперника (до 10) переходят победителю']];
 const STRATEGIES=[['support','Зелёный маршрут','Усиление собственной команды'],['sabotage','Красный манёвр','Ограничение для главного соперника']];
 const ALL_VOTES=[...BOOSTS,...HINDRANCES,...STRATEGIES];
 // Clear vector identity: green shield helps our team, red target hinders a rival.
 function strategyIcon(id){
  if(id!=='support'&&id!=='sabotage')return '';
  const inner=id==='support'
   ?'<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'
   :'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>';
  return '<span class="arcade-strategy-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+inner+'</svg></span>';
 }

  const ui={player:null,screen:null,host:null};let wallet={code:null,client:null,roomId:null,lastFetch:0,busy:false,view:null};
 const isArcade=a=>!!META[a?.settings?.arcade_mode];
 function modeTitle(mode){return META[mode]?.title||'Командная игра'}
 const currentTime=tr=>Date.now()+(tr.offset||0);
 const setText=(node,value)=>{const text=String(value);if(node&&node.textContent!==text)node.textContent=text;};
 // Avoid ambiguous operator precedence: timestamps are always milliseconds.
 const left=(end,tr)=>Math.max(0,Math.ceil(((Date.parse(end)||0)-currentTime(tr))/1000));
 function art(mode){
  // A real CSS-3D stage (multiple independently transformed depth planes),
  // rather than a flat emoji or an image with a perspective filter.
  const ground='<span class="arcade-3d-horizon" aria-hidden="true"></span><span class="arcade-3d-shadow" aria-hidden="true"></span>';
  if(mode==='rocket')return '<div class="arcade-runner-world" role="img" aria-label="Пиксельный динозавр перепрыгивает кактусы"><div class="arcade-runner-sky"><i></i><i></i><i></i></div>'+
    '<div class="arcade-runner-character" data-runner-character><svg class="dino-pixel" viewBox="0 0 96 100" aria-hidden="true" shape-rendering="crispEdges">'+
    '<path d="M50 7H78V13H84V34H76V42H61V48H55V59H49V68H43V73H33V68H25V60H19V52H12V42H18V47H24V53H34V38H40V22H50Z" fill="#353544"/>'+
    '<path d="M64 18H71V25H64Z" fill="#faf9ff"/><path d="M66 19H70V23H66Z" fill="#282739"/>'+
    '<path d="M63 34H81V39H63Z" fill="#faf9ff"/><path d="M55 52H64V56H59V65H55Z" fill="#353544"/>'+
    '<g class="dino-leg-a" fill="#353544"><path d="M38 67H47V83H52V89H33V84H38Z"/></g>'+
    '<g class="dino-leg-b" fill="#353544"><path d="M52 65H61V82H67V89H49V84H52Z"/></g></svg></div>'+
    '<div class="arcade-runner-obstacle" data-runner-obstacle><svg viewBox="0 0 52 86" class="dino-cactus" shape-rendering="crispEdges" aria-hidden="true"><path d="M20 6H31V78H20Z M9 25H18V51H9Z M9 45H26V54H9Z M33 34H43V60H33Z M26 51H43V61H26Z M16 77H36V84H16Z" fill="#4c806c"/></svg></div><div class="arcade-runner-floor"></div><span class="arcade-runner-score" aria-hidden="true">ДИНО · ЗАБЕГ</span></div>';
  if(mode==='tug')return '<div class="arcade-tap-stage" aria-hidden="true"><div class="arcade-tap-glow"></div><span class="arcade-tap-sparks">✧　✦　✧</span></div>';
  if(mode==='sequence_memory')return '<div class="arcade-secret-scene" data-secret-stage role="status" aria-live="off"><span class="arcade-secret-eyebrow" data-secret-phase>ПОДГОТОВКА КОДА</span><span class="arcade-secret-symbol" data-secret-symbol>✦</span><span class="arcade-secret-progress" data-secret-progress>Синхронизация времени</span></div>';
  if(mode==='captain')return '<div class="arcade-memory-hero captain-hero" aria-hidden="true"><div class="captain-hero-grid"><span class="captain-hero-card"><i>◇</i></span><span class="captain-hero-card is-pair"><i>✦</i></span><span class="captain-hero-card is-pair"><i>✦</i></span><span class="captain-hero-card"><i>○</i></span></div><span class="captain-hero-label">12 ПЛИТОК · 6 ПАР</span></div>';
  return '<div class="consensus-hero" role="img" aria-label="Участники команды голосуют, капитан принимает решение">'+
    '<span class="consensus-hero-aura"></span>'+
    '<span class="consensus-hero-card consensus-hero-card-left"><b>A</b><i></i><i></i></span>'+
    '<span class="consensus-hero-card consensus-hero-card-center"><b>✓</b><i></i><i></i></span>'+
    '<span class="consensus-hero-card consensus-hero-card-right"><b>C</b><i></i><i></i></span>'+
    '<span class="consensus-hero-stars" aria-hidden="true">✦　✧　✦</span>'+
    '<span class="consensus-hero-label">ОДИН ВОПРОС · ОБЩЕЕ РЕШЕНИЕ</span></div>';
 }
 function rankMarkup(v){
  if(v?.mode==='blitz'){
   const totals=v.consensus?.team_progress||[];
   return '<div class="consensus-progress"><span class="arcade-kicker">КОМАНДЫ · ХОД ГОЛОСОВАНИЯ</span>'+
     totals.map(t=>'<div class="consensus-progress-row"><strong>'+escape(t.name)+'</strong>'+
      '<div class="consensus-progress-track"><span style="width:'+Math.min(100,100*Number(t.votes||0)/Math.max(1,Number(t.members||1)))+'%"></span></div>'+
      '<span>'+Number(t.votes||0)+'/'+Number(t.members||0)+'</span>'+
      (t.submitted?'<em>Ответ капитана принят</em>':'')+'</div>').join('')+'</div>';
  }
  if(v?.mode==='captain'){
   const teams=v.teams||[],players=v.extra?.players||[];
   const rows=teams.map(t=>{const d=players.find(p=>p.team_id===t.id)||{},pairs=Math.min(6,Math.max(0,Number(d.pairs)||0)),moves=Math.max(0,Number(d.moves)||0),done=d.completed_ms!=null;
    return '<article class="arcade-rank captain-team-row"><div class="captain-team-name"><span class="captain-team-dot" aria-hidden="true"></span><strong class="arcade-rank-name">'+escape(t.name)+'</strong><small>'+ (done?'Все пары найдены':moves+' ходов')+'</small></div><div class="captain-team-progress" aria-label="'+pairs+' из 6 пар">'+Array.from({length:6},(_,i)=>'<span class="'+(i<pairs?'is-found':'')+'"></span>').join('')+'</div><div class="captain-team-value"><strong class="arcade-rank-score">'+pairs+'<small>/6</small></strong><span>'+ (done?Math.ceil(Number(d.completed_ms)/1000)+' сек.':'пар')+'</span></div></article>';
   }).join('');
   return '<div class="captain-team-list" aria-label="Прогресс команд">'+(rows||'<p class="captain-empty">Ожидаем данные команд</p>')+'</div>';
  }
  const teams=v?.teams||[],points=teams.map(t=>Number(t.points)||0);
  const percentages=globalThis.QwizStage?.rankPercentages?.(points)??(()=>{const max=Math.max(1,...points);return points.map(p=>Math.max(0,100*p/max));})();
  return teams.map((t,i)=>{const d=(v.extra?.players||[]).find(p=>p.team_id===t.id);
   const score=v.mode==='sequence_memory'?Number(t.points||0).toFixed(1).replace(/\.0$/,'')+' / 10':v.mode==='captain'?(d?.completed_ms!=null?Math.ceil(d.completed_ms/1000)+' сек.':(d?.pairs||0)+'/6 пар'):
    v.mode==='rocket'?(d?.cleared||0)+' препятствий':v.mode==='tug'?(Number(t.points)!==Number(t.taps)?Number(t.points||0).toLocaleString('ru-RU')+' на игрока · ':'')+Number(t.taps||0).toLocaleString('ru-RU')+' тапов':Math.round(Number(t.points)||0).toLocaleString('ru-RU');
   return '<div class="arcade-rank"><span class="arcade-rank-name" title="'+escape(t.name)+'">'+escape(t.name)+'</span><div class="arcade-rank-track"><div class="arcade-rank-fill" style="--arcade-value:'+percentages[i].toFixed(2)+'%;--arcade-team-color:'+COLORS[i%COLORS.length]+'"></div></div><span class="arcade-rank-score">'+score+'</span></div>';}).join('');
 }
 function rootMarkup(mode,kind='player'){const m=META[mode];return '<div class="arcade-shell arcade-'+kind+(kind==='screen'?' arcade-projection':'')+'" data-arcade-root="'+mode+'">'+
  '<div class="arcade-head"><div><span class="arcade-kicker">КВИЗ-ПРИЗ · КОМАНДНОЕ ИСПЫТАНИЕ</span><h2>'+escape(m.title)+'</h2></div><span class="arcade-countdown" data-arcade-clock>—</span></div>'+
  '<p class="arcade-lead">'+escape(m.desc)+'</p><div class="arcade-scene">'+art(mode)+(kind==='screen'&&mode==='tug'?'<div class="arcade-projection-tap-button" aria-label="ЖМИ — нажимайте кнопку на телефонах" role="img"><strong>ЖМИ</strong></div>':'')+(kind==='player'&&['tug','rocket'].includes(mode)?'<button type="button" class="arcade-tap-btn '+(mode==='tug'?'arcade-tap-center':'arcade-runner-jump-btn')+'" data-arcade-tap disabled>'+escape(m.cta)+'</button>':'')+'</div>'+
  '<div data-arcade-question hidden></div>'+(mode==='sequence_memory'?'<section class="arcade-secret-panel" data-secret-panel role="region" aria-label="Восстановление секретного кода"></section>':'')+(mode==='captain'&&kind==='player'?'<div class="arcade-memory-info" data-memory-info role="status"></div><div class="arcade-memory-board" data-arcade-memory role="group" aria-label="Поле поиска пар"></div>':'')+'<section class="arcade-vote-transition" data-arcade-vote-transition role="status" hidden><span class="arcade-kicker">РЕЗУЛЬТАТЫ КОМАНД</span><strong>Подводим итоги</strong><p>Ожидаем следующего этапа голосования.</p></section><div class="arcade-ranks" data-arcade-ranks></div>'+
  (kind==='player'?(['tug','rocket'].includes(mode)?'':(['captain','blitz','sequence_memory'].includes(mode)?'':'<button type="button" class="arcade-tap-btn" data-arcade-tap disabled>'+escape(m.cta)+'</button>'))+(['captain','blitz','sequence_memory'].includes(mode)?'':'<span class="arcade-tap-caption" data-arcade-personal>Синхронизация с игровым сервером…</span>'):'')+
  '<div class="arcade-alert" role="status" aria-live="polite" data-arcade-alert>Подключаем результаты…</div><div class="arcade-badges" data-arcade-badges></div><section class="arcade-vote" data-arcade-vote hidden></section></div>'+
  (kind==='screen'?'<section class="arcade-vote-projection" data-arcade-vote-screen hidden role="region" aria-label="Голосование за бонус или штраф"></section>':'');
 }
 function stop(kind){const tr=ui[kind];if(!tr)return;tr.closed=true;tr.readController?.abort();if(tr.interval)clearTimeout(tr.interval);if(tr.clock)clearInterval(tr.clock);if(tr.flushTimer)clearTimeout(tr.flushTimer);if(tr.finalRefreshTimer)clearTimeout(tr.finalRefreshTimer);if(tr.messageTimer)clearTimeout(tr.messageTimer);if(tr.voteTimer)clearTimeout(tr.voteTimer);window.QwizSecretCode?.stop(tr);if(tr.onClick)tr.root?.removeEventListener('click',tr.onClick);if(tr.onPointerDown)tr.root?.removeEventListener('pointerdown',tr.onPointerDown);if(tr.memory)tr.memory.runId+=1;if(tr.voteDialog){if(tr.voteDialog.open)tr.voteDialog.close();tr.voteDialog.remove();tr.voteDialog=null;}tr.closed=true;ui[kind]=null;}
 function suspendArcadeRead(tr){
  const reader=tr.readController;
  if(!reader)return;
  tr.readController=null;tr.fetching=false;
  reader.abort();
 }
 async function fetchState(tr){if(tr.closed||tr.fetching||!navigator.onLine)return;tr.fetching=true;const id=tr.key;
  const ac=new AbortController();tr.readController=ac;
  const owns=()=>!tr.closed&&tr.key===id&&tr.readController===ac;
  const active=()=>owns()&&!ac.signal.aborted;
  let timeout,onAbort;
  try{
   const cancelled=new Promise((_,reject)=>{
    onAbort=()=>reject(Error('Чтение текущей мини-игры отменено'));
    ac.signal.addEventListener('abort',onAbort,{once:true});
    timeout=setTimeout(()=>{reject(Error('Сервер не ответил за 9 секунд'));ac.abort();},9000);
   });
   const call=(name)=>{const query=tr.client.rpc(name,{p_code:tr.code});return typeof query?.abortSignal==='function'?query.abortSignal(ac.signal):query;};
   const request=(async()=>{
    if(tr.legacyArcadeRead)return call('qwiz_party_arcade');
    let result=await call('qwiz_party_arcade_read');
    if(!active())return result;
    if(result.error?.code==='PGRST202'||result.error?.code==='42883'){tr.legacyArcadeRead=true;return call('qwiz_party_arcade');}
    if(result.error||!result.data?._write_required)return result;
    const prepared=await call('qwiz_arcade_prepare');
    if(prepared.error)return prepared;
    if(!active())return result;
    result=await call('qwiz_party_arcade_read');
    if(result.data?._write_required&&!result.error)throw Error('Раунд инициализируется, повторяем подключение');
    return result;
   })();
   const {data,error}=await Promise.race([request,cancelled]);
   if(!active())return;
   if(error)throw error;
   // A repeated mechanic in a later card is a new game, not a continuation
   // of the previous card's taps, question, selection or pending work.
   if(tr.view?.card_position!==undefined&&tr.view.card_position!==data.card_position){
     tr.root.querySelector('.arcade-player')?.classList.remove('is-tap-finalizing');tr.pending=0;tr.batch=null;tr.freezeTaps=false;tr.confirmedTaps=0;tr.rejectedTaps=0;tr.finalStateRequested=false;tr.finalRefreshRequested=false;tr.qkey='';tr.consensusKey='';tr.consensusBusy=false;tr.rouletteBusy=false;tr.rouletteAck=null;tr.rouletteError=null;tr.voteBusy=false;tr.voteDismissed=false;tr.answerBusy=false;tr.alertOverride=0;
      tr.memoryKey=null;if(tr.memory)tr.memory.runId+=1;tr.memory=null;tr.lastJumpTarget=null;tr.gameBusy=false;tr.visualTapCount=0;tr.localTaps=0;tr.secretAnswer=[];tr.secretState=null;tr.secretBusy=false;tr.secretBusyPoll=false;tr.secretPanelKey=null;
     if(tr.flushTimer){clearTimeout(tr.flushTimer);tr.flushTimer=null;}
   }
   if(tr.view?.consensus?.stage!==data.consensus?.stage){tr.consensusBusy=false;tr.consensusKey='';}
   tr.failures=0;tr.lastRead=Date.now();tr.view=data;if(data.mode==='sequence_memory'&&data.secret_code){if(window.QwizSecretCode?.accept)window.QwizSecretCode.accept(tr,data.secret_code);else tr.secretState=data.secret_code;}tr.offset=Date.parse(data.server_now)-Date.now();paint(tr);if(tr.kind==='player')paintWallet(data);
    if(tr.kind==='host')tr.observe?.();
  }catch(e){if(!owns())return;tr.failures=(tr.failures||0)+1;const status=tr.root?.querySelector('[data-arcade-personal]');if(status)status.textContent='Связь с серверным таймером прервана. Повторяем подключение…';showMessage(tr,e.message||'Состояние игры недоступно',true);
    if(!tr.closed&&tr.kind==='host')tr.observe?.();
   }finally{
    clearTimeout(timeout);ac.signal.removeEventListener('abort',onAbort);
    if(tr.readController===ac){tr.readController=null;tr.fetching=false;}
   }
 }
 function showMessage(tr,msg,bad=false){
 const el=tr.root?.querySelector('[data-arcade-alert]');if(!el)return;
 if(tr.messageTimer)clearTimeout(tr.messageTimer);
 el.textContent=msg;el.dataset.error=String(!!bad);
 if(bad||/восстанавливаем связь/i.test(msg)){
  const message=msg;
  tr.messageTimer=setTimeout(()=>{if(!tr.closed&&el.textContent===message){el.textContent='';el.dataset.error='false';}},3800);
 }
}
 function promptMarkup(q,allow,shown){if(!q)return '';const images=(q.options||[]).map((o,i)=>{const img=o&&typeof o==='object'&&/^https:\/\/\S+$/.test(o.image_url||'')?'<img class="arcade-choice-image" src="'+escape(o.image_url)+'" alt="Вариант '+(i+1)+'">':'<span>'+escape(typeof o==='string'?o:o?.label||'Флаг')+'</span>';
   return '<button type="button" data-arcade-answer="'+i+'" '+(!allow?'disabled':'')+'><span class="arcade-choice-letter">'+String.fromCharCode(65+i)+'</span>'+img+'</button>'}).join('');
  const figure=/^https:\/\/\S+$/.test(q.media_url||'')?'<img class="arcade-choice-image" style="max-height:140px;max-width:100%" src="'+escape(q.media_url)+'" alt="Флаг для блиц-вопроса">':'';
  return '<article class="arcade-question"><span class="arcade-kicker">ДОПОЛНИТЕЛЬНЫЙ ВОПРОС</span><h3>'+escape(q.prompt)+'</h3>'+figure+'<div class="arcade-choices">'+images+'</div>'+
  (shown?'<div class="arcade-reveal">Верный ответ: '+String.fromCharCode(65+Number(q.correct))+'</div>':'')+'</article>';
 }

 function renderConsensus(tr,v){
  const root=tr.root.querySelector('[data-arcade-question]');if(!root)return;
  const state=v.consensus||{},q=v.question;
  const stage=state.stage||'reading';
  const isPlayer=tr.kind==='player',canVote=isPlayer&&stage==='voting'&&!!state.my_team_id;
  const canFinalize=isPlayer&&stage==='captain'&&state.captain;
  const selected=stage==='captain'?state.final_choice:state.my_choice;
  const tally=new Map((state.my_team_votes||[]).map(x=>[Number(x.choice),Number(x.votes)||0]));
  const deadline=stage==='voting'?state.vote_ends_at:state.ends_at;
  const time=Math.max(0,Math.ceil(((Date.parse(deadline)||0)-currentTime(tr))/1000));
  const labels={reading:'Знакомимся с вопросом',voting:'ЭТАП 1 / 2 · ГОЛОСОВАНИЕ КОМАНДЫ',
    captain:'ЭТАП 2 / 2 · РЕШЕНИЕ КАПИТАНА',completed:'РЕЗУЛЬТАТЫ КОНСЕНСУСА'};
  const key=JSON.stringify([v.card_position,stage,state.my_choice,state.final_choice,
    state.captain,state.my_team_votes,q?.prompt,q?.correct,state.team_decision,canVote,canFinalize,Boolean(tr.consensusBusy)]);
  if(tr.consensusKey===key)return;
  tr.consensusKey=key;
  if(!q){
   root.hidden=false;
   root.innerHTML='<div class="consensus-wait"><span class="arcade-kicker">БЛИЦ-КОНСЕНСУС</span>'+
    '<strong>Вопрос появится через несколько секунд</strong><p>Все участники увидят одинаковые варианты ответа.</p></div>';
   return;
  }
  const media=/^https:\/\/\S+$/.test(q.media_url||'')?
   '<img class="consensus-flag" src="'+escape(q.media_url)+'" alt="Изображение к вопросу">':'';
  const options=(q.options||[]).map((opt,i)=>{
   const image=opt&&typeof opt==='object'&&/^https:\/\/\S+$/.test(opt.image_url||'')?
    '<img loading="lazy" src="'+escape(opt.image_url)+'" alt="Вариант '+(i+1)+'">':
    '<span>'+escape(typeof opt==='string'?opt:opt?.label||'Вариант '+(i+1))+'</span>';
   const chosen=selected===i;
   const showCounts=stage==='captain'&&state.captain;
   const showCorrect=stage==='completed'&&Number.isInteger(q.correct);
   return '<button type="button" class="consensus-option'+(chosen?' is-chosen':'')+
    (showCorrect&&q.correct===i?' is-correct':'')+'" data-consensus-choice="'+i+'" '+
    ((!canVote&&!canFinalize||tr.consensusBusy)?'disabled':'')+
    ' aria-pressed="'+chosen+'"><b class="consensus-letter">'+String.fromCharCode(65+i)+'</b>'+
    image+(showCounts?'<strong class="consensus-votes">'+(tally.get(i)||0)+' гол.</strong>':'')+
    '<span class="consensus-selected" aria-hidden="true">✓</span></button>';
  }).join('');
  const caption=stage==='reading'?'Читайте вопрос. Голосование скоро откроется.':
   stage==='voting'?(isPlayer?'Выберите ответ. До конца этапа можно изменить голос.':'Все участники выбирают ответ одновременно.'):
   stage==='captain'?(state.captain?'Вы — капитан. Сравните голоса и зафиксируйте решение.':'Капитан видит распределение голосов и выбирает ответ команды.'):
   (state.team_decision==null?'Команда не отправила ответ.':
    'Ответ команды: '+String.fromCharCode(65+Number(state.team_decision))+
     (Number.isInteger(q.correct)?(state.team_decision===q.correct?' · верно, +10 баллов':' · неверно, 0 баллов'):''));
  root.hidden=false;
  root.innerHTML='<article class="consensus-question" aria-label="Блиц-консенсус">'+
   '<div class="consensus-phase"><span>'+labels[stage]+'</span><strong data-consensus-clock>'+time+' сек.</strong></div>'+
   '<h3>'+escape(q.prompt)+'</h3>'+media+
   '<div class="consensus-options">'+options+'</div>'+
   (stage==='captain'&&state.captain?
     '<p class="consensus-detail">Голоса вашей команды: '+Number(state.my_team_count||0)+
      '. Если капитан не выберет ответ, победит вариант большинства.</p>':'')+
   (stage==='completed'&&Number.isInteger(q.correct)?'<div class="consensus-correct">Правильный ответ: '+
      String.fromCharCode(65+q.correct)+'</div>':'')+
   '<p class="consensus-caption" role="status">'+caption+'</p></article>';
 }
 async function consensusVote(tr,choice){
  if(tr.closed||tr.consensusBusy||!Number.isInteger(choice)||choice<0||choice>3)return;
  const phase=tr.view?.consensus?.stage;
  if(!['voting','captain'].includes(phase))return;
  if(phase==='captain'&&!tr.view?.consensus?.captain)return;
  const card=tr.view?.card_position,token={};tr.consensusBusy=token;
  const current=()=>!tr.closed&&tr.view?.card_position===card&&tr.view?.consensus?.stage===phase&&tr.consensusBusy===token;
  // Selected state responds immediately; server remains authoritative.
  const root=tr.root.querySelector('[data-arcade-question]');
  root?.querySelectorAll('[data-consensus-choice]').forEach(button=>{
    const selected=Number(button.dataset.consensusChoice)===choice;
    button.classList.toggle('is-chosen',selected);
    button.setAttribute('aria-pressed',String(selected));button.disabled=true;
  });
  try{
   const {error}=await tr.client.rpc('qwiz_consensus_vote',
     {p_room:tr.roomId,p_choice:choice,p_phase:phase==='captain'?'final':'vote'});
   if(error)throw error;
   if(current()){tr.consensusKey='';await fetchState(tr);}
  }catch(e){
   if(current()){tr.consensusKey='';showMessage(tr,e.message||'Голос не принят',true);tr.alertOverride=Date.now()+2500;}
  }finally{if(current()){tr.consensusBusy=false;tr.consensusKey='';renderConsensus(tr,tr.view);}}
 }
 // Memory: the 12 DOM buttons are stable throughout a round. Never rebuild them
 // after each RPC: removing/recreating nodes was swallowing rapid touches.
 function memoryTile(tr,index){
  return tr.root?.querySelector('[data-arcade-memory] [data-arcade-tile="'+index+'"]');
 }
 function memoryFace(tr,index,icon,matched=false){
  const el=memoryTile(tr,index);if(!el)return;
  el.classList.add('is-open');el.classList.remove('is-pending','is-queued');
  el.classList.toggle('is-matched',!!matched);
  el.querySelector('.arcade-memory-front').textContent=icon||'·';
  el.dataset.icon=icon||'';
  el.disabled=true;
  el.setAttribute('aria-label',(matched?'Найденная пара, плитка ':'Открытая плитка ')+(index+1));
  el.removeAttribute('aria-busy');
 }
 function memoryClosed(tr,index){
  const el=memoryTile(tr,index);
  if(!el||el.classList.contains('is-matched'))return;
  el.classList.remove('is-open','is-pending','is-queued');
  el.querySelector('.arcade-memory-front').textContent='';
  el.dataset.icon='';
  el.disabled=false;el.removeAttribute('aria-busy');
  el.setAttribute('aria-label','Закрытая плитка '+(index+1));
 }
 function captainProgressMarkup(pairs=0,moves=0,label='Найдите все пары'){
  pairs=Math.min(6,Math.max(0,Number(pairs)||0));moves=Math.max(0,Number(moves)||0);
  return '<div class="captain-progress-top"><span class="captain-progress-label">'+escape(label)+'</span><strong>'+pairs+'<small>/6 пар</small></strong></div><div class="captain-progress-track" aria-hidden="true">'+Array.from({length:6},(_,i)=>'<i class="'+(i<pairs?'is-found':'')+'"></i>').join('')+'</div><div class="captain-progress-meta"><span>Ходов: '+moves+'</span><span>'+Math.round(pairs/6*100)+'%</span></div>';
 }
 function captainTileMarkup(index,icon='',matched=false,opened=false,preview=false,disabled=false){
  return '<button type="button" class="arcade-memory-tile'+(matched?' is-open is-matched':opened?' is-open':'')+'" '+(preview?'data-card-flip':'data-arcade-tile')+'="'+index+'" aria-label="'+(matched?'Найденная пара, плитка ':opened?'Открытая плитка ':'Закрытая плитка ')+(index+1)+'" '+(disabled||matched||opened?'disabled':'')+'><span class="arcade-memory-tile-inner"><span class="arcade-memory-back"><i aria-hidden="true">✦</i><small aria-hidden="true">'+String(index+1).padStart(2,'0')+'</small></span><span class="arcade-memory-front">'+escape(icon)+'</span></span></button>';
 }
 function memoryStatus(tr,m){
  const el=tr.root.querySelector('[data-memory-info]');if(!el)return;
  const cards=tr.root.querySelectorAll('[data-arcade-memory] .is-matched').length;
  const pairs=Math.max(Number(m?.pairs)||0,Math.floor(cards/2));
  const moves=Math.max(Number(m?.moves)||0,Number(tr.memory?.localMoves)||0);
  const own=(m?.players||[]).find(p=>p.team_id===tr.view?.mine?.team_id);
  const spectator=m?.captain===false;
  const label=spectator?'Играет капитан вашей команды':m?.completed_ms!=null?'Все пары найдены':'Найдите все пары';
  const html=captainProgressMarkup(spectator?own?.pairs??pairs:pairs,spectator?own?.moves??moves:moves,label);
  if(el.innerHTML!==html)el.innerHTML=html;
 }
 function paintMemory(tr,m,valid){
  const board=tr.root.querySelector('[data-arcade-memory]');if(!board)return;
  const serverTiles=Array.isArray(m.tiles)?m.tiles:[];
  const shell=board.closest('[data-arcade-root="captain"]');
  const spectator=m.captain===false;
  shell?.classList.toggle('is-captain-spectator',spectator);
  board.hidden=spectator;
  if(spectator)board.style.setProperty('display','none','important');else board.style.removeProperty('display');
  if(spectator||serverTiles.length!==12){memoryStatus(tr,m);return;}
  const mem=tr.memory||(tr.memory={processing:false,requests:[],next:[],visible:[],localMoves:0,holdUntil:0,runId:0});
  const enabled=valid&&!!m.captain&&m.completed_ms==null;
  if(board.children.length!==12){
   board.innerHTML=serverTiles.map(tile=>captainTileMarkup(tile.index)).join('');
  }
  // A background snapshot may predate acknowledged flips; do not rewind local animation.
  const syncing=mem.processing||mem.requests.length>0||mem.visible.length>0||
   mem.next.length>0||Date.now()<mem.holdUntil;
  if(!syncing){
   for(const tile of serverTiles){
    const el=memoryTile(tr,tile.index);if(!el)continue;
    if(tile.matched||tile.icon)memoryFace(tr,tile.index,tile.icon,!!tile.matched);
    else memoryClosed(tr,tile.index);
    el.disabled=!enabled||!!tile.matched||!!tile.open;
   }
   mem.localMoves=0;
  }
  if(!enabled){
   board.querySelectorAll('[data-arcade-tile]').forEach(el=>{el.disabled=true;});
  }
  memoryStatus(tr,m);
 }
 function memoryStage(tr){
  const mem=tr.memory;
  if(!mem||tr.closed)return;
  while(mem.visible.length<2&&mem.next.length){
   const index=mem.next.shift();
   const tile=memoryTile(tr,index);
   if(!tile||tile.classList.contains('is-matched'))continue;
   tile.classList.remove('is-queued');tile.classList.add('is-open','is-pending');
   tile.querySelector('.arcade-memory-front').textContent='·';
   tile.setAttribute('aria-busy','true');
   mem.visible.push(index);mem.requests.push(index);
  }
 }
 async function processMemory(tr){
  const mem=tr.memory;if(!mem||mem.processing||tr.closed)return;
  mem.processing=true;const runId=mem.runId;
  try{
   while(mem.requests.length&&!tr.closed&&runId===mem.runId){
    const index=mem.requests.shift();
    let answer=null;
    for(let attempt=0;attempt<3;attempt++){
     const {data,error}=await tr.client.rpc('qwiz_arcade_play',
       {p_room:tr.roomId,p_action:'flip',p_tile:index});
     if(error)throw error;
     if(tr.closed||runId!==mem.runId)return;
     if(data?.wait){
      const delay=Math.min(720,Math.max(80,Number(data.retry_ms)||190));
      await new Promise(resolve=>setTimeout(resolve,delay+30));
      continue;
     }
     answer=data;break;
    }
    if(!answer?.ok){
     memoryClosed(tr,index);
     mem.visible=mem.visible.filter(x=>x!==index);
     if(answer?.completed)break;
     continue;
    }
    memoryFace(tr,index,answer.icon);
    if(Object.hasOwn(answer,'match')){
     const first=mem.visible.find(x=>x!==index);
     if(Number.isInteger(first)&&answer.first_icon)
      memoryFace(tr,first,answer.first_icon,!!answer.match);
     if(answer.match){
      memoryFace(tr,index,answer.icon,true);
      mem.localMoves+=1;
      mem.visible=[];mem.holdUntil=Date.now()+850;
      memoryStage(tr);
      memoryStatus(tr,tr.view?.extra||{});
      if(answer.completed){showMessage(tr,'Дуэль завершена. Все пары найдены.');break;}
     }else{
      mem.localMoves+=1;memoryStatus(tr,tr.view?.extra||{});
      // The server holds a mismatched pair for just 640ms (was 1900ms).
      // Queue later touches immediately, then start the next pair in order.
      await new Promise(resolve=>setTimeout(resolve,Math.max(130,Number(answer.hide_ms)||640)));
      if(tr.closed||runId!==mem.runId)return;
      for(const old of mem.visible)memoryClosed(tr,old);
      mem.visible=[];mem.holdUntil=Date.now()+650;
      memoryStage(tr);
     }
    }
   }
  }catch(error){
   if(!tr.closed&&runId===mem.runId){
    showMessage(tr,error.message||'Не удалось открыть плитку. Повторите нажатие.',true);
    tr.alertOverride=Date.now()+2200;
    for(const index of [...mem.visible,...mem.next])memoryClosed(tr,index);
    mem.visible=[];mem.requests=[];mem.next=[];mem.localMoves=0;mem.holdUntil=0;
   }
  }finally{
   if(runId===mem.runId){
    mem.processing=false;
    if(!tr.closed){
     memoryStage(tr);
     if(mem.requests.length)void processMemory(tr);
     else void fetchState(tr);
    }
   }
  }
 }

 // On the audience display the whole vote occupies a dedicated scene.
 // The authoritative clock, eligible team and ballot options come from the server,
 // not from a client-side guess about when the next round should begin.
 function paintProjectionVote(tr,v,vote){
  if(tr.kind!=='screen')return;
  const panel=tr.root.querySelector('[data-arcade-vote-screen]');
  const arcade=tr.root.querySelector('.arcade-shell');
  if(!panel||!arcade)return;
  const visible=Boolean(vote?.open&&(vote.stage==='strategy'||vote.stage==='option')&&
    Date.parse(vote.full_vote_ends_at||vote.vote_ends_at)>currentTime(tr));
  panel.hidden=!visible;
  arcade.hidden=visible;
  panel.classList.toggle('is-solo',(v.teams||[]).length===1);
  if(!visible){tr.projectionVoteKey='';return;}
  const stage1=vote.stage==='strategy';
  const winning=(v.teams||[]).find(x=>String(x.id)===String(vote.winner_team));
  const team=winning?.name||'Команда-победитель';
  const entries=stage1?(vote.target_name?STRATEGIES:STRATEGIES.filter(x=>x[0]==='support')):
   vote.strategy==='sabotage'?HINDRANCES:vote.strategy==='support'?BOOSTS:[];
  const key=[v.card_position,vote.stage,vote.strategy,vote.winner_team,vote.target_name].join(':');
  if(tr.projectionVoteKey!==key){
   tr.projectionVoteKey=key;
   const label=stage1?'Выбор стратегии':vote.strategy==='sabotage'?'Выбор штрафа':'Выбор бонуса';
   const heading=stage1?'Как поступит команда-победитель?':
    vote.strategy==='sabotage'?'Какое ограничение получит соперник?':'Какое усиление получит команда?';
   const copy=stage1?'Зелёный маршрут усиливает свою команду. Красный манёвр ограничивает соперника.':
    vote.strategy==='sabotage'?'Команда определяет штраф для '+(vote.target_name||'соперника')+'.':
    'Команда определяет преимущество для следующего раунда.';
   panel.className='arcade-vote-projection '+(vote.strategy==='sabotage'?'is-harm':'is-boost')+((v.teams||[]).length===1?' is-solo':'');
   panel.innerHTML='<div class="arcade-projection-vote-top"><span class="arcade-projection-vote-kicker">КВИЗ-ПРИЗ · РЕШЕНИЕ КОМАНДЫ</span>'+
    '<span class="arcade-projection-vote-step">'+(stage1?'ЭТАП 1 ИЗ 2':'ЭТАП 2 ИЗ 2')+'</span></div>'+
    '<div class="arcade-projection-vote-heading"><span>'+escape(label)+'</span>'+
      '<h1>'+escape(heading)+'</h1><p>'+escape(copy)+'</p></div>'+
    '<div class="arcade-projection-vote-champion"><span aria-hidden="true">✦</span><strong>'+escape(team)+'</strong><small>Выбор делает победившая команда со своих телефонов</small></div>'+
    '<div class="arcade-projection-vote-options" role="list">'+
     (entries.length?entries.map(([id,title,description])=>
      '<article class="arcade-projection-vote-option" role="listitem" data-projection-vote-option="'+escape(id)+'" data-vote-tone="'+(id==='sabotage'||HINDRANCES.some(x=>x[0]===id)?'harm':'boost')+'">'+
      strategyIcon(id)+'<strong>'+escape(title)+'</strong><span>'+escape(description)+'</span>'+
      '<div class="arcade-projection-vote-count"><b data-projection-vote-count="'+escape(id)+'">0</b><span>голосов</span></div></article>').join(''):
      '<p class="arcade-projection-vote-wait">Ожидаем окончательного решения команды.</p>')+'</div>'+
    '<div class="arcade-projection-vote-bottom"><span>Голосование проходит на телефонах участников</span>'+
    '<div class="arcade-projection-vote-timer" role="timer" aria-live="off"><strong data-projection-vote-seconds>—</strong><small>секунд осталось</small></div></div>';
  }
  const counts=vote.counts||{};
  panel.querySelectorAll('[data-projection-vote-count]').forEach(el=>{
   el.textContent=String(Math.max(0,Number(counts[el.dataset.projectionVoteCount])||0));
  });
  const seconds=panel.querySelector('[data-projection-vote-seconds]');
  setText(seconds,left(vote.vote_ends_at,tr));
 }

 // Fictional roulette mini-game. All outcomes come from the authoritative RPC.
 // Front-facing, fictional game emblem. All geometry shares one circular axis.
 let rouletteArtSerial=0;
 function rouletteArt(blocked=null,spin=false){
  const id='roulette-art-'+(++rouletteArtSerial)+'-';
  const paint=name=>'url(#'+id+name+')';
  const cells=Array.from({length:8},(_,i)=>{
   const angle=(i*45-90)*Math.PI/180,x=(140+80*Math.cos(angle)).toFixed(2),y=(140+80*Math.sin(angle)).toFixed(2);
   const tone=Array.isArray(blocked)?blocked.includes(i+1)?'is-red':'is-green':'';
   return '<g class="roulette-cell '+tone+'" data-roulette-position="'+(i+1)+'"><circle class="roulette-cell-rim" cx="'+x+'" cy="'+y+'" r="27" fill="'+paint('bevel')+'"/><circle class="roulette-cell-face" cx="'+x+'" cy="'+y+'" r="23"/><text x="'+x+'" y="'+y+'" dy=".35em">'+(i+1)+'</text></g>';
  }).join('');
  const marks=Array.from({length:24},(_,i)=>'<path d="M140 13V'+(i%3===0?19:16)+'" transform="rotate('+(i*15)+' 140 140)" stroke="#efe8ff" stroke-width="'+(i%3===0?1.9:1)+'" opacity="'+(i%3===0?.85:.34)+'" stroke-linecap="round"/>').join('');
  return '<svg class="roulette-art" data-roulette-perspective="front" viewBox="0 0 280 280" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Фронтальная игровая эмблема рулетки с восемью пронумерованными позициями">'+
   '<defs><linearGradient id="'+id+'case" x1="0%" y1="0%" x2="85%" y2="100%"><stop stop-color="#fbf8ff"/><stop offset=".22" stop-color="#d5c5ed"/><stop offset=".55" stop-color="#806c9e"/><stop offset=".77" stop-color="#53416e"/><stop offset="1" stop-color="#c2aedf"/></linearGradient>'+
   '<linearGradient id="'+id+'bevel" x1="0%" y1="0%" x2="100%" y2="100%"><stop stop-color="#eee5ff"/><stop offset=".45" stop-color="#b6a0d8"/><stop offset="1" stop-color="#614d80"/></linearGradient>'+
   '<radialGradient id="'+id+'face" cx="38%" cy="30%" r="75%"><stop stop-color="#9b85bf"/><stop offset=".55" stop-color="#6c568f"/><stop offset="1" stop-color="#49375f"/></radialGradient>'+
   '<radialGradient id="'+id+'hub" cx="34%" cy="27%" r="75%"><stop stop-color="#f6edff"/><stop offset=".6" stop-color="#b7a0d7"/><stop offset="1" stop-color="#70598f"/></radialGradient></defs>'+
   '<g class="roulette-front-frame"><circle cx="140" cy="140" r="135" fill="'+paint('case')+'" stroke="#b7a5d2" stroke-width="1.5"/><circle cx="140" cy="140" r="129" fill="none" stroke="#e9def8" stroke-width="1.5" opacity=".8"/><circle cx="140" cy="140" r="120" fill="#45345e" stroke="#b7a3d6" stroke-width="2"/>'+marks+'</g>'+
   '<g class="roulette-disc '+(spin?'is-spinning':'')+'"><circle cx="140" cy="140" r="115" fill="'+paint('face')+'" stroke="'+paint('bevel')+'" stroke-width="3"/><circle cx="140" cy="140" r="108" fill="none" stroke="#e4d7fc" opacity=".27"/>'+cells+
   '<circle cx="140" cy="140" r="35" fill="#53416f" stroke="#c9b7e9" stroke-width="2"/><circle cx="140" cy="140" r="29" fill="'+paint('hub')+'"/><circle cx="140" cy="140" r="19" fill="none" stroke="#f9f3ff" opacity=".6"/><path d="M140 127L153 140 140 153 127 140Z" fill="#8065a6" stroke="#e3d5fa" stroke-width="1.5"/><circle cx="140" cy="140" r="4" fill="#f4eaff"/></g></svg>';
 }
 function rouletteMarkup(r,kind='player',seconds=0,busy=false){
  const result=r.stage==='result',intro=r.stage==='intro',player=kind==='player',betting=r.stage==='betting';
  const selected=Number(r.my_pick)||0,blocked=result&&Array.isArray(r.blocked_slots)?r.blocked_slots:null;
  const status=r.my_result==='survived'?'ВЫЖИЛ':r.my_result==='eliminated'?'УБИТ':'СТАВКА НЕ СДЕЛАНА';
  const desc=intro?'Выберите один номер из восьми. Если ваша позиция окажется красной, вы пропустите следующий раунд.':betting?(player?'Выберите номер. До окончания времени можно изменить ставку.':'Участники выбирают один из восьми номеров на своих устройствах.'):'Результаты определены сервером. Красные позиции — пропуск следующего раунда, зелёные — продолжение игры.';
  const choices=Array.from({length:8},(_,i)=>'<button type="button" data-roulette-pick="'+(i+1)+'" class="roulette-choice'+(selected===i+1?' is-picked':'')+'" aria-pressed="'+(selected===i+1)+'" '+(!betting||!r.can_pick||busy||seconds<=0?'disabled':'')+'><span>№</span><strong>'+(i+1)+'</strong></button>').join('');
  const personal=result&&player?'<div class="roulette-verdict '+(r.my_result==='survived'?'is-green':r.my_result==='eliminated'?'is-red':'is-neutral')+'" role="status"><strong>'+status+'</strong><span>'+(selected?'Ваша ставка: № '+selected+' · ':'')+(r.my_result==='eliminated'?'Вы пропускаете следующий игровой раунд.':r.my_result==='survived'?'Вы участвуете в следующем раунде.':'Вы продолжаете игру без результата этого испытания.')+'</span></div>':'';
  return '<section class="roulette-game '+(player?'roulette-player':'roulette-audience')+' '+(result?'roulette-reveal':'')+'" data-roulette-stage="'+r.stage+'">'+
    '<header class="roulette-head"><div><span>КВИЗ-ПРИЗ · ИГРОВАЯ МЕХАНИКА</span><h1>Русская рулетка</h1></div><div class="roulette-clock"><small>'+(intro?'ПРАВИЛА':betting?'СТАВКИ':'ИТОГИ')+'</small><strong data-roulette-clock>'+seconds+'</strong><small>сек.</small></div></header>'+
    '<div class="roulette-board"><div class="roulette-count"><span>ЗАРЯЖЕНО</span><b>'+Number(r.blocked_count)+'</b><small>ИЗ 8</small></div>'+rouletteArt(blocked,!result)+'</div>'+
    personal+(intro&&window.QwizStage?.miniRulesList?window.QwizStage.miniRulesList('blitz'):'<p class="roulette-desc">'+desc+'</p>')+
    (betting&&player&&r.can_pick?'<div class="roulette-choices">'+choices+'</div>':intro?'<div class="roulette-note">Ставки откроются после отсчёта</div>':betting&&player?'<div class="roulette-note">Вы наблюдаете за этим раундом</div>':'')+
    (result?'<div class="roulette-legend"><span><i class="is-red"></i>Убит · пропуск раунда</span><span><i class="is-green"></i>Выжил · продолжает игру</span></div><div class="roulette-totals"><span><b>'+Number(r.survived||0)+'</b> выжили</span><span><b>'+Number(r.eliminated||0)+'</b> пропускают ход</span></div>':'<div class="roulette-progress"><span data-roulette-progress>Ставки: '+Number(r.accepted||0)+' / '+Number(r.eligible_count||0)+'</span>'+(selected&&player?'<strong>Ваша ставка: № '+selected+'</strong>':'')+'</div>')+
    '<p class="roulette-status" data-arcade-alert role="status"></p></section>';
 }
 function rouletteSound(){window.QwizStage?.audio?.play('shot');}
 function paintRoulette(tr){
  const v=tr.view,r=v.roulette,sec=left(v.ends_at,tr);
  if(tr.rouletteAck&&tr.rouletteAck.card===v.card_position){
   if(r.my_pick===tr.rouletteAck.slot||r.stage!=='betting'||Date.now()>tr.rouletteAck.until)tr.rouletteAck=null;
   else r.my_pick=tr.rouletteAck.slot;
  }
  if(tr.voteDialog?.open)tr.voteDialog.close();
  const key=JSON.stringify([v.card_position,r,tr.rouletteBusy,tr.kind]);
  if(tr.rouletteKey!==key){
   tr.rouletteKey=key;tr.root.innerHTML=rouletteMarkup(r,tr.kind,sec,!!tr.rouletteBusy);
  }
  if(r.stage==='result'&&tr.rouletteSoundCard!==v.card_position){tr.rouletteSoundCard=v.card_position;if(tr.kind==='screen'||tr.kind==='player')rouletteSound();}
  tr.rouletteLastCard=v.card_position;tr.rouletteLastStage=r.stage;
  tickRoulette(tr);
 }
 function tickRoulette(tr){
  const v=tr.view,sec=left(v.ends_at,tr),clock=tr.root.querySelector('[data-roulette-clock]');
  setText(clock,sec);
  if(sec===0){
   for(const b of tr.root.querySelectorAll('[data-roulette-pick]'))b.disabled=true;
   const key=v.card_position+':'+v.roulette.stage;
   if(tr.rouletteDeadline!==key){tr.rouletteDeadline=key;setTimeout(()=>{if(!tr.closed)void fetchState(tr)},Math.floor(Math.random()*350)+75);}
  }
 }
 async function roulettePick(tr,slot){
  const v=tr.view;if(tr.closed||tr.rouletteBusy||!v?.roulette?.can_pick||v.roulette.stage!=='betting'||left(v.ends_at,tr)<=0||!Number.isInteger(slot)||slot<1||slot>8)return;
  void window.QwizStage?.audio?.unlock?.();
  const token={};tr.rouletteBusy=token;const current=()=>!tr.closed&&tr.view?.card_position===v.card_position&&tr.rouletteBusy===token;paintRoulette(tr);
  try{
   const {data,error}=await tr.client.rpc('qwiz_roulette_pick',{p_room:tr.roomId,p_card:v.card_position,p_slot:slot});
   if(error||!data?.ok)throw error||Error('Ставка не подтверждена');
   if(current()){
    tr.rouletteAck={card:v.card_position,slot,until:Date.now()+6000};tr.view.roulette.my_pick=slot;
    window.QwizStage?.audio?.play('accept');
   }
  }catch(e){if(current())tr.rouletteError=e?.message||'Не удалось сохранить ставку';}
  finally{if(current()){tr.rouletteBusy=false;if(tr.view?.roulette){paintRoulette(tr);if(tr.rouletteError){showMessage(tr,tr.rouletteError,true);tr.rouletteError=null;}void fetchState(tr)}}}
 }

 function paint(tr){const v=tr.view;if(!v?.mode||tr.closed)return;if(v.roulette){paintRoulette(tr);return;}if(tr.mode==='blitz'&&!tr.root.querySelector('[data-arcade-root]'))tr.root.innerHTML=rootMarkup(tr.mode,tr.kind);const now=currentTime(tr),capture=Date.parse(v.capture_until||'')||0,end=Date.parse(v.ends_at||'')||0;
  const valid=v.running&&now<end,claim=v.mode==='blitz'&&now<capture;
  const list=tr.root.querySelector('[data-arcade-ranks]');if(list){
   const finished=!v.running||Boolean(v.awarded_at)||Boolean(v.vote);
   const hideLive=!finished&&v.mode!=='blitz';
   list.hidden=hideLive;
   const markup=hideLive?'':finished&&v.mode!=='blitz'&&window.QwizStage?.teamMatrix?window.QwizStage.teamMatrix(v.teams,{value:t=>{
    const d=(v.extra?.players||[]).find(p=>p.team_id===t.id);
    return v.mode==='captain'?(Number(d?.pairs||0)+'/6 пар'+(d?.completed_ms!=null?' · '+Math.ceil(d.completed_ms/1000)+' с':'')):v.mode==='tug'?Number(t.taps??t.points??0).toLocaleString('ru-RU')+' тапов':v.mode==='sequence_memory'?Number(t.points||0).toLocaleString('ru-RU')+' / 10':Number(t.points||0).toLocaleString('ru-RU');
   }}):rankMarkup(v);
   if(list.innerHTML!==markup)list.innerHTML=markup;
  }

  const mine=v.mine||{},myTeam=mine.team_id,leader=(v.teams||[]).find(t=>t.place===1&&Number(t.points)>0),canAnswer=v.mode==='blitz'&&valid&&!claim&&v.blitz_eligible_team===myTeam&&v.answer_correct!==true&&v.question;
  if(v.mode==='blitz')renderConsensus(tr,v);
  else {
   const qroot=tr.root.querySelector('[data-arcade-question]');
   if(qroot){const qkey=v.question?JSON.stringify([v.question.prompt,v.answered_at,v.blitz_attempts,false,v.question.correct]):'';
    if(tr.qkey!==qkey){tr.qkey=qkey;qroot.hidden=!v.question;
      qroot.innerHTML=v.question?promptMarkup(v.question,false,v.question.correct!==null&&v.question.correct!==undefined):'';}}
  }
  if(v.mode==='captain'&&tr.kind==='player')paintMemory(tr,v.extra||{},valid);
   if(v.mode==='sequence_memory')window.QwizSecretCode?.render(tr,tr.secretState||v.secret_code||{});
  if(v.mode==='rocket'){const run=v.extra||{},figure=tr.root.querySelector('[data-runner-character]');
   if(figure)figure.classList.toggle('runner-eliminated',!!run.selected&&!run.alive);
   const obstacle=tr.root.querySelector('[data-runner-obstacle]');if(obstacle)obstacle.hidden=!run.next_at||!!run.selected&&!run.alive;}
  const tap=tr.root.querySelector('[data-arcade-tap]');
  if(tap){let eligible=valid&&(v.mode!=='blitz'||claim)&&!!myTeam;
   if(v.mode==='tug')eligible=eligible&&!tr.freezeTaps&&now<end-tapReserve(v);
   if(v.mode==='captain')eligible=false;if(v.mode==='rocket')eligible=eligible&&!!v.extra?.selected&&!!v.extra?.alive;
   tap.disabled=!eligible;tap.textContent=META[v.mode].cta;
   const personal=tr.root.querySelector('[data-arcade-personal]');
    if(personal)personal.textContent=v.mode==='captain'?(v.extra?.captain?'Переворачивайте по две плитки.':'Наблюдайте за вашим капитаном.'):v.mode==='rocket'?(v.extra?.selected?(v.extra.alive?'Вы бегун! Прыгайте перед препятствием.':'Столкновение. Сравниваем результаты.'):'От команды выбран один случайный бегун.'):v.mode==='blitz'&&!claim?(canAnswer?'Ваша команда выиграла захват! Выберите ответ.':'Захват завершён. Смотрите рейтинг.'):tapStatus(tr);
  }
  const badges=tr.root.querySelector('[data-arcade-badges]');if(badges)badges.innerHTML=(v.awards||[]).slice(0,12).map(a=>'<span class="arcade-award">'+escape(a.title)+'</span>').join('');
  const vote=v.vote,ballot=tr.kind==='player'?tr.voteDialog?.querySelector('[data-arcade-vote]'):tr.root.querySelector('[data-arcade-vote]');
  // Each voting stage is independent. Closing one ballot must not hide the next stage.
  const voteKey=vote?.open&&vote?.can_vote?[tr.roomId,v.card_position,vote.stage,vote.vote_ends_at].join(':'):'';
  if(voteKey!==tr.voteKey){
   if(tr.voteTimer)clearTimeout(tr.voteTimer);
   tr.voteTimer=null;tr.voteKey=voteKey;tr.voteDismissed=false;tr.voteBusy=false;
   if(voteKey){
    const remaining=Math.max(0,Date.parse(vote.vote_ends_at)-currentTime(tr));
    tr.voteTimer=setTimeout(()=>{
     if(!tr.closed&&tr.voteKey===voteKey){
      tr.voteDismissed=true;
      if(tr.voteDialog?.open)tr.voteDialog.close();
      if(tr.view)paint(tr); // Return to visible scores, never a white scene.
      // The vote phase is determined by server time. Refresh as it crosses
      // the boundary instead of waiting for the next staggered room poll.
      void fetchState(tr);
     }
    },Math.max(100,remaining+100));
   }
  }
  // A ballot is a top-layer <dialog>. Never hide the underlying scene just
  // because vote.can_vote is true: after an accepted vote or between stages
  // the dialog closes and the participant must see team results, not white.

  if(ballot){
   ballot.hidden=!vote;
   if(vote){
    const champion=(v.teams||[]).find(t=>t.id===vote.winner_team);
    const tally=vote.counts||{},mine=vote.my_choice;
    const remaining=Math.max(0,Math.ceil((Date.parse(vote.vote_ends_at)-currentTime(tr))/1000));
    const strategyStage=vote.stage==='strategy';
    const selections=strategyStage?(vote.target_name?STRATEGIES:STRATEGIES.filter(x=>x[0]==='support')):vote.strategy==='sabotage'?HINDRANCES:vote.strategy==='support'?BOOSTS:[];
    const canChoose=tr.kind==='player'&&vote.can_vote&&vote.open&&remaining>0;
    const tone=vote.strategy==='sabotage'?'harm':'boost';
    const title=strategyStage?'Что выбирает команда?':vote.strategy==='sabotage'?'Выберите ограничение сопернику':'Выберите усиление своей команде';
    const subtitle=strategyStage?'ЭТАП 1 / 2 · СТРАТЕГИЯ': 'ЭТАП 2 / 2 · КОНКРЕТНЫЙ ЭФФЕКТ';
    ballot.setAttribute('role',tr.kind==='player'?'group':'region');ballot.setAttribute('aria-label','Голосование за командное преимущество');
    ballot.className='arcade-vote '+(strategyStage?'arcade-vote-strategy ':'arcade-vote-effects ')+(vote.strategy==='sabotage'?'is-harm':'is-boost');
    ballot.innerHTML='<div class="arcade-vote-title"><span>'+subtitle+' · 🏆 '+escape(champion?.name||'Лидеры')+'</span>'+
      '<strong>'+escape(title)+'</strong>'+
      '<p>'+(tr.kind==='player'?(strategyStage?'Выберите усиление своей команды или помеху сопернику.':'Выберите эффект. Решение определяется большинством голосов.'):(strategyStage?'Победившая команда выбирает: зелёный путь усиливает себя, красный накладывает штраф на соперника.':'Выберите конкретный бонус или штраф. Он применяется в следующем раунде.')+' Нажмите вариант, голосование решается большинством. Решение принимается в два этапа.')+' '+(vote.target_name?'Соперник: '+escape(vote.target_name)+'. ':'')+'Осталось '+remaining+' сек.</p></div>'+
      (selections.length?'<div class="arcade-boost-grid">'+selections.map(([id,caption,description])=>
        '<button type="button" data-boost-choice="'+id+'" '+(!canChoose||tr.voteBusy?'disabled':'')+
        ' data-vote-tone="'+(id==='sabotage'||HINDRANCES.some(item=>item[0]===id)?'harm':'boost')+'"'+
        ' class="'+(mine===id?'selected':'')+'">'+strategyIcon(id)+'<strong>'+escape(caption)+'</strong>'+
        '<span>'+escape(description)+'</span><b>'+Number(tally[id]||0)+' голосов</b></button>').join('')+'</div>':
        '<p class="arcade-vote-wait">Большинство не выбрало единую стратегию. Раунд продолжится автоматически.</p>')+
      '<p class="arcade-vote-rule">'+(canChoose?'Нажмите карточку. До завершения этапа вы можете изменить голос.':
       vote.can_vote?'Ожидаем голосования команды…':'Голосуют только участники команды-лидера.')+'</p>';

   }
  }
  paintProjectionVote(tr,v,vote);
  // Native modal stays in the top layer, independent from the arcade scene and bottom player bar.
  // Only the winning team's eligible participants see the ballot; no duplicate DOM votes.
  if(tr.voteDialog){
   const open=Boolean(vote?.can_vote&&vote?.open&&!tr.voteDismissed&&Date.parse(vote.vote_ends_at)>currentTime(tr));
   if(open&&!tr.voteDialog.open)tr.voteDialog.showModal();
   else if(!open&&tr.voteDialog.open)tr.voteDialog.close();
  }
  const playerShell=tr.kind==='player'?tr.root.querySelector('.arcade-shell.arcade-player'):null;
  const ballotVisible=Boolean(tr.voteDialog?.open);
  const showingResults=(Boolean(vote)||Boolean(v.awarded_at))&&!ballotVisible;
  playerShell?.classList.toggle('is-boost-voting',ballotVisible);
  playerShell?.classList.toggle('is-vote-transition',showingResults);
  const transition=tr.root.querySelector('[data-arcade-vote-transition]');
  if(transition){
   transition.hidden=!showingResults;
   if(showingResults){
    const heading=transition.querySelector('strong');
    const info=transition.querySelector('p');
    if(heading)heading.textContent=vote?.stage==='strategy'?
      'Считаем голоса за стратегию':'Результаты испытания';
    if(info)info.textContent=vote?.open?
      'Ваш голос принят или ожидается выбор команды. Счёт обновляется по данным сервера.':
      'Голосование завершено. Следующий этап откроется автоматически.';
   }
  }
  const status=v.awarded_at?'Результат зафиксирован. Награды зачислены.':
   !v.running?'Соревнование завершено.':
   v.mode==='blitz'?'':
   v.mode==='captain'||v.mode==='sequence_memory'&&valid?'':
   !valid?'Время вышло. Ведущий продолжит игру.':'Раунд идёт. Итоги появятся после завершения.';
  if(!tr.alertOverride||Date.now()>tr.alertOverride)showMessage(tr,status);
  tick(tr);
 }
 function tick(tr){const v=tr.view;if(!v||tr.closed)return;if(v.roulette){tickRoulette(tr);return;}
  const clock=tr.root.querySelector('[data-arcade-clock]');const sec=left(v.ends_at,tr);
  if(clock){setText(clock,sec+' сек.');const urgent=String(sec<=3);if(clock.dataset.urgent!==urgent)clock.dataset.urgent=urgent;}
  if(tr.kind==='screen'&&v.vote){
   const projectionSeconds=tr.root.querySelector('[data-projection-vote-seconds]');
   setText(projectionSeconds,left(v.vote.vote_ends_at,tr));
  }
  const consentClock=tr.root.querySelector('[data-consensus-clock]');if(consentClock){const at=tr.view?.consensus?.stage==='voting'?tr.view?.consensus?.vote_ends_at:tr.view?.consensus?.ends_at;setText(consentClock,left(at,tr)+' сек.');}
  if(v.mode==='sequence_memory')window.QwizSecretCode?.tick(tr);
  if(v.mode==='rocket'){const obstacle=tr.root.querySelector('[data-runner-obstacle]');if(obstacle&&!obstacle.hidden){const dt=(Date.parse(v.extra?.next_at)-currentTime(tr))/1000;obstacle.style.left=(20+78*Math.max(0,Math.min(1,dt/2.25)))+'%';}}
  const button=tr.root.querySelector('[data-arcade-tap]');
  if(v.mode==='tug'&&v.running){
   const leftMs=(Date.parse(v.ends_at)||0)-currentTime(tr);
   if(leftMs<=tapReserve(v)){
    tr.freezeTaps=true;
    tr.root.querySelector('.arcade-player')?.classList.add('is-tap-finalizing');
    if(button)button.disabled=true;
    // Reserve up to five seconds (20% on short rounds) for reliable submission.
    if((tr.batch||tr.pending)&&!tr.sending&&!tr.flushTimer)void flush(tr);
    if(!tr.finalRefreshRequested){
     tr.finalRefreshRequested=true;
     // Stagger classroom clients: don't make 40 phones query at the same instant.
     tr.finalRefreshTimer=setTimeout(()=>{tr.finalRefreshTimer=null;if(!tr.closed)void fetchState(tr);},250+Math.floor(Math.random()*500));
    }
    if(leftMs<=0&&!tr.finalStateRequested){
     tr.finalStateRequested=true;
     tr.finalRefreshTimer=setTimeout(()=>{tr.finalRefreshTimer=null;if(!tr.closed)void fetchState(tr);},650+Math.floor(Math.random()*500));
    }
   }
   updateTapStatus(tr);
  }
  if(button&&sec===0)button.disabled=true;
 }
 function activate(kind,root,code,roomId,client,mode,observe){
  if(!root||!client||!META[mode])return;
  const key=code+':'+mode+':'+(kind!=='screen'?roomId||'':'');
  if(ui[kind]?.key===key&&ui[kind].root===root&&ui[kind].client===client)return;
  stop(kind);
  const tr={kind,key,root,code,roomId,client,mode,observe,offset:0,closed:false,fetching:false,pending:0,batch:null,sending:false,view:null,flushTimer:null,confirmedTaps:0,rejectedTaps:0,freezeTaps:false,finalStateRequested:false,finalRefreshRequested:false,finalRefreshTimer:null,qkey:'',secretAnswer:[],secretState:null,secretBusy:false};
  ui[kind]=tr;root.innerHTML=mode==='blitz'?'<section class="roulette-game roulette-loading"><span>КВИЗ-ПРИЗ</span><h2>Русская рулетка</h2><p data-arcade-personal>Подключаемся к раунду…</p><p data-arcade-alert role="status"></p></section>':rootMarkup(mode,kind);
  if(kind==='player'){
   // A dedicated browser top-layer dialog prevents bonus cards from being cut off
   // by the previous mini-game, any scroll container or the bottom stats bar.
   const voteDialog=document.createElement('dialog');
   voteDialog.className='arcade-boost-dialog';
   voteDialog.setAttribute('aria-label','Выбор командного усиления или штрафа');
   voteDialog.innerHTML='<section class="arcade-vote" data-arcade-vote hidden></section>';
   document.body.append(voteDialog);tr.voteDialog=voteDialog;
   voteDialog.addEventListener('click',event=>{
    const choice=event.target.closest('[data-boost-choice]');
    if(choice&&!choice.disabled)void voteBoost(tr,choice.dataset.boostChoice);
   });
   voteDialog.addEventListener('cancel',event=>{
    event.preventDefault();
    // Escape/back closes the ballot but MUST immediately restore the scores.
    tr.voteDismissed=true;
    if(voteDialog.open)voteDialog.close();
    if(!tr.closed&&tr.view)paint(tr);
   });
   tr.onClick=e=>{
     const roulette=e.target.closest('[data-roulette-pick]');if(roulette){if(!roulette.disabled)void roulettePick(tr,Number(roulette.dataset.roulettePick));return;}
     if(window.QwizSecretCode?.click(tr,e))return;
    if(e.target.closest('[data-arcade-tap]')){
      if(tr.mode!=='tug'||e.detail===0||Date.now()-(tr.lastPointerTapAt||0)>700)tap(tr);
     }
     const tile=e.target.closest('[data-arcade-tile]');if(tile&&e.detail===0)flip(tr,Number(tile.dataset.arcadeTile));
    const opt=e.target.closest('[data-arcade-answer]');if(opt)answer(tr,Number(opt.dataset.arcadeAnswer));
    const consensus=e.target.closest('[data-consensus-choice]');if(consensus)void consensusVote(tr,Number(consensus.dataset.consensusChoice));
    const boost=e.target.closest('[data-boost-choice]');if(boost)voteBoost(tr,boost.dataset.boostChoice);
   };root.addEventListener('click',tr.onClick);
    tr.onPointerDown=e=>{
     const button=e.target.closest('[data-arcade-tap]');
     if(tr.mode==='captain'){
      const tile=e.target.closest('[data-arcade-tile]');
      if(tile&&!tile.disabled&&e.isPrimary){e.preventDefault();flip(tr,Number(tile.dataset.arcadeTile));}
      return;
     }
     if(!button||tr.mode!=='tug'||button.disabled||!e.isPrimary)return;
     e.preventDefault();
     tr.lastPointerTapAt=Date.now();tap(tr);
    };
    root.addEventListener('pointerdown',tr.onPointerDown,{passive:false});
   }
  // Spread room state reads: 40 devices no longer hit the same RPC 25 times/sec.
  // Actions still refresh immediately. Transient failures back off, preserving the last view.
  const poll=()=>{if(tr.closed)return;const ordinary=tr.view?.mode==='blitz'?(tr.kind==='player'?2400:3300):tr.view?.vote?.open?(tr.kind==='player'?2400:3200):tr.kind==='player'?6200:tr.kind==='screen'?4800:tr.observe?5500:7000;
   const cadence=age=>tr.view?.vote?.auto_vote_seconds===60?voteWatchDelay(tr.kind,tr.code,ordinary,age):ordinary;
   const base=cadence(0);
   const retry=Math.min(20000,base*Math.pow(1.6,Math.min(tr.failures||0,4)));
   const tick=async()=>{if(tr.closed)return;
    if(navigator.onLine&&document.visibilityState!=='hidden'){
     const age=Date.now()-(tr.lastRead||0);
     const interval=cadence(age);
     if(!tr.failures&&tr.lastRead&&age>=0&&age<interval){tr.interval=setTimeout(tick,interval-age);return;}
     await fetchState(tr);
    }
    poll();
   };
   tr.interval=setTimeout(tick,retry+Math.floor(Math.random()*900));};
  fetchState(tr);poll();window.QwizSecretCode?.start(tr);
  tr.clock=setInterval(()=>tick(tr),mode==='rocket'?250:500);
 }
 async function voteBoost(tr,choice){
  if(tr.closed||tr.voteBusy||!tr.roomId||!ALL_VOTES.some(x=>x[0]===choice))return;
  const card=tr.view?.card_position,key=tr.voteKey,token={};tr.voteBusy=token;
  const current=()=>!tr.closed&&tr.view?.card_position===card&&tr.voteKey===key&&tr.voteBusy===token;
  try{const {error}=await tr.client.rpc('qwiz_vote_boost',{p_room:tr.roomId,p_choice:choice});
   if(error)throw error;
   if(!current())return;
   // Confirmed server vote: close immediately, even if the next state read is slow.
   tr.voteDismissed=true;
   if(tr.voteTimer){clearTimeout(tr.voteTimer);tr.voteTimer=null;}
   if(tr.voteDialog?.open)tr.voteDialog.close();
   // Show authoritative team scores instantly while the next stage arrives.
   // Never retain the class which hides the entire mobile scene.
   if(!tr.closed&&tr.view)paint(tr);
   await fetchState(tr)
  }catch(e){if(current()){showMessage(tr,e.message||'Голос не принят',true);tr.alertOverride=Date.now()+5000}}
  finally{if(current()){tr.voteBusy=false;if(tr.view)paint(tr)}}
 }
 function animateTap(tr){
  const scene=tr.root.querySelector('.arcade-scene'),button=tr.root.querySelector('[data-arcade-tap]');
  if(!scene||!button)return;
  // Only animate compositor properties: no forced reflow or DOM particles on each tap.
  if(tr.mode==='tug'&&typeof button.animate==='function'){
   button.animate([{scale:'1'},{scale:'.955'},{scale:'1'}],{duration:115,easing:'ease-out'});
  }
 }
 function tapReserve(v){const total=Date.parse(v?.ends_at)-Date.parse(v?.started_at);return Number.isFinite(total)&&total>0?Math.min(5000,Math.max(500,total*.2)):5000;}
 function tapStatus(tr){
  const confirmed=tr.confirmedTaps||0;
  const waiting=(tr.pending||0)+(tr.batch?.count||0);
  const lost=tr.rejectedTaps||0;
  if(lost)return 'Подтверждено: '+confirmed+' · не принято сервером: '+lost+(waiting?' · отправляется: '+waiting:'');
  if(tr.freezeTaps||((Date.parse(tr.view?.ends_at)||0)-currentTime(tr))<=tapReserve(tr.view))
   return waiting?'Приём нажатий завершён. Подтверждено: '+confirmed+' · отправляется: '+waiting:
    'Приём нажатий завершён. Подтверждено сервером: '+confirmed+'. Ожидаем итоги команд.';
  return 'Нажатия: '+(confirmed+waiting)+(waiting?' · подтверждено: '+confirmed:' · нажимайте!');
 }
 function updateTapStatus(tr){
  if(tr.mode!=='tug')return;
  const label=tr.root?.querySelector('[data-arcade-personal]');
  setText(label,tapStatus(tr));
 }
 function tap(tr){const v=tr.view;if(tr.closed||!v||!v.running||!v.mine)return;
  const now=currentTime(tr),end=Date.parse(v.ends_at)||0;
  if(now>end)return;
  if(v.mode==='tug'&&(tr.freezeTaps||now>=end-tapReserve(v)))return;
  if(v.mode==='blitz'&&now>(Date.parse(v.capture_until)||0))return;
  animateTap(tr);
  if(v.mode==='captain')return;if(v.mode==='rocket'){jump(tr);return;}
  if(tr.pending>=48)return; // Bounded buffer; never claim a click we cannot submit.
  tr.pending++;tr.localTaps=(tr.localTaps||0)+1;
  updateTapStatus(tr);
  // Start the first batch promptly while keeping subsequent batches below
  // the server's eight-clicks-per-second acceptance limit.
  if(!tr.flushTimer&&!tr.sending)tr.flushTimer=setTimeout(()=>flush(tr),160);
 }
 async function flush(tr){
  if(tr.closed||tr.sending)return;
  tr.flushTimer=null;
  if(!tr.batch){
   if(!tr.pending)return;
   if(tr.mode==='tug'&&currentTime(tr)>=(Date.parse(tr.view?.ends_at)||0)){
    tr.rejectedTaps=(tr.rejectedTaps||0)+tr.pending;
    tr.pending=0;
    updateTapStatus(tr);
    showMessage(tr,'Приём завершён. Часть нажатий не удалось подтвердить до истечения времени.',true);
    return;
   }
   const elapsed=Date.now()-(tr.lastTapBatchAt||0);
   if(elapsed<320){tr.flushTimer=setTimeout(()=>flush(tr),320-elapsed);return;}
   const count=Math.min(5,tr.pending);
   tr.pending-=count;
   tr.lastTapBatchAt=Date.now();
   // One stable UUID per batch: HTTP retries never create duplicate points.
   tr.batch={id:crypto.randomUUID(),count,attempts:0,card:tr.view?.card_position};
  }
  await sendTap(tr);
 }
 async function sendTap(tr){
  if(tr.sending||tr.closed||!tr.batch)return;
  const batch=tr.batch;tr.sending=true;
  try{
   if(!navigator.onLine)throw Error('Нет подключения к серверу');
   const controller=new AbortController();
   const q=tr.client.rpc('qwiz_arcade_tap_once',
    {p_room:tr.roomId,p_batch:batch.id,p_count:batch.count});
   const request=typeof q?.abortSignal==='function'?q.abortSignal(controller.signal):q;
   let timer;
   let result;
   try{
    result=await Promise.race([request,new Promise((_,reject)=>{
     timer=setTimeout(()=>{controller.abort();reject(Error('Нет ответа сервера'));},8000);
    })]);
   }finally{clearTimeout(timer);}
   if(result?.error)throw result.error;
   if(tr.closed||tr.batch!==batch)return;
   if(result?.data?.ok!==true)throw Error('Нажатия не подтверждены');
   tr.batch=null;tr.batchRetries=0;
   tr.confirmedTaps=(tr.confirmedTaps||0)+batch.count;
   updateTapStatus(tr);
  }catch(e){
   if(tr.closed||tr.batch!==batch)return;
   batch.attempts++;
   const age=Date.now()+(tr.offset||0)-(Date.parse(tr.view?.ends_at)||0);
   const rejected=/Время нажатий истекло|Испытание сейчас не проводится|Здесь нет активной|Некорректный пакет|не найдена|засчитана/i.test(String(e.message||''));
   if(rejected||age>15000||batch.attempts>6){
    tr.batch=null;tr.rejectedTaps=(tr.rejectedTaps||0)+batch.count;
    updateTapStatus(tr);
    showMessage(tr,'Не удалось подтвердить '+batch.count+' нажатий. Они не вошли в результат.',true);
   }else{
    showMessage(tr,'Восстанавливаем связь и повторяем пакет без двойного начисления…',true);
   }
   tr.alertOverride=Date.now()+2200;
  }finally{
   tr.sending=false;
   updateTapStatus(tr);
   if(!tr.closed&&(tr.batch||tr.pending)&&!tr.flushTimer){
    const wait=tr.batch?Math.min(5000,400*Math.pow(2,Math.min(3,batch.attempts))):320;
    tr.flushTimer=setTimeout(()=>flush(tr),wait+Math.floor(Math.random()*250));
   }
  }
 }
 async function gameAction(tr,action,tile=null){
  if(tr.closed||tr.gameBusy||!tr.roomId)return;
  const card=tr.view?.card_position,token={};tr.gameBusy=token;
  const current=()=>!tr.closed&&tr.view?.card_position===card&&tr.gameBusy===token;
  try{const {data,error}=await tr.client.rpc('qwiz_arcade_play',{p_room:tr.roomId,p_action:action,p_tile:tile});if(error)throw error;
   if(!current())return;
   if(data?.early){tr.lastJumpTarget=null;showMessage(tr,'Рано! Прыгните ближе к препятствию.');}
   else if(data?.eliminated)showMessage(tr,'Столкновение. Попытка завершена.',true);
   else if(data?.completed)showMessage(tr,'Дуэль завершена. Результат зафиксирован.');
   await fetchState(tr);
  }catch(e){if(current()){showMessage(tr,e.message||'Действие не принято',true);tr.alertOverride=Date.now()+2600}}
  finally{if(current())tr.gameBusy=false}
 }
 function flip(tr,index){
  const v=tr.view,m=v?.extra;
  if(tr.closed||!v?.running||!m?.captain||m.completed_ms!=null||
     !Number.isInteger(index)||index<0||index>=12)return;
  const tile=memoryTile(tr,index);if(!tile||tile.disabled||
    tile.classList.contains('is-open')||tile.classList.contains('is-matched')||
    tile.classList.contains('is-queued'))return;
  const mem=tr.memory||(tr.memory={processing:false,requests:[],next:[],visible:[],localMoves:0,holdUntil:0,runId:0});
  tile.disabled=true;
  // Immediate touch feedback; the actual hidden face comes from the server.
  if(mem.visible.length>=2){
   if(mem.next.length>=2){tile.disabled=false;return;}
   mem.next.push(index);tile.classList.add('is-queued');
   tile.setAttribute('aria-label','Плитка '+(index+1)+' в очереди');
   return;
  }
  mem.visible.push(index);mem.requests.push(index);
  tile.classList.add('is-open','is-pending');
  tile.querySelector('.arcade-memory-front').textContent='·';
  tile.setAttribute('aria-busy','true');
  void processMemory(tr);
 }
 function jump(tr){const v=tr.view;if(!v?.running||!v.extra?.selected||!v.extra?.alive)return;
  const k=v.extra.next_at;if(tr.lastJumpTarget===k||tr.gameBusy)return;tr.lastJumpTarget=k;
  const sprite=tr.root.querySelector('[data-runner-character]');
  if(sprite){sprite.classList.remove('runner-jump');void sprite.offsetWidth;sprite.classList.add('runner-jump');}
  gameAction(tr,'jump');
 }
 async function answer(tr,choice){if(tr.closed||tr.answerBusy)return;
  const card=tr.view?.card_position,token={};tr.answerBusy=token;
  const current=()=>!tr.closed&&tr.view?.card_position===card&&tr.answerBusy===token;
  try{const {data,error}=await tr.client.rpc('qwiz_arcade_action',{p_room:tr.roomId,p_action:'answer',p_choice:choice});if(error)throw error;
   if(!current())return;
   showMessage(tr,data.correct?'Правильный ответ! +10 очков и достижение.':'Ответ неверный. Ход переходит следующей команде.',!data.correct);
   tr.alertOverride=Date.now()+3500;await fetchState(tr);
  }catch(e){if(current()){showMessage(tr,e.message||'Ответ отклонён',true);tr.alertOverride=Date.now()+3200}}
  finally{if(current())tr.answerBusy=false}
 }
 function mountPlayer(el,s,ctx){if(!isArcade(s.activity))return false;activate('player',el,s.code,s.room_id,ctx.client,s.activity.settings.arcade_mode);return true;}
 function mountProjector(el,s,client){if(!isArcade(s.activity))return false;activate('screen',el,s.code,null,client,s.activity.settings.arcade_mode);return true;}
 function mountHost(el,s,client,observe){if(!el)return;if(s.phase==='intermission'&&isArcade(s.activity)){el.hidden=false;activate('host',el,s.code,s.room_id,client,s.activity.settings.arcade_mode,observe)}else{el.hidden=true;stop('host')}}
 // The moderator's slide and arcade panel share the authenticated host transport.
 // null means there is no matching transport; a null view is still loading.
 function hostSnapshot(s,client){
  const tr=ui.host;
  return tr&&s.phase==='intermission'&&tr.code===s.code&&tr.roomId===s.room_id&&
   tr.mode===s.activity?.settings?.arcade_mode&&tr.client===client?{view:tr.view,failed:!!tr.failures}:null;
 }
 function paintWallet(view){
  if(view)wallet.view=view;
  const el=document.getElementById('arcadeWalletPanel');
  if(!el)return;
  const effects=(wallet.effects||[]).filter(x=>wallet.isHost||x.team_id===wallet.teamId);
  const vote=wallet.view?.vote,canVote=Boolean(vote?.can_vote&&vote?.open);
  if((!wallet.teamId&&!wallet.isHost)||(!effects.length&&!vote)){el.hidden=true;return}
  el.hidden=false;
  const labels={headstart:['Фора +12','+12 очков команды'],teamwork:['Командный рывок','+3 за участника (до 24)'],
   momentum:['Импульс','+15% к счёту (до 30)'],fog:['Туман соперника','−5 очков сопернику'],
   storm:['Штормовой заслон','−8 очков сопернику'],drain:['Энергетический отток','−12 очков сопернику'],time_fog:['Туман времени','−25% времени · 3 вопроса'],blind_zone:['Слепая зона','2 случайных варианта · 3 подходящих вопроса'],resource_intercept:['Перехват ресурсов','10% очков соперника (до 10) переходят победителю']};
  const cards=effects.map(x=>{
   const label=labels[x.choice]||['Командный эффект','Результат голосования'];
   return '<article class="arcade-bonus-card"><span class="arcade-bonus-icon" aria-hidden="true">✦</span>'+
    '<div><strong>'+escape(label[0])+'</strong><span>'+escape(label[1])+'</span></div>'+
    '<span class="arcade-bonus-state">'+(x.applied_at?'Применён':'На следующий раунд')+'</span></article>';
  }).join('');
  let ballot='';
  if(vote){
   const leader=(wallet.view?.teams||[]).find(t=>t.id===vote.winner_team)?.name||'Команда-победитель';
   const strategy=vote.stage==='strategy';
   const items=strategy?(vote.target_name?STRATEGIES:STRATEGIES.filter(v=>v[0]==='support')):
    vote.strategy==='sabotage'?HINDRANCES:vote.strategy==='support'?BOOSTS:[];
   const seconds=Math.max(0,Math.ceil((Date.parse(vote.vote_ends_at||'')-Date.now()-(wallet.clockOffset||0))/1000));
   ballot='<section class="arcade-bonus-ballot"><small>ГОЛОСОВАНИЕ · '+(strategy?'ЭТАП 1 / 2':'ЭТАП 2 / 2')+'</small>'+
    '<h3>'+escape(strategy?'Выберите путь команды':'Выберите конкретный бонус')+'</h3>'+
    '<p>'+escape(leader)+' · '+seconds+' сек. · решение принимается большинством команды.</p>'+
    '<div class="arcade-bonus-ballot-options">'+items.map(([id,title,description])=>
     '<button type="button" data-wallet-boost-choice="'+id+'" '+(!canVote?'disabled':'')+
     ' class="'+(vote.my_choice===id?'selected':'')+'"><strong>'+escape(title)+'</strong><span>'+escape(description)+'</span>'+
     '<b>'+Math.round(Number(vote.counts?.[id]||0))+' голосов</b></button>').join('')+'</div>'+
    '<p class="arcade-bonus-ballot-note">'+(vote.can_vote?'До конца этапа вы можете изменить голос.':'Голосует команда-победитель.')+'</p></section>';
  }
  el.innerHTML='<div class="arcade-bonus-header"><h2>Командные бонусы</h2>'+
   '<p>После победы команда голосует за стратегию и конкретное усиление следующего раунда. Достижения не заменяют голосование.</p></div>'+
   ballot+(cards?'<details class="arcade-bonus-history"><summary>История достижений и эффектов · '+effects.length+'</summary><div class="arcade-bonus-list">'+cards+'</div></details>':'<p class="arcade-bonus-empty">Пока нет активных усилений.</p>');
  if(!el.dataset.voteBound){
   el.dataset.voteBound='true';
   el.addEventListener('click',async event=>{
    const item=event.target.closest('[data-wallet-boost-choice]');
    if(!item||item.disabled||wallet.voteBusy||!wallet.client||!wallet.roomId)return;
    wallet.voteBusy=true;item.disabled=true;
    try{
     const {error}=await wallet.client.rpc('qwiz_vote_boost',{p_room:wallet.roomId,p_choice:item.dataset.walletBoostChoice});
     if(error)throw error;
     if(ui.player&&!ui.player.closed)await fetchState(ui.player);
     else{
      const code=wallet.code;
      const data=await readSnapshot(wallet.client,code,()=>wallet.code===code);
      if(wallet.code===code)paintWallet(data);
     }
    }catch(error){const node=el.querySelector('.arcade-bonus-ballot-note');
     if(node)node.textContent=error?.message||'Голос не принят';}
    finally{wallet.voteBusy=false;if(item.isConnected)item.disabled=false}
   });
  }
 }
 async function readSnapshot(client,code,current=()=>true){
  const call=name=>client.rpc(name,{p_code:code});
  let result=await call('qwiz_party_arcade_read');
  if(result.error?.code==='PGRST202'||result.error?.code==='42883')result=await call('qwiz_party_arcade');
  if(result.error)throw result.error;
  if(result.data?._write_required&&current()){
   const prepared=await call('qwiz_arcade_prepare');
   if(prepared.error)throw prepared.error;
   if(current())result=await call('qwiz_party_arcade_read');
   if(result.error)throw result.error;
  }
  if(!current()||result.data?._write_required)throw Error('Раунд синхронизируется');
  return result.data;
 }
 async function syncWallet(s,ctx){
  if(!s?.code||!ctx?.client)return;
  wallet.phase=s.phase;wallet.code=s.code;wallet.roomId=s.room_id;wallet.client=ctx.client;
  wallet.teamId=s.me?.team_id;wallet.isHost=Boolean(s.host);
  wallet.effects=Array.isArray(s.team_effects)?s.team_effects:[];
  if(s.roulette_skip){wallet.view=null;paintWallet(null);return;}
  if(s.phase==='intermission'&&isArcade(s.activity)){
   if(ui.player?.view){wallet.clockOffset=ui.player.offset;paintWallet(ui.player.view)}
   return;
  }
  wallet.view=null;wallet.clockOffset=0;paintWallet(null);
 }
 // An interrupted mobile connection must not require a page reload.
 // Pending reads from the old connection cannot block or overwrite the new frame.
 window.addEventListener('offline',()=>{for(const tr of Object.values(ui))if(tr&&!tr.closed)suspendArcadeRead(tr);});
 window.addEventListener('online',()=>{
  for(const tr of Object.values(ui)){
   if(!tr||tr.closed)continue;
   // Only the visible scene needs a fresh snapshot; visibilitychange resumes
   // the others. Previously accepted taps must still be sent before expiry.
   if(!document.hidden)void fetchState(tr);
   if(tr.batch&&!tr.sending)void flush(tr);
  }
 });
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){for(const tr of Object.values(ui)){if(tr&&!tr.closed)fetchState(tr);}}});
 function voteWatchDelay(kind,code,normal,age=0){
  const tr=ui[kind],vote=tr?.view?.vote;
  if(!code||tr?.closed||tr?.code!==code||!vote?.open||vote.auto_vote_seconds!==60)return normal;
  const left=Date.parse(vote.full_vote_ends_at)-currentTime(tr);
  return left>0?Math.max(normal,Math.min(Math.round(normal*6.5),Math.max(0,age)+left+550)):normal;
 }
 return {voteWatchDelay,isArcade,mountPlayer,mountProjector,mountHost,hostSnapshot,readSnapshot,syncWallet,stop,previewArt:mode=>mode==='blitz'?rouletteArt(null,false):art(mode),rouletteMarkup,captainProgressMarkup,captainTileMarkup};
})();
