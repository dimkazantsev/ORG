// Expand the keyed 75 clips with actual historical stills and the original fallback contract.
import {collectCinemaSource,tuples} from './cinema-source.mjs';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
const dir='https://dimkazantsev.github.io/ORG/next/media/cinema/';
const hash=x=>createHash('sha256').update(x).digest('hex');
const specs=[
 ['20261205_cinema_starter_topic','e538b3775996ca5db93f830ac8b78b0ea69029b84215bd2d6665eda644666a06',') AS q(tag,kind,'],
 ['20261205_cinema_expanded_topic','d11ba5fb54e2cbe7bb4ea7893022eea4388e1f0b70cb9cc1ce78480b4fdcf83b',') AS q(tag, prompt,'],
 ['20261206_cinema_overnight','556dc0094521479046c6954d2e23b7e9af0a6928f876efae26a9890397f7aed9',') q(tag,prompt,'],
 ['20261206_cinema_decades_a','db99f9ca6b7883d8a8d0f7faba4e831cdd41e62575ab972e2d4b8ddb86ce3065',') q(tag,prompt,'],
 ['20261206_cinema_decades_b','c73744b056f41d17418be9ca35c942b8465d2bb46597003b977cfe4fd49e3745',') q(tag,prompt,']
];
const safe=ok=>{if(!ok)throw Error('catalog source mismatch');};
// Only rows without an upstream stable id get a release-local UUIDv8 from an
// already stable stock tag. It is not a claim about a historical database UUID.
function localId(tag){const s=hash('qwiz:cinema-native:v1:'+tag);return s.slice(0,8)+'-'+s.slice(8,12)+'-8'+s.slice(13,16)+'-a'+s.slice(17,20)+'-'+s.slice(20,32);}
async function original(name,expected){const s=(await readFile(new URL('../../next/migrations/'+name+'.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');safe(hash(s)===expected);return s;}
export const isFrame=r=>r.kind==='single'&&(['still','frame'].includes(r.solution.cinema_media)||/\/media\/cinema\/frame-[0-9]{2}\.jpg$/.test(r.solution.illustration_url??''));
export async function collectFullCinemaSource(){
 const {rows:clips,remaining}=await collectCinemaSource(),singles=[];
 for(let i=0;i<specs.length;i++){const [name,digest,tail]=specs[i];const data=tuples(await original(name,digest),'FROM (VALUES',tail);
  for(const a of data){
   let tag,kind='single',prompt,options,correct,level=2,explanation,asset,sources,media,year;
   if(i===0){[tag,kind,prompt,options,correct,level,explanation,asset,sources]=a;if(kind==='video')continue;sources=[sources];}
   else if(i===1){[tag,prompt,options,correct,level,explanation,asset,sources]=a;sources=[sources];}
   else [tag,prompt,options,correct,explanation,asset,sources,media,year]=a;
   safe(kind==='single'&&options.length===4&&new Set(options).size===4&&correct>=0&&correct<4&&(!asset||/^[a-z0-9-]+\.jpg$/.test(asset)));
   const solution={correct,cinema:true,source_urls:sources,...(asset?{illustration_url:dir+asset}:{}),...(i>2?{cinema_media:media,cinema_year:year}:{})};
   singles.push({id:localId(tag),kind,prompt,options,solution,difficulty:level,explanation,tags:[
    ['cinema:starter:v1','cinema:expansion:v1','cinema:night:20261206','cinema:decades:20261206:a','cinema:decades:20261206:b'][i],tag]});
  }}
 const mapSql=await original('20261208_cinema_verified_fallbacks','116ee53de3b2e618d5c2a7dbbfea2676915b4479991f4a5350fe2a81f6e72bef');
 const mapping=new Map(tuples(mapSql,'WITH mapping(title,asset) AS (VALUES','\n), candidates'));
 const rejected=new Set([dir+'altai-shukshin-house.jpg',dir+'solaris-set.jpg']);let titleMapped=0,uniqueMatched=0;
 const rest=remaining.map(r=>{
  const answer=r.options[r.correct],asset=mapping.get(answer);
  let matches=asset?singles.filter(s=>s.solution.cinema_media==='still'&&s.solution.illustration_url===dir+asset):[];
  if(matches.length)titleMapped++;else{
   matches=singles.filter(s=>['frame','still'].includes(s.solution.cinema_media)&&s.options[s.solution.correct]===answer&&s.solution.illustration_url&&!rejected.has(s.solution.illustration_url));uniqueMatched++;}
  safe(matches.length&&new Set(matches.map(f=>f.solution.illustration_url)).size===1);
  // Credits always come from the corresponding original bank source.
  const still=matches[0].solution,tag=r.tags.find(t=>/^cinema:rutube:[a-f0-9]{32}$/.test(t));safe(tag);
  return {id:localId(tag),kind:'video',prompt:r.prompt,options:r.options,solution:{correct:r.correct,cinema:true,cinema_media:'rutube',
    media_url:r.media,illustration_url:still.illustration_url,source_urls:[r.source],cinema_frame_sources:still.source_urls},difficulty:r.difficulty,explanation:r.explanation,tags:r.tags};
 });
 const rows=[...clips,...rest,...singles];
 safe(titleMapped===32&&uniqueMatched===12&&rest.length===44&&singles.length===212&&rows.length===331&&new Set(rows.map(r=>r.id)).size===rows.length);
 return {rows,clips:119,frames:rows.filter(isFrame).length,titleMapped,uniqueMatched};
}
