'use strict';
globalThis.QwizNoiseRound=(()=>{
 const views=new Map();
 const isNoise=s=>s?.phase==='intermission'&&s.activity?.settings?.arcade_mode==='noise';
 const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const captions={waiting:'СИНХРОНИЗАЦИЯ',rules:'ПРАВИЛА · 10 СЕКУНД',permission:'ПОДГОТОВКА',calibration:'КАЛИБРОВКА',measure:'ИДЁТ ЗАМЕР',change:'СМЕНА КОМАНД',settle:'СЧИТАЕМ РЕЗУЛЬТАТ',results:'ИТОГИ',done:'ЭТАП ЗАВЕРШЁН'};
 const statuses={off:'',requesting:'Ожидаем разрешение браузера',ready:'Микрофон включён · без записи',denied:'Без микрофона · зритель',unavailable:'Микрофон недоступен',hidden:'Вкладка скрыта · замер прерван',interrupted:'Микрофон отключён · замер прерван'};
 function stop(role){
  const v=views.get(role);if(!v)return;
  views.delete(role);v.closed=true;clearTimeout(v.poll);clearInterval(v.ticker);v.mic?.destroy();v.abort?.abort();
 }
 function markup(){return '<section class="noise-round" aria-label="Шум и гам"><div class="noise-head"><div><p class="noise-kicker">QWIZ-TWIST · КОМАНДНОЕ ИСПЫТАНИЕ</p><h2>Шум и гам</h2></div><strong class="noise-clock" data-noise-clock>—</strong></div><p class="noise-phase" data-noise-phase role="status">Подключаем игру</p><p class="noise-detail" data-noise-detail></p><div class="noise-meter" aria-hidden="true">'+Array.from({length:12},()=>'<i></i>').join('')+'</div><p class="noise-live" data-noise-live></p><button class="noise-allow" type="button" data-noise-allow hidden>Включить микрофон</button><p class="noise-status" data-noise-status role="status"></p><div class="noise-ranks" data-noise-ranks hidden></div></section>';}
 function text(node,value){if(node.textContent!==value)node.textContent=value;}
 function mount(role,el,s,client){
  if(!isNoise(s)||!el||!client){stop(role);return false;}
  const marker=s.activity.settings._noise_attempt||'pending';
  let v=views.get(role);
  if(v?.el===el&&v.marker===marker&&v.code===s.code&&el.contains(v.root)){v.pauseHint=!!s.paused;return true;}
  stop(role);el.hidden=false;el.innerHTML=markup();
  const root=el.firstElementChild,$=x=>root.querySelector('[data-noise-'+x+']');
  v={role,el,root,marker,preview:!!s.activity.settings.noise_preview,code:s.code,clock:$('clock'),phase:$('phase'),detail:$('detail'),live:$('live'),allow:$('allow'),status:$('status'),ranks:$('ranks'),
   bars:[...root.querySelectorAll('.noise-meter i')],levels:[],micState:'off',sent:new Set(),closed:false,offset:0,source:crypto.randomUUID(),client,pauseHint:!!s.paused};
  views.set(role,v);
  v.allow.addEventListener('click',()=>void consent(v));
  v.ticker=setInterval(()=>paint(v),100);void poll(v);
  return true;
 }
 async function request(v,method,data){
  const r=await v.client.rpc(method,data);
  if(r?.error)throw Error(r.error.message||'Связь недоступна');
  return r?.data;
 }
 async function consent(v){
  if(v.closed||v.preview||!v.snapshot||v.role==='screen'||v.claiming||v.mic||!['rules','permission'].includes(phase(v).phase))return;
  if(v.role==='host'&&v.snapshot.mode!=='hall')return;
  // Request on the original click, before any asynchronous server claim.
  const capture=v.capture;
  v.mic=QwizNoiseMic.create({
   onState(state){v.micState=state;if(['hidden','interrupted'].includes(state))capture.invalidate(Date.now()+v.offset);},
   onSample(frame){
    const level=capture.add(frame,performance.timeOrigin+frame.end+v.offset);
    if(!level)return;
    v.levels.push(level);v.levels.splice(0,Math.max(0,v.levels.length-12));
    v.bars.forEach((bar,i)=>{
     const x=v.levels[i+v.levels.length-12];
     bar.style.setProperty('--level',x?Math.min(1,Math.max(.08,.35+x.relativeDb/26)):.08);
     bar.classList.toggle('is-loud',!!x?.loud);
    });
    text(v.live,level.loud?'Громче фона':'Тише порога');
   },
  });
  if(!await v.mic.start()||v.closed)return;
  if(v.role==='host'){
   v.claiming=true;
   try{v.claimed=await request(v,'qwiz_noise_claim',{p_attempt:v.snapshot.attempt,p_instance:v.source});}
   catch{v.claimed=false;}finally{v.claiming=false;}
   if(!v.claimed){v.mic.stop('unavailable');v.note='Зачётный микрофон уже выбран или время подготовки истекло.';}
  }
 }
 async function poll(v){
  if(v.closed)return;
  const t0=Date.now();
  try{
   const data=await request(v,'qwiz_noise_snapshot',{p_code:v.code});
   if(v.closed)return;
   if(data){
    v.offset=Date.parse(data.now)-(t0+Date.now())/2;if(!Number.isFinite(v.offset))v.offset=0;
    if(!v.snapshot||v.snapshot.attempt!==data.attempt||v.snapshot.start!==data.start){
     if(v.snapshot){v.mic?.destroy();v.mic=null;v.micState='off';v.sent.clear();v.claimed=false;v.levels=[];}
     v.schedule=QwizNoiseScore.timeline(Date.parse(data.start),data.mode,data.teams.map(t=>t.id),data.seconds);
     v.capture=QwizNoiseCapture.create(v.schedule);
    }
    v.snapshot=data;
    if(data.paused||data.cancelled){v.capture.invalidate(Date.now()+v.offset);v.mic?.stop();}
   }else if(v.snapshot){v.mic?.stop();v.note='Этап завершён.';}
   v.error=false;
  }catch{v.error=true;}
  finally{if(!v.closed){paint(v);v.poll=setTimeout(()=>void poll(v),v.schedule?(Date.now()+v.offset>=v.schedule.results?900:Math.min(4500,Math.max(300,v.schedule.results-(Date.now()+v.offset)))):850);}}
 }
 function phase(v){return QwizNoiseScore.phaseAt(v.schedule,Date.now()+v.offset);}
 async function submit(v,slot){
  if(v.sent.has(slot.index))return;
  v.sent.add(slot.index);
  if(!v.claimed&&v.role==='host'||v.role==='player'&&v.snapshot.mode!=='devices')return;
  const counts=v.capture.snapshot(slot.index);
  if(!counts)return;
  try{
   await request(v,'qwiz_noise_submit',{p_attempt:v.snapshot.attempt,p_slot:slot.index,
    p_quiet:counts.quiet,p_observed:counts.observed,p_instance:v.source});
  }catch{if(!v.closed)v.sent.delete(slot.index);}
 }
 function paint(v){
  if(v.closed||!v.root.isConnected){stop(v.role);return;}
  if(!v.snapshot){text(v.phase,v.error?'Не удалось подключить замер':'Подключаем игру');return;}
  const d=v.snapshot,st=phase(v),now=Date.now()+v.offset,paused=d.paused||v.pauseHint;
  v.root.dataset.phase=st.phase;
  if(paused){v.mic?.stop();v.capture.invalidate(now);}
  const mode=d.mode==='hall'?'В аудитории':'По микрофонам игроков';
  text(v.phase,paused?'ПАУЗА':captions[st.phase]);
  text(v.clock,paused?'—':Math.max(0,Math.ceil((st.end-now)/1000))+' с');
  let detail=mode;
  if(st.phase==='rules')detail=d.mode==='hall'?'Молчим по очереди. В зачёт идёт один микрофон ведущего.':'Держите тишину. Командный результат — среднее по участникам.';
  else if(st.phase==='permission')detail=v.role==='screen'?'Разрешите микрофон на устройстве, если участвуете.':'Предоставьте доступ до начала калибровки.';
  else if(st.phase==='calibration')detail='Положите устройство неподвижно. Измеряем спокойный фон.';
  else if(st.slot?.team)detail=(st.phase==='change'?'Следующая команда: ':'Сейчас: ')+(d.teams.find(x=>x.id===st.slot.team)?.name||'Команда');
  else if(st.phase==='measure')detail='Сохраняйте тишину до конца таймера.';
  else if(st.phase==='results')detail=d.cancelled?'Замер отменён после паузы.':'Процент времени в пределах тихого фона.';
  text(v.detail,detail);
  if(v.preview&&st.phase==='measure'){
   for(const [i,bar] of v.bars.entries()){bar.style.setProperty('--level',i===7?.8:.15+(i*7%11)/40);bar.classList.toggle('is-loud',i===7);}
  }
  v.allow.hidden=v.preview||paused||d.cancelled||v.role==='screen'||v.role==='host'&&d.mode!=='hall'||!['rules','permission'].includes(st.phase)||!!v.mic;
  text(v.status,v.preview?'Демонстрация · микрофон отключён':v.note||statuses[v.micState]||'');
  if(!paused&&!d.cancelled&&v.role!=='screen'&&v.mic){
   for(const slot of v.schedule.slots)if(now>=slot.end+300&&now<slot.end+1700)void submit(v,slot);
   if(now>=(v.schedule.slots.at(-1)?.end??v.schedule.measurement)+550&&v.micState!=='off')v.mic.stop();
  }
  if(st.phase==='results'||st.phase==='done'){
   const rating=JSON.stringify(d.rating??null);
   if(v.ranking!==rating){v.ranking=rating;v.ranks.hidden=false;v.ranks.innerHTML=(d.rating||[]).map(t=>'<div class="noise-rank"><span>'+esc(t.name)+'</span><meter min="0" max="100" value="'+Number(t.score||0)+'" aria-label="Зачётный процент"></meter><strong>'+(t.score===null?'Нет зачёта':Number(t.score).toLocaleString('ru-RU')+'%')+'</strong></div>').join('')||'<p>Ожидаем итогов.</p>';}
  }
 }
 return Object.freeze({isNoise,mount,stop,markup});
})();
