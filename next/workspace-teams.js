'use strict';
const teamUI={key:'',dragged:null,busy:false,setupKey:''};
const teamSetupHints={
 random:'Участники распределяются случайно.',
 captain:'Капитаны входят первыми и собирают команды по QR.',
 election:'Случайные команды голосуют за своих капитанов.',
 manual:'Распределите участников вручную.'
};
const teamWheelRow=44;
function setTeamUiProperty(node,key,value){if(node[key]!==value)node[key]=value;}
function setTeamUiAttribute(node,key,value){if(node.getAttribute(key)!==value)node.setAttribute(key,value);}
function setTeamOptionAvailability(option,unavailable){
 setTeamUiProperty(option,'hidden',unavailable);
 setTeamUiProperty(option,'disabled',unavailable);
}
function teamWheelItems(id){
 if(id==='teamCount')return Array.from({length:15},(_,i)=>[String(i+1),String(i+1)]);
 return Array.from($('teamMode').options).filter(o=>!o.hidden&&!o.disabled).map(o=>[o.value,o.textContent]);
}
function markTeamWheel(id,index,scroll=false){
 const input=$(id),wheel=$(id+'Wheel'),rows=[...wheel.children];
 index=Math.min(rows.length-1,Math.max(0,index));
 if(index<0)return;
 setTeamUiProperty(input,'value',rows[index].dataset.value);
 setTeamUiAttribute(wheel,'aria-activedescendant',rows[index].id);
 for(let i=0;i<rows.length;i++)setTeamUiAttribute(rows[i],'aria-selected',String(i===index));
 if(scroll&&wheel.clientHeight&&Math.abs(wheel.scrollTop-index*teamWheelRow)>1)wheel.scrollTop=index*teamWheelRow;
 if(id==='teamMode'){
  const help=teamSetupHints[input.value]||'';
  if($('teamModeHelp').textContent!==help)$('teamModeHelp').textContent=help;
 }
}
function refreshTeamWheels(){
 for(const id of ['teamCount','teamMode']){
  const input=$(id),wheel=$(id+'Wheel'),items=teamWheelItems(id),key=JSON.stringify(items);
  if(wheel.itemsKey!==key){
   wheel.itemsKey=key;
   wheel.replaceChildren(...items.map(([value,text],i)=>{
    const option=document.createElement('div');option.id=id+'WheelOption'+i;
    option.dataset.value=value;option.setAttribute('role','option');option.textContent=text;return option;
   }));
  }
  setTeamUiAttribute(wheel,'aria-disabled',String(input.disabled));
  setTeamUiProperty(wheel,'tabIndex',input.disabled?-1:0);
  setTeamUiProperty(wheel.nextElementSibling,'disabled',input.disabled);
  markTeamWheel(id,items.findIndex(([value])=>value===input.value),true);
 }
}
function wireTeamWheel(id){
 const input=$(id),wheel=$(id+'Wheel');
 wheel.nextElementSibling.addEventListener('click',()=>{
  const rows=[...wheel.children],index=rows.findIndex(row=>row.dataset.value===input.value);
  if(rows.length&&!input.disabled)markTeamWheel(id,(index+1)%rows.length,true);
 });
 wheel.addEventListener('scroll',()=>{
  if(input.disabled||!wheel.clientHeight)return;
  const index=Math.round(wheel.scrollTop/teamWheelRow);
  const selected=wheel.children[index];
  if(selected&&selected.dataset.value!==input.value)markTeamWheel(id,index);
 },{passive:true});
 wheel.addEventListener('click',event=>{
  if(input.disabled)return;
  const row=event.target.closest('[role="option"]');
  if(row&&wheel.contains(row))markTeamWheel(id,[...wheel.children].indexOf(row),true);
 });
 wheel.addEventListener('keydown',event=>{
  if(input.disabled)return;
  const index=[...wheel.children].findIndex(row=>row.dataset.value===input.value);
  const next=({ArrowUp:index-1,ArrowDown:index+1,PageUp:index-3,PageDown:index+3,Home:0,End:wheel.children.length-1})[event.key];
  if(Number.isInteger(next)){event.preventDefault();markTeamWheel(id,next,true);}
 });
}

