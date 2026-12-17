'use strict';
// КВИЗ-ПРИЗ 3 — no dependency on old app.js and no client-side answer checking.
const URL_SUPABASE='https://vwsoergltegncrretxnz.supabase.co';
const KEY_SUPABASE='sb_publishable_7R9F_vBvgg2AsfgRJyRIsQ_j2nljGKI';
const $=id=>document.getElementById(id);
const q=(selector,root=document)=>root.querySelector(selector);
const qa=(selector,root=document)=>[...root.querySelectorAll(selector)];
const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
// Canonical names for legacy saved arcade cards and all player intro screens.
const ARCADE_VISIBLE_NAMES={tug:'Тап-баттл',blitz:'Русская рулетка',captain:'Дуэль капитанов',sequence_memory:'Секретный код'};
const playerArcadeActivity=a=>{const mode=a?.settings?.arcade_mode||a?.settings?.queued_settings?.arcade_mode;return mode&&ARCADE_VISIBLE_NAMES[mode]?{...a,title:ARCADE_VISIBLE_NAMES[mode],icon:mode==='blitz'?'arcade_roulette':a.icon}:a};
const cardPreview=window.parent!==window&&new URLSearchParams(location.search).get('card-preview')==='1';
const storage={get(k){if(cardPreview)return null;try{return sessionStorage.getItem('org2:'+k)}catch{return null}},set(k,v){if(cardPreview)return;try{sessionStorage.setItem('org2:'+k,v)}catch{}},del(k){if(cardPreview)return;try{sessionStorage.removeItem('org2:'+k)}catch{}}};
const ctx={client:null,role:'player',roomCode:null,room:null,quizzes:[],channel:null,refreshing:false,lastRefresh:0,releaseAttemptAt:0,refreshTimer:null,clock:null,mode:'home',visibleTab:'library',clockOffset:0,gameCue:'',get answerPending(){return ownsAnswerClaim(this.answerClaim)}};
function text(id,value){const el=$(id),next=value==null?'':String(value);if(el&&el.textContent!==next)el.textContent=next}
const noticeTimers=new Map();
function notice(id,value,type=''){
 const el=$(id);if(!el)return;
 // There must be NO pending/sent/accepted notification above the choices.
 // The single persistent footer inside #gameContent is the only receipt.
 const suppress=id==='gameNotice'&&/^(?:отправляем(?:ся)?\s+ответ|отправка\s+ответа|ответ\s+(?:записан|сохран[её]н|принят))/iu.test(String(value||'').trim());
 el.textContent=suppress?'':(value||'');
 el.classList.toggle('error',!suppress&&type==='error');
 el.classList.toggle('success',!suppress&&type==='success');
 if(noticeTimers.has(id))clearTimeout(noticeTimers.get(id));
 noticeTimers.delete(id);
 if(type==='error'&&el.textContent.trim()&&id==='gameNotice'){
  const displayed=el.textContent;
  noticeTimers.set(id,setTimeout(()=>{if(el.textContent===displayed){el.textContent='';el.classList.remove('error','success');}noticeTimers.delete(id);},3800));
 }
}
function showScreen(name){if(name!=='game')QwizStage.cancelAssemblyDrag?.($('gameContent'));ctx.mode=name;for(const id of ['home','studio','game'])$(id+'View').hidden=id!==name;window.scrollTo({top:0,behavior:'auto'})}
function setRole(role){ctx.role=role;storage.set('entry-role',role);for(const [name,id] of [['player','rolePlayer'],['host','roleHost']]){$(id).setAttribute('aria-selected',String(role===name));$(id).tabIndex=role===name?0:-1}$('playerEntry').hidden=role!=='player';$('hostEntry').hidden=role!=='host'}
function teacherSession(session){
 ctx.teacherSession=session||null;
 $('hostSession').hidden=!session;$('loginForm').hidden=!!session;
 text('hostSessionEmail',session?.user?.email||'Аккаунт преподавателя');
 text('hostEntryDescription',session?'Авторизация сохранена. Выберите, когда открыть кабинет.':'Войдите, чтобы подготовить и провести квиз.');
}
// This marker is only a hint. Supabase must still confirm the same device's
// existing player membership before we show the game. Never call join on resume.
const playerRoomKey='org2:player-room';
const validRoomCode=code=>/^[A-F0-9]{8}$/.test(code||'');
function storedPlayerRoom(){
 if(cardPreview)return null;
 try{
  const saved=JSON.parse(localStorage.getItem(playerRoomKey));
  return typeof saved?.user==='string'&&!!saved.user&&validRoomCode(saved.code)?saved:null;
 }catch{return null;}
}
function savedPlayerRoom(session){
 if(!session?.user?.id||cardPreview)return null;
 const saved=storedPlayerRoom();
 if(saved)return saved.user===session.user.id?saved.code:null;
 const legacy=storage.get('room');
 return validRoomCode(legacy)?legacy:null;
}
function rememberPlayerRoom(code,session){
 if(!session?.user?.id||cardPreview)return;
 ctx.playerRoomUser=session.user.id;
 storage.set('room',code);
 try{localStorage.setItem(playerRoomKey,JSON.stringify({code,user:session.user.id}));}catch{}
}
function forgetPlayerRoom(code){
 if(cardPreview||!code)return;
 if(storage.get('room')===code)storage.del('room');
 try{
  const saved=JSON.parse(localStorage.getItem(playerRoomKey));
  if(saved?.code===code&&saved.user===ctx.playerRoomUser)localStorage.removeItem(playerRoomKey);
 }catch{}
}
function consumePlayerInvite(code){
 const url=new URL(location.href);
 if(url.searchParams.get('room')?.toUpperCase()!==code)return;
 for(const key of ['room','team','via'])url.searchParams.delete(key);
 history.replaceState(history.state,'',url);
 $('teamInvitationNotice').hidden=true;
}
function resumeOffer(){const code=ctx.playerRoomUser?ctx.roomCode:null;$('resumeGame').hidden=!code;text('resumeCode',code);}
async function resumeGame(){
 if(!ctx.roomCode||!ctx.playerRoomUser)return;
 ctx.resumePlayer=true;
 const button=$('resumeGameButton');busy(button,true);
 try{await refreshRoom(false,{queueIfChecking:false})}
 finally{busy(button,false)}
}
function tab(name){ctx.visibleTab=name;for(const id of ['library','room','results'])$(id+'Tab').hidden=id!==name;for(const el of qa('[data-tab]'))el.setAttribute('aria-current',name===el.dataset.tab?'page':'false');text('studioHeading',({library:'Библиотека',room:'Провести игру',results:'Результаты'})[name]);text('studioDescription',({library:'Все наборы вопросов в одном месте.',room:'Комната, команды и управление раундами.',results:'Командный рейтинг и результаты.'})[name]);if(name==='results')renderResults();if(name==='room')renderRoom()}
function busy(button,active){if(!button)return;button.disabled=active;button.setAttribute('aria-busy',String(active))}
async function rpc(name,params={}){if(!ctx.client)throw Error('Нет соединения с игрой. Проверьте подключение к интернету.');const {data,error}=await ctx.client.rpc(name,params);if(error)throw Error(error.message||'Ошибка запроса');return data}
// A stalled PostgREST call must never block all subsequent room updates.
// Supabase's PostgrestBuilder supports abortSignal; Promise mocks in tests do not.
async function fetchRoomSnapshot(code,timeoutMs=10000){
 if(!ctx.client)throw Error('Нет соединения с игрой.');
 const controller=new AbortController();
 ctx.roomSnapshotController=controller;
 let timer=null,onAbort;
 const client=ctx.client,epoch=ctx.connectionEpoch;
 const current=()=>ctx.client===client&&ctx.connectionEpoch===epoch&&code===ctx.roomCode&&!controller.signal.aborted;
 const call=(method,args,signal=controller.signal)=>{const request=client.rpc(method,args);return typeof request?.abortSignal==='function'?request.abortSignal(signal):request;};
 try{
  const pending=globalThis.QwizRoomRead
   ?(ctx.roomReader??=globalThis.QwizRoomRead.create({read:'qwiz_party_state_read',legacy:'qwiz_party_state'}))({
    rpc:call,code,previous:ctx.room,current,signal:controller.signal,
    defer:delay=>{if(current())scheduleRefresh(delay);}
   })
   :call('qwiz_party_state',{p_code:code});
  const cancelled=new Promise((_,reject)=>{
   onAbort=()=>reject(Error('Чтение предыдущего подключения отменено.'));
   if(controller.signal.aborted){onAbort();return;}
   controller.signal.addEventListener('abort',onAbort,{once:true});
   timer=setTimeout(()=>{
    reject(Error('Сервер игры не ответил за 10 секунд. Пробуем восстановить соединение.'));
    controller.abort();
   },timeoutMs);
  });
  const result=await Promise.race([pending,cancelled]);
  if(result?.error){
   const error=Error(result.error.message||'Ошибка получения состояния комнаты');
   // Domain errors from the room RPC, not transport errors or expired tokens.
   error.playerRoomUnavailable=['Комната не найдена','Нет доступа к комнате'].includes(error.message);
   throw error;
  }
  if(!result?.data||result.data.code!==code)throw Error('Не удалось подтвердить состояние выбранной комнаты');
  return result.data;
 }finally{
  if(timer!==null)clearTimeout(timer);
  if(onAbort)controller.signal.removeEventListener('abort',onAbort);
  if(ctx.roomSnapshotController===controller)ctx.roomSnapshotController=null;
 }
}
async function sendAnswerOnce(name,params,claim){
 const controller=claim.controller;
 const query=claim.client.rpc(name,params);
 const request=typeof query?.abortSignal==='function'?query.abortSignal(controller.signal):query;
 let timer,onAbort;
 try{
  const res=await Promise.race([request,new Promise((_,reject)=>{
   onAbort=()=>queueMicrotask(()=>reject(Error('Отправка завершена для предыдущего вопроса.')));
   controller.signal.addEventListener('abort',onAbort,{once:true});
   timer=setTimeout(()=>{controller.abort();reject(Error('Подтверждение ответа задерживается. Проверяем сервер…'));},9000);
  })]);
  if(res?.error)throw Error(res.error.message||'Не удалось подтвердить ответ');
  return res?.data;
 }finally{clearTimeout(timer);controller.signal.removeEventListener('abort',onAbort);}
}
// Player RPCs must never carry the owner's teacher JWT. Keep old anonymous
// memberships on their original identity; use a separate persisted session
// whenever the default auth storage belongs to a signed-in teacher.
const PLAYER_AUTH_KEY='qwiz-player-auth-v1';
const namedSession=s=>!!s?.user&&(s.user.is_anonymous===false||!!s.user.email)&&s.user.is_anonymous!==true;
function hasIsolatedPlayer(){try{return !!localStorage.getItem(PLAYER_AUTH_KEY)}catch{return false}}
async function authSession(client){const {data,error}=await client.auth.getSession();if(error)throw Error(error.message);return data?.session||null}
async function selectPlayerClient(primary,create=false,readSession=authSession){
 const isolated=namedSession(primary)||hasIsolatedPlayer()||!!ctx.isolatedPlayerClient;
 const client=isolated?(ctx.isolatedPlayerClient??=window.supabase.createClient(URL_SUPABASE,KEY_SUPABASE,{auth:{storageKey:PLAYER_AUTH_KEY}})):ctx.teacherClient;
 let session=isolated?await readSession(client):primary;
 if(namedSession(session))throw Error('Не удалось отделить сессию участника. Войдите повторно.');
 if(!session&&create){
  const r=await client.auth.signInAnonymously();
  if(r.error){
   const error=Error(r.error.message);
   if(r.error.status===429||r.error.code==='over_request_rate_limit')error.authRateLimited=true;
   throw error;
  }
  session=r.data.session;if(!session||namedSession(session))throw Error('Не удалось создать сессию участника.');
 }
 return {client,session};
}
function usePlayerClient(client){if(ctx.client!==client){clearAnswerClaim();ctx.answerAck=null;ctx.pickedAnswer=null;if(ctx.channel){(globalThis.QwizRoomEvents?QwizRoomEvents.remove(ctx.client,ctx.channel):ctx.client?.removeChannel(ctx.channel));ctx.channel=null}ctx.connectionEpoch=(ctx.connectionEpoch||0)+1;ctx.roomSnapshotController?.abort();ctx.roomReader=null;ctx.client=client}}
async function ensureAuth(){const primary=await authSession(ctx.teacherClient);const {client,session}=await selectPlayerClient(primary,true);usePlayerClient(client);return session}
function questionGeneration(room){
 const generation=room?.question_generation;
 return typeof generation==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(generation)?generation:null;
}
function guardedChoice(claim,payload){
 return claim.generation?{...payload,expected_question_index:claim.index,expected_question_generation:claim.generation}:payload;
}
function dataState(room,answerCheck=null){
 if(room?.activity)room={...room,activity:playerArcadeActivity(room.activity)};
 if(room?.server_now)ctx.clockOffset=Date.parse(room.server_now)-Date.now();
 // The answer RPC already returned accepted:true. A slower, pre-commit state
 // snapshot must not make that confirmed answer appear unsent on this phone.
 const ack=ctx.answerAck;
 const flags=globalThis.QwizStage?.roomReconcileFlags?.(ctx.room,room,ack,questionGeneration);
 if(flags===undefined?(room?.phase==='question'&&ctx.room?.phase==='question'&&room.room_id===ctx.room.room_id&&room.index===ctx.room.index&&questionGeneration(room)!==questionGeneration(ctx.room)):(flags&1)){
  ctx.answerAck=null;ctx.pickedAnswer=null;ctx.hotspotPoint=null;ctx.hotspotQuestion=null;ctx.gameRenderKey='';
 }
 if(flags===undefined?(room&&ctx.room&&room.room_id===ctx.room.room_id&&(Number(room.index)<Number(ctx.room.index)||(room.phase==='countdown'&&ctx.room.phase!=='countdown'))):(flags&2)){ctx.answerAck=null;ctx.pickedAnswer=null;ctx.gameRenderKey='';}
 if(ctx.answerAck&&ack?.scope&&!matchesAnswerQuestion(ack.scope,room))ctx.answerAck=null;
 if(ctx.answerAck&&room&&ack){
  if(flags===undefined?(room.room_id===ack.room_id&&room.index===ack.index&&room.phase==='question'):(flags&4))
   room={...room,has_answer:true};
  else
   ctx.answerAck=null;
 }
 const claim=ctx.answerClaim;
 const checked=claim&&claim===answerCheck&&claim.checking&&matchesAnswerQuestion(claim,room)&&room.has_answer===false;
 if(claim&&(!matchesAnswerQuestion(claim,room)||room.has_answer)){
  if(room?.has_answer&&matchesAnswerQuestion(claim,room))ctx.answerAck={room_id:claim.room,index:claim.index,scope:answerClaimScope(claim)};
  clearAnswerClaim(claim);
  ctx.gameRenderKey='';
 }
 if(assemblyVerdictKey(room)!==ctx.assemblyVerdictRead?.key)ctx.assemblyVerdictRead=null;
 ctx.room=room;
 if(checked&&ownsAnswerClaim(claim))reopenCheckedAnswer(claim);
 if(!room)return;
 renderQrPanels();connectRoom(room.code);
 if(ctx.mode==='studio'){renderRoom();renderResults()}else if(ctx.mode==='game')renderGame();
}
// Preserve draft inputs across short and long outages. Only the server can
// confirm that the current answer window is still open after reconnection.
const connectionControls='#gameContent [data-answer],#gameContent [data-submit-rich],#gameContent [data-multi],#gameContent .rich-match,#gameContent .rich-order,#gameContent #richTextAnswer,#gameContent #richSpot';
function lockDisconnectedAnswers(){
 if((!ctx.connectionStale&&!ctx.reconnectRequiresState)||ctx.mode!=='game')return;
 for(const input of qa(connectionControls)){input.dataset.connectionHold='true';input.disabled=true;}
}
function updateConnectionHealth(connected){
 // A failed state-poll is NOT proof that the answer RPC is unreachable.
 // Browsers can lose one HTTP request while a later write is accepted.
 // Server-side answer validation remains authoritative.
 const offline=!navigator.onLine;
 // A genuine offline interval needs one fresh server snapshot before
 // previously blocked controls can reopen (the question may have advanced).
 if(offline)ctx.reconnectRequiresState=true;
 else if(connected)ctx.reconnectRequiresState=false;
 ctx.connectionStale=!connected&&offline;
 ctx.snapshotFailures=connected?0:(ctx.snapshotFailures||0)+1;
 if(connected){
  if(ctx.reconnectRetryTimer)clearTimeout(ctx.reconnectRetryTimer);
  ctx.reconnectRetryTimer=null;
  ctx.reconnectDelay=2000;
  ctx.lastVerifiedAt=Date.now();
 }else if(ctx.roomCode&&!offline&&!ctx.reconnectRetryTimer){
  // Retry reads with per-device jitter. A brief failed read cannot lock answers.
  const delay=ctx.reconnectDelay||2000;
  ctx.reconnectDelay=Math.min(delay*2,20000);
  ctx.reconnectRetryTimer=setTimeout(()=>{
   ctx.reconnectRetryTimer=null;
   if(ctx.roomCode&&!document.hidden)refreshRoom(false);
  },delay+Math.floor(Math.random()*650));
 }
 if(ctx.mode!=='game')return;
 if(offline){
  lockDisconnectedAnswers();
  if(!ctx.connectionNotice)notice('gameNotice','Нет интернета. После восстановления сети ответы снова станут доступны.','error');
  ctx.connectionNotice=true;
  return;
 }
 // No warning banner or disabled choices for a transient failed room snapshot.
 if(ctx.connectionNotice){notice('gameNotice','');ctx.connectionNotice=false;}
 if(ctx.reconnectRequiresState)return; // Wait for the actual fresh room response.
 const room=ctx.room;
 const canAnswer=!$('gameContent').dataset.cinemaHold&&!!room&&room.phase==='question'&&!room.paused&&!room.has_answer&&room.eligible!==false&&!ctx.answerPending&&(remaining(room.ends_at)>0||cinemaAnswerOpen(room));
 if(room?.phase==='question')QwizStage.updateClock(room,ctx.clockOffset,document,'playerTimer',false);
 const memoryLocked=!!room?.question?.flag_memory&&Number.isFinite(Date.parse(room.question.memory_until))&&Date.parse(room.question.memory_until)>Date.now()+ctx.clockOffset;
 for(const input of qa(connectionControls)){
  if(input.dataset.connectionHold!=='true')continue;
  input.disabled=!canAnswer||memoryLocked||input.dataset.penaltyFrozen==='true';
  delete input.dataset.connectionHold;
 }
}
function cleanupRoom(){ctx.assemblyVerdictRead=null;clearAnswerClaim();window.QwizArcade?.stop('player');window.QwizGeo?.stop('player');window.QwizNoiseRound?.stop('player');ctx.connectionEpoch=(ctx.connectionEpoch||0)+1;ctx.roomSnapshotController?.abort();ctx.roomChannelGeneration=(ctx.roomChannelGeneration||0)+1;ctx.deadlineRefreshKey=null;ctx.lastRefreshCode=null;ctx.lastRealtimeStatus=null;if(ctx.refreshTimer)clearTimeout(ctx.refreshTimer);ctx.refreshTimer=null;if(ctx.releaseTimer)clearTimeout(ctx.releaseTimer);ctx.releaseTimer=null;if(ctx.channel){(globalThis.QwizRoomEvents?QwizRoomEvents.remove(ctx.client,ctx.channel):ctx.client?.removeChannel(ctx.channel));ctx.channel=null}if(ctx.reconnectRetryTimer)clearTimeout(ctx.reconnectRetryTimer);ctx.reconnectRetryTimer=null;ctx.connectionStale=false;ctx.connectionNotice=false;ctx.reconnectRequiresState=false;ctx.reconnectDelay=2000;ctx.answerAck=null;ctx.pickedAnswer=null;forgetPlayerRoom(ctx.roomCode);ctx.playerRoomUser=null;ctx.resumePlayer=false;ctx.room=null;ctx.roomCode=null;renderQrPanels();}
function connectRoom(code){if(!ctx.client||!code)return;if(ctx.channel&&ctx.channel.topic==='realtime:org-next-'+code)return;ctx.lastRealtimeStatus=null;const generation=ctx.roomChannelGeneration=(ctx.roomChannelGeneration||0)+1;
 const current=()=>ctx.roomCode===code&&ctx.roomChannelGeneration===generation;
 if(ctx.channel)(globalThis.QwizRoomEvents?QwizRoomEvents.remove(ctx.client,ctx.channel):ctx.client.removeChannel(ctx.channel));
 ctx.channel=(globalThis.QwizRoomEvents?.channel(ctx.client,code,ctx.room?.room_id,ctx.mode==='studio'?'host':'player')??ctx.client.channel('org-next-'+code,{config:{broadcast:{ack:false}}}))
 .on('broadcast',{event:'phase'},()=>{if(current())scheduleRefresh(350+Math.floor(Math.random()*850))})
 .on('broadcast',{event:'team'},message=>{
  if(!current())return;
  const snapshot=ctx.room;
  const lobby=snapshot?.team_lobby;
  // Only ignore a raw insert when our own accepted state already shows the
  // unassigned waiting screen. Explicit team actions and legacy packets stay live.
  if(message?.payload?.changed===1&&ctx.mode==='game'&&ctx.reconnectRequiresState===false&&
     snapshot?.code===code&&snapshot.phase==='lobby'&&snapshot.host===false&&
     snapshot.me?.id&&snapshot.me.team_id==null&&lobby?.confirmed===false&&
     (lobby.mode==='random'||lobby.mode==='election')&&!lobby.can_vote&&!lobby.my_captain)return;
  scheduleRefresh(500+Math.floor(Math.random()*1000));
 })
 .on('broadcast',{event:'answer'},()=>{if(current()&&ctx.mode==='studio')scheduleRefresh(1300)})
 .subscribe((status,error)=>{
   if(!current())return;
   ctx.lastRealtimeStatus=status;
   if(status==='SUBSCRIBED')scheduleRefresh(250+Math.floor(Math.random()*450));
   else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)){
    // Supabase handles WS reconnection. HTTP state polling remains authoritative.
    // Avoid immediately recreating channels or sending more broadcasts.
    ctx.lastRealtimeStatus=status;
    scheduleRefresh(900+Math.floor(Math.random()*1600));
   }
  });
}
function signal(event){
 ctx.channel?.send({type:'broadcast',event,payload:{changed:true}})?.catch(()=>{});
 if(ctx.roomCode&&'BroadcastChannel' in window){
   const channel=new BroadcastChannel('qwiz-projector-'+ctx.roomCode);
   channel.postMessage({event,code:ctx.roomCode}); channel.close();
 }
}
function scheduleRefresh(delay=800){
 if(!ctx.roomCode||document.hidden||!navigator.onLine)return;
 // Keep the earliest deadline: reconnect/phase events must preempt slow fallback.
 const due=Date.now()+delay;
 if(ctx.refreshTimer&&ctx.refreshTimerDue<=due)return;
 if(ctx.refreshTimer)clearTimeout(ctx.refreshTimer);
 const code=ctx.roomCode,epoch=ctx.connectionEpoch;
 ctx.refreshTimerDue=due;
 ctx.refreshTimer=setTimeout(()=>{ctx.refreshTimer=null;ctx.refreshTimerDue=null;if(code===ctx.roomCode&&epoch===ctx.connectionEpoch&&!document.hidden&&navigator.onLine)refreshRoom(false)},delay);
}
async function refreshRoom(showError=true,{queueIfChecking=true}={}){
 if(!ctx.roomCode||!ctx.client)return;
 if(!navigator.onLine){updateConnectionHealth(false);return null;}
 // Keep one request in flight. Events received during it request one fresh read,
 // rather than being lost until the next poll. A periodic poll is not an event.
 if(ctx.refreshPromise){if(queueIfChecking)ctx.refreshQueued=true;return ctx.refreshPromise;}
 if(ctx.refreshTimer){clearTimeout(ctx.refreshTimer);ctx.refreshTimer=null;}
 ctx.refreshing=true;
 const task=(async()=>{
  let latest=null;
  do{
   ctx.refreshQueued=false;
   const code=ctx.roomCode, connectionEpoch=ctx.connectionEpoch;
   if(!code)break;
   try{
    const answerCheck=ctx.answerClaim?.checking?ctx.answerClaim:null;
    const data=await fetchRoomSnapshot(code);
    // A response that arrived during a network outage is not trusted.
    if(!navigator.onLine){updateConnectionHealth(false);ctx.refreshQueued=false;break;}
    // A slow response from room A must never overwrite room B after a switch.
    if(code!==ctx.roomCode){ctx.refreshQueued=Boolean(ctx.roomCode);continue;}
    if(connectionEpoch!==ctx.connectionEpoch){ctx.refreshQueued=true;continue;}
    if(ctx.playerRoomUser&&(data.host===true||!data.me?.id)){
      exitUnavailablePlayerRoom(code);
      break;
    }
    if(ctx.resumePlayer){
      ctx.resumePlayer=false;
      rememberPlayerRoom(code,{user:{id:ctx.playerRoomUser}});
      consumePlayerInvite(code);
      showScreen('game');
      notice('joinNotice','');
    }
     ctx.lastRefresh=Date.now();ctx.lastRefreshCode=code;ctx.lastRefreshEpoch=connectionEpoch;
     dataState(data,answerCheck);updateConnectionHealth(true);latest=data;
    if(showError)notice('hostNotice','');
   }catch(error){
    if(code!==ctx.roomCode){ctx.refreshQueued=Boolean(ctx.roomCode);continue;}
    if(navigator.onLine&&connectionEpoch!==ctx.connectionEpoch){ctx.refreshQueued=true;continue;}
    if(ctx.playerRoomUser&&error.playerRoomUnavailable){
      exitUnavailablePlayerRoom(code);
      break;
    }
     // A timed-out poll may have accumulated many phase signals. Do not turn
    // them into immediate failing RPCs; use the bounded retry backoff instead.
    ctx.refreshQueued=false;
    updateConnectionHealth(false);
    if(showError)notice('hostNotice',error.message,'error');
   }
  }while(ctx.refreshQueued&&ctx.roomCode&&!document.hidden);
  return latest;
 })();
 ctx.refreshPromise=task;
 try{return await task}
 finally{
  ctx.refreshPromise=null;ctx.refreshing=false;
  // Handle an event arriving at the very end of the promise lifecycle too.
  if(ctx.refreshQueued&&ctx.roomCode&&!document.hidden)queueMicrotask(()=>{if(!document.hidden)refreshRoom(false)});
  else ctx.refreshQueued=false;
 }
}
function exitUnavailablePlayerRoom(code){
 consumePlayerInvite(code);
 cleanupRoom();
 home();
 notice('joinNotice','Вход в эту игру больше недоступен на этом устройстве.','error');
}
let joinRequestBusy=false;
async function joinRoom(event){
 event.preventDefault();
 if(joinRequestBusy)return;
 joinRequestBusy=true;
 const button=$('joinButton');busy(button,true);notice('joinNotice','Подключение…');
 try{
  const code=$('joinCode').value.trim().toUpperCase(),name=$('joinName').value.trim(),group=$('joinGroup').value.trim();
  if(!/^[A-F0-9]{8}$/.test(code))throw Error('Код комнаты должен содержать восемь символов.');
  const nameLength=Array.from(name).length;
  if(nameLength<2||nameLength>100)throw Error('Укажите имя и фамилию (от 2 до 100 символов).');
  // Reject malformed input locally before spending a new anonymous session.
  const request=QwizTeams.joinRequest(code,name,group);
  startupGeneration+=1;stopStartupRecovery();
  const session=await ensureAuth();
  await rpc(request.method,request.args);
  ctx.roomCode=code;ctx.resumePlayer=false;rememberPlayerRoom(code,session);consumePlayerInvite(code);showScreen('game');await refreshRoom();
  notice('joinNotice','');
 }catch(error){
  notice('joinNotice',error.authRateLimited?'Слишком много новых входов с этой сети. Если вы уже играли, откройте игру в том же браузере. Если нет, попросите преподавателя помочь.':error.message,'error');
 }finally{joinRequestBusy=false;busy(button,false);}
}
async function login(event){event.preventDefault();busy($('loginButton'),true);notice('loginNotice','Проверка доступа…');
 try{const {data,error}=await ctx.teacherClient.auth.signInWithPassword({email:$('loginEmail').value.trim(),password:$('loginPassword').value});if(error)throw Error(error.message);
  const check=await ctx.teacherClient.rpc('org_quiz_is_admin_check');if(check.error)throw Error(check.error.message);
  const isAdmin=check.data;
  if(!isAdmin){await ctx.teacherClient.auth.signOut();throw Error('У этой учётной записи нет прав преподавателя.')}
  $('loginPassword').value='';teacherSession(data.session);await enterStudio();
 }catch(error){notice('loginNotice',error.message,'error')}finally{busy($('loginButton'),false)}}
