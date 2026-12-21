// Offline deterministic corpus builder. Never executes legacy SQL or visits a media host.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const files={
 starter:['20261205_cinema_starter_topic','e538b3775996ca5db93f830ac8b78b0ea69029b84215bd2d6665eda644666a06'],
 first:['20261206_cinema_rutube','b2bd43a6cee3ce9a8be306477a11a0e5a50938e8f945d7dd66fc72d64ef69513'],
 expand:['20261206_cinema_expand','47d26c40afd9456e8f73192c78995765840a6600f699fe5859f00d9429d0b19b'],
 curated:['20261208_cinema_curated_still_sources','608ff1c6072af4d442982ea62ecbee11bc2f3457d7a18ffcb0d34d2053589176'],
 mapping:['20261208_cinema_all_local_stills','029eb270d559871a9e9120574989f591f8ffdc280c5d28b96373805b2a91738c']
};
const prefix='https://dimkazantsev.github.io/ORG/next/media/cinema/';
function requireOk(ok){if(!ok)throw Error('canonical cinema inputs differ');}
// Read only the pinned VALUES lists. Support just the literal types used there.
export function tuples(text,from,to){
 const at=text.lastIndexOf(from),end=text.indexOf(to,at+from.length);
 requireOk(at>=0&&end>at);
 const s=text.slice(at+from.length,end);let i=0;
 const ws=()=>{while(/\s/.test(s[i]??''))i++;};
 const eat=x=>{ws();requireOk(s.startsWith(x,i));i+=x.length;};
 function value(){ws();if(s[i]==="'"){i++;let out='';
   while(i<s.length){const c=s[i++];if(c!=="'"){out+=c;continue;}
     if(s[i]==="'"){out+="'";i++;continue;}if(s.startsWith('::jsonb',i)){i+=7;return JSON.parse(out);}
     if(s.startsWith('::uuid',i))i+=6;return out;
   }throw Error('unterminated cinema literal');}
   const m=/^(NULL|\d+)/.exec(s.slice(i));requireOk(m);i+=m[0].length;return m[0]==='NULL'?null:Number(m[0]);}
 const rows=[];ws();while(i<s.length){eat('(');const row=[value()];ws();
 while(s[i]===','){i++;row.push(value());ws();}eat(')');rows.push(row);ws();if(i===s.length)break;eat(',');}
 return rows;
}
export async function collectCinemaSource(){
 const src={};for(const [key,[name,digest]] of Object.entries(files)){
  const s=(await readFile(new URL('../../next/migrations/'+name+'.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
  requireOk(createHash('sha256').update(s).digest('hex')===digest);src[key]=s;}
 const candidates=new Map(),add=(media,r)=>{requireOk(!candidates.has(media)&&r.options.length===4
   &&new Set(r.options).size===4&&r.options.every(s=>typeof s==='string'&&s.length>0)
   &&Number.isInteger(r.correct)&&r.correct>=0&&r.correct<4);candidates.set(media,r);};
 for(const [tag,kind,prompt,options,correct,difficulty,explanation,asset,source] of tuples(src.starter,'FROM (VALUES',') AS q(tag,kind,')){
  if(kind==='video'){requireOk(/^clip-0[34]\.webm$/.test(asset));add(prefix+asset,
     {tag,kind,prompt,options,correct,difficulty,explanation,source,tags:['cinema:starter:v1',tag]});}}
 for(const type of ['first','expand']){
  const rows=tuples(src[type],'FROM (VALUES',') AS q(id,start_at,');
  requireOk(rows.length===(type==='first'?17:100));
  for (const row of rows){const [id,start]=row;
    if(type==='expand'&&(start<3||start+10>row[2]-5))continue; // original SQL predicate
    const [prompt,options,correct,studio]=row.slice(type==='first'?2:3);
    const media='https://rutube.ru/play/embed/'+id+'?t='+start+'&stopTime='+(start+10);
    requireOk(/^[a-f0-9]{32}$/.test(id)&&Number.isSafeInteger(start));
    add(media,{kind:'video',prompt,options,correct,difficulty:2,explanation:'Правильный ответ: «'+options[correct]+'». Источник: '+
       (type==='first'?'официальный канал ':'')+studio+' на RUTUBE.',source:'https://rutube.ru/video/'+id+'/',
       tags:['cinema:rutube-10s:20261206','cinema:rutube:'+id,...(type==='expand'?['cinema:rutube-batch:expand']:[])]});}}
 const ids=new Set(),used=new Set();
 const prior=new Map(tuples(src.curated,'WITH mapping(id,media,frame,source) AS (VALUES','\n)\nUPDATE').map(([id,media,frame,source])=>[id,{media,frame,source}]));
 const clipRows=tuples(src.mapping,'WITH mapping(id,media,frame,source,seconds) AS (VALUES','\n)\nUPDATE');
 const rows=clipRows.map(([id,media,frame,source,seconds])=>{
   const r=candidates.get(media); requireOk(r&&!used.has(media)&&!ids.has(id)&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
    &&frame===prefix+'c100-fallback-'+id+'.jpg');
   ids.add(id);used.add(media);
   return {id,kind:r.kind,prompt:r.prompt,options:r.options,solution:{correct:r.correct,cinema:true,
     ...(media.startsWith('https://rutube.ru/')?{cinema_media:'rutube'}:{}),media_url:media,illustration_url:frame,
     source_urls:[r.source],cinema_frame_sources:seconds===null&&prior.get(id)?.media===media&&prior.get(id)?.frame===source?[prior.get(id).source,source]:[source],...(seconds===null?{}:{cinema_frame_seconds:seconds})},
     difficulty:r.difficulty,explanation:r.explanation,tags:r.tags};
 });
 requireOk(candidates.size===119&&rows.length===75&&rows.filter(r=>r.solution.cinema_media==='rutube').length===73);
 return {rows,unmapped:[...candidates.keys()].filter(k=>!used.has(k)),remaining:[...candidates].filter(([k])=>!used.has(k)).map(([media,r])=>({media,...r}))};
}
