'use strict';
const $=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inline=window.parent!==window;
const previewHost=inline?window.parent:window.opener;
const send=message=>previewHost?.postMessage(message,location.origin);
const closePreview=()=>inline?send({type:'qwiz-preview-close'}):window.close();
let ready=false;
let memoryTimer=null;
function stripesMarkup(option){
 const o=option||{},stripes=Array.isArray(o.stripes)?o.stripes:[];
 if(![2,3,4].includes(stripes.length)||!stripes.every(s=>/^#[0-9a-fA-F]{6}$/.test(s)))return '';
 const vertical=o.orientation==='vertical';
 return '<span class="preview-striped '+(vertical?'vertical':'horizontal')+'" role="img" aria-label="Цветные полосы, вариант ответа">'+stripes.map(color=>'<span style="background:'+esc(color)+'"></span>').join('')+'</span>';
}
function optionMarkup(option,index){
 const letter='<b class="preview-letter">'+String.fromCharCode(65+index)+'</b>';
 if(typeof option==='string')return letter+'<span>'+esc(option)+'</span>';
 if(option?.stripes)return letter+stripesMarkup(option);
 if(/^https:\/\//.test(option?.image_url||''))return letter+'<span class="flag-choice-with-label"><img class="preview-flag" src="'+esc(option.image_url)+'" alt="Флаг, вариант '+String.fromCharCode(65+index)+'" loading="lazy">'+(typeof option.label==='string'?'<span class="flag-choice-label">'+esc(option.label)+'</span>':'')+'</span>';
 return letter+'<span>Вариант '+String.fromCharCode(65+index)+'</span>';
}
window.addEventListener('message',e=>{
 if(e.origin!==location.origin||e.source!==previewHost||e.data?.type!=='qwiz-preview-data')return;
 const {question:q,index,total}=e.data;if(!q)return;
 clearInterval(memoryTimer);
 const cinema=q.solution?.cinema===true,painting=q.tags?.includes('paintings:20261206');
 const music=q.kind==='audio'&&q.tags?.includes('music:20261206');

 $('previewMode').textContent=QwizStage.isLiteraturePrompt(q.prompt)?'Литература · Автор отрывка':music?'Музыка · 15 с':painting?(q.solution?.painting_scope==='world'?'Картина · Мир':'Картина · Россия'):cinema?(QwizStage.rutubeSegment(q.solution?.media_url)?'10-секундный отрывок':'Стоп-кадр'):({country:'Страна по флагу',picker:'Флаг по названию',colors:'Цвета и полосы',symbols:'Символы и гербы',fragments:'Фрагменты и пиксели',errors:'Поиск ошибок на флагах',similar:'Похожие флаги',assemble:'Сборка флага',multiple:'Несколько правильных ответов',memory:'Задания на память',geo:'География и карты',history:'История и символика'})[q.solution?.flag_mode]||({single:'Один правильный ответ',multi:'Несколько правильных ответов',boolean:'Верно / неверно',poll:'Опрос',text:'Открытый ответ',number:'Число',estimate:'Число с погрешностью',date:'Дата',match:'Сопоставление',order:'Порядок',sequence:'Последовательность',image:'Изображение',portrait:'Портрет',audio:'Аудио',video:'Видео',map:'Карта',hotspot:'Точка на изображении',riddle:'Загадка',puzzle:'Головоломка',blitz:'Блиц'})[q.kind]||'Вопрос';
 $('previewPosition').textContent='Вопрос '+index+' из '+total;
 $('previewPrompt').innerHTML=QwizStage.promptContent(q.prompt||'Без текста');
 const isVisual=['symbols','fragments'].includes(q.solution?.flag_mode);
 const media=['country','symbols','fragments','geo'].includes(q.solution?.flag_mode)?q.solution?.media_url:q.solution?.illustration_url||(!['audio','video'].includes(q.kind)?q.solution?.media_url:'');
 const clip=q.kind==='video'?QwizStage.videoMarkup(q.solution?.media_url,'preview-video',q.solution?.illustration_url):q.kind==='audio'?QwizStage.audioMarkup(q.solution?.media_url,'preview-audio'):'';
 $('previewMedia').innerHTML=clip||(typeof media==='string'&&/^https:\/\//.test(media)?
  (isVisual?QwizStage.flagVisualContent(media,q.solution.flag_visual,false):'<img src="'+esc(media)+'" alt="Изображение к вопросу" loading="lazy">'):'');
 QwizStage.hydrateIllustrations($('previewMedia'));
 $('previewMedia').hidden=!$('previewMedia').innerHTML;
 $('previewChoices').innerHTML=(q.options||[]).map((o,i)=>'<div class="preview-choice">'+optionMarkup(o,i)+'</div>').join('');
 $('previewChoices').removeAttribute('data-memory-answer');$('previewChoices').hidden=false;
 $('previewChoices').classList.toggle('is-assembly',!!q.solution?.flag_assembly);
 if(q.solution?.flag_mode==='multiple')$('previewMessage').textContent='Выберите все правильные варианты. В игре выбор подтверждается одной кнопкой.';
 if(q.solution?.flag_assembly){
  const assembly={...q,flag_assembly:q.solution.flag_assembly,options:q.options.slice().sort((a,b)=>a.localeCompare(b,'ru'))};
  $('previewMedia').hidden=true;$('previewChoices').innerHTML=QwizStage.assemblyMarkup(assembly);QwizStage.hydrateAssembly($('previewChoices'),assembly);
 }
 if(q.solution?.flag_memory){
  const memory={...q,media_url:q.solution.media_url,flag_memory:q.solution.flag_memory,memory_until:new Date(Date.now()+q.solution.flag_memory.seconds*1000).toISOString()};
  $('previewMedia').innerHTML=QwizStage.illustration(memory);$('previewMedia').hidden=false;$('previewChoices').setAttribute('data-memory-answer','');
  const tick=()=>QwizStage.updateMemory(document,{phase:'question',question:memory});tick();memoryTimer=setInterval(tick,200);
 }
 $('previewPrev').disabled=index<=1;$('previewNext').disabled=index>=total;
 if(q.solution?.flag_mode!=='multiple')$('previewMessage').textContent='';
 ready=true;
});
function step(d){if(!ready)return;send({type:'qwiz-preview-step',step:d})}
$('previewPrev').onclick=()=>step(-1);$('previewNext').onclick=()=>step(1);
$('previewEdit').onclick=()=>send({type:'qwiz-preview-edit'});
$('previewClose').onclick=closePreview;
document.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'){e.preventDefault();step(-1)}else if(e.key==='ArrowRight'){e.preventDefault();step(1)}else if(e.key==='Escape')closePreview()});
if(previewHost)send({type:'qwiz-preview-ready'});
else $('previewMessage').textContent='Откройте предпросмотр из кабинета преподавателя.';