async function enterStudio(){location.assign(new URL('./workspace.html',location.href).toString());return;
/* Legacy studio kept for compatibility; the v4 workspace handles the teacher's tasks. */
showScreen('studio');tab('library');await loadCatalog();
 const code=storage.get('host-room');if(code){ctx.roomCode=code;await refreshRoom(false);if(ctx.room)tab('room')}}
async function logout(){if(!ctx.client)return;busy($('changeTeacherAccount'),true);
 try{const {error}=await ctx.teacherClient.auth.signOut({scope:'local'});if(error)throw error;teacherSession(null);cleanupRoom();storage.del('host-room');showScreen('home');setRole('host');$('loginEmail').focus();notice('loginNotice','Можно войти в другой аккаунт.','success')}
 catch(error){notice('loginNotice',error.message,'error')}
 finally{busy($('changeTeacherAccount'),false)}
}
function home(){showScreen('home');renderQrPanels();resumeOffer()}
async function loadCatalog(){try{
 ctx.quizzes=await rpc('org_next_catalog');renderCatalog();await loadLegacy();
}catch(e){notice('quizNotice',e.message,'error');$('quizList').innerHTML='<p class="placeholder">Не удалось загрузить наборы.</p>'}}
function renderCatalog(){text('quizCount',QwizStage.countLabel(ctx.quizzes.length,{one:'набор',few:'набора',many:'наборов'}));$('quizList').innerHTML=ctx.quizzes.length?ctx.quizzes.map(quiz=>'<div class="list-row"><div><strong>'+esc(quiz.title)+'</strong><small>'+QwizStage.countLabel(quiz.count,{one:'вопрос',few:'вопроса',many:'вопросов'})+'</small></div><button class="btn btn-small" data-pick-quiz="'+esc(quiz.id)+'">Провести →</button></div>').join(''):'<p class="placeholder">Пока нет наборов. Создайте первый или импортируйте старый.</p>';
 $('roomQuizSelect').innerHTML='<option value="">Выберите набор</option>'+ctx.quizzes.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.title)+' · '+esc(x.count)+' вопр.</option>').join('');
}
async function loadLegacy(){try{const {data,error}=await ctx.client.from('org_quiz_sets').select('id,title').is('archived_at',null).order('created_at',{ascending:false}).limit(100);if(error)throw Error(error.message);
 $('legacyQuizSelect').innerHTML='<option value="">Выберите прежний набор</option>'+(data||[]).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.title)+'</option>').join('');
}catch(e){$('legacyQuizSelect').innerHTML='<option value="">Нет доступа к старым наборам</option>'}}
function addQuestion(){const container=$('questionEditors'),index=qa('.question-editor',container).length+1;const wrap=document.createElement('fieldset');wrap.className='question-editor';
 wrap.innerHTML='<legend>Вопрос '+index+'</legend><label>Формулировка<textarea class="q-prompt" rows="2" placeholder="Введите вопрос" minlength="5" required></textarea></label><div class="grid2">'+['А','Б','В','Г'].map(x=>'<label>Вариант '+x+'<input class="q-option" required maxlength="300" placeholder="Текст варианта"></label>').join('')+'</div><div class="grid2"><label>Правильный вариант<select class="q-correct"><option value="0">А</option><option value="1">Б</option><option value="2">В</option><option value="3">Г</option></select></label><label>Время, секунд<input class="q-duration" type="number" min="10" max="120" value="30" required></label></div><button type="button" class="btn btn-small" data-remove-question>Удалить вопрос</button>';
 container.append(wrap);wrap.querySelector('.q-prompt').focus()}
