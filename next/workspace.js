'use strict';
// КВИЗ-ПРИЗ Studio: server-owned sessions; no scoring/answer keys in public displays.
const SUPABASE_URL='https://vwsoergltegncrretxnz.supabase.co';
const SUPABASE_KEY='sb_publishable_7R9F_vBvgg2AsfgRJyRIsQ_j2nljGKI';
const $=id=>document.getElementById(id);
const all=(selector,root=document)=>Array.from(root.querySelectorAll(selector));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Only the approved "Flags of the World" formats are exposed in the new library.
// The old scoring primitives remain server-side for compatibility with historic rooms.
const flagModes=[
 ['country','Угадать страну по флагу',true],
 ['picker','Выбрать флаг по названию',true],
 ['colors','Цвета и полосы',true],
 ['symbols','Символы и гербы',true],
 ['fragments','Скрытые фрагменты и пиксели',true],
 ['errors','Поиск ошибок на флагах',true],
 ['similar','Похожие флаги',true],
 ['assemble','Сборка флага',true],
 ['multiple','Несколько правильных ответов',true],
 // Former flag memorization has moved out of this question category.
 ['geo','География и карты',true],
 ['history','История и символика',true]
];
// Align live teacher preview with arcade labels in existing saved rooms.
const ARCADE_VISIBLE_NAMES={tug:'Тап-баттл',blitz:'Русская рулетка',captain:'Дуэль капитанов',sequence_memory:'Секретный код'};
const hostArcadeActivity=a=>{const mode=a?.settings?.arcade_mode||a?.settings?.queued_settings?.arcade_mode;return mode&&ARCADE_VISIBLE_NAMES[mode]?{...a,title:ARCADE_VISIBLE_NAMES[mode],icon:mode==='blitz'?'arcade_roulette':a.icon}:a};
const titleKind=id=>flagModes.find(x=>x[0]===id)?.[1]||'Флаги мира';
const icons={round:'▦',intro:'◉',break:'♫',team_stats:'▥',player_stats:'♙',bonus:'✦',duel:'⇄',finale:'★'};
const cardSvgPaths={
 round:'<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
 intro:'<circle cx="12" cy="12" r="8.5"/><path d="m10 8 6 4-6 4z"/>',
 break:'<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
 team_stats:'<circle cx="9" cy="8" r="3"/><path d="M3.5 20v-2c0-3 2-5 5.5-5s5.5 2 5.5 5v2M17 5a3 3 0 0 1 0 6M17 14c2.5 0 4 2 4 4v2"/>',
 player_stats:'<circle cx="12" cy="7" r="4"/><path d="M4.5 21v-2c0-4.2 3-7 7.5-7s7.5 2.8 7.5 7v2"/>',
 bonus:'<path d="m12 2 2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6L12 2Z"/>',
  arcade_rocket:'<path d="M4 16 2 11l6 3 1-5 3-3h4V3h4v4l2 2v3h-7v4l-3 3H7l-3-3Z"/><path d="M10 19v3m5-4v4M18 10h.01"/><path d="M20 22v-7m-2 4h4m-4-2-2-2m6 2 1-2"/>',
 arcade_blitz:'<circle cx="10.5" cy="13.5" r="7.5"/><path d="M8 2h5m-2.5 4V3m6.5 3.5 1.5-1.5"/><path d="m11.5 9-3 5h3l-1 4 4-6h-3Z"/>',
  arcade_noise:'<path d="M3 11v2m4-5v8m5-13v18m5-15v12m4-7v2"/>',
  arcade_tug:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="m9.5 7.5 1-2m4 12 1.5 1.5M12 1v2M12 21v2M1 12h2m18 0h2"/><path d="M11 9v4l2 1"/>',
  arcade_captain:'<rect x="2.8" y="3.5" width="8.5" height="8.5" rx="1.7"/><rect x="12.7" y="3.5" width="8.5" height="8.5" rx="1.7"/><rect x="2.8" y="13" width="8.5" height="8.5" rx="1.7"/><rect x="12.7" y="13" width="8.5" height="8.5" rx="1.7"/><path d="m6 8 1.1 1.4L9 7m7.3 1 1.1 1.4L19.1 7m-9 10h4"/>',
 arcade_secret:'<rect x="4" y="9" width="16" height="12" rx="2"/><path d="M8 9V6a4 4 0 0 1 8 0v3m-4 5v3m-1-2h2"/>',
 duel:'<path d="m4 7 4-4m0 0 4 4M8 3v12M20 17l-4 4m0 0-4-4m4 4V9"/>',
 finale:'<path d="M7 4h10v7c0 7-10 7-10 0V4ZM7 7H3v3c0 3 3 5 6 5m8-8h4v3c0 3-3 5-6 5m-3 2v4m-4 0h8"/>',
 flag:'<path d="M5 21V3m0 1c5-3 8 2 15-1v11c-7 3-10-2-15 1"/>',
 map:'<circle cx="12" cy="12" r="9"/><path d="m15.8 8.2-2.7 4.9-4.9 2.7 2.7-4.9 4.9-2.7z"/>',
 list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
 logic:'<path d="m12 2 9 10-9 10L3 12l9-10z"/>'
};
const glyphToCardIcon={'▦':'round','◉':'intro','♫':'break','▥':'team_stats','♙':'player_stats','✦':'bonus','⇄':'duel','★':'finale','⚑':'flag','⌖':'map','☷':'list','◆':'logic'};
function cardIconSvg(type,glyph=null){
 const key=cardSvgPaths[glyph]?glyph:(glyphToCardIcon[glyph]||type);
 return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(cardSvgPaths[key]||cardSvgPaths.round)+'</svg>';
}
const copySvg='<svg class="copy-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
const settingsCardSvg='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="12" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/></svg>';
const playCardSvg='<svg class="play-card-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4Z" fill="currentColor" stroke="none"/></svg>';
const trashSvg='<svg class="trash-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 4h4m-7 3 1 13h8l1-13M10 11v6m4-6v6"/></svg>';
const moveIconLeft='<svg class="move-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m7-7-7 7 7 7"/></svg>';
const moveIconRight='<svg class="move-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-7-7 7 7-7 7"/></svg>';
const legacyArcadeTitles={'Командная тапалка':'Тап-баттл','Дуэль капитанов · Memory':'Дуэль капитанов','Перетягивание очков':'Тап-баттл','Мэмори капитанов':'Дуэль капитанов','Мемори капитанов':'Дуэль капитанов'};
// Saved legacy duplicates may contain several appended suffixes. Display
// the original title, but do not rename user-defined descriptive titles.
const cleanCardTitle=value=>String(value||'').replace(/(?:\s*[—–-]\s*копия(?:\s*№?\d+)?|\s*\(\s*копия(?:\s*№?\d+)?\s*\))+\s*$/giu,'').trim();
const gameTitle=c=>c?.type==='round'&&!c.settings?.arcade_mode&&state.topics.find(t=>t.id===c.topic_id)?.name?state.topics.find(t=>t.id===c.topic_id).name:c?.settings?.arcade_mode==='blitz'?'Русская рулетка':cleanCardTitle(arcadeGames[c?.settings?.arcade_mode]?.title&&legacyArcadeTitles[c.title]
 ?arcadeGames[c.settings.arcade_mode].title:c.title)||titles[c?.type]||'Карточка';
