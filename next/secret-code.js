'use strict';
/* КВИЗ-ПРИЗ / Секретный код: the server controls symbols, time and score.
   One read per visible symbol, one write per completed answer. */
window.QwizSecretCode=(()=>{
 const symbols={red:'🔴',blue:'🔵',yellow:'🟡',green:'🟢',ru:'🇷🇺',cn:'🇨🇳',br:'🇧🇷',
  jp:'🇯🇵',fr:'🇫🇷',de:'🇩🇪',it:'🇮🇹',star:'⭐',shield:'🛡️',crown:'👑',
  eagle:'🦅',globe:'🌐',torch:'🔥',letter:'📜',dove:'🕊️',key:'🔑',seal:'📩'};
 const glyph=x=>symbols[x]||'◆';
 const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
 function readyMs(tr,data){
  const deadline=Date.parse(data?.started_at||'')+Number(data?.ready_ms);
  return Number.isFinite(deadline)?deadline-(Date.now()+(tr.offset||0)):null;
 }
 function tick(tr){
  if(!['ready','prepare'].includes(tr.secretState?.phase))return;
  const ms=readyMs(tr,tr.secretState),center=tr.root.querySelector('[data-secret-symbol]');
  if(!center||ms===null)return;
  const value=ms>0?Math.ceil(ms/1000)+' с':'…';
  if(center.textContent!==value)center.textContent=value;
 }
 // Optional pure display decision. Legacy coercion and unknown phase handling
 // remain in JS. Card identity, network operations and submission stay here.
 const phaseCodes=new Map([['ready',0],['prepare',1],['show',2],['answer',3],['result',4]]);
 let secretKernel=null;
 function configureSecretState(module){
  secretKernel=null;
  try{
   if(!(module instanceof WebAssembly.Module))return false;
   const w=new WebAssembly.Instance(module,{}).exports;
   if(typeof w.qwiz_secret_decision!=='function')return false;
   secretKernel=w.qwiz_secret_decision;return true;
  }catch{return false;}
 }
 // Both room snapshots and symbol reads can arrive out of order.
 function accept(tr,data){
  if(!data?.phase||tr.closed||tr.mode!=='sequence_memory')return false;
  const old=tr.secretState;
  const previous=Date.parse(old?.server_now||''), incoming=Date.parse(data.server_now||'');
  const order={ready:0,prepare:1,show:2,answer:3,result:4};
  if(old){
   let decision=3;
   if(secretKernel&&phaseCodes.has(old.phase)&&phaseCodes.has(data.phase)){
    const bothShow=old.phase==='show'&&data.phase==='show';
    try{
     decision=secretKernel(phaseCodes.get(old.phase),phaseCodes.get(data.phase),previous,incoming,
      bothShow?Number(old.index):NaN,bothShow?Number(data.index):NaN,Boolean(old.submitted),Boolean(data.submitted));
    }catch{secretKernel=null;}
   }
   if(decision===0)return false;
   if(decision===2)data={...data,submitted:true};
   else if(decision!==1){
    if(Number.isFinite(previous)&&Number.isFinite(incoming)&&incoming<previous)return false;
    if(order[data.phase]<order[old.phase])return false;
    if(data.phase==='show'&&old.phase==='show'&&Number(data.index)<Number(old.index))return false;
    if(old.submitted&&!data.submitted&&data.phase==='answer')data={...data,submitted:true};
   }
  }
  tr.secretState=data;return true;
 }
 function sameCard(tr,card){return !tr.closed&&tr.mode==='sequence_memory'&&tr.view?.card_position===card;}
 function render(tr,data){
  if(!accept(tr,data))return;
  data=tr.secretState;
  const scene=tr.root.querySelector('[data-secret-stage]'),panel=tr.root.querySelector('[data-secret-panel]');
  if(!scene||!panel)return;
  const phase=scene.querySelector('[data-secret-phase]'),center=scene.querySelector('[data-secret-symbol]'),
    progress=scene.querySelector('[data-secret-progress]'),isPlayer=tr.kind==='player';
  scene.dataset.secretState=data.phase;
  scene.closest('[data-arcade-root]')?.classList.remove('is-reading-rules');
  phase.textContent={ready:'ПРАВИЛА ИГРЫ',prepare:'ПРИГОТОВЬТЕСЬ',show:'ЗАПОМНИТЕ СИМВОЛ',answer:'ВОССТАНОВИТЕ КОД',result:'ИТОГИ РАУНДА'}[data.phase];
  if(data.phase==='result'){if(!center.querySelector('svg'))center.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';}
  else if(data.phase==='show'){
   const frame=String(data.index);
   if(center.dataset.symbolFrame!==frame||center.textContent!==glyph(data.symbol)){
    center.dataset.symbolFrame=frame;
    center.textContent=glyph(data.symbol);
    if(typeof center.animate==='function'&&!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches){
     center.getAnimations?.().forEach(a=>a.cancel());
     center.animate([{opacity:.15,transform:'scale(.86)'},{opacity:1,transform:'scale(1)'}],{duration:240,easing:'ease-out'});
    }
   }
  }else{delete center.dataset.symbolFrame;center.textContent=data.phase==='answer'?'🔒':'✦';}
  tick(tr);
  progress.textContent=data.phase==='show'?data.index+' / '+data.length:
    data.phase==='prepare'?'Первый символ — после отсчёта':
    data.phase==='ready'?'Запомните порядок символов, затем воспроизведите его и нажмите «Подтвердить».':
    data.phase==='answer'?'Воспроизведите показанный код':
    'Ответили '+Number(data.answer_count||0)+' участников';
  if(['ready','prepare'].includes(data.phase)){if(panel.childNodes.length)panel.replaceChildren();return;}
  if(!isPlayer){panel.innerHTML='<p class="arcade-secret-hint">'+esc(data.template||'Секретный код')+' · уровень '+Number(data.level||1)+'</p>';return}
  const key=JSON.stringify([tr.view?.card_position,data.phase,data.submitted,data.length,data.choices,
   data.my_points,data.my_exact,data.solution,tr.secretAnswer,tr.secretBusy]);
  if(tr.secretPanelKey===key)return;
  tr.secretPanelKey=key;
  if(data.phase==='answer'&&!data.submitted){
   const chosen=tr.secretAnswer||[];
   const slots=Array.from({length:data.length},(_,i)=>'<span class="arcade-secret-slot'+(chosen[i]?' filled':'')+'">'+(chosen[i]?glyph(chosen[i]):i+1)+'</span>').join('');
   const choices=(data.choices||[]).map(c=>'<button type="button" data-secret-choice="'+esc(c)+'" '+(chosen.length>=data.length||tr.secretBusy?'disabled':'')+' aria-label="Добавить символ '+esc(c)+'">'+glyph(c)+'</button>').join('');
   panel.innerHTML='<div class="arcade-secret-slots" style="--secret-cols:'+Math.max(1,Math.min(5,data.length))+'" aria-label="Ваш код">'+slots+'</div>'+
    '<div class="arcade-secret-choices" role="group" aria-label="Кнопки кода">'+choices+'</div>'+
    '<div class="arcade-secret-actions"><button type="button" data-secret-undo '+(!chosen.length||tr.secretBusy?'disabled':'')+'>Удалить</button>'+
    '<button type="button" data-secret-submit '+(chosen.length!==data.length||tr.secretBusy?'disabled':'')+'>Подтвердить</button></div>';
  }else if(data.phase==='result'){
   panel.innerHTML='<p class="arcade-secret-done">Ваш результат: '+Number(data.my_points||0)+' / 10 · совпало '+Number(data.my_exact||0)+' из '+Number(data.length||0)+'</p>'+
    '<p class="arcade-secret-hint">Правильный код: '+(data.solution||[]).map(glyph).join(' ')+'</p>';
  }else if(data.submitted){panel.innerHTML='<p class="arcade-secret-done">Ответ принят сервером. Ожидайте результатов команд.</p>';}
  else panel.replaceChildren();
 }
 async function refresh(tr){
  if(tr.closed||tr.secretBusyPoll||tr.mode!=='sequence_memory'||!tr.view?.running)return;
  if(tr.secretState&&!['show','ready','prepare'].includes(tr.secretState.phase))return;
  if(['ready','prepare'].includes(tr.secretState?.phase)&&readyMs(tr,tr.secretState)>120)return;
  // A full room read may already have supplied the current symbol.
  const state=tr.secretState,card=tr.view.card_position;
  if(state?.phase==='show'){
   const first=Date.parse(state.started_at||'')+Number(state.ready_ms);
   const duration=Number(state.show_ms);
   const elapsed=Date.now()+(tr.offset||0)-first;
   if(Number.isFinite(elapsed)&&duration>0&&elapsed>=0&&elapsed<Number(state.index)*duration)return;
  }
  const controller=new AbortController(),token={};tr.secretBusyPoll=token;tr.secretReadController=controller;
  let timer,onAbort;
  try{
   const query=tr.client.rpc('qwiz_secret_code_state',{p_code:tr.code});
   const reading=typeof query?.abortSignal==='function'?query.abortSignal(controller.signal):query;
   const cancelled=new Promise((_,reject)=>{
    onAbort=()=>reject(Error('Чтение символа отменено'));
    controller.signal.addEventListener('abort',onAbort,{once:true});
    timer=setTimeout(()=>controller.abort(),1600);
   });
   const {data,error}=await Promise.race([reading,cancelled]);
   if(error)throw error;
   const expected=Date.parse(tr.secretState?.started_at||''),received=Date.parse(data?.started_at||'');
   if(sameCard(tr,card)&&tr.secretBusyPoll===token&&data&&tr.view?.mode==='sequence_memory'&&
     (!Number.isFinite(expected)||!Number.isFinite(received)||expected===received))render(tr,data);
  }catch(_){/* Room snapshot retry takes care of connection errors. */}
  finally{
   clearTimeout(timer);if(onAbort)controller.signal.removeEventListener('abort',onAbort);
   if(tr.secretReadController===controller)tr.secretReadController=null;
   if(tr.secretBusyPoll===token)tr.secretBusyPoll=false;
  }
 }
 function start(tr){
  if(tr.mode!=='sequence_memory')return;
  const step=async()=>{if(tr.closed)return;
   if(navigator.onLine&&document.visibilityState!=='hidden')await refresh(tr);
   if(!tr.closed)tr.secretTimer=setTimeout(step,1000+Math.floor(Math.random()*170));
  };
  tr.secretTimer=setTimeout(step,550+Math.floor(Math.random()*120));
 }
 function stop(tr){if(tr.secretTimer)clearTimeout(tr.secretTimer);tr.secretTimer=null;tr.secretReadController?.abort()}
 async function submit(tr){
  const state=tr.secretState,code=tr.secretAnswer||[];
  if(tr.secretBusy||state?.phase!=='answer'||state.submitted||!tr.roomId||code.length!==state.length)return;
  const card=tr.view?.card_position,token={};tr.secretBusy=token;
  try{
   const {error}=await tr.client.rpc('qwiz_secret_code_submit',{p_room:tr.roomId,p_answer:code});
   if(error)throw error;
   if(!sameCard(tr,card)||tr.secretBusy!==token)return;
   if(tr.secretState?.phase==='answer')render(tr,{...tr.secretState,submitted:true});
   const msg=tr.root.querySelector('[data-arcade-alert]');
   if(msg)msg.textContent='Ответ принят. Ожидаем результаты других команд.';
  }catch(e){
   if(sameCard(tr,card)&&tr.secretBusy===token){
    const msg=tr.root.querySelector('[data-arcade-alert]');if(msg){msg.textContent=e.message||'Ответ не принят';msg.dataset.error='true';}
   }
  }finally{if(tr.secretBusy===token){tr.secretBusy=false;if(sameCard(tr,card)&&tr.secretState)render(tr,tr.secretState)}}
 }
 function click(tr,event){
  if(tr.mode!=='sequence_memory'||tr.closed)return false;
  const choice=event.target.closest('[data-secret-choice]');
  if(choice){
   const data=tr.secretState;if(data?.phase==='answer'&&!data.submitted&&!tr.secretBusy&&
     (tr.secretAnswer?.length||0)<data.length&&data.choices?.includes(choice.dataset.secretChoice)){
    tr.secretAnswer=[...(tr.secretAnswer||[]),choice.dataset.secretChoice];render(tr,data);
   }return true;
  }
  if(event.target.closest('[data-secret-undo]')){
   tr.secretAnswer=(tr.secretAnswer||[]).slice(0,-1);if(tr.secretState)render(tr,tr.secretState);return true;
  }
  if(event.target.closest('[data-secret-submit]')){void submit(tr);return true}
  return false;
 }
 return {start,stop,accept,render,click,refresh,tick,configureSecretState};
})();
