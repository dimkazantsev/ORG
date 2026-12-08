/* Audience-only team statistics. No RPCs; the current snapshot is authoritative. */
(function(global){
 'use strict';
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const num=x=>Number.isFinite(Number(x))?Number(x):0;
 const fmt=x=>num(x).toLocaleString('ru-RU',{maximumFractionDigits:1});
 const key=t=>String(t.id??t.team_id??t.name??t.position??'');
 const cols=n=>n<=1?1:n<=4?2:n<=9?3:n<=12?4:5;
 const order=rows=>rows.slice().sort((a,b)=>Number(!!a.missing)-Number(!!b.missing)||(num(a.rank??a.place??a.position)||Infinity)-(num(b.rank??b.place??b.position)||Infinity)||num(b.score??b.points)-num(a.score??a.points));
 const metric=(value,total)=>total>0?Math.min(100,Math.max(0,100*num(value)/total)):0;
 function merge(rows,roster){
  const map=new Map((rows||[]).map(t=>[key(t),t]));
  const byName=new Map((rows||[]).filter(t=>t.name).map(t=>[t.name,t]));
  const seen=new Set();
  const combined=(roster||[]).map(t=>{const r=map.get(key(t))||byName.get(t.name);if(r)seen.add(r);return {...t,...r,id:t.id??r?.id,name:t.name??r?.name,missing:!r};});
  for(const t of rows||[])if(!seen.has(t))combined.push(t);
  return combined;
 }
 function markup(rows,{ranked=false,compact=false,label='Статистика команд'}={}){
  const n=rows.length,c=cols(n),tall=n<=1?1:n<=6?2:n<=12?3:3;
  if(!n)return '<p class="team-matrix-empty">Ожидаем данные команд</p>';
  return '<div class="team-matrix'+(compact?' is-compact':'')+'" role="list" aria-label="'+esc(label)+'" data-team-count="'+n+'" style="--matrix-wide:'+c+';--matrix-tall:'+tall+'">'+rows.map((t,i)=>{
   const bar=t.progress==null?'':'<span class="team-matrix-track" aria-hidden="true"><i style="width:'+Math.max(0,Math.min(100,num(t.progress)))+'%"></i></span>';
   const rank=ranked?'<span class="team-matrix-place">'+esc(t.missing?'—':t.rank||i+1)+'</span>':'<span class="team-matrix-dot" aria-hidden="true"></span>';
   return '<article role="listitem" data-matrix-team="'+esc(key(t))+'" class="team-matrix-card'+(ranked&&i===0&&!t.missing?' is-leader':'')+(t.done?' is-complete':'')+'"><div class="team-matrix-name">'+rank+'<strong title="'+esc(t.name||'Команда')+'">'+esc(t.name||'Команда')+'</strong></div><div class="team-matrix-value"><b>'+esc(t.value??'—')+'</b>'+(t.detail?'<small>'+esc(t.detail)+'</small>':'')+'</div>'+bar+'</article>';
  }).join('')+'</div>';
 }
 function scores(rows,roster=[]){
  return order(merge(rows,roster).map(t=>({...t,rank:t.rank??t.place??(t.missing?null:t.position),score:t.missing?null:t.score,value:t.missing||t.score==null?'—':fmt(t.score),detail:t.missing||t.score==null?'Нет данных':''})));
 }
 function answers(rows,finished=false){
  const list=rows.map(t=>{const total=t.members??t.players;return {...t,value:finished?(t.score==null?'—':fmt(t.score)):fmt(t.answered)+(total==null?'':' / '+fmt(total)),detail:finished?'всего баллов':'ответили',progress:finished||total==null?null:metric(t.answered,num(total))};});
  return finished?order(list.map(t=>({...t,rank:t.rank??null,position:null}))):list;
 }
 function arcade(v,roster=[]){
  const mode=v.mode,teams=merge(mode==='blitz'?(v.consensus?.team_progress||[]):(v.teams||[]),roster.length?roster:(v.teams||[]));
  const max=Math.max(1,...teams.map(t=>num(t.points)));
  return teams.map(t=>{
   const d=(v.extra?.players||[]).find(p=>String(p.team_id)===key(t));
   const basic={...t,rank:t.missing?null:t.place??t.rank,position:null,value:'—',detail:'Нет данных',progress:null};
   if(t.missing)return basic;
   if(mode==='captain')return {...basic,value:d?fmt(d.pairs)+' / 6':'0 / 6',detail:d?.completed_ms!=null?Math.ceil(num(d.completed_ms)/1000)+' сек.':fmt(d?.moves)+' ходов',progress:metric(d?.pairs,6),done:d?.completed_ms!=null};
   if(mode==='blitz')return {...basic,value:fmt(t.votes)+' / '+fmt(t.members),detail:t.submitted?'Ответ принят':'голосов',progress:metric(t.votes,num(t.members)),done:!!t.submitted};
   if(mode==='sequence_memory')return {...basic,value:fmt(t.points)+' / 10',detail:'баллы',progress:metric(t.points,10)};
   if(mode==='tug')return {...basic,value:fmt(t.taps),detail:num(t.points)!==num(t.taps)?fmt(t.points)+' на игрока':'нажатий',progress:metric(t.points,max)};
   if(mode==='rocket')return {...basic,value:fmt(d?.cleared??t.points),detail:'препятствий',progress:metric(t.points,max)};
   return {...basic,value:fmt(t.points),detail:'баллы',progress:metric(t.points,max)};
  });
 }
 const cache=new WeakMap();
 function paint(host,rows,options={}){
  if(!host)return;
  const prev=cache.get(host),prior=prev?.order||[],known=new Map(prior.map((k,i)=>[k,i]));
  const stable=options.ranked?order(rows):rows.slice().sort((a,b)=>(known.get(key(a))??Infinity)-(known.get(key(b))??Infinity));
  const html=markup(stable,options);
  if(prev?.html===html)return;
  host.innerHTML=html;cache.set(host,{html,order:stable.map(key)});
  host.dispatchEvent(new Event('qwiz-team-matrix-change',{bubbles:true}));
 }
 global.QwizTeamMatrix=Object.freeze({markup,paint,merge,scores,answers,arcade,cols});
})(typeof window==='undefined'?globalThis:window);