function roomReadiness(s){
 const issues=Array.isArray(s.setup_issues)?s.setup_issues:[];
 const waiting=Math.max(0,Number(s.unassigned_count)||0);
 // A room with mini-games and no regular question rounds is fully playable.
 // Use the server-derived timeline flag, never the number of ordinary questions alone.
 const hasQuestions=Number(s.total)>0,hasGeography=s.has_geo_round===true;
 const hasArcade=s.has_arcade_round===true;
 const ready=issues.length===0&&(hasQuestions||hasGeography||hasArcade);
 const replay=s.phase==='finished',lobby=s.team_lobby;
 const formed=!lobby||(lobby.mode==='random'&&lobby.confirmed)||
  ((lobby.mode==='captain'||lobby.mode==='election')&&lobby.captains_ready);
 const hasPlayers=(s.players||[]).length>0;
 const canStart=s.phase==='lobby'&&ready&&hasPlayers&&waiting===0&&formed&&!teamUI.busy;
 const missing=issues.length?issues.map(x=>x.title+': '+x.reason).join('. '):
  !ready?'Добавьте настроенную мини-игру или вопросы в сборку и обновите комнату.':
  !hasPlayers?'Для начала игры нужен хотя бы один подключённый участник. Пригласите его по QR-коду.':
  waiting>0?'Распределите ожидающих участников по командам: '+waiting+'.':
  !formed&&lobby?.mode==='election'&&lobby.confirmed?'Капитаны избраны: '+lobby.captain_count+' из '+lobby.team_count+'.':
  !formed?'Подтвердите составы команд или завершите выбор капитанов.':
  teamUI.busy?'Применяем настройки команд…':'Все условия выполнены. Можно запускать игру.';
 // A ready room needs no banner; reserve this block for content that needs fixing.
 const showSetupIssue=s.phase==='lobby'&&!ready;
 if($('roomReadiness').hidden===showSetupIssue)$('roomReadiness').hidden=!showSetupIssue;
 updateHostText('roomReadinessTitle',showSetupIssue?'Подготовка не завершена':'');
 updateHostText('roomReadinessText',showSetupIssue?missing:'');
 setTeamUiProperty($('addRoomQuestions'),'hidden',ready);
 setTeamUiProperty($('refreshRoomContent'),'hidden',s.phase!=='lobby'||ready);
 if($('liveStart').disabled===(replay||canStart))$('liveStart').disabled=!(replay||canStart);
 const hint=replay?'Создать новую игровую комнату. Результаты завершённой игры сохранятся.':
  canStart?'Начать текущую игру':missing;
 setTeamUiProperty($('liveStart'),'title',hint);
 if(s.phase==='lobby'){
  updateHostText('liveControlsHint',canStart?'Комнаты и команды готовы — можно начинать.':missing);
 }
}

