'use strict';
// Edit the same local cards as the round editor. Only the normal build save writes.
window.QwizBonusSettings=(()=>{
 const mode=c=>c?.settings?.arcade_mode;
 const low=c=>['blitz','sequence_memory'].includes(mode(c));
 const active=c=>['tug','blitz','captain','sequence_memory'].includes(mode(c))&&['round','bonus','duel'].includes(c.type);
 const options=[['auto','Автоматически · 18–24 сек.'],...[18,19,20,21,22,23,24].map(n=>[String(n),n+' сек.'])];
 const timing=c=>c.settings.bonus_vote_seconds==null?'auto':String(c.settings.bonus_vote_seconds);
 const allowed=value=>options.some(([v])=>v===String(value));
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
  if(!allowed(timing(c)))invalid.push('Время голосования: автоматически или 18–24 сек.');
  return invalid;
 }
 const summary=c=>fields(c).map((f,i)=>{
  const v=value(c,f);
  return i===0?'В рейтинг: +'+v:f[0]==='bonus_min_points'?'От '+v+' игровых очков':f[0]==='bonus_percent'?'Участие от '+v+'%':'Отрыв от '+v;
 }).concat(mode(c)==='blitz'?['Правильный ответ']:[]).join(' · ');
 function optionMarkup(current){
  const choices=allowed(current)?options:[['','Разное по играм'],...options];
  return choices.map(([val,label])=>'<option value="'+val+'"'+(val===current?' selected':'')+(val===''?' disabled':'')+'>'+label+'</option>').join('');
 }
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
  const select=document.getElementById('buildVoteTime'), times=new Set(getCards().filter(active).map(timing));
  if(reset){
   const common=times.size===1?[...times][0]:'';
   select.innerHTML=optionMarkup(allowed(common)?common:'');
  }
  document.getElementById('buildApplyVote').disabled=!allowed(select.value)||times.size===0||(times.size===1&&times.has(select.value));
 }
 function render(cards,esc,title){
  const el=document.getElementById('buildBonusRows'),list=cards.filter(active);
  document.getElementById('buildBonusTime').hidden=list.length===0;
  el.innerHTML=list.length?list.map(c=>{
   const i=cards.indexOf(c);
   return '<details class="build-bonus-row" data-bonus-card="'+i+'"><summary><strong>'+esc((i+1)+'. '+title(c))+'</strong><span data-bonus-summary>'+esc(summary(c))+'</span></summary><div class="build-bonus-fields">'+
    fields(c).map(f=>'<label>'+f[1]+'<input type="number" inputmode="numeric" step="1" required min="'+f[2]+'" max="'+f[3]+'" data-bonus-key="'+f[0]+'" value="'+esc(value(c,f))+'"><small>'+f[2]+'–'+f[3]+'</small></label>').join('')+
    '<label>Время для этой игры<select data-bonus-key="bonus_vote_seconds">'+optionMarkup(timing(c))+'</select></label></div></details>';
  }).join(''):'<p class="empty">В этой сборке нет мини-игр с бонусным голосованием. Их можно добавить во вкладке «Раунды».</p>';
  syncTime(true);
 }
 function bind(cards,changed){
  getCards=cards;onChange=changed;
  document.getElementById('buildVoteTime').addEventListener('change',()=>syncTime());
  document.getElementById('buildApplyVote').addEventListener('click',()=>{
   const select=document.getElementById('buildVoteTime');
   if(!applyTime(getCards(),select.value))return;
   for(const field of document.querySelectorAll('#buildBonusRows select'))field.value=select.value;
   syncTime(true);onChange();
  });
  document.getElementById('buildBonusRows').addEventListener('input',e=>{
   const field=e.target,key=field.dataset.bonusKey,row=field.closest('[data-bonus-card]');
   if(!key||!row)return;
   const c=getCards()[Number(row.dataset.bonusCard)];
   if(!active(c))return;
   if(key==='bonus_vote_seconds'){
    if(!applyTime([c],field.value))return;
    syncTime(true);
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
