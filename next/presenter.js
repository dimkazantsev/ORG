'use strict';
// Public audience screen. Never asks for the teacher's login or answer keys.
// The shared room code grants READ-ONLY projection, not administrative control.
const SUPABASE_URL='https://vwsoergltegncrretxnz.supabase.co';
const KEY='sb_publishable_7R9F_vBvgg2AsfgRJyRIsQ_j2nljGKI';
const query=new URLSearchParams(location.search);
const cardPreview=window.parent!==window&&query.get('card-preview')==='1';
let room=cardPreview?'':query.get('room')?.trim().toUpperCase()||'';
const $=id=>document.getElementById(id);
const escapeText=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Saved-room labels can be legacy; projector must display the same name as phones.
const ARCADE_VISIBLE_NAMES={tug:'Тап-баттл',blitz:'Русская рулетка',captain:'Дуэль капитанов',sequence_memory:'Секретный код'};
const screenArcadeActivity=a=>{const mode=a?.settings?.arcade_mode||a?.settings?.queued_settings?.arcade_mode;return mode&&ARCADE_VISIBLE_NAMES[mode]?{...a,title:ARCADE_VISIBLE_NAMES[mode],icon:mode==='blitz'?'arcade_roulette':a.icon}:a};
const ctx={client:null,last:null,channel:null,local:null,checking:false,timer:null,previousQuestion:-2,finalStep:0,finalTimer:null,sound:false,audio:null,lastReleaseAttempt:0,verifiedAt:null,offset:0,renderKey:''};
const seconds=t=>Math.max(0,Math.ceil((Date.parse(t)-Date.now()-ctx.offset)/1000))||0;
function setCaption(id,value){const el=$(id),next=String(value);if(el&&el.textContent!==next)el.textContent=next}
function showError(s){$('projectionError').textContent=s;$('projectionError').hidden=false}
function clearError(){$('projectionError').hidden=true}
function qr(div,url,size=240){if(typeof QRCode==='function'&&div){div.replaceChildren();new QRCode(div,{text:url,width:size,height:size,colorLight:'#fff',colorDark:'#342257',correctLevel:QRCode.CorrectLevel.M})}}
function makeRoomQrExpandable(node,code){
 if(!node)return;
 node.setAttribute('role','button');node.setAttribute('tabindex','0');
 node.setAttribute('aria-label','Увеличить общий QR-код комнаты');
 node.onclick=()=>openJoinQr(code);
 node.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openJoinQr(code)}};
}
function link(code){const u=new URL('./',location.href);u.searchParams.set('room',code);return u.toString()}
const recentRoomKey='qwiz-presenter-recent-room';
const roomPattern=/^[A-F0-9]{8}$/;
function joinHref(code=''){return roomPattern.test(code||'')?link(code):new URL('./',location.href).toString()}
function rememberRoom(code){
 try{if(roomPattern.test(code||''))sessionStorage.setItem(recentRoomKey,code)}
 catch{}
}
function openJoinQr(code=''){
 const href=joinHref(code),dialog=$('projectionQrDialog');
 qr($('projectionQrZoom'),href);
 $('projectionQrRoom').textContent=roomPattern.test(code||'')?code:'пока не создан';
 $('projectionQrLink').href=href;
 $('projectionQrLink').textContent=href;
 $('projectionQrCopyStatus').textContent='';
 if(!dialog.open)dialog.showModal();
}
function setup({manualRecovery=false}={}){
 $('projectionRoom').textContent='';
 $('projectionJoinQr').hidden=true;
 const root=$('projectionMain');
 root.innerHTML='<section class="projection-setup"><div class="projection-eyebrow">КВИЗ-ПРИЗ / ЭКРАН АУДИТОРИИ</div>'+
 '<h1>Присоединяйтесь к игре!</h1><p>'+(manualRecovery?'Укажите другой код комнаты, чтобы вернуться к игре.':'Наведите камеру телефона на QR-код. Код комнаты появится автоматически, когда преподаватель создаст игру.')+'</p>'+
 '<div class="projection-setup-grid"><section class="projection-setup-form" aria-labelledby="projectionActiveTitle">'+
 '<div class="projection-current-room"><span id="projectionActiveTitle" class="projection-active-label">ТЕКУЩАЯ ИГРА</span>'+
 '<strong id="projectionActiveCode" class="projection-active-code" aria-live="polite">— — — — — — — —</strong>'+
 '<span id="projectionActiveName" class="projection-active-name">Комната ещё не создана</span></div>'+
 '<button id="projectionOpenGame" type="button" disabled>Открыть игру →</button>'+
 '<p id="projectionAutoStatus" class="projection-auto-status" role="status" aria-live="polite">Ожидаем запуска игры преподавателем. QR уже доступен.</p>'+
 '<details class="projection-manual-choice"><summary>Выбрать другую комнату вручную</summary><form id="projectionJoin" class="projection-switch-form"><label for="projectionCode">Код другой комнаты</label>'+
 '<div class="projection-switch-row"><input id="projectionCode" maxlength="8" pattern="[A-Fa-f0-9]{8}" placeholder="Код комнаты" autocomplete="off" spellcheck="false" inputmode="text">'+
 '<button type="submit">Переключиться</button></div>'+
 '<span id="projectionInputStatus" role="status" aria-live="polite">Вводить код для QR не требуется.</span></form></details></section>'+
 '<aside class="projection-quick-qr" aria-labelledby="projectionSetupQrTitle"><span class="projection-quick-qr-eyebrow">БЫСТРЫЙ ВХОД</span>'+
 '<h2 id="projectionSetupQrTitle">Подключиться с телефона</h2>'+
 '<button type="button" id="projectionSetupQrOpen" class="projection-quick-qr-button" aria-label="Увеличить QR-код входа в игру">'+
 '<span id="projectionSetupQrImage" class="projection-quick-qr-image"></span>'+
 '<span id="projectionSetupQrZoomLabel" class="projection-quick-qr-action">Увеличить QR ↗</span></button>'+
 '<p id="projectionSetupQrHint" class="projection-quick-qr-hint">QR открыт сразу. Когда появится игра, ссылка обновится автоматически.</p>'+
 '<a id="projectionSetupQrLink" class="projection-quick-qr-link" target="_blank" rel="noopener">Открыть ссылку игрока ↗</a></aside></div></section>';
 const input=$('projectionCode'),status=$('projectionInputStatus'),hint=$('projectionSetupQrHint');
 let selectedCode='',manualPinned=false,checking=false,manualRequest=0,autoRequest=0;
 let renderedHref='';
 function paintQr(){
  const href=joinHref(selectedCode);
  if(href===renderedHref)return;
  renderedHref=href;
  qr($('projectionSetupQrImage'),href);
  $('projectionSetupQrLink').href=href;
  hint.textContent=selectedCode
   ?'Сканируйте: телефон откроет комнату '+selectedCode+'.'
   :manualRecovery?'QR ведёт на страницу входа. После проверки нового кода он откроет выбранную комнату.':'QR работает без кода и открывает вход в КВИЗ-ПРИЗ. Ссылка обновится при создании игры.';
 }
 function showRoom(code,title='',source='auto'){
  if(!roomPattern.test(code||''))return;
  selectedCode=code;rememberRoom(code);
  $('projectionActiveCode').textContent=code;
  $('projectionActiveName').textContent=title||'Игра доступна';
  $('projectionOpenGame').disabled=false;
  $('projectionAutoStatus').textContent=source==='manual'
   ?'Комната выбрана вручную. QR обновлён.'
   :'Комната найдена автоматически. QR ведёт прямо в неё.';
  paintQr();
 }
 function clearAuto(){
  if(manualPinned)return;
  selectedCode='';
  $('projectionActiveCode').textContent='— — — — — — — —';
  $('projectionActiveName').textContent='Комната ещё не создана';
  $('projectionOpenGame').disabled=true;
  $('projectionAutoStatus').textContent='Ожидаем запуска игры преподавателем. QR уже доступен.';
  paintQr();
 }
 function client(){
  if(!window.supabase?.createClient)return null;
  if(!ctx.client)ctx.client=window.supabase.createClient(SUPABASE_URL,KEY);
  return ctx.client;
 }
 async function discover(){
  if(manualPinned||checking||document.hidden)return;
  const api=client();if(!api){$('projectionAutoStatus').textContent='Нет связи с сервером. Общий QR доступен.';return}
  checking=true;const stamp=++autoRequest;
  try{
   const {data,error}=await api.rpc('qwiz_audience_active_room');
   if(stamp!==autoRequest||manualPinned)return;
   if(error)throw Error(error.message||'Сервис недоступен');
   if(data&&roomPattern.test(data.code)&&data.phase!=='finished')showRoom(data.code,data.title);
   else clearAuto();
  }catch(e){
   if(!selectedCode&&!manualPinned)$('projectionAutoStatus').textContent='Нет связи с комнатами. Общий QR работает, попробуем снова.';
  }finally{checking=false}
 }
 $('projectionOpenGame').onclick=()=>{
  if(!roomPattern.test(selectedCode))return;
  const next=new URL(location.href);next.searchParams.set('room',selectedCode);location.assign(next.toString());
 };
 $('projectionSetupQrOpen').onclick=()=>openJoinQr(selectedCode);
 input.oninput=e=>{e.target.value=e.target.value.toUpperCase().replace(/[^A-F0-9]/g,'');status.textContent='Ввод не влияет на QR текущей игры.'};
 $('projectionJoin').onsubmit=async e=>{
  e.preventDefault();const code=input.value.trim();
  if(!roomPattern.test(code)){status.textContent='Укажите код из 8 символов.';return}
  const api=client();if(!api){status.textContent='Подключение к серверу недоступно.';return}
  const stamp=++manualRequest;status.textContent='Проверяем другую комнату…';
  try{
   let {data,error}=await api.rpc('qwiz_party_projection_read',{p_code:code});
   if(error?.code==='PGRST202'||error?.code==='42883')({data,error}=await api.rpc('qwiz_party_projection',{p_code:code}));
   if(stamp!==manualRequest||input.value!==code)return;
   if(error||!data||data.code!==code||data.phase==='finished')throw Error('Комната недоступна');
   manualPinned=true;showRoom(code,data.title,'manual');status.textContent='Комната выбрана. Можно открыть игру или сканировать QR.';
  }catch{if(stamp===manualRequest)status.textContent='Комната не найдена или уже завершена.'}
 };
 paintQr(); // Always draw a useful QR immediately, without entering a code.
 if(manualRecovery){
  root.querySelector('.projection-manual-choice').open=true;
  $('projectionAutoStatus').textContent='Не знаете код?';
  const auto=document.createElement('a');auto.href=location.href;auto.textContent='Найти игру автоматически';
  $('projectionAutoStatus').append(' ',auto);
  input.focus({preventScroll:true});
 }else{
  void discover();
  setInterval(discover,8000); // Lightweight one-RPC check, only on the setup screen.
 }
}
function tone(kind){QwizStage.audio.play(kind==='end'?'timeup':kind)}
function ranking(rows,key){
 const first=(rows||[]).slice(0,100);
 return '<ol class="projection-ranking">'+first.map((x,i)=>'<li><span class="projection-rank">'+(i+1)+'</span>'+
 '<strong>'+escapeText(x[key]||'Игрок')+'</strong><b>'+Math.round(Number(x.score||0)).toLocaleString('ru-RU',{maximumFractionDigits:0})+'</b></li>').join('')+'</ol>';
}
function questionStats(rows){return QwizStage.questionStats(rows)}
function automaticRoundStandings(state){
 const d=state.round_results||{},teams=d.teams||[],players=d.players||[],reward=d.reward;
 const rewardBanner=reward?'<div class="projection-reward-banner is-'+(reward.tone==='harm'?'harm':'boost')+'">'+
 '<strong>'+(reward.tone==='harm'?'Красный манёвр':'Зелёный маршрут')+' · '+escapeText(reward.title)+'</strong>'+
 '<span>'+(reward.tone==='harm'?'Против команды ':'Для команды ')+escapeText(reward.target)+'</span></div>':'';
 // On a short 720p projector display the leading rows at a readable scale.
 // All participants retain their complete individual scoreboard on their own device.
 const displayLimit=window.innerWidth<=800?3:window.innerHeight<600?3:window.innerHeight<900?5:8;
 const modeTitle=QwizStage.miniGameRules[d.mode]?.title;
 const modeSubtitle=d.mode==='blitz'?'Русская рулетка · продолжение игры':d.mode==='captain'?'Дуэль капитанов · найденные пары':d.mode==='tug'?'Тап-баттл · нажатия команды':modeTitle;
 const teamNames=new Map((state.teams||[]).map(t=>[String(t.id),String(t.name||'')])); 
 const list=(rows,unit)=>!rows.length?'<p class="round-empty">Результаты пока недоступны</p>':'<ol class="projection-round-leaders">'+rows.slice(0,displayLimit).map((r,i)=>
 '<li class="'+(QwizStage.explicitRank(r.rank,i)===1?'is-leader':'')+'"><span>'+QwizStage.explicitRank(r.rank,i)+'</span><strong>'+escapeText(r.nickname||r.name||'Участник')+
 (unit==='players'&&(r.team_name||teamNames.get(String(r.team_id||'')))?'<small class="projection-player-team">Команда: '+escapeText(r.team_name||teamNames.get(String(r.team_id)))+'</small>':'')+
 '</strong><b'+(String(Math.abs(Math.round(Number(r.score||0)))).length>=10?' class="is-long-score"':'')+'>'+
 Math.round(Number(r.score||0)).toLocaleString('ru-RU',{maximumFractionDigits:0})+'</b></li>').join('')+'</ol>'+
 (rows.length>displayLimit?'<p class="projection-rank-more">Ещё '+(rows.length-displayLimit)+' · в рейтинге</p>':'');
 $('projectionMain').innerHTML='<section class="projection-round-results" aria-label="Результаты завершённого раунда">'+
 '<span class="projection-eyebrow">'+(modeTitle?'МИНИ-ИГРА ЗАВЕРШЕНА':'КОМАНДНЫЙ И ЛИЧНЫЙ РЕЙТИНГ')+'</span><h1>'+(modeTitle?'Итоги мини-игры':'Итоги раунда')+'</h1>'+
 (modeSubtitle?'<p class="round-results-note">'+escapeText(modeSubtitle)+'</p>':'')+rewardBanner+
 '<div class="projection-round-columns"><section aria-label="Результаты команд"><h2>Команды <small>· '+escapeText(d.team_unit||'очки')+'</small></h2>'+QwizStage.teamMatrix(teams)+'</section>'+
 '<section aria-label="Результаты участников"><h2>Участники <small>· '+escapeText(d.player_unit||'баллы')+'</small></h2>'+list(players,'players')+'</section></div>'+
 '<p>Следующий этап через <strong id="projectorResultCountdown">'+(state.ends_at?seconds(state.ends_at):'—')+'</strong> сек.</p></section>';
}
function roundIntroScene(state){
 const mode=state.activity?.settings?.arcade_mode||state.activity?.settings?.queued_settings?.arcade_mode;
 if(QwizStage.miniGameRules[mode]){$('projectionMain').innerHTML=QwizStage.miniRulesMarkup(mode,seconds(state.ends_at),'countdownNumber');return;}
 const {title,art}=QwizStage.roundPresentation(state);
 $('projectionMain').innerHTML='<section class="projection-intro-card" aria-label="Представление следующего раунда">'+
 '<span class="projection-eyebrow">СЛЕДУЮЩИЙ РАУНД</span><div class="projection-intro-orbit'+(art.includes('round-topic-cover')?' is-topic-cover':'')+'" aria-hidden="true">'+
 art+
 '</div><h1>'+escapeText(title)+'</h1><p>Готовьтесь к новому испытанию</p>'+
 '<div class="countdown-number" id="countdownNumber">'+(Number(seconds(state.ends_at))>0?seconds(state.ends_at):'Начинаем!')+'</div></section>';
}
function finalShow(state){
 const teams=state.teams||[],players=state.players||[],stats=state.question_stats||[];
 const answered=stats.reduce((sum,x)=>sum+Number(x.answered||0),0);
 const correct=stats.reduce((sum,x)=>sum+Number(x.correct||0),0);
 const accuracy=answered?Math.round(correct*100/answered):0;
 const title=state.activity?.title&&state.activity.title!=='Финал игры'?state.activity.title:'Вот это была игра!';
 // Never squeeze an entire 40-player roster into a brief projector finale.
 // The full results remain on participant devices; the public screen highlights leaders.
 const limit=window.innerWidth<=800?3:window.innerHeight<900?4:6;
 // The finale uses the same score row for teams and players, without the
 // round-only habitat/score matrix. Keep all teams and preserve server rank.
 $('projectionMain').innerHTML='<section class="projection-finale projection-finale-compact" aria-label="Итоги всей игры">'+
  '<div class="finale-heading"><div><span class="projection-eyebrow">КВИЗ-ПРИЗ / ФИНАЛ</span><h1>'+escapeText(title)+
  '</h1><p>'+escapeText(state.title||'Квиз')+' · '+QwizStage.countLabel(teams.length,{one:'команда',few:'команды',many:'команд'})+' · '+QwizStage.countLabel(players.length,{one:'участник',few:'участника',many:'участников'})+'</p></div>'+
  '<div class="finale-trophy" aria-hidden="true"><svg viewBox="0 0 168 148" fill="none"><defs><linearGradient id="qwizCupGrad" x1="25" y1="0" x2="150" y2="130"><stop stop-color="#d1a3ff"/><stop offset=".55" stop-color="#9e62ef"/><stop offset="1" stop-color="#6c39d0"/></linearGradient></defs><path d="M47 24h74v47c0 28-18 46-37 46S47 99 47 71V24Z" fill="url(#qwizCupGrad)" stroke="#fff" stroke-width="3"/><path d="M47 36H23v13c0 26 13 38 33 38M121 36h24v13c0 26-13 38-33 38" stroke="#b58aeb" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="M84 116v15m-23 3h46" stroke="#8148cc" stroke-width="10" stroke-linecap="round"/><path d="m84 45 7 14 15 2-11 11 3 16-14-7-14 7 3-16-11-11 15-2Z" fill="#fff3c9"/></svg></div></div>'+
  '<div class="finale-summary"><div><i aria-hidden="true">?</i><strong>'+stats.length+'</strong><span>'+({one:'вопрос',few:'вопроса',many:'вопросов'})[new Intl.PluralRules('ru').select(stats.length)]+'</span></div>'+
  '<div><i aria-hidden="true">♙</i><strong>'+answered+'</strong><span>'+({one:'ответ',few:'ответа',many:'ответов'})[new Intl.PluralRules('ru').select(answered)]+' участников</span></div>'+
  '<div><i aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></i><strong>'+accuracy+'%</strong><span>верных ответов</span></div></div>'+
  '<div class="projection-round-columns finale-rank-columns'+(teams.length>6?' is-dense':'')+'"><section class="stage-team-results"><h2><span class="finale-heading-icon" aria-hidden="true">♛</span>Рейтинг команд</h2><p class="finale-panel-caption">Финальные результаты игры</p>' +QwizStage.rankingList(teams,{isTeam:true,dense:true})+'</section>'+
  '<section class="stage-player-results"><h2><span class="finale-heading-icon" aria-hidden="true">♙</span>Личный рейтинг</h2><p class="finale-panel-caption">Финальные результаты участников</p>' +QwizStage.rankingList(players,{limit})+'</section></div>'+
  '<p class="projection-final-footnote">Полная статистика игры доступна каждому участнику на его устройстве.</p>'+
  // Preserve the original detailed report for optional post-game review.
  // It is collapsed during the short, readable public finale.
  '<details class="projection-finale-report"><summary>Подробные итоги · все команды, игроки и вопросы</summary>'+
  '<div class="projection-finale-report-content"><section class="stage-team-results"><h2>Все команды</h2>'+
   QwizStage.rankingList(teams,{isTeam:true,dense:true,showTime:true})+'</section>'+
  '<section class="stage-player-results"><h2>Все участники</h2>'+QwizStage.rankingList(players,{showCorrect:true})+'</section>'+
  (stats.length?questionStats(stats):'<p class="stage-empty">Нет статистики вопросов.</p>')+
  '</div></details></section>';
}
function projectionOption(value,index,question=null){
 if(question?.flag_assembly){
  const raw=question.flag_assembly.colors?.[String(value)]||value;
  const color=typeof raw==='string'&&/^#[a-f0-9]{6}$/i.test(raw)?raw:'#999999';
  return '<span class="projection-single-color" role="img" aria-label="Цветная полоса" style="background-color:'+escapeText(color)+'"></span>';
 }
 const bands=QwizStage.stripeOption(value);if(bands)return bands;
 if(value&&typeof value==='object'&&typeof value.image_url==='string'&&/^https:\/\//i.test(value.image_url)){
  return '<span class="flag-choice-with-label"><img class="flag-choice-art" src="'+escapeText(value.image_url)+'" alt="Флаг, вариант '+String.fromCharCode(65+index)+'" loading="lazy" decoding="async">'+(typeof value.label==='string'?'<span class="flag-choice-label">'+escapeText(value.label)+'</span>':'')+'</span>';
 }
 return '<span>'+escapeText(typeof value==='object'?value?.label||'':value)+'</span>';
}

