'use strict';
/* Shared room scene: the clock and results are server-owned; microphone readings stay local. */
globalThis.QwizNoiseRound=(()=>{
 const views=new Map();
 const isNoise=s=>s?.phase==='intermission'&&s.activity?.settings?.arcade_mode==='noise';
 const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const captions={waiting:'СИНХРОНИЗАЦИЯ',rules:'ПРАВИЛА',permission:'ПОДГОТОВКА',calibration:'КАЛИБРОВКА',measure:'ИДЁТ ЗАМЕР',change:'СМЕНА КОМАНД',settle:'ПРОВЕРКА РЕЗУЛЬТАТОВ',results:'ИТОГИ',done:'ЭТАП ЗАВЕРШЁН'};
 const steps=['rules','permission','calibration','measure','results'];
 const statuses={off:'',requesting:'Подтвердите доступ в браузере',ready:'Микрофон включён. Аудио не записывается.',denied:'Доступ не предоставлен. Замер не засчитывается.',unavailable:'Микрофон недоступен. Замер не засчитывается.',hidden:'Вкладка скрыта. Замер прерван.',interrupted:'Микрофон отключён. Замер прерван.'};
 const canConsent=(role,mode,phase)=>role!=='screen'&&(role!=='host'||mode==='hall')&&['rules','permission'].includes(phase);
 function presentation(role,d,st,teamId){
  const hall=d.mode==='hall',team=d.teams.find(x=>x.id===st.slot?.team),own=team&&String(team.id)===String(teamId);
  const mode=hall?'В аудитории':'По микрофонам участников';
  let title=mode,detail='',hint='';
  switch(st.phase){
   case 'waiting':title='Начинаем';detail='Ждём синхронизации комнаты.';break;
   case 'rules':
    title='Кто тише?';
    detail=hall?'Команды по очереди сохраняют тишину. Зачёт определяет один микрофон преподавателя.':'Все участники одновременно сохраняют тишину. Итог команды — среднее зачётных замеров.';
    hint=hall?'На замер каждой команды — '+d.seconds+' с. Остальные не шумят.':'Для зачёта нужны замеры не менее 80% состава команды. На замер — '+d.seconds+' с.';
    break;
   case 'permission':
    title=role==='screen'?'Подготовьте устройства':role==='host'&&!hall?'Участники подключают микрофоны':'Подготовка микрофона';
    detail=hall?(role==='host'?'Включите единственный зачётный микрофон.':role==='player'?'Ваш микрофон необязателен: он показывает только личный уровень.':'Преподаватель включает зачётный микрофон.'):(role==='host'||role==='screen'?'Участники разрешают доступ на своих устройствах.':'Разрешите доступ к микрофону до калибровки.');
    hint='Доступ запрашивается только по нажатию. Аудио не записывается.';break;
   case 'calibration':title='Тихий фон';detail='Не разговаривайте. Не перемещайте устройства.';hint='Калибровка определяет относительный порог тишины.';break;
   case 'change':title='Следующая команда';detail=team?.name||'Команда';hint='Приготовьтесь. Остальные сохраняют тишину.';break;
   case 'measure':
    title=hall?'Тишина в аудитории':'Сохраняйте тишину';
    detail=hall?'Сейчас: '+(team?.name||'Команда')+(role==='player'&&own?' · ваша команда':''):'Сохраняйте тишину до конца таймера.';
    hint=hall?(role==='player'&&!own?'Сейчас замер другой команды. Не мешайте ей.':'Не говорите и не трогайте микрофон.'):'Держите устройство неподвижно.';
    break;
   case 'settle':title='Замер завершён';detail='Проверяем полученные замеры.';hint='Результаты появятся автоматически.';break;
   case 'results':case 'done':title='Результаты команд';detail=d.cancelled?'Замер отменён.':'Чем выше процент времени в пределах тихого фона, тем лучше результат.';hint='Следующий этап откроется автоматически.';break;
  }
  return {mode,title,detail,hint};
 }
 function rankRows(rating){
  if(!Array.isArray(rating))return [];
  return rating.map((t,i)=>({...t,order:i,score:t.score==null||!Number.isFinite(Number(t.score))||Number(t.score)<0||Number(t.score)>100?null:Number(t.score)}))
   .sort((a,b)=>(b.score??-1)-(a.score??-1)||a.order-b.order)
   .reduce((rows,t,i)=>{const p=t.score===null?null:i&&rows[i-1].score===t.score?rows[i-1].place:i+1;rows.push({...t,place:p});return rows;},[]);
 }
 function stop(role){
  const v=views.get(role);if(!v)return;
  views.delete(role);v.closed=true;clearTimeout(v.poll);clearInterval(v.ticker);v.mic?.destroy();
 }
 function markup(){return '<section class="noise-round" aria-label="Шум и гам"><header class="noise-head"><div><p class="noise-kicker">Командное испытание</p><h2>Шум и гам</h2><p class="noise-mode" data-noise-mode></p></div><div class="noise-clockbox"><span>Осталось</span><strong class="noise-clock" data-noise-clock>—</strong></div></header><div class="noise-progress" data-noise-progress aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><div class="noise-body"><p class="noise-phase" data-noise-phase role="status">Подключаем игру</p><h3 data-noise-title>Синхронизация</h3><p class="noise-detail" data-noise-detail></p><p class="noise-hint" data-noise-hint></p><div class="noise-visual" data-noise-visual hidden><div class="noise-meter-label"><span data-noise-meter-label>Локальный уровень</span><span>Порог</span></div><div class="noise-meter" aria-hidden="true">'+Array.from({length:12},()=>'<i></i>').join('')+'</div><p class="noise-live" data-noise-live></p></div><button class="noise-allow" type="button" data-noise-allow hidden>Включить микрофон</button><p class="noise-status" data-noise-status role="status" hidden></p><div class="noise-ranks" data-noise-ranks hidden></div></div></section>';}
 function text(node,value){if(node.textContent!==value)node.textContent=value;}
 function mount(role,el,s,client){
  if(!isNoise(s)||!el||!client){stop(role);return false;}
  const marker=s.activity.settings._noise_attempt||'pending';let v=views.get(role);
  if(v?.el===el&&v.marker===marker&&v.code===s.code&&el.contains(v.root)){v.pauseHint=!!s.paused;v.teamId=s.me?.team_id;return true;}
  stop(role);el.hidden=false;el.innerHTML=markup();
  const root=el.firstElementChild,$=x=>root.querySelector('[data-noise-'+x+']');
  root.dataset.role=role;
  v={role,el,root,marker,preview:!!s.activity.settings.noise_preview,code:s.code,teamId:s.me?.team_id,
   clock:$('clock'),mode:$('mode'),progress:$('progress'),phase:$('phase'),title:$('title'),detail:$('detail'),hint:$('hint'),visual:$('visual'),meterLabel:$('meter-label'),live:$('live'),allow:$('allow'),status:$('status'),ranks:$('ranks'),
   bars:[...root.querySelectorAll('.noise-meter i')],levels:[],micState:'off',sent:new Set(),nextSend:new Map(),closed:false,offset:0,source:crypto.randomUUID(),client,pauseHint:!!s.paused};
  views.set(role,v);v.allow.addEventListener('click',()=>void consent(v));
  v.ticker=setInterval(()=>paint(v),100);void poll(v);return true;
 }
 async function request(v,method,data){
  const r=await v.client.rpc(method,data);if(r?.error)throw Error(r.error.message||'Связь недоступна');return r?.data;
 }
 function serverNow(v){return v.preview?Date.parse(v.snapshot.now):Date.now()+v.offset;}
 function phase(v){return QwizNoiseScore.phaseAt(v.schedule,serverNow(v));}
 function resetMeter(v){
  v.levels=[];for(const bar of v.bars){bar.style.setProperty('--level',.08);bar.classList.remove('is-loud');}
  text(v.live,'Ожидаем показания');
 }
 async function consent(v){
  if(v.closed||v.preview||!v.snapshot||v.error||v.missing||v.pauseHint||v.snapshot.paused||v.snapshot.cancelled||v.claiming||v.mic||!canConsent(v.role,v.snapshot.mode,phase(v).phase))return;
  const capture=v.capture,attempt=v.snapshot.attempt;
  const mic=QwizNoiseMic.create({
   onState(state){v.micState=state;if(['hidden','interrupted'].includes(state))capture.invalidate(Date.now()+v.offset);},
   onSample(frame){
    if(v.closed||v.capture!==capture)return;
    const level=capture.add(frame,performance.timeOrigin+frame.end+v.offset);if(!level)return;
    v.levels.push(level);v.levels.splice(0,Math.max(0,v.levels.length-12));
    v.bars.forEach((bar,i)=>{const x=v.levels[i+v.levels.length-12];bar.style.setProperty('--level',x?Math.min(1,Math.max(.08,.5+(x.relativeDb-3)/26)):.08);bar.classList.toggle('is-loud',!!x?.loud);});
    text(v.live,level.loud?'Выше порога тишины':'В пределах тихого фона');
   },
  });v.mic=mic;
  if(!await mic.start()||v.closed||v.mic!==mic)return;
  if(!canConsent(v.role,v.snapshot.mode,phase(v).phase)||v.snapshot.cancelled||v.pauseHint||v.snapshot.paused){mic.stop();v.note='Время подготовки истекло. Замер не начат.';return;}
  if(v.role==='host'){
   v.claiming=true;
   let claimed=false;try{claimed=await request(v,'qwiz_noise_claim',{p_attempt:attempt,p_instance:v.source})===true;}catch{}finally{v.claiming=false;}
   if(v.closed||v.mic!==mic)return;
   v.claimed=claimed;
   if(!claimed){mic.stop('unavailable');v.note='Зачётный микрофон уже выбран или время подготовки истекло.';}
  }
 }
 async function poll(v){
  if(v.closed)return;const t0=Date.now();
  try{
   const data=await request(v,'qwiz_noise_snapshot',{p_code:v.code});if(v.closed)return;
   if(data){
    v.offset=Date.parse(data.now)-(t0+Date.now())/2;if(!Number.isFinite(v.offset))v.offset=0;
    if(!v.snapshot||v.snapshot.attempt!==data.attempt||v.snapshot.start!==data.start){
     if(v.snapshot){v.mic?.destroy();v.mic=null;v.micState='off';v.sent.clear();v.nextSend.clear();v.claimed=false;v.note='';v.lastPhase=null;v.ranking=undefined;resetMeter(v);}
     v.schedule=QwizNoiseScore.timeline(Date.parse(data.start),data.mode,data.teams.map(t=>t.id),data.seconds);
     v.capture=QwizNoiseCapture.create(v.schedule);
    }
    v.snapshot=data;v.missing=false;
    if(data.paused||data.cancelled){v.capture.invalidate(serverNow(v));v.mic?.stop();}
   }else{v.missing=true;if(v.snapshot){v.capture.invalidate(Date.now()+v.offset);v.mic?.stop();}}
   v.error=false;
  }catch{v.error=true;}
  finally{if(!v.closed){paint(v);v.poll=setTimeout(()=>void poll(v),v.schedule?(Date.now()+v.offset>=v.schedule.results?650:Math.min(2000,Math.max(300,v.schedule.results-(Date.now()+v.offset)))):850);}}
 }
 async function submit(v,slot){
  if(v.sent.has(slot.index)||Date.now()<(v.nextSend.get(slot.index)||0)||v.preview||v.role==='screen'||v.role==='host'&&!v.claimed||v.role==='player'&&v.snapshot.mode!=='devices')return;
  const counts=v.capture.snapshot(slot.index);if(!counts)return;
  const attempt=v.snapshot.attempt;v.sent.add(slot.index);v.nextSend.set(slot.index,Date.now()+300);
  try{const accepted=await request(v,'qwiz_noise_submit',{p_attempt:attempt,p_slot:slot.index,p_quiet:counts.quiet,p_observed:counts.observed,p_instance:v.source});
   if(accepted===false&&!v.closed&&v.snapshot.attempt===attempt){v.sent.delete(slot.index);v.note='Ожидаем подтверждения замера сервером.';}else if(accepted===true)v.note='';
  }catch{if(!v.closed&&v.snapshot.attempt===attempt)v.sent.delete(slot.index);}
 }
 function renderRanks(v,d){
  const key=JSON.stringify([d.cancelled,d.rating,v.teamId]);if(v.ranking===key)return;v.ranking=key;
  const rows=rankRows(d.rating);v.ranks.innerHTML=d.cancelled?'<p class="noise-empty">Зачёт отменён. Рейтинг не рассчитывается.</p>':!Array.isArray(d.rating)?'<p class="noise-empty">Ожидаем подтверждения результатов сервером.</p>':!rows.length?'<p class="noise-empty">Нет команд для зачёта.</p>':rows.map(t=>{
   const own=v.role==='player'&&String(t.id)===String(v.teamId),valid=t.score!==null,coverage=d.mode==='devices'&&Number.isFinite(Number(t.valid))&&Number.isFinite(Number(t.total))?' · '+Number(t.valid)+' из '+Number(t.total)+' замеров':'';
   return '<div class="noise-rank'+(t.place===1?' is-leader':'')+(own?' is-mine':'')+'"><span class="noise-place">'+(t.place??'—')+'</span><div class="noise-team"><strong>'+esc(t.name)+'</strong><small>'+esc((own?'Ваша команда':t.place===1?'Лидер':valid?'Зачёт':'Нет зачёта')+coverage)+'</small></div><strong class="noise-score">'+(valid?t.score.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%':'—')+'</strong>'+(valid?'<div class="noise-rank-track" aria-hidden="true"><i style="--score:'+t.score+'%"></i></div>':'')+'</div>';
  }).join('');
 }
 function paint(v){
  if(v.closed||!v.root.isConnected){stop(v.role);return;}
  if(!v.snapshot||v.missing){text(v.phase,v.error?'НЕТ СВЯЗИ':v.missing&&v.snapshot?'ЭТАП ЗАВЕРШЁН':'СИНХРОНИЗАЦИЯ');text(v.title,v.error?'Восстанавливаем связь':v.missing&&v.snapshot?'Ожидаем следующий этап':'Подключаем игру');text(v.clock,'—');v.allow.hidden=true;v.visual.hidden=true;v.ranks.hidden=true;v.status.hidden=true;text(v.detail,'');text(v.hint,'');return;}
  const d=v.snapshot,st=phase(v),now=serverNow(v),paused=d.paused||v.pauseHint;
  const ending=['results','done'].includes(st.phase),blocked=paused||d.cancelled;
  v.root.dataset.phase=st.phase;v.root.dataset.paused=String(paused);
  if(blocked){v.mic?.stop();v.capture.invalidate(now);}
  if(v.lastPhase!==st.phase||v.lastSlot!==st.slot?.index){resetMeter(v);v.lastPhase=st.phase;v.lastSlot=st.slot?.index;}
  if(v.micState==='requesting'&&!canConsent(v.role,d.mode,st.phase)){v.mic?.stop();v.note='Время подготовки истекло. Замер не начат.';}
  const p=presentation(v.role,d,st,v.teamId);
  text(v.mode,p.mode);text(v.phase,paused?'ПАУЗА':d.cancelled?'ЗАМЕР ОТМЕНЁН':captions[st.phase]);
  text(v.clock,paused||d.cancelled||st.phase==='done'?'—':Math.max(0,Math.ceil((st.end-now)/1000))+' с');
  text(v.title,paused?'Игра на паузе':d.cancelled?'Нет зачёта':p.title);
  text(v.detail,paused?'Замер прерван. Дождитесь продолжения игры.':d.cancelled?'Результаты этой попытки не засчитываются.':p.detail);
  text(v.hint,blocked?'':p.hint);
  const progress=st.phase==='change'?3:st.phase==='settle'||st.phase==='done'?4:steps.indexOf(st.phase);
  [...v.progress.children].forEach((x,i)=>{x.classList.toggle('is-complete',i<progress);x.classList.toggle('is-current',i===progress);});
  const showMeter=!blocked&&st.phase==='measure'&&(v.preview||v.micState==='ready');
  v.visual.hidden=!showMeter;
  text(v.meterLabel,v.preview?'Демонстрация':d.mode==='hall'&&v.role==='host'&&v.claimed?'Зачётный микрофон':'Локальный уровень');
  if(v.preview&&showMeter){
   for(const [i,bar] of v.bars.entries()){bar.style.setProperty('--level',i===7?.8:.15+(i*7%11)/40);bar.classList.toggle('is-loud',i===7);}
   text(v.live,'Пример уровня относительно порога');
  }
  v.allow.hidden=v.preview||blocked||v.error||!!v.mic||!canConsent(v.role,d.mode,st.phase);
  text(v.allow,d.mode==='hall'&&v.role==='player'?'Включить личный индикатор':'Включить микрофон');
  const micStatus=d.mode==='hall'&&v.role==='player'&&['denied','unavailable','hidden','interrupted'].includes(v.micState)?'Личный индикатор недоступен. На командный зачёт это не влияет.':statuses[v.micState];
  const status=v.preview?'Предпросмотр · микрофон отключён':v.error?'Связь прервана. Восстанавливаем синхронизацию.':v.note||micStatus||(!blocked&&!ending&&st.phase==='measure'&&v.role==='screen'?'Результаты появятся после замера.':'');
  text(v.status,status);v.status.hidden=!status;
  if(!blocked&&!v.preview&&v.role!=='screen'&&v.mic){
   for(const slot of v.schedule.slots)if(now>=slot.end+300&&now<slot.end+1700)void submit(v,slot);
   if(now>=(v.schedule.slots.at(-1)?.end??v.schedule.measurement)+550&&v.micState!=='off')v.mic.stop();
  }
  v.ranks.hidden=!ending||paused;if(ending&&!paused)renderRanks(v,d);
 }
 return Object.freeze({isNoise,mount,stop,markup,presentation,rankRows,canConsent});
})();