function buildQuestions(){return qa('.question-editor',$('questionEditors')).map(el=>({prompt:q('.q-prompt',el).value.trim(),options:qa('.q-option',el).map(input=>input.value.trim()),correct:Number(q('.q-correct',el).value),duration:Number(q('.q-duration',el).value),explanation:''}))}
async function saveQuiz(event){event.preventDefault();busy($('saveQuizButton'),true);notice('quizNotice','Сохранение…');
 try{const questions=buildQuestions();if(!questions.length)throw Error('Добавьте хотя бы один вопрос.');
  if(questions.some(x=>x.prompt.length<5||x.options.some(s=>!s)||x.duration<10||x.duration>120))throw Error('Заполните все вопросы и варианты.');
  await rpc('org_next_save_quiz',{p_title:$('quizTitle').value.trim(),p_questions:questions});
  $('quizForm').reset();$('questionEditors').innerHTML='';addQuestion();$('quizCreator').hidden=true;await loadCatalog();notice('quizNotice','Набор сохранён.','success');
 }catch(error){notice('quizNotice',error.message,'error')}finally{busy($('saveQuizButton'),false)}}
async function importQuiz(){busy($('importQuiz'),true);notice('importNotice','Импорт…');
 try{const id=$('legacyQuizSelect').value;if(!id)throw Error('Выберите набор.');
 const data=await rpc('org_next_import_legacy',{p_quiz:id});await loadCatalog();notice('importNotice','Импортировано '+QwizStage.countLabel(data.imported,{one:'вопрос',few:'вопроса',many:'вопросов'})+'. Исходный набор сохранён.','success');
 }catch(error){notice('importNotice',error.message,'error')}finally{busy($('importQuiz'),false)}}
async function createRoom(event){event.preventDefault();busy($('createRoomButton'),true);notice('createRoomNotice','Создание комнаты…');
 try{const quiz=$('roomQuizSelect').value;if(!quiz)throw Error('Выберите набор.');
 const code=await rpc('org_next_create_room',{p_quiz:quiz,p_title:$('roomTitle').value.trim(),p_teams:1});
 ctx.roomCode=code;storage.set('host-room',code);renderQrPanels();await refreshRoom();renderRoom();notice('createRoomNotice','');
 }catch(error){notice('createRoomNotice',error.message,'error')}finally{busy($('createRoomButton'),false)}}
