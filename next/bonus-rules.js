'use strict';
// Shared voting configuration is stored even before compatible games are added.
window.QwizBonusSettings=(()=>{
 const mode=c=>c?.settings?.arcade_mode;
 const low=c=>['blitz','sequence_memory'].includes(mode(c));
 const voteCard=c=>typeof mode(c)==='string'&&mode(c).length>0&&['round','bonus','duel'].includes(c.type);
 const active=c=>voteCard(c)&&Object.hasOwn(durationRules,mode(c));
 const timing=c=>c.settings.bonus_vote_seconds==null?'auto':String(c.settings.bonus_vote_seconds);
 const voteMin=2,voteMax=2147480000;
 const valid=(v,min,max)=>v!==''&&Number.isInteger(Number(v))&&Number(v)>=min&&Number(v)<=max;
 const fixedTime=v=>/^\d+$/.test(String(v))&&valid(v,voteMin,voteMax);
 const allowed=v=>v==='auto'||fixedTime(v);
 const durationMax=2147480000;
 const durationRules={noise:[5,120,20,0],tug:[5,durationMax,45,0],blitz:[5,durationMax,60,0],captain:[5,durationMax,100,0],sequence_memory:[5,durationMax,45,0],rocket:[5,durationMax,45,0],russia_map:[5,durationMax,570,0]};
 const hasBonus=c=>['tug','captain','sequence_memory','rocket'].includes(mode(c));
 const duration=c=>{
  const [min,max,def,offset]=durationRules[mode(c)];
  if(mode(c)==='russia_map'&&c.settings.arcade_seconds==null)return Math.max(5,(Number(c.settings.geo_count)||15)*((Number(c.settings.seconds)||30)+(Number(c.settings.answer_seconds)||8)));
  const configured=Number(c.settings.arcade_seconds);
  return c.settings.arcade_seconds==null||!Number.isFinite(configured)?def:Math.min(max,Math.max(min,configured+offset));
 };
 const voteHint='Авто: 60 секунд суммарно на выбор 1 из 2 стратегий и затем 1 из 3 эффектов. Оба шага делят один таймер. Когда все допущенные игроки команды завершили выбор, игра сразу идёт дальше. Вручную: укажите общий лимит от 2 секунд. В играх без командного голосования пауза не добавляется.';
 const help={
  arcade_score_points:'Сколько баллов добавится к общему счёту за победу или правильный ответ в поддерживаемой игре. 0 — не начислять.',
  bonus_min_points:'Сколько игровых очков нужно набрать, чтобы победившая команда получила голосование. Не меняет баллы в общем рейтинге.',
  bonus_percent:'Какая доля команды должна сыграть для допуска к голосованию. Например, при 70% из 10 человек нужны 7.',
  bonus_lead:'На сколько игровых очков победитель должен опередить ближайшую команду, чтобы получить голосование. 0 отключает только этот порог.',
  arcade_seconds:'Время игры, не включая 10 секунд правил и командное голосование. У «Секретного кода» это время ответа после подготовки и показа, у карты — лимит всей карты. Для «Шум и гам» доступно 5–120 секунд; больший лимит из старой сборки не заменяет время замера.',
  bonus_vote_seconds:voteHint
 };
 const fields=c=>!hasBonus(c)?[]:[
  ['arcade_score_points','Баллы в рейтинг',0,low(c)?10:200,low(c)?10:15],
  ...(mode(c)==='blitz'?[]:[['bonus_min_points','Минимум игровых очков',1,low(c)?10:200,1]]),
  ...(['tug','sequence_memory','rocket'].includes(mode(c))?[['bonus_percent','Участие команды, %',5,100,70]]:[]),
  ...(mode(c)==='blitz'?[]:[['bonus_lead','Минимальный отрыв в очках',0,200,15]])
 ];
 const voteField=['bonus_vote_seconds','Время голосования, сек.',voteMin,voteMax,'auto'];
 const allFields=c=>[...fields(c),...(active(c)?[['arcade_seconds','Время мини-игры, сек.',...durationRules[mode(c)].slice(0,3)]]:[]),voteField];
 const value=(c,[key,,,,fallback])=>key==='arcade_seconds'?duration(c):key==='bonus_vote_seconds'?timing(c):c.settings[key]??fallback;
 function setValue(c,key,v){
  if(key==='bonus_vote_seconds'&&v==='auto')delete c.settings[key];
  else c.settings[key]=key==='arcade_seconds'?Number(v)-durationRules[mode(c)][3]:Number(v);
 }
 function groups(cards){
  const buckets=new Map();
  for(const c of cards.filter(voteCard))for(const f of allFields(c)){
   const [key,label,min,max]=f;
   if(!buckets.has(key))buckets.set(key,{key,label,min,max,cards:[],values:new Set()});
   const g=buckets.get(key);
   g.min=Math.max(g.min,min);g.max=Math.min(g.max,max);g.cards.push(c);g.values.add(String(value(c,f)));
  }
  if(!buckets.has(voteField[0]))buckets.set(voteField[0],{key:voteField[0],label:voteField[1],min:voteMin,max:voteMax,cards:[],values:new Set([getCommon().bonus_vote_seconds??'auto'].map(String))});
  return buckets;
 }
 function applyShared(cards,changes){
  const by=groups(cards), entries=Object.entries(changes);
  if(!entries.length||entries.some(([k,v])=>{
   const g=by.get(k);
   return !g||!(k==='bonus_vote_seconds'||g.cards.length>=2||Object.hasOwn(getCommon(),k))||!(k==='bonus_vote_seconds'&&v==='auto'||valid(v,g.min,g.max));
  }))return false;
  for(const [k,v] of entries)for(const c of by.get(k).cards){
   if(k==='arcade_seconds')delete c.settings.arcade_seconds_override;
   setValue(c,k,v);
  }
  return true;
 }
 function inherit(cards,c){
  if(!voteCard(c))return;
  for(const f of allFields(c)){
   const [key,,min,max]=f,g=groups(cards).get(key);
   if(!g?.cards.length||g.values.size!==1)continue;
   const v=[...g.values][0];
   if(key==='bonus_vote_seconds'&&v==='auto'||valid(v,min,max))setValue(c,key,v);
  }
  const others=cards.filter(c=>active(c)&&hasBonus(c));
  if(hasBonus(c)&&others.length>=1&&others.every(game=>game.settings.adaptive_team_size===true))c.settings.adaptive_team_size=true;
 }
 function applyCommon(c,common){
  if(!voteCard(c))return;
  for(const [key] of allFields(c)){
   if(!Object.hasOwn(common,key))continue;
   if(key==='arcade_seconds'&&((!hasBonus(c)&&c.settings.arcade_seconds_override===true)||(mode(c)==='noise'&&Number(common[key])>120)))continue;
   setValue(c,key,key==='bonus_vote_seconds'&&common[key]===null?'auto':common[key]);
  }
  if(hasBonus(c)&&Object.hasOwn(common,'adaptive_team_size'))c.settings.adaptive_team_size=common.adaptive_team_size;
 }
 function issues(c){
  if(!voteCard(c))return [];
  const invalid=fields(c).filter(f=>!valid(value(c,f),f[2],f[3])).map(([,label,min,max])=>label+': от '+min+' до '+max);
  if(active(c)&&c.settings.arcade_seconds!=null&&!valid(c.settings.arcade_seconds,5,durationRules[mode(c)][1]))invalid.push('Время мини-игры: целое число от 5 секунд.');
  if(!allowed(timing(c)))invalid.push('Время голосования: введите целое число секунд, не меньше двух.');
  return invalid;
 }
 const summary=c=>fields(c).map((f,i)=>{
  const v=value(c,f);
  return i===0?'В рейтинг: +'+v:f[0]==='bonus_min_points'?'От '+v+' игровых очков':f[0]==='bonus_percent'?'Участие от '+v+'%':'Отрыв от '+v;
 }).concat([duration(c)+(mode(c)==='blitz'?' с ставок':mode(c)==='sequence_memory'?' с ответа после показа':' с игры'),'10 с правил'],mode(c)==='blitz'?['Пропуск одного раунда']:[],hasBonus(c)&&c.settings.adaptive_team_size===true?['Учёт размера команд']:[]).join(' · ');
 function applyTime(cards,v){
  if(!allowed(v))return false;
  for(const c of cards.filter(voteCard))setValue(c,'bonus_vote_seconds',v);
  return true;
 }
 const adaptiveHelp=m=>m==='tug'?'Включено: сумма нажатий делится на число игроков команды на старте. Минимум игровых очков и отрыв проверяются по среднему на игрока, участие — по доле игроков стартового состава. Выключено: сравниваются суммы нажатий, а состав для порога участия определяется на момент расчёта.':m==='sequence_memory'?'Средний балл по стартовому составу применяется всегда; неответившие получают 0. Переключатель фиксирует состав и число ответивших для порога участия: присоединившиеся после старта не учитываются.':m==='captain'?'Результат определяется игрой капитана и не делится на размер команды. При включении численность в статистике берётся на момент старта; условия победы и допуска капитана не меняются.':'Размер команды учитывается только в поддерживаемых механиках.';
 const $=id=>document.getElementById(id);
 let getCards=()=>[],onChange=()=>{},getCommon=()=>({}),viewEsc,viewTitle;
 let renderedCards=[];
 function fieldMarkup({key,label,min,max},v,id,esc,shared=false,scope=''){
  const attr=shared?'data-shared-bonus':'data-bonus-key',timer=key==='bonus_vote_seconds';
  const hint=key==='arcade_seconds'?(max===120?'5–120 секунд':'От 5 секунд'):key==='bonus_percent'?'5–100%':key==='bonus_vote_seconds'?'От 2 секунд или авто':min+'–'+max;
  return '<label class="bonus-setting" for="'+id+'"><span class="settings-field-name">'+label+'</span><input id="'+id+'" type="number" inputmode="numeric" step="1" min="'+min+'" max="'+max+
   '" '+attr+'="'+key+'" aria-describedby="'+id+'-help" value="'+esc(v==='auto'?'':v??'')+'"'+
   (v===undefined?' placeholder="Разные"':timer?' placeholder="Авто: 60 сек."':'')+
   '><span class="bonus-range" aria-hidden="true">'+hint+'</span><small id="'+id+'-help"'+(shared?' class="settings-a11y-text"':'')+'>'+esc(help[key]+(scope?' '+scope+'.':'')+(v===undefined?' Сохранены разные значения.':''))+'</small></label>';
 }
 function render(cards,esc,title){
  viewEsc=esc;viewTitle=title;
  const el=$('buildBonusRows'),open=new Set([...el.querySelectorAll('details[open]')].map(e=>renderedCards[Number(e.dataset.bonusCard)]).filter(Boolean));
  renderedCards=cards.slice();
  const list=cards.filter(active),by=groups(cards),common=[...by.values()].filter(g=>g.key==='bonus_vote_seconds'||g.cards.length>=2||Object.hasOwn(getCommon(),g.key));
  $('bonusShared').hidden=!common.length;
  $('bonusGamesHead').hidden=!list.length;
  $('buildBonusTime').hidden=!common.length;
  $('buildSharedBonusFields').innerHTML=common.map(g=>{
   const current=g.values.size===1?[...g.values][0]:undefined;
   return fieldMarkup(g,current,g.key==='bonus_vote_seconds'?'buildVoteTime':'shared-'+g.key,esc,true,
    g.key==='bonus_vote_seconds'?'Сохраняется для всех мини-игр':g.cards.length===list.length?'Для всех мини-игр':'Для игр: '+g.cards.map(title).join(', '));
  }).join('');
  $('sharedBonusHelp').innerHTML=common.map(g=>'<div><dt>'+esc(g.label)+'</dt><dd>'+esc(help[g.key])+' '+esc(g.key==='bonus_vote_seconds'?'Сохраняется для всех мини-игр.':g.cards.length===list.length?'Для всех мини-игр.':'Для игр: '+g.cards.map(title).join(', ')+'.')+'</dd></div>').join('');
  el.innerHTML=list.length?list.map(c=>{
   const i=cards.indexOf(c);
   const controls=allFields(c).filter(([key])=>key!=='bonus_vote_seconds'&&((!hasBonus(c)&&key==='arcade_seconds')||(!Object.hasOwn(getCommon(),key)&&by.get(key).cards.length===1))).map(f=>
    fieldMarkup({key:f[0],label:f[1],min:f[2],max:f[3]},value(c,f),'buildBonus-'+i+'-'+f[0],esc)).join('');
   const challenge=mode(c)==='sequence_memory'?
    '<label>Испытание «Секретного кода»<select data-special-challenge>'+[...$('cardSecretChallenge').options].map(o=>
     '<option value="'+esc(o.value)+'"'+(String(c.settings.secret_challenge||0)===o.value?' selected':'')+'>'+esc(o.textContent)+'</option>').join('')+'</select></label>':'';
   const adaptive=list.filter(hasBonus).length===1&&hasBonus(c)&&!Object.hasOwn(getCommon(),'adaptive_team_size')?'<label class="build-adaptive-toggle"><input type="checkbox" data-local-adaptive'+(c.settings.adaptive_team_size===true?' checked':'')+'> Подстраивать под размер команд</label><p class="small-help">'+esc(adaptiveHelp(mode(c)))+'</p>':'';
   return '<details class="build-bonus-row" data-bonus-mode="'+mode(c)+'" data-bonus-card="'+i+'"'+(open.has(c)?' open':'')+'><summary><strong>'+esc(title(c))+
    '</strong><span data-bonus-summary>'+esc(summary(c))+'</span></summary><div class="build-bonus-fields"><div class="bonus-field-grid">'+controls+challenge+adaptive+
    '</div>'+(mode(c)==='blitz'?'<div class="roulette-settings-note"><strong>Индивидуальная игра на выбывание</strong><span>10 секунд правил · 8 позиций · пропуск следующего раунда. Баллы и бонусное голосование не применяются.</span></div>':'')+(!controls&&!challenge&&!adaptive?'<p class="small-help">У этой карточки все параметры заданы выше.</p>':'')+'</div></details>';
  }).join(''):'<p class="empty">В этой сборке нет мини-игр. Их можно добавить во вкладке «Раунды».</p>';
  const toggle=$('buildAdaptiveTeamSize'),eligible=list.filter(hasBonus),n=eligible.filter(c=>c.settings.adaptive_team_size===true).length;
  toggle.disabled=eligible.length<2&&!Object.hasOwn(getCommon(),'adaptive_team_size');
  toggle.checked=n>0&&n===eligible.length;
  toggle.indeterminate=n>0&&n<eligible.length;
  $('buildAdaptiveSettings').hidden=eligible.length<2&&!Object.hasOwn(getCommon(),'adaptive_team_size');
  $('buildVoteCurrent').textContent=common.some(g=>g.values.size>1)?'Разные значения сохранятся, если их не менять.':'Общие значения сохраняются для новых карточек этой сборки.';
  syncShared();
 }
 function syncShared(){
  const pending=[...$('buildSharedBonusFields').querySelectorAll('[data-touched]')];
  const bad=pending.find(input=>input.validity.badInput||input.value!==''&&!input.validity.valid);
  $('buildVoteError').hidden=!bad;
  $('buildVoteError').textContent=bad?(bad.dataset.sharedBonus==='arcade_seconds'?'Введите целое число секунд от 5 в пределах технического диапазона.':'Допустимое значение: целое число от '+bad.min+' до '+bad.max+'.'):'';
  $('buildApplyVote').disabled=!!bad||!pending.some(input=>input.value!==''||input.dataset.sharedBonus==='bonus_vote_seconds');
 }
 function bind(cards,changed,common=()=>({})){
  getCards=cards;onChange=changed;getCommon=common;
  $('buildAdaptiveTeamSize').addEventListener('change',e=>{
   for(const c of getCards().filter(c=>active(c)&&hasBonus(c))){
    if(e.target.checked)c.settings.adaptive_team_size=true;
    else delete c.settings.adaptive_team_size;
   }
   getCards().forEach((c,i)=>{
    const label=document.querySelector('[data-bonus-card="'+i+'"] [data-bonus-summary]');
    if(label&&active(c))label.textContent=summary(c);
   });
   onChange({adaptive_team_size:e.target.checked});
  });
  $('buildSharedBonusFields').addEventListener('input',e=>{e.target.dataset.touched='true';syncShared()});
  $('buildVoteAuto')?.addEventListener('click',()=>{
   const input=$('buildVoteTime');if(!input)return;
   input.value='';input.placeholder='Авто: 60 сек.';input.dataset.touched='true';syncShared();
  });
  $('buildApplyVote').addEventListener('click',()=>{
   const changes=Object.fromEntries([...$('buildSharedBonusFields').querySelectorAll('[data-touched]')].filter(x=>x.value!==''||x.dataset.sharedBonus==='bonus_vote_seconds').map(x=>[x.dataset.sharedBonus,x.value||'auto']));
   if(!applyShared(getCards(),changes))return;
   onChange(Object.fromEntries(Object.entries(changes).map(([k,v])=>[k,v==='auto'?null:Number(v)])));render(getCards(),viewEsc,viewTitle);
  });
  $('buildBonusRows').addEventListener('input',e=>{
   const field=e.target,key=field.dataset.bonusKey,row=field.closest('[data-bonus-card]');
   if(!row)return;
   const c=getCards()[Number(row.dataset.bonusCard)];
   if(!active(c))return;
   if(field.matches('[data-special-challenge]'))c.settings.secret_challenge=Number(field.value);
   else if(field.matches('[data-local-adaptive]')){
    if(field.checked)c.settings.adaptive_team_size=true;
    else delete c.settings.adaptive_team_size;
   }else if(key==='bonus_vote_seconds'&&!field.value&&!field.validity.badInput)setValue(c,key,'auto');
   else if(key&&field.validity.valid&&field.value!==''){
    setValue(c,key,field.value);
    if(key==='arcade_seconds'&&!hasBonus(c))c.settings.arcade_seconds_override=true;
   }
   else return;
   row.querySelector('[data-bonus-summary]').textContent=summary(c);
   if(key==='arcade_seconds'&&mode(c)==='blitz'){const g=groups(getCards()).get(key),shared=$('buildSharedBonusFields').querySelector('[data-shared-bonus="arcade_seconds"]');if(shared&&!shared.hasAttribute('data-touched')){shared.value=g.values.size===1?[...g.values][0]:'';shared.placeholder=g.values.size===1?'':'Разные';}}
   onChange();
  });
 }
 return Object.freeze({render,bind,issues,applyTime,timing,fields,groups,applyShared,inherit,duration,applyCommon});
})();
