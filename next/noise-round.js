'use strict';
/* Shared room scene: the clock and results are server-owned; microphone readings stay local. */
globalThis.QwizNoiseRound=(()=>{
 const views=new Map();
 // Optional, trusted deployment configuration only. Never accept a module
 // URL or digest from a room snapshot, URL query, or participant.
 const scriptSrc=globalThis.document?.currentScript?.src;
 const maxWasmBytes=256*1024,wasmTimeout=1800;
 let wasmLoad=null;
 function rustConfig(){
  const c=globalThis.QwizRustClient;
  if(c?.enabled!==true||typeof WebAssembly!=='object')return null;
  if(c.noiseModule instanceof WebAssembly.Module)return {module:c.noiseModule};
  if(typeof c.noiseSha256!=='string'||!/^[a-f0-9]{64}$/.test(c.noiseSha256))return null;
  return {digest:c.noiseSha256};
 }
 function readyRust(){
  const c=rustConfig();
  return c?.module||(c?.digest&&wasmLoad?.digest===c.digest?wasmLoad.module:null)||null;
 }
 function prepareRust(){
  const config=rustConfig();
  if(!config)return Promise.resolve(null);
  if(config.module)return Promise.resolve(config.module);
  const digest=config.digest;
  if(wasmLoad?.digest===digest)return wasmLoad.promise;
  // No repeated retries during gameplay, even on network or digest failure.
  const entry={digest,module:null,promise:null};wasmLoad=entry;
  const controller=new AbortController();
  let timer,expired=false;
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>{expired=true;controller.abort();resolve(null);},wasmTimeout);});
  async function load(){
   if(!scriptSrc||!globalThis.crypto?.subtle||!globalThis.location)return null;
   const url=new URL('./qwiz_core.wasm',scriptSrc);
   if(url.origin!==location.origin||!['https:','http:'].includes(url.protocol))return null;
   const response=await fetch(url.href,{signal:controller.signal,redirect:'error',credentials:'omit',cache:'force-cache'});
   if(!response.ok||response.redirected||!response.body||expired)return null;
   const advertised=Number(response.headers.get('content-length'));
   if(advertised>maxWasmBytes){controller.abort();return null;}
   const reader=response.body.getReader(),chunks=[];
   let length=0;
   try{
    while(true){
     const {done,value}=await reader.read();
     if(done)break;
     length+=value.byteLength;
     if(expired||length>maxWasmBytes){controller.abort();return null;}
     chunks.push(value);
    }
   }finally{reader.releaseLock();}
   if(expired||length===0)return null;
   const bytes=new Uint8Array(length);
   let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
   if(expired||hash!==digest)return null;
   const module=await WebAssembly.compile(bytes);
   if(expired)return null;
   const exports=new Set(WebAssembly.Module.exports(module).map(x=>x.name));
   if(!['memory','qwiz_frame_ptr','qwiz_noise_clock_init','qwiz_noise_clock_phase','qwiz_capture_init','qwiz_capture_add','qwiz_capture_base','qwiz_capture_snapshot','qwiz_capture_diagnostic','qwiz_capture_invalidate','qwiz_block_ptr','qwiz_meter_reset','qwiz_meter_push','qwiz_meter_power','qwiz_meter_peak'].every(k=>exports.has(k)))return null;
   return module;
  }
  entry.promise=Promise.race([load().catch(()=>null),deadline]).then(module=>{
   if(wasmLoad!==entry||rustConfig()?.digest!==digest)return null;
   entry.module=module;return module;
  }).finally(()=>clearTimeout(timer));
  return entry.promise;
 }
 const isNoise=s=>s?.phase==='intermission'&&s.activity?.settings?.arcade_mode==='noise';
 const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const captions={waiting:'СИНХРОНИЗАЦИЯ',rules:'ПРАВИЛА',permission:'ПОДГОТОВКА',calibration:'КАЛИБРОВКА',measure:'ИДЁТ ЗАМЕР',change:'СМЕНА КОМАНД',settle:'ПРОВЕРКА РЕЗУЛЬТАТОВ',results:'ИТОГИ',done:'ЭТАП ЗАВЕРШЁН'};
 const steps=['rules','permission','calibration','measure','results'];
 // Local clock drives the scene. The lightweight RPC only verifies the attempt,
 // pause/cancel state and final scores. Spread requests between clients.
 function pollDelay(v,now,random=Math.random){
  const jitter=Math.floor(random()*900);
  if(v.preview)return v.schedule?(now>=v.schedule.results?650:Math.min(2000,Math.max(300,v.schedule.results-now))):850;
  if(v.failures)return Math.min(12000,1500*2**Math.min(3,v.failures-1))+jitter;
  if(v.missing&&v.snapshot)return null;
  if(!v.schedule)return 1000+jitter;
  const d=v.snapshot,s=v.schedule;
  if(d?.paused||v.pauseHint)return 4000+jitter;
  if(now>=s.done)return null;
  if(now>=s.results)return Array.isArray(d?.rating)?null:1000+jitter;
  // Always make a read just after the authoritative result boundary.
  return Math.min(4500+jitter,Math.max(250,s.results-now+150+Math.floor(random()*650)));
 }
 function healthy(role,code){
  const v=views.get(role);
  return !!(v&&!v.closed&&!v.preview&&v.code===code&&v.snapshot&&!v.error&&!v.missing&&!v.pauseHint&&!v.snapshot.paused&&serverNow(v)<v.schedule.done&&
    (Date.now()-v.lastGood<11000||Array.isArray(v.snapshot.rating)));
 }
 function boundary(v,kind){
  if(v.preview||v.boundary===kind)return;
  v.boundary=kind;
  document.dispatchEvent(new CustomEvent('qwiz-noise-boundary',{detail:{role:v.role,code:v.code,kind}}));
 }
 function queuePoll(v,delay){
  clearTimeout(v.poll);v.poll=null;
  if(v.closed||delay==null)return;
  v.poll=setTimeout(()=>{v.poll=null;void poll(v);},delay);
 }
 function wake(v){
  if(v.closed||v.preview||v.polling)return;
  queuePoll(v,150+Math.floor(Math.random()*350));
 }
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
  views.delete(role);v.closed=true;clearTimeout(v.poll);clearInterval(v.ticker);v.pollController?.abort();document.removeEventListener('visibilitychange',v.visibility);v.mic?.destroy();
 }
 const micIcon='<svg viewBox="0 0 96 96" fill="none" aria-hidden="true"><rect x="35" y="12" width="26" height="44" rx="13" fill="#e8dfff" stroke="currentColor" stroke-width="3"/><path d="M25 44v3a23 23 0 0 0 46 0v-3M48 70v14m-14 0h28" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M13 38v13m70-13v13" stroke="#b28ef2" stroke-width="3" stroke-linecap="round"/></svg>';
 const controls=()=>'<button class="noise-allow primary" type="button" data-noise-allow hidden>Включить микрофон</button><p class="arcade-alert noise-status" data-noise-status role="status" hidden></p>';
 function setupRules(role,d,phase){
  const hall=d.mode==='hall',p=presentation(role,d,{phase});
  if(phase==='rules')return {rules:{title:'Шум и гам',rows:[
    ['Кто играет',hall?'Команды по очереди. Зачётный микрофон у преподавателя.':'Все участники одновременно.'],
    ['Что делать','Сохраняйте тишину. На замер — '+d.seconds+' сек.'+(hall?' Остальные команды не шумят.':' Не трогайте телефон.')],
    ['Каков результат',hall?'Побеждает команда с наибольшей долей времени в тишине.':'Побеждает команда с наибольшим средним процентом тишины. Нужны замеры 80% состава.']
   ]},clockLabel:'ДО ПОДГОТОВКИ',eyebrow:'КВИЗ-ПРИЗ · ПРАВИЛА ИГРЫ',foot:'После отсчёта — настройка микрофона.'};
  if(phase==='permission')return {rules:{title:'Настройка микрофона',rows:[
    ['Микрофон',p.detail],['Доступ',canConsent(role,d.mode,phase)?'Нажмите кнопку и разрешите доступ в браузере.':'Дождитесь подключения.'],['Далее','3 секунды тихого фона для калибровки. Аудио не записывается.']
   ]},clockLabel:'ДО КАЛИБРОВКИ',eyebrow:'КВИЗ-ПРИЗ · ПОДГОТОВКА',foot:'Калибровка начнётся автоматически.'};
  return {rules:{title:'Калибровка микрофона',rows:[
    ['Тишина','Не разговаривайте и не перемещайте устройства.'],['Тихий фон','Определяем относительный порог тишины.'],['Далее','Замер начнётся автоматически.']
   ]},clockLabel:'ДО НАЧАЛА',eyebrow:'КВИЗ-ПРИЗ · КАЛИБРОВКА',foot:'Сохраняйте тишину до конца игры.'};
 }
 // Display uses the actual microphone power independently of score acceptance.
 function signalLevel(frame,measured){
  if(!Number.isFinite(frame?.power)||frame.power<0)return null;
  const db=Math.max(-90,Math.min(0,10*Math.log10(Math.max(1e-12,frame.power))));
  return {db,height:Math.max(.035,Math.min(1,(db+85)/85)),loud:measured?.loud,scored:!!measured};
 }
 function paintSignal(v){
  const level=v.levels.at(-1);
  if(!level)return;
  v.bars.forEach((bar,i)=>{
   const x=v.levels[i+v.levels.length-12];
   bar.style.setProperty('--level',x?.height??.035);
   bar.classList.toggle('is-loud',x?.loud===true);
  });
  text(v.threshold,Math.round(level.db)+' dBFS');
  text(v.live,level.scored?(level.loud?'Выше порога тишины':'В пределах тихого фона'):'Сигнал микрофона · уровень не равен зачёту');
 }
 const meterMarkup=()=> '<div class="noise-visual" data-noise-visual hidden><div class="noise-meter-label"><span data-noise-meter-label>Локальный уровень</span><span data-noise-threshold>Порог</span></div><div class="noise-meter" aria-hidden="true">'+Array.from({length:12},()=>'<i></i>').join('')+'</div><p class="noise-live" data-noise-live></p></div>';
 function meterMode(v,st,blocked){
  if(blocked||!['permission','calibration','measure'].includes(st.phase))return 'hidden';
  if(v.role==='screen'||v.role==='host'&&v.snapshot?.mode==='devices')return 'hidden';
  if(v.preview)return 'preview';
  if(v.micState==='ready')return 'local';
  return st.phase==='permission'?'hidden':'idle';
 }
 function markup(role='player'){return '<section class="noise-round arcade-shell arcade-'+role+(role==='screen'?' arcade-projection':'')+'" aria-label="Шум и гам"><header class="arcade-head"><div><span class="arcade-kicker">КВИЗ-ПРИЗ · КОМАНДНОЕ ИСПЫТАНИЕ</span><h2>Шум и гам</h2></div><span class="arcade-countdown"><strong data-noise-clock>—</strong><small> сек.</small></span></header><p class="arcade-lead noise-mode" data-noise-mode></p><div class="arcade-scene noise-scene"><div class="noise-symbol">'+micIcon+'</div><span class="arcade-kicker noise-phase" data-noise-phase role="status">СИНХРОНИЗАЦИЯ</span><h3 data-noise-title>Подключаем игру</h3><p class="noise-detail" data-noise-detail></p><p class="noise-hint" data-noise-hint></p>'+meterMarkup()+'</div>'+controls()+'</section>';}
 function resultsMarkup(role){
  const screen=role==='screen';
  return '<section class="noise-round '+(screen?'projection-round-results':'round-results-page is-arcade')+'" aria-label="Итоги мини-игры"><span class="'+(screen?'projection-eyebrow':'eyebrow')+'" data-noise-phase>ИТОГИ</span><h1 data-noise-title>Итоги мини-игры</h1><p class="round-results-note">Шум и гам · процент тишины</p><div class="round-self-summary noise-self" data-noise-self hidden></div><div class="'+(screen?'projection-round-columns':'round-results-grid')+' noise-result-columns"><section aria-label="Результаты команд"><h2>Команды <small>· % тишины</small></h2><div data-noise-ranks></div></section></div><p class="noise-next '+(screen?'':'round-results-next')+'">Следующий этап через <strong data-noise-clock>—</strong> сек.</p></section>';
 }
 function text(node,value){if(node&&node.textContent!==value)node.textContent=value;}
 function hidden(node,value){if(node&&node.hidden!==value)node.hidden=value;}
 function bind(v){
  const $=x=>v.root.querySelector('[data-noise-'+x+']');
  for(const k of ['clock','mode','phase','title','detail','hint','visual','live','allow','status','ranks','self'])v[k]=$(k);
  v.meterLabel=$('meter-label');v.threshold=$('threshold');v.bars=[...v.root.querySelectorAll('.noise-meter i')];
  v.allow?.addEventListener('click',()=>void consent(v));
 }
 function scene(v,key,d){
  if(v.scene===key)return;
  const template=document.createElement('template');
  if(['rules','permission','calibration'].includes(key)){
   const opts=setupRules(v.role,d,key);
   template.innerHTML=QwizStage.miniRulesMarkup('noise',0,'',opts);
   const root=template.content.firstElementChild;
   root.classList.add('noise-round');
   root.querySelector('.mini-rules-timer strong').setAttribute('data-noise-clock','');
   root.querySelector('.mini-rules-title>span').setAttribute('data-noise-phase','');
   root.querySelector('.mini-rules-title h1').setAttribute('data-noise-title','');
   root.insertAdjacentHTML('beforeend',(key==='rules'?'':meterMarkup())+controls());
  }else template.innerHTML=key==='results'?resultsMarkup(v.role):markup(v.role);
  const next=template.content.firstElementChild;next.dataset.role=v.role;
  v.root.replaceWith(next);v.root=next;v.scene=key;v.ranking=undefined;bind(v);
  if(v.role==='screen')document.dispatchEvent(new Event('qwiz-noise-layout'));
 }
 function mount(role,el,s,client){
  if(!isNoise(s)||!el||!client){stop(role);return false;}
  const marker=s.activity.settings._noise_attempt||'pending';let v=views.get(role);
  if(v?.el===el&&v.marker===marker&&v.code===s.code&&el.contains(v.root)){const changed=v.pauseHint!==!!s.paused;v.pauseHint=!!s.paused;v.teamId=s.me?.team_id;if(changed)wake(v);return true;}
  stop(role);el.hidden=false;el.innerHTML=markup(role);
  const root=el.firstElementChild;
  root.dataset.role=role;
  v={role,el,root,marker,preview:!!s.activity.settings.noise_preview,code:s.code,teamId:s.me?.team_id,
   scene:'live',levels:[],micState:'off',sent:new Set(),pending:new Map(),nextSend:new Map(),firstSend:new Map(),closed:false,offset:0,failures:0,lastGood:0,source:crypto.randomUUID(),client,pauseHint:!!s.paused};
  views.set(role,v);bind(v);
  if(!v.preview)void prepareRust();
  v.visibility=()=>{if(!document.hidden)wake(v);};document.addEventListener('visibilitychange',v.visibility);
  v.ticker=setInterval(()=>paint(v),250);void poll(v);return true;
 }
 async function request(v,method,data,timeout=5000,controller=new AbortController()){
  const query=v.client.rpc(method,data),abortable=typeof query?.abortSignal==='function';
  const pending=abortable?query.abortSignal(controller.signal):query;
  let timer;
  try{
   // Supabase's abortSignal cancels a stale HTTP request instead of leaving it
   // running behind a retry. Preview fixtures are immediate, non-abortable promises.
   const r=await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('timeout'));},timeout);})]);
   if(r?.error)throw Error(r.error.message||'Связь недоступна');return r?.data;
  }finally{clearTimeout(timer);}
 }
 function serverNow(v){return v.preview?Date.parse(v.snapshot.now):Date.now()+v.offset;}
 function phase(v){return v.phaseClock?v.phaseClock.phaseAt(serverNow(v)):QwizNoiseScore.phaseAt(v.schedule,serverNow(v));}
 function resetMeter(v){
  v.levels=[];v.lastSignalAt=0;for(const bar of v.bars){bar.style.setProperty('--level',.035);bar.classList.remove('is-loud');}
  text(v.threshold,'—');text(v.live,'Ожидаем сигнал микрофона');
 }
 async function consent(v){
  if(v.closed||v.preview||!v.snapshot||v.error||v.missing||v.pauseHint||v.snapshot.paused||v.snapshot.cancelled||v.claiming||['requesting','ready'].includes(v.micState)||!canConsent(v.role,v.snapshot.mode,phase(v).phase))return;
  v.mic?.destroy();v.mic=null;
  const capture=v.capture,attempt=v.snapshot.attempt;
  const mic=QwizNoiseMic.create({
   rustModule:capture.rustModule||null,
   onState(state){v.micState=state;if(['hidden','interrupted'].includes(state))capture.invalidate(Date.now()+v.offset);},
   onSample(frame){
    if(v.closed||v.capture!==capture)return;
    const measured=capture.add(frame,performance.timeOrigin+frame.end+v.offset);
    const level=signalLevel(frame,measured);
    if(!level)return;
    v.lastSignalAt=performance.now();
    v.levels.push(level);if(v.levels.length>12)v.levels.shift();
    paintSignal(v);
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
  if(v.closed||v.polling)return;
  if(!v.preview&&(document.hidden||!navigator.onLine)){queuePoll(v,5000+Math.floor(Math.random()*1500));return;}
  v.polling=true;const t0=Date.now(),controller=new AbortController();v.pollController=controller;
  try{
   const data=await request(v,'qwiz_noise_snapshot',{p_code:v.code},5000,controller);if(v.closed)return;
   if(data){
    const offset=Date.parse(data.now)-(t0+Date.now())/2,rtt=Date.now()-t0;
    // Lock the sample clock before calibration; changing it mid-measurement skips or duplicates bins.
    const fresh=!v.snapshot||v.snapshot.attempt!==data.attempt||v.snapshot.start!==data.start;
    if(fresh){v.bestRtt=Infinity;v.offset=0;}
    if(Number.isFinite(offset)&&(fresh||Date.now()+v.offset<(v.schedule?.calibration??Infinity)&&rtt<v.bestRtt)){v.offset=offset;v.bestRtt=rtt;}
    if(!v.snapshot||v.snapshot.attempt!==data.attempt||v.snapshot.start!==data.start){
     if(v.snapshot){v.scene=null;v.mic?.destroy();v.mic=null;v.micState='off';v.sent.clear();v.pending.clear();v.nextSend.clear();v.firstSend.clear();v.boundary=null;v.claimed=false;v.note='';v.lastPhase=null;v.ranking=undefined;resetMeter(v);}
     // Trusted opt-in only. Clock and capture have independent instances,
     // and the same compiled module is shared with the audio worklet.
     // Freeze the selected implementation for this attempt. A late download
     // is available only to the next attempt, never during calibration.
     const module=v.preview?null:readyRust();
     v.phaseClock=QwizNoiseScore.createClock(Date.parse(data.start),data.mode,data.teams.map(t=>t.id),data.seconds,data.settle_ms,module);
     v.schedule=v.phaseClock.schedule;
     v.capture=QwizNoiseCapture.create(v.schedule,QwizNoiseScore,module);
    }
    v.snapshot=data;v.missing=false;v.lastGood=Date.now();v.failures=0;
    if(data.paused||data.cancelled){v.capture.invalidate(serverNow(v));v.mic?.stop();}
   }else{v.missing=true;if(v.snapshot){v.capture.invalidate(Date.now()+v.offset);v.mic?.stop();boundary(v,'missing');}}
   v.error=false;
  }catch{v.error=true;v.failures++;}
  finally{
   v.polling=false;v.pollController=null;
   if(!v.closed){paint(v);queuePoll(v,pollDelay(v,Date.now()+v.offset));}
  }
 }
 async function submit(v,slot){
  if(v.sent.has(slot.index)||v.pending.has(slot.index)||Date.now()<(v.nextSend.get(slot.index)||0)||v.preview||v.role==='screen'||v.role==='host'&&!v.claimed||v.role==='player'&&v.snapshot.mode!=='devices')return;
  if(!navigator.onLine)return;
  if(!v.firstSend.has(slot.index))v.firstSend.set(slot.index,Date.now()+Math.floor(Math.random()*450));
  if(Date.now()<v.firstSend.get(slot.index))return;
  const counts=v.capture.snapshot(slot.index);if(!counts){v.note=v.capture.diagnostic?.(slot.index)||'Нет зачётного замера';return;}
  const attempt=v.snapshot.attempt,token=Symbol();v.pending.set(slot.index,token);v.nextSend.set(slot.index,Date.now()+1200+Math.floor(Math.random()*450));
  try{
   const accepted=await request(v,'qwiz_noise_submit',{p_attempt:attempt,p_slot:slot.index,p_quiet:counts.quiet,p_observed:counts.observed,p_instance:v.source},2000);
   if(!v.closed&&v.snapshot.attempt===attempt){if(accepted===true){v.sent.add(slot.index);v.note='Замер принят сервером.';}else v.note='Ожидаем подтверждения замера сервером.';}
  }catch{if(!v.closed&&v.snapshot.attempt===attempt)v.note='Повторная отправка замера…';}
  finally{if(v.pending.get(slot.index)===token)v.pending.delete(slot.index);}
 }
 function renderRanks(v,d){
  const key=JSON.stringify([d.cancelled,d.rating,d.teams,v.teamId,v.note]);if(v.ranking===key)return;v.ranking=key;
  const pending=!Array.isArray(d.rating),rows=rankRows(pending?d.teams.map(t=>({...t,score:null})):d.rating),score=t=>t?.score==null?'—':t.score.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
  const mine=rows.find(t=>String(t.id)===String(v.teamId));
  if(v.self){v.self.hidden=v.role!=='player'||!mine||d.cancelled;
   v.self.innerHTML=v.self.hidden?'':'<div><span>ВАША КОМАНДА · '+esc(mine.name)+'</span><strong>'+score(mine)+'</strong><small>'+(mine.place==null?(pending?'Ожидаем сервер':'Нет зачёта'):mine.place+' место')+'</small></div>';
  }
  v.ranks.innerHTML=d.cancelled?'<p class="round-empty">Зачёт отменён. Рейтинг не рассчитывается.</p>':!rows.length?'<p class="round-empty">Нет команд для зачёта.</p>':'<ol class="'+(v.role==='screen'?'projection-round-leaders':'round-score-list')+' noise-result-list">'+rows.map(t=>{
   const own=v.role==='player'&&String(t.id)===String(v.teamId),valid=t.score!==null,coverage=d.mode==='devices'&&t.valid!=null&&t.total!=null&&Number.isFinite(Number(t.valid))&&Number.isFinite(Number(t.total))?Number(t.valid)+' из '+Number(t.total)+' замеров':'';
   return '<li class="noise-rank'+(t.place===1?' is-leader':'')+(own?' is-mine':'')+(t.place&&t.place<=3?' result-medal-'+t.place:'')+'"><span class="round-rank">'+(t.place??'—')+'</span><strong>'+esc(t.name)+(own?'<small class="round-own-label">Ваша команда</small>':'')+(!valid||coverage?'<small class="noise-coverage">'+esc([!valid?(pending?'Ожидаем сервер':'Нет зачёта'):'',coverage].filter(Boolean).join(' · '))+'</small>':'')+'</strong><b>'+score(t)+'</b></li>';
  }).join('')+'</ol>';
  if(v.role==='screen')document.dispatchEvent(new Event('qwiz-noise-layout'));
 }
 function paint(v){
  if(v.closed||!v.root.isConnected){stop(v.role);return;}
  if(!v.snapshot||v.missing){scene(v,'live');text(v.phase,v.error?'НЕТ СВЯЗИ':v.missing&&v.snapshot?'ЭТАП ЗАВЕРШЁН':'СИНХРОНИЗАЦИЯ');text(v.title,v.error?'Восстанавливаем связь':v.missing&&v.snapshot?'Ожидаем следующий этап':'Подключаем игру');text(v.clock,'—');hidden(v.allow,true);hidden(v.visual,true);hidden(v.ranks,true);hidden(v.status,true);text(v.detail,'');text(v.hint,'');return;}
  const d=v.snapshot,st=phase(v),now=serverNow(v),paused=d.paused||v.pauseHint;
  const ending=['results','done'].includes(st.phase),blocked=paused||d.cancelled;
  if(st.phase==='done'&&!paused)boundary(v,'done');
  scene(v,ending&&!paused?'results':!blocked&&['rules','permission','calibration'].includes(st.phase)?st.phase:'live',d);
  if(v.root.dataset.phase!==st.phase)v.root.dataset.phase=st.phase;if(v.root.dataset.paused!==String(paused))v.root.dataset.paused=String(paused);
  if(blocked){v.mic?.stop();v.capture.invalidate(now);}
  if(v.lastPhase!==st.phase||v.lastSlot!==st.slot?.index){resetMeter(v);v.lastPhase=st.phase;v.lastSlot=st.slot?.index;}
  if(v.micState==='requesting'&&!canConsent(v.role,d.mode,st.phase)){v.mic?.stop();v.note='Время подготовки истекло. Замер не начат.';}
  const p=presentation(v.role,d,st,v.teamId);
  text(v.mode,p.mode);
  const setup=['rules','permission','calibration'].includes(v.scene);
  text(v.phase,paused?'ПАУЗА':d.cancelled?'ЗАМЕР ОТМЕНЁН':setup?'КВИЗ-ПРИЗ · '+captions[st.phase]+(st.phase==='rules'?' ИГРЫ':''):ending?'МИНИ-ИГРА ЗАВЕРШЕНА':captions[st.phase]);
  text(v.clock,paused||d.cancelled||st.phase==='done'?'—':String(Math.max(0,Math.ceil((st.end-now)/1000))));
  if(!setup)text(v.title,paused?'Игра на паузе':d.cancelled?'Нет зачёта':ending?'Итоги мини-игры':p.title);
  text(v.detail,paused?'Замер прерван. Дождитесь продолжения игры.':d.cancelled?'Результаты этой попытки не засчитываются.':p.detail);
  text(v.hint,blocked?'':p.hint);
  const meter=meterMode(v,st,blocked);
  hidden(v.visual,meter==='hidden');
  if(v.visual){
   const changed=v.visual.dataset.meterMode!==meter;
   if(changed)v.visual.dataset.meterMode=meter;
   if(changed&&meter!=='local')resetMeter(v);
   const measuring=st.phase==='measure';
   text(v.meterLabel,meter==='preview'?'Демонстрация':meter==='idle'?'Эквалайзер':d.mode==='hall'&&v.role==='host'&&v.claimed?'Зачётный микрофон':'Локальный уровень');
   v.visual.classList.remove('has-threshold');
   if(meter!=='local')text(v.threshold,'');
   if(meter==='preview'){
    for(const [i,bar] of v.bars.entries()){bar.style.setProperty('--level',i===7?.8:.15+(i*7%11)/40);bar.classList.toggle('is-loud',measuring&&i===7);}
    text(v.live,measuring?'Пример уровня относительно порога':'Пример сигнала микрофона');
   }else if(meter==='local'){
    if(v.lastSignalAt&&performance.now()-v.lastSignalAt<=1200){if(changed)paintSignal(v);}
    else{if(v.lastSignalAt)resetMeter(v);text(v.live,'Нет свежего сигнала микрофона');}
   }else if(meter==='idle'){
    text(v.live,'Нет локального сигнала микрофона');
   }
  }
  hidden(v.allow,v.preview||blocked||v.error||['requesting','ready'].includes(v.micState)||v.claiming||!canConsent(v.role,d.mode,st.phase));
  text(v.allow,d.mode==='hall'&&v.role==='player'?'Включить личный индикатор':'Включить микрофон');
  const micStatus=d.mode==='hall'&&v.role==='player'&&['denied','unavailable','hidden','interrupted'].includes(v.micState)?'Личный индикатор недоступен. На командный зачёт это не влияет.':statuses[v.micState];
  const status=v.preview?'Предпросмотр · микрофон отключён':v.error?'Связь прервана. Восстанавливаем синхронизацию.':v.note||micStatus||(!blocked&&!ending&&st.phase==='measure'&&v.role==='screen'?'Результаты появятся после замера.':'');
  text(v.status,status);hidden(v.status,!status);
  if(!blocked&&!v.preview&&v.role!=='screen'&&v.mic){
   for(const slot of v.schedule.slots)if(now>=slot.end+250&&now<slot.end+(d.settle_ms===5000?4750:1750))void submit(v,slot);
   if(now>=(v.schedule.slots.at(-1)?.end??v.schedule.measurement)+550&&v.micState!=='off')v.mic.stop();
  }
  hidden(v.ranks,!ending||paused);if(ending&&!paused&&v.ranks)renderRanks(v,d);
 }
 // The ordinary clock opt-in is separate from the noise round. Preload
 // once after scripts are available; do not await or alter any timer/scene.
 const publicConfig=globalThis.QwizRustClient;
 if(publicConfig?.enabled===true&&(publicConfig.clockEnabled===true||publicConfig.rankEnabled===true||publicConfig.geoEnabled===true||publicConfig.secretEnabled===true||publicConfig.roomStateEnabled===true)){
  void prepareRust().then(module=>{
   // Only the original trusted configuration may enable a late result.
   if(globalThis.QwizRustClient!==publicConfig||publicConfig.enabled!==true)return;
   if(publicConfig.clockEnabled===true)globalThis.QwizStage?.configureCountdown?.(module);
   if(publicConfig.rankEnabled===true)globalThis.QwizStage?.configureRankProgress?.(module);
   if(publicConfig.geoEnabled===true)globalThis.QwizGeo?.configureGeometry?.(module);
   if(publicConfig.secretEnabled===true)globalThis.QwizSecretCode?.configureSecretState?.(module);
   if(publicConfig.roomStateEnabled===true)globalThis.QwizStage?.configureRoomReconciliation?.(module);
  });
 }
 return Object.freeze({isNoise,mount,stop,markup,presentation,rankRows,canConsent,meterMode,signalLevel,pollDelay,healthy,prepareRust});
})();