function phaseText(phase){return QwizStage.phaseLabel(phase)}
function cinemaAnswerOpen(s){return s?.phase==='question'&&s.question?.kind==='video'&&!!s.cinema_wait_until&&!s.ends_at&&Date.parse(s.cinema_wait_until)>Date.now()+ctx.clockOffset}
function remaining(date){return QwizStage.remainingSeconds(date,ctx.clockOffset)}
function teamMarkup(teams){return (teams||[]).slice().sort((a,b)=>b.score-a.score).map((t,i)=>'<div class="team-row"><div><span class="team-flag">'+(i+1)+'</span> <strong>'+esc(t.name)+'</strong> <small>· '+esc(t.players)+' чел.</small></div><b>'+esc(t.score)+'</b></div>').join('')||'<p class="muted">Команд пока нет.</p>'}
function renderRoom(){if(ctx.mode!=='studio')return;const s=ctx.room;const has=!!(s&&ctx.roomCode);
 $('createRoomPanel').hidden=has;$('activeRoomPanel').hidden=!has;
 if(!has)return;text('hostRoomCode',s.code);text('hostPlayersCount',(s.players||[]).length);text('hostTeamsCount',(s.teams||[]).length);text('hostPhase',phaseText(s.phase));text('hostRound',s.index<0?'До начала':(s.index+1)+' / '+s.total+' · '+phaseText(s.phase));
 $('hostStart').hidden=s.phase!=='lobby';$('hostReveal').hidden=s.phase!=='question';$('hostNext').hidden=!['question','result','intermission'].includes(s.phase);$('hostNext').textContent=s.phase==='question'?'Далее: ответ →':'Следующий вопрос →';$('hostFinish').hidden=s.phase==='finished';$('hostNewRoom').hidden=s.phase!=='finished';$('hostTeams').innerHTML=teamMarkup(s.teams);
 if(s.question&&s.phase!=='lobby'){const x=s.question;$('hostQuestion').hidden=false;
  $('hostQuestion').innerHTML='<div class="row"><span class="eyebrow" style="margin:0">Вопрос '+(s.index+1)+'</span><span class="phase-label">'+(s.phase==='question'?'Ответов: '+s.answers_count+'/'+s.players.length:'Ответ открыт')+'</span></div><h2>'+esc(x.prompt)+'</h2><div class="option-list">'+(x.options||[]).map((option,i)=>'<div class="option '+(s.phase==='result'&&i===Number(x.correct)?'correct':'')+'"><span class="letter">'+String.fromCharCode(65+i)+'</span>'+flagOptionHtml(option,i)+'</div>').join('')+'</div><p class="muted-small">'+(s.phase==='question'?'До конца вопроса: <b id="hostTimer">'+remaining(s.ends_at)+'</b> сек.':'Разбор вопроса')+'</p>';
 }else $('hostQuestion').hidden=true;
 $('hostPlayers').innerHTML=(s.players||[]).length?(s.players||[]).map(p=>'<div class="player-row"><div><strong>'+esc(p.name)+'</strong><small> '+esc(p.group||'')+'</small></div><select aria-label="Команда игрока '+esc(p.name)+'" data-team-for="'+esc(p.id)+'" '+(s.phase==='lobby'?'':'disabled')+'>'+
 (s.teams||[]).map(t=>'<option value="'+esc(t.id)+'" '+(t.id===p.team_id?'selected':'')+'>'+esc(t.name)+'</option>').join('')+'</select></div>').join(''):'<div class="placeholder">Участники появятся после входа по коду.</div>';
}
function renderResults(){if(ctx.mode!=='studio')return;const s=ctx.room;text('resultIntro',s?.phase==='finished'?'Игра завершена. Результаты рассчитаны на сервере.':'Текущие результаты команд. Окончательными они станут после завершения игры.');$('resultTeams').innerHTML=s?teamMarkup(s.teams):'<div class="placeholder">Создайте и проведите игру.</div>'; $('exportResults').disabled=!s}
function flagOptionHtml(value,index){
 const bands=QwizStage.stripeOption(value);if(bands)return bands;
 if(value&&typeof value==='object'&&typeof value.image_url==='string'&&/^https:\/\//i.test(value.image_url)){
  return '<span class="flag-choice-with-label"><img class="flag-choice-art" src="'+esc(value.image_url)+'" alt="Флаг, вариант '+String.fromCharCode(65+index)+'" loading="lazy" decoding="async">'+(typeof value.label==='string'?'<span class="flag-choice-label">'+esc(value.label)+'</span>':'')+'</span>';
 }
 return '<span>'+esc(typeof value==='object'?value?.label||'':value)+'</span>';
}
function flagOptionAnswer(value){return typeof value==='object'?value?.label||'Флаг':String(value??'—')}
function gameRichMarkup(q,locked){
 const kind=q.kind||'single', options=q.options||[], disabled=locked?' disabled':'';
 const frozenAt=i=>q._phase==='question'&&Array.isArray(q._allowedIndices)&&!q._allowedIndices.includes(i);
 const select=(values,cls,first='Выберите')=>'<select class="'+cls+'"'+disabled+'><option value="">'+first+'</option>'+
   values.map((v,i)=>'<option value="'+i+'">'+esc(v)+'</option>').join('')+'</select>';
 if(q.flag_assembly)return QwizStage.assemblyMarkup(q,locked)+'<button class="btn btn-dark rich-send assembly-submit" type="button" data-submit-rich disabled>ОК</button>';
 if(kind==='multi')return '<p class="muted-small">Выберите все правильные варианты, затем подтвердите выбор.</p><div class="rich-choices">'+options.map((v,i)=>'<label class="rich-choice'+(frozenAt(i)?' is-penalty-frozen':'')+'"><input type="checkbox" data-multi="'+i+'"'+(frozenAt(i)?' disabled data-penalty-frozen="true"':disabled)+'><span class="letter">'+String.fromCharCode(65+i)+'</span><span>'+flagOptionHtml(v,i)+'</span></label>').join('')+'</div>'+
  '<button class="btn btn-dark rich-send" type="button" data-submit-rich'+disabled+'>Подтвердить выбранные варианты →</button>';
 if(kind==='match')return '<div class="rich-rows">'+options.map((v,i)=>'<label class="rich-row"><span>'+esc(v)+'</span>'+select(q.match_choices||[],'rich-match','Соответствие')+'</label>').join('')+'</div>'+
 '<button class="btn btn-dark rich-send" type="button" data-submit-rich'+disabled+'>Проверить соответствия →</button>';
 if(['order','sequence'].includes(kind))return '<p class="muted-small">Укажите правильную последовательность элементов.</p><div class="rich-rows">'+
 options.map((_,i)=>'<label class="rich-row"><span>Позиция '+(i+1)+'</span>'+select(options,'rich-order','Выберите элемент')+'</label>').join('')+'</div>'+
 '<button class="btn btn-dark rich-send" type="button" data-submit-rich'+disabled+'>Отправить порядок →</button>';
 if(['text','riddle','puzzle','blitz','number','date','estimate'].includes(kind))
 return '<label class="rich-free">Ваш ответ<input id="richTextAnswer" maxlength="200" autocomplete="off" placeholder="'+(['number','estimate'].includes(kind)?'Введите число':kind==='date'?'Введите дату':'Введите ответ')+'"'+disabled+'></label>'+
 '<button class="btn btn-dark rich-send" type="button" data-submit-rich'+disabled+'>Отправить ответ →</button>';
 if(kind==='hotspot')return '<p class="muted-small">Нажмите на нужную область фотографии.</p><button type="button" id="richSpot" class="rich-hotspot"'+disabled+' aria-label="Выбрать точку на изображении">'+
 (typeof q.media_url==='string'&&/^https:\/\//i.test(q.media_url)?'<img src="'+esc(q.media_url)+'" alt="Изображение для поиска точки" draggable="false">':'<span>Изображение не указано</span>')+
 '<span class="rich-marker" id="richMarker" hidden>+</span></button><button type="button" class="btn btn-dark rich-send" data-submit-rich'+disabled+'>Подтвердить точку →</button>';
 return '<div class="option-list'+(options.some(option=>typeof option==='string'&&option.length>36)?' has-long-options':'')+'">'+options.map((option,i)=>{
  let classes='option';if(q._phase==='result'&&i===Number(q.correct))classes+=' correct';
  const picked=q._phase==='question'&&Number.isInteger(q._picked)&&q._picked===i;
  if(picked)classes+=' is-picked';
  const frozen=q._phase==='question'&&Array.isArray(q._allowedIndices)&&!q._allowedIndices.includes(i);
  if(frozen)classes+=' is-penalty-frozen';
  const pickedStyle=picked?' style="background-color:#eef0f3!important;border-color:#b9bec8!important;color:#282638!important;transition:none!important;"':'';
  return '<button type="button" class="'+classes+'" data-answer="'+i+'" aria-pressed="'+(picked?'true':'false')+'"'+pickedStyle+(frozen?' disabled aria-label="Вариант заморожен" data-penalty-frozen="true"':disabled)+'><span class="letter">'+String.fromCharCode(65+i)+'</span><span>'+flagOptionHtml(option,i)+'</span></button>';
 }).join('')+'</div>';
}
function gameRichResult(q){
 const k=q.kind||'single',s=q.solution||{};
 if(k==='poll')return 'Голосование завершено.';
 if(k==='multi')return 'Правильные варианты: '+(s.correct_indices||[]).map(i=>(q.options||[])[i]).join(', ');
 if(k==='match')return 'Соответствия: '+(q.options||[]).map((x,i)=>x+' → '+((s.matches||[])[i]||'—')).join('; ');
 if(['order','sequence'].includes(k))return 'Верный порядок: '+(s.order||[]).join(' → ');
 if(['text','riddle','puzzle','blitz','number','date','estimate'].includes(k))return 'Правильный ответ: '+(s.answer||'—');
 if(k==='hotspot')return 'Верная область отмечена ведущим.';
 return 'Правильный ответ: '+flagOptionAnswer((q.options||[])[Number(q.correct)]);
}
function personalResults(s,final=false){
 const metrics=s.public_stats||{};
 const teams=metrics.teams||s.teams||[],players=metrics.players||[];
 const stats=metrics.question_stats||[];
 const intro=final?'<div class="player-final-metrics"><span>'+QwizStage.countLabel(teams.length,{one:'команда',few:'команды',many:'команд'})+'</span><span>'+QwizStage.countLabel(teams.reduce((n,t)=>n+Number(t.members??t.players??0),0),{one:'участник',few:'участника',many:'участников'})+'</span><span>'+QwizStage.countLabel(Number(s.total||stats.length||0),{one:'вопрос',few:'вопроса',many:'вопросов'})+'</span></div>':'';
 return '<section class="personal-results'+(final?' player-final-results':'')+'">'+intro+
 '<h2>'+(final?'Рейтинг команд':'Скорость команд')+'</h2>'+
 (teams.length?(final?QwizStage.rankingList(teams,{isTeam:true,showTime:true}):QwizStage.teams(teams,{full:true,ranked:true})):'<p>Пока нет команд</p>')+
 '<h2>Личный рейтинг</h2>'+
 (players.length?(final?QwizStage.rankingList(players,{showCorrect:true}):QwizStage.leaderboard(players,10)):'<p>Пока нет результатов игроков</p>')+
 (final&&stats.length?QwizStage.questionStats(stats):'')+'</section>';
}
function roundScorePanel(view,title,final=false,endsAt=null){
 const rows=view?.teams||[],players=view?.players||[],reward=view?.reward||null;
 const arcade=['tug','rocket','captain','blitz','sequence_memory'].includes(view?.mode);
 const metricUnit=String(view?.metric_unit||'результат');
 const modeTitle=QwizStage.miniGameRules[view?.mode]?.title;
 const modeSubtitle=view?.mode==='blitz'?'Русская рулетка · продолжение игры':view?.mode==='captain'?'Дуэль капитанов · найденные пары':view?.mode==='tug'?'Тап-баттл · нажатия команды':modeTitle;
 const unitFor=isTeam=>String((isTeam?view?.team_unit:view?.player_unit)||'баллов');
 const fmtScore=x=>Number(x||0).toLocaleString('ru-RU',{maximumFractionDigits:0});
 const fmtMetric=x=>Number(x||0).toLocaleString('ru-RU',{notation:'compact',maximumFractionDigits:1});
 const value=(x,isTeam)=>arcade&&view.mode!=='blitz'?'<span class="round-performance">'+fmtMetric(x.metric)+' <small>'+esc(metricUnit)+'</small></span>':
  '<span class="round-question-points">'+fmtScore(x.score)+' <small>'+esc(unitFor(isTeam))+'</small></span>';
 const rowset=(a,isTeam)=>{
  if(!a.length)return '<p class="small-help">Результаты обрабатываются сервером</p>';
  const myRef=isTeam?ctx.room?.me?.team_id:ctx.room?.me?.id;
  const mobile=window.innerWidth<=680;
  const indices=mobile&&!isTeam?a.map((_,i)=>i).slice(0,3):a.map((_,i)=>i);
  const ownIndex=a.findIndex(x=>x.id===myRef);
  if(mobile&&!isTeam&&ownIndex>=3)indices.push(ownIndex);
  return '<ol class="round-score-list'+(isTeam?' team-matrix" style="--matrix-cols:'+QwizStage.matrixCols(a.length):'')+'">'+indices.map(i=>{
    const x=a[i],self=x.id===myRef,place=QwizStage.explicitRank(x.rank,i);
    return '<li class="'+(self?'is-mine':'')+(place===1?' is-leader':'')+(place<=3?' result-medal-'+place:'')+'"><span class="round-rank">'+place+
      '</span><strong>'+esc(x.nickname||x.name||'Участник')+(self?'<small class="round-own-label">'+(isTeam?'Ваша команда':'Вы')+'</small>':'')+'</strong><b>'+
      value(x,isTeam)+'</b></li>';
   }).join('')+'</ol>'+
   (mobile&&a.length>indices.length?'<p class="round-more-count">Ещё в рейтинге: '+(a.length-indices.length)+'</p>':'');
 };
 const myId=ctx.room?.me?.id,myTeamId=ctx.room?.me?.team_id;
 const myIndex=players.findIndex(x=>x.id===myId),teamIndex=rows.findIndex(x=>x.id===myTeamId);
 const team=teamIndex>=0?rows[teamIndex]:null,individual=myIndex>=0?players[myIndex]:null;
 const highlight=individual||team?'<div class="round-self-summary" aria-label="Ваши результаты">'+
  (team?'<div><span>ВАША КОМАНДА · '+QwizStage.explicitRank(team.rank,teamIndex)+' МЕСТО</span><strong>'+(arcade&&view.mode!=='blitz'?fmtMetric(team.metric):fmtScore(team.score))+'</strong><small>'+esc(arcade&&view.mode!=='blitz'?metricUnit:unitFor(true))+'</small></div>':'')+
  (individual?'<div><span>ВАШ РЕЗУЛЬТАТ · '+QwizStage.explicitRank(individual.rank,myIndex)+' МЕСТО</span><strong>'+(arcade&&view.mode!=='blitz'?fmtMetric(individual.metric):fmtScore(individual.score))+'</strong><small>'+esc(arcade&&view.mode!=='blitz'?metricUnit:unitFor(false))+'</small></div>':'')+
  '</div>':'';
 const rewardBanner=reward?'<div class="round-reward-banner is-'+(reward.tone==='harm'?'harm':'boost')+'"><strong>'+(reward.tone==='harm'?'Командный штраф':'Командный бонус')+' · '+esc(reward.title)+'</strong>'+
  '<p>Команда: '+esc(reward.target)+'. Эффект действует в следующем раунде.</p></div>':'';
 return '<section class="round-results-page'+(arcade?' is-arcade':'')+(final?' is-final':'')+'">'+
  '<span class="eyebrow">'+(final?'ИГРА ЗАВЕРШЕНА':modeTitle?'МИНИ-ИГРА ЗАВЕРШЕНА':'КОМАНДНЫЙ И ЛИЧНЫЙ РЕЙТИНГ')+'</span>'+
  '<h1>'+esc(modeTitle?'Итоги мини-игры':title||'Результаты')+'</h1>'+
  (modeSubtitle?'<p class="round-results-note">'+esc(modeSubtitle)+'</p>':'')+highlight+
  rewardBanner+'<div class="round-results-grid"><section><h2>Команды <small>'+rows.length+'</small></h2>'+rowset(rows,true)+'</section>'+
  '<section><h2>Участники <small>'+players.length+'</small></h2>'+rowset(players,false)+'</section></div>'+
  (!final?'<p class="round-results-next" id="playerNextStatus" role="status">'+
    (endsAt&&remaining(endsAt)>0?'Следующая карточка через <strong id="playerResultCountdown">'+remaining(endsAt)+'</strong> сек.':'Ожидаем перехода от сервера…')+'</p>':'')+'</section>';
}
function roundIntroMarkup(s){
 const mode=s.activity?.settings?.arcade_mode||s.activity?.settings?.queued_settings?.arcade_mode;
 if(QwizStage.miniGameRules[mode])return QwizStage.miniRulesMarkup(mode,remaining(s.ends_at),'playerCountdown');
 const {title,art:drawing}=QwizStage.roundPresentation(s);
 return '<section class="game-empty round-intro" aria-label="Представление раунда">'+
 '<div class="round-intro-symbol" aria-hidden="true">'+drawing+'</div><div class="eyebrow">СЛЕДУЮЩИЙ РАУНД</div>'+
 '<h1>'+esc(title)+'</h1><p>Подготовьтесь к новому испытанию</p>'+
 '<strong class="round-intro-count" data-round-intro-count><span id="playerCountdown">'+(remaining(s.ends_at)>0?remaining(s.ends_at):'')+'</span>'+(remaining(s.ends_at)>0?' сек.':' Начинаем!')+'</strong></section>';
}
function sharedGameStartMarkup(s){
 const countdown=remaining(s.ends_at);
 const names=(s.teams||[]).map(t=>t.name).filter(Boolean);
 const roster=names.slice(0,5).map(name=>'<span>'+esc(name)+'</span>').join('')+
  (names.length>5?'<span>Ещё команд: '+(names.length-5)+'</span>':'');
 return '<section class="game-empty round-intro shared-game-start" aria-label="Общее начало игры" data-start-stage="intro">'+
  '<span class="start-kicker">КВИЗ-ПРИЗ · КОМАНДНОЕ ИСПЫТАНИЕ</span>'+
  '<div class="welcome-orbit" aria-hidden="true"><span>✦</span><span>★</span><span>✧</span></div>'+
  '<h1>'+esc(s.activity?.title||'Начало игры')+'</h1>'+
  '<p class="start-subtitle">Все команды начинают одновременно. Приготовьтесь к первому раунду.</p>'+
  '<div class="start-countdown-label">ДО НАЧАЛА</div>'+
  '<strong class="start-countdown" data-round-intro-count><span id="playerCountdown">'+(countdown||'0')+'</span><small>сек.</small></strong>'+
  '<div class="welcome-dots" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>'+
  (roster?'<div class="start-team-list" aria-label="Команды игры">'+roster+'</div>':'')+
  '</section>';
}
let lobbyActionBusy=false;
window.QwizLobbyAction=async (action,input={})=>{
 if(lobbyActionBusy||!ctx.room?.room_id||!ctx.client)return;
 if(ctx.room.host===true){notice('gameNotice','Войдите повторно как участник, а не как преподаватель.','error');return;}
 lobbyActionBusy=true;
 try{
  const {error}=await ctx.client.rpc('qwiz_lobby_action',{p_room:ctx.room.room_id,p_action:action,p_input:input});
  if(error)throw error;
  signal('team');await refreshRoom(false);
  notice('gameNotice',action==='claim'?'Вы капитан. Ждём остальных.':action==='rename'?'Название команды изменено.':action==='elect'?'Голос принят.':'Новый капитан назначен.');
 }catch(error){notice('gameNotice',error.message||'Не удалось выполнить действие','error')}
 finally{lobbyActionBusy=false;}
};
function paintCaptainTimers(){
 const lb=ctx.room?.team_lobby;if(!lb?.captain_started_at||lb.captains_ready)return;
 const secs=Math.max(0,Math.floor((Date.now()+(ctx.clockOffset||0)-Date.parse(lb.captain_started_at))/1000));
 for(const el of document.querySelectorAll('[data-captain-elapsed]'))el.textContent=String(Math.floor(secs/60)).padStart(2,'0')+':'+String(secs%60).padStart(2,'0');
}
setInterval(paintCaptainTimers,1000);
function renderGame(){if(ctx.mode!=='game'||!ctx.room)return;const s=ctx.room;const el=$('gameContent');
 if(!window.QwizNoiseRound?.isNoise(s))window.QwizNoiseRound?.stop('player');
 if(!el.dataset.cinemaManaged&&QwizStage.holdCinema(el,s.room_id||s.code,s.index,s.phase,renderGame)){
  for(const btn of el.querySelectorAll('[data-answer],[data-submit-rich]'))btn.disabled=true;
  const note=el.querySelector('.player-answer-confirmation');if(note&&!note.classList.contains('success')&&note.textContent!=='Приём ответов завершён. Отрывок продолжается.')note.textContent='Приём ответов завершён. Отрывок продолжается.';
  return;
 }
 delete el.dataset.cinemaHold;if(s.phase==='question'&&s.cinema_wait_until)el.dataset.cinemaManaged='true';else delete el.dataset.cinemaManaged;const me=s.me;const myTeam=(s.teams||[]).find(t=>t.id===me?.team_id);
 const badge=$('playerRoomAvatar'),portrait=typeof me?.avatar==='string'&&/^fauna-(?:0[1-9]|[1-4][0-9]|50)$/.test(me.avatar)?me.avatar:'';
 if(badge&&badge.dataset.avatar!==portrait){
  badge.dataset.avatar=portrait;badge.hidden=!portrait;
  badge.innerHTML=portrait?QwizTeams.avatar(portrait):'';
 }
 text('playerGameTitle',s.title);const hideScoreboard=['random','election'].includes(s.team_lobby?.mode)&&!s.team_lobby.confirmed;
 text('playerTeamName',hideScoreboard?'Команда появится после подтверждения':myTeam?.name||'Команда пока не назначена');
 const scoreboard=hideScoreboard?'':teamMarkup(s.teams);
 if(ctx.playerScoreboardMarkup!==scoreboard){$('playerScoreboard').innerHTML=scoreboard;ctx.playerScoreboardMarkup=scoreboard;}
 QwizTeams.playerPanel($('playerTeamPanel'),s);
 // Random team creation uses one single full-height scene; the legacy header
 // previously repeated the infinity icon or team-confirmation panel above it.
 $('playerTeamPanel').hidden=s.phase==='lobby'&&(['random','election'].includes(s.team_lobby?.mode)||(s.team_lobby?.mode==='captain'&&!s.team_lobby?.captains_ready));
 const cue=s.phase+':'+s.index;if(cue!==ctx.gameCue){ctx.gameCue=cue;if(s.phase==='result')QwizStage.audio.play('reveal');else if(s.phase==='finished')QwizStage.audio.play(s.activity?.sound||'fanfare');else if(s.phase==='question')QwizStage.audio.play('pop')}
 $('playerTeamProgress').hidden=true;
 window.QwizArcade?.syncWallet(s,ctx);
 const renderKey=[s.code,s.index,s.phase,questionGeneration(s),s.activity?.type,s.activity?.title,s.activity?.settings?.arcade_mode,s.activity?.settings?._noise_attempt,s.activity?.settings?.queued_settings?.arcade_mode,s.activity?.settings?.round_card,s.activity?.settings?.queued_kind,s.activity?.icon,s.round_results?.mode, s.phase==='intermission'&&s.activity?.type==='round_stats'?JSON.stringify(s.round_results||null):'', s.phase==='result'?JSON.stringify(s.answer||null):'', ['result','finished'].includes(s.phase)?JSON.stringify(s.public_stats||null):'',s.has_answer,s.eligible,s.roulette_skip,JSON.stringify(s.penalty||null),s.total,s.question?.kind,s.question?.prompt,s.paused,me?.team_id,s.question?.kind==='video'?!!s.ends_at:'',s.team_lobby?.mode,s.team_lobby?.team_count,s.team_lobby?.confirmed,s.team_lobby?.captain_count,s.team_lobby?.captains_ready,s.team_lobby?.my_captain,s.team_lobby?.can_vote,s.team_lobby?.my_vote,s.phase==='lobby'?myTeam?.name:'',
  s.phase==='lobby'&&s.team_lobby?.mode==='election'?JSON.stringify(s.team_lobby?.candidates||[]):''].join(':');
 if(ctx.gameRenderKey===renderKey)return;
 ctx.gameRenderKey=renderKey;
 QwizStage.cancelAssemblyDrag?.(el);
 if((!s.has_answer||s.phase!=='question')&&$('gameNotice').classList.contains('success'))notice('gameNotice','');
 if(s.phase!=='intermission'||!window.QwizArcade?.isArcade(s.activity)||s.roulette_skip)window.QwizArcade?.stop('player');
  if(s.phase!=='intermission'||s.activity?.settings?.arcade_mode!=='russia_map')window.QwizGeo?.stop('player');
 if(s.phase==='lobby'&&s.team_lobby){
  const lb=s.team_lobby;
  if(lb.mode==='election'&&lb.confirmed){
   const candidates=Array.isArray(lb.candidates)?lb.candidates:[];
   const form=el.querySelector('[data-captain-election]');
   const local=form?.dataset.room===s.code&&form.dataset.team===String(me?.team_id)?form.querySelector('select')?.value:'';
   const choice=candidates.some(c=>String(c.id)===local)?local:lb.my_vote||'';
   const title=lb.captains_ready?'Капитаны избраны':myTeam?'Выборы капитана':'Подключение к команде';
   const desc=lb.captains_ready?'Ждите начала игры.':lb.can_vote?'Капитану нужно больше половины голосов. До выбора голос можно изменить.':
    myTeam?'Голосование в вашей команде закрыто или недоступно. Ждём остальных.':'Преподаватель распределяет участников.';
   el.innerHTML='<section class="player-captain-election" aria-label="'+esc(title)+'"><p class="eyebrow">'+esc(myTeam?.name||'КВИЗ-ПРИЗ')+'</p>'+
    '<h1>'+esc(title)+'</h1><p>'+esc(desc)+'</p>'+
    (lb.can_vote&&candidates.length?'<form data-captain-election data-room="'+esc(s.code)+'" data-team="'+esc(me?.team_id)+'"><label>За кого голосуете<select required><option value="">Выберите участника</option>'+
      candidates.map(c=>'<option value="'+esc(c.id)+'" '+(String(c.id)===String(choice)?'selected':'')+'>'+esc(c.name)+'</option>').join('')+
      '</select></label><button type="submit" class="team-invite-button">'+(lb.my_vote?'Изменить голос':'Проголосовать')+'</button></form>':'')+
    '<p class="small-help">Капитаны: '+(Number(lb.captain_count)||0)+' из '+(Number(lb.team_count)||0)+'</p></section>';
   const ballot=el.querySelector('[data-captain-election]');
   if(ballot)ballot.onsubmit=e=>{
    e.preventDefault();
    const id=ballot.querySelector('select').value;
    if(id&&id!==String(lb.my_vote||'')&&candidates.some(c=>String(c.id)===id))void window.QwizLobbyAction('elect',{player_id:id});
   };
   text('playerStatus',title);return;
  }
  let title='',desc='';
  if(['random','election'].includes(lb.mode)&&!lb.confirmed){title='Создаю команды';desc='Все участники подключаются по одному QR-коду. Преподаватель распределит команды и подтвердит составы.';}
  else if(lb.mode==='captain'&&!lb.captains_ready){title='Выбираем капитанов';desc='Назначено '+lb.captain_count+' из '+lb.team_count+'. Время с первого выбора: <strong data-captain-elapsed="'+esc(lb.captain_started_at||'')+'">00:00</strong>';}
  else if(lb.mode==='captain'){title=lb.my_captain?'Вы капитан!':'Собираем команды';desc=lb.my_captain?'Покажите QR-код остальным участникам, чтобы они присоединились к вашей команде.':'Сканируйте QR одного из капитанов, чтобы присоединиться к команде.';}
  else {title='Идите к своей команде';desc='Ваша команда: '+esc(myTeam?.name||'ожидание распределения')+'. Команды показаны на общем экране.';}
  const complete=lb.confirmed||lb.captains_ready;
   const captainQr=lb.mode==='captain'&&lb.captains_ready&&lb.my_captain&&myTeam;
  const checkSvg='<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M14 32l12 12L51 19" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const confirmCard=complete&&myTeam?'<div class="team-confirm-card"><span class="team-confirm-emoji" aria-hidden="true">'+QwizStage.icon(myTeam,true)+'</span><div><small>ВАША КОМАНДА</small><strong>'+esc(myTeam.name)+'</strong></div></div>':'';
   el.innerHTML='<section class="player-team-building'+(complete?' is-complete':'')+(captainQr?' is-captain-qr':'')+'" aria-label="'+esc(title)+'">'+
   (captainQr?'':confirmCard)+
   '<div class="team-building-center">'+(captainQr?'<div class="captain-scene-head">'+confirmCard:'')+'<span class="eyebrow">КВИЗ-ПРИЗ · КОМАНДЫ</span>'+(captainQr?'</div>':'')+
   (captainQr?'<div class="captain-qr-image captain-scene-qr" role="img" aria-label="QR-код вашей команды"></div>':'<div class="team-building-glow" aria-hidden="true">'+(complete?checkSvg:'<svg class="team-infinity-svg" viewBox="0 0 240 146" fill="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="infinityLavender" x1="24" y1="0" x2="220" y2="150"><stop stop-color="#7c3ee6"/><stop offset="1" stop-color="#a34af4"/></linearGradient></defs><path d="M120 74C97 39 75 24 51 24 23 24 12 48 12 73c0 30 15 48 42 48 28 0 50-27 66-47Zm0 0c24-34 47-50 69-50 27 0 40 20 40 47 0 29-17 50-42 50-27 0-48-22-67-47Z" stroke="url(#infinityLavender)" stroke-width="19" stroke-linecap="round" stroke-linejoin="round"/></svg>')+'</div>')+
   (captainQr?'<div class="captain-scene-foot">':'')+'<h1>'+title+'</h1><p>'+desc+'</p>'+(captainQr?'</div>':'')+
   (lb.mode==='captain'&&!lb.captains_ready&&lb.can_claim&&!lb.my_captain?'<button type="button" class="player-captain-claim-button" data-claim-captain>Я капитан</button>':'')+
   (lb.mode==='captain'&&!lb.captains_ready&&lb.my_captain?'<div class="player-captain-confirmation">Вы зарегистрированы как капитан. Ожидаем остальных.</div>':'')+
   '</div></section>';
  if(captainQr)QwizTeams.qr(el.querySelector('.captain-scene-qr'),QwizTeams.url(s.code,myTeam.id,me.id),256);
   const claim=el.querySelector('[data-claim-captain]');if(claim)claim.addEventListener('click',()=>window.QwizLobbyAction?.('claim',{}));
  text('playerStatus',title);return;
 }
 if(s.phase==='lobby'){el.innerHTML='<section class="game-empty game-lobby-wait" aria-label="Ожидание начала игры">'+
 '<div class="lobby-ambient" aria-hidden="true"></div>'+
 '<div class="lobby-signal" aria-hidden="true">'+
 '<span class="lobby-signal-ring ring-outer"></span><span class="lobby-signal-ring ring-inner"></span>'+
 '<span class="lobby-signal-axis axis-horizontal"></span><span class="lobby-signal-axis axis-vertical"></span>'+
 '<span class="lobby-signal-node node-n"></span><span class="lobby-signal-node node-e"></span>'+
 '<span class="lobby-signal-node node-s"></span><span class="lobby-signal-node node-w"></span>'+
 '<span class="lobby-signal-center"><span class="lobby-signal-spark"></span></span></div>'+
 '<div class="eyebrow lobby-room-code">КОМНАТА '+esc(s.code)+'</div>'+
 '<h1>Скоро начнём!</h1><p>Команды собираются. Игра откроется одновременно для всех участников.</p>'+
 '<div class="lobby-team-chip"><span class="lobby-team-dot" aria-hidden="true"></span>'+esc(myTeam?.name||'Ожидание команды')+'</div>'+
 '<div class="lobby-progress" aria-label="Ожидание старта"><span></span></div>'+
 '<p class="lobby-people" role="status">Ожидайте сигнала преподавателя</p></section>';
 text('playerStatus','Подключён. Ожидайте начала.');return}
 if(s.phase==='finished'){el.innerHTML='<div class="game-empty player-finale-screen"><div class="eyebrow">ИГРА ЗАВЕРШЕНА</div><h1>Итоги всей игры</h1><p>Общий зачёт команд и участников</p>'+personalResults(s,true)+'</div>';text('playerStatus','Игра завершена.');return}
 if(s.roulette_skip){
  window.QwizArcade?.stop('player');window.QwizGeo?.stop('player');
  el.innerHTML='<section class="roulette-skip" aria-label="Пропуск раунда"><div class="roulette-skip-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="17" stroke="currentColor" stroke-width="2.5"/><path d="M17 17l14 14m0-14L17 31" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></div><div class="eyebrow">РУССКАЯ РУЛЕТКА · ПАУЗА</div><h1>Ты убит</h1><p>Результат предыдущего испытания. После этого раунда вы автоматически вернётесь в игру.</p><strong id="rouletteSkipClock">'+(s.ends_at?remaining(s.ends_at)+' сек.':'Ожидайте следующего раунда')+'</strong></section>';
  text('playerStatus','Вы наблюдаете. Следующий раунд будет доступен автоматически.');return;
 }
 const question=s.question;
 if(s.phase==='intermission'){
  if(s.activity?.type==='intro'){
   el.innerHTML=sharedGameStartMarkup(s);
   text('playerStatus','Игра начинается одновременно на всех экранах.');
   return;
  }
  if(s.activity?.type==='card_intro'){
   el.innerHTML=roundIntroMarkup(s);text('playerStatus','Заставка следующей игры.');return;
  }
  if(window.QwizNoiseRound?.isNoise(s)){QwizStage.audio.stop();window.QwizNoiseRound.mount('player',el,s,ctx.client);text('playerStatus','Замер шума · аудио не записывается');return;}
  if(window.QwizGeo?.mountPlayer(el,s,{client:ctx.client})){
     text('playerStatus','Карта России: индивидуальные задания сохраняются на сервере.');return;
   }
   if(window.QwizArcade?.mountPlayer(el,s,ctx)){
    text('playerStatus','Командное испытание. Зарабатывайте бонусы для следующего раунда.');return;
  }
   if(s.activity?.type==='round_stats'){
    el.innerHTML=roundScorePanel(s.round_results,'Итоги раунда',false,s.ends_at);text('playerStatus','Следующий этап начнётся автоматически.');return;
  }
  const type=s.activity?.type||'break';
   const hasStandings=['team_stats','player_stats'].includes(type);
   el.innerHTML=hasStandings?
     '<div class="game-empty game-statistics-panel"><span class="eyebrow">РЕЗУЛЬТАТЫ РАУНДА</span><h1>'+esc(s.activity?.title||'Рейтинг')+'</h1>'+
     '<p>Следующий этап начнётся автоматически после показа результатов.</p>'+
     personalResults(s,true)+'</div>':
     '<div class="game-empty"><div class="eyebrow">ДОПОЛНИТЕЛЬНАЯ АКТИВНОСТЬ</div><h1>'+esc(s.activity?.title||'Перерыв')+'</h1><p>Переход к следующему этапу произойдёт автоматически.</p></div>';
   text('playerStatus','Ожидаем продолжения.');
   return;
 }
 if(s.phase==='countdown'){
   el.innerHTML=roundIntroMarkup(s);
   text('playerStatus','Общий обратный отсчёт перед раундом.');
   // The projector releases promptly; players use a staggered fallback to avoid a simultaneous 40-client burst.
   return;
 }
 if(!question){el.innerHTML='<p class="placeholder">Ожидаем вопрос.</p>';return}
 const time=remaining(s.ends_at);
 const done=!!s.has_answer;const eligible=s.eligible!==false;const locked=s.phase!=='question'||done||(time===0&&!cinemaAnswerOpen(s))||!eligible||!!s.paused;
 const richKind=question.kind||'single';
 const richLocked=locked;
 const picked=ctx.pickedAnswer?.room_id===s.room_id&&ctx.pickedAnswer?.index===s.index
  ?ctx.pickedAnswer.choice:null;
 let optsMarkup=gameRichMarkup({...question,_phase:s.phase,_picked:picked,_allowedIndices:s.penalty?.allowed_indices},richLocked);
 let interactive='';
 if(richKind==='hotspot'&&s.phase==='question'){interactive=optsMarkup.match(/<button type="button" id="richSpot"[\s\S]*?<\/button>/)?.[0]||'';optsMarkup=optsMarkup.replace(interactive,'').replace(/<p class="muted-small">[\s\S]*?<\/p>/,'')}
 const hint=s.phase==='question'?(optsMarkup.match(/^<p class="muted-small">[\s\S]*?<\/p>/)?.[0]||''):'';
 if(hint)optsMarkup=optsMarkup.slice(hint.length);
 const clip=richKind==='video'?(s.phase!=='question'?'':QwizStage.videoMarkup(null,'rich-media',question.illustration_url,true)):
  richKind==='audio'?QwizStage.audioMarkup(question.media_url,'rich-media'):'';
 const media=clip||QwizStage.rutubeSegment(question.media_url)?'':QwizStage.illustration(question,s.answer,interactive);
 const markup='<div class="player-question-top"><span class="eyebrow">Вопрос '+(s.index+1)+' / '+s.total+'</span>'+QwizStage.clockMarkup(s,'playerTimer')+'</div><div class="player-question-layout"><div class="player-prompt">'+media+'<h1>'+QwizStage.promptContent(question.prompt)+'</h1>'+clip+hint+'</div><div class="player-responses">'+
 (s.phase==='question'&&s.penalty?.kind?'<p class="player-penalty" role="status"><strong>'+ (s.penalty.kind==='blind_zone'?'Слепая зона':'Туман времени')+'</strong><span>'+ (s.penalty.kind==='blind_zone'?'Доступны только два случайных варианта; остальные заморожены.':'Время ответа вашей команды сокращено на 25%.')+'</span></p>':'')+
 (s.paused&&s.phase==='question'?'<p class="notice" role="status">Игра на паузе. Отправка ответов временно недоступна.</p>':'')+
 (s.phase==='result'?'<section class="player-answer answer-reveal" role="status"><span>'+(richKind==='poll'?'ИТОГ ГОЛОСОВАНИЯ':'ПРАВИЛЬНЫЙ ОТВЕТ')+'</span>'+
 (QwizStage.correctFlagMarkup(question,s.answer)
   ?QwizStage.correctFlagMarkup(question,s.answer)
   :typeof s.answer?.image_url==='string'&&/^https:\/\//i.test(s.answer.image_url)
     ?'<div class="result-flag-image"><img src="'+esc(s.answer.image_url)+'" alt="Правильный флаг государства" decoding="async"></div>'
     :'<h2>'+esc(s.answer?.text||gameRichResult(question).replace(/^Правильный ответ: /,''))+'</h2>')+
 (question.flag_assembly?'<p class="assembly-verdict" id="assemblyVerdict" role="status">Проверяем ваш ответ…</p>':'')+
 ((question.explanation||s.answer?.explanation)?'<p>'+esc(question.explanation||s.answer.explanation)+'</p>':'')+'</section>'+(question.flag_assembly?'':personalResults(s)):optsMarkup+'<p class="notice player-answer-confirmation'+(done?' success':'')+'" role="status" aria-live="polite">'+(done?'Ответ принят.':time===0&&!cinemaAnswerOpen(s)?'Приём ответов завершён.' :'')+'</p>')+'</div></div>';
 // Keep the same player mounted when the answer or timer state changes.
 const rutube=QwizStage.rutubeSegment(question.media_url);
 const sceneKey=s.phase==='question'&&(rutube||['audio','video'].includes(richKind)&&clip)
  ?JSON.stringify([s.room_id||s.code,s.index,richKind==='video'?question.illustration_url:question.media_url]):'';
 if(sceneKey&&sceneKey===el.dataset.cinemaKey&&el.querySelector('.player-prompt :is(.qwiz-rutube,.qwiz-question-audio,.qwiz-cinema-fallback,video)')){
  const blocks=document.createElement('template');blocks.innerHTML=markup;
  for(const sel of ['.player-question-top','.player-responses'])
   el.querySelector(sel)?.replaceWith(blocks.content.querySelector(sel));
 }else el.innerHTML=markup;
 el.dataset.cinemaKey=sceneKey;
 if(sceneKey&&rutube)QwizStage.stampCinema(el,s.room_id||s.code,s.index);
 if(question.flag_memory&&s.phase==='question'){
  const controls=el.querySelector('.option-list');if(controls)controls.setAttribute('data-memory-answer','');
 }
 if(s.phase==='result')el.querySelector('.player-answer')?.insertAdjacentHTML('beforeend',QwizStage.sourceLinks(s.answer));
 QwizStage.updateClock(s,ctx.clockOffset,document,'playerTimer',!s.paused);QwizStage.hydrateIllustrations(el);QwizStage.hydrateAssembly(el,question);
 if(ownsAnswerClaim(ctx.answerClaim))lockClaimControls(ctx.answerClaim);
 if(s.phase==='result'&&question.flag_assembly)void showAssemblyVerdict(s);
 text('playerStatus',s.paused?'Игра приостановлена ведущим. Ожидайте продолжения.':!eligible?(me?.team_id&&Number(me.entry_question)>s.index?'Вы подключились во время игры. Участвуете со следующего вопроса.':!me?.team_id?'Ожидайте распределения в команду.':'Этот раунд не назначен вашей команде или участнику.'):s.phase==='result'?'Результат открыт. Скоро следующий вопрос.':done?'Ответ записан на сервере.':'Ваш ответ ещё не отправлен.');
}
async function showAssemblyVerdict(s){
 const slot=document.getElementById('assemblyVerdict'),client=ctx.client;
 const key=assemblyVerdictKey(s);
 if(!slot||!client||!key)return;
 let read=ctx.assemblyVerdictRead;
 if(read?.key!==key||read.client!==client){
  read={key,client,promise:requestAssemblyVerdict(client,s)};
  ctx.assemblyVerdictRead=read;
 }
 const current=()=>ctx.client===client&&assemblyVerdictKey(ctx.room)===key&&slot.isConnected;
 try{
  const data=await read.promise;
  if(ctx.assemblyVerdictRead!==read||!current())return;
  slot.textContent=data?.answered===true?(data.correct?'Ваш ответ правильный':'Ваш ответ неправильный'):'Вы не отправили ответ';
  slot.classList.toggle('is-correct',data?.correct===true);
  slot.classList.toggle('is-wrong',data?.answered===true&&data?.correct!==true);
 }catch{
  if(ctx.assemblyVerdictRead&&ctx.assemblyVerdictRead!==read)return;
  if(ctx.assemblyVerdictRead===read)ctx.assemblyVerdictRead=null;
  if(current())slot.textContent='Результат участника временно недоступен';
 }
}
async function requestAssemblyVerdict(client,s){
 const controller=new AbortController();
 let timer;
 try{
  const query=client.rpc('qwiz_my_question_result',{p_room:s.room_id,p_index:s.index});
  const {data,error}=await Promise.race([
   typeof query?.abortSignal==='function'?query.abortSignal(controller.signal):query,
   new Promise((_,reject)=>{timer=setTimeout(()=>{reject(Error('Ожидание результата истекло'));controller.abort();},5000);})
  ]);
  if(error)throw error;
  return data;
 }finally{if(timer!==undefined)clearTimeout(timer);}
}
function assemblyVerdictKey(s){
 return s?.phase==='result'&&s.question?.flag_assembly&&s.room_id
  ?JSON.stringify([s.room_id,s.index,s.me?.id??null]):null;
}
async function advance(action){const s=ctx.room;if(!s)return;busy($('host'+({start:'Start',reveal:'Reveal',next:'Next',finish:'Finish'})[action]),true);notice('hostNotice','');
 try{if(action==='finish'&&!confirm('Завершить эту игру?'))return;
  await rpc('qwiz_party_control',{p_room:s.room_id,p_action:action});signal('phase');await refreshRoom();if(action==='finish')tab('results');
 }catch(e){notice('hostNotice',e.message,'error')}finally{for(const b of ['hostStart','hostReveal','hostNext','hostFinish'])busy($(b),false)}}
async function assign(playerId,teamId){if(!ctx.room||ctx.room.phase!=='lobby')return;try{await rpc('org_next_assign',{p_room:ctx.room.room_id,p_player:playerId,p_team:teamId});signal('team');await refreshRoom()}catch(e){notice('hostNotice',e.message,'error')}}
const answerButtons='#gameContent [data-answer],#gameContent [data-submit-rich]';
const answerCheckingMessage='Проверяем, принят ли ответ…';
function matchesAnswerQuestion(claim,s=ctx.room){
 return !!claim&&!!s&&s.phase==='question'&&s.room_id===claim.room&&s.code===claim.code&&s.index===claim.index&&
  questionGeneration(s)===claim.generation&&s.me?.id===claim.member&&ctx.client===claim.client&&ctx.roomCode===claim.boundCode&&ctx.playerRoomUser===claim.user;
}
function answerClaimScope({room,code,index,generation,member,boundCode,user,client}){return {room,code,index,generation,member,boundCode,user,client};}
function ownsAnswerClaim(claim){return !!claim&&ctx.answerClaim===claim&&matchesAnswerQuestion(claim);}
function clearAnswerClaim(claim=ctx.answerClaim){
 if(!claim||ctx.answerClaim!==claim)return;
 ctx.answerClaim=null;
 claim.controller.abort();
}
function lockClaimControls(claim){
 if(!ownsAnswerClaim(claim)||ctx.mode!=='game')return;
 for(const button of qa(answerButtons)){
  if(!claim.controls.has(button))claim.controls.set(button,button.disabled);
  busy(button,true);
 }
 if(claim.checking){
  const note=q('#gameContent .player-answer-confirmation');
  if(note&&note.textContent!==answerCheckingMessage)note.textContent=answerCheckingMessage;
 }
}
function reopenCheckedAnswer(claim){
 if(!ownsAnswerClaim(claim))return;
 clearAnswerClaim(claim);
 if(ctx.mode!=='game')return;
 const s=ctx.room, locked=s.paused||s.has_answer||s.eligible===false||!navigator.onLine||
  $('gameContent').dataset.cinemaHold||(!cinemaAnswerOpen(s)&&remaining(s.ends_at)===0);
 const memoryLocked=!!s.question?.flag_memory&&Date.parse(s.question.memory_until)>Date.now()+ctx.clockOffset;
 for(const [button,wasDisabled] of claim.controls){
  if(!button.isConnected)continue;
  button.removeAttribute('aria-busy');
  button.disabled=!!locked||Boolean(button.dataset.answer!==undefined&&(wasDisabled||memoryLocked||button.dataset.penaltyFrozen==='true'))||
    Boolean(s.question?.flag_assembly&&button.dataset.submitRich!==undefined&&!QwizStage.assemblyItems($('gameContent'),s.question));
 }
 const note=q('#gameContent .player-answer-confirmation');
 if(note?.textContent===answerCheckingMessage)note.textContent='';
 if(remaining(s.ends_at)>0||cinemaAnswerOpen(s))notice('gameNotice',claim.error,'error');
 lockDisconnectedAnswers();
}
function startAnswerClaim(s){
 if(ctx.answerPending)return null;
 clearAnswerClaim();
 const claim={room:s.room_id,code:s.code,index:s.index,generation:questionGeneration(s),member:s.me?.id,boundCode:ctx.roomCode,user:ctx.playerRoomUser,
  client:ctx.client,controller:new AbortController(),controls:new Map(),checking:false};
 ctx.answerClaim=claim;
 lockClaimControls(claim);
 notice('gameNotice','');
 return claim;
}
async function completeAnswerClaim(claim,method,args,accept,ordinary=false){
 try{
  const result=await sendAnswerOnce(method,args,claim);
  if(!ownsAnswerClaim(claim))return;
  if(result?.accepted!==true)throw Error('Не удалось подтвердить ответ. Можно отправить его ещё раз.');
  accept();
  ctx.answerAck.scope=answerClaimScope(claim);
  clearAnswerClaim(claim);
  ctx.room.has_answer=true;ctx.gameRenderKey='';renderGame();
  if(ctx.mode==='game'){QwizStage.audio.play('accept');notice('gameNotice','');}
  // Reuse the phase-event read when a healthy socket reports early completion.
  // Keep a short, jittered backup in case the broadcast is late or lost.
  const timeLeft=Date.parse(ctx.room.ends_at)-Date.now()-ctx.clockOffset;
  if(ordinary&&ctx.lastRealtimeStatus==='SUBSCRIBED'&&
     !ctx.connectionStale&&!ctx.reconnectRequiresState&&!ctx.room.paused&&timeLeft>2500){
   scheduleRefresh(1700+Math.floor(Math.random()*800));
  }else void refreshRoom(false);
 }catch(e){
  if(!ownsAnswerClaim(claim))return;
  claim.error=claim.controller.signal.aborted?'Не удалось подтвердить ответ. Можно отправить его ещё раз.':e.message;
  claim.checking=true;
  lockClaimControls(claim);
  // Never resend on uncertainty. A read started after this failure (or any
  // authoritative positive receipt) resolves the claim; older false reads cannot.
  await refreshRoom(false);
  if(!ownsAnswerClaim(claim)||ctx.mode!=='game')return;
  if(ctx.room?.has_answer)notice('gameNotice','');
 }
}
async function submitAnswer(choice){
 const s=ctx.room;
 if(Array.isArray(s?.penalty?.allowed_indices)&&!s.penalty.allowed_indices.includes(choice))return;
 if($('gameContent').dataset.cinemaHold||(!cinemaAnswerOpen(s)&&remaining(s?.ends_at)===0))return;
 if(ctx.mode!=='game'||!s||s.phase!=='question'||s.paused||s.has_answer||s.eligible===false||ctx.answerPending)return;
 if(!navigator.onLine){updateConnectionHealth(false);return}
 if(ctx.connectionStale)updateConnectionHealth(false);
 const claim=startAnswerClaim(s);if(!claim)return;
 ctx.pickedAnswer={room_id:ctx.room.room_id,index:ctx.room.index,choice};
 const buttons=qa('#gameContent [data-answer]');
 buttons.forEach(x=>{
  const picked=Number(x.dataset.answer)===choice;
  x.classList.toggle('is-picked',picked);
  x.setAttribute('aria-pressed',String(picked));
  // Inline fallback also covers third-party/old theme CSS that overrides .option.
  for(const property of ['background-color','border-color','color']){
   if(picked)x.style.setProperty(property,{
    'background-color':'#eef0f3','border-color':'#b9bec8',color:'#282638'
   }[property],'important');
   else x.style.removeProperty(property);
  }
  if(picked)x.style.setProperty('transition','none','important');
  else x.style.removeProperty('transition');
 });
 const sentRoom=s.room_id,sentIndex=s.index;
 const ordinary=['single','boolean','flag','portrait','image'].includes(s.question?.kind||'single');
 const useLegacy=ordinary&&!claim.generation;
 return completeAnswerClaim(claim,useLegacy?'org_next_answer':'qwiz_submit_answer',
  useLegacy?{p_room:sentRoom,p_choice:choice}:{p_room:sentRoom,p_payload:guardedChoice(claim,{index:choice})},
  ()=>{ctx.answerAck={room_id:sentRoom,index:sentIndex};},ordinary);
}
async function submitRichAnswer(){
 if($('gameContent').dataset.cinemaHold||(!cinemaAnswerOpen(ctx.room)&&remaining(ctx.room?.ends_at)===0))return;
 const s=ctx.room,q=s?.question;if(ctx.mode!=='game'||!s||!q||s.phase!=='question'||s.paused||s.has_answer||s.eligible===false||ctx.answerPending)return;if(!navigator.onLine){updateConnectionHealth(false);return}if(ctx.connectionStale)updateConnectionHealth(false);
 const kind=q.kind||'single';let payload={};
 if(q.flag_assembly){
  QwizStage.cancelAssemblyDrag?.($('gameContent'));
  const items=QwizStage.assemblyItems($('gameContent'),q);
  if(!items){notice('gameNotice','Сначала соберите весь флаг.','error');return}
  payload={items};
 }else if(kind==='multi'){
  const indices=qa('#gameContent [data-multi]').filter(x=>x.checked).map(x=>Number(x.dataset.multi));
  if(!indices.length){notice('gameNotice','Отметьте хотя бы один вариант.','error');return}
  if(Array.isArray(s.penalty?.allowed_indices)&&indices.some(i=>!s.penalty.allowed_indices.includes(i)))return;payload={indices};
 }else if(kind==='match'){
  const rows=qa('#gameContent select.rich-match'),items=rows.map(x=>x.value===''?null:q.match_choices[Number(x.value)]);
  if(items.some(x=>x===null)){notice('gameNotice','Заполните все соответствия.','error');return}
  payload={items};
 }else if(['order','sequence'].includes(kind)){
  const rows=qa('#gameContent select.rich-order'),items=rows.map(x=>x.value===''?null:q.options[Number(x.value)]);
  if(items.some(x=>x===null)||new Set(items).size!==items.length){notice('gameNotice','Каждый элемент должен быть выбран ровно один раз.','error');return}
  payload={items};
 }else if(kind==='hotspot'){
  if(!ctx.hotspotPoint||ctx.hotspotQuestion!==s.code+':'+s.index){notice('gameNotice','Отметьте точку на картинке.','error');return}
  payload=ctx.hotspotPoint;
 }else{
  const textAnswer=$('richTextAnswer')?.value.trim();
  if(!textAnswer){notice('gameNotice','Введите ответ.','error');return}
  payload={text:textAnswer};
 }
 const claim=startAnswerClaim(s);if(!claim)return;
 return completeAnswerClaim(claim,'qwiz_submit_answer',{p_room:s.room_id,p_payload:guardedChoice(claim,payload)},
  ()=>{ctx.answerAck={room_id:s.room_id,index:s.index};});
}
function exportResults(){const s=ctx.room;if(!s)return;const rows=[['Место','Команда','Игроков','Очков'],...s.teams.slice().sort((a,b)=>b.score-a.score).map((x,i)=>[i+1,x.name,x.players,x.score])];const csv='\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='org-party-'+s.code+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function copyInvite(){if(!ctx.roomCode)return;const invite=joinUrl(ctx.roomCode);try{await navigator.clipboard.writeText(invite);notice('hostNotice','Ссылка скопирована.','success')}catch{notice('hostNotice','Ссылка для приглашения: '+invite)}}
// Regular polls are only a fallback. If an event just confirmed a fresh
// snapshot for this room on this connection, keep the normal interval *from it*.
// Never use this delay for realtime, reconnect, deadline checks or answer reads.
function recentRoomReadDelay(state,now,cadence){
 if(state.mode!=='game'||state.roomCode!==state.lastRefreshCode||
    state.connectionEpoch!==state.lastRefreshEpoch||state.reconnectRequiresState||state.snapshotFailures)return 0;
 const age=now-state.lastRefresh;
 return age>=0&&age<cadence?cadence-age:0;
}
function roomPollOffset(random=Math.random){return Math.floor(Math.max(0,Math.min(0.999999,Number(random())||0))*20000)}
// A deadline can trigger at most one eager read per phase/client.
// The normal staggered poll remains the fallback if Realtime disconnects.
function deadlinePhaseKey(r){return r?[r.code,r.index,r.phase,r.activity?.type||'',r.ends_at||''].join(':'):null;}
 function scheduleDeadlineRefresh(delay=700){
 const r=ctx.room;
 if(!r||!ctx.roomCode||ctx.connectionStale||document.hidden||!navigator.onLine)return;
 const key=deadlinePhaseKey(r);
 if(ctx.deadlineRefreshKey===key)return;
 ctx.deadlineRefreshKey=key;
 if(ctx.releaseTimer)clearTimeout(ctx.releaseTimer);
 ctx.releaseTimer=setTimeout(()=>{
  ctx.releaseTimer=null;
  if(ctx.roomCode===r.code&&deadlinePhaseKey(ctx.room)===key&&!ctx.room?.paused&&!ctx.connectionStale&&!document.hidden&&navigator.onLine)refreshRoom(false);
 },delay+Math.floor(Math.random()*1500));
}
function updateClocks(){
 if(document.hidden)return;
 if(ctx.room?.roulette_skip){const s=ctx.room;if(s.ends_at){const sec=remaining(s.ends_at);text('rouletteSkipClock',sec+' сек.');if(sec===0&&!s.paused)scheduleDeadlineRefresh(800);}return;}
 if(ctx.room?.paused){lockDisconnectedAnswers();return;}
 if(ctx.room?.phase==='intermission'&&ctx.room?.activity?.type==='round_stats'){
  const remainingSeconds=remaining(ctx.room.ends_at);
  if(remainingSeconds>0)text('playerResultCountdown',remainingSeconds);
  else{const status=$('playerNextStatus');if(status)status.textContent='Ожидаем перехода от сервера…';scheduleDeadlineRefresh(800);}
  return;
 }
 if(ctx.room?.phase==='intermission'&&['card_intro','intro'].includes(ctx.room?.activity?.type)){
  const seconds=remaining(ctx.room.ends_at);
  text('playerCountdown',seconds);
  if(seconds===0){
   const target=$('playerCountdown')?.closest('[data-round-intro-count]');
   if(target)target.classList.add('is-finished');
   scheduleDeadlineRefresh(800);
  }
  return;
 }
 if(ctx.room?.phase==='countdown'){
  const seconds=remaining(ctx.room.ends_at);text('playerCountdown',seconds);
  // RoomRead prefers the host/projector writer; a staggered player fallback
  // drives expired stages only when the phase broadcast has not arrived.
  if(seconds===0){const clock=$('playerCountdown');if(clock){const parent=clock.closest('[data-round-intro-count]');if(parent)parent.textContent='Начинаем!';}scheduleDeadlineRefresh(400);}
  return;
 }
 if(!['question','result'].includes(ctx.room?.phase))return;
 const seconds=QwizStage.updateClock(ctx.room,ctx.clockOffset,document,'playerTimer');text('hostTimer',seconds);
 lockDisconnectedAnswers();
 if((seconds===0||ctx.room.cinema_wait_until&&!ctx.room.ends_at)&&!cinemaAnswerOpen(ctx.room)){
  QwizStage.cancelAssemblyDrag?.($('gameContent'));
  for(const button of qa('#gameContent [data-answer],#gameContent [data-submit-rich],#gameContent #richSpot'))button.disabled=true;
  scheduleDeadlineRefresh(700);
 }
}
const restoreAuthReads=new WeakMap();
async function restoreAuthSession(client){
 let pending=restoreAuthReads.get(client);
 if(!pending){
  pending=authSession(client);
  restoreAuthReads.set(client,pending);
  const clear=()=>{if(restoreAuthReads.get(client)===pending)restoreAuthReads.delete(client);};
  void pending.then(clear,clear);
 }
 let timer;
 try{
  return await Promise.race([pending,new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('Проверка сессии заняла слишком много времени')),4000);
  })]);
 }finally{clearTimeout(timer);}
}
let startupRestore=null,recoveryTimer=null,recoveryWaiting=false,recoveryAttempts=0,recoveryNotice='',startupGeneration=0;
const restoreDelays=[1500,3500,7500];
function stopStartupRecovery(){
 clearTimeout(recoveryTimer);recoveryTimer=null;
 recoveryWaiting=false;recoveryAttempts=0;
 if(recoveryNotice&&$('joinNotice').textContent===recoveryNotice)notice('joinNotice','');
 recoveryNotice='';
}
function setRecoveryNotice(message){
 recoveryNotice=message;
 notice('joinNotice',message);
}
function mayRestore(){return !cardPreview&&!!ctx.client&&!ctx.roomCode&&ctx.mode==='home'&&!joinRequestBusy;}
function restoreOnReconnect(){
 if(recoveryWaiting&&navigator.onLine&&!document.hidden)void restore();
}
function retryPlayerStartup(current){
 if(!current())return;
 if(recoveryAttempts>=restoreDelays.length){
  recoveryWaiting=false;
  setRecoveryNotice('Не удалось восстановить сессию автоматически. Если данные браузера удалены, потребуется повторный вход.');
  return;
 }
 recoveryWaiting=true;
 setRecoveryNotice('Восстанавливаем сохранённый вход. Имя вводить заново не нужно.');
 if(!navigator.onLine||document.hidden)return;
 const delay=restoreDelays[recoveryAttempts++]+Math.floor(Math.random()*350);
 recoveryTimer=setTimeout(()=>{recoveryTimer=null;if(current())restoreOnReconnect();},delay);
}
function restore(){
 if(startupRestore)return startupRestore;
 if(!mayRestore())return;
 const query=location.search, generation=startupGeneration, intent=QwizTeams.intent();
 const marker=storedPlayerRoom();
 const sameInvitation=!validRoomCode(intent.room)||(intent.room===marker?.code&&!intent.team&&!intent.invalid);
 const hint=sameInvitation?marker:null;
 const current=()=>{
  if(!mayRestore()||query!==location.search||generation!==startupGeneration)return false;
  if(!hint)return true;
  const entered=$('joinCode')?.value.trim().toUpperCase();
  if(validRoomCode(entered)&&entered!==hint.code)return false;
  const still=storedPlayerRoom();
  return still?.code===hint.code&&still.user===hint.user;
 };
 clearTimeout(recoveryTimer);recoveryTimer=null;
 if(hint&&(!navigator.onLine||document.hidden)){retryPlayerStartup(current);return;}
 const attempt=restoreOnce({hint,current}).catch(()=>{}).finally(()=>{if(startupRestore===attempt)startupRestore=null;});
 startupRestore=attempt;
 return attempt;
}
async function restoreOnce({hint,current}){
 const readSession=hint?restoreAuthSession:authSession;
 let primary,choice;
 try{
  primary=await readSession(ctx.teacherClient);
  if(!current())return;
  // A stale isolated session must not displace a matching anonymous primary.
  // A named teacher session never becomes a player session.
  choice=hint&&primary?.user?.id===hint.user&&!namedSession(primary)
   ?{client:ctx.teacherClient,session:primary}
   :await selectPlayerClient(primary,false,readSession);
 }catch{
  if(hint)retryPlayerStartup(current);
  return;
 }
 if(!current())return;
 const {client,session}=choice;
 if(hint&&!session){retryPlayerStartup(current);return;}
 stopStartupRecovery();
 const incoming=new URLSearchParams(location.search).get('room');
 const invited=incoming?.toUpperCase();
 const invitation=QwizTeams.intent();
 const saved=savedPlayerRoom(session);
 if(ctx.roomCode)return; // bfcache restoration keeps the existing game/poll.
 // An explicit team QR is a new choice even for a player already in the room.
 if(saved&&(!validRoomCode(invited)||(saved===invited&&!invitation.team&&!invitation.invalid))){
   usePlayerClient(client);ctx.roomCode=saved;ctx.playerRoomUser=session.user.id;
   setRole('player');resumeOffer();
   await resumeGame();
   return;
 }
 if(validRoomCode(invited)){
   setRole('player');
   const code=incoming.toUpperCase();$('joinCode').value=code;
   // A link to the same remembered room cannot silently add a second player
   // when the browser is now using a different identity.
   if(hint&&session.user.id!==hint.user){
     notice('joinNotice','Сохранённое место связано с другой сессией. Для нового входа подтвердите свои данные.');
     return;
   }
   try{
     if(!session)throw Error('Введите имя, чтобы войти как участник.');
     usePlayerClient(client);
     const profile=await rpc('qwiz_student_identity',{p_action:'me',p_data:{}});
     if(profile?.registered){
       $('joinName').value=profile.full_name;
       const request=QwizTeams.joinRequest(code,profile.full_name);await rpc(request.method,request.args);
       ctx.roomCode=code;rememberPlayerRoom(code,session);consumePlayerInvite(code);showScreen('game');await refreshRoom(false); // Joining does not fan out one event per student.
       if(ctx.room)return;
     }
   }catch(error){notice('joinNotice',error.message||'Не удалось принять приглашение. Подтвердите вход.','error');}
 }
 // Recover the room code from the older, conflicting teacher membership
 // without resuming a privileged snapshot or discarding the teacher session.
 if(namedSession(primary)&&!saved&&!validRoomCode(invited)){
  const old=savedPlayerRoom(primary);
  if(old){setRole('player');$('joinCode').value=old;notice('joinNotice','Войдите в эту комнату повторно как участник. Кабинет преподавателя останется открытым.','');}
 }
 resumeOffer();
 if(primary){const check=await ctx.teacherClient.rpc('org_quiz_is_admin_check');teacherSession(check.data?primary:null)}
 else teacherSession(null);
 // Credentials restore access; the user chooses when to open the cabinet.
 // An explicit room link still joins, while a normal visit keeps the entry page.
}
function attach(){q('#logoHome').addEventListener('click',home);
 $('teamInvitationNotice').hidden=!QwizTeams.intent().team;if(QwizTeams.intent().team)setRole('player');
 setRole(storage.get('entry-role')==='host'?'host':'player');
  // Room QR is a student invitation. No student profile is required.
  const invited=QwizTeams.intent();
  if(/^[A-F0-9]{8}$/.test(invited.room||'')){
    setRole('player');
    $('joinCode').value=invited.room;
    $('teamInvitationNotice').hidden=!invited.team;
    text('codeHint','Комната из QR уже выбрана. Введите имя и сразу присоединяйтесь.');
    $('joinButton').textContent='Войти в игру →';
    requestAnimationFrame(()=>{if(ctx.mode==='home'&&!$('joinName').value)$('joinName').focus({preventScroll:true})});
  }

 $('changeTeacherAccount').onclick=logout;$('resumeGameButton').onclick=resumeGame;
 $('togglePassword').onclick=()=>{const visible=$('loginPassword').type==='password';$('loginPassword').type=visible?'text':'password';$('togglePassword').setAttribute('aria-pressed',String(visible));$('togglePassword').setAttribute('aria-label',visible?'Скрыть пароль':'Показать пароль')};
 // The welcome page now has no redundant left-hand navigation.
 $('homeQrOpen').onclick=()=>openQrDialog();$('studioQrOpen').onclick=()=>openQrDialog(ctx.roomCode);
 $('homeQrCopy').onclick=()=>copyQrLink();$('qrCopy').onclick=()=>copyQrLink(activeQrCode);
 $('qrClose').onclick=()=>$('qrDialog').close();$('qrDone').onclick=()=>$('qrDialog').close();
 $('qrDialog').addEventListener('click',e=>{if(e.target===$('qrDialog'))$('qrDialog').close()});
 $('openPresenter').onclick=openPresenterWindow;$('openPresenterSide').onclick=openPresenterWindow;
 $('rolePlayer').onclick=()=>setRole('player');$('roleHost').onclick=()=>setRole('host');
 $('joinCode').addEventListener('input',e=>{e.target.value=e.target.value.replace(/[^a-f0-9]/gi,'').toUpperCase()});
 const roles=q('#entryPanel .switch');
 roles.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const target=event.key==='ArrowLeft'||event.key==='Home'?'player':'host';
  setRole(target);
  $(target==='player'?'rolePlayer':'roleHost').focus();
 });
 $('joinForm').addEventListener('submit',joinRoom);$('loginForm').addEventListener('submit',login);$('logoutButton').onclick=logout;
 document.addEventListener('click',event=>{
  const target=event.target.closest('[data-tab]');if(target&&ctx.mode==='studio')tab(target.dataset.tab);
  const choose=event.target.closest('[data-pick-quiz]');if(choose){$('roomQuizSelect').value=choose.dataset.pickQuiz;tab('room')}
  const remove=event.target.closest('[data-remove-question]');if(remove){const item=remove.closest('.question-editor');if(qa('.question-editor').length>1)item.remove();else notice('quizNotice','Нужен хотя бы один вопрос.','error')}
  const answer=event.target.closest('#gameContent [data-answer]');if(answer)submitAnswer(Number(answer.dataset.answer));
  const submit=event.target.closest('#gameContent [data-submit-rich]');if(submit)submitRichAnswer();
  const spot=event.target.closest('#gameContent #richSpot');if(spot&&ctx.room?.phase==='question'){
   const rect=spot.getBoundingClientRect(),img=spot.querySelector('img');
   const scale=img?.naturalWidth&&img?.naturalHeight?Math.min(rect.width/img.naturalWidth,rect.height/img.naturalHeight):null;
   const drawW=scale?img.naturalWidth*scale:rect.width,drawH=scale?img.naturalHeight*scale:rect.height;
   const padX=(rect.width-drawW)/2,padY=(rect.height-drawH)/2;
   const imageX=event.clientX-rect.left-padX,imageY=event.clientY-rect.top-padY;
   if(imageX<0||imageX>drawW||imageY<0||imageY>drawH)return;
   ctx.hotspotQuestion=ctx.room.code+':'+ctx.room.index;
   ctx.hotspotPoint={x:Number((imageX/drawW*100).toFixed(2)),y:Number((imageY/drawH*100).toFixed(2))};
   const mark=$('richMarker');
   if(mark){mark.hidden=false;mark.style.left=((event.clientX-rect.left)/rect.width*100)+'%';mark.style.top=((event.clientY-rect.top)/rect.height*100)+'%'}
  }
 
 });
 $('createQuizToggle').onclick=()=>{$('quizCreator').hidden=false;$('quizTitle').focus()};
 $('closeQuizCreator').onclick=()=>{$('quizCreator').hidden=true};$('addQuestion').onclick=addQuestion;$('quizForm').addEventListener('submit',saveQuiz);
 $('refreshCatalog').onclick=loadCatalog;$('importQuiz').onclick=importQuiz;
 $('createRoomForm').addEventListener('submit',createRoom);
 $('hostStart').onclick=()=>advance('start');$('hostReveal').onclick=()=>advance('reveal');$('hostNext').onclick=()=>advance('next');$('hostFinish').onclick=()=>advance('finish');$('hostNewRoom').onclick=()=>{cleanupRoom();storage.del('host-room');renderRoom();renderQrPanels();tab('room')};
 $('refreshRoom').onclick=()=>refreshRoom();$('copyInvite').onclick=copyInvite;
 $('exportResults').onclick=exportResults;
 $('hostPlayers').addEventListener('change',e=>{const input=e.target.closest('[data-team-for]');if(input)assign(input.dataset.teamFor,input.value)});
 QwizStage.iconLabel($('gameSound'),QwizStage.audio.enabled?'Звук включён':'Звук выключен',QwizStage.audio.enabled?'volume':'muted');
 $('gameSound').setAttribute('aria-pressed',String(QwizStage.audio.enabled));
 $('gameSound').onclick=async()=>{const on=await QwizStage.audio.toggle();QwizStage.iconLabel($('gameSound'),on?'Звук включён':'Звук выключен',on?'volume':'muted');$('gameSound').setAttribute('aria-pressed',String(on))};
 QwizStage.bindFullscreen($('gameFullscreen'));
 $('leaveGame').onclick=async()=>{await QwizStage.exitFullscreen();cleanupRoom();home()};
 document.addEventListener('qwiz-noise-boundary',e=>{if(e.detail?.role==='player'&&e.detail.code===ctx.roomCode)scheduleRefresh(900+Math.floor(Math.random()*1700));});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(ctx.roomCode)scheduleRefresh(200);else restoreOnReconnect();}});
 window.addEventListener('offline',()=>{if(ctx.roomCode){ctx.connectionEpoch=(ctx.connectionEpoch||0)+1;ctx.roomSnapshotController?.abort();ctx.lastRealtimeStatus=null;if(ctx.refreshTimer)clearTimeout(ctx.refreshTimer);ctx.refreshTimer=null;ctx.refreshTimerDue=null;updateConnectionHealth(false)}});
 window.addEventListener('online',()=>{if(ctx.roomCode){updateConnectionHealth(false);scheduleRefresh(100+Math.floor(Math.random()*300));}else restoreOnReconnect();});
 addQuestion();
 // Spread otherwise synchronized room polls across a full period. With 40 phones,
 // this avoids a burst of 40 requests every 20 seconds without polling more often.
 // Players still recover phase transitions if WebSocket heartbeats stop on mobile.
 // Spaced HTTP snapshots avoid the burst of simultaneous Realtime re-joins.
 const finishedPlayerSnapshot=()=>ctx.mode==='game'&&ctx.room?.phase==='finished'&&
   ctx.room.code===ctx.roomCode&&ctx.lastRefreshCode===ctx.roomCode&&ctx.lastRefreshEpoch===ctx.connectionEpoch;
 const periodicPoll=()=>{
  const room=ctx.room;
  const active=ctx.mode==='game'&&room&&['question','result','countdown','intermission'].includes(room.phase);
  const noise=globalThis.QwizNoiseRound?.isNoise(room)&&globalThis.QwizNoiseRound.healthy('player',ctx.roomCode);
  // Individual mini-game RPCs already track game state. Retain the full room
  // watchdog, but don't duplicate that traffic at question cadence.
  const mini=room?.phase==='intermission'&&room.activity?.type!=='card_intro'&&['russia_map','rocket','blitz','tug','captain','sequence_memory'].includes(room.activity?.settings?.arcade_mode);
  const quiet=room?.phase==='question'&&room.has_answer&&!room.paused;
  // Server broadcasts phase changes (including the last accepted answer).
  // Slow the heavy snapshot only for a timed ordinary question with a
  // subscribed socket; keep the original cadence for cinema, paused,
  // mini-game and disconnected states. Deadline checks remain independent.
  const liveQuestion=ctx.lastRealtimeStatus==='SUBSCRIBED'&&!ctx.connectionStale&&!ctx.reconnectRequiresState&&room?.phase==='question'&&!!room.ends_at&&!room.paused;
  const delay=(noise?14500:mini?10500:liveQuestion?(quiet?16000:11500):quiet?8500:active?5400:13000)+Math.floor(Math.random()*(noise?3500:liveQuestion?2500:mini||quiet?2500:active?1800:3500));
  const tick=()=>{
   if(ctx.roomCode&&!document.hidden&&navigator.onLine&&!ctx.reconnectRetryTimer&&!finishedPlayerSnapshot()){
    const cadence=globalThis.QwizArcade?.voteWatchDelay?.('player',ctx.roomCode,delay,Date.now()-ctx.lastRefresh)??delay;
    const defer=recentRoomReadDelay(ctx,Date.now(),cadence);
    if(defer){setTimeout(tick,defer);return;}
    refreshRoom(false,{queueIfChecking:false});
   }
   periodicPoll();
  };
  setTimeout(tick,delay);
 };
 if(!cardPreview)setTimeout(()=>{
  if(ctx.roomCode&&!document.hidden&&navigator.onLine&&!ctx.reconnectRetryTimer&&Date.now()-ctx.lastRefresh>=5000&&!finishedPlayerSnapshot())
   refreshRoom(false,{queueIfChecking:false});
  periodicPoll();
 },Math.floor(roomPollOffset()/4));
 ctx.clock=setInterval(updateClocks,500);
 renderQrPanels();
 const incoming=new URLSearchParams(location.search).get('room');
 if(incoming&&/^[A-F0-9]{8}$/i.test(incoming))$('joinCode').value=incoming.toUpperCase();
}