const titles={round:'Раунд вопросов',intro:'Начало игры',break:'Музыкальная пауза',team_stats:'Рейтинг команд',player_stats:'Статистика игроков',bonus:'Бонусная активность',duel:'Дуэль команд',finale:'Финал игры'};
const buildDefaults=Object.freeze({count:5,seconds:30,answer_seconds:10,order:'random',offset:0,team_cap:null,player_cap:null,sound:'fanfare',lead_seconds:5,stats_seconds:7,bonus_percent:70,bonus_lead:15});
const arcadeGames={
 noise:{title:'Шум и гам',icon:'arcade_noise',seconds:20,help:'Соревнование на тишину. Правила, подготовка, калибровка, замер и итоги идут автоматически. Аудио не записывается.'},
 blitz:{title:'Русская рулетка',icon:'arcade_blitz',seconds:60,help:'10 секунд правил. Каждый игрок выбирает номер 1–8. Сервер определяет от 1 до 7 проигрышных позиций. Красный результат означает пропуск одного следующего раунда, зелёный — продолжение игры.'},
 tug:{title:'Тап-баттл',icon:'arcade_tug',seconds:45,help:'Все участники нажимают большую 3D-кнопку. Сервер складывает число нажатий игроков в командный результат. Победа: настроенные баллы рейтинга (по умолчанию 15).'},
 captain:{title:'Дуэль капитанов',icon:'arcade_captain',seconds:100,help:'Все капитаны одновременно ищут пары среди 12 плиток. Побеждает завершивший за наименьшее время; при равенстве выигрывает меньшее число ходов. Победа: настроенные баллы рейтинга (по умолчанию 15).'},
 sequence_memory:{title:'Секретный код',icon:'arcade_secret',seconds:45,help:'30 испытаний. Запомните и повторите 4–8 символов. Каждый игрок отвечает один раз; команда соревнуется по среднему результату. Победа даёт 10 очков рейтинга по умолчанию.'}
};
const state={db:null,accountId:null,topics:[],builds:[],questions:[],questionTotal:0,cards:[],buildId:null,editingQuestion:null,editingCard:null,roomCode:null,room:null,bankOffset:0,bankPageSize:25,bankRequest:0,bankLoaded:false,bankLoading:false,channel:null,insights:null,bankTimer:null,roomTimer:null,activePage:'bank',buildsReady:false,dragFrom:null,selectedCard:null,clockOffset:0,liveKey:'',lastDeadlineRefresh:0};
function msg(id,text='',isError=false){const el=$(id);if(!el)return;el.textContent=text;el.classList.toggle('error',!!isError)}
function disable(id,value){const el=$(id);if(el)el.disabled=value}
function fmt(x){return Math.round(Number(x)||0).toLocaleString('ru-RU',{maximumFractionDigits:0})}
async function rpc(method,args={}){const {data,error}=await state.db.rpc(method,args);if(error)throw new Error(error.message||'Ошибка базы данных');return data}
async function studio(action,p_input={}){return rpc('qwiz_studio',{p_action:action,p_input})}
const motionPreference=window.matchMedia('(prefers-reduced-motion: reduce)');
const runningMotion=new Map();
function animateView(element,frames,options={}){
 if(!element||!element.animate||motionPreference.matches||element.hidden)return;
 runningMotion.get(element)?.cancel();
 const animation=element.animate(frames,{duration:480,easing:'cubic-bezier(.16,1,.3,1)',...options});
 runningMotion.set(element,animation);
 const clear=()=>{if(runningMotion.get(element)===animation)runningMotion.delete(element)};
 animation.finished.then(clear,clear);
}
motionPreference.addEventListener?.('change',event=>{if(event.matches)for(const animation of runningMotion.values())animation.cancel()});
function animatePage(element){animateView(element,[{opacity:.25,transform:'translateY(18px)'},{opacity:1,transform:'translateY(0)'}])}
function connection(status,text){const el=$('connText');el.dataset.state=status;el.textContent=text;el.title=text;el.setAttribute('aria-label',text)}
let refreshFeedbackTimer;
async function refreshWorkspace(){
 const button=$('refreshAll');if(button.disabled)return;
 clearTimeout(refreshFeedbackTimer);button.disabled=true;button.setAttribute('aria-busy','true');button.dataset.state='loading';$('refreshLabel').textContent='Обновляем';
 try{await overview();await loadRooms();if(state.roomCode)await refreshLive();
  button.dataset.state='done';$('refreshLabel').textContent='Готово';connection('ready','Кабинет подключён');
  refreshFeedbackTimer=setTimeout(()=>{delete button.dataset.state;$('refreshLabel').textContent='Обновить'},1600);
 }catch(error){button.dataset.state='error';$('refreshLabel').textContent='Повторить';msg('bankMessage',error.message,true);connection('error','Не удалось обновить кабинет')}
 finally{button.disabled=false;button.setAttribute('aria-busy','false')}
}
const resumeKey='qwiz-studio-position-v3';
const lastBuildKeyBase='qwiz-studio-last-opened-build-v1:';
function lastBuildKey(){return state.accountId?lastBuildKeyBase+state.accountId:null}
function storedLastBuild(){
 const key=lastBuildKey();if(!key)return null;
 try{return localStorage.getItem(key)||null}catch{return null}
}
function rememberLastBuild(id){
 const key=lastBuildKey();if(!key||!id)return;
 try{localStorage.setItem(key,id)}catch{}
}
function forgetLastBuild(id){
 const key=lastBuildKey();if(!key||!id)return;
 try{if(localStorage.getItem(key)===id)localStorage.removeItem(key)}catch{}
}
function lastAvailableBuild(){
 if(!state.buildsReady||!state.builds.length)return null;
 const candidate=[storedLastBuild(),readPosition()?.buildId,state.buildId];
 return candidate.find(id=>id&&state.builds.some(b=>b.id===id))||state.builds[0].id;
}
const workspaceSections=['bank','builder','rooms','insights','bonuses'];
const validHostRoom=code=>/^[A-F0-9]{8}$/.test(code||'');
const lastHostRoomKey=()=>state.accountId?'qwiz-studio-last-opened-room-v1:'+state.accountId:null;
function storedHostRoom(){
 const key=lastHostRoomKey();if(!key)return null;
 try{const code=localStorage.getItem(key);return validHostRoom(code)?code:null}catch{return null}
}
function rememberHostRoom(code){
 const key=lastHostRoomKey();if(!key||!validHostRoom(code))return;
 try{localStorage.setItem(key,code);sessionStorage.setItem('qwiz-host-room',code)}catch{}
}
function forgetHostRoom(code){
 const key=lastHostRoomKey();if(!key||!code)return;
 try{
  if(localStorage.getItem(key)===code)localStorage.removeItem(key);
  if(sessionStorage.getItem('qwiz-host-room')===code)sessionStorage.removeItem('qwiz-host-room');
 }catch{}
}
function previousHostRoomCode(){
 try{const code=sessionStorage.getItem('qwiz-host-room');return validHostRoom(code)?code:null}catch{return null}
}
function legacyHostRoom(last){
 try{
  const code=last?.roomCode||previousHostRoomCode();
  // Previous versions wrote a room code before opening it. Confirm that it
  // belongs to the current teacher's directory before migrating that marker.
  return state.hostRooms?.some(room=>room.code===code)?code:null;
 }catch{return null}
}
let autoLoadingBuild=false;
async function ensureLastBuildOpen(){
 if(autoLoadingBuild||!state.buildsReady||state.activePage!=='builder')return;
 // Never overwrite open drafts or loaded games merely by switching sections.
 if(!$('composer').hidden||state.browsingBuilds)return;
 const id=lastAvailableBuild();if(!id)return;
 autoLoadingBuild=true;
 try{await loadBuild(id)}finally{autoLoadingBuild=false}
}
let requestedBuildSerial=0;
let restoringView=true,restoreScrollQueued=false; // Lock persistence during initial render; F5 must not overwrite saved section.
function savePosition(){
 if(restoringView)return;
 try{sessionStorage.setItem(resumeKey,JSON.stringify({
  section:state.activePage,scrollY:Math.max(0,Math.round(window.scrollY)),
  buildId:state.buildId,roomCode:state.roomCode,roomDirectory:state.roomDirectory===true,bankOffset:state.bankOffset,
  search:$('bankSearch')?.value||'',topic:$('bankTopic')?.value||'',
  mode:$('bankMode')?.value||'',sort:$('bankSort')?.value||''
 }))}catch{}
}
function readPosition(){
 try{const x=JSON.parse(sessionStorage.getItem(resumeKey)||'null');
  return x&&['bank','builder','rooms','insights','bonuses'].includes(x.section)?x:null
 }catch{return null}
}
async function restorePosition(last=readPosition()){
 if(!last)return;
 restoringView=true;
 try{
  if(typeof last.search==='string')$('bankSearch').value=last.search.slice(0,90);
  for(const [id,key]of [['bankTopic','topic'],['bankSort','sort']])
   if(typeof last[key]==='string'&&[...$(id).options].some(o=>o.value===last[key]))$(id).value=last[key];
  configureBankModes();
  if(typeof last.mode==='string'&&[...$('bankMode').options].some(o=>o.value===last.mode))$('bankMode').value=last.mode;
  state.bankOffset=Math.max(0,Math.floor(Number(last.bankOffset)||0));
  if(last.section==='bank')await loadQuestions();
  if(last.section==='builder'){
   const id=last.buildId&&state.builds.some(b=>b.id===last.buildId)?last.buildId:lastAvailableBuild();
   if(!id)section('builder');
   else if(!await loadBuild(id)){
    // Keep the builder open without repeating a failed saved-build read.
    state.browsingBuilds=true;
    section('builder');
   }
  }else if(last.section==='rooms')await enterHostRooms(last);
  else await section(last.section);
  const target=Math.max(0,Number(last.scrollY)||0);
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  window.scrollTo({top:target,behavior:'instant'});
  // Restore a second time after layout, fonts and asynchronous cards have settled.
  requestAnimationFrame(()=>window.scrollTo({top:target,behavior:'instant'}));
 }finally{restoringView=false;savePosition()}
}
function section(section,{loadDirectory=true}={}){
 if(section==='bonuses'){section='builder';setBuildEditorTab('bonuses')}
 state.activePage=section;for(const id of ['bank','builder','rooms','insights'])$(id+'Page').hidden=id!==section;
 for(const n of all('[data-section]')){const selected=n.dataset.section===section;n.classList.toggle('selected',selected);if(selected)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current')}
 animatePage($(section+'Page'));
 if(section==='bank'&&state.buildsReady&&!state.bankLoaded&&!state.bankLoading&&!state.bankTimer)void loadQuestions();
 const roomsRead=section==='rooms'&&loadDirectory?loadRooms():null;if(section==='insights'){if($('insightHistory').hidden)loadInsights();else loadInsightHistory();}if(section==='builder')void ensureLastBuildOpen();
 window.scrollTo({top:0,behavior:'instant'});if(!restoringView)history.replaceState(null,'','#'+section);savePosition();return roomsRead}
function createOption(value,label){const n=document.createElement('option');n.value=value;n.textContent=label;return n}
function fillSelect(select,options,placeholder,selected=''){select.replaceChildren();if(placeholder!==null)select.add(createOption('',placeholder));for(const [value,title]of options)select.add(createOption(value,title));select.value=selected}
function nameTopic(id){return state.topics.find(t=>t.id===id)?.name||'Все темы'}
async function overview({loadBank=true}={}){
 const d=await studio('overview');state.topics=d.topics||[];state.builds=d.builds||[];state.buildsReady=true;window.QwizTeamLab?.refreshBuilds();
 updateSelectors();configureBankModes();renderTopics();renderBuilds();
 state.bankLoaded=false;
 if(loadBank&&state.activePage==='bank')await loadQuestions();
}
function updateSelectors(){
 const items=state.topics.map(t=>[t.id,t.name]);
 for(const id of ['bankTopic','editTopic','cardTopic']){
  const el=$(id),selected=el.value;
  fillSelect(el,items,id==='bankTopic'?'Все темы':'Без темы',selected);
 }
 const buildEl=$('launchBuild'),sel=buildEl.value;
 fillSelect(buildEl,state.builds.map(x=>[x.id,x.title]),'Выберите сборку',sel);
}
function renderTopics(){
 const selected=$('bankTopic').value,items=[{id:'',name:'Все темы'},...state.topics];
 $('topicChips').innerHTML=items.map(t=>
  '<button type="button" class="topic-chip '+(selected===t.id?'current':'')+
  '" aria-pressed="'+(selected===t.id)+'" data-topic="'+esc(t.id)+'">'+esc(t.name)+'</button>'
 ).join('');
}

const geoModeNames={locate:'Найти субъект на карте',identify:'Угадать название на карте',capital:'Административный центр',flag:'Узнать по флагу',silhouette:'Угадать по силуэту',neighbour:'Соседние субъекты',detective:'Географический детектив',district:'Федеральный округ'};
const geoStoredModes=new Set(['capital','district']);
const cinemaTopic='Кино и мультфильмы';
const cinemaModes={frames:'Стоп-кадры',clips:'10-секундные отрывки'};
const isCinemaName=name=>name===cinemaTopic||name==='Стоп-кадр: кино и мультфильмы';
const isCinemaTopic=id=>!!id&&state.topics.some(t=>t.id===id&&isCinemaName(t.name));
const isCinemaQuestion=q=>q?.solution?.cinema===true&&['single','video'].includes(q.kind);
const generalGroups=[
 ['Выбор ответа',[['single','Один правильный ответ'],['multi','Несколько правильных ответов'],['boolean','Верно / неверно'],['poll','Опрос без правильного ответа']]],
 ['Ответ участника',[['text','Открытый текстовый ответ'],['number','Число'],['estimate','Число с допустимой погрешностью'],['date','Дата'],['riddle','Загадка'],['puzzle','Головоломка'],['blitz','Блиц-вопрос']]],
 ['Логика и последовательность',[['match','Сопоставление пар'],['order','Упорядочивание'],['sequence','Последовательность']]],
 ['Медиа и визуальные задания',[['image','Изображение / картина'],['portrait','Портрет'],['audio','Аудио / музыка'],['video','Видео'],['map','Карта / схема'],['hotspot','Точка на изображении']]]
];
const generalKinds=new Set(generalGroups.flatMap(([,items])=>items.map(([key])=>key)));
const generalChoice=new Set(['single','multi','boolean','poll','image','portrait','audio','video','map']);
const generalMedia=new Set(['image','portrait','audio','video','map','hotspot']);
const generalOrder=new Set(['match','order','sequence']);
const generalMode=kind=>'general:'+kind;
const isGeneralMode=mode=>mode.startsWith('general:')&&generalKinds.has(mode.slice(8));
function defaultQuestionMode(topic){
 if(isFlagTopic(topic))return 'country';
 if(isCinemaTopic(topic))return 'cinema';
 const name=state.topics.find(t=>t.id===topic)?.name||'';
 if(/гимн|музык|композитор/i.test(name))return generalMode('audio');
 if(/портрет|лица и/i.test(name))return generalMode('portrait');
 if(/картин|достопримечатель/i.test(name))return generalMode('image');
 return generalMode('single');
}
function configureQuestionModes(){
 const select=$('editKind');
 const group=(label,items)=>{const g=document.createElement('optgroup');g.label=label;items.forEach(([id,title])=>g.append(createOption(id,title)));return g};
 select.replaceChildren(...generalGroups.map(([label,items])=>group(label,items.map(([id,title])=>[generalMode(id),title]))),
 group('Кино и мультфильмы',[['cinema','Кадр или 10-секундный отрывок']]),
 group('Специальные механики флагов',flagModes.filter(x=>x[2])));
 $('editMechanicTitle').textContent='Тип задания';
}
function generalHttps(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}
}
function generalAnswerEditor(kind,question){
 const sol=question?.solution||{}, opts=question?.options||[];
 const root=$('answerEditor');
 const choice=generalChoice.has(kind), ordered=generalOrder.has(kind), media=generalMedia.has(kind);
 const count=kind==='boolean'?2:opts.length|| (ordered?3:4);
 const max=ordered?12:6;
 const row=(i,value='',second='')=>{
  const checked=kind==='multi'?sol.correct_indices?.includes(i):sol.correct===i;
  const mark=choice&&kind!=='poll'?'<label class="qe-mark"><input type="'+(kind==='multi'?'checkbox':'radio')+'" name="qeCorrect" data-qe-correct '+(checked?'checked':'')+'><span class="sr-only">Правильный ответ '+(i+1)+'</span></label>':'';
  return '<div class="qe-option">'+mark+'<span class="qe-letter">'+(ordered?i+1:String.fromCharCode(65+i))+'</span>'+
   '<input data-bank-option aria-label="'+(kind==='match'?'Левая часть пары ':'Вариант ')+(i+1)+'" maxlength="'+(choice?3000:200)+'" required value="'+esc(value)+'" placeholder="'+(kind==='match'?'Понятие':ordered?'Элемент':'Текст ответа')+'" '+(kind==='boolean'?'readonly':'')+'>'+
   (kind==='match'?'<input data-qe-pair aria-label="Правая часть пары '+(i+1)+'" maxlength="200" required value="'+esc(second)+'" placeholder="Соответствие">':'')+
   (ordered?'<div class="qe-move"><button type="button" data-qe-up aria-label="Выше">↑</button><button type="button" data-qe-down aria-label="Ниже">↓</button></div>':'')+
   (kind!=='boolean'?'<button type="button" data-qe-remove aria-label="Удалить вариант">×</button>':'')+'</div>';
 };
 const rows=Array.from({length:count},(_,i)=>{
  const raw=String(opts[i]??(kind==='boolean'?['Верно','Неверно'][i]:''));
  const [a,...b]=kind==='match'?raw.split('='):[raw];
  return row(i,a, b.join('='));
 }).join('');
 const hint=kind==='multi'?'Отметьте все правильные варианты.':kind==='poll'?'Ответы собираются без начисления баллов.':kind==='match'?'Заполните уникальные пары: понятие и соответствие.':ordered?'Расположите элементы в правильном порядке. В игре они перемешиваются.':'Отметьте правильный вариант кружком. Порядок в игре перемешивается.';
 root.innerHTML=(choice||ordered?'<section class="qe-section"><div class="qe-section-head"><h3>Ответы</h3><span id="qeCount"></span></div><p class="small-help">'+hint+'</p><div id="qeOptions">'+rows+'</div>'+
  (kind!=='boolean'?'<button type="button" class="secondary-button qe-add" id="qeAdd">+ Добавить '+(kind==='match'?'пару':'вариант')+'</button>':'')+'</section>':'')+
  (!choice&&!ordered&&kind!=='hotspot'?'<section class="qe-section"><h3>Правильный ответ</h3><label>Ответ<input id="qeAnswer" maxlength="200" required value="'+esc(sol.answer??'')+'" placeholder="'+(['number','estimate'].includes(kind)?'Например, 42':kind==='date'?'Например, 12.04.1961':'Точный ответ')+'"></label>'+
   (['number','estimate'].includes(kind)?'<label>Допустимая абсолютная погрешность<input id="qeTolerance" type="number" min="0" max="1000000" step="any" required value="'+esc(sol.tolerance??0)+'"></label>':'<label>Допустимые альтернативы<textarea id="qeAlternatives" rows="3" placeholder="Каждый вариант с новой строки">'+esc((sol.alternatives||[]).join('\n'))+'</textarea></label>')+'</section>':'')+
  (media?'<section class="qe-section"><h3>Медиафайл</h3><label>HTTPS-ссылка<input id="bankMedia" type="url" required value="'+esc(sol.media_url||'')+'" placeholder="https://…"></label><p class="small-help">'+(kind==='audio'?'Прямая ссылка на аудиофайл.':kind==='video'?'Прямая ссылка на MP4 или WebM.':'Прямая ссылка на изображение.')+'</p><button type="button" class="secondary-button" id="qeMediaPreview">Проверить медиа</button><div id="qeMediaDisplay" class="qe-media-display" hidden></div>'+
  (kind==='hotspot'?'<p class="small-help">Нажмите на загруженное изображение или задайте координаты в процентах.</p><div class="qe-coords"><label>X, %<input id="qeX" type="number" min="0" max="100" step="any" required value="'+esc(sol.x??50)+'"></label><label>Y, %<input id="qeY" type="number" min="0" max="100" step="any" required value="'+esc(sol.y??50)+'"></label><label>Радиус, %<input id="qeRadius" type="number" min="0.1" max="100" step="any" required value="'+esc(sol.radius??10)+'"></label></div>':'')+'</section>':'')+
  '<details class="qe-section qe-sources" '+(sol.source_urls?.length?'open':'')+'><summary>Источники и права на материалы</summary><label>Ссылки, по одной на строку<textarea id="qeSources" rows="2" placeholder="https://…">'+esc((sol.source_urls||[]).join('\n'))+'</textarea></label></details>';
 const list=$('qeOptions');
 function updateRows(){
  if(!list)return;
  const rs=Array.from(list.children);
  rs.forEach((r,i)=>{
   r.querySelector('.qe-letter').textContent=ordered?i+1:String.fromCharCode(65+i);
   const input=r.querySelector('[data-bank-option]');input.setAttribute('aria-label',(kind==='match'?'Левая часть пары ':'Вариант ')+(i+1));
   const pair=r.querySelector('[data-qe-pair]');if(pair)pair.setAttribute('aria-label','Правая часть пары '+(i+1));
   const mark=r.querySelector('.qe-mark span');if(mark)mark.textContent='Правильный ответ '+(i+1);
   const remove=r.querySelector('[data-qe-remove]');if(remove)remove.disabled=rs.length<=2;
   const up=r.querySelector('[data-qe-up]'),down=r.querySelector('[data-qe-down]');if(up)up.disabled=i===0;if(down)down.disabled=i===rs.length-1;
  });
  $('qeCount').textContent=rs.length+' / '+(kind==='boolean'?2:max);
  if($('qeAdd'))$('qeAdd').disabled=rs.length>=max;
 }
 if(list){
  updateRows();
  if($('qeAdd'))$('qeAdd').onclick=()=>{if(list.children.length>=max)return;list.insertAdjacentHTML('beforeend',row(list.children.length));const last=list.lastElementChild;const mark=last.querySelector('[data-qe-correct]');if(mark)mark.checked=false;updateRows();last.querySelector('input[data-bank-option]').focus()};
  list.onclick=e=>{const button=e.target.closest('button'),r=button?.closest('.qe-option');if(!r)return;
   if(button.hasAttribute('data-qe-remove')&&list.children.length>2)r.remove();
   else if(button.hasAttribute('data-qe-up')&&r.previousElementSibling)list.insertBefore(r,r.previousElementSibling);
   else if(button.hasAttribute('data-qe-down')&&r.nextElementSibling)list.insertBefore(r.nextElementSibling,r);
   updateRows();
  };
 }
 if(media){
  $('qeMediaPreview').onclick=()=>{
   const url=$('bankMedia').value.trim(),out=$('qeMediaDisplay');out.replaceChildren();out.hidden=false;
   if(!generalHttps(url)){out.textContent='Укажите корректную HTTPS-ссылку.';return}
   const el=document.createElement(kind==='audio'?'audio':kind==='video'?'video':'img');
   el.src=url;if(el.tagName==='IMG'){el.alt='Предпросмотр изображения';if(kind==='hotspot'){el.addEventListener('click',e=>{const r=el.getBoundingClientRect();$('qeX').value=((e.clientX-r.left)/r.width*100).toFixed(2);$('qeY').value=((e.clientY-r.top)/r.height*100).toFixed(2);drawSpot()});}}else{el.controls=true;el.preload='metadata';el.playsInline=true}
   el.addEventListener('error',()=>{out.textContent='Медиа не загрузилось. Проверьте прямую ссылку и доступ.'});
   out.append(el);
   if(kind==='hotspot'){const marker=document.createElement('span');marker.id='qeSpotMarker';out.append(marker);el.addEventListener('load',drawSpot);for(const id of ['qeX','qeY','qeRadius'])$(id).oninput=drawSpot;drawSpot()}
  };
  $('bankMedia').oninput=()=>{$('qeMediaDisplay').replaceChildren();$('qeMediaDisplay').hidden=true};
 }
 function drawSpot(){const m=$('qeSpotMarker');if(!m)return;const x=Number($('qeX').value),y=Number($('qeY').value),r=Number($('qeRadius').value);m.style.left=x+'%';m.style.top=y+'%';m.style.width=r*2+'%';m.style.height=r*2+'%'}
 $('editIllustration').closest('label').hidden=kind==='hotspot';
}
function generalQuestionPayload(kind,question){
 const fail=message=>{throw Error(message)};
 const uniq=items=>new Set(items.map(x=>x.trim().toLocaleLowerCase('ru-RU'))).size===items.length;
 const cleanLines=id=>($(id)?.value||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const solution={...(question?.solution||{})};
 let options=[];
 if(generalChoice.has(kind)||generalOrder.has(kind)){
  const rows=all('.qe-option',$('answerEditor'));
  const left=rows.map(r=>r.querySelector('[data-bank-option]').value.trim());
  if(left.length<2||left.length>(generalOrder.has(kind)?12:6)||left.some(x=>!x)||!uniq(left))fail('Заполните все варианты. Ответы не должны повторяться.');
  if(kind==='match'){
   const right=rows.map(r=>r.querySelector('[data-qe-pair]').value.trim());
   if(right.some(x=>!x)||!uniq(right)||[...left,...right].some(x=>x.includes('=')))fail('Заполните уникальные пары без знака =.');
   options=left.map((x,i)=>x+'='+right[i]);solution.matches=right;
  }else options=left;
  if(kind==='order'||kind==='sequence')solution.order=options;
  if(generalChoice.has(kind)&&kind!=='poll'){
   const checked=rows.map((r,i)=>r.querySelector('[data-qe-correct]')?.checked?i:-1).filter(i=>i>=0);
   if(!checked.length)fail('Отметьте правильный ответ.');
   if(kind==='multi')solution.correct_indices=checked;
   else solution.correct=checked[0];
  }
 }else if(kind!=='hotspot'){
  const answer=$('qeAnswer').value.trim();if(!answer)fail('Укажите правильный ответ.');
  if(['number','estimate'].includes(kind)){
   if(!/^-?\d+([.,]\d+)?$/.test(answer)||!Number.isFinite(Number(answer.replace(',','.'))))fail('Введите корректное число.');
   const tolerance=Number($('qeTolerance').value);if(!Number.isFinite(tolerance)||tolerance<0||tolerance>1000000)fail('Погрешность должна быть от 0 до 1 000 000.');
   solution.tolerance=tolerance;solution.answer=answer.replace(',','.');
  }else{solution.answer=answer;const alternatives=cleanLines('qeAlternatives');if(alternatives.some(x=>x.length>200))fail('Альтернативный ответ не должен быть длиннее 200 символов.');if(alternatives.length)solution.alternatives=[...new Set(alternatives)];else delete solution.alternatives}
 }
 if(generalMedia.has(kind)){
  const url=$('bankMedia').value.trim();if(!generalHttps(url))fail('Укажите корректную HTTPS-ссылку на медиафайл.');
  solution.media_url=url;
 }
 if(kind==='hotspot'){
  for(const [key,id,min,max] of [['x','qeX',0,100],['y','qeY',0,100],['radius','qeRadius',0.1,100]]){const v=Number($(id).value);if(!$(id).value||!Number.isFinite(v)||v<min||v>max)fail('Проверьте координаты и радиус.');solution[key]=v}
 }
 if(!$('editIllustration').closest('label').hidden){
  const url=$('editIllustration').value.trim();if(url&&!generalHttps(url))fail('Для иллюстрации нужна корректная HTTPS-ссылка.');if(url)solution.illustration_url=url;else delete solution.illustration_url;
 }
 const sources=cleanLines('qeSources');if(sources.some(x=>!generalHttps(x)))fail('Источники должны быть корректными HTTPS-ссылками.');if(sources.length)solution.source_urls=sources;else delete solution.source_urls;
 const prompt=$('editPrompt').value.trim();if(prompt.length<4)fail('Текст вопроса должен содержать не менее четырёх символов.');
 return {id:state.editingQuestion||undefined,kind,topic_id:$('editTopic').value||null,prompt,options,solution,difficulty:Number($('editDifficulty').value),explanation:$('editExplanation').value.trim()};
}
async function saveGeneralQuestion(kind){
 let payload;
 try{payload=generalQuestionPayload(kind,state.questions.find(q=>q.id===state.editingQuestion)||editingBankRecord)}
 catch(e){msg('questionSaveMessage',e.message,true);return}
 disable('questionSubmit',true);
 try{await studio('question_save',payload);$('questionDialog').close();await loadQuestions()}
 catch(e){msg('questionSaveMessage',e.message,true)}finally{disable('questionSubmit',false)}
}

function isGeoTopic(id=$('bankTopic')?.value){return !!id&&state.topics.some(t=>t.id===id&&t.name==='География России')}
function isFlagTopic(id=$('bankTopic')?.value){return !!id&&state.topics.some(t=>t.id===id&&t.name==='Флаги мира')}
function configureBankModes(){
 const choose=$('bankMode'),previous=choose.value;
 const options=isGeoTopic()?Object.entries(geoModeNames):isFlagTopic()?flagModes.map(([id,name])=>[id,name]):isCinemaTopic($('bankTopic').value)?Object.entries(cinemaModes):[];
 fillSelect(choose,options,'Все механики',previous);
}
function updateBankHeading(){
 const topic=state.topics.find(t=>t.id===$('bankTopic').value)?.name||'Все вопросы';
 const title=$('bankHeading'),subtitle=$('bankDescription');
 if(title)title.textContent=isCinemaName(topic)?cinemaTopic:topic;
 if(subtitle)subtitle.textContent=topic==='География России'
   ?'178 проверенных вопросов по 89 субъектам: административные центры и федеральные округа. В игровых раундах также доступны восемь интерактивных механик карты России.'
   :topic==='Флаги мира'
    ?'Чистая библиотека: 193 государства — члена ООН и два наблюдателя. Проверенные изображения и вопросы.'
    :topic==='Русские композиторы и музыканты'?'Узнайте автора, исполнителя или произведение по 15-секундному отрывку. Источник и сведения о записи доступны после ответа.'
    :topic==='Картины русских художников'?'300 репродукций: 200 русских и 100 зарубежных. Узнавайте картины и их авторов.'
    :topic==='Достопримечательности России'?'300 фотозаданий: 200 по России и 100 по другим странам. Узнавайте храмы, города, памятники и природные места.'
    :isCinemaName(topic)?'Узнайте фильм или мультфильм по кадру, короткому фрагменту или подсказке.':'Все темы и игровые задания в одной библиотеке. Выберите тему для фильтрации.';
}
async function loadQuestions(){
 clearTimeout(state.bankTimer);state.bankTimer=null;
 state.bankLoading=true;state.bankLoaded=false;disableBankPaging();
 const request=++state.bankRequest;
 const topic=$('bankTopic').value,mode=$('bankMode').value;
 const search=$('bankSearch').value.trim().slice(0,90),sort=$('bankSort').value;
 const offset=state.bankOffset,limit=state.bankPageSize;
 const geo=isGeoTopic(topic),flags=isFlagTopic(topic);
 updateBankHeading();renderTopics();msg('bankMessage','');
 try{
  const args=geo?{p_search:search,p_mode:mode,p_sort:sort,p_offset:offset,p_limit:limit}
   :{search,topic_id:topic,kind:flags?'flag':'',mode:flags?mode:'',cinema_mode:isCinemaTopic(topic)?mode:undefined,sort,offset,limit};
  const data=geo?await rpc('qwiz_geo_questions',args):await studio('questions',args);
  if(request!==state.bankRequest)return;
  state.questions=data.items||[];state.questionTotal=Number(data.total)||0;
  state.bankView={geo,args,offset,limit};
  $('navQuestionCount').textContent=fmt(state.questionTotal);
  $('questionsTotal').textContent='('+fmt(state.questionTotal)+')';
  const totalPages=Math.max(1,Math.ceil(state.questionTotal/limit));
  $('bankPageInfo').textContent='Страница '+(Math.floor(offset/limit)+1)+' из '+totalPages;
  $('bankPrevious').disabled=offset===0;$('bankNext').disabled=offset+limit>=state.questionTotal;
  renderQuestions();state.bankLoaded=true;savePosition();
 }catch(e){
  if(request!==state.bankRequest)return;
  state.questions=[];state.questionTotal=0;
  $('bankItems').innerHTML='<div class="empty">Не удалось загрузить вопросы. Обновите раздел.</div>';
  msg('bankMessage',e.message,true);
 }finally{if(request===state.bankRequest)state.bankLoading=false;}
}
function disableBankPaging(){$('bankPrevious').disabled=true;$('bankNext').disabled=true;}
function scheduleBankSearch(){
 clearTimeout(state.bankTimer);state.bankOffset=0;state.bankRequest++;state.bankLoaded=false;state.bankLoading=false;
 disableBankPaging();state.bankTimer=setTimeout(()=>void loadQuestions(),350);
}
let previewWindow=null,previewSession=null,editingBankRecord=null;
function previewSend(session=previewSession){
 if(!session||session!==previewSession||!previewWindow||previewWindow.closed)return;
 const items=session.pages.get(session.offset);
 const question=items?.[session.index];
 if(question)previewWindow.postMessage({type:'qwiz-preview-data',question,index:session.offset+session.index+1,total:session.total},location.origin);
}
function previewQuestion(id){
 const view=state.bankView,index=state.questions.findIndex(q=>q.id===id);
 if(!view||index<0)return;
 const url=new URL('./question-preview.html',location.href);
 url.searchParams.set('v','bank-two-actions-20261206-v1');
 const dialog=$('cinemaBankPreview');
 if(typeof dialog?.showModal==='function'&&QwizStage.rutubeSegment(state.questions[index]?.solution?.media_url)){
  if(previewWindow&&!previewSession?.inline&&!previewWindow.closed)previewWindow.close();
  const frame=document.createElement('iframe');
  frame.title='Предпросмотр кинофрагмента';frame.allow='autoplay; fullscreen';frame.src=url.href;
  previewSession={view,index,offset:view.offset,total:state.questionTotal,pending:false,inline:true,pages:new Map([[view.offset,state.questions.slice()]])};
  dialog.replaceChildren(frame);previewWindow=frame.contentWindow;dialog.showModal();
  return;
 }
 const popup=window.open(url.href,'qwiz_party_question_preview','popup=yes,width=1020,height=780,resizable=yes,scrollbars=yes');
 if(!popup){msg('bankMessage','Браузер заблокировал окно. Разрешите всплывающие окна для сайта.',true);return}
 previewWindow=popup;
 previewSession={view,index,offset:view.offset,total:state.questionTotal,pending:false,pages:new Map([[view.offset,state.questions.slice()]])};
 previewWindow.focus();
}
$('cinemaBankPreview')?.addEventListener('close',()=>{
 if(!previewSession?.inline)return;
 $('cinemaBankPreview').replaceChildren();previewSession=null;previewWindow=null;
});
window.addEventListener('message',async e=>{
 const session=previewSession;
 if(!session||e.origin!==location.origin||e.source!==previewWindow)return;
 if(e.data?.type==='qwiz-preview-ready'){previewSend(session);return}
 const items=session.pages.get(session.offset);
 if(e.data?.type==='qwiz-preview-close'){if(session.inline)$('cinemaBankPreview').close();return}
 if(e.data?.type==='qwiz-preview-edit'){const q=items?.[session.index];if(session.inline)$('cinemaBankPreview').close();if(q)editQuestion(q.id,q);return}
 if(e.data?.type!=='qwiz-preview-step'||session.pending)return;
 const target=session.offset+session.index+(Number(e.data.step)===-1?-1:1);
 if(target<0||target>=session.total)return;
 if(items?.[target-session.offset]){session.index=target-session.offset;previewSend(session);return}
 const {view}=session,offset=Math.floor(target/view.limit)*view.limit;
 session.pending=true;
 try{
  let page=session.pages.get(offset);
  if(!page){
   const data=view.geo?await rpc('qwiz_geo_questions',{...view.args,p_offset:offset}):await studio('questions',{...view.args,offset});
   if(session!==previewSession||!previewWindow||previewWindow.closed)return;
   page=data.items||[];
   if(!page[target-offset])return;
   if(session.pages.size>=4)session.pages.delete(session.pages.keys().next().value);
   session.pages.set(offset,page);
  }
  if(!page[target-offset])return;
  session.offset=offset;session.index=target-offset;previewSend(session);
 }catch(error){if(session===previewSession)msg('bankMessage','Ошибка предпросмотра: '+error.message,true)}
 finally{session.pending=false;}
});
function renderQuestions(){
 $('bankItems').innerHTML=state.questions.length?state.questions.map(q=>{
  const geography=!!q.solution?.geo_mode,cinema=isCinemaQuestion(q),portrait=q.kind==='portrait';
  const landmark=q.kind==='image'&&q.tags?.includes('landmarks:20261206');
  const painting=q.kind==='image'&&q.tags?.includes('paintings:20261206');
  const music=q.kind==='audio'&&q.tags?.includes('music:20261206');
  const displayAnswer=music?q.solution?.music_title:painting?(q.solution?.artwork_title||q.options?.[q.solution?.correct]):(portrait||landmark)?q.options?.[q.solution?.correct]:null;
  const mode=music?'Аудио · 15 с':cinema?(q.kind==='video'?(QwizStage.rutubeSegment(q.solution.media_url)?'Отрывок · 10 с':'Кинофрагмент'):q.solution?.illustration_url?(q.solution.cinema_media==='photo'?'Фото со съёмок':'Кадр из фильма'):'Киновопрос'):
   geography?geoModeNames[q.solution.geo_mode]||'География России':portrait?'Портрет':painting?(q.solution?.painting_scope==='world'?'Картина · Мир':'Картина · Россия'):landmark?(q.solution?.landmark_scope==='world'?'Фото · Мир':'Фото · Россия'):titleKind(q.solution?.flag_mode);
  const reviewed=cinema||geography||q.tags?.includes('anthem:published')||q.tags?.includes(music?'music:published':portrait?'portraits:published':painting?'paintings:published':landmark?'landmarks:published':'fw:published');
  const text=geography?'Проверен по справочнику регионов · готов к игре':
   reviewed?'Проверен · доступен для игры':'Черновик · не участвует в раундах';
  return '<article class="question-row"><div><div class="question-meta"><span class="chip">'+esc(mode)+'</span>'+
   '<span class="chip lilac">'+esc(nameTopic(q.topic_id))+'</span><span class="chip">★ '+esc(q.difficulty)+'</span></div>'+
   '<h3>'+esc(typeof displayAnswer==='string'?displayAnswer:q.prompt)+'</h3>'+
   (typeof displayAnswer==='string'?'<p>'+esc(q.prompt)+'</p>':'')+'<p>'+text+'</p></div>'+
   '<div class="question-actions"><button type="button" class="small-button" data-preview-question="'+esc(q.id)+'">Предпросмотр</button>'+
   '<button type="button" class="small-button" data-edit-question="'+esc(q.id)+'">Изменить</button>'+
   '</div></article>';
 }).join(''):
 (isGeoTopic()&&!geoStoredModes.has($('bankMode').value)&&$('bankMode').value
  ?'<div class="empty">Этот картографический режим создаёт индивидуальные задания непосредственно во время игры. Они не являются заранее записанными вопросами. Выберите «Все механики», «Административный центр» или «Федеральный округ», чтобы увидеть сохранённые вопросы.</div>'
  :'<div class="empty">По выбранным условиям вопросов не найдено.</div>');
 if(state.activePage==='bank')animateView($('bankItems'),[{opacity:.35,transform:'translateY(12px)'},{opacity:1,transform:'translateY(0)'}],{duration:420});
}
async function saveTopic(e){e.preventDefault();
 try{const name=$('topicName').value.trim(),category=$('topicCategory').value;
  await studio('topic_save',{name,category});$('topicDialog').close();$('topicForm').reset();await overview();
 }catch(err){msg('topicNotice',err.message,true)}
}
function answerEditor(mode,question){
 if(isGeneralMode(mode)){generalAnswerEditor(mode.slice(8),question);return}
 const opts=question?.options||[],sol=question?.solution||{};
 $('editIllustration').closest('label').hidden=mode==='memory';
 if(mode==='cinema'){
  $('answerEditor').innerHTML='<div class="answer-fields">'+
   Array.from({length:4},(_,i)=>'<label>Вариант '+String.fromCharCode(65+i)+
    '<input data-cinema-option required maxlength="140" value="'+esc(opts[i]||'')+'"></label>').join('')+
   '<label>Правильный вариант<select id="cinemaCorrect">'+Array.from({length:4},(_,i)=>'<option value="'+i+'" '+(i===Number(sol.correct||0)?'selected':'')+'>'+String.fromCharCode(65+i)+'</option>').join('')+'</select></label>'+
   '<label>Видео (RUTUBE с таймкодом, MP4 или WebM)<input id="cinemaClip" type="url" value="'+esc(sol.media_url||'')+'" placeholder="https://…"></label>'+
   '<label>Источник и права на материал<input id="cinemaSource" type="url" required value="'+esc(sol.source_urls?.[0]||'')+'" placeholder="https://…"></label></div>';
  return;
 }

 const count=4;
 if(mode==='assemble'){
  const names=opts.length?opts:['синий','белый','красный'];
  $('answerEditor').innerHTML='<div class="answer-fields"><p class="small-help">Три равные полосы без герба. Укажите правильный порядок; в игре полосы перемешиваются. Студент собирает флаг и видит результат своего выбора.</p><label>Направление полос<select id="assemblyOrientation"><option value="horizontal">Горизонтально · сверху вниз</option><option value="vertical">Вертикально · слева направо</option></select></label>'+names.map((name,i)=>'<div class="two-inputs"><label>Полоса '+(i+1)+' · название цвета<input data-assembly-name required maxlength="40" value="'+esc(name)+'"></label><label>Цвет полосы<input type="color" data-assembly-color value="'+esc(sol.flag_assembly?.colors?.[name]||['#0055a4','#ffffff','#ef4135'][i])+'"></label></div>').join('')+'</div>';
  $('assemblyOrientation').value=sol.flag_assembly?.orientation||'horizontal';return;
 }
 if(['similar','multiple','memory','geo','history'].includes(mode)){
  const pictures=['similar','multiple','geo'].includes(mode);
  $('answerEditor').innerHTML='<div class="answer-fields"><p class="small-help">'+({similar:'Подберите близкие по рисунку флаги с однозначным отличием. Избегайте почти неразличимых изображений.',multiple:'Отметьте все правильные флаги. Баллы начисляются только за полный набор без лишних вариантов.',memory:'Флаг показывается в начале вопроса, затем скрывается на всех экранах. Ответы принимаются только после скрытия.',geo:'Добавьте карту или контур страны без названия. Студент выбирает соответствующий флаг.',history:'Укажите проверяемый факт и ссылку на первичный источник. Ссылка появится в разборе.'})[mode]+'</p>'+Array.from({length:4},(_,i)=>pictures?'<div class="flag-option-editor"><label>Флаг '+String.fromCharCode(65+i)+' · SVG<input data-new-image type="url" required value="'+esc(opts[i]?.image_url||'')+'"></label><label>Страна<input data-new-label required maxlength="110" value="'+esc(sol.option_labels?.[i]||'')+'"></label></div>':'<label>Вариант '+String.fromCharCode(65+i)+'<input data-new-text required maxlength="120" value="'+esc(typeof opts[i]==='string'?opts[i]:'')+'"></label>').join('')+
  (mode==='multiple'?'<fieldset><legend>Правильные варианты</legend>'+Array.from({length:4},(_,i)=>'<label class="check-row"><input type="checkbox" data-new-correct="'+i+'" '+(sol.correct_indices?.includes(i)?'checked':'')+'>Вариант '+String.fromCharCode(65+i)+'</label>').join('')+'</fieldset>':'<label>Правильный вариант<select id="correctAnswer">'+Array.from({length:4},(_,i)=>'<option value="'+i+'" '+(Number(sol.correct||0)===i?'selected':'')+'>'+String.fromCharCode(65+i)+'</option>').join('')+'</select></label>')+
  (['memory','geo'].includes(mode)?'<label>'+(mode==='memory'?'Флаг для запоминания':'Карта или контур без подписей')+' · SVG<input id="newMediaUrl" type="url" required value="'+esc(sol.media_url||'')+'"></label>':'')+
  (mode==='memory'?'<label>Время запоминания, секунд<input id="memorySeconds" type="number" min="3" max="10" value="'+esc(sol.flag_memory?.seconds||5)+'" required></label>':'')+
  (mode==='history'?'<label>Первичный источник · HTTPS<input id="historySource" type="url" required value="'+esc(sol.source_urls?.[0]||'')+'"></label>':'')+'</div>';return;
 }
 if(mode==='errors'){
  const choices=Array.from({length:4},(_,i)=>{
   const value=typeof opts[i]==='object'&&opts[i]?opts[i]:{};
   return '<div class="flag-option-editor">'+
    '<label>Вариант '+String.fromCharCode(65+i)+' · ссылка на флаг SVG<input data-error-image="'+i+'" type="url" required value="'+esc(value.image_url||'')+'" placeholder="https://…/fr.svg"></label>'+
    '<label>Подпись под флагом<input data-error-label="'+i+'" required maxlength="110" value="'+esc(value.label||'')+'" placeholder="Название государства"></label></div>';
  }).join('');
  $('answerEditor').innerHTML='<div class="answer-fields"><p class="small-help">Покажите четыре изображения с названиями стран. Только одна подпись должна быть ошибочной; этот вариант выбирается правильным ответом. Остальные три подписи должны точно соответствовать флагам.</p>'+choices+
    '<label>Вариант с ошибкой<select id="correctAnswer">'+Array.from({length:4},(_,i)=>'<option value="'+i+'" '+(Number(sol.correct||0)===i?'selected':'')+'>'+String.fromCharCode(65+i)+'</option>').join('')+'</select></label></div>';
  return;
 }
 if(mode==='colors'){
  const orientation=opts[0]?.orientation||'horizontal';
  const sequence=Array.from({length:4},(_,i)=>{
   const colors=Array.isArray(opts[i]?.stripes)?opts[i].stripes:['#000000','#dd0000','#ffce00'];
   return '<div class="color-answer-row"><strong>Вариант '+String.fromCharCode(65+i)+'</strong>'+
    '<div class="color-chip-inputs">'+colors.slice(0,3).map((color,j)=>'<label>Полоса '+(j+1)+'<input type="color" data-stripe="'+i+':'+j+'" value="'+esc(/^#[0-9a-f]{6}$/i.test(color)?color:'#000000')+'" aria-label="Вариант '+String.fromCharCode(65+i)+', полоса '+(j+1)+'"></label>').join('')+'</div>'+
    '<label>Описание последовательности для показа ответа<input data-color-label="'+i+'" maxlength="120" required value="'+esc(sol.option_labels?.[i]||'')+'" placeholder="Например: чёрный — красный — жёлтый"></label></div>';
  }).join('');
  $('answerEditor').innerHTML='<div class="answer-fields"><label>Направление полос<select id="colorOrientation"><option value="horizontal" '+(orientation==='horizontal'?'selected':'')+'>Горизонтальные · сверху вниз</option><option value="vertical" '+(orientation==='vertical'?'selected':'')+'>Вертикальные · слева направо</option></select></label><p class="small-help">Задайте для каждого варианта три цветные полосы. Студенты увидят цвета, а не текст подсказок.</p>'+sequence+
   '<label>Правильный вариант<select id="correctAnswer">'+Array.from({length:4},(_,i)=>'<option value="'+i+'" '+(Number(sol.correct||0)===i?'selected':'')+'>'+String.fromCharCode(65+i)+'</option>').join('')+'</select></label></div>';
  return;
 }
 const title=mode==='picker'?'Флаги — варианты ответа':'Страны — варианты ответа';
 const content=Array.from({length:count},(_,i)=>{
  const item=opts[i];
  if(mode==='picker'){
   const url=typeof item==='object'&&item?item.image_url||'':'';
   const label=sol.option_labels?.[i]||((typeof item==='object'&&item)?item.label||'':'');
   return '<div class="flag-option-editor"><label>Флаг '+String.fromCharCode(65+i)+' · HTTPS-ссылка на SVG<input data-flag-image="'+i+'" type="url" required value="'+esc(url)+'" placeholder="https://…/fr.svg"></label><label>Страна на флаге '+String.fromCharCode(65+i)+'<input data-flag-label="'+i+'" required maxlength="100" value="'+esc(label)+'" placeholder="Название для проверки и разбора"></label></div>';
  }
  return '<label>'+String.fromCharCode(65+i)+' · страна<input data-option="'+i+'" required maxlength="120" value="'+esc(typeof item==='string'?item:'')+'" placeholder="Название страны"></label>';
 }).join('');
 $('answerEditor').innerHTML='<div class="answer-fields"><span class="mini-label">'+title+'</span>'+content+
 '<label>Правильный вариант<select id="correctAnswer">'+Array.from({length:count},(_,i)=>'<option value="'+i+'" '+(Number(sol.correct||0)===i?'selected':'')+'>'+String.fromCharCode(65+i)+'</option>').join('')+'</select></label></div>'+
 (['country','symbols','fragments'].includes(mode)?'<label>SVG флага (HTTPS)<input id="questionMediaUrl" type="url" required placeholder="https://…/fr.svg" value="'+esc(sol.media_url||'')+'"></label>'+
 (['symbols','fragments'].includes(mode)?'<div class="visual-settings"><span class="mini-label">Как показывать флаг без раскрытия ответа</span>'+
 (mode==='fragments'?'<label>Способ скрытия<select id="visualType"><option value="crop" '+(sol.flag_visual?.type!=='pixel'?'selected':'')+'>Фрагмент флага</option><option value="pixel" '+(sol.flag_visual?.type==='pixel'?'selected':'')+'>Пикселизация</option></select></label>':'<p class="small-help">Показываем увеличенный символ или герб. Выбирайте страны, где он действительно есть на флаге.</p>')+
 '<div class="visual-fields"><label>Положение по горизонтали, %<input id="visualX" type="number" min="10" max="90" value="'+esc(sol.flag_visual?.x??50)+'"></label>'+
 '<label>Положение по вертикали, %<input id="visualY" type="number" min="10" max="90" value="'+esc(sol.flag_visual?.y??50)+'"></label>'+
 '<label>Увеличение фрагмента<input id="visualZoom" type="number" min="1.5" max="4" step="0.5" value="'+esc(sol.flag_visual?.zoom??2.5)+'"></label>'+
 (mode==='fragments'?'<label>Размер блоков, пикселей<input id="visualPixels" type="number" min="14" max="48" value="'+esc(sol.flag_visual?.pixels??24)+'"></label>':'')+'</div></div>':''):
 '<p class="small-help">На экране студент увидит изображения без названий стран. Названия нужны только для проверки и раскрытия ответа.</p>');
}
// Questions use one action pair, regardless of kind, theme or review tags.
function syncQuestionPublishing(){
 const hide=!!editingBankRecord||!isFlagTopic($('editTopic').value)||!flagModes.some(([id])=>id===$('editKind').value);
 $('editPublishRow').hidden=hide;
 $('editPublish').disabled=hide;
}

const qeDrafts=new Map();
let qeActiveMode='';
function qeFieldKey(el,i){return el.id||Array.from(el.attributes).filter(a=>a.name.startsWith('data-')).map(a=>a.name+'='+a.value).join('|')+'#'+i}
function qeRemember(){
 const root=$('answerEditor');if(!qeActiveMode||!root)return;
 qeDrafts.set(qeActiveMode,{html:root.innerHTML,fields:all('input,textarea,select',root).map((el,i)=>({key:qeFieldKey(el,i),value:el.value,checked:el.checked})),
 options:all('.qe-option',root).map(r=>({left:r.querySelector('[data-bank-option]')?.value||'',right:r.querySelector('[data-qe-pair]')?.value||'',checked:!!r.querySelector('[data-qe-correct]')?.checked}))});
}
function qeSwitchMode(mode){
 qeRemember();const draft=qeDrafts.get(mode);
 answerEditor(mode,null);qeActiveMode=mode;
 if(draft){
  if(isGeneralMode(mode)&&$('qeOptions')){
   while($('qeOptions').children.length<draft.options.length&&$('qeAdd')&&!$('qeAdd').disabled)$('qeAdd').click();
   while($('qeOptions').children.length>draft.options.length&&$('qeOptions').children.length>2)$('qeOptions').lastElementChild.querySelector('[data-qe-remove]')?.click();
  }
  const fields=all('input,textarea,select',$('answerEditor'));
  fields.forEach((el,i)=>{const saved=draft.fields.find(x=>x.key===qeFieldKey(el,i));if(saved){el.value=saved.value;if(el.type==='checkbox'||el.type==='radio')el.checked=saved.checked}});
 }
 $('qeAllMedia').replaceChildren();$('qeAllMedia').hidden=true;
 syncQuestionPublishing();
}
function qeCounter(){$('qePromptCount').textContent=$('editPrompt').value.length+' / 3000'}
function qeTextTool(action){
 const el=$('editPrompt'),a=el.selectionStart,b=el.selectionEnd,selected=el.value.slice(a,b);
 let value=selected;
 if(action==='clean'){const clean=s=>s.split('\n').map(l=>l.trim().replace(/[ \t]+/g,' ')).join('\n').replace(/\n{3,}/g,'\n\n');if(a===b){el.setRangeText(clean(el.value),0,el.value.length,'end');qeCounter();el.focus();return}value=clean(selected)}
 if(action==='quote')value='«'+selected+'»';
 if(action==='bullet'||action==='number')value=(selected||'').split('\n').map((line,i)=>(action==='bullet'?'• ':(i+1)+'. ')+line).join('\n');
 if(el.value.length-(b-a)+value.length>el.maxLength)return;
 el.setRangeText(value,a,b,'select');el.focus();if(!selected&&action==='quote')el.setSelectionRange(a+1,a+1);qeCounter();
}
const qeImageFields='[data-flag-image],[data-error-image],[data-new-image]';
function qeMediaItems(){
 const mode=$('editKind').value,kind=isGeneralMode(mode)?mode.slice(8):mode;
 const fields=all('#questionForm input[type=url]').filter(el=>el.value.trim()&&!el.closest('[hidden]'));
 return fields.filter(el=>el.matches(qeImageFields)||['editIllustration','bankMedia','cinemaClip','questionMediaUrl','newMediaUrl'].includes(el.id)).map(el=>({url:el.value.trim(),type:el.id==='cinemaClip'||el.id==='bankMedia'&&kind==='video'?'video':el.id==='bankMedia'&&kind==='audio'?'audio':'image',option:el.matches(qeImageFields)}));
}
function qeMediaNode(item){
 const wrap=document.createElement('div');wrap.className='qe-media-tile';
 if(!generalHttps(item.url)){wrap.textContent='Некорректная HTTPS-ссылка';return wrap}
 if(item.type==='video'&&QwizStage.rutubeSegment(item.url)){
  const link=document.createElement('a');link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Открыть фрагмент RUTUBE';wrap.append(link);return wrap;
 }
 const el=document.createElement(item.type==='image'?'img':item.type);
 const status=document.createElement('small');status.textContent='Загрузка…';
 if(item.type==='image'){el.alt='Изображение к вопросу';el.addEventListener('load',()=>{status.textContent='Изображение загружено'},{once:true})}
 else{el.controls=true;el.preload='metadata';el.playsInline=true;el.addEventListener('loadedmetadata',()=>{status.textContent='Медиа доступно'},{once:true})}
 el.addEventListener('error',()=>{status.textContent='Не удалось загрузить медиа'},{once:true});
 el.src=item.url;wrap.append(el,status);return wrap;
}
function qeCheckMedia(){
 const root=$('qeAllMedia');root.replaceChildren();root.hidden=false;
 const items=qeMediaItems();if(!items.length){root.textContent='Нет ссылок на медиа для проверки.';return}
 items.forEach(item=>root.append(qeMediaNode(item)));
}
function qeRenderDraft(){
 const root=$('qePreviewCanvas'),mode=$('editKind').value,kind=isGeneralMode(mode)?mode.slice(8):mode;
 const reveal=$('qeReveal').checked,answerRoot=$('answerEditor');root.replaceChildren();
 const heading=document.createElement('h3');heading.textContent=$('editPrompt').value.trim()||'Текст вопроса ещё не заполнен';root.append(heading);
 qeMediaItems().filter(item=>!item.option).forEach(item=>root.append(qeMediaNode(item)));
 const choices=all('[data-bank-option],[data-cinema-option],[data-option],[data-new-text],[data-assembly-name]',answerRoot);
 const pictures=all(qeImageFields,answerRoot);
 const labels=all('[data-error-label],[data-new-label],[data-flag-label],[data-color-label]',answerRoot);
 const correctSelect=$('correctAnswer')||$('cinemaCorrect')||$('bankCorrect');
 const correct=i=>!!choices[i]?.closest('.qe-option')?.querySelector('[data-qe-correct]')?.checked||!!answerRoot.querySelector('[data-new-correct="'+i+'"]')?.checked||!!correctSelect&&Number(correctSelect.value)===i;
 const count=mode==='colors'?4:Math.max(choices.length,pictures.length);
 const grid=document.createElement('div');grid.className='qe-preview-choices';
 for(let i=0;i<count;i++){
  const row=document.createElement('div');row.className='qe-preview-choice';if(reveal&&correct(i))row.classList.add('correct');
  const letter=document.createElement('b');letter.textContent=String.fromCharCode(65+i);row.append(letter);
  if(mode==='colors'||mode==='assemble'){
   const colors=mode==='colors'?all('[data-stripe]',answerRoot).filter(el=>el.dataset.stripe.startsWith(i+':')):all('[data-assembly-color]',answerRoot).slice(i,i+1);
   const swatches=document.createElement('div');swatches.className='qe-preview-swatches';if($('colorOrientation')?.value==='horizontal')swatches.classList.add('horizontal');
   colors.forEach(el=>{const chip=document.createElement('span');chip.style.backgroundColor=el.value;swatches.append(chip)});row.append(swatches);
  }else if(pictures[i]){if(generalHttps(pictures[i].value))row.append(qeMediaNode({url:pictures[i].value,type:'image'}))}
  else{const value=document.createElement('span');value.textContent=choices[i]?.value||'Вариант '+(i+1);row.append(value)}
  const pair=choices[i]?.closest('.qe-option')?.querySelector('[data-qe-pair]');if(pair&&reveal){const value=document.createElement('span');value.textContent=' — '+pair.value;row.append(value)}
  if(labels[i]&&(reveal||mode==='errors')){const label=document.createElement('span');label.textContent=labels[i].value;row.append(label)}
  grid.append(row);
 }
 if(count)root.append(grid);
 if(!count&&$('qeAnswer')){const input=document.createElement('input');input.disabled=true;input.placeholder=kind==='number'||kind==='estimate'?'Введите число':'Введите ответ';root.append(input);if(reveal){const answer=document.createElement('p');answer.textContent='Правильный ответ: '+$('qeAnswer').value;root.append(answer)}}
 if(reveal&&$('editExplanation').value.trim()){const p=document.createElement('p');p.textContent=$('editExplanation').value;root.append(p)}
}
function qeInit(){
 $('editPrompt').addEventListener('input',qeCounter);
 all('[data-qe-text]').forEach(b=>b.onclick=()=>qeTextTool(b.dataset.qeText));
 $('qeCheckAllMedia').onclick=qeCheckMedia;
 $('qeDraftPreview').onclick=()=>{$('qeReveal').checked=false;qeRenderDraft();$('qePreviewDialog').showModal()};
 $('qePreviewClose').onclick=()=>$('qePreviewDialog').close();
 $('qePreviewDialog').addEventListener('close',()=>$('qePreviewCanvas').replaceChildren());
 $('questionDialog').addEventListener('close',()=>{$('qeAllMedia').replaceChildren();$('qeAllMedia').hidden=true;qeDrafts.clear()});
 $('qeReveal').onchange=qeRenderDraft;
 all('[data-qe-device]').forEach(b=>b.onclick=()=>{all('[data-qe-device]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('qePreviewCanvas').dataset.device=b.dataset.qeDevice});
}

function editQuestion(id=null,previewed=null){
 const question=previewed?.id===id?previewed:(state.questions.find(q=>q.id===id)||null);
 if(id&&!question)return;
 const flagEditor=flagModes.some(([key,,ready])=>ready&&key===question?.solution?.flag_mode);
 const cinema=isCinemaQuestion(question);
 const generic=question&&!cinema&&!flagEditor&&generalKinds.has(question.kind)&&!question.solution?.geo_mode&&!question.solution?.flag_mode&&
  (!generalChoice.has(question.kind)||((question.options||[]).length>=2&&(question.options||[]).every(x=>typeof x==='string')));
 editingBankRecord=question&&!cinema&&!flagEditor&&!generic?question:null;
 const topic=question?question.topic_id||'':$('bankTopic').value||(state.topics.length===1?state.topics[0].id:'');
 configureQuestionModes();
 state.editingQuestion=question?.id||null;
 $('questionDialogTitle').textContent=question?'Редактирование вопроса':'Создание вопроса';
 $('editKind').value=cinema?'cinema':flagEditor?question.solution.flag_mode:generic?generalMode(question.kind):defaultQuestionMode(topic);
 $('editKind').disabled=!!question;
 $('editMechanicLabel').hidden=!!editingBankRecord;
 $('editTopic').value=topic;
 $('editTopic').disabled=!!question;
 $('editPrompt').value=question?.prompt||'';
 $('editIllustration').value=question?.solution?.illustration_url||'';
 $('editExplanation').value=question?.explanation||'';
 $('editDifficulty').value=String(question?.difficulty||2);
 $('editPublish').checked=!!question?.tags?.includes('fw:published');
 if(editingBankRecord)bankRecordEditor(question);
 else answerEditor($('editKind').value,question);
 qeDrafts.clear();qeActiveMode=$('editKind').value;qeCounter();
 syncQuestionPublishing();
 msg('questionSaveMessage','');$('questionDialog').showModal();
}
function bankRecordEditor(question){
 const options=question.options||[], solution=question.solution||{};
 const choice=['single','image','portrait','audio','video','boolean','flag'].includes(question.kind)&&
  !solution.geo_mode&&!solution.flag_mode&&options.length>=2&&options.length<=6&&
  options.every(x=>typeof x==='string')&&Number.isInteger(solution.correct)&&
  solution.correct>=0&&solution.correct<options.length;
 const media=['image','portrait','audio','video'].includes(question.kind);
 $('editIllustration').closest('label').hidden=!media;
 $('answerEditor').innerHTML=(choice?'<div class="answer-fields">'+
  options.map((option,i)=>'<label>Вариант '+String.fromCharCode(65+i)+'<input data-bank-option required maxlength="3000" value="'+esc(option)+'"></label>').join('')+
  '<label>Правильный вариант<select id="bankCorrect">'+options.map((_,i)=>'<option value="'+i+'" '+(i===solution.correct?'selected':'')+'>'+String.fromCharCode(65+i)+'</option>').join('')+'</select></label></div>':'')+
  (media&&typeof solution.media_url==='string'?'<label>Ссылка на медиафайл<input id="bankMedia" type="url" required value="'+esc(solution.media_url)+'"></label>':'')+
  (!choice?'<p class="small-help">Формат задания и связанные с ним ответы сохраняются без изменений.</p>':'');
}
async function saveBankRecord(question,isUrl){
 const options=$('bankCorrect')?all('[data-bank-option]',$('answerEditor')).map(x=>x.value.trim()):question.options||[];
 const solution={...question.solution};
 if($('bankCorrect')){
  if(options.some(x=>!x)||new Set(options.map(x=>x.toLocaleLowerCase('ru-RU'))).size!==options.length){
   msg('questionSaveMessage','Заполните варианты разными ответами.',true);return;
  }
  solution.correct=Number($('bankCorrect').value);
 }
 if($('bankMedia')){
  const value=$('bankMedia').value.trim();
  if(!isUrl(value)){msg('questionSaveMessage','Укажите HTTPS-ссылку на медиафайл.',true);return}
  solution.media_url=value;
 }
 if(!$('editIllustration').closest('label').hidden){
  const value=$('editIllustration').value.trim();
  if(value&&!isUrl(value)){msg('questionSaveMessage','Для иллюстрации нужна защищённая ссылка.',true);return}
  if(value)solution.illustration_url=value;
  else delete solution.illustration_url;
 }
 disable('questionSubmit',true);
 try{
  await studio('question_save',{id:question.id,kind:question.kind,topic_id:question.topic_id||null,
   prompt:$('editPrompt').value.trim(),options,solution,difficulty:Number($('editDifficulty').value),
   explanation:$('editExplanation').value.trim()});
  $('questionDialog').close();await loadQuestions();
 }catch(error){msg('questionSaveMessage',error.message,true)}
 finally{disable('questionSubmit',false)}
}
async function saveFlagQuestion(payload){
 const saved=await studio('question_save',payload);
 state.editingQuestion=saved?.id||payload.id||null;
 if(!$('editPublish').disabled&&$('editPublish').checked){
  try{await studio('flag_publish',{id:state.editingQuestion})}
  catch(error){throw new Error('Вопрос сохранён как черновик. '+error.message)}
 }
}
async function saveQuestion(event){
 event.preventDefault();
 const mode=$('editKind').value;
 const isUrl=value=>/^https:\/\/[^/?#]+\/\S+$/i.test(value);
 if(editingBankRecord)return saveBankRecord(editingBankRecord,isUrl);
 if(isGeneralMode(mode))return saveGeneralQuestion(mode.slice(8));
 if(mode==='cinema'){
  const topic=$('editTopic').value,clip=$('cinemaClip').value.trim(),source=$('cinemaSource').value.trim();
  const illustration=$('editIllustration').value.trim(),correct=Number($('cinemaCorrect').value);
  const options=all('[data-cinema-option]',$('answerEditor')).map(input=>input.value.trim());
  const urlOk=isUrl(source)&&(!illustration||isUrl(illustration))&&(!clip||(QwizStage.rutubeSegment(clip)||isUrl(clip)&&/\.(mp4|webm)(?:[?#]|$)/i.test(clip)));
  if(!isCinemaTopic(topic)||!urlOk||options.length!==4||options.some(x=>!x)||new Set(options.map(x=>x.toLocaleLowerCase('ru-RU'))).size!==4){
   msg('questionSaveMessage','Выберите кинотему, заполните четыре разных ответа и проверьте защищённые ссылки.',true);return;
  }
  const previous=state.questions.find(q=>q.id===state.editingQuestion)?.solution;
  const sourceUrls=previous?.source_urls?.[0]===source?previous.source_urls:[source];
  const unchangedImage=!clip&&illustration&&previous?.illustration_url===illustration;
  const media=unchangedImage&&previous.cinema_media?{cinema_media:previous.cinema_media,cinema_year:previous.cinema_year}:{};
  const safeClip=QwizStage.rutubeSegment(clip)?.url||clip;
  const solution={correct,cinema:true,source_urls:sourceUrls,...media,...(clip?{media_url:safeClip}:{}),...(illustration?{illustration_url:illustration}:{})};
  disable('questionSubmit',true);
  try{await studio('question_save',{id:state.editingQuestion||undefined,kind:clip?'video':'single',topic_id:topic,
   prompt:$('editPrompt').value.trim(),options,solution,difficulty:Number($('editDifficulty').value),
   explanation:$('editExplanation').value.trim()});$('questionDialog').close();await loadQuestions()}
  catch(error){msg('questionSaveMessage',error.message,true)}finally{disable('questionSubmit',false)}
  return;
 }
 if(!flagModes.some(([id,,ready])=>id===mode&&ready)){msg('questionSaveMessage','Эта механика ещё не подключена к игровому движку.',true);return}
 if(['similar','assemble','multiple','memory','geo','history'].includes(mode)){
  let options,solution={flag_mode:mode},kind='flag';
  const sources=state.questions.find(q=>q.id===state.editingQuestion)?.solution?.source_urls;
  if(sources)solution.source_urls=sources;
  if(mode==='assemble'){
   options=all('[data-assembly-name]',$('answerEditor')).map(x=>x.value.trim());
   const colors=all('[data-assembly-color]',$('answerEditor')).map(x=>x.value);
   if(options.some(x=>!x)||new Set(options.map(x=>x.toLowerCase())).size!==3||new Set(colors).size!==3){msg('questionSaveMessage','Нужны три разных названия и цвета полос.',true);return}
   kind='order';solution.flag_assembly={orientation:$('assemblyOrientation').value,colors:Object.fromEntries(options.map((x,i)=>[x,colors[i]]))};
  }else{
   const pictures=['similar','multiple','geo'].includes(mode);
   options=pictures?all('[data-new-image]',$('answerEditor')).map(x=>({image_url:x.value.trim()})):all('[data-new-text]',$('answerEditor')).map(x=>x.value.trim());
   const labels=pictures?all('[data-new-label]',$('answerEditor')).map(x=>x.value.trim()):options;
   if(labels.some(x=>!x)||new Set(labels.map(x=>x.toLowerCase())).size!==4||pictures&&(options.some(x=>!isUrl(x.image_url))||new Set(options.map(x=>x.image_url)).size!==4)){msg('questionSaveMessage','Нужны четыре разных заполненных варианта и корректные защищённые ссылки.',true);return}
   if(pictures)solution.option_labels=labels;
   if(mode==='multiple'){
    kind='multi';solution.correct_indices=all('[data-new-correct]',$('answerEditor')).filter(x=>x.checked).map(x=>Number(x.dataset.newCorrect));
    if(solution.correct_indices.length<2||solution.correct_indices.length>3){msg('questionSaveMessage','Отметьте два или три правильных варианта.',true);return}
   }else solution.correct=Number($('correctAnswer').value);
   if(['memory','geo'].includes(mode)){
    solution.media_url=$('newMediaUrl').value.trim();if(!isUrl(solution.media_url)){msg('questionSaveMessage','Укажите защищённую ссылку на изображение флага.',true);return}
   }
   if(mode==='memory')solution.flag_memory={seconds:Number($('memorySeconds').value)};
   if(mode==='history'){
    solution.source_urls=[$('historySource').value.trim()];if(!isUrl(solution.source_urls[0])){msg('questionSaveMessage','Укажите ссылку на первичный источник.',true);return}
   }
  }
  const illustration=$('editIllustration').value.trim();
  if(illustration&&mode!=='memory'){if(!isUrl(illustration)){msg('questionSaveMessage','Для иллюстрации нужна защищённая ссылка.',true);return}solution.illustration_url=illustration}
  disable('questionSubmit',true);
  try{await saveFlagQuestion({id:state.editingQuestion||undefined,kind,topic_id:$('editTopic').value||null,prompt:$('editPrompt').value.trim(),options,solution,difficulty:Number($('editDifficulty').value),explanation:$('editExplanation').value.trim()});$('questionDialog').close();await loadQuestions()}
  catch(error){msg('questionSaveMessage',error.message,true)}finally{disable('questionSubmit',false)}return;
 }
 const options=mode==='errors'?Array.from({length:4},(_,i)=>({
  image_url:$('answerEditor').querySelector('[data-error-image="'+i+'"]')?.value.trim()||'',
  label:$('answerEditor').querySelector('[data-error-label="'+i+'"]')?.value.trim()||''
 })):mode==='colors'?Array.from({length:4},(_,i)=>({
  orientation:$('colorOrientation').value,
  stripes:all('[data-stripe]',$('answerEditor')).filter(input=>input.dataset.stripe.startsWith(i+':')).map(input=>input.value)
 })):mode==='picker'?all('[data-flag-image]',$('answerEditor')).map(input=>({image_url:input.value.trim()})):
  all('[data-option]',$('answerEditor')).map(input=>input.value.trim());
 const labels=mode==='errors'?options.map(o=>o.label):mode==='colors'?all('[data-color-label]',$('answerEditor')).map(input=>input.value.trim()):
  mode==='picker'?all('[data-flag-label]',$('answerEditor')).map(input=>input.value.trim()):options;
 if(options.length!==4||labels.some(v=>!v)||new Set(labels.map(x=>x.toLocaleLowerCase('ru-RU'))).size!==4){
  msg('questionSaveMessage','Нужно четыре разных и заполненных варианта.',true);return
 }
 if(['picker','errors'].includes(mode)&&(options.some(x=>!isUrl(x.image_url))||new Set(options.map(x=>x.image_url)).size!==4)){
  msg('questionSaveMessage','Для каждого варианта нужна своя корректная защищённая ссылка на флаг.',true);return
 }
 const solution={correct:Number($('correctAnswer').value),flag_mode:mode};
 if(mode==='errors')solution.error_kind='mislabeled';
 if(mode==='picker'||mode==='colors')solution.option_labels=labels;
 const mediaUrl=$('questionMediaUrl')?.value.trim()||'';
 if(['country','symbols','fragments'].includes(mode)){
  if(!isUrl(mediaUrl)){msg('questionSaveMessage','Укажите защищённую ссылку на изображение флага.',true);return}
  solution.media_url=mediaUrl;
  if(mode!=='country'){
   const type=mode==='symbols'?'symbol':$('visualType').value;
   const visual={type,x:Number($('visualX').value),y:Number($('visualY').value),zoom:Number($('visualZoom').value)};
   if(mode==='fragments')visual.pixels=Number($('visualPixels').value);
   if(!['symbol','crop','pixel'].includes(type)||visual.x<10||visual.x>90||visual.y<10||visual.y>90||visual.zoom<1.5||visual.zoom>4||!Number.isFinite(visual.zoom)||visual.pixels!==undefined&&(visual.pixels<14||visual.pixels>48)){
    msg('questionSaveMessage','Некорректные настройки скрытого флага.',true);return;
   }
   solution.flag_visual=visual;
  }
 }
 const illustration=$('editIllustration').value.trim();
 if(illustration){if(!isUrl(illustration)){msg('questionSaveMessage','Для иллюстрации нужна защищённая ссылка.',true);return}solution.illustration_url=illustration}
 disable('questionSubmit',true);
 try{
  await saveFlagQuestion({id:state.editingQuestion||undefined,kind:'flag',
   topic_id:$('editTopic').value||null,prompt:$('editPrompt').value.trim(),
   options,solution,difficulty:Number($('editDifficulty').value),
   explanation:$('editExplanation').value.trim()});
  $('questionDialog').close();await loadQuestions();
 }catch(e){msg('questionSaveMessage',e.message,true)}
 finally{disable('questionSubmit',false)}
}
function topicIdByName(name){return state.topics.find(t=>t.name===name)?.id||null}
function cardMechanicTopic(card){
 if(card.type!=='round')return null;
 const settings=card.settings||{};
 if(settings.arcade_mode==='russia_map')return topicIdByName('География России');
 if(settings.arcade_mode)return null;
 const flags=Array.isArray(settings.flag_modes)&&settings.flag_modes.length>0;
 const geography=Array.isArray(settings.geo_modes)&&settings.geo_modes.length>0;
 if(flags===geography)return null; // No modes or incompatible legacy modes: do not guess.
 return topicIdByName(flags?'Флаги мира':'География России');
}
function synchronizeCardTopic(card,{defaultFlag=false}={}){
 if(card.type!=='round')return false;
 const mapMode=card.settings?.arcade_mode==='russia_map';
 const suggested=cardMechanicTopic(card);
 const next=mapMode?suggested:(!card.topic_id?(suggested||(defaultFlag?topicIdByName('Флаги мира'):null)):null);
 if(!next||next===card.topic_id)return false;
 card.topic_id=next;return true;
}
function commonSettings(){return state.commonSettings??={general:{},bonus:{}}}
function applyCommonToCard(c){
 const s=c.settings??={},g=commonSettings().general,b=commonSettings().bonus,m=s.arcade_mode;
 const playable=c.type==='round'||['tug','blitz','captain','sequence_memory','russia_map'].includes(m);
 for(const [k,v] of Object.entries(g)){
  if(playable&&['lead_seconds','stats_seconds','sound'].includes(k)||c.type==='round'&&['seconds','answer_seconds'].includes(k)||c.type==='round'&&!m&&k==='count')s[k]=v;
 }
 if(m==='russia_map'&&(Object.hasOwn(g,'seconds')||Object.hasOwn(g,'answer_seconds')))s.geo_seconds=(s.geo_count||15)*((s.seconds||30)+(s.answer_seconds||10));
 window.QwizBonusSettings?.applyCommon(c,b);
 return c;
}
function inheritGeneral(c){
 const g=commonSettings().general;
 for(const key of ['count','seconds','answer_seconds','lead_seconds','stats_seconds','sound']){
  if(Object.hasOwn(g,key))continue;
  const peers=state.cards.filter(x=>['lead_seconds','stats_seconds','sound'].includes(key)?x.type==='round'||!!x.settings?.arcade_mode:x.type==='round'&&!x.settings?.arcade_mode);
  const values=new Set(peers.map(x=>x.settings?.[key]??buildDefaults[key]));
  if(values.size===1&&(c.type==='round'||c.settings.arcade_mode&&['lead_seconds','stats_seconds','sound'].includes(key)))c.settings[key]=[...values][0];
 }
 return applyCommonToCard(c);
}
function card(type){
 const created={type,title:titles[type]||'Раунд',icon:icons[type]||'◫',topic_id:null,
  settings:{...buildDefaults,flag_modes:[],geo_modes:[]}};
 if(type==='round')synchronizeCardTopic(created,{defaultFlag:true});
 return created;
}
function ensureFinale(){state.cards=state.cards.filter((c,i)=>c.type!=='finale'||i===state.cards.length-1);
 if(!state.cards.some(c=>c.type==='finale'))state.cards.push(card('finale'))}
function updateBuildToolbar(){
 const dirty=!!state.cards.length&&buildSignature()!==state.savedBuildSignature;
 $('saveBuild').dataset.dirty=String(dirty);
}
function setCardPaletteOpen(open){
 $('gamesPalette').hidden=!open;
 $('openGamesPalette').setAttribute('aria-expanded',String(open));
}
function setBuilderView(editing){
 state.browsingBuilds=!editing;
 $('builderLibrary').hidden=editing;
 $('composer').hidden=!editing;
 $('resumeBuildDraft').hidden=!state.cards.length;
 if(!editing)setCardPaletteOpen(false);
}
function mayReplaceBuild(){
 return !state.cards.length||buildSignature()===state.savedBuildSignature||
  confirm('В текущей сборке есть несохранённые изменения. Открыть другую сборку без сохранения?');
}
function newBuild(){
 if($('saveBuild')?.disabled||!mayReplaceBuild())return;
 requestedBuildSerial++;
 state.buildId=null;state.buildDescription='';state.commonSettings={general:{},bonus:{}};state.savedBuildSignature=null;state.editorTab='rounds';state.selectedCard=null;
 state.cards=[card('intro'),card('round'),card('finale')];
 $('buildTitle').value='';
 setCardPaletteOpen(false);setBuilderView(true);buildSaveNotice();renderCards();$('buildTitle').focus();
}
function cardInsertIndex(){
 const index=state.cards.indexOf(state.selectedCard);
 return index<0?Math.max(0,state.cards.length-1):Math.min(index+1,state.cards.length-1);
}
function updateCardSelection(){
 const selected=state.cards.indexOf(state.selectedCard);
 for(const element of all('#roundCards .round-card')){
  const active=Number(element.dataset.index)===selected;
  element.classList.toggle('is-selected',active);
  element.setAttribute('aria-current',String(active));
  const title=gameTitle(state.cards[Number(element.dataset.index)])||'Карточка';
  element.setAttribute('aria-label',title+(active?
   '. Выбрана как позиция вставки. Дважды нажмите для настройки.':
   '. Выбрать позицию вставки; двойное нажатие — настройки.'));
 }
 const hint=$('insertAfterHint');
 if(hint)hint.textContent=selected<0||selected===state.cards.length-1?'Добавление перед финалом':
  'Добавление после «'+gameTitle(state.cards[selected])+'»';
}
function selectCard(index){state.selectedCard=state.cards[index]||null;updateCardSelection()}
function appendCard(type='round',arcadeMode=null){
 if(arcadeMode==='rocket')return null;
 if(state.cards.length>=60){msg('buildMessage','Не больше 60 карточек.',true);return null}
 const added=card(type);
 if(arcadeMode&&arcadeGames[arcadeMode]){const meta=arcadeGames[arcadeMode];added.title=meta.title;added.icon=meta.icon;added.settings.arcade_mode=arcadeMode;added.settings.arcade_seconds=meta.seconds;if(arcadeMode==='sequence_memory'){added.settings.secret_challenge=0;added.settings.bonus_lead=0;added.settings.bonus_min_points=3;added.settings.arcade_score_points=10;}}
 window.QwizBonusSettings.inherit(state.cards,added);
 inheritGeneral(added);
 state.cards.splice(cardInsertIndex(),0,added);
 state.selectedCard=added;
 renderCards();
 return added;
}
function cardDesc(c){const settings=c.settings||{};
 if(settings.arcade_mode==='blitz')return '10 с правил · '+(settings.arcade_seconds||60)+' с ставок · 8 позиций · пропуск одного раунда';
 if(settings.arcade_mode==='noise')return (settings.noise_mode==='devices'?'Среднее по игрокам':'В аудитории')+' · '+(settings.arcade_seconds||20)+' сек. замера';
 if(settings.arcade_mode==='russia_map')return 'География России · карта · '+(settings.geo_count||15)+' случайных субъектов каждому игроку · '+window.QwizBonusSettings.duration(c)+' сек. · '+(settings.seconds||30)+' сек. на вопрос · '+(settings.answer_seconds||10)+' сек. на ответ';
  if(settings.arcade_mode==='sequence_memory')return 'Последовательность символов · '+(settings.secret_challenge?'испытание №'+settings.secret_challenge:'случайное из 30')+' · все игроки · средний балл команды';
  if(arcadeGames[settings.arcade_mode])return 'Командная мини-игра · '+window.QwizBonusSettings.duration(c)+' секунд · командное голосование за усиления';
 if(c.type==='round'){const geography=state.topics.some(t=>t.id===c.topic_id&&t.name==='География России');const selected=geography?(settings.geo_modes||[]).map(m=>({capital:'Административный центр',district:'Федеральный округ'}[m]||m)):(settings.flag_modes||[]).map(titleKind);return (c.topic_id?nameTopic(c.topic_id):'Тема не выбрана')+' · '+(selected.length?selected.join(', '):'Выберите механики перед запуском')+' · '+(settings.count||5)+' вопр. · '+(settings.seconds||30)+' сек. · ответ '+(settings.answer_seconds||10)+' сек.';}
 if(c.type==='intro')return 'Анимированная заставка перед первым раундом';
 if(c.type==='break')return 'Музыкальная пауза между раундами';
 if(['team_stats','player_stats'].includes(c.type))return 'Устаревшая карточка статистики · удалите её из сборки';
 if(['bonus','duel'].includes(c.type))return 'Механика не выбрана · настройте карточку перед запуском';
 if(c.type==='finale')return 'Итог всей игры: результаты команд и каждого игрока · автоматически';
 return 'Дополнительная активность · настройки в карточке'}
function renderCards(){state.cards=state.cards.filter(c=>c.settings?.arcade_mode!=='rocket');ensureFinale();if(!state.cards.includes(state.selectedCard))state.selectedCard=null;$('roundCards').innerHTML=state.cards.map((c,i)=>{
 const final=c.type==='finale',emblem=final?'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M15 7h18v13c0 13-18 13-18 0V7ZM15 11H7v6c0 7 8 10 12 8M33 11h8v6c0 7-8 10-12 8M24 30v10M16 41h16" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>':c.type==='round'&&!c.settings?.arcade_mode&&c.topic_id?QwizStage.roundTopicCover(gameTitle(c)):cardIconSvg(c.type,arcadeGames[c.settings?.arcade_mode]?.icon||(c.settings?.arcade_mode==='russia_map'?'map':c.icon));
 const title=esc(gameTitle(c)),desc=esc(cardDesc(c)),mode=c.settings?.arcade_mode;
 const shortDesc=final?'Итоги команд и игроков':c.type==='intro'?'Заставка перед первым раундом':mode==='russia_map'?
  esc((c.settings.geo_count||15)+' субъектов · '+(c.settings.seconds||30)+' с на выбор · '+(c.settings.answer_seconds||10)+' с на ответ'):
  mode==='sequence_memory'?esc(c.settings.secret_challenge?'Задание №'+c.settings.secret_challenge+' · средний балл команды':'Случайное задание · средний балл команды'):
  mode&&arcadeGames[mode]?
  esc(window.QwizBonusSettings.duration(c)+' с · голосование за эффект'):desc;
 const editLabel=final?'Настроить финал':c.type==='intro'?'Настроить вступление':mode||c.type==='bonus'||c.type==='duel'?'Настроить игру':c.type==='round'?'Настроить раунд':'Настроить карточку';
 return '<article class="round-card'+(c===state.selectedCard?' is-selected':'')+'" data-index="'+i+'" data-type="'+esc(c.type)+'" data-mechanic="'+esc(c.settings?.arcade_mode||'')+'" tabindex="0" role="group" aria-current="'+(c===state.selectedCard?'true':'false')+'" aria-label="'+title+'. Выбрать позицию вставки; двойное нажатие — настройки" draggable="'+!final+'">'+
 '<div class="round-card-heading"><span class="round-icon" aria-hidden="true">'+emblem+'</span><h3 title="'+title+'">'+title+'</h3><span class="small-help" aria-label="Карточка '+(i+1)+'">'+(i+1).toString().padStart(2,'0')+'</span></div>'+
 '<p class="round-sub" title="'+desc+'">'+shortDesc+'</p>'+
 '<div class="round-actions">'+
 (!final?'<button type="button" data-move="'+i+':-1" aria-label="Раньше" title="Раньше" '+(i===0?'disabled':'')+'>'+moveIconLeft+'</button><button type="button" data-move="'+i+':1" aria-label="Позже" title="Позже" '+(i>=state.cards.length-2?'disabled':'')+'>'+moveIconRight+'</button>':'')+
 '<button type="button" class="round-edit" data-edit-card="'+i+'" title="'+editLabel+'" aria-label="'+editLabel+'">'+settingsCardSvg+'</button>'+
 '<button type="button" class="card-play round-play" data-play-card="'+i+'" title="Предпросмотр" aria-label="Проверить карточку '+title+' в тестовом режиме">'+playCardSvg+'</button>'+
 (final?'':'<button type="button" class="card-copy round-copy" data-duplicate-card="'+i+'" title="Дублировать" aria-label="Дублировать карточку '+title+'">'+copySvg+'</button>'+
 '<button type="button" class="card-trash round-trash" data-delete-card="'+i+'" title="Удалить" aria-label="Удалить карточку '+title+'">'+trashSvg+'</button>')+
 '</div></article>'; }).join('');updateCardSelection();setBuildEditorTab(state.editorTab||'rounds');}

// This preview never creates a room or modifies a score. Draw one server sample per open.
const sandboxQuestionReads=new Map();
async function loadSandboxQuestions(card,active=()=>true){
 if(!card.topic_id)throw Error('Сначала выберите тему в настройках карточки.');
 if(!active())return [];
 const settings=card.settings||{},topic=state.topics.find(t=>t.id===card.topic_id)?.name||'';
 const modes=topic==='Флаги мира'?settings.flag_modes:topic==='География России'?settings.geo_modes:[];
 const params={p_topic:card.topic_id,p_modes:Array.isArray(modes)?[...new Set(modes.filter(Boolean))].sort():[],
  p_cinema:isCinemaName(topic)?settings.cinema_mode||'':'',
  p_count:Math.min(100,Math.max(1,Math.trunc(Number(settings.count)||5)))};
 const key=JSON.stringify([state.accountId,params]);
 let pending=sandboxQuestionReads.get(key);
 if(!pending){
  pending=rpc('qwiz_preview_round_sample',params).finally(()=>sandboxQuestionReads.delete(key));
  sandboxQuestionReads.set(key,pending);
 }
 const result=await pending;
 return active()?(result?.items||[]):[];
}
function previewEntry(c){
 const topic=state.topics.find(t=>t.id===c.topic_id)?.name||'';
 return {card:{...c,title:gameTitle(c)},topic,loadQuestions:loadSandboxQuestions,
  loadMap:()=>window.QwizGeo.loadMap(),loadCatalog:()=>rpc('qwiz_geo_catalog')};
}
function playCardPreview(index){
 const sequence=state.cards.map(previewEntry);
 if(sequence[index])void window.QwizCardSandbox?.open({...sequence[index],sequence,sequenceIndex:index});
}
function duplicateCard(index){
 const original=state.cards[index];
 if(!original||original.type==='finale')return;
 if(state.cards.length>=60){
  msg('buildMessage','Достигнут лимит 60 карточек. Удалите ненужную карточку, чтобы создать копию.',true);
  return;
 }
 // Deep copy of the saved card format: nested geography / arcade settings
 // and all mode arrays must remain independent from the original.
 const clone=JSON.parse(JSON.stringify(original));
 delete clone.id; // A duplicate must not retain the original database card identity.
 clone.title=gameTitle(original); // Duplicate without appending 'копия' or a counter.
 applyCommonToCard(clone);
 state.cards.splice(index+1,0,clone);
 renderCards();
 msg('buildMessage','Создана копия карточки «'+original.title+'» сразу после оригинала. Сохраните сборку, чтобы применить изменения.');
 const newCard=$('roundCards').querySelector('.round-card[data-index="'+(index+1)+'"]');
 newCard?.scrollIntoView({block:'nearest',behavior:motionPreference.matches?'auto':'smooth'});
 newCard?.focus({preventScroll:true});
}
function moveCard(i,j){if(j<0||j>=state.cards.length-1||i<0||i>=state.cards.length-1)return;
 const [item]=state.cards.splice(i,1);state.cards.splice(j,0,item);renderCards()}
function syncCardModePanels(){
 const card=state.cards[state.editingCard];if(!card)return;
 const mapMode=card.settings?.arcade_mode==='russia_map';
 const select=$('cardTopic');
 // Keep the explicit topic when the option list is reloaded. Otherwise the
 // chosen mechanics panel disappears and valid card edits silently fail.
 if(card.type==='round'&&!select.value&&card.topic_id&&state.topics.some(topic=>topic.id===card.topic_id)){
  select.value=card.topic_id;
 }
 if(mapMode){
  const geoId=topicIdByName('География России');
  if(geoId)select.value=geoId;
 }
 if(card.type==='round'&&!select.value&&!mapMode){
  const flags=all('#cardFlagModes [data-card-mode]:checked').length>0;
  const geography=all('#cardGeoQuestionModes [data-geo-question-mode]:checked').length>0;
  const inferred=flags===geography?null:topicIdByName(flags?'Флаги мира':'География России');
  if(inferred)select.value=inferred;
 }
 const topic=state.topics.find(t=>t.id===select.value);
 const geoQuestion=card.type==='round'&&!mapMode&&topic?.name==='География России';
 const flagQuestion=card.type==='round'&&!mapMode&&topic?.name==='Флаги мира';
 const cinemaQuestion=card.type==='round'&&!mapMode&&isCinemaName(topic?.name);
 const genericQuestion=card.type==='round'&&!mapMode&&!!topic&&!geoQuestion&&!flagQuestion&&!cinemaQuestion;
 $('cardCinemaModeWrap').hidden=!cinemaQuestion;
 $('cardFlagModes').hidden=!flagQuestion;
 $('cardGeoQuestionModes').hidden=!geoQuestion;
 $('cardGeoSettings').hidden=!mapMode;
 $('cardOtherTopicNote').hidden=!genericQuestion;
 $('cardModesDetails').querySelector('.card-modes-title').textContent=mapMode?'Механики карты России':geoQuestion?'Механики географии':flagQuestion?'Механики внутри темы':'Механики внутри темы';
 $('cardModesInfo').textContent=mapMode?'Карта России · режимы игрока':geoQuestion?'Вопросы о регионах':flagQuestion?'Флаги мира · выберите нужные':cinemaQuestion?'Кино и мультфильмы':genericQuestion?'Вопросы выбранной темы':'Выберите тему';
 select.disabled=mapMode;
 select.required=card.type==='round'&&!mapMode;
}
function editCard(i){state.editingCard=i;const c=state.cards[i],s=c.settings||{};
 $('cardTitle').value=gameTitle(c);$('cardTopic').value=c.topic_id||cardMechanicTopic(c)||'';$('cardIcon').value=c.icon||'▦';
 $('cardCount').value=s.count||5;$('cardSeconds').value=s.seconds||30;$('cardAnswerSeconds').value=s.answer_seconds||10;
 $('cardRoundSettings').hidden=c.type!=='round';$('cardFinalePreview').hidden=c.type!=='finale';
 const arcade=arcadeGames[s.arcade_mode];$('cardArcadeSettings').hidden=!arcade;
  const geo=s.arcade_mode==='russia_map';$('cardModesDetails').open=c.type==='round';
  if(geo)$('cardModesInfo').textContent='8 способов ответа · выберите нужные';
  if(geo){$('cardTopic').value=topicIdByName('География России')||'';
   $('cardGeoCount').value=s.geo_count||15;$('cardGeoSeconds').value=s.seconds||30;
   for(const item of all('#cardGeoModes input:not(:disabled)'))item.checked=Array.isArray(s.geo_modes)&&s.geo_modes.includes(item.value);}
 $('cardArcadeHelp').textContent=arcade?.help||'';
 const noise=s.arcade_mode==='noise';$('cardNoiseSettings').hidden=!noise;$('cardNoiseDuration').disabled=!noise;
 $('cardNoiseMode').value=s.noise_mode==='devices'?'devices':'hall';$('cardNoiseDuration').value=s.arcade_seconds||20;
  $('cardSecretCodeSettings').hidden=s.arcade_mode!=='sequence_memory';
  $('cardSecretChallenge').value=String(s.secret_challenge||0);
 $('cardCinemaMode').value=Object.hasOwn(cinemaModes,s.cinema_mode)?s.cinema_mode:'';
 $('cardTeamCap').value=s.team_cap||'';$('cardPlayerCap').value=s.player_cap||'';
 $('cardSound').value=noise?'none':s.sound||'fanfare';
 for(const [id,key] of [['cardCount','count'],['cardSeconds','seconds'],['cardAnswerSeconds','answer_seconds'],['cardSound','sound']]){$(id).disabled=Object.hasOwn(commonSettings().general,key);$(id).title=$(id).disabled?'Задано в общих настройках сборки':''}
 if(noise){$('cardSound').disabled=true;$('cardSound').title='Звук отключён на время замера';}
 $('cardSoundPreview').disabled=noise;
 const selected=Array.isArray(s.flag_modes)?s.flag_modes:[];
 for(const el of all('#cardGeoQuestionModes [data-geo-question-mode]'))el.checked=Array.isArray(s.geo_modes)&&s.geo_modes.includes(el.value);
 $('cardFlagModes').innerHTML=flagModes.map(([id,name,ready])=>'<label class="check-row flag-mode-item '+(!ready?'unavailable':'')+'"><input type="checkbox" data-card-mode="'+esc(id)+'" '+(selected.includes(id)&&ready?'checked ':'')+(ready?'':'disabled ')+'><span>'+esc(name)+(ready?'':' · скоро')+'</span></label>').join('');
 syncCardModePanels();
 $('cardModesDetails').open=c.type==='round';
 $('cardDialog').showModal()}
$('cardTopic').addEventListener('change',()=>{
 $('cardTopic').setCustomValidity('');
 syncCardModePanels();
});
$('cardFlagModes').addEventListener('change',event=>{
 if(event.target.matches('[data-card-mode]')&&event.target.checked&&!$('cardTopic').value){
  $('cardTopic').value=topicIdByName('Флаги мира')||'';
 }
 syncCardModePanels();
});
$('cardGeoQuestionModes').addEventListener('change',event=>{
 if(event.target.matches('[data-geo-question-mode]')&&event.target.checked&&!$('cardTopic').value){
  $('cardTopic').value=topicIdByName('География России')||'';
 }
 syncCardModePanels();
});
function saveCard(event){
 event.preventDefault();
 const c=state.cards[state.editingCard],s=c.settings||{};
 const mapMode=s.arcade_mode==='russia_map';
 const selected=all('[data-card-mode]:checked',$('cardFlagModes')).map(x=>x.dataset.cardMode);
 const geoSelected=all('#cardGeoQuestionModes [data-geo-question-mode]:checked').map(x=>x.value);
 const mapModes=all('#cardGeoModes input:checked:not(:disabled)').map(x=>x.value);
 const topicId=mapMode?topicIdByName('География России'):$('cardTopic').value;
 const topic=state.topics.find(t=>t.id===topicId);
 const ordinaryGeo=c.type==='round'&&!mapMode&&topic?.name==='География России';
 const flagQuestion=c.type==='round'&&!mapMode&&topic?.name==='Флаги мира';
 if(c.type==='round'&&!topic){
  $('cardTopic').disabled=false;
  $('cardTopic').setCustomValidity('Выберите тему, соответствующую механикам');
  $('cardTopic').reportValidity();
  return;
 }
 if(mapMode&&!mapModes.length){
  $('cardModesDetails').open=true;
  msg('buildMessage','Выберите хотя бы одну механику карты России.',true);
  return;
 }
 if(ordinaryGeo&&!geoSelected.length){
  const first=$('cardGeoQuestionModes').querySelector('input:not(:disabled)');
  first?.setCustomValidity('Выберите административный центр и/или федеральный округ');
  first?.reportValidity();
  first?.addEventListener('change',()=>first.setCustomValidity(''),{once:true});
  return;
 }
 if(flagQuestion&&!selected.length){
  const first=$('cardFlagModes').querySelector('[data-card-mode]:not(:disabled)');
  first?.setCustomValidity('Выберите хотя бы одну доступную механику');
  first?.reportValidity();
  first?.addEventListener('change',()=>first.setCustomValidity(''),{once:true});
  return;
 }
 // Only currently relevant selections reach the server. Hidden, leftover
 // checkboxes must never activate a mechanic from another topic.
 const nextSettings={...s,count:Number($('cardCount').value),seconds:Number($('cardSeconds').value),
  answer_seconds:Number($('cardAnswerSeconds').value),order:'random',offset:0,
  team_cap:$('cardTeamCap').value?Number($('cardTeamCap').value):null,
  player_cap:$('cardPlayerCap').value?Number($('cardPlayerCap').value):null,
  sound:$('cardSound').value,lead_seconds:s.lead_seconds??buildDefaults.lead_seconds,
  stats_seconds:s.stats_seconds??buildDefaults.stats_seconds,
  bonus_percent:s.bonus_percent??buildDefaults.bonus_percent,
  bonus_lead:s.bonus_lead??buildDefaults.bonus_lead,
  cinema_mode:c.type==='round'&&isCinemaName(topic?.name)?$('cardCinemaMode').value:undefined,
  flag_modes:flagQuestion?selected:[],
  geo_modes:mapMode?mapModes:(ordinaryGeo?geoSelected:[])};
 if(s.arcade_mode==='noise'){nextSettings.noise_mode=$('cardNoiseMode').value;nextSettings.arcade_seconds=Math.max(5,Math.min(120,Number($('cardNoiseDuration').value)||20));if(nextSettings.arcade_seconds!==Number(s.arcade_seconds||20))nextSettings.arcade_seconds_override=true;nextSettings.sound='none';}
 if(s.arcade_mode==='sequence_memory')nextSettings.secret_challenge=Math.max(0,Math.min(30,Number($('cardSecretChallenge').value)||0));
 if(mapMode){
  nextSettings.geo_count=Math.max(1,Math.min(89,Number($('cardGeoCount').value)||15));
  nextSettings.seconds=Math.max(1,Math.min(120,Number($('cardSeconds').value)||30));
  nextSettings.answer_seconds=Math.max(1,Math.min(30,Number($('cardAnswerSeconds').value)||10));
  nextSettings.geo_seconds=nextSettings.geo_count*(nextSettings.seconds+nextSettings.answer_seconds);
 }
 c.title=cleanCardTitle($('cardTitle').value.trim())||titles[c.type]||'Карточка';
 c.topic_id=c.type==='round'?topicId:(c.topic_id||null);
 c.icon=$('cardIcon').value||icons[c.type]||'▦';
 c.settings=nextSettings;applyCommonToCard(c);
 $('cardTopic').setCustomValidity('');
 $('cardDialog').close();renderCards();
}
const generalNumberFields=[
 ['generalSeconds','seconds',10,120],['generalAnswerSeconds','answer_seconds',5,30],
 ['generalLeadSeconds','lead_seconds',1,5],['generalStatsSeconds','stats_seconds',5,10],['generalCount','count',1,100]
];
function generalSettings(){
 const rounds=state.cards.filter(c=>c.type==='round');
 const games=state.cards.filter(c=>c.type!=='round'&&c.settings?.arcade_mode!=='noise'&&arcadeGames[c.settings?.arcade_mode]);
 const fill=(id,key,cards=rounds)=>{
  const control=$(id),values=new Set(cards.map(c=>String(c.settings?.[key]??buildDefaults[key])));
  control.value=Object.hasOwn(commonSettings().general,key)?commonSettings().general[key]:values.size>1?'':values.size===1?[...values][0]:buildDefaults[key];
  const mixed=values.size>1;
  if(control instanceof HTMLSelectElement)control.options[0].textContent=mixed?'Разные значения':'Не менять';
  else control.placeholder=mixed?'Разные значения':'';
  control.dataset.initial=control.value;
 };
 for(const [id,key] of generalNumberFields)fill(id,key,['lead_seconds','stats_seconds'].includes(key)?rounds.concat(games):rounds);
 fill('generalSound','sound',rounds.concat(games));
 $('generalRoundCount').textContent=rounds.length;
 $('generalSettingsNotice').textContent='';
}
function saveGeneralSettings(event){
 event.preventDefault();
 const timing={};
 for(const [id,key,min,max] of generalNumberFields){
  const input=$(id),n=Number(input.value);
  if(input.validity.badInput||input.value!==''&&(!Number.isInteger(n)||n<min||n>max)){input.reportValidity();return}
  if(input.value!=='')timing[key]=n;
 }
 const sound=$('generalSound');
 if(sound.value)timing.sound=sound.value;
 if(!Object.keys(timing).length){$('generalSettingsNotice').textContent='Нет изменений для применения.';return}
 Object.assign(commonSettings().general,timing);
 state.cards.forEach(applyCommonToCard);
 renderCards();$('generalSettingsNotice').textContent='Применено. Для новых комнат сохраните сборку.';
 buildSaveNotice('Настройки применены в редакторе. Сохраните сборку, чтобы использовать их в игре.');QwizStage.audio.play('accept');
}
function openGeneralBonusRules(){
 setBuildEditorTab('bonuses');
 $('buildBonuses').scrollIntoView({block:'nearest'});
}
function setBuildEditorTab(tab){
 state.editorTab=tab;
 if(tab!=='rounds')setCardPaletteOpen(false);
 $('buildRoundCount').textContent=state.cards.length;
 $('cardPalette').querySelector('[data-card="intro"]').hidden=state.cards.some(c=>c.type==='intro');
 updateBuildToolbar();
 for(const button of all('[data-build-tab]')){
  const active=button.dataset.buildTab===tab;
  button.setAttribute('aria-pressed',String(active));
  $(button.getAttribute('aria-controls')).hidden=!active;
 }
 if(tab==='bonuses')window.QwizBonusSettings.render(state.cards,esc,gameTitle);
 if(tab==='check'){generalSettings();renderBuildCheck()}
}
function buildSignature(){
 return JSON.stringify([$('buildTitle').value.trim(),commonSettings(),state.cards.map(({type,title,icon,topic_id,settings})=>({type,title,icon,topic_id:topic_id||null,settings}))]);
}
function buildCheckRows(){
 return state.cards.map(c=>{
  const row=describeLaunchCard(c), bonus=window.QwizBonusSettings.issues(c);
  return bonus.length?{...row,invalid:true,bonus:true,description:'Исправьте условия: '+bonus.join('; ')}:row;
 });
}
function renderBuildCheck(){
 const plan=buildCheckRows(),invalid=plan.filter(row=>row.invalid).length;
 const playable=state.cards.some(validBuildActivity), named=$('buildTitle').value.trim().length>=2;
 const saved=state.buildId&&buildSignature()===state.savedBuildSignature;
 const notes=[];
 if(!named)notes.push('Укажите название сборки.');
 if(!playable)notes.push('Добавьте раунд вопросов или мини-игру.');
 if(invalid)notes.push('Проверьте отмеченные карточки: '+invalid+'.');
 if(!saved)notes.push('Сохраните сборку перед созданием комнаты.');
 const status=$('buildCheckStatus');
 status.textContent=notes.join(' ')||'Сборка сохранена. Можно создать комнату.';
 status.dataset.ready=String(!notes.length);
 $('buildCheckBadge').textContent=invalid?'Нужно проверить: '+invalid:saved&&playable?'Готово':'';
 $('buildCheckCards').innerHTML=launchPlanMarkup(plan,true);
 $('buildTry').disabled=!plan.length;
 $('buildGoLaunch').disabled=!saved||!playable||!!invalid||!named;
}
function goFromBuildToLaunch(){
 if($('buildGoLaunch').disabled)return;
 if(!$('liveConsole').hidden)showRoomDirectory();
 const select=$('launchBuild');
 if(!Array.from(select.options).some(item=>item.value===String(state.buildId))){
  select.add(createOption(String(state.buildId),$('buildTitle').value.trim()));
 }
 select.value=state.buildId;
 ++launchPlanRequest;
 $('launchPlan').hidden=false;
 $('launchPlanCards').innerHTML=launchPlanMarkup(buildCheckRows());
 $('launchPlanNotice').textContent='Проверьте название комнаты и создайте её, когда будете готовы.';
 void section('rooms');
 $('launchButton').focus();
}
function startBuildPreview(){
 const entries=state.cards.map(previewEntry);
 if(entries.length)void window.QwizCardSandbox?.open({...entries[0],sequence:entries,sequenceIndex:0});
}
let copyingSavedBuild=null;
function renderBuilds(){$('savedBuilds').innerHTML=state.builds.length?state.builds.map(b=>
 '<div class="saved-build-wrap"><button type="button" class="saved-build" data-load-build="'+esc(b.id)+'" title="'+esc(b.title)+'"><strong>'+esc(QwizStage.capitalize(b.title))+'</strong><span>Редактировать →</span></button>'+
 '<div class="saved-build-actions"><button type="button" class="card-copy" data-copy-build="'+esc(b.id)+'" '+(copyingSavedBuild?'disabled':'')+' title="Дублировать сборку" aria-label="Дублировать сборку '+esc(b.title)+'">'+copySvg+'</button>'+
 '<button type="button" class="card-trash" data-delete-build="'+esc(b.id)+'" title="Удалить сборку" aria-label="Удалить сборку '+esc(b.title)+'">'+trashSvg+'</button></div></div>').join(''):'<div class="empty">Сборок пока нет. Создайте первую.</div>'}
function copiedBuildTitle(base){
 const used=new Set(state.builds.map(b=>b.title.toLocaleLowerCase('ru')));
 for(let n=1;;n++){
  const suffix=n===1?' (копия)':' (копия '+n+')';
  const title=[...base.trim()].slice(0,140-suffix.length).join('').trimEnd()+suffix;
  if(!used.has(title.toLocaleLowerCase('ru')))return title;
 }
}
async function copySavedBuild(button){
 const id=button.dataset.copyBuild;
 if(copyingSavedBuild||!state.builds.some(b=>b.id===id))return;
 const account=state.accountId;
 copyingSavedBuild=id;
 $('savedBuilds').querySelectorAll('[data-copy-build]').forEach(b=>{b.disabled=true;});
 button.setAttribute('aria-busy','true');
 msg('savedBuildNotice','');
 let copiedId=null;
 try{
  const {build,cards}=await (state.buildRequests?.get(id)||studio('build_get',{id}));
  if(state.accountId!==account)return;
  if(build?.id!==id||!Array.isArray(cards)||!cards.length)throw Error('Не удалось прочитать сохранённую сборку.');
  const title=copiedBuildTitle(build.title);
  // No original build or card ID is sent to the create branch of build_save.
  const result=await studio('build_save',{title,description:build.description||'',common_settings:build.common_settings||{},cards:cards.map(({type,title,icon,topic_id,settings})=>({type,title,icon,topic_id,settings}))});
  if(state.accountId!==account)return;
  if(!result?.id||result.id===id)throw Error('Сервер не подтвердил создание копии.');
  copiedId=result.id;
  rememberSavedSummary(copiedId,title,build.description||'');
  msg('savedBuildNotice','Копия сохранена: «'+title+'».');
 }catch(e){msg('savedBuildNotice',e?.message||'Не удалось создать копию сборки.',true)}
 finally{
  copyingSavedBuild=null;
  if(copiedId)renderBuilds();
  else{
   $('savedBuilds').querySelectorAll('[data-copy-build]').forEach(b=>{b.disabled=false;});
   button.removeAttribute('aria-busy');
  }
 }
}
function refreshBuildChoices(){
 updateSelectors();
 window.QwizTeamLab?.refreshBuilds();
}
function rememberSavedSummary(id,title,description){
 // The server has confirmed the write. Do not reload unrelated topics or the question library.
 const old=state.builds.find(b=>b.id===id);
 state.builds=[{...old,id,title,description,updated_at:new Date().toISOString()},...state.builds.filter(b=>b.id!==id)];
 refreshBuildChoices();
}
async function deleteBuild(id){
 const build=state.builds.find(b=>b.id===id);if(!build)return;
 if(!confirm('Удалить сборку «'+build.title+'»? Сыгранные комнаты и результаты сохранятся.'))return;
 try{
  await studio('build_delete',{id});
  forgetLastBuild(id);
  if(state.buildId===id){requestedBuildSerial++;state.buildId=null;state.cards=[];state.selectedCard=null;setBuilderView(false);savePosition()}
  state.builds=state.builds.filter(b=>b.id!==id);
  refreshBuildChoices();renderBuilds();
  msg('savedBuildNotice','Сборка удалена. История сыгранных комнат сохранена.');
 }catch(error){msg('savedBuildNotice',error.message,true)}
}
async function deleteRoom(id){
 const room=state.hostRooms?.find(x=>x.id===id);if(!room)return;
 if(!confirm('Безвозвратно удалить комнату «'+room.title+'»? Все ответы, результаты и история этой игры будут удалены. Сборка останется.'))return;
 try{
  const result=await rpc('qwiz_remove_room',{p_room:id});
  forgetHostRoom(room.code);
  if(state.roomCode===room.code){showRoomDirectory()}
  await loadRooms(true);
  msg('launchMessage','Комната и все её игровые данные удалены.');
 }catch(error){msg('launchMessage',error.message,true)}
}
let clearingFinishedArchive=false;
async function clearFinishedArchive(){
 if(clearingFinishedArchive)return;
 clearingFinishedArchive=true;
 const trigger=$('clearFinishedArchive');
 if(trigger){trigger.disabled=true;trigger.setAttribute('aria-busy','true')}
 try{
  // Preview from the server also includes completed rooms previously hidden
  // via qwiz_remove_room. Never rely only on the visible (limit 30) room list.
  const preview=await rpc('qwiz_clear_finished_rooms',{p_confirm:false});
  const count=Number(preview?.count)||0;
  if(count===0){
   await loadRooms();
   msg('launchMessage','Архив уже пуст.');
   return;
  }
  const noun=QwizStage.countLabel(count,{one:'завершённую игру',few:'завершённые игры',many:'завершённых игр',other:'завершённых игр'});
  const confirmed=window.confirm(
   'Очистить архив?\n\nБудут безвозвратно удалены '+noun+', включая скрытые ранее сессии, их ответы и результаты.\n\nДействующие игры, сборки и данные профиля останутся.\n\nОтменить удаление после подтверждения невозможно.'
  );
  if(!confirmed)return;
  const result=await rpc('qwiz_clear_finished_rooms',{p_confirm:true});
  const deleted=Number(result?.count)||0;
  for(const room of state.hostRooms||[])if(room.phase==='finished')forgetHostRoom(room.code);
  if(state.room?.phase==='finished'){
   forgetHostRoom(state.roomCode);
   showRoomDirectory();
  }
  await loadRooms(true);
  msg('launchMessage','Архив очищен: '+QwizStage.countLabel(deleted,{one:'игра удалена',few:'игры удалены',many:'игр удалено',other:'игр удалено'})+'.');
 }catch(error){
  msg('launchMessage',error.message||'Не удалось очистить архив.',true);
 }finally{
  clearingFinishedArchive=false;
  const button=$('clearFinishedArchive');
  if(button){button.disabled=button.dataset.archiveEmpty==='true';button.removeAttribute('aria-busy')}
 }
}
async function loadBuild(id){
 if(!id||$('saveBuild')?.disabled)return false;
 const serial=++requestedBuildSerial,loads=state.buildRequests??=new Map();
 let request=loads.get(id);
 try{
  if(!request){
   const response=studio('build_get',{id});let timeout;
   request=Promise.race([response,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Сборка не загрузилась. Попробуйте ещё раз.')),12000)})]).finally(()=>clearTimeout(timeout));
   loads.set(id,request);
  }
  const r=await request;
  // Slow responses may not replace a more recently opened game or new draft.
  if(serial!==requestedBuildSerial)return false;
  if(!r?.build?.id||!Array.isArray(r.cards))throw Error('Сервер не вернул содержание сохранённой игры.');
  if($('saveBuild')?.disabled)return false;
  state.buildId=r.build.id;
  state.buildDescription=r.build.description||'';
 state.commonSettings={general:r.build.common_settings?.general||{},bonus:r.build.common_settings?.bonus||{}};
  $('buildTitle').value=r.build.title;
  state.selectedCard=null;
  state.cards=r.cards.filter(c=>!['team_stats','player_stats'].includes(c.type)&&c.settings?.arcade_mode!=='rocket')
   .map(c=>({...c,title:gameTitle(c)}));
  const normalizedSignature=state.cards.length===r.cards.length&&state.cards.at(-1)?.type==='finale'?buildSignature():null;
  const inferred=state.cards.filter(c=>synchronizeCardTopic(c)).length;
  state.savedBuildSignature=inferred?null:normalizedSignature;
  ensureFinale();
  setCardPaletteOpen(false);setBuilderView(true);buildSaveNotice();
  rememberLastBuild(state.buildId);
  renderCards();renderBuilds();section('builder');savePosition();
  if(inferred)msg('buildMessage','Темы '+inferred+' карточек восстановлены по выбранным механикам. Сохраните сборку, чтобы применить изменения.');
  return true;
 }catch(e){if(serial===requestedBuildSerial)msg($('composer').hidden?'savedBuildNotice':'buildMessage',e.message,true);return false}
 finally{if(loads.get(id)===request)loads.delete(id);}
}
function validBuildActivity(card){
 if(card?.type==='round'&&card?.settings?.arcade_mode!=='russia_map')return true;
 if((card?.type==='round'||card?.type==='bonus'||card?.type==='duel')&&
  ['blitz','captain','tug','sequence_memory','russia_map','noise'].includes(card?.settings?.arcade_mode))return true;
 return false;
}
let buildSaveToastTimer;
function buildSaveToast(text='',persist=false){
 const toast=$('buildSaveToast');
 clearTimeout(buildSaveToastTimer);
 toast.textContent=text;
 if(text&&!persist)buildSaveToastTimer=setTimeout(()=>{toast.textContent=''},4000);
}
function buildSaveNotice(text='',isError=false){
 buildSaveToast();
 msg('buildMessage',text,isError);
 const el=$('buildSaveNotice');
 if(!el)return;
 el.textContent=text;el.hidden=!text;
 el.classList.toggle('error',!!isError);
 el.setAttribute('role',isError?'alert':'status');
}
async function saveBuild(){
 if($('saveBuild')?.disabled)return;
 disable('saveBuild',true);
 $('composer').inert=true;
 buildSaveNotice();
 buildSaveToast('Сохранение сборки…',true);
 try{
  ensureFinale();
  if(!state.cards.some(validBuildActivity)){
   throw Error('Добавьте хотя бы одну настроенную игру или раунд вопросов.');
  }
  for(const c of state.cards){
   applyCommonToCard(c);
   const bonusErrors=window.QwizBonusSettings.issues(c);
   if(bonusErrors.length)throw Error('«'+gameTitle(c)+'»: '+bonusErrors.join('; '));
   // New cards must have an explicit rating reward in the room timeline.
   // This keeps old room snapshots unchanged, while newly compiled rooms use
   // the teacher's settings (including an intentional zero).
   if(['tug','blitz','captain','sequence_memory'].includes(c.settings?.arcade_mode)&&c.settings.arcade_score_points==null)
    c.settings.arcade_score_points=['blitz','sequence_memory'].includes(c.settings.arcade_mode)?10:15;
   if(c.type!=='round')continue;
   synchronizeCardTopic(c);
   const modes=c.settings||{},flags=Array.isArray(modes.flag_modes)&&modes.flag_modes.length>0;
   const geo=Array.isArray(modes.geo_modes)&&modes.geo_modes.length>0;
   const topic=state.topics.find(t=>t.id===c.topic_id);
   if((flags||geo)&&!topic)throw Error('В карточке «'+c.title+'» выбраны механики без темы. Откройте настройки.');
   if(modes.arcade_mode==='russia_map'&&topic?.name!=='География России')throw Error('Для карты России требуется тема «География России».');
   if(!modes.arcade_mode&&((flags&&topic?.name!=='Флаги мира')||(geo&&topic?.name!=='География России')))
    throw Error('Механики карточки «'+c.title+'» не соответствуют теме. Откройте настройки карточки.');
  }
  const title=$('buildTitle').value.trim();
  if(title.length<2)throw Error('Укажите название сборки (не менее 2 символов).');
  const result=await studio('build_save',{id:state.buildId||undefined,title,description:state.buildDescription||'',common_settings:commonSettings(),cards:state.cards});
  if(!result?.id)throw Error('Сервер не подтвердил сохранение. Повторите попытку.');
  state.buildId=result.id;
  rememberLastBuild(result.id);
  state.savedBuildSignature=buildSignature();
  rememberSavedSummary(result.id,title,state.buildDescription||'');
  renderBuilds();renderCards();
  savePosition();
  buildSaveNotice();
  buildSaveToast('Сборка сохранена');

 }catch(e){
  buildSaveNotice(e?.message||'Не удалось сохранить сборку.',true);
 }finally{$('composer').inert=false;disable('saveBuild',false);updateBuildToolbar()}
}
function roomRowMarkup(room){
 return '<article class="room-row"><div><div class="question-meta"><span class="chip">'+esc(QwizStage.phaseLabel(room.phase))+'</span><span class="chip lilac">'+esc(room.code)+'</span></div><h3>'+esc(QwizStage.capitalize(room.title))+'</h3><p>'+esc(QwizStage.countLabel(room.players,{one:'участник',few:'участника',many:'участников',other:'участника'}))+' · '+esc(QwizStage.countLabel(room.teams,{one:'команда',few:'команды',many:'команд',other:'команды'}))+'</p></div><div class="room-row-actions"><button class="primary-button" data-room="'+esc(room.code)+'">'+(room.phase==='finished'?'Итоги →':'Открыть →')+'</button><button type="button" class="card-trash" data-delete-room="'+esc(room.id)+'" title="Удалить комнату" aria-label="Удалить комнату '+esc(room.title)+'">'+trashSvg+'</button></div></article>';
}
function roomsListMarkup(rooms,archiveCount=null){
 const current=rooms.filter(room=>room.phase!=='finished');
 const history=rooms.filter(room=>room.phase==='finished');
 const countKnown=Number.isInteger(archiveCount)&&archiveCount>=0;
 const total=countKnown?archiveCount:history.length;
 const archiveEmpty=countKnown&&total===0;
 const archiveBusy=clearingFinishedArchive;
 const summary=history.length?history.map(roomRowMarkup).join(''):
  '<p class="empty rooms-history-empty">'+(total>0
   ?'Ранее скрытые завершённые игры по-прежнему находятся в архиве. Очистка удалит и их.'
   :'Завершённых игр в списке нет.')+'</p>';
 const remainder=countKnown&&total>history.length?
  '<p class="rooms-history-note">Показано '+history.length+' из '+total+'. Очистка удалит все завершённые игры, включая скрытые.</p>':'';
 return '<div class="active-rooms" aria-label="Текущие комнаты">'+
  (current.length?current.map(roomRowMarkup).join(''):'<p class="empty rooms-empty-active">Активных комнат пока нет. Выберите сборку и создайте новую игру.</p>')+
  '</div><div class="rooms-history-group"><details class="rooms-history"><summary><svg class="ui-icon rooms-archive-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1.5"/><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7M9 15h6M6 5h12"/></svg> Архив игр <span class="rooms-history-count">'+
  total+'</span></summary><div class="rooms-history-list">'+summary+remainder+
  '</div></details><button type="button" class="clear-archive-button" id="clearFinishedArchive" title="Безвозвратно удалить все завершённые игры" aria-label="Очистить архив завершённых игр" data-archive-empty="'+archiveEmpty+'" '+
  (archiveEmpty?'hidden disabled ':archiveBusy?'disabled ':'')+(archiveBusy?'aria-busy="true" ':'')+'>'+
  trashSvg+'<span>Очистить архив</span></button></div>';
}
let roomsLoadRevision=0, hostRoomListRead=null, hostDirectoryRead=null;
function readHostRoomList(fresh=false){
 if(!hostRoomListRead||fresh){
  const read=rpc('qwiz_host_rooms').then(rooms=>{
   const list=Array.isArray(rooms)?rooms:[];
   if(hostRoomListRead===read)state.hostRooms=list;
   return list;
  }).finally(()=>{if(hostRoomListRead===read)hostRoomListRead=null;});
  hostRoomListRead=read;
 }
 return hostRoomListRead;
}
function loadRooms(fresh=false){
 if(hostDirectoryRead&&!fresh)return hostDirectoryRead;
 const revision=++roomsLoadRevision;
 const read=(async()=>{
  try{
   // Share both in-flight reads, not just the capped room list. A known
   // mutation still requires a post-write snapshot even if a read is pending.
   const [roomResult,countResult]=await Promise.allSettled([
    readHostRoomList(fresh),
    rpc('qwiz_clear_finished_rooms',{p_confirm:false})
   ]);
   if(revision!==roomsLoadRevision)return;
   if(roomResult.status==='rejected')throw roomResult.reason;
   const list=Array.isArray(roomResult.value)?roomResult.value:[];
   const raw=countResult.status==='fulfilled'?countResult.value?.count:null;
   const archiveCount=raw!==null&&Number.isInteger(Number(raw))?Math.max(0,Number(raw)):null;
   state.hostRooms=list;state.roomsDirectoryLoaded=true;
   $('hostRoomList').innerHTML=roomsListMarkup(list,archiveCount);
  }catch(e){if(revision===roomsLoadRevision)msg('launchMessage',e.message,true)}
 })().finally(()=>{if(hostDirectoryRead===read)hostDirectoryRead=null;});
 hostDirectoryRead=read;
 return read;
}
// Preview the *entire* saved build, not just the currently edited card.
// In particular, map modes and normal Geography of Russia question modes
// are independent cards, so show them distinctly before creating a room.
const launchModeNames={
 country:'Страна по флагу',picker:'Выбор флага',colors:'Цвета',symbols:'Символы',
 fragments:'Фрагменты',errors:'Поиск ошибок',similar:'Похожие флаги',
 assemble:'Сборка флага',multiple:'Несколько ответов',
 geo:'География флага',history:'История флага',
 capital:'Административный центр',district:'Федеральный округ',
 locate:'Найти субъект',identify:'Угадать название',flag:'Узнать по флагу',
 silhouette:'Угадать по силуэту',neighbour:'Соседние субъекты',
 detective:'Географический детектив'
};
function describeLaunchCard(c){
 const settings=c.settings||{},mode=settings.arcade_mode||'';
 const title=gameTitle(c);
 if(c.type==='finale')return {title,description:'Финал всей игры и общая статистика'};
 if(['team_stats','player_stats'].includes(c.type))return {title,description:'Устаревшая карточка рейтинга. Откройте редактор и сохраните сборку, чтобы исключить её.',invalid:true};
 if(mode==='russia_map'){
  const selected=Array.isArray(settings.geo_modes)?settings.geo_modes:[];
  return {title,description:'Карта России · '+(selected.length?selected.map(x=>launchModeNames[x]||x).join(', '):'механики не выбраны'),invalid:!selected.length||!c.topic_id||state.topics.find(t=>t.id===c.topic_id)?.name!=='География России'};
 }
 if(arcadeGames[mode])return {title,description:'Командная мини-игра · '+arcadeGames[mode].title};
 if(['bonus','duel'].includes(c.type))return {title,description:'Механика мини-игры не выбрана — настройте или удалите карточку',invalid:true};
 if(c.type==='round'){
  const topic=state.topics.find(x=>x.id===c.topic_id)?.name||'Тема не выбрана';
  const selected=topic==='География России'?(settings.geo_modes||[]):(settings.flag_modes||[]);
  const needsModes=topic==='География России'||topic==='Флаги мира';
  const invalid=topic==='Тема не выбрана'||(needsModes&&(!Array.isArray(selected)||!selected.length));
  const modeText=needsModes?
    (Array.isArray(selected)&&selected.length?selected.map(x=>launchModeNames[x]||x).join(', '):'механики не выбраны'):
    isCinemaName(topic)?cinemaModes[settings.cinema_mode]||'Все форматы':'Вопросы выбранной темы';
  return {title,description:'Раунд вопросов · '+topic+' · '+modeText+' · до '+QwizStage.countLabel(settings.count||5,{one:'вопрос',few:'вопроса',many:'вопросов'}),invalid};
 }
 return {title,description:({'intro':'Вступительная заставка','break':'Пауза',
  'duel':'Дополнительная игра','bonus':'Бонусная карточка'}[c.type]||'Дополнительная карточка')};
}
function launchPlanMarkup(plan,editable=false){
 return plan.map((row,i)=>'<li class="launch-plan-item'+(row.invalid?' is-unconfigured':'')+'">'+
  '<span class="launch-plan-number">'+(i+1)+'</span><span class="launch-plan-detail"><strong>'+
  esc(row.title)+'</strong><span>'+esc(row.description)+'</span>'+
  '</span>'+(editable&&row.invalid?'<button type="button" class="small-button" data-fix-build-card="'+i+'"'+(row.bonus?' data-fix-bonus':'')+'>Исправить</button>':'')+'</li>').join('');
}
let launchPlanRequest=0;
async function previewLaunchBuild(){
 const id=$('launchBuild').value,serial=++launchPlanRequest;
 const container=$('launchPlan'),list=$('launchPlanCards');
 if(!id){container.hidden=true;list.replaceChildren();return;}
 container.hidden=false;
 list.innerHTML='<li class="small-help">Проверяем карточки сборки…</li>';
 $('launchPlanNotice').textContent='';
 try{
  const snapshot=await studio('build_get',{id});
  if(serial!==launchPlanRequest||$('launchBuild').value!==id)return;
  const cards=snapshot.cards||[]; // Show legacy cards too: the compiler must not launch hidden mechanics.
  const plan=cards.map(describeLaunchCard);
  list.innerHTML=launchPlanMarkup(plan);
  const obsolete=cards.some(c=>['team_stats','player_stats'].includes(c.type));
  $('launchPlanNotice').textContent=plan.some(x=>x.invalid)?
   'Внимание: есть карточки без темы или механик либо устаревшие рейтинги. Настройте или удалите их перед запуском.'+
   (obsolete?' Чтобы исключить старые отдельные рейтинги, откройте и сохраните сборку.':''):
   'Будут запущены все перечисленные карточки по порядку. Для изменения состава откройте настройки сборки.';
 }catch(error){
  if(serial!==launchPlanRequest)return;
  list.innerHTML='<li class="small-help">Не удалось получить список карточек.</li>';
  $('launchPlanNotice').textContent=error.message;
 }
}
let launchRequestBusy=false;
async function launch(forceNew=false){if(launchRequestBusy)return;launchRequestBusy=true;disable('launchButton',true);disable('restartLaunchButton',true);msg('launchMessage','');
 try{if(!$('launchBuild').value)throw Error('Выберите сборку.');
 if(state.buildId===$('launchBuild').value&&buildSignature()!==state.savedBuildSignature)throw Error('Сначала сохраните изменённые настройки сборки.');
 const args={p_build:$('launchBuild').value,p_title:$('launchTitle').value.trim()||null,p_teams:1};
 const created=forceNew?await rpc('qwiz_prepare_room_mode',{...args,p_force_new:true}):await rpc('qwiz_prepare_room',args);
 if(!created?.code)throw Error('Сервер не подтвердил создание комнаты. Повторите попытку.');
 msg('launchMessage','Комната '+created.code+(created.reused?' уже подготовлена — открываем существующую, без дубликата.':' создана.')+' Вопросов: '+created.total_questions+'. Пригласите участников и затем начните игру.');
 await loadRooms(true);await selectRoom(created.code);if(audienceWindow&&!audienceWindow.closed){const url=new URL('./presenter.html',location.href);url.searchParams.set('room',created.code);if(state.room?.cinema_control_key)url.hash='cinema='+encodeURIComponent(state.room.cinema_control_key);audienceWindow.location.href=url.toString();bindAudienceRealtime()}}
 catch(e){msg('launchMessage',e.message,true)}finally{launchRequestBusy=false;disable('launchButton',false);disable('restartLaunchButton',false)}}
let roomEventTimer=null;
function refreshHostDeadline(s){
  if(!s||s.paused||!s.ends_at||document.hidden||!navigator.onLine)return;
  const key=[s.code,s.room_id,s.index,s.phase,s.activity?.type||'',s.ends_at].join(':');
  if(state.deadlineReadKey===key)return;
  state.deadlineReadKey=key;
  refreshLive(false,true);
 }
 function scheduleRoomRefresh(){
 if(roomEventTimer||!state.roomCode||document.hidden||!navigator.onLine)return;
 const code=state.roomCode,epoch=state.connectionEpoch;
 roomEventTimer=setTimeout(()=>{roomEventTimer=null;if(code===state.roomCode&&epoch===state.connectionEpoch&&!document.hidden&&navigator.onLine)refreshLive(true,true);},
  250+Math.floor(Math.random()*450));
}
function subscribeRoom(code){if(state.channel?.topic==='realtime:org-next-'+code)return;const generation=state.roomChannelGeneration=(state.roomChannelGeneration||0)+1;
 const current=()=>state.roomCode===code&&state.roomChannelGeneration===generation;
 if(state.channel){(globalThis.QwizRoomEvents?QwizRoomEvents.remove(state.db,state.channel):state.db.removeChannel(state.channel));state.channel=null}
 if(roomEventTimer){clearTimeout(roomEventTimer);roomEventTimer=null;}
 state.channel=(globalThis.QwizRoomEvents?.channel(state.db,code,state.room?.room_id,'host')??state.db.channel('org-next-'+code,{config:{broadcast:{ack:false}}}))
 .on('broadcast',{event:'phase'},()=>{if(current())scheduleRoomRefresh()})
 .on('broadcast',{event:'team'},()=>{if(current())scheduleRoomRefresh()})
 .subscribe(status=>{
  if(!current())return;
  if(status==='SUBSCRIBED'&&Date.now()-(state.hostRoomVerifiedAt||0)>1000)scheduleRoomRefresh();
  else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status))scheduleRoomRefresh();
 });
}
function setHostRoomView(open){
 $('liveConsole').hidden=!open;
 $('hostRoomDirectory').hidden=open;
}
function clearHostRoomLink(code){
 const url=new URL(location.href);
 if(url.searchParams.get('room')?.toUpperCase()!==code)return;
 url.searchParams.delete('room');
 url.hash='rooms';
 history.replaceState(history.state,'',url);
}
function showRoomDirectory({deliberate=false}={}){
 stopAudienceRealtime?.();stopAudienceRealtime=null;
 if(deliberate)clearHostRoomLink(state.roomCode);
 state.roomDirectory=deliberate;state.roomOpen=null;
 if($('hostRanksDialog').open)$('hostRanksDialog').close();
 resetHostRoomSettings();
 setHostRoomView(false);
 state.roomChannelGeneration=(state.roomChannelGeneration||0)+1;
 state.hostSnapshotController?.abort();
 state.roomCode=null;state.room=null;state.hostRoomError=null;state.deadlineReadKey=null;state.hostRoomVerifiedAt=null;
 if(state.channel)(globalThis.QwizRoomEvents?QwizRoomEvents.remove(state.db,state.channel):state.db?.removeChannel?.(state.channel));
 state.channel=null;clearTimeout(roomEventTimer);roomEventTimer=null;
 window.QwizArcade?.stop('host');window.QwizNoiseRound?.stop('host');
 try{sessionStorage.removeItem('qwiz-host-room')}catch{}
 savePosition();
}
function selectRoom(code){
 if(!validHostRoom(code))return Promise.resolve(null);
 if(state.roomOpen?.code===code)return state.roomOpen.promise;
 const opening={code};
 state.roomOpen=opening;
 opening.promise=openHostRoom(code).finally(()=>{if(state.roomOpen===opening)state.roomOpen=null});
 return opening.promise;
}
async function openHostRoom(code){
 if(state.roomCode===code&&state.room)return state.room;
 if(state.roomCode!==code){
  state.roomChannelGeneration=(state.roomChannelGeneration||0)+1;state.hostRoomVerifiedAt=null;state.deadlineReadKey=null;state.hostSnapshotController?.abort();
  if(state.channel)(globalThis.QwizRoomEvents?QwizRoomEvents.remove(state.db,state.channel):state.db.removeChannel(state.channel));
  state.channel=null;clearTimeout(roomEventTimer);roomEventTimer=null;
  if($('hostRanksDialog').open)$('hostRanksDialog').close();
  $('hostRankSearch').value='';
  resetHostRoomSettings();
  $('liveConsole').dataset.hostLoading='true';
  $('activeRoomName').textContent='Открываем комнату…';$('activeRoomCode').textContent=code;
  msg('liveMessage','');state.room=null;state.hostRoomError=null;
  resetHostRanks();
  resetModeratorDeck();
 }
 state.roomDirectory=false;state.roomCode=code;
 setHostRoomView(true);
 const snapshot=await refreshLive();
 if(state.roomCode!==code)return null;
 if(!snapshot&&!state.room&&!$('liveMessage').textContent)msg('liveMessage','Данные комнаты пока недоступны. Выберите её снова или обновите кабинет.',true);
 if(snapshot){
  rememberHostRoom(code);
  subscribeRoom(code);
 }
 $('liveConsole').scrollIntoView({behavior:'instant',block:'start'});savePosition();
 return snapshot;
}
async function enterHostRooms(last=null,explicit=null){
 const code=explicit||(last?.roomDirectory?null:storedHostRoom());
 if(code){
  section('rooms',{loadDirectory:false});
  // Render the live shell in this same turn; never show the directory first.
  await openRememberedHostRoom(code);
 }else{
  if(last?.roomDirectory)state.roomDirectory=true;
  await section('rooms');
  if(!last?.roomDirectory&&state.activePage==='rooms'){
   const legacy=legacyHostRoom(last);
   if(legacy)await openRememberedHostRoom(legacy,{directoryReady:true});
  }
 }
}
async function openRememberedHostRoom(code,{directoryReady=false}={}){
 if(!validHostRoom(code))return;
 const snapshot=await selectRoom(code);
 if(snapshot||state.roomCode!==code)return;
 const error=state.hostRoomError||'Не удалось открыть комнату.';
 // Temporary failures must not erase the last confirmed room.
 if(['Комната не найдена','Нет доступа к комнате','Недостаточно прав'].includes(error)){
  forgetHostRoom(code);
  clearHostRoomLink(code);
 }
 showRoomDirectory();
 msg('launchMessage',error,true);
 if(!directoryReady)await loadRooms();
}
async function refreshLive(afterChange=false,automatic=false){
 const code=state.roomCode;
 if(!code||(automatic&&(document.hidden||!navigator.onLine)))return null;
 const epoch=state.connectionEpoch,generation=state.roomChannelGeneration;
 const running=state.roomRead;
 if(running){
  if(!afterChange&&running.code===code&&running.epoch===epoch&&running.generation===generation)return running.promise;
  // A mutation or room switch needs a snapshot started after the old read.
  // Coalesce that trailing read, but never make background ticks queue one.
  if(!automatic)running.nextManual=true;
  running.next??=running.promise.then(()=>refreshLive(false,!running.nextManual));
  return running.next;
 }
 if(roomEventTimer){clearTimeout(roomEventTimer);roomEventTimer=null;}
 const current={code,epoch,generation};
 state.roomRead=current;
 current.promise=readLiveRoom(code).finally(()=>{if(state.roomRead===current)state.roomRead=null;});
 return current.promise;
}
async function boundedRoomRpc(method,args,timeoutMessage,roomRead=false){
 const controller=new AbortController();
 if(roomRead)state.hostSnapshotController=controller;
 const db=state.db,epoch=state.connectionEpoch,generation=state.roomChannelGeneration;
 const current=()=>state.db===db&&state.connectionEpoch===epoch&&state.roomChannelGeneration===generation&&state.roomCode===args.p_code&&!controller.signal.aborted;
 const call=(name,params,signal=controller.signal)=>{const query=db.rpc(name,params);return typeof query?.abortSignal==='function'?query.abortSignal(signal):query;};
 const request=roomRead&&globalThis.QwizRoomRead
  ?(state.roomReader??=globalThis.QwizRoomRead.create({read:'qwiz_party_state_read',legacy:'qwiz_party_state',leader:true}))({
   rpc:call,code:args.p_code,previous:state.room,current,signal:controller.signal
  })
  :call(method,args);
 let timer,onAbort;
 try{
  const result=await Promise.race([request,new Promise((_,reject)=>{
   onAbort=()=>reject(Error('Чтение предыдущего подключения отменено.'));
   if(controller.signal.aborted){onAbort();return;}
   controller.signal.addEventListener('abort',onAbort,{once:true});
   timer=setTimeout(()=>{
    const error=Object.assign(Error(timeoutMessage),{roomRequestTimedOut:true});
    reject(error);controller.abort();
   },10000);
  })]);
  if(result?.error)throw Error(result.error.message);
  return result?.data;
 }finally{
  clearTimeout(timer);
  if(onAbort)controller.signal.removeEventListener('abort',onAbort);
  if(state.hostSnapshotController===controller)state.hostSnapshotController=null;
 }
}
async function readLiveRoom(code){
 const epoch=state.connectionEpoch,generation=state.roomChannelGeneration;
 const current=()=>code===state.roomCode&&state.connectionEpoch===epoch&&state.roomChannelGeneration===generation;
 try{
  const s=await boundedRoomRpc('qwiz_party_state',{p_code:code},'Сервер не ответил за 10 секунд',true);
  if(!current()||s?.code!==code)return null;
  if(s.host===false)throw Error('Нет доступа к комнате');
  state.hostRoomError=null;state.hostRoomVerifiedAt=Date.now();
  if(s.server_now)state.clockOffset=Date.parse(s.server_now)-Date.now();
  state.room=s;renderLive(s);msg('liveMessage','');
  return s;
 }catch(e){
  if(current()){state.hostRoomError=e.message;msg('liveMessage',e.message,true);}
  return null;
 }
}
function updateLiveMarkup(id,html){const node=$(id);if(node.__qwizMarkup===html)return;node.innerHTML=html;node.__qwizMarkup=html;}
function updateHostText(id,value){const node=$(id),text=String(value??'');if(node.textContent!==text)node.textContent=text;}
let hostRanks={room:'',teams:[],players:[],stamp:'',teamKey:null,playerKey:null};
function resetHostRanks(room=''){
 hostRanks={room,teams:[],players:[],stamp:'',teamKey:null,playerKey:null};
 for(const id of ['hostTeamTop','hostPlayerTop','liveRanking','liveRoster'])updateLiveMarkup(id,'');
 for(const id of ['hostTeamCount','hostPlayerCount','liveRoundStats','hostRanksCaption'])updateHostText(id,'');
}
function hostRankSearchKey(value){return String(value??'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е');}
function hostRankSelection(rows,search,summary,kind){
 const match=hostRankSearchKey(search);
 return summary&&kind!=='teams'?rows.slice(0,3):match?rows.filter(row=>hostRankSearchKey(row.label).includes(match)):rows;
}
function hostRankEmpty(rows,kind){
 const empty=kind==='teams'?'Команды ещё не созданы.':'Личный рейтинг появится после показа результатов.';
 return '<p class="host-rank-empty">'+(rows.length?'Ничего не найдено.':empty)+'</p>';
}
function hostRankRow(row,kind,summary){
 return '<span class="host-rank-pos">'+esc(row.rank)+'</span><span class="host-rank-name"><span class="host-rank-label">'+esc(row.label)+'</span>'+
  (!summary&&kind==='teams'&&row.details?'<small>'+esc(row.details)+'</small>':'')+
  (!summary&&kind==='players'&&row.correct!=null&&row.answers!=null?'<small>Верных: '+esc(row.correct)+' из '+esc(row.answers)+'</small>':'')+
  '</span><strong aria-label="'+esc(row.score!=null?row.score+' баллов':'Баллы не раскрыты')+'">'+esc(row.score??'—')+'</strong>';
}
function hostRankRows(rows,kind,search='',summary=false){
 const selected=hostRankSelection(rows,search,summary,kind);
 if(!selected.length)return hostRankEmpty(rows,kind);
 return '<ol class="host-rank-list'+(kind==='teams'?' team-matrix" style="--matrix-cols:'+QwizStage.matrixCols(selected.length):'')+'">'+selected.map(row=>'<li class="host-rank-row">'+hostRankRow(row,kind,summary)+'</li>').join('')+'</ol>';
}
// Keep list and row identity across snapshots; update only changed row fields.
function patchHostRankList(id,rows,kind,search='',summary=false){
 const node=$(id),selected=hostRankSelection(rows,search,summary,kind);
 if(!selected.length){updateLiveMarkup(id,hostRankEmpty(rows,kind));return;}
 node.__qwizMarkup=undefined;
 let list=node.firstElementChild;
 if(!list?.classList.contains('host-rank-list')){
  list=document.createElement('ol');list.className='host-rank-list';node.replaceChildren(list);
 }
 if(kind==='teams'){list.classList.add('team-matrix');const cols=String(QwizStage.matrixCols(selected.length));if(list.style.getPropertyValue('--matrix-cols')!==cols)list.style.setProperty('--matrix-cols',cols);}
 const existing=new Map(Array.from(list.children,li=>[li.dataset.rankKey,li]));
 const seen=new Map();
 let cursor=list.firstElementChild;
 for(const row of selected){
  const base=String(row.id??row.label),occurrence=seen.get(base)||0;
  seen.set(base,occurrence+1);
  const key=JSON.stringify([base,occurrence]);
  let li=existing.get(key);
  if(li)existing.delete(key);
  else{li=document.createElement('li');li.className='host-rank-row';li.dataset.rankKey=key;}
  const markup=hostRankRow(row,kind,summary);
  if(li.__qwizMarkup!==markup){li.innerHTML=markup;li.__qwizMarkup=markup;}
  if(li!==cursor)list.insertBefore(li,cursor);
  cursor=li.nextElementSibling;
 }
 for(const li of existing.values())li.remove();
}
function renderFullHostRanks(){
 const query=$('hostRankSearch').value;
 updateHostText('hostRanksCaption',hostRanks.stamp);
 patchHostRankList('liveRanking',hostRanks.teams,'teams',query);
 patchHostRankList('liveRoster',hostRanks.players,'players',query);
}
function renderHostRanks(s){
 const room=s.room_id||s.code;
 if(hostRanks.room!==room)resetHostRanks(room);
 const stats=s.public_stats||{},latest=(stats.question_stats||[]).at(-1);
 const completed=Math.max(0,Number(s.index)+1)||0;
 let playersChanged=false;
 if(Array.isArray(stats.players)&&stats.players.length){
  const playerKey=JSON.stringify(stats.players.map(p=>[p.id??p.player_id,p.nickname||p.name,p.position,p.score,p.answers,p.correct]));
  if(hostRanks.playerKey!==playerKey){
   hostRanks.playerKey=playerKey;
   hostRanks.players=stats.players.map((p,i)=>({id:p.id??p.player_id,label:String(p.nickname||p.name||'Участник'),rank:p.position||i+1,score:p.score,answers:p.answers,correct:p.correct}));
   playersChanged=true;
  }
  hostRanks.stamp=s.phase==='finished'?'Итоговый личный рейтинг':s.activity?.type==='round_stats'?'Личный рейтинг после раунда':completed?'Личный рейтинг после вопроса №'+completed:'Последние раскрытые результаты';
 }
 const teams=s.teams||[],history=s.team_effects||s.team_lobby?.effects_history||[],publicTeams=stats.teams||[];
 const teamKey=JSON.stringify([teams.map(t=>[t.id,t.name,t.score]),history.map(e=>[e.team_id,e.choice,e.points_awarded]),publicTeams.map(t=>[t.id,t.boost?.title])]);
 const teamsChanged=hostRanks.teamKey!==teamKey;
 if(teamsChanged){
  hostRanks.teamKey=teamKey;
  const scores=teams.slice().sort((a,b)=>(Number(b.score)||0)-(Number(a.score)||0));
  const effects=new Map();
  for(const effect of history){
   const list=effects.get(effect.team_id)||[];
   const points=Number(effect.points_awarded);
   list.push(String(effect.choice||'Эффект')+(Number.isFinite(points)?' ('+(points>=0?'+':'')+points+')':''));
   effects.set(effect.team_id,list);
  }
  const boosts=new Map(publicTeams.map(t=>[t.id,t.boost?.title]));
  hostRanks.teams=scores.map((t,i)=>({id:t.id,label:String(t.name||'Команда'),rank:i+1,score:t.score,details:[boosts.get(t.id),...(effects.get(t.id)||[])].filter(Boolean).join(' · ')}));
 }
 const info=hostRanks.stamp||(latest?'Верных ответов: '+latest.correct+' из '+latest.answered:'');
 updateHostText('liveRoundStats',info);
 updateHostText('hostTeamCount',String(hostRanks.teams.length));
 updateHostText('hostPlayerCount',hostRanks.players.length>3?'3 из '+hostRanks.players.length:String(hostRanks.players.length));
 if(teamsChanged||!$('hostTeamTop').hasChildNodes())patchHostRankList('hostTeamTop',hostRanks.teams,'teams','',true);
 if(playersChanged||!$('hostPlayerTop').hasChildNodes())patchHostRankList('hostPlayerTop',hostRanks.players,'players','',true);
 if($('hostRanksDialog').open){
  updateHostText('hostRanksCaption',hostRanks.stamp);
  const query=$('hostRankSearch').value;
  if(teamsChanged)patchHostRankList('liveRanking',hostRanks.teams,'teams',query);
  if(playersChanged)patchHostRankList('liveRoster',hostRanks.players,'players',query);
 }
}
function renderLive(s){
 delete $('liveConsole').dataset.hostLoading;
 if(s?.activity)s={...s,activity:hostArcadeActivity(s.activity)};
 const key=s.phase+':'+s.index;if(key!==state.liveKey){state.liveKey=key;if(s.phase==='result')QwizStage.audio.play('reveal');else if(s.phase==='finished')QwizStage.audio.play(s.activity?.sound||'fanfare')}
 const liveClockOn=['question','result'].includes(s.phase),clockKey=liveClockOn?[s.code,s.phase,s.index,s.ends_at,s.paused].join(':'):'';
 if(state.liveClockKey!==clockKey){$('liveClock').innerHTML=liveClockOn?QwizStage.clockMarkup(s,'liveTimer'):'';state.liveClockKey=clockKey;}
 if(liveClockOn)QwizStage.updateClock(s,state.clockOffset,document,'liveTimer',false);
$('activeRoomName').textContent=s.title;$('activeRoomCode').textContent=s.code;
 updateHostText('livePlayers',(s.players||[]).length);updateHostText('liveTeams',(s.teams||[]).length);
 updateHostText('livePhase',s.phase==='intermission'?(s.activity?.title||QwizStage.phaseLabel(s.phase)):QwizStage.phaseLabel(s.phase));
 updateHostText('liveAnswers',s.answers_count||0);
 $('liveStart').hidden=false;$('liveStart').disabled=!['lobby','finished'].includes(s.phase);
 QwizStage.iconLabel($('liveStart'),s.phase==='finished'?'Повторить игру':'Начать',s.phase==='finished'?'refresh':'play');
 $('liveStart').setAttribute('aria-label',s.phase==='finished'?'Создать новую сессию той же игры, сохранив историю':'Начать текущую игру');
 $('livePause').hidden=false;$('livePause').disabled=!['countdown','question','result','intermission'].includes(s.phase);QwizStage.iconLabel($('livePause'),s.paused?'Продолжить':'Пауза',s.paused?'play':'pause');$('livePause').setAttribute('aria-pressed',String(!!s.paused));
 $('liveNext').hidden=false;$('liveNext').disabled=!['countdown','question','result','intermission'].includes(s.phase);const geoPlaying=s.phase==='intermission'&&s.activity?.settings?.arcade_mode==='russia_map';
 const introPlaying=s.phase==='intermission'&&s.activity?.type==='card_intro';
 QwizStage.iconLabel($('liveNext'),geoPlaying?'Следующий вопрос':introPlaying?'Далее':s.phase==='question'&&s.question?.kind==='video'?'Следующий отрывок':'Далее','forward');$('liveReveal').hidden=true;$('liveFinish').hidden=false;$('liveFinish').disabled=['lobby','finished'].includes(s.phase);
 $('liveConsole').classList.toggle('is-finished',s.phase==='finished');
 $('liveConsole').dataset.hostPhase=s.phase;
 $('liveControlsHint').textContent=s.phase==='finished'?
   'Начните новую сессию той же сборки. Предыдущая игра и результаты сохранятся.':
   s.phase==='lobby'?'Начните игру, когда команды подключатся.':'';
 $('liveControlsHint').hidden=!['finished','lobby'].includes(s.phase);
 $('liveQuestion').textContent=s.phase==='intermission'?(s.activity?.title||'Дополнительная активность')+
  (window.QwizNoiseRound?.isNoise(s)?' · автоматический замер и итоги. Пауза прерывает зачёт.':' · следующий этап откроется автоматически (можно перейти вручную)'):
  s.phase==='countdown'?'Серверный обратный отсчёт: 5 секунд':
  s.question?s.question.prompt+' · '+(s.index+1)+' / '+s.total:
  s.phase==='finished'?'Игра завершена. Итоги на экране аудитории.':'Ожидание начала игры.';
 if(s.phase!=='lobby')renderHostRanks(s);
 else if(hostRanks.room!==(s.room_id||s.code)||hostRanks.teamKey!==null||hostRanks.playerKey!==null)resetHostRanks(s.room_id||s.code);
 $('hostPreviewBack').hidden=['lobby','finished'].includes(s.phase);
 $('hostPreviewBack').disabled=controlBusyFor(s)||!['question','result','countdown'].includes(s.phase)||Number(s.index)<1;
 renderTeamManager(s);
 if(projectorSettingsRoom!==s.code){
  resetHostRoomSettings();
  projectorSettingsRoom=s.code;
  void loadProjectorPreferences();
 }
 if(window.QwizNoiseRound?.isNoise(s)){window.QwizArcade?.stop('host');QwizStage.audio.stop();window.QwizNoiseRound.mount('host',$('arcadeHostPanel'),s,state.db);}
 else{window.QwizNoiseRound?.stop('host');window.QwizArcade?.mountHost($('arcadeHostPanel'),s,state.db,refreshModeratorArcadeSlide);}
 if(controlBusyFor(s))for(const id of ['liveStart','livePause','liveReveal','liveNext','liveFinish','hostPreviewBack'])disable(id,true);
 if(['lobby','finished'].includes(s.phase))resetModeratorDeck();
 else void updateModeratorSlides(s);
}
let moderatorDeckKey='',moderatorDeckFlight=null,moderatorDeckRetry=null,moderatorDeck=null,moderatorSlideSelected=1;
function resetModeratorDeck(){
 moderatorDeckFlight?.controller.abort();
 moderatorDeckFlight=null;moderatorDeckRetry=null;
 moderatorDeckKey='';moderatorDeck=null;moderatorSlideSelected=1;
 $('hostPreviewBack').disabled=true;
 if($('hostSlideContent').hasChildNodes())$('hostSlideContent').replaceChildren();
 for(const id of ['hostSlidePrev','hostSlideNext','hostSlideCurrent'])$(id).hidden=true;
 $('moderatorSlides').hidden=true;
}
const defaultProjectorPrefs={sound_enabled:true,volume:45,music_enabled:false};
let projectorSettingsRoom='',projectorPrefsCode='',projectorPrefs={...defaultProjectorPrefs};
let projectorPrefsRead=null,projectorPrefsWrite=null,projectorVolumeTimer=null,projectorQueuedVolume=null;
function resetHostRoomSettings(){
 projectorSettingsRoom='';projectorPrefsCode='';projectorPrefs={...defaultProjectorPrefs};
 projectorPrefsRead=null;projectorPrefsWrite=null;projectorQueuedVolume=null;
 clearTimeout(projectorVolumeTimer);clearTimeout(copyRoomTimer);++copyRoomSerial;
 $('hostCopyStatus').textContent='';msg('hostSettingsNotice','');$('hostRetryAudio').hidden=true;
}
const projectorVolumeRow=44;
function showProjectorVolume(value,scroll=false){
 const wheel=$('hostProjectorVolume');
 wheel.setAttribute('aria-valuenow',String(value));
 wheel.setAttribute('aria-valuetext',value+'%');
 if(scroll&&Math.abs(wheel.scrollTop-value*projectorVolumeRow)>1)wheel.scrollTop=value*projectorVolumeRow;
}
function wireProjectorVolume(){
 const wheel=$('hostProjectorVolume');
 wheel.replaceChildren(...Array.from({length:101},(_,value)=>{
  const item=document.createElement('div');
  item.className='host-volume-value';item.textContent=value+'%';item.setAttribute('aria-hidden','true');
  return item;
 }));
 const value=()=>Number(wheel.getAttribute('aria-valuenow'));
 const change=(requested,scroll)=>{
  const volume=Math.max(0,Math.min(100,requested)),code=state.room?.code;
  if(wheel.getAttribute('aria-disabled')==='true'||volume===value())return;
  showProjectorVolume(volume,scroll);
  clearTimeout(projectorVolumeTimer);
  projectorVolumeTimer=setTimeout(()=>{if(code&&state.room?.code===code)void updateProjectorPreferences({volume});},220);
 };
 wheel.addEventListener('scroll',()=>{if(wheel.clientHeight)change(Math.round(wheel.scrollTop/projectorVolumeRow),false);},{passive:true});
 wheel.addEventListener('keydown',event=>{
  const n=value(),next={ArrowUp:n-1,ArrowDown:n+1,ArrowLeft:n-1,ArrowRight:n+1,PageUp:n-10,PageDown:n+10,Home:0,End:100}[event.key];
  if(Number.isInteger(next)){event.preventDefault();change(next,true);}
 });
 $('hostVolumeNext').onclick=()=>change(value()+1,true);
}
function renderProjectorPreferences(){
 const btn=$('hostProjectorSound'),music=$('hostProjectorMusic'),range=$('hostProjectorVolume');
 if(!btn||!music||!range)return;
 const soundLabel='Звук проектора: '+(projectorPrefs.sound_enabled?'включён':'выключен');
 btn.setAttribute('aria-label',soundLabel);btn.title=soundLabel;
 btn.setAttribute('aria-pressed',String(!!projectorPrefs.sound_enabled));
 const musicLabel='Фоновая музыка: '+(projectorPrefs.music_enabled?'включена':'выключена');
 music.setAttribute('aria-label',musicLabel);music.title=musicLabel;
 music.setAttribute('aria-pressed',String(!!projectorPrefs.music_enabled));
 const disabled=!!(
  projectorPrefsRead?.code===state.room?.code||projectorPrefsWrite?.code===state.room?.code||
  (state.room?.code&&projectorPrefsCode!==state.room.code));
 btn.disabled=music.disabled=$('hostVolumeNext').disabled=disabled;
 range.setAttribute('aria-disabled',String(disabled));
 range.tabIndex=disabled?-1:0;
 showProjectorVolume(Math.max(0,Math.min(100,Math.round(Number(projectorPrefs.volume)||0))),true);
}
async function loadProjectorPreferences(){
 const room=state.room;
 if(!room||projectorPrefsCode===room.code)return;
 if(projectorPrefsRead?.code===room.code)return projectorPrefsRead.promise;
 const read={code:room.code};
 projectorPrefsRead=read;
 $('hostRetryAudio').hidden=true;msg('hostSettingsNotice','');renderProjectorPreferences();
 read.promise=(async()=>{
  try{
   const value=await boundedRoomRpc('qwiz_projector_settings',{p_room:room.room_id},'Не удалось загрузить звук проектора.');
   if(state.room?.code!==room.code||projectorPrefsRead!==read)return;
   if(!value||typeof value.sound_enabled!=='boolean')throw Error('Нет настроек звука проектора.');
   projectorPrefsCode=room.code;projectorPrefs={...projectorPrefs,...value};
  }catch(err){
   if(state.room?.code===room.code&&projectorPrefsRead===read){
    msg('hostSettingsNotice','Не удалось загрузить звук проектора.',true);$('hostRetryAudio').hidden=false;
   }
  }finally{if(projectorPrefsRead===read){projectorPrefsRead=null;renderProjectorPreferences();}}
 })();
 return read.promise;
}
async function updateProjectorPreferences(update){
 const room=state.room;
 if(!room||projectorPrefsCode!==room.code)return;
 if(projectorPrefsWrite?.code===room.code){
  if('volume' in update)projectorQueuedVolume={code:room.code,volume:update.volume};
  return;
 }
 if(Object.entries(update).every(([key,value])=>projectorPrefs[key]===value))return;
 msg('hostSettingsNotice','');
 const previous={...projectorPrefs},write={code:room.code};
 projectorPrefsWrite=write;projectorPrefs={...previous,...update};renderProjectorPreferences();
 try{
  const params={p_room:room.room_id};
  if('sound_enabled' in update)params.p_enabled=update.sound_enabled;
  if('volume' in update)params.p_volume=update.volume;
  const value=('music_enabled' in update)?await rpc('qwiz_projector_music',{p_room:room.room_id,p_enable:update.music_enabled}):
   await rpc('qwiz_projector_settings',params);
  if(state.room?.code===room.code&&projectorPrefsWrite===write)projectorPrefs={...projectorPrefs,...value};
 }catch(err){
  if(state.room?.code===room.code&&projectorPrefsWrite===write){projectorPrefs=previous;msg('hostSettingsNotice','Звук проектора: '+err.message,true);}
 }finally{
  if(projectorPrefsWrite===write){
   projectorPrefsWrite=null;renderProjectorPreferences();
   const queued=projectorQueuedVolume;projectorQueuedVolume=null;
   if(queued?.code&&state.room?.code===queued.code)void updateProjectorPreferences({volume:queued.volume});
  }
 }
}
let moderatorDeckRefreshAt=0;
function renderModeratorArcadeStats(target,d){
 if(d.roulette){const r=d.roulette;const html='<div class="moderator-live-team"><span>Ставки</span><strong>'+Number(r.accepted||0)+' / '+Number(r.eligible_count||0)+'</strong></div>'+(r.stage==='result'?'<div class="moderator-live-team"><span>Выжили / пропускают</span><strong>'+Number(r.survived||0)+' / '+Number(r.eliminated||0)+'</strong></div>':'');if(target.innerHTML!==html)target.innerHTML=html;return;}
 const markup=(d.teams||[]).slice(0,15).map(t=>{const m=(d.extra?.players||[]).find(p=>p.team_id===t.id);const value=d.mode==='captain'?(Number(m?.pairs||0)+'/6 пар'):d.mode==='tug'?(t.taps==null?Number(t.points||0).toFixed(0):Number(t.taps)+' тапов'):d.mode==='sequence_memory'?(Number(t.points||0)+' баллов'):Number(t.points||0).toFixed(0);return '<div class="moderator-live-team"><span>'+esc(t.name)+'</span><strong>'+esc(value)+'</strong></div>';}).join('')||
   '<p>Ожидаем результаты команд…</p>';
 if(target.innerHTML!==markup)target.innerHTML=markup;
}
const HOST_ARCADE_STATUS_MODES=new Set(['tug','rocket','captain','sequence_memory']);
const HOST_ARCADE_WAITING='Раунд идёт · итоги появятся после завершения';
function moderatorArcadeStatus(s,slide){
 const activeMode=s.activity?.settings?.arcade_mode;
 if(!HOST_ARCADE_STATUS_MODES.has(activeMode)||slide?.mode!==activeMode||!Number.isInteger(slide.card_position))return HOST_ARCADE_WAITING;
 const view=window.QwizArcade?.hostSnapshot?.(s,state.db)?.view;
 const finished=view?.mode===activeMode&&view.card_position===slide.card_position&&
   (view.running===false||Boolean(view.awarded_at)||Boolean(view.vote));
 return finished?'Итоги доступны в статистике игры':HOST_ARCADE_WAITING;
}
function refreshModeratorArcadeSlide(){
 if(moderatorSlideSelected!==1||!state.room)return;
 const s=state.room;
 const status=$('hostSlideContent')?.querySelector('[data-host-arcade-status]');
 if(status?.dataset?.hostArcadeStatus!==undefined&&moderatorDeck?.state.room_id===s.room_id){
  const message=moderatorArcadeStatus(s,moderatorDeck.slides[1]);
  if(status.textContent!==message)status.textContent=message;
 }
 void updateModeratorLiveStats(s);
}
async function updateModeratorLiveStats(s){
 const host=$('moderatorSlides');
 if(!host||host.hidden||document.hidden||s.phase!=='intermission'||state.roomCode!==s.code)return;
 const target=host.querySelector('.moderator-slide.is-current .moderator-slide-live');
 if(!target)return;
 const mode=s.activity?.settings?.arcade_mode||'';
 const card=moderatorDeck?.state.room_id===s.room_id?moderatorDeck.slides[1]:null;
 const mounted=window.QwizArcade?.hostSnapshot?.(s,state.db);
 if(mounted){
   const d=mounted.view;
   if(d?.mode===mode&&card?.mode===mode&&Number.isInteger(d.card_position)&&Number.isInteger(card.card_position)){
     if(d.card_position===card.card_position)renderModeratorArcadeStats(target,d);
     else if(d.running&&d.card_position>card.card_position&&moderatorDeckKey){
       // Consecutive identical mini-games can share the room-state index/title.
       moderatorDeckKey='';void updateModeratorSlides(s);
     }
   }else if(mounted.failed&&!d){
     target.textContent='Подключаемся к результатам раунда…';
   }
   return;
 }
 if(Date.now()-moderatorDeckRefreshAt<5500)return;
 moderatorDeckRefreshAt=Date.now();
 try{
   if(mode==='russia_map'){
     const d=await rpc('qwiz_geo_projection',{p_code:s.code});
     if(!target.isConnected||state.roomCode!==s.code)return;
     target.innerHTML='<div class="moderator-live-meter"><strong>'+Number(d.answered||0)+'</strong><span>решено заданий</span></div>'+
       '<div class="moderator-live-meter"><strong>'+Number(d.players||0)+'</strong><span>игроков</span></div>'+
       '<div class="moderator-live-meter"><strong>'+Number(d.remaining||0)+' c</strong><span>осталось</span></div>';
   }else if(['rocket','blitz','tug','captain','sequence_memory'].includes(mode)){
     // Unsupported/unmounted arcade modes still have their original counter.
     const d=await QwizArcade.readSnapshot(state.db,s.code,()=>target.isConnected&&state.roomCode===s.code);
     if(!target.isConnected||state.roomCode!==s.code)return;
     renderModeratorArcadeStats(target,d);
   }
 }catch(e){if(target.isConnected&&state.roomCode===s.code)target.textContent='Синхронизация раунда: '+e.message}
}
function moderatorSlideMarkup(slide,s,total,live){
 if(!slide||slide.kind==='empty')return '';
 if(live&&s.phase==='intermission'&&s.activity?.type==='card_intro'&&QwizStage.miniGameRules[slide.mode]){
  const sec=Math.max(0,Math.ceil((Date.parse(s.ends_at)-Date.now()-state.clockOffset)/1000))||0;
  return '<article class="moderator-slide is-current host-rules-slide" data-kind="activity">'+QwizStage.miniRulesMarkup(slide.mode,sec,'hostRulesClock')+'</article>';
 }
 const title=live&&s.phase==='intermission'&&s.activity?.type==='round_stats'?'Итоги раунда':slide.kind==='question'?(live&&s.phase==='result'?'Итоги вопроса ':'Вопрос ')+(Number(slide.index)+1)+' / '+total:slide.title;
 const image=typeof slide.media_url==='string'&&/^https:\/\//i.test(slide.media_url)&&!/(rutube\.ru\/|\.(mp4|webm|mp3|ogg|wav)(?:$|[?#]))/i.test(slide.media_url)
  ?'<div class="moderator-slide-image"><img loading="lazy" decoding="async" src="'+esc(slide.media_url)+'" alt="Иллюстрация вопроса"></div>':'';
 const choices=Array.isArray(slide.options)&&slide.kind==='question'?slide.options.map((choice,index)=>{
   const correct=slide.correct!=null&&slide.correct!==''&&Number(slide.correct)===index;
   const letter=String.fromCharCode(65+index);
   const imageUrl=choice&&typeof choice==='object'&&typeof choice.image_url==='string'&&/^https:\/\//i.test(choice.image_url)?choice.image_url:'';
   const stripes=QwizStage.stripeOption(choice);
   const content=imageUrl?'<img class="moderator-option-flag" src="'+esc(imageUrl)+'" alt="Флаг, вариант '+letter+'" loading="lazy" decoding="async">':
     stripes||'<span class="moderator-option-text">'+esc(typeof choice==='string'?choice:choice?.label||choice?.text||'Вариант '+letter)+'</span>';
   return '<span class="moderator-choice '+(imageUrl?'has-flag ':'')+(stripes?'has-stripes ':'')+(correct?'is-correct':'')+'">'+
     '<b class="moderator-option-letter">'+letter+'</b>'+content+
     (correct?'<span class="host-correct-label">Верный ответ</span>':'')+'</span>';
 }).join(''):'';
 const map=live&&slide.mode==='russia_map';
 const mode=slide.mode&&slide.mode!=='russia_map';
 const sharedStatus=HOST_ARCADE_STATUS_MODES.has(slide.mode);
 const status=live&&s.phase==='intermission'&&(map||mode)
   ?(map?'':'<div class="round-live-art" aria-hidden="true">'+(window.QwizArcade?.previewArt?.(slide.mode)||QwizStage.roundIconSvg('flag'))+'</div>')+
    '<p'+(sharedStatus?' data-host-arcade-status=""':'')+'>'+(sharedStatus?moderatorArcadeStatus(s,slide):HOST_ARCADE_WAITING)+'</p>':'';
 const roundStats=live&&s.phase==='intermission'&&s.activity?.type==='round_stats';
 const roundRows=s.round_results||{};
 const rankRows=(rows,label)=>'<section class="moderator-round-rank"><h5>'+label+'</h5><div class="moderator-slide-metrics">'+(rows||[]).map((x,i)=>'<div><span>'+esc((i+1)+'. '+(x.nickname||x.name||'Участник'))+'</span><b>'+Number(x.score||0).toLocaleString('ru-RU')+'</b></div>').join('')+'</div></section>';
 const metrics=roundStats?'<div class="moderator-round-results">'+'<section class="moderator-round-rank"><h5>Команды</h5>'+QwizStage.teamMatrix(roundRows.teams)+'</section>'+rankRows(roundRows.players,'Участники')+'</div>':live&&['team_stats','player_stats'].includes(slide.type)
   ?'<div class="moderator-slide-metrics">'+
    (slide.type==='player_stats'?(s.public_stats?.players||[]).map(x=>'<div><span>'+esc(x.nickname||x.name||'Игрок')+'</span><b>'+Number(x.score||0)+'</b></div>').join(''):
    (s.teams||[]).slice().sort((a,b)=>Number(b.score)-Number(a.score)).map(x=>'<div><span>'+esc(x.name)+'</span><b>'+Number(x.score||0)+'</b></div>').join(''))+'</div>':'';
 const prompt=slide.prompt||'';
 return '<article class="moderator-slide is-current'+(map?' has-map':'')+'" data-kind="'+esc(slide.kind)+'">'+
   '<h4 tabindex="-1">'+esc(title||prompt||'Текущий этап')+'</h4>'+(prompt&&prompt!==title?'<p>'+QwizStage.promptContent(prompt)+'</p>':'')+
   (map?'<div class="moderator-map-symbol" aria-label="Карта России">⌖ <span>89 регионов</span></div>':'')+
   image+metrics+status+(choices?'<div class="moderator-slide-choices">'+choices+'</div>':'')+
   '</article>';
}
function chooseModeratorSlide(slot){
 const d=moderatorDeck;
 if(!d||!d.slides[slot]||d.slides[slot].kind==='empty')return;
 moderatorSlideSelected=slot;
 $('hostPreviewBack').disabled=controlBusyFor(d.state)||!['question','result','countdown'].includes(d.state.phase)||Number(d.state.index)<1;
 for(const [id,index] of [['hostSlidePrev',0],['hostSlideNext',2]]){
  $(id).setAttribute('aria-pressed',String(index===slot));
 }
 const back=$('hostSlideCurrent'),moveFocus=back===document.activeElement;
 back.hidden=false;back.disabled=slot===1;
 back.textContent=slot===1?'Текущий этап':'К текущему этапу';
 $('hostSlideContent').innerHTML=moderatorSlideMarkup(d.slides[slot],d.state,d.total,slot===1);
 $('hostSlideContent').scrollTop=0;
 if(moveFocus)($('hostSlideContent').querySelector('h4')||$('hostSlideContent')).focus();
 if(slot!==1)return;
 moderatorDeckRefreshAt=0;
 const shell=$('hostSlideContent').querySelector('.moderator-map-symbol');
 if(shell&&window.QwizGeo?.loadMap){
  window.QwizGeo.loadMap().then(shapes=>{
   if(!shell.isConnected||!Array.isArray(shapes))return;
   shell.innerHTML='<svg class="moderator-mini-map" viewBox="0 0 1120 480" role="img" aria-label="Карта России с 89 субъектами">'+
    shapes.map(region=>'<path class="moderator-mini-region" d="'+esc(region.path)+'"/>').join('')+'</svg>';
  }).catch(()=>{});
 }
 void updateModeratorLiveStats(d.state);
}
function renderModeratorTile(id,slide,index){
 const tile=$(id);
 tile.hidden=!slide||slide.kind==='empty';
 if(tile.hidden)return;
 const direction=index===0?'Назад':'Вперёд';
 const label=slide.kind==='question'?'Вопрос №'+(Number(slide.index)+1):slide.title||'Этап';
 const prompt=slide.prompt&&slide.prompt!==slide.title?slide.prompt:'';
 tile.title=direction+' · '+label+(prompt?' · '+prompt:'');
 tile.setAttribute('aria-label',direction+' · '+label);
 tile.innerHTML='<span class="host-slide-direction">'+(index===0?'‹ ':'')+direction+(index===2?' ›':'')+'</span>'+
  '<strong>'+esc(label)+'</strong>';
}
async function readModeratorDeck(code,controller){
 const signal=controller.signal;
 const query=state.db.rpc('qwiz_host_slide_deck',{p_code:code});
 const request=typeof query?.abortSignal==='function'?query.abortSignal(signal):query;
 const timeout=setTimeout(()=>controller.abort(new Error('Сервер не ответил за 5 секунд')),5000);
 let abort;
 try{
  const cancelled=new Promise((_,reject)=>{
   abort=()=>reject(signal.reason);
   signal.addEventListener('abort',abort,{once:true});
  });
  const result=await Promise.race([request,cancelled]);
  if(result?.error)throw Error(result.error.message||'Ошибка базы данных');
  return result?.data;
 }finally{
  clearTimeout(timeout);
  signal.removeEventListener('abort',abort);
 }
}
async function updateModeratorSlides(s){
 if(!s?.code)return;
 const key=JSON.stringify([s.room_id,s.code,s.phase,s.index,s.activity?.title,s.activity?.type,s.activity?.settings?.arcade_mode]);
 // Never let an older stalled read block a newer phase or room.
 if(moderatorDeckFlight?.key===key){moderatorDeckFlight.state=s;return;}
 if(moderatorDeckFlight){moderatorDeckFlight.controller.abort();moderatorDeckFlight=null;}
 if(moderatorDeckRetry?.key===key&&Date.now()<moderatorDeckRetry.after)return;
 moderatorDeckRetry=null;
 if(key===moderatorDeckKey){
  const changed=moderatorDeck&&s.activity?.type==='round_stats'&&JSON.stringify(moderatorDeck.state.round_results)!==JSON.stringify(s.round_results);
  if(moderatorDeck)moderatorDeck.state=s;
  if(changed&&moderatorSlideSelected===1)chooseModeratorSlide(1);
  if(moderatorSlideSelected===1)void updateModeratorLiveStats(s);
  return;
 }
 const flight={key,state:s,controller:new AbortController()};
 moderatorDeckKey=''; // The cached deck is no longer mounted once the loading placeholder replaces it.
 moderatorDeckFlight=flight;
 const current=()=>state.roomCode===s.code&&moderatorDeckFlight===flight;
 // Keep the stage footprint while the new snapshot is being fetched.
 $('moderatorSlides').hidden=false;
 $('hostSlideContent').innerHTML='<p class="host-stage-status" role="status">Загрузка текущего этапа…</p>';
 for(const id of ['hostSlidePrev','hostSlideNext','hostSlideCurrent'])$(id).hidden=true;
 try{
  const deck=await readModeratorDeck(s.code,flight.controller);
  if(!current())return;
  const slides=Array.isArray(deck?.slides)?deck.slides:[];
  moderatorDeck={slides,total:deck?.total??s.total,state:flight.state};
  moderatorDeckKey=key;
  renderModeratorTile('hostSlidePrev',slides[0],0);
  renderModeratorTile('hostSlideNext',slides[2],2);
  const content=$('hostSlideContent');
  content.replaceChildren();
  $('hostSlideCurrent').hidden=true;
  moderatorSlideSelected=1;
  if(slides[1]&&slides[1].kind!=='empty'){
   $('moderatorSlides').hidden=false;
   chooseModeratorSlide(1);
  }else{
   const notice=document.createElement('p');notice.className='host-stage-status';notice.textContent=$('liveQuestion').textContent;
   content.replaceChildren(notice);
  }
 }catch(err){
  if(current()){
   moderatorDeckRetry={key,after:Date.now()+2000};
   const notice=document.createElement('p');
   notice.className='small-help';notice.textContent='Предпросмотр недоступен: '+err.message;
   $('hostSlideContent').replaceChildren(notice);
   for(const id of ['hostSlidePrev','hostSlideNext','hostSlideCurrent'])$(id).hidden=true;
   $('moderatorSlides').hidden=false;
  }
 }finally{
  if(moderatorDeckFlight===flight)moderatorDeckFlight=null;
 }
}
// Repeat is a fresh session: never reset the completed game's answer archive.
let repeatRoomBusy=false;
async function repeatFinishedRoom(){
 const source=state.room;
 if(!source||source.phase!=='finished'||repeatRoomBusy)return;
 // Creating a separate room is non-destructive; avoid blocked native confirm dialogs.
 repeatRoomBusy=true;disable('liveStart',true);
 try{
  const created=await rpc('qwiz_repeat_finished_room',{p_room:source.room_id});
  if(!created?.code)throw Error('Сервер не вернул код новой игры');
  await loadRooms(true);await selectRoom(created.code);
  if(audienceWindow&&!audienceWindow.closed){
   const url=new URL('./presenter.html',location.href);
   url.searchParams.set('room',created.code);if(state.room?.cinema_control_key)url.hash='cinema='+encodeURIComponent(state.room.cinema_control_key);audienceWindow.location.href=url.toString();bindAudienceRealtime();
  }
  msg('liveMessage',(created.reused?'Пустая комната ': 'Новая игра ')+created.code+(created.reused?' уже была подготовлена; повторная копия не создана.':' подготовлена.')+' Подключите участников по QR-коду и нажмите «Начать».');
 }catch(error){msg('liveMessage','Не удалось повторить игру: '+error.message,true)}
 finally{repeatRoomBusy=false;if(state.room)renderLive(state.room)}
}
const pendingRoomControls=new Set();
const controlBusyFor=room=>pendingRoomControls.has(room?.room_id);
async function control(action){
 const room=state.room;
 if(!room?.room_id||controlBusyFor(room))return;
 const roomId=room.room_id,roomCode=state.roomCode,revision=room.control_revision,generation=state.roomChannelGeneration;
 const current=()=>roomCode===state.roomCode&&roomId===state.room?.room_id&&generation===state.roomChannelGeneration;
 // Keep writes serialized in their own room, including if the host returns before an old command completes.
 pendingRoomControls.add(roomId);
 for(const id of ['liveStart','livePause','liveReveal','liveNext','liveFinish','hostPreviewBack'])disable(id,true);
 try{
  if(action==='finish'&&!confirm('Завершить игру?'))return;
  const completingGeography=action==='next'&&state.room.phase==='intermission'&&state.room.activity?.settings?.arcade_mode==='russia_map';
  const completingIntro=action==='next'&&state.room.phase==='intermission'&&state.room.activity?.type==='card_intro';
  if(!revision){await refreshLive();throw Error('Состояние комнаты обновлено. Повторите действие.');}
  let timedOut=false;
  try{
   await boundedRoomRpc('qwiz_party_control_checked',{p_room:roomId,p_action:action,p_revision:revision},
    'Сервер не подтвердил команду за 10 секунд.');
  }catch(error){
   if(!error.roomRequestTimedOut)throw error;
   timedOut=true;
  }
  // Never repeat a write that may already have been applied by the server.
  if(current()){
   if(!timedOut)state.channel?.send({type:'broadcast',event:'phase',payload:{room:roomCode}})?.catch(()=>{});
   const latest=await refreshLive(true);
   if(!current())return;
   if(timedOut){
    if(action!=='start'||latest?.room_id!==roomId||latest.phase==='lobby')
     throw Error('Сервер не подтвердил команду. Проверьте текущую фазу игры перед повторным нажатием.');
    state.channel?.send({type:'broadcast',event:'phase',payload:{room:roomCode}})?.catch(()=>{});
   }
   if(action==='start'){
    if(!latest||latest.room_id!==roomId||latest.phase==='lobby')throw Error('Не удалось подтвердить запуск. Проверьте текущую фазу комнаты перед повторным нажатием.');
    msg('liveMessage','Запуск подтверждён сервером. Комната перешла в этап «'+QwizStage.phaseLabel(latest.phase)+'».');
   }
   if(completingGeography&&state.room?.activity?.type==='round_stats')
    msg('liveMessage','Раунд «Регионы» завершён. На экране идут итоги; следующий этап откроется автоматически.');
   else if(completingIntro&&state.room?.phase==='intermission')
    msg('liveMessage','Испытание запущено. Время отсчитывается на сервере.');
  }
 }catch(e){
  if(current()){
   if(/Состояние игры изменилось/.test(e.message))await refreshLive(true);
   if(current())msg('liveMessage',e.message,true);
  }
 }
 finally{
  pendingRoomControls.delete(roomId);
  if(state.room?.room_id===roomId){roomReadiness(state.room);renderLive(state.room)}
 }
}
let audienceWindow=null,stopAudienceRealtime=null;
function bindAudienceRealtime(){
 stopAudienceRealtime?.();stopAudienceRealtime=null;
 const target=audienceWindow,code=state.roomCode,room=state.room?.room_id;
 if(!target||target.closed||!code||!room||!globalThis.QwizRoomEvents)return;
 stopAudienceRealtime=QwizRoomEvents.projectorHost({target,code,room,
  current:()=>audienceWindow===target&&state.roomCode===code&&state.room?.room_id===room&&!!state.db,
  issue:room=>rpc('qwiz_room_projector_ticket',{p_room:room})});
}
function projection(){const u=new URL('./presenter.html',location.href);if(state.roomCode)u.searchParams.set('room',state.roomCode);if(state.room?.cinema_control_key)u.hash='cinema='+encodeURIComponent(state.room.cinema_control_key);
  try{if(audienceWindow&&!audienceWindow.closed){audienceWindow.location.href=u.toString();bindAudienceRealtime();audienceWindow.focus();return true}
   audienceWindow=window.open(u.toString(),'qwiz_party_public_screen','width=1280,height=760,resizable=yes,scrollbars=yes');
   if(!audienceWindow){msg('liveMessage','Браузер заблокировал отдельный экран. Разрешите всплывающие окна для КВИЗ-ПРИЗ.',true);return false}
   audienceWindow.opener=null;bindAudienceRealtime();return true
  }catch(e){msg('liveMessage','Не удалось открыть экран аудитории: '+e.message,true);return false}}
let copyRoomTimer=null,copyRoomSerial=0;
 async function copyRoom(){
  const code=state.roomCode;if(!code)return;
  const serial=++copyRoomSerial;
  const u=new URL('./',location.href);u.searchParams.set('room',code);
  clearTimeout(copyRoomTimer);
  try{
   await navigator.clipboard.writeText(u.toString());
   if(serial!==copyRoomSerial||state.roomCode!==code)return;
   $('hostCopyStatus').textContent='Скопировано';
   copyRoomTimer=setTimeout(()=>{$('hostCopyStatus').textContent=''},2200);
  }catch{if(serial===copyRoomSerial&&state.roomCode===code)prompt('Ссылка для входа:',u.toString());}
 }

let insightRequest=null, insightHistoryRead=null, insightHistorySerial=0;
const insightRoomReads=new Map();
function insightRoomStatus(message='',error=false){
 const notice=$('insightRoomNotice');
 notice.textContent=message;notice.hidden=!message;notice.classList.toggle('error',error);
}
function insightRoomSnapshot(code,force){
 if(state.room?.code===code&&state.room.phase==='finished'&&state.room.host===true)return Promise.resolve(state.room);
 const cached=insightRoomReads.get(code);
 if(cached&&(!force||!cached.done))return cached.read;
 const entry={done:false};
 entry.read=boundedRoomRpc('qwiz_party_state_read',{p_code:code},'Комната не ответила за 10 секунд.').then(s=>{
  if(s?.code!==code||s.phase!=='finished'||s.host!==true)throw Error('Сохранённые итоги комнаты недоступны.');
  entry.done=true;
  return s;
 }).catch(error=>{if(insightRoomReads.get(code)===entry)insightRoomReads.delete(code);throw error});
 insightRoomReads.set(code,entry);
 return entry.read;
}
async function renderInsightRoom(code,force=false){
 const serial=++insightHistorySerial, target=$('insightRoomResults');
 target.replaceChildren();
 if(!code){insightRoomStatus('Завершённых игр в недавнем архиве нет.');return;}
 insightRoomStatus('Загружаются итоги игры…');
 try{
  const s=await insightRoomSnapshot(code,force);
  if(serial!==insightHistorySerial)return;
  const teams=(s.teams||[]).slice().sort((a,b)=>Number(b.score||0)-Number(a.score||0))
   .map((t,i)=>({label:String(t.name||'Команда'),rank:i+1,score:t.score}));
  const players=(s.public_stats?.players||[]).map((p,i)=>({
   label:String(p.nickname||p.name||'Участник'),rank:p.position||i+1,score:p.score,answers:p.answers,correct:p.correct
  }));
  insightRoomStatus();
  target.innerHTML='<section aria-label="Командный рейтинг"><h3>Команды</h3>'+hostRankRows(teams,'teams')+'</section>'+
   '<section aria-label="Личный рейтинг"><h3>Участники</h3>'+
   (players.length?hostRankRows(players,'players'):'<p class="host-rank-empty">Нет сохранённых личных итогов.</p>')+'</section>';
 }catch(e){if(serial===insightHistorySerial)insightRoomStatus('Не удалось открыть итоги: '+e.message,true)}
}
function loadInsightHistory(force=false){
 if(insightHistoryRead)return insightHistoryRead;
 const picker=$('insightRoom'),reload=$('reloadInsights');
 reload.disabled=true;
 insightHistoryRead=(async()=>{
  try{
   const rooms=(force||!Array.isArray(state.hostRooms)?await readHostRoomList():state.hostRooms).filter(r=>r.phase==='finished');
   const live=state.room;
   if(live?.phase==='finished'&&live.host===true&&!rooms.some(r=>r.code===live.code))rooms.unshift(live);
   const choice=picker.value;
   picker.replaceChildren(...rooms.map(r=>new Option((r.title||'Игра')+' · '+r.code,r.code)));
   $('insightRoomPicker').hidden=!rooms.length;
   if(rooms.some(r=>r.code===choice))picker.value=choice;
   await renderInsightRoom(picker.value,force);
  }catch(e){insightRoomStatus('Не удалось загрузить архив: '+e.message,true)}
  finally{reload.disabled=false;insightHistoryRead=null;}
 })();
 return insightHistoryRead;
}
function setInsightTab(id){
 for(const button of all('[data-insight-tab]')){
  const active=button.dataset.insightTab===id;
  button.setAttribute('aria-pressed',String(active));
  $(button.dataset.insightTab).hidden=!active;
 }
 if(id==='insightHistory')void loadInsightHistory();
}
function loadInsights(){
 if(insightRequest)return insightRequest;
 const reload=$('reloadInsights'),notice=$('insightDataNotice');
 reload.disabled=true;
 notice.hidden=false;notice.textContent='Загружаются результаты…';notice.classList.remove('error');
 insightRequest=(async()=>{
  try{state.insights=await rpc('qwiz_teacher_stats');renderInsights()}
  catch(e){notice.hidden=false;notice.textContent='Не удалось обновить результаты: '+(e?.message||'попробуйте ещё раз');notice.classList.add('error')}
  finally{reload.disabled=false;insightRequest=null}
 })();
 return insightRequest;
}
function renderStudentRanking(){
 const students=state.insights?.students||[], key=$('studentSort').value;
 const rows=students.slice().sort((a,b)=>Number(b[key]||0)-Number(a[key]||0));
 const cell=(label,value)=>'<td role="cell"><span class="insight-cell-label" aria-hidden="true">'+label+'</span><strong>'+value+'</strong></td>';
 const hasAnswers=students.some(x=>Number(x.answers||0)>0);
 $('studentRows').innerHTML=hasAnswers?rows.map((s,i)=>'<tr role="row"><td role="cell" class="insight-rank">'+(i+1)+'</td><th scope="row" role="rowheader" class="insight-person">'+esc(s.name||'Без имени')+'</th><td role="cell" class="insight-group">'+esc(s.group||'Без группы')+'</td>'+
  cell('Комнат',fmt(s.games))+cell('Ответов',fmt(s.answers))+cell('Верных',fmt(s.correct))+cell('Точность',Number(s.answers)>0?fmt(s.accuracy)+'%':'—')+cell('Баллы',fmt(s.score))+'</tr>').join(''):
  '<tr role="row" class="insight-empty"><td role="cell" colspan="8">'+(students.length?'Нет сохранённых ответов — рейтинг не сформирован.':'Пока нет участников и ответов.')+'</td></tr>';
}
function insightBar(label,value,percent,caption=''){
 const width=Math.max(0,Math.min(100,Number(percent)||0));
 return '<div class="insight-bar"><div class="insight-bar-head"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>'+
  '<div class="bar-track" aria-hidden="true"><div class="bar-fill" style="width:'+width+'%"></div></div>'+
  (caption?'<span class="insight-count">'+esc(caption)+'</span>':'')+'</div>';
}
function renderInsights(){
 const d=state.insights||{},overview=d.overview||{},students=d.students||[];
 const savedAnswers=students.reduce((n,x)=>n+Number(x.answers||0),0);
 const missingResults=students.length>0&&savedAnswers===0, notice=$('insightDataNotice');
 notice.hidden=!missingResults;notice.classList.remove('error');
 notice.textContent=missingResults?'Участники зарегистрированы, но ни одного ответа не сохранено. Локальные тесты не записываются в статистику.':'';
 $('insightMetrics').innerHTML=[['Комнат',overview.rooms||0],['Завершено',overview.completed||0],['Студентов',students.length],['Ответов',savedAnswers]]
  .map(([label,value])=>'<div><span>'+label+'</span><strong>'+fmt(value)+'</strong></div>').join('');
 renderStudentRanking();
 const best=students.filter(s=>Number(s.answers)>0).sort((a,b)=>Number(b.correct||0)-Number(a.correct||0)).slice(0,10);
 const max=Math.max(1,...best.map(s=>Number(s.correct||0)));
 const empty='<p class="small-help">Пока нет сохранённых ответов для сравнения.</p>';
 $('studentChart').innerHTML=best.map(s=>insightBar(s.name||'Без имени',fmt(s.correct),100*Number(s.correct||0)/max,'Верных из '+fmt(s.answers))).join('')||empty;
 const bar=(rows,label,fallback)=>rows.filter(x=>Number(x.answers)>0).map(x=>{
  const pct=Math.max(0,Math.min(100,Math.round(100*Number(x.correct||0)/Number(x.answers))));
  return insightBar(String(x[label]||fallback),pct+'%',pct,fmt(x.correct)+' из '+fmt(x.answers)+' ответов');
 }).join('')||empty;
 $('groupChart').innerHTML=bar(d.groups||[],'name','Без группы');
 $('topicChart').innerHTML=bar(d.by_topic||[],'topic','Без темы');
 $('questionChart').innerHTML=bar(d.by_question||[],'prompt','Без названия');
}
async function signOut(){stopAudienceRealtime?.();stopAudienceRealtime=null;await state.db.auth.signOut();location.replace('./')}
function wire(){
 for(const b of all('#cardPalette [data-card],#arcadePalette [data-card]')){
  // Keep the entire visible title: stripping its first word hid "Карта", "Перетягивание" and "Дуэль".
  const label=b.textContent.replace(/\s+/g,' ').trim();
  const iconKey=b.dataset.arcade?'arcade_'+b.dataset.arcade:b.dataset.geo==='russia_map'?'map':null;
  const icon=cardIconSvg(b.dataset.card,iconKey);
  const game=b.closest('#arcadePalette');
  b.innerHTML=game
   ?'<span class="arcade-palette-icon" aria-hidden="true">'+icon+'</span><span>'+esc(label)+'</span>'
   :icon+'<span>'+esc(label)+'</span>';
 }
 for(const b of all('[data-section]'))b.onclick=async()=>{
  const target=b.dataset.section,previous=state.activePage;
  if(target==='rooms'){
   if(previous!=='rooms'){
    if(state.roomCode&&state.room)section('rooms',{loadDirectory:false});
    else await enterHostRooms();
   }
  }else await section(target);
 };
 $('signOut').onclick=()=>{sessionStorage.removeItem(resumeKey);signOut()};
 window.addEventListener('scroll',()=>{if(!restoreScrollQueued){restoreScrollQueued=true;requestAnimationFrame(()=>{restoreScrollQueued=false;savePosition()})}},{passive:true});
 window.addEventListener('pagehide',savePosition);
 $('refreshAll').onclick=refreshWorkspace;
 document.addEventListener('keydown',event=>{if(event.key!=='/'||event.ctrlKey||event.metaKey||event.altKey||event.target.closest('input,textarea,select,[contenteditable="true"]')||document.querySelector('dialog[open]')||state.activePage!=='bank')return;event.preventDefault();$('bankSearch').focus()});
 $('bankSearch').oninput=scheduleBankSearch;
 for(const id of ['bankTopic','bankMode','bankSort'])$(id).onchange=()=>{if(id==='bankTopic')configureBankModes();state.bankOffset=0;loadQuestions()};
 $('topicChips').onclick=e=>{const b=e.target.closest('[data-topic]');if(!b)return;$('bankTopic').value=b.dataset.topic;configureBankModes();state.bankOffset=0;loadQuestions()};
 $('bankPrevious').onclick=()=>{state.bankOffset=Math.max(0,state.bankOffset-state.bankPageSize);loadQuestions()};
 $('bankNext').onclick=()=>{if(state.bankOffset+state.bankPageSize<state.questionTotal){state.bankOffset+=state.bankPageSize;loadQuestions()}};
 $('newTopic').onclick=()=>{$('topicDialog').showModal();$('topicName').focus()};$('topicForm').onsubmit=saveTopic;$('newQuestion').onclick=()=>editQuestion();
 $('bankItems').onclick=e=>{
  const preview=e.target.closest('[data-preview-question]');
  if(preview){previewQuestion(preview.dataset.previewQuestion);return}
  const edit=e.target.closest('[data-edit-question]');
  if(edit)editQuestion(edit.dataset.editQuestion);
 };
 $('editKind').onchange=()=>qeSwitchMode($('editKind').value);
 $('editTopic').onchange=()=>{
  if(state.editingQuestion)return;
  const mode=defaultQuestionMode($('editTopic').value);
  if(mode!==$('editKind').value){$('editKind').value=mode;qeSwitchMode(mode)}
  syncQuestionPublishing();
 };
 $('questionForm').onsubmit=saveQuestion;qeInit();
 $('newBuild').onclick=newBuild;$('generalForm').onsubmit=saveGeneralSettings;$('generalOpenBonusRules').onclick=openGeneralBonusRules;
 QwizStage.decorateControls();
 QwizStage.iconLabel($('studioSound'),QwizStage.audio.enabled?'Звук включён':'Звук выключен',QwizStage.audio.enabled?'volume':'muted');
 $('studioSound').setAttribute('aria-pressed',String(QwizStage.audio.enabled));
 $('studioSound').onclick=async()=>{const enabled=await QwizStage.audio.toggle();$('studioSound').setAttribute('aria-pressed',String(enabled));QwizStage.iconLabel($('studioSound'),enabled?'Звук включён':'Звук выключен',enabled?'volume':'muted')};
 $('cardSoundPreview').onclick=async()=>{if(!QwizStage.audio.enabled)await QwizStage.audio.toggle();await QwizStage.audio.unlock();QwizStage.audio.play($('cardSound').value)};
 $('showBuildLibrary').onclick=()=>{
  requestedBuildSerial++;setBuilderView(false);window.scrollTo(0,0);
  ($('resumeBuildDraft').hidden?$('newBuild'):$('resumeBuildDraft')).focus();
 };
 $('resumeBuildDraft').onclick=()=>{requestedBuildSerial++;setBuilderView(true);$('showBuildLibrary').focus()};
 $('renameBuild').onclick=()=>{const input=$('buildTitle');input.focus();input.setSelectionRange(input.value.length,input.value.length)};
 $('buildRounds').addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('gamesPalette').hidden&&(e.target===$('openGamesPalette')||$('gamesPalette').contains(e.target))){setCardPaletteOpen(false);$('openGamesPalette').focus()}
 });
 const addAndFocus=(type,mode)=>{
  const added=appendCard(type,mode);
  if(!added)return;
  if(mode==='russia_map'){
   added.title='География России · карта 89 субъектов';added.icon='map';
   added.topic_id=state.topics.find(t=>t.name==='География России')?.id||null;
   added.settings={...added.settings,arcade_mode:mode,geo_count:15,geo_modes:[]};
   window.QwizBonusSettings.inherit(state.cards.filter(c=>c!==added),added);applyCommonToCard(added);
   renderCards();
  }
  setCardPaletteOpen(false);
  const focused=$('roundCards').querySelector('.round-card.is-selected');
  focused?.focus({preventScroll:true});focused?.scrollIntoView({block:'nearest'});
 };
 $('cardPalette').onclick=e=>{const b=e.target.closest('[data-card]');if(b)addAndFocus(b.dataset.card)};
 $('openGamesPalette').onclick=()=>setCardPaletteOpen($('gamesPalette').hidden);
 $('arcadePalette').onclick=e=>{const b=e.target.closest('[data-arcade],[data-geo]');if(b)addAndFocus(b.dataset.card,b.dataset.geo||b.dataset.arcade)};
 let lastCardTap=null;
 $('roundCards').onclick=e=>{
  if(e.target.closest('button,a,input,select,textarea'))lastCardTap=null;
  const play=e.target.closest('[data-play-card]');if(play){playCardPreview(Number(play.dataset.playCard));return}
  const edit=e.target.closest('[data-edit-card]');if(edit){editCard(Number(edit.dataset.editCard));return}
  const copy=e.target.closest('[data-duplicate-card]');if(copy){duplicateCard(Number(copy.dataset.duplicateCard));return}
  const del=e.target.closest('[data-delete-card]');if(del){const i=Number(del.dataset.deleteCard),c=state.cards[i];if(c&&confirm('Удалить раунд «'+c.title+'» из сборки? Для сохранения изменений нажмите «Сохранить сборку».')){if(state.selectedCard===c)state.selectedCard=null;state.cards.splice(i,1);renderCards();$('roundCards').querySelector('.round-card[data-index="'+Math.min(i,state.cards.length-1)+'"]')?.focus({preventScroll:true});msg('buildMessage','Раунд удалён из конструктора. Сохраните сборку, чтобы применить изменения.')}return}
  const move=e.target.closest('[data-move]');if(move){
   const [a,d]=move.dataset.move.split(':').map(Number);moveCard(a,a+d);
   const moved=$('roundCards').querySelector('.round-card[data-index="'+(a+d)+'"]');
   const next=moved?.querySelector('[data-move="'+(a+d)+':'+d+'"]:not(:disabled)');
   (next||moved)?.focus({preventScroll:true});return;
  }
  const element=e.target.closest('.round-card');
  if(element&&!e.target.closest('button,a,input,select,textarea')){
   const index=Number(element.dataset.index),ref=state.cards[index],now=performance.now();
   const secondTap=lastCardTap?.ref===ref&&now-lastCardTap.time<=550;
   if(e.detail>=2||secondTap){lastCardTap=null;selectCard(index);editCard(index)}
   else{lastCardTap={ref,time:now};selectCard(index)}
  }
 };
 $('roundCards').addEventListener('keydown',e=>{
  if(!e.target.matches('.round-card')||(e.key!=='Enter'&&e.key!==' '))return;
  e.preventDefault();
  if(e.shiftKey&&e.key==='Enter')editCard(Number(e.target.dataset.index));
  else selectCard(Number(e.target.dataset.index));
 });
 $('roundCards').addEventListener('dragstart',e=>{if(e.target.closest('button,summary')){e.preventDefault();return}const x=e.target.closest('.round-card');if(!x||x.dataset.type==='finale')return;
 state.dragFrom=Number(x.dataset.index);x.classList.add('dragging');e.dataTransfer.effectAllowed='move'});
 $('roundCards').addEventListener('dragover',e=>{const x=e.target.closest('.round-card');if(!x||x.dataset.type==='finale')return;e.preventDefault();x.classList.add('drop-here')});
 $('roundCards').addEventListener('dragleave',e=>e.target.closest('.round-card')?.classList.remove('drop-here'));
 $('roundCards').addEventListener('drop',e=>{const x=e.target.closest('.round-card');if(!x)return;e.preventDefault();
 if(state.dragFrom!==null)moveCard(state.dragFrom,Number(x.dataset.index));state.dragFrom=null});
 $('roundCards').addEventListener('dragend',()=>{state.dragFrom=null;all('.round-card').forEach(x=>x.classList.remove('dragging','drop-here'))});
 for(const button of all('[data-build-tab]'))button.onclick=()=>setBuildEditorTab(button.dataset.buildTab);
 $('buildTitle').addEventListener('input',()=>{updateBuildToolbar();if(state.editorTab==='check')renderBuildCheck()});
 window.QwizBonusSettings.bind(()=>state.cards,(changes)=>{if(changes){Object.assign(commonSettings().bonus,changes);state.cards.forEach(applyCommonToCard)}updateBuildToolbar();buildSaveNotice('Изменения пока только в редакторе. Сохраните сборку, чтобы применить их.')},()=>commonSettings().bonus);
 $('buildCheckCards').onclick=e=>{
  const target=e.target.closest('[data-fix-build-card]');if(!target)return;
  const i=Number(target.dataset.fixBuildCard);
  if(target.hasAttribute('data-fix-bonus')){
   setBuildEditorTab('bonuses');
   const row=$('buildBonusRows').querySelector('[data-bonus-card="'+i+'"]');
   if(row){row.open=true;(row.querySelector('input:invalid, input')||$('buildSharedBonusFields').querySelector('input'))?.focus()}
  }else{setBuildEditorTab('rounds');editCard(i)}
 };
 $('buildTry').onclick=startBuildPreview;
 $('buildGoLaunch').onclick=goFromBuildToLaunch;
 $('cardForm').onsubmit=saveCard;$('saveBuild').onclick=saveBuild;
 $('savedBuilds').onclick=e=>{const copy=e.target.closest('[data-copy-build]');if(copy){void copySavedBuild(copy);return}
  const d=e.target.closest('[data-delete-build]');if(d){deleteBuild(d.dataset.deleteBuild);return}
  const b=e.target.closest('[data-load-build]');if(b&&!$('saveBuild').disabled){if(b.dataset.loadBuild===state.buildId&&state.cards.length){$('resumeBuildDraft').click();return}if(!mayReplaceBuild())return;state.editorTab='rounds';void loadBuild(b.dataset.loadBuild).then(opened=>{if(opened)$('showBuildLibrary').focus({preventScroll:true})})}};
 $('launchButton').onclick=()=>launch(false);$('restartLaunchButton').onclick=()=>launch(true);$('reloadRooms').onclick=loadRooms;
 $('launchBuild').addEventListener('change',()=>void previewLaunchBuild());
 $('launchPlanEdit').onclick=()=>{if($('launchBuild').value&&mayReplaceBuild())void loadBuild($('launchBuild').value)};
 // Team setup handlers are owned by workspace-teams.js; no duplicate listeners here.
 $('hostRoomList').onclick=e=>{if(e.target.closest('#clearFinishedArchive')){void clearFinishedArchive();return}const d=e.target.closest('[data-delete-room]');if(d){deleteRoom(d.dataset.deleteRoom);return}
  const b=e.target.closest('[data-room]');if(b)selectRoom(b.dataset.room)};
 $('moderatorSlides').addEventListener('click',event=>{
  const tile=event.target.closest('[data-host-slide]');
  if(tile)chooseModeratorSlide(Number(tile.dataset.hostSlide));
 });
 $('hostPreviewBack').onclick=()=>control('back');
 $('liveStart').onclick=()=>{if(state.room?.phase==='finished'){void repeatFinishedRoom();return;}projection();control('start')};$('liveReveal').onclick=()=>control('reveal');
 $('liveNext').onclick=()=>control('next');$('livePause').onclick=()=>control(state.room?.paused?'resume':'pause');$('liveFinish').onclick=()=>control('finish');
 $('hostProjectorSound').onclick=()=>updateProjectorPreferences({sound_enabled:!projectorPrefs.sound_enabled});
 $('hostProjectorMusic').onclick=()=>updateProjectorPreferences({music_enabled:!projectorPrefs.music_enabled});
 wireProjectorVolume();
 $('copyRoomUrl').onclick=copyRoom;$('showPublicScreen').onclick=projection;$('showRoomProjection').onclick=projection;
 $('hostRetryAudio').onclick=()=>void loadProjectorPreferences();
 $('hostBackRooms').onclick=()=>{
  showRoomDirectory({deliberate:true});
  $('hostRoomDirectory').focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});
  if(!state.roomsDirectoryLoaded)void loadRooms();
 };
 $('buildTeamSimulation').addEventListener('toggle',()=>{
  if(!$('buildTeamSimulation').open||$('teamLabStage').hidden===false||!state.buildId)return;
  const pick=$('teamLabBuild');
  if(!pick.disabled&&Array.from(pick.options).some(o=>o.value===String(state.buildId)))pick.value=String(state.buildId);
 });
 $('hostShowRanks').onclick=()=>{
  $('hostRankSearch').value='';
  renderFullHostRanks();
  $('hostRanksDialog').showModal();
 };
 $('hostRankSearch').oninput=renderFullHostRanks;
 $('reloadInsights').onclick=()=>$('insightHistory').hidden?loadInsights():loadInsightHistory(true);$('studentSort').onchange=renderStudentRanking;
 $('insightRoom').onchange=e=>renderInsightRoom(e.target.value);
 for(const b of all('[data-insight-tab]'))b.onclick=()=>setInsightTab(b.dataset.insightTab);
 for(const b of all('[data-close]'))b.onclick=()=>$(b.dataset.close).close();
 for(const dialog of all('dialog'))dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
}
// Simulator catalog is independent of live-room and team-manager boot.
function initTeamLab(){
 const lab=window.QwizTeamLab;
 if(!lab?.init){
  const select=$('teamLabBuild');select.replaceChildren(new Option('Модуль теста недоступен',''));
  select.disabled=true;$('teamLabStart').disabled=true;
  $('teamLabMessage').textContent='Не удалось загрузить скрипт симулятора. Проверьте подключение и обновите страницу.';
  $('teamLabMessage').classList.add('error');
  $('teamLabRetry').hidden=false;
  $('teamLabRetry').addEventListener('click',()=>location.reload());
  return;
 }
 lab.init({
  ready:()=>state.buildsReady,
  builds:()=>state.builds,
  build:id=>studio('build_get',{id}),
  questions:card=>loadSandboxQuestions(card),
  catalog:()=>rpc('qwiz_geo_catalog'),
  map:()=>window.QwizGeo.loadMap(),
  reload:async()=>{
   if(!state.db)throw Error('Соединение с базой недоступно.');
   const result=await studio('overview');
   state.topics=result.topics||[];state.builds=result.builds||[];
   state.buildsReady=true;updateSelectors();renderTopics();renderBuilds();
   lab.refreshBuilds();
  }
 });
}
function workspaceReady(){document.documentElement.classList.remove('studio-starting');$('workspaceLoading').hidden=true}
async function init(){
 // Read before wiring listeners or awaiting Supabase. The previous code overwrote
 // sessionStorage with the default 'bank' state during initial scroll/layout.
 const savedBeforeBoot=readPosition();
 restoringView=true;
 initTeamLab();
 wire();
 fillSelect($('bankMode'),flagModes.map(([id,title])=>[id,title]),'Все механики');
 configureQuestionModes();
 $('editKind').value=generalMode('single');

 if(!window.supabase?.createClient){
  connection('error','Не удалось подключиться');
  window.QwizTeamLab?.loadError('Не загрузилась библиотека подключения к Supabase.');
  workspaceReady();return;
 }
 state.db=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
 try{const {data:{session}}=await state.db.auth.getSession();if(!session)throw Error('Войдите как преподаватель на главной.');
  if(!await rpc('org_quiz_is_admin_check'))throw Error('У вас нет прав преподавателя.');
  state.accountId=session.user?.id||null;
  connection('ready','Кабинет подключён');
  // Local timeout changes the UI only, and never polls the API.
  const buildsLoadingTimeout=setTimeout(()=>{
   if(!state.buildsReady)window.QwizTeamLab?.loadError('Сервер не ответил за 15 секунд.');
  },15000);
  try{await overview({loadBank:false})}finally{clearTimeout(buildsLoadingTimeout)}
  const hash=location.hash.slice(1);
  const requested=new URLSearchParams(location.search).get('room')?.toUpperCase();
  // A direct room link or an explicit different section overrides the
  // previous screen. In Rooms, remember the last successful teacher room.
  if(validHostRoom(requested)){
   await enterHostRooms(null,requested);
  }else if(workspaceSections.includes(hash)&&hash!==savedBeforeBoot?.section){
   if(hash==='rooms')await enterHostRooms();else await section(hash);
  }else if(savedBeforeBoot){
   await restorePosition(savedBeforeBoot);
  }else if(storedHostRoom()||previousHostRoomCode()){
   await enterHostRooms();
  }else await loadQuestions();
  restoringView=false;savePosition();
  const hostPoll=()=>{
   const cadence=6500+Math.floor(Math.random()*700);
   const tick=()=>{
    if(state.roomCode&&!document.hidden&&navigator.onLine){
     const age=Date.now()-(state.hostRoomVerifiedAt||0);
     const noise=window.QwizNoiseRound?.isNoise(state.room)&&window.QwizNoiseRound.healthy('host',state.roomCode);
     const interval=noise?14000:(globalThis.QwizArcade?.voteWatchDelay?.('host',state.roomCode,cadence,age)??cadence);
     if(!state.hostRoomError&&age>=0&&age<interval){state.roomTimer=setTimeout(tick,interval-age);return;}
     refreshLive(false,true);
    }
    hostPoll();
   };
   state.roomTimer=setTimeout(tick,cadence);
  };
  hostPoll();
  document.addEventListener('qwiz-noise-boundary',e=>{if(e.detail?.role==='host'&&e.detail.code===state.roomCode)scheduleRoomRefresh();});
  setInterval(()=>{
   const s=state.room;
   if(!s||document.hidden||s.paused)return;
   if(s.phase==='intermission'&&['card_intro','intro','round_stats'].includes(s.activity?.type)){
    const deadline=Date.parse(s.ends_at);
    if(!Number.isFinite(deadline))return;
    const left=Math.max(0,Math.ceil((deadline-Date.now()-state.clockOffset)/1000));
    const clock=$('hostRulesClock');
    if(clock&&clock.textContent!==String(left))clock.textContent=left;
    if(left===0)refreshHostDeadline(s);
   }else if(['question','result'].includes(s.phase)){
    if(QwizStage.updateClock(s,state.clockOffset,document,'liveTimer')===0)refreshHostDeadline(s);
   }else if(s.phase==='countdown'&&Date.parse(s.ends_at)<=Date.now()+state.clockOffset){
    refreshHostDeadline(s);
   }
  },250);
  const resumeHostRead=()=>{if(state.roomCode&&!document.hidden&&navigator.onLine)refreshLive(false,true);};
  document.addEventListener('visibilitychange',resumeHostRead);
  window.addEventListener('offline',()=>{state.connectionEpoch=(state.connectionEpoch||0)+1;state.hostRoomVerifiedAt=null;state.hostSnapshotController?.abort();if(roomEventTimer)clearTimeout(roomEventTimer);roomEventTimer=null;});
  window.addEventListener('online',resumeHostRead);
  }catch(e){
  restoringView=false;connection('error',e.message);
  if(!state.buildsReady)window.QwizTeamLab?.loadError(e.message);
  $('bankItems').innerHTML='<div class="empty">'+esc(e.message)+' <a href="./">Вернуться ко входу</a></div>'
 }
 finally{workspaceReady()}
}
window.addEventListener('DOMContentLoaded',init);
