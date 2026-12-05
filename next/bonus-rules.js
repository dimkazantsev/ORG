'use strict';
// Edit the same local cards as the round editor. Only the normal build save writes.
window.QwizBonusSettings=(()=>{
 const mode=c=>c?.settings?.arcade_mode;
 const low=c=>['blitz','sequence_memory'].includes(mode(c));
 const active=c=>['tug','blitz','captain','sequence_memory'].includes(mode(c))&&['round','bonus','duel'].includes(c.type);
 const timing=c=>c.settings.bonus_vote_seconds==null?'auto':String(c.settings.bonus_vote_seconds);
 const voteMin=2,voteMax=2147480000; // Two voting stages; headroom for the SQL integer deadline arithmetic.
 const fixedTime=value=>/^[0-9]+$/.test(String(value))&&Number(value)>=voteMin&&Number(value)<=voteMax;
 const allowed=value=>value==='auto'||fixedTime(value);
 const help={
  arcade_score_points:'Столько баллов добавится к общему счёту квиза '+ 'за победу или правильный ответ в этой мини-игре.',
  bonus_min_points:'Сколько очков нужно набрать в самой мини-игре, чтобы получить право голосовать за эффект. Это не общий счёт квиза.',
  bonus_percent:'Какая доля команды должна сыграть. Например, при 70% в команде из 10 человек должны сыграть минимум 7.',
  bonus_lead:'На сколько очков нужно опередить ближайшего соперника в этой игре. Например, при счёте 42:35 отрыв равен 7. Ноль снимает требование к отрыву.',
  bonus_vote_seconds:'Общий лимит на оба голосования. Введите целое число секунд, не меньше двух. Если оставить поле пустым, действует правило игры.'
 };
 const fields=c=>[
  ['arcade_score_points','Баллы в рейтинг',0,low(c)?10:200,low(c)?10:15],
  ...(mode(c)==='blitz'?[]:[['bonus_min_points','Минимум игровых очков',1,low(c)?10:200,1]]),
  ...(['tug','sequence_memory'].includes(mode(c))?[['bonus_percent','Участие команды, %',50,100,70]]:[]),
  ...(mode(c)==='blitz'?[]:[['bonus_lead','Минимальный отрыв в очках',0,200,15]])
 ];
 const value=(c,[key,,,,fallback])=>c.settings[key]??fallback;
 const valid=(v,min,max)=>v!==''&&Number.isInteger(Number(v))&&Number(v)>=min&&Number(v)<=max;
 function issues(c){
  if(!active(c))return [];
  const invalid=fields(c).filter(f=>!valid(value(c,f),f[2],f[3])).map(([,label,min,max])=>label+': от '+min+' до '+max);
  if(!allowed(timing(c)))invalid.push('Время голосования: введите целое число секунд, не меньше двух.');
  return invalid;
 }
 const summary=c=>fields(c).map((f,i)=>{
  const v=value(c,f);
  return i===0?'В рейтинг: +'+v:f[0]==='bonus_min_points'?'От '+v+' игровых очков':f[0]==='bonus_percent'?'Участие от '+v+'%':'Отрыв от '+v;
 }).concat((mode(c)==='blitz'?['Правильный ответ']:[]).concat(c.settings.adaptive_team_size===true?['Учёт размера команд']:[])).join(' · ');
 function applyTime(cards,value){
  if(!allowed(value))return false;
  for(const c of cards.filter(active)){
   if(value==='auto')delete c.settings.bonus_vote_seconds;
   else c.settings.bonus_vote_seconds=Number(value);
  }
  return true;
 }
 let getCards=()=>[], onChange=()=>{};
 function syncTime(reset=false){
  const input=document.getElementById('buildVoteTime'), times=new Set(getCards().filter(active).map(timing));
  const common=times.size===1?[...times][0]:'';
  if(reset)input.value=fixedTime(common)?common:'';
  const invalid=input.validity.badInput||(input.value!==''&&!fixedTime(input.value));
  document.getElementById('buildVoteError').hidden=!invalid;
  input.setAttribute('aria-invalid',String(invalid));
  document.getElementById('buildApplyVote').disabled=invalid||!fixedTime(input.value)||times.size===0||common===input.value;
  document.getElementById('buildVoteCurrent').textContent=times.size>1?'Сейчас: разное время по играм.':
    fixedTime(common)?'Сейчас: '+common+' сек. во всех мини-играх.':
    times.has('auto')?'Общее время пока не задано. Действуют правила мини-игр.':'';
 }
 function fieldMarkup(f,v,i,esc){
  const [key,label,min,max]=f,id='buildBonus-'+i+'-'+key,timer=key==='bonus_vote_seconds';
  return '<label for="'+id+'"><span>'+label+'</span><input id="'+id+'" type="number" inputmode="numeric" step="1"'+
   (timer?' placeholder="Не задано"':' required')+' min="'+min+'" max="'+max+'" data-bonus-key="'+key+
   '" aria-describedby="'+id+'-help" value="'+esc(v)+'"><small id="'+id+'-help">'+help[key]+'</small></label>';
 }
 function render(cards,esc,title){
  const el=document.getElementById('buildBonusRows'),list=cards.filter(active);
  for(const id of ['bonusShared','bonusGamesHead','buildBonusTime'])document.getElementById(id).hidden=list.length===0;
  el.innerHTML=list.length?list.map(c=>{
   const i=cards.indexOf(c);
   const [score,...limits]=fields(c);
   const group=(label,controls)=>'<fieldset><legend>'+label+'</legend><div class="bonus-field-grid">'+controls+'</div></fieldset>';
   return '<details class="build-bonus-row" data-bonus-card="'+i+'"><summary><strong>'+esc((i+1)+'. '+title(c))+'</strong><span data-bonus-summary>'+esc(summary(c))+'</span></summary><div class="build-bonus-fields">'+
    group('Начисление баллов',fieldMarkup(score,value(c,score),i,esc))+
    (limits.length?group('Допуск к голосованию',limits.map(f=>fieldMarkup(f,value(c,f),i,esc)).join('')):'')+
    group('Таймер',fieldMarkup(['bonus_vote_seconds','Время для этой игры, сек.',voteMin,voteMax],timing(c)==='auto'?'':timing(c),i,esc))+'</div></details>';
  }).join(''):'<p class="empty">В этой сборке нет мини-игр с бонусным голосованием. Их можно добавить во вкладке «Раунды».</p>';
  const toggle=document.getElementById('buildAdaptiveTeamSize');
  toggle.disabled=!list.length;
  const selected=list.filter(c=>c.settings.adaptive_team_size===true).length;
  toggle.checked=selected>0&&selected===list.length;
  toggle.indeterminate=selected>0&&selected<list.length;
  document.getElementById('buildAdaptiveSettings').hidden=!list.length;
  syncTime(true);
 }
 function bind(cards,changed){
  getCards=cards;onChange=changed;
  document.getElementById('buildAdaptiveTeamSize').addEventListener('change',e=>{
   const enabled=e.target.checked, list=getCards();
   list.forEach((c,i)=>{
    if(!active(c))return;
    if(enabled)c.settings.adaptive_team_size=true;
    else delete c.settings.adaptive_team_size;
    const row=document.querySelector('[data-bonus-card="'+i+'"] [data-bonus-summary]');
    if(row)row.textContent=summary(c);
   });
   onChange();
  });
  document.getElementById('buildVoteTime').addEventListener('input',()=>syncTime());
  document.getElementById('buildApplyVote').addEventListener('click',()=>{
   const input=document.getElementById('buildVoteTime');
   if(!input.validity.valid||!fixedTime(input.value)||!applyTime(getCards(),input.value))return;
   for(const field of document.querySelectorAll('#buildBonusRows [data-bonus-key=bonus_vote_seconds]'))field.value=input.value;
   syncTime(true);onChange();
  });
  document.getElementById('buildBonusRows').addEventListener('input',e=>{
   const field=e.target,key=field.dataset.bonusKey,row=field.closest('[data-bonus-card]');
   if(!key||!row)return;
   const c=getCards()[Number(row.dataset.bonusCard)];
   if(!active(c))return;
   if(key==='bonus_vote_seconds'){
    if(field.value===''&&!field.validity.badInput)delete c.settings.bonus_vote_seconds;
    else c.settings.bonus_vote_seconds=field.value===''?'':Number(field.value);
    syncTime();
   }else{
    if(!fields(c).some(f=>f[0]===key))return;
    c.settings[key]=field.value===''?'':Number(field.value);
    row.querySelector('[data-bonus-summary]').textContent=summary(c);
   }
   onChange();
  });
 }
 return Object.freeze({render,bind,issues,applyTime,timing,fields});
})();