/* One locally generated QR code: room-specific after creation, general entry before that.
   No join URL is sent to a third-party QR service. */
let activeQrCode=null;
function joinUrl(code=null){
 const url=new URL('./',window.location.href);
 if(code)url.searchParams.set('room',String(code).toUpperCase());
 return url.toString();
}
const qrCache=new WeakMap();
function writeQR(containerId,url,size){
 const container=$(containerId);if(!container)return;
 const key=url+'|'+size;
 if(qrCache.get(container)===key && container.querySelector('img'))return;
 container.replaceChildren();
 if(typeof QRCode!=='function'){container.textContent='Не удалось загрузить генератор QR';return}
 try{
  new QRCode(container,{text:url,width:size,height:size,
   colorDark:'#232626',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});
  qrCache.set(container,key);
 }catch(error){container.textContent='QR-код временно недоступен'}
}
function renderQrPanels(){
 const code=ctx.room?.code||storage.get('host-room')||null;
 const homeCode=code||null;
 text('homeQrCode',homeCode||'КВИЗ-ПРИЗ');
 text('homeQrText',homeCode
  ?'Отсканируйте код для входа в комнату '+homeCode+'.'
  :'Отсканируйте код, чтобы открыть страницу КВИЗ-ПРИЗ на телефоне.');
 writeQR('homeQr',joinUrl(homeCode),160);
 const present=Boolean(ctx.roomCode&&ctx.room);
 $('studioQrOpen').disabled=!present;
 $('openPresenterSide').disabled=!present;
 text('studioQrCode',present?ctx.roomCode:'Нет комнаты');
 text('studioQrIntro',present
  ?'Покажите код участникам. Нажмите на него, чтобы увеличить.'
  :'Создайте комнату, и здесь появится код для подключения участников.');
 if(present)writeQR('studioQr',joinUrl(ctx.roomCode),145);
 else $('studioQr').replaceChildren();
}
function openQrDialog(code){
 activeQrCode=code===undefined?(ctx.room?.code||storage.get('host-room')||null):code;
 const room=Boolean(activeQrCode);
 text('qrDialogTitle',room?'Вход в комнату':'Открыть КВИЗ-ПРИЗ');
 text('qrDialogCode',room?activeQrCode:'КВИЗ-ПРИЗ');
 writeQR('qrLarge',joinUrl(activeQrCode),320);
 $('qrDialog').showModal();
 $('qrClose').focus();
}
async function copyQrLink(code=ctx.room?.code||storage.get('host-room')||null){
 const address=joinUrl(code);
 try{await navigator.clipboard.writeText(address);
  const target=ctx.mode==='studio'?'hostNotice':'joinNotice';
  notice(target,'Ссылка скопирована.','success');
 }catch{
  window.prompt('Скопируйте ссылку для участников:',address);
 }
}
/* Windows extended desktop: a separate projection-only browser window.
   We request screen management on the actual click, with manual movement fallback. */