// Show an unordered colour KEY on the audience screen, never the correct order.
// Sorted labels deliberately avoid disclosing the answer sequence to the room.
function projectionAssemblyPalette(question){
 const entries=Object.entries(question.flag_assembly?.colors||{})
  .filter(([name,hex])=>name&&/^#[0-9a-f]{6}$/i.test(hex))
  .sort(([a],[b])=>a.localeCompare(b,'ru'));
 if(!entries.length)return '';
 const ink={белый:'#55515f',white:'#55515f',жёлтый:'#977000',желтый:'#977000',
  yellow:'#977000',голубой:'#1476a3',blue:'#205fc7',синий:'#2054be',
  green:'#137c48',зелёный:'#137b48',red:'#c12738',красный:'#c12738',
  чёрный:'#2c2932',черный:'#2c2932',black:'#2c2932',
  оранжевый:'#b45309',orange:'#b45309','светло-синий':'#245ea1'};
 return '<div class="projection-assembly-colors" aria-label="Доступные цвета флага">'+
  entries.map(([name,hex])=>{
   const color=ink[name.toLocaleLowerCase('ru')]||hex;
   return '<div class="projection-assembly-color" style="--stripe:'+escapeText(hex)+
    ';--color-label:'+escapeText(color)+'"><i aria-hidden="true"></i><strong>'+
    escapeText(name.charAt(0).toLocaleUpperCase('ru')+name.slice(1))+'</strong></div>';
  }).join('')+'</div>';
}
function questionScene(state){
 const q=state.question;
 const media=q.kind==='video'?(state.phase!=='question'?'':QwizStage.videoMarkup(q.media_url,'projection-video',q.illustration_url,state.cinema_mode==='frame'||(!cardPreview&&query.get('embedded')==='1'))):
  q.kind==='audio'&&state.phase==='question'?QwizStage.audioMarkup(q.media_url,'projection-audio'):'';
 // Projector displays choice pictures during the question without answer markers.
 // Server reveals the correct answer only after the result phase begins.
 const selectingFlag=/^(?:выберите|найдите)\s+(?:государственный\s+)?флаг(?=\s|$)/iu.test(q.prompt||'')&&!q.media_url&&!q.illustration_url;
 // The generic map illustration is a fallback, not a correct flag.
 // Remove that filler in flag-result mode: the real flag is rendered below.
 const hideFiller=state.phase==='result'&&q.kind==='flag'&&!q.media_url&&!q.illustration_url;
 // Avoid the generic, purely decorative book drawing on audience questions.
 // Real media, assembly and masked flags retain their full question art.
 const hasVisual=Boolean(q.media_url||q.illustration_url||q.flag_visual?.type||q.flag_assembly)&&!QwizStage.rutubeSegment(q.media_url);
 const frame=media||selectingFlag||hideFiller||q.flag_assembly||!hasVisual?'':QwizStage.illustration(q,state.phase==='result'?state.answer:null);
 const cinemaStill=q.kind==='single'&&Boolean(frame)&&[q.topic,q.round_title].some(t=>/^(?:Стоп-кадр:\s*)?Кино и мультфильмы$/iu.test(String(t||'').trim()));
 const assemblyColors=''; // Swatches are the actual answer choices; no duplicate text palette.
 const top='<div class="projection-topline"><div><span class="projection-count">'+escapeText(q.round_title||q.topic||'Раунд вопросов')+
  '</span><p class="question-step">Вопрос '+(state.index+1)+' <span>/ '+state.total+'</span></p></div>'+
  QwizStage.clockMarkup(state)+'</div>';
 const finished=state.phase==='result'&&!!state.answer;
 const answer=finished?state.answer:null;
 const correctIndices=Array.isArray(answer?.indices)?answer.indices.map(Number).filter(Number.isInteger):[];
 const answerImage=typeof answer?.image_url==='string'&&/^https:\/\//i.test(answer.image_url)?answer.image_url:'';
 const answerText=String(answer?.text||'Ответ не указан').trim();
 const correctFlag=finished?QwizStage.correctFlagMarkup(q,answer):'';
 const explanation=answer?.explanation||'';
 // One authoritative answer card. Multiple-choice questions with more than one
 // correct index retain the server answer summary instead of dropping answers.
 const answerLetter=correctIndices.length===1&&correctIndices[0]>=0&&correctIndices[0]<26
  ?'<span class="projection-answer-letter" aria-hidden="true">'+String.fromCharCode(65+correctIndices[0])+'</span>':'';
 const answerArt=correctFlag||(!frame&&answerImage
  ?'<img class="projection-answer-image" src="'+escapeText(answerImage)+'" alt="Иллюстрация правильного ответа" decoding="async">':'');
 const reveal=finished?
  '<section class="projection-answer-reveal" role="status" aria-label="Разбор вопроса">'+
   '<div class="projection-answer-heading"><span>ПРАВИЛЬНЫЙ ОТВЕТ</span></div>'+
   '<div class="projection-answer-single">'+answerLetter+
    '<div class="projection-answer-primary">'+answerArt+
      (answerArt&&(q.kind==='flag'||q.flag_assembly)?'':'<strong class="projection-answer-text">'+escapeText(answerText)+'</strong>')+'</div>'+
    '<span class="projection-answer-success" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></span>'+
   '</div>'+
   (explanation&&!q.flag_assembly?'<p class="projection-answer-explanation">'+escapeText(explanation)+'</p>':'')+
   (q.kind==='audio'||QwizStage.isLiteraturePrompt(q.prompt)?QwizStage.sourceLinks(answer):'')+
  '</section>':'';
 // Public-screen answer variants are visible, but only server-authorized answer
 // reveal contains the correct indices. Do not add answer markers here.
 const choices=Array.isArray(q.options)?q.options:[];
 const longChoice=choices.some(v=>String(typeof v==='object'?(v?.label||''):v).length>72);
 const publicChoices=choices.length
  ?'<div class="projection-options projection-public-options'+(longChoice?' has-long-options':'')+'" role="list" data-count="'+choices.length+'"'+(state.phase==='question'&&q.flag_memory?' data-memory-answer':'')+'>'+
   choices.map((option,i)=>'<div class="projection-option" role="listitem"><span class="letter" aria-hidden="true">'+String.fromCharCode(65+i)+'</span>'+projectionOption(option,i,q)+'</div>').join('')+
   '</div>'
  :'<div class="projection-question-instruction">'+
   (state.phase==='result'?'Время ответа завершено. Разбор появится на общем экране.':
    'Ответьте на задание на своём устройстве.')+'</div>';
 return '<section class="projection-question projection-question-only'+(cinemaStill?' is-cinema-still':'')+(state.phase==='result'?' is-result':'')+'">'+top+
  '<div class="projection-question-viewport"><div class="projection-question-flow">'+
   '<h1>'+QwizStage.promptContent(q.prompt)+'</h1>'+frame+media+assemblyColors+
   '<div class="projection-question-outcome">'+(finished?reveal:publicChoices)+'</div>'+
  '</div></div>'+
  (!finished?'<div class="projection-response-count" id="teamAnswerCount">'+
    (typeof QwizStage.countLabel==='function'?QwizStage.countLabel((state.teams||[]).reduce((n,t)=>n+Number(t.answered||0),0),{one:'ответ',few:'ответа',many:'ответов'}):((state.teams||[]).reduce((n,t)=>n+Number(t.answered||0),0))+' ответов')+' получено</div>':'')+
  '</section>';
}
 // Keep the visible scene inside the actual TV/projector viewport.
 let fitQueued=false;
 // Fit the lobby AS A WHOLE: the generic scene fitter only measures its first
 // child (room banner), otherwise leaving the entire team board offscreen.
 function fitTeamLobby(main,banner){
  const entry=main.querySelector('.projection-team-entry');
  const board=entry?.querySelector('.team-board');
  if(!board)return;
  banner.style.zoom='1';banner.style.flexShrink='0';
  banner.style.maxHeight='none';banner.style.marginTop='0';
  banner.style.marginBottom='0';banner.dataset.fittedZoom='1.000';
  const count=board.querySelectorAll('.team-board-card').length;
  if(!count||window.innerWidth<=760||window.innerHeight<=540){
   for(const name of ['--team-columns','--team-rows','--team-gap','--team-qr-size','--team-icon-size','--team-title-size'])
    board.style.removeProperty(name);
   return;
  }
  const width=Math.max(1,board.clientWidth);
  const height=Math.max(1,board.clientHeight);
  const gap=window.innerWidth>=1400?9:6;
  // Three teams stay in one row; a full sixteen-team room is 8 × 2 on
  // classroom-size screens. Narrower devices use more rows, not cropped cards.
  const minCell=window.innerWidth>=1200?113:125;
  const maxCols=Math.max(1,Math.floor((width+gap)/(minCell+gap)));
  const idealCols=count<=3?count:Math.ceil(count/2);
  const columns=Math.min(idealCols,maxCols);
  const rows=Math.ceil(count/columns);
  const cellWidth=(width-gap*(columns-1))/columns;
  const cellHeight=(height-gap*(rows-1))/rows;
  // Real height budgets for the visible icon, name, counter and QR quiet zone.
  // Never make the QR too large for a dense 16-team roster.
  const iconSize=Math.max(32,Math.floor(Math.min(76,cellWidth*.32,cellHeight*.23)));
  const titleSize=Math.max(11,Math.min(23,Math.floor(cellWidth*.065)));
  const headingHeight=Math.max(iconSize,titleSize*2.28);
  const reserved=Math.ceil(headingHeight+titleSize*.45+38);
  const qrSize=Math.max(38,Math.floor(Math.min(214,cellWidth-22,cellHeight-reserved)));
  board.style.setProperty('--team-icon-size',iconSize+'px');
  board.style.setProperty('--team-title-size',titleSize+'px');
  board.style.setProperty('--team-columns',String(columns));
  board.style.setProperty('--team-rows',String(rows));
  board.style.setProperty('--team-gap',gap+'px');
  board.style.setProperty('--team-qr-size',qrSize+'px');
  board.dataset.columns=String(columns);
  board.dataset.rows=String(rows);
 }
 function fitProjectionScene(){
  fitQueued=false;
  const main=$('projectionMain'),scene=main?.firstElementChild;
  if(!main||!scene||main.clientHeight<100||main.clientWidth<100)return;
  if(scene.matches('.lobby-cinematic')){scene.style.zoom='1';return;}
  // Noise scenes own their responsive geometry; fitting the whole panel shrinks all text.
  if(scene.matches('.noise-round:not(.projection-round-results)')){
   scene.style.zoom='1';scene.style.flexShrink='0';scene.dataset.fittedZoom='1';return;
  }
  if((scene.matches('.projection-round-results')&&window.innerWidth<=800)||(scene.matches('.projection-finale-compact')&&window.innerWidth<=600)){
   scene.style.zoom='1';scene.style.flexShrink='0';scene.dataset.fittedZoom='1';return;
  }
  if(scene.matches('.projection-lobby.has-team-entry')){
   fitTeamLobby(main,scene);
   return;
  }
  // The clock and round heading are permanent screen coordinates: NEVER zoom
  // the question scene itself. Fit only its content viewport on overflow.
  if(scene.matches('.projection-question-only')){
   scene.style.zoom='1';
   if(window.matchMedia('(max-width:700px)').matches){
    const flow=scene.querySelector('.projection-question-flow');
    if(flow){flow.style.zoom='1';flow.style.transform='none';}
    scene.dataset.fittedZoom='1';return;
   }scene.style.flexShrink='0';
   scene.style.maxHeight='100%';scene.style.height='100%';
   scene.style.width='100%';scene.style.marginTop='0';scene.style.marginBottom='0';
   const viewport=scene.querySelector('.projection-question-viewport');
   const flow=scene.querySelector('.projection-question-flow');
   if(viewport&&flow){
    flow.style.zoom='1';
    const w=Math.max(100,viewport.clientWidth-8),h=Math.max(100,viewport.clientHeight-8);
    const measure=()=>({w:Math.max(flow.scrollWidth,flow.getBoundingClientRect().width),
       h:Math.max(flow.scrollHeight,flow.getBoundingClientRect().height)});
    const m=measure();
    let zoom=Math.min(1,w/Math.max(1,m.w),h/Math.max(1,m.h));
    zoom=Math.max(.08,zoom);
    flow.style.zoom=String(zoom);
    for(let i=0;i<4;i++){
     const rect=flow.getBoundingClientRect();
     const next=Math.min(1,w/Math.max(1,rect.width),h/Math.max(1,rect.height));
     if(next>=.995)break;
     zoom=Math.max(.08,zoom*next*.985);
     flow.style.zoom=String(zoom);
    }
    scene.dataset.fittedZoom=zoom.toFixed(3);
    // Commit the finished geometry before revealing the new question/answer.
    // The fixed clock and section heading never animate.
    if(flow.dataset.motionReady==='false'){
     requestAnimationFrame(()=>{
      if(flow.isConnected){
       flow.dataset.motionReady='true';
       flow.classList.add('projection-flow-visible');
      }
     });
    }
   }
   return;
  }
  // Measure at natural size. No hard minimum zoom: it used to crop long answers on 720p TVs.
  scene.style.zoom='1';
  scene.style.flexShrink='0';
  scene.style.maxHeight='none';
  scene.style.marginTop='0';scene.style.marginBottom='0';
  const isRoundResults=scene.matches('.projection-round-results,.projection-finale-compact');
  const mainStyle=isRoundResults?getComputedStyle(main):null;
  const padding=(a,b)=>mainStyle?(parseFloat(mainStyle[a])||0)+(parseFloat(mainStyle[b])||0):0;
  const availW=Math.max(100,main.clientWidth-12-padding('paddingLeft','paddingRight')),
        availH=Math.max(90,main.clientHeight-12-padding('paddingTop','paddingBottom'));
  const measure=()=>({w:Math.max(scene.scrollWidth,scene.getBoundingClientRect().width),
                       h:Math.max(scene.scrollHeight,scene.getBoundingClientRect().height)});
  const m=measure();
  const sparse=scene.matches('.projection-round-results,.projection-intro-card,.projection-question-only.is-result,.geo-projector,.arcade-shell');
  // Grow sparse slides for TVs; shrink only when actual content would overflow.
  const ideal=Math.min(availW/Math.max(1,m.w),availH/Math.max(1,m.h));
  // UHD screens need proportionally larger slide elements, not a tiny 1080p island.
  const maxGrow=scene.matches('.noise-round')?1:window.innerWidth>=3800?3.0:window.innerWidth>=2500?2.0:sparse?1.26:1.07;
  let zoom=Math.min(maxGrow,Math.max(.08,ideal));
  scene.style.zoom=String(zoom);
  // Browser zoom may alter line wrapping. Check real dimensions and shrink a second time.
  for(let tries=0;tries<4;tries++){
   const box=scene.getBoundingClientRect();
   const next=Math.min(1,availW/Math.max(1,box.width),availH/Math.max(1,box.height));
   if(next>=.995)break;
   zoom=Math.max(.08,zoom*next*.985);
   scene.style.zoom=String(zoom);
  }
  scene.dataset.fittedZoom=zoom.toFixed(3);
 }
 function scheduleFitProjection(){
  if(fitQueued)return;fitQueued=true;
  requestAnimationFrame(()=>requestAnimationFrame(fitProjectionScene));
 }
 function updateProjectorClock(state){
  const memoryChoices=$('projectionMain')?.querySelector('[data-memory-answer]');
  const wasHidden=memoryChoices?.hidden;
  const left=QwizStage.updateClock(state,ctx.offset,document,'stageTimer',state.question?.kind!=='audio');
  // Reveal/hide memory options without changing the fixed projector header.
  if(memoryChoices&&memoryChoices.hidden!==wasHidden)scheduleFitProjection();
  return left;
 }
// Question media is independent of background music and uses the server deadline.
let questionAudioState=null,questionAudioNode=null,questionAudioAttempted=false,questionAudioRetryAt=0,questionAudioBlocked=false;
function syncQuestionAudio(state=questionAudioState,retry=false){
 questionAudioState=state;
 if(cardPreview||query.get('embedded')==='1')return;
 const node=$('projectionMain').querySelector('audio.projection-audio');
 if(questionAudioNode!==node){
  questionAudioNode?.pause();questionAudioNode=node;questionAudioAttempted=false;questionAudioRetryAt=0;questionAudioBlocked=false;
  if(node){
   node.loop=true;node.preload='auto';
   node.addEventListener('play',()=>{if(!questionAudioAllowed(questionAudioState)||questionAudioNode!==node)node.pause()});
   node.addEventListener('canplay',()=>{if(questionAudioNode===node&&!questionAudioBlocked&&node.paused&&Date.now()>=questionAudioRetryAt)syncQuestionAudio()});
   node.addEventListener('playing',()=>{if(!questionAudioAllowed(questionAudioState)||questionAudioNode!==node)node.pause();else questionAudioBlocked=false});
  }
 }
 if(!node)return;
 const allowed=questionAudioAllowed(state);
 node.volume=QwizStage.audio.volume;
 node.controls=allowed;
 if(!allowed){node.pause();questionAudioAttempted=false;questionAudioRetryAt=0;return}
 if(retry)questionAudioBlocked=false;
 if(node.paused&&(retry||(!questionAudioBlocked&&(!questionAudioAttempted||Date.now()>=questionAudioRetryAt)))){
  questionAudioAttempted=true;questionAudioRetryAt=Date.now()+1800;
  // play() waits for readiness; recover from transient interruptions without
  // replaying a healthy track. A browser permission refusal requires a gesture.
  const pending=node.play();
  if(pending?.catch)pending.catch(error=>{
   if(questionAudioNode!==node)return;
   questionAudioBlocked=error?.name==='NotAllowedError'||error?.name==='NotSupportedError';
   questionAudioRetryAt=Date.now()+1800;
  });
 }
}
function questionAudioAllowed(s){
 return !cardPreview&&query.get('embedded')!=='1'&&!document.hidden&&
  QwizStage.audio.enabled&&s?.phase==='question'&&s.question?.kind==='audio'&&!s.paused&&
  Date.parse(s.ends_at)>Date.now()+ctx.offset;
}
for(const type of ['pointerup','touchend','keydown','click']){
 document.addEventListener(type,e=>{if(e.isTrusted)syncQuestionAudio(questionAudioState,true)},{capture:true,passive:true});
}
document.addEventListener('visibilitychange',()=>syncQuestionAudio(questionAudioState,!document.hidden));
window.addEventListener('pagehide',()=>{questionAudioNode?.pause();questionAudioState=null});
function applyProjectionSettings(settings){
 const state=questionAudioState;
 if(!settings)return;
 const sound=Boolean(settings.sound_enabled),volume=Number(settings.volume);
 const theme=!window.QwizNoiseRound?.isNoise(state)&&sound&&Boolean(settings.music_enabled)&&!(state?.phase==='question'&&state.question?.kind==='audio');
 if(theme){QwizStage.audio.startTheme()}else if(QwizStage.audio.themeWanted){QwizStage.audio.stopTheme()}
 if(Number.isFinite(volume))QwizStage.audio.setVolume(Math.max(0,Math.min(1,volume/100)));
 if(QwizStage.audio.enabled!==sound){
   if(!sound)QwizStage.audio.stopMusic();
   QwizStage.audio.enabled=sound;
 }
}
let latestCinemaProjectionState=null;
let cinemaReadyPending=null;
async function reportCinemaReady(mode){
 const s=latestCinemaProjectionState;
 if(cardPreview||new URLSearchParams(location.search).get('embedded')==='1'||!ctx.client||s?.phase!=='question'||!s.cinema_wait_until||s.paused)return;
 if((mode==='video'||mode==='skip')&&s.ends_at||mode==='frame'&&s.ends_at&&s.cinema_mode==='frame')return;
 const key=JSON.stringify([s.code,s.index,s.cinema_wait_until,mode]);
 if(cinemaReadyPending===key)return;cinemaReadyPending=key;
 try{
  const {data,error}=await ctx.client.rpc('qwiz_cinema_ready',{p_code:s.code,p_index:s.index,p_expected:s.cinema_wait_until,p_mode:mode,p_key:new URLSearchParams(location.hash.slice(1)).get('cinema')||null});
  if(error)throw error;
  if(data)await refresh();
 }catch{if(cinemaReadyPending===key)cinemaReadyPending=null;}
}
$('projectionMain').addEventListener('qwiz-cinema-ready',e=>{void reportCinemaReady(e.detail.mode);});
function render(state){
 if(!state)return;
 latestCinemaProjectionState=state;
 if(!window.QwizNoiseRound?.isNoise(state))window.QwizNoiseRound?.stop('screen');
 const main=$('projectionMain');
 if(!cardPreview&&!main.dataset.cinemaManaged&&QwizStage.holdCinema(main,state.code,state.index,state.phase,()=>render(latestCinemaProjectionState)))return;
 if(state.phase==='question'&&state.cinema_wait_until)main.dataset.cinemaManaged='true';else delete main.dataset.cinemaManaged;
 delete main.dataset.cinemaHold;
 if(state?.activity)state={...state,activity:screenArcadeActivity(state.activity)};
 questionAudioState=state;
 applyProjectionSettings(state.screen_settings);
 document.body.classList.toggle('projection-screen-ready',Boolean(state.code));
 clearError();$('projectionRoom').textContent=state.code||'';$('projectionPaused').hidden=!state.paused;
 if(!cardPreview&&state.code&&/^[A-F0-9]{8}$/.test(state.code)){
  rememberRoom(state.code);
  const joinQr=$('projectionJoinQr');if(joinQr.dataset.room!==state.code){joinQr.dataset.room=state.code;qr($('projectionJoinQrImage'),link(state.code))}
  joinQr.hidden=true; // The lobby has one large QR; live questions stay QR-free.
 }
 $('projectionPlay').hidden=cardPreview||!state.code;$('projectionPlay').href=link(state.code);
 // Public display always has a single QR during lobby, including existing rooms.
 if(state.phase==='lobby'&&!state.team_lobby)state={...state,team_lobby:{mode:'legacy',confirmed:false,team_count:(state.lobby_teams||[]).length,captain_count:0,captains_ready:false}};
 // Patch membership of QR-board cards in place to preserve their QR and keyboard focus.
 const key=[state.code,state.phase,state.index,state.activity?.title,state.activity?.type,state.activity?.settings?.arcade_mode,state.activity?.settings?._noise_attempt,state.team_lobby?.mode,state.team_lobby?.team_count,state.team_lobby?.confirmed,state.team_lobby?.captains_ready,state.team_lobby?.captain_count,state.question?.prompt,state.question?.kind,state.question?.media_url,state.cinema_mode==='frame',state.cinema_wait_until||'', ...(state.phase==='lobby'?(state.lobby_teams||[]).map(t=>[t.id,t.name,t.position,state.team_lobby?.mode==='captain'?(t.members??t.players):''].join('/')):[])].join(':');
 if(key===ctx.renderKey){
  if(window.QwizNoiseRound?.isNoise(state))window.QwizNoiseRound.mount('screen',main,state,ctx.client);
  syncQuestionAudio(state);
  if(state.phase==='intermission'&&state.activity?.type==='round_stats'&&$('projectorResultCountdown')){
   setCaption('projectorResultCountdown',state.ends_at?seconds(state.ends_at):'—');
  }
  if(state.phase==='lobby'&&QwizTeams.board($('projectionTeamBoard'),state.lobby_teams||[],state.code))scheduleFitProjection();
  if(state.phase==='question'){QwizStage.patchTeams($('projectionMain'),state.teams);if($('teamAnswerCount'))$('teamAnswerCount').textContent=(typeof QwizStage.countLabel==='function'?QwizStage.countLabel((state.teams||[]).reduce((a,t)=>a+Number(t.answered||0),0),{one:'ответ',few:'ответа',many:'ответов'}):((state.teams||[]).reduce((a,t)=>a+Number(t.answered||0),0))+' ответов')+' получено'}
  if(!state.paused){updateProjectorClock(state);const media=main.querySelector('[data-cinema-signal]');if(media)void reportCinemaReady(media.dataset.cinemaSignal);}return;
 }
 questionAudioNode?.pause();questionAudioNode=null;questionAudioAttempted=false;questionAudioRetryAt=0;questionAudioBlocked=false;
 ctx.renderKey=key;const previous=ctx.lastPhase;ctx.lastPhase=state.phase;QwizStage.audio.stopMusic();
 if(state.phase!=='intermission'||!window.QwizArcade?.isArcade(state.activity))window.QwizArcade?.stop('screen');
 if(state.phase!=='intermission'||state.activity?.settings?.arcade_mode!=='russia_map')window.QwizGeo?.stop('screen');
 if(state.phase==='lobby'&&state.team_lobby){
  const lobby=state.team_lobby;
  if(['random','election'].includes(lobby.mode)&&lobby.confirmed){
   const electing=lobby.mode==='election'&&!lobby.captains_ready;
   const title=electing?'Выбираем капитанов':'Идите к своей команде!';
   const detail=lobby.mode==='election'?(electing?'Голосуйте на своих устройствах. Капитаны избраны: '+(Number(lobby.captain_count)||0)+' из '+(Number(lobby.team_count)||0)+'.':'Капитаны избраны. Ожидайте начала игры.'):
    'Найдите название и значок своей команды. При необходимости сканируйте QR комнаты.';
   $('projectionMain').innerHTML='<section class="projection-lobby has-team-entry"><div><div class="projection-eyebrow">КОМАНДЫ СФОРМИРОВАНЫ</div><h1>'+title+'</h1><p>'+detail+'</p><strong class="projection-code">'+escapeText(state.code)+'</strong></div><div class="projection-qr" id="projectionQr"></div></section><section class="projection-team-entry"><h2>Ваши команды</h2><p>Команды отмечены иконками и названиями.</p><div class="team-board" id="projectionTeamBoard"></div></section>';
   qr($('projectionQr'),link(state.code));makeRoomQrExpandable($('projectionQr'),state.code);QwizTeams.board($('projectionTeamBoard'),state.lobby_teams||[],state.code);
   scheduleFitProjection();return;
  }
  if(lobby.mode==='captain'&&lobby.captains_ready){
   const teams=state.lobby_teams||[];
   const cards=teams.slice(0,15).map((team,i)=>
    '<article class="projection-ready-team"><span class="projection-ready-icon" aria-hidden="true">'+QwizStage.icon(team,true)+'</span>'+
    '<div><small>КОМАНДА '+(i+1)+'</small><strong>'+escapeText(team.name||'Название уточняется')+'</strong>'+
    '<span>'+Number(team.members??team.players??0)+' участников</span></div></article>').join('');
   $('projectionMain').innerHTML='<section class="projection-captains-ready" aria-label="Команды выбраны">'+
    '<span class="projection-eyebrow">КВИЗ-ПРИЗ · ФОРМИРОВАНИЕ КОМАНД</span>'+
    '<h1>Команды готовы!</h1>'+
    '<p>Найдите свою команду по названию. Для входа используйте QR-код капитана.</p>'+
    '<div class="projection-ready-teams">'+(cards||'<p>Ожидаем названия команд.</p>')+'</div>'+
    '<p class="projection-ready-footer">Игра начнётся по команде преподавателя</p></section>';
   scheduleFitProjection();return;
  }
  const n=lobby.team_count||1,c=lobby.captain_count||0;
  const hint=lobby.mode==='captain'?
   (lobby.captains_ready?'Капитаны выбраны. Сканируйте QR своего капитана на его телефоне.':'Выбираем капитанов: '+c+' из '+n+'. Нажмите «Я капитан» на своём телефоне.'):
   (lobby.mode==='legacy'?'Сканируйте QR комнаты — команда назначается при входе.':'Подключайтесь! Преподаватель распределит участников по командам.');
  $('projectionMain').innerHTML='<section class="lobby-cinematic" aria-label="Вход в игру по одному QR-коду">'+
   
   
   '<div class="lobby-cinema-content"><span class="lobby-cinema-eyebrow">КВИЗ-ПРИЗ · ПОДКЛЮЧЕНИЕ</span>'+
   '<h1>Присоединяйтесь к игре</h1><p class="lobby-cinema-lead">Отсканируйте QR-код с телефона</p>'+
   '<div class="lobby-qr-frame">'+
   '<div id="projectionQr" class="lobby-cinema-qr" role="img" aria-label="QR-код комнаты"></div></div>'+
   '<span class="lobby-cinema-code-label">КОД КОМНАТЫ</span><strong class="lobby-cinema-code">'+escapeText(state.code)+'</strong>'+
   '<p class="lobby-cinema-instructions">'+escapeText(hint)+'</p></div></section>';
  qr($('projectionQr'),link(state.code),320);makeRoomQrExpandable($('projectionQr'),state.code);
  scheduleFitProjection();return;
 }
 if(state.phase==='lobby'){
  $('projectionMain').innerHTML='<section class="projection-lobby has-team-entry"><div><div class="projection-eyebrow">КОМНАТА ОТКРЫТА</div><h1>Присоединяйтесь!</h1><p>Наведите камеру на QR-код или введите код комнаты на телефоне.</p><strong class="projection-code">'+escapeText(state.code)+'</strong></div><div class="projection-qr" id="projectionQr"></div></section><section class="projection-team-entry"><h2>Выберите свою команду</h2><p>Сканируйте QR под её иконкой. Нажмите на карточку, чтобы увеличить код.</p><div class="team-board" id="projectionTeamBoard"></div></section>';qr($('projectionQr'),link(state.code));$('projectionQr').setAttribute('role','button');$('projectionQr').setAttribute('tabindex','0');$('projectionQr').setAttribute('aria-label','Увеличить общий QR-код входа в игру');$('projectionQr').onclick=()=>openJoinQr(state.code);$('projectionQr').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openJoinQr(state.code)}};QwizTeams.board($('projectionTeamBoard'),state.lobby_teams||[],state.code);scheduleFitProjection();return;
 }
 if(state.phase==='finished'){QwizStage.audio.music('victory',state.code+':finale',12000);finalShow(state);scheduleFitProjection();return}
 if(state.phase==='countdown'){QwizStage.audio.music('round',state.code+':'+state.index,6500);roundIntroScene(state);scheduleFitProjection();return}
 if(state.phase==='intermission'){
  const activity=state.activity||{},type=activity.type||'break';
  if(window.QwizNoiseRound?.isNoise(state)){QwizStage.audio.stop();window.QwizNoiseRound.mount('screen',main,state,ctx.client);scheduleFitProjection();return;}
  if(type==='round_stats'){automaticRoundStandings(state);scheduleFitProjection();return}
  if(type==='card_intro'){roundIntroScene(state);scheduleFitProjection();return}QwizStage.audio.music(type==='intro'?'intro':'round',state.code+':'+state.index+':'+type,type==='intro'?9000:12000);
  if(window.QwizGeo?.mountProjector($('projectionMain'),state,ctx.client)){scheduleFitProjection();return;}
  if(window.QwizArcade?.mountProjector($('projectionMain'),state,ctx.client)){scheduleFitProjection();return;}
   if(type==='intro'){
    const names=(state.teams||[]).map(t=>t.name).filter(Boolean);
    const roster=names.slice(0,5).map(name=>'<span>'+escapeText(name)+'</span>').join('')+
     (names.length>5?'<span>Ещё команд: '+(names.length-5)+'</span>':'');
    $('projectionMain').innerHTML='<section class="projection-welcome shared-game-start" aria-label="Общее начало игры" data-start-stage="intro">'+
     '<span class="start-kicker">КВИЗ-ПРИЗ · КОМАНДНОЕ ИСПЫТАНИЕ</span>'+
     '<div class="welcome-orbit" aria-hidden="true"><span>✦</span><span>★</span><span>✧</span></div>'+
     '<h1>'+escapeText(activity.title||'Начало игры')+'</h1>'+
     '<p class="start-subtitle">Все команды начинают одновременно. Приготовьтесь к первому раунду.</p>'+
     '<div class="start-countdown-label">ДО НАЧАЛА</div>'+
     '<strong class="start-countdown" data-round-intro-count><span id="countdownNumber">'+seconds(state.ends_at)+'</span><small>сек.</small></strong>'+
     '<div class="welcome-dots" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>'+
     (roster?'<div class="start-team-list" aria-label="Команды игры">'+roster+'</div>':'')+
     '</section>';
    scheduleFitProjection();return;
   }
  const extras=type==='team_stats'?QwizStage.teamMatrix(state.teams,{ranked:true}):type==='player_stats'?QwizStage.leaderboard(state.players,20):'';
  $('projectionMain').innerHTML='<section class="projection-activity" data-type="'+escapeText(type)+'"><span class="projection-eyebrow">КВИЗ-ПРИЗ · ПРОДОЛЖАЕМ ИГРУ</span><div class="activity-emblem" aria-hidden="true">✦</div><h1>'+escapeText(activity.title||'Дополнительная активность')+'</h1><p>Следующий этап начнётся автоматически.</p>'+extras+'</section>';return;
 }
 if(!state.question){
  // Keep the last meaningful scene while a transient server snapshot is incomplete.
  // Never replace the projector with a blank white container between cards.
  if(!$('projectionMain').children.length)$('projectionMain').innerHTML='<section class="projection-activity"><h1>Игра продолжается</h1></section>';
  return;
 }
 if(state.phase==='result')tone('reveal');else if(previous!=='question'||ctx.previousQuestion!==state.index)tone('pop');ctx.previousQuestion=state.index;
 main.innerHTML=questionScene(state);
 syncQuestionAudio(state);
 if(state.phase==='question')QwizStage.stampCinema(main,state.code,state.index);
 // Keep new content invisible for the two-frame geometry fitter. No flash at
 // unmeasured scale; the clock remains visible and anchored throughout.
 const entering=$('projectionMain').querySelector('.projection-question-flow');
 if(entering){entering.dataset.motionReady='false';entering.classList.remove('projection-flow-visible');}


 updateProjectorClock(state);QwizStage.hydrateIllustrations($('projectionMain'));scheduleFitProjection();
}
let presenterEventTimer=null,projectionPollTimer=null,projectionClockTimer=null;
const projectionPollMs=6500;
function roomFailure(result){
 const status=Number(result?.status??result?.error?.status),error=result?.error;
 if(!error||status>=500)return '';
 if(status===401||status===403||error.code==='42501')return 'Доступ к комнате закрыт.';
 if(error.code!=='P0001')return '';
 const message=String(error.message||'').trim().replace(/[.!]$/,'');
 if(message==='Нет доступа к комнате'||message==='Комната недоступна')return 'Доступ к комнате закрыт.';
 if(message==='Комната не найдена'||message==='Комната не найдена или закрыта')return 'Комната не найдена или уже закрыта.';
 return '';
}
function leaveUnavailableProjection(code,message){
 room='';ctx.connectionEpoch=(ctx.connectionEpoch||0)+1;ctx.projectionSnapshotController?.abort();
 ctx.last=null;ctx.verifiedAt=null;ctx.refreshQueued=false;ctx.deadlineReadKey=null;
 ctx.retryAt=0;ctx.retryDelay=0;ctx.roomReader=null;ctx.renderKey='';
 clearTimeout(presenterEventTimer);presenterEventTimer=null;
 clearTimeout(projectionPollTimer);projectionPollTimer=null;
 clearInterval(projectionClockTimer);projectionClockTimer=null;
 clearTimeout(ctx.finalTimer);ctx.finalTimer=null;
 ctx.local?.close();ctx.local=null;
 const channel=ctx.channel;ctx.channel=null;
 if(channel){try{const closing=ctx.client?.removeChannel?.(channel);closing?.catch?.(()=>{});}catch{}}
 latestCinemaProjectionState=null;questionAudioState=null;
 questionAudioNode?.pause();questionAudioNode=null;
 QwizStage.audio.stop();
 window.QwizArcade?.stop('screen');window.QwizGeo?.stop('screen');window.QwizNoiseRound?.stop('screen');
 const main=$('projectionMain');delete main.dataset.cinemaManaged;delete main.dataset.cinemaHold;
 document.body.classList.remove('projection-screen-ready');
 $('projectionPaused').hidden=true;$('projectionPlay').hidden=true;
 $('projectionPlay').href=joinHref();delete $('projectionJoinQr').dataset.room;
 const qrModal=$('projectionQrDialog');if(qrModal.open)qrModal.close();
 try{if(sessionStorage.getItem(recentRoomKey)===code)sessionStorage.removeItem(recentRoomKey)}catch{}
 const next=new URL(location.href);next.searchParams.delete('room');next.hash='';
 history.replaceState(history.state,'',next.href);
 setup({manualRecovery:true});
 showError(message+' Введите код действующей игры.');
}
async function refresh({queueIfChecking=true}={}){
 if(!ctx.client||!room||!navigator.onLine||(ctx.retryAt||0)>Date.now())return;
 // Never discard a live phase update that arrives while a slow poll is pending.
 if(ctx.checking){if(queueIfChecking)ctx.refreshQueued=true;return;}
 if(presenterEventTimer){clearTimeout(presenterEventTimer);presenterEventTimer=null;}
 ctx.checking=true;
 const code=room,client=ctx.client,epoch=ctx.connectionEpoch;
 ctx.refreshActiveEpoch=epoch;
 const stillSelected=()=>room===code&&ctx.client===client&&ctx.connectionEpoch===epoch;
 const controller=new AbortController();
 ctx.projectionSnapshotController=controller;
 try{
  const sentAt=Date.now();
  const current=()=>stillSelected()&&!controller.signal.aborted;
  let latestMethod='';
  const call=(method,args,signal=controller.signal)=>{latestMethod=method;const q=client.rpc(method,args);return typeof q?.abortSignal==='function'?q.abortSignal(signal):q;};
  const request=globalThis.QwizRoomRead
   ?(ctx.roomReader??=globalThis.QwizRoomRead.create({read:'qwiz_party_projection_read',legacy:'qwiz_party_projection',leader:true}))({
    rpc:call,code,previous:ctx.last,current,signal:controller.signal
   })
   :call('qwiz_party_projection',{p_code:code});
  let timer,onAbort;
  let result;
  try{result=await Promise.race([request,new Promise((_,reject)=>{
   onAbort=()=>reject(Error('Чтение предыдущего подключения отменено.'));
   if(controller.signal.aborted){onAbort();return;}
   controller.signal.addEventListener('abort',onAbort,{once:true});
   timer=setTimeout(()=>{reject(Error('Сервер долго не отвечает'));controller.abort();},9500);
  })]);}finally{clearTimeout(timer);if(onAbort)controller.signal.removeEventListener('abort',onAbort);}
  if(!current())return;
  // Denial of the separate transition backstop does not revoke read access.
  const permanent=['qwiz_party_projection_read','qwiz_party_projection'].includes(latestMethod)?roomFailure(result):'';
  if(permanent){leaveUnavailableProjection(code,permanent);return;}
  const {data,error}=result;if(error)throw Error(error.message);
  if(!data||data.code!==code)throw Error('Не удалось подтвердить состояние выбранной комнаты');
  if(data.server_now)ctx.offset=Date.parse(data.server_now)-(sentAt+Date.now())/2;
  ctx.last=data;render(data);clearError();ctx.verifiedAt=Date.now();ctx.retryAt=0;ctx.retryDelay=0;
  // Completed results stay visible without routine reads. Realtime, visibility
  // and explicit reconnect can still recheck the room and restart polling.
  if(data.phase==='finished'){clearTimeout(projectionPollTimer);projectionPollTimer=null;}
  else scheduleProjectionPoll();
 }catch(e){
  if(!stillSelected())return;
  ctx.verifiedAt=null;ctx.refreshQueued=false;
  ctx.retryDelay=Math.min((ctx.retryDelay||1000)*2,20000);
  ctx.retryAt=Date.now()+ctx.retryDelay;
  showError('Связь с игрой прервана. Пробуем восстановить…');
  scheduleProjectionPoll(ctx.retryDelay,true);
 }finally{
  if(ctx.projectionSnapshotController===controller)ctx.projectionSnapshotController=null;
  ctx.checking=false;
  if(ctx.refreshQueued){ctx.refreshQueued=false;if(!document.hidden)queueMicrotask(()=>{if(!document.hidden)refresh()});}
 }
}
function scheduleProjectionRefresh(){
 if(!room||presenterEventTimer||document.hidden||!navigator.onLine||(ctx.retryAt||0)>Date.now())return;
 presenterEventTimer=setTimeout(()=>{
  presenterEventTimer=null;
  if(!document.hidden&&navigator.onLine)refresh();
 },250+Math.floor(Math.random()*350));
}
function scheduleProjectionPoll(delay=projectionPollMs,replace=false){
 if(!room||(!ctx.retryAt&&ctx.last?.phase==='finished'))return;
 if(projectionPollTimer){
  if(!replace)return;
  clearTimeout(projectionPollTimer);
 }
 projectionPollTimer=setTimeout(()=>{
  projectionPollTimer=null;
  if(!room)return;
  const retryWait=(ctx.retryAt||0)-Date.now();
  if(retryWait>0){scheduleProjectionPoll(retryWait);return;}
  if(!document.hidden&&navigator.onLine){
   if(!ctx.retryAt){
    const age=ctx.verifiedAt==null?Infinity:Date.now()-ctx.verifiedAt;
    if(window.QwizNoiseRound?.isNoise(ctx.last)&&window.QwizNoiseRound.healthy('screen',room)&&age<14000){scheduleProjectionPoll(Math.min(projectionPollMs,14000-age));return;}
    // Anchor the watchdog to the last accepted snapshot, not a skipped tick.
    const cadence=globalThis.QwizArcade?.voteWatchDelay?.('screen',room,projectionPollMs,age)??projectionPollMs;
    if(age>=0&&age<cadence){scheduleProjectionPoll(cadence-age);return;}
   }
   void refresh({queueIfChecking:false});
  }
  scheduleProjectionPoll(projectionPollMs+Math.floor(Math.random()*900));
 },delay);
}
function refreshProjectionDeadline(s){
  if(!s||s.paused||!s.ends_at||document.hidden||!navigator.onLine)return;
  const key=[s.code,s.room_id,s.index,s.phase,s.activity?.type||'',s.ends_at].join(':');
  if(ctx.deadlineReadKey===key)return;
  ctx.deadlineReadKey=key;
  refresh();
 }
 function subscribe(){if(ctx.channel?.topic==='realtime:org-next-'+room)return;if(ctx.channel)ctx.client.removeChannel(ctx.channel);if(ctx.local){ctx.local.close();ctx.local=null;}
 ctx.channel=ctx.client.channel('org-next-'+room,{config:{broadcast:{ack:false}}});
 for(const event of ['phase','team'])ctx.channel.on('broadcast',{event},scheduleProjectionRefresh);
 ctx.channel.subscribe(status=>{
  if(status==='SUBSCRIBED')scheduleProjectionRefresh();
  else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)){
   // WebSocket reconnects independently; timer-based HTTP state is the fallback.
   scheduleProjectionRefresh();
  }
 });
 if('BroadcastChannel' in window){ctx.local=new BroadcastChannel('qwiz-projector-'+room);ctx.local.onmessage=scheduleProjectionRefresh}
}
async function init(){
 QwizStage.bindFullscreen($('projectionFullscreen'));
  const joinQr=$('projectionJoinQr');const qrModal=$('projectionQrDialog');
  joinQr.onclick=()=>openJoinQr(joinQr.dataset.room);
  $('projectionQrClose').onclick=()=>qrModal.close();
  $('projectionQrCopy').onclick=async()=>{try{await navigator.clipboard.writeText($('projectionQrLink').href);$('projectionQrCopyStatus').textContent='Ссылка скопирована.'}catch{$('projectionQrCopyStatus').textContent='Скопируйте ссылку под QR-кодом.'}};
  qrModal.addEventListener('click',e=>{if(e.target===qrModal)qrModal.close()});
  if(new URLSearchParams(location.search).get('embedded')==='1'){
   document.body.classList.add('projection-embedded');QwizStage.audio.enabled=false;QwizStage.audio.stop();
  }
 QwizStage.decorateControls();
 QwizStage.iconLabel($('projectionSound'),QwizStage.audio.enabled?'Звук включён':'Звук выключен',QwizStage.audio.enabled?'volume':'muted');
 $('projectionSound').setAttribute('aria-pressed',String(QwizStage.audio.enabled));
 $('projectionSound').onclick=async()=>{const enabled=await QwizStage.audio.toggle();QwizStage.iconLabel($('projectionSound'),enabled?'Звук включён':'Звук выключен',enabled?'volume':'muted');$('projectionSound').setAttribute('aria-pressed',String(enabled));syncQuestionAudio(questionAudioState,true)};
 $('projectionVolume').oninput=e=>{QwizStage.audio.setVolume(Number(e.target.value)/100);syncQuestionAudio()};
 if(!room){setup();return}
 if(!/^[A-F0-9]{8}$/.test(room)){showError('Некорректный код');setup();return}
 if(!window.supabase?.createClient){showError('Не удалось подключиться к игре');return}
 ctx.client=window.supabase.createClient(SUPABASE_URL,KEY);
 subscribe();await refresh();
 if(!room)return;
 // Realtime phase broadcasts remain immediate; HTTP is a staggered recovery fallback.
 scheduleProjectionPoll();
 projectionClockTimer=setInterval(()=>{
  const s=ctx.last;if(!s||document.hidden)return;
   syncQuestionAudio();
  if(['question','result'].includes(s.phase)&&!s.paused){const left=updateProjectorClock(s);if(left===0)refreshProjectionDeadline(s)}
  if(s.phase==='intermission'&&s.activity?.type==='round_stats'&&!s.paused&&Number.isFinite(Date.parse(s.ends_at))){
   const left=seconds(s.ends_at);
   setCaption('projectorResultCountdown',left);
   if(left===0)refreshProjectionDeadline(s);
  }
  if((s.phase==='countdown'||(s.phase==='intermission'&&['card_intro','intro'].includes(s.activity?.type)))&&!s.paused){
   const n=seconds(s.ends_at);setCaption('countdownNumber',n);
   if(n===0)refreshProjectionDeadline(s)
  }
 },200);
 const resumeProjectionRead=()=>{if(!document.hidden&&navigator.onLine)void refresh({queueIfChecking:ctx.checking&&ctx.refreshActiveEpoch!==ctx.connectionEpoch});};
 document.addEventListener('visibilitychange',resumeProjectionRead);
 window.addEventListener('offline',()=>{
  ctx.connectionEpoch=(ctx.connectionEpoch||0)+1;ctx.verifiedAt=null;ctx.projectionSnapshotController?.abort();
  ctx.projectionWasOffline=true;
 });
 window.addEventListener('online',()=>{
  if(ctx.projectionWasOffline&&navigator.onLine){ctx.projectionWasOffline=false;ctx.retryAt=0;ctx.retryDelay=0;}
  resumeProjectionRead();
 });
}
window.addEventListener('resize',scheduleFitProjection,{passive:true});
 document.addEventListener('qwiz-noise-layout',scheduleFitProjection);
 document.addEventListener('qwiz-noise-boundary',e=>{if(e.detail?.role==='screen'&&e.detail.code===room)scheduleProjectionRefresh();});
 document.addEventListener('load',e=>{if(e.target?.closest?.('#projectionMain'))scheduleFitProjection()},true);
 function initAudiencePreview(){
  // Match the real audience page, including TV overscan and footer.
  QwizStage.audio.enabled=false;QwizStage.audio.stop();
  window.QwizAudiencePreview=Object.freeze({
   show(snapshot,previewRpc=null){
    window.QwizArcade?.stop('screen');window.QwizGeo?.stop('screen');window.QwizNoiseRound?.stop('screen');
    ctx.client={rpc:async(name,args={})=>name==='qwiz_geo_projection'?{data:{active:true},error:null}:typeof previewRpc==='function'?previewRpc(name,args,true):{data:null,error:{message:'Только локальный просмотр'}}};
    ctx.renderKey='';
    render({...snapshot,screen_settings:snapshot.screen_settings||null});
   },
   clear(){
    ctx.renderKey='';clearTimeout(ctx.finalTimer);
    window.QwizArcade?.stop('screen');window.QwizGeo?.stop('screen');window.QwizNoiseRound?.stop('screen');
    ctx.client=null;$('projectionMain').replaceChildren();
   }
  });
 }
 window.addEventListener('DOMContentLoaded',cardPreview?initAudiencePreview:init);