function teamMember(p,s){
 const movable=!teamUI.busy&&((s.phase==='lobby'&&(!s.team_lobby||['random','election'].includes(s.team_lobby.mode)&&!s.team_lobby.confirmed))||(s.phase!=='finished'&&!p.team_id&&!s.team_lobby));
 return '<div class="team-member" data-player-id="'+esc(p.id)+'" draggable="'+movable+'">'+QwizTeams.avatar(p.avatar)+'<div class="team-member-name">'+esc(p.name)+(p.group?'<small>'+esc(p.group)+'</small>':'')+'</div>'+
 '<select data-team-player="'+esc(p.id)+'" aria-label="Команда: '+esc(p.name)+'" '+(!movable?'disabled':'')+'><option value="">Без команды</option>'+(s.teams||[]).map(t=>'<option value="'+esc(t.id)+'" '+(t.id===p.team_id?'selected':'')+'>'+esc(t.name)+'</option>').join('')+'</select></div>';
}
// The habitat stays full in this panel. Only its accessible answer count changes.
function refreshRosterAnswerLabels(teams){
 const habitats=QwizStage.habitats;
 const cards=$('teamGrid').children;
 for(let i=0;i<teams.length;i++){
  const team=teams[i],card=cards[i];
  if(card?.dataset.dropTeam!==String(team.id))continue;
  const icon=card.querySelector('.team-card-head .habitat-icon');
  if(!icon)continue;
  const size=Math.max(0,Number(team.members??team.players)||0);
  const answered=Math.min(size,Math.max(0,Number(team.answered)||0));
  const habitat=habitats[(Math.max(1,Number(team.position)||1)-1)%habitats.length];
  if(!habitat)continue;
  const label=habitat[1]+': '+answered+' из '+size+' ответили';
  if(icon.getAttribute('aria-label')!==label)icon.setAttribute('aria-label',label);
 }
}
function renderTeamManager(s){
 roomReadiness(s);
 const lobby=s.team_lobby,mode=lobby?.mode==='election'?'election':s.team_mode||'random';
 const editable=s.phase==='lobby'&&!lobby?.confirmed&&!(lobby?.mode==='captain'&&lobby.captain_count>0);
 const select=$('teamMode'),count=s.teams?.length||1;
 const setupKey=[s.code,s.phase,mode,count,!!lobby?.election_supported].join(':');
 if(teamUI.setupKey!==setupKey){
  teamUI.setupKey=setupKey;
  $('teamCount').value=count;select.value=mode;
 }
 for(const id of ['teamCount','teamMode','applyTeamSettings'])setTeamUiProperty($(id),'disabled',!editable||teamUI.busy);
 setTeamOptionAvailability(select.querySelector('option[value="manual"]'),!!lobby&&mode!=='manual');
 setTeamOptionAvailability(select.querySelector('option[value="captain"]'),!lobby);
 setTeamOptionAvailability(select.querySelector('option[value="election"]'),!lobby?.election_supported&&mode!=='election');
 refreshTeamWheels();
 const auto=['random','election'].includes(mode);
 setTeamUiProperty($('shuffleTeams'),'hidden',!auto||!!lobby?.confirmed);
 setTeamUiProperty($('shuffleTeams'),'disabled',!editable||teamUI.busy);
 setTeamUiProperty($('confirmTeams'),'hidden',!lobby||!auto||!!lobby.confirmed||s.phase!=='lobby');
 setTeamUiProperty($('confirmTeams'),'disabled',teamUI.busy||!(s.players||[]).length||(mode==='election'&&s.players.length<count));
 updateHostText('confirmTeams',mode==='election'?'Открыть выборы':'Подтвердить команды');
 const restart=$('hostRestartElection');
 setTeamUiProperty(restart,'hidden',!(s.phase==='lobby'&&mode==='election'&&lobby?.confirmed&&!lobby.captains_ready));
 setTeamUiProperty(restart,'disabled',teamUI.busy);
 updateHostText('teamEditHint',lobby?
  mode==='captain'?
   'Капитаны: '+lobby.captain_count+'/'+lobby.team_count+'. QR команд появятся после набора всех капитанов.':
  mode==='election'?
   lobby.captains_ready?'Капитаны избраны во всех командах.':lobby.confirmed?'Капитаны избраны: '+lobby.captain_count+'/'+lobby.team_count+'. Для победы нужно больше половины голосов команды.':
    'После распределения откройте выборы. Участники проголосуют в своих командах.':
  lobby.confirmed?'Распределение подтверждено.':'После подключения студентов перемешайте или подтвердите составы.':
  mode==='manual'?'Ручная расстановка: участников можно перетаскивать.':'В прежних комнатах действует первоначальное распределение.');
 const players=s.players||[],teams=s.teams||[];
 const effects=s.team_effects||lobby?.effects_history||[];
 const key=JSON.stringify([s.room_id,s.code,s.phase,mode,lobby?.mode,!!lobby,!!lobby?.confirmed,teamUI.busy,
  teams.map(t=>[t.id,t.name,t.position,t.members??t.players]),
  players.map(p=>[p.id,p.name,p.group,p.team_id,p.avatar]),
  (lobby?.captains||[]).map(c=>[c.team_id,c.player_id]),
  effects.map(e=>[e.team_id,e.choice,!!e.applied_at,e.points_awarded])]);
 if(teamUI.key===key){refreshRosterAnswerLabels(teams);return;}
 if(teamUI.dragged||$('teamGrid').contains(document.activeElement)||$('teamPool').contains(document.activeElement))return;
 teamUI.key=key;
 const pending=players.filter(p=>!p.team_id);
 $('teamPool').hidden=!pending.length;
 $('teamPool').innerHTML='<h4>Ожидают команду · '+pending.length+'</h4><div class="team-members">'+pending.map(p=>teamMember(p,s)).join('')+'</div>';
 const captains=new Map((lobby?.captains||[]).map(x=>[x.team_id,x.player_id]));
 const membersByTeam=new Map(),playerNames=new Map(),effectMap=new Map();
 for(const player of players){
  playerNames.set(player.id,player.name);
  if(!membersByTeam.has(player.team_id))membersByTeam.set(player.team_id,[]);
  membersByTeam.get(player.team_id).push(player);
  // Host snapshots order by join time. Keep the first member as legacy delegate.
  if(mode==='random'&&player.team_id&&!captains.has(player.team_id))captains.set(player.team_id,player.id);
 }
 for(const effect of effects){
  if(!effectMap.has(effect.team_id))effectMap.set(effect.team_id,[]);
  effectMap.get(effect.team_id).push(effect);
 }
 $('teamGrid').innerHTML=teams.map(t=>{
   const members=membersByTeam.get(t.id)||[],effects=effectMap.get(t.id)||[];
   return '<article class="team-card" data-drop-team="'+esc(t.id)+'"><div class="team-card-head">'+QwizStage.icon(t,true)+
    '<div><h4>'+esc(t.name)+'</h4><small>'+members.length+' '+(members.length===1?'участник':'участников')+'</small></div></div>'+
    (captains.get(t.id)?'<div class="team-captain-tag">★ '+(mode==='random'?'Капитан (первый по входу): ':'Капитан: ')+esc(playerNames.get(captains.get(t.id))||'Назначен')+'</div>':'')+
    (effects.length?'<div class="team-effects-history"><strong>Бонусы и штрафы</strong>'+effects.map(x=>{
      const labels={headstart:'Фора',teamwork:'Командный рывок',momentum:'Импульс',fog:'Туман',storm:'Шторм',drain:'Потеря очков'};
      const penalty=['fog','storm','drain'].includes(x.choice);
      return '<span class="'+(penalty?'is-penalty':'is-bonus')+'">'+(penalty?'− ':'+ ')+esc(labels[x.choice]||x.choice)+' · '+(x.applied_at?(Number(x.points_awarded)>=0?'+':'')+Number(x.points_awarded)+' очков':'ожидает применения')+'</span>';
    }).join('')+'</div>':'')+
    '<div class="team-members">'+(members.length?members.map(p=>teamMember(p,s)).join(''):'<p class="team-empty">Ожидание участников.</p>')+'</div></article>';
 }).join('');
}
async function teamAction(action,input={}){
 if(!state.room||teamUI.busy)return;teamUI.busy=true;
 $('teamMessage').dataset.action=action;msg('teamMessage','Сохраняем…');renderTeamManager(state.room);
 try{await rpc(['confirm','restart_election'].includes(action)?'qwiz_lobby_action':'qwiz_team_admin',{p_room:state.room.room_id,p_action:action,p_input:input});
  state.channel?.send({type:'broadcast',event:'team',payload:{changed:true}})?.catch(()=>{});
  if('BroadcastChannel' in window){const c=new BroadcastChannel('qwiz-projector-'+state.roomCode);c.postMessage({event:'team'});c.close();}
  teamUI.key='';await refreshLive();msg('teamMessage',action==='shuffle'?'Участники распределены случайно и поровну.':action==='confirm'?(state.room?.team_lobby?.mode==='election'?'Выборы открыты. Участники голосуют в своих командах.':'Команды подтверждены. Экран аудитории показывает их расположение.'):action==='refresh_content'?'Вопросы обновлены из сохранённой сборки.':'Распределение сохранено.');QwizStage.audio.play('accept');
 }catch(e){teamUI.key='';msg('teamMessage',e.message,true);await refreshLive();}
 finally{teamUI.busy=false;if(state.room)renderTeamManager(state.room);}
}
function teamDropClear(){teamUI.dragged=null;all('.is-drop-target,.is-dragging').forEach(el=>el.classList.remove('is-drop-target','is-dragging'));}
window.addEventListener('DOMContentLoaded',()=>{
 // Simulator is initialised independently by workspace.js with explicit loading/error states.
 wireTeamWheel('teamCount');wireTeamWheel('teamMode');refreshTeamWheels();
 $('teamSettings').onsubmit=e=>{e.preventDefault();if(e.target.reportValidity())teamAction('settings',{count:Number($('teamCount').value),mode:$('teamMode').value});};
 $('shuffleTeams').onclick=()=>teamAction('shuffle');$('confirmTeams').onclick=()=>teamAction('confirm');$('hostRestartElection').onclick=()=>{if(confirm('Начать переголосование в командах, которые ещё не выбрали капитана?'))teamAction('restart_election');};$('refreshRoomContent').onclick=()=>teamAction('refresh_content');
 $('addRoomQuestions').onclick=()=>{section('bank');const topic=state.room?.setup_issues?.find(x=>x.topic_id)?.topic_id;if(topic){$('bankTopic').value=topic;loadQuestions();}};

 $('teamManager').addEventListener('change',e=>{if(e.target.matches('[data-team-player]')){const input={player_id:e.target.dataset.teamPlayer,team_id:e.target.value||null};e.target.blur();teamAction('move',input);}});

 $('teamManager').addEventListener('dragstart',e=>{const row=e.target.closest('[data-player-id]');if(!row||row.draggable!==true||e.target.closest('select')){e.preventDefault();return;}teamUI.dragged=row.dataset.playerId;e.dataTransfer.setData('text/plain',teamUI.dragged);e.dataTransfer.effectAllowed='move';row.classList.add('is-dragging');});
 $('teamManager').addEventListener('dragover',e=>{const card=e.target.closest('[data-drop-team]');if(!card||!teamUI.dragged)return;e.preventDefault();card.classList.add('is-drop-target');e.dataTransfer.dropEffect='move';});
 $('teamManager').addEventListener('dragleave',e=>{const card=e.target.closest('[data-drop-team]');if(card&&!card.contains(e.relatedTarget))card.classList.remove('is-drop-target');});
 $('teamManager').addEventListener('drop',e=>{const card=e.target.closest('[data-drop-team]'),player=teamUI.dragged;if(!card||!player)return;e.preventDefault();teamDropClear();teamAction('move',{player_id:player,team_id:card.dataset.dropTeam||null});});
 $('teamManager').addEventListener('dragend',teamDropClear);
});