async function openPresenterWindow(){
 const code=ctx.room?.code||ctx.roomCode;
 if(!code){notice('presenterNotice','Сначала создайте комнату.','error');return}
 const url=new URL('./presenter.html',location.href);url.searchParams.set('room',code);if(ctx.room?.host&&ctx.room?.cinema_control_key)url.hash='cinema='+encodeURIComponent(ctx.room.cinema_control_key);
 const popup=window.open(url.toString(),'qwiz_party_projector',
  'popup=yes,width=1280,height=760,menubar=no,toolbar=no,location=no,status=no');
 if(!popup){
  notice('presenterNotice','Браузер заблокировал окно. Разрешите всплывающие окна для КВИЗ-ПРИЗ.','error');
  return;
 }
 let onSecond=false;
 if('getScreenDetails' in window){
  try{
   const screens=await window.getScreenDetails();
   const secondary=screens.screens.find(s=>!s.isPrimary)
    ||screens.screens.find(s=>s!==screens.currentScreen);
   if(secondary){
    popup.moveTo(secondary.availLeft,secondary.availTop);
    popup.resizeTo(secondary.availWidth,secondary.availHeight);
    onSecond=true;
   }
  }catch{}
 }
 popup.focus();
 notice('presenterNotice',onSecond
  ?'Окно проектора открыто на дополнительном дисплее. В нём включите полноэкранный режим.'
  :'Окно проектора открыто. Если оно осталось на основном мониторе, перенесите его Win + Shift + → или ←, затем нажмите F11.',
 'success');
}

async function init(){attach();QwizStage.decorateControls();if(!window.supabase?.createClient){notice('joinNotice','Не удалось подключиться к игре. Проверьте подключение к интернету.','error');notice('loginNotice','Не удалось подключиться к игре.','error');return}
 ctx.teacherClient=window.supabase.createClient(URL_SUPABASE,KEY_SUPABASE);ctx.client=ctx.teacherClient;
 await restore();
}
function initStudentPreview(){
 attach();
 QwizStage.decorateControls();
 const answers=new Map();
 let room=null;
 const stop=()=>{window.QwizNoiseRound?.stop('player');window.QwizGeo?.stop('player');window.QwizArcade?.stop('player');QwizStage.cancelAssemblyDrag?.($('gameContent'));};
 window.QwizStudentPreview=Object.freeze({
  show(state,geo=null,geometry=null,expected=null,previewRpc=null){
   stop();
   if(room!==state.room_id){room=state.room_id;answers.clear();}
   if(geometry)window.QwizGeo?.usePreviewGeometry(geometry);
   const index=state.index;
   let geoState=geo;
   ctx.client={rpc:async(name,args={})=>{
    if(name==='org_next_answer'||name==='qwiz_submit_answer'){
     answers.set(index,args.p_payload??{index:args.p_choice});
     return {data:{accepted:true},error:null};
    }
    if(name==='qwiz_my_question_result'){
     const answer=answers.get(index);
     return {data:{answered:!!answer,correct:!!answer&&Array.isArray(expected)&&JSON.stringify(answer.items)===JSON.stringify(expected)},error:null};
    }
    if((name==='qwiz_geo_read'||name==='qwiz_geo_play')&&geoState){
     if(name==='qwiz_geo_play'&&args.p_answer!=null&&geoState.open){
      const verdict=geoState.correct;
      geoState={...geoState,open:false,active:false,finished:true,index:index+1,
       last_answer:{correct:String(args.p_answer)===String(verdict.id),selected_region_id:args.p_answer,correct_region_id:verdict.id,correct_text:verdict.text}};
     }
     const data=geoState;
     if(data.timed_out)geoState={...data,timed_out:false};
     return {data,error:null};
    }
    if(typeof previewRpc==='function')return previewRpc(name,args,false);
    return {data:null,error:{message:'Действие недоступно в тестовом экране'}};
   }};
   clearAnswerClaim();ctx.roomCode=null;ctx.room={...state,activity:playerArcadeActivity(state.activity)};
   ctx.gameRenderKey='';ctx.pickedAnswer=null;ctx.answerAck=null;ctx.gameCue=state.phase+':'+state.index;
   showScreen('game');renderGame();
  },
  clear(){clearAnswerClaim();stop();ctx.room=null;ctx.client=null;$('gameContent').replaceChildren();}
 });
 $('leaveGame').onclick=()=>window.QwizStudentPreview.clear();
}
window.addEventListener('DOMContentLoaded',cardPreview?initStudentPreview:init);
window.addEventListener('pageshow',event=>{if(event.persisted&&!cardPreview)restore()});
