// The only admitted source files; no URL fetching, shell or guessed identities.
import {readFile,access} from 'node:fs/promises';import {createHash} from 'node:crypto';
export const librarySpecs=[
 ['paintings','Картины русских художников','painting_bank','pack',300,'paintings:20261206','paintings:id:','807348aef1471953cf593f75e1d7f31c50de53e87ac51e0feeefb4b0d1c1e11e'],
 ['landmarks','Достопримечательности России','landmark_photo_bank','pack',300,'landmarks:20261206','landmarks:id:','14d34ebb86d06e4e016a57865f70519a234da3c512822fff9085b9a7391a7f14'],
 ['music','Русские композиторы и музыканты','music_bank','music',300,'music:20261206','music:id:','7d14b0392efed1a5d7e0b23fc99b30fa85f9a811a409365c96234fd123c56ca2'],
 ['anthem','Гимны государств — членов ООН','anthem_bank','anthem_payload',190,'anthem:un-members-v1','anthem:iso:','50ebf1bb3bd15df4e009d4d12d60c3973eb994571ebbfff34f25593fae0cf9e9'],
 ['portraits','Лица и портреты','portrait_history','portraits',200,'portraits:historical:20261206','portraits:historical:','81b9b34ea60df5846b414d758e5e9bbcb8d3a07f3a01c999e3228de75d3d0527']];
const sha=s=>createHash('sha256').update(s).digest('hex');
export async function collectStockLibrary(){
 return await Promise.all(librarySpecs.map(async spec=>{
  const [name,topic,n,sep,count,tag,idTag,pin]=spec;
  const s=(await readFile(new URL('../../next/migrations/20261206_'+n+'.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
  if(sha(s)!==pin)throw Error('unknown original '+name+' source');
  let pack=s.split('$'+sep+'$')[1];if(!pack)throw Error('missing '+name);
  if(name==='anthem'){
   const source=(await readFile(new URL('../../next/anthem-catalog.json',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
   if(pack!=='__ANTHEM_PACK__'||sha(source)!=='760dd0d2b1aeaab46048c21f3dced1664fd1e2666fab99ad4a90bf46171d8d81')throw Error('unapproved anthem data');
   const d=JSON.parse(source);if(d.members.length!==193||d.omitted.map(x=>x.iso).sort().join(',')!=='af,kp,sy')throw Error('unexpected membership/review');pack=JSON.stringify(d.cards);
  }
  const arr=JSON.parse(pack),ids=arr.map(q=>q.id??q.iso);
  if(arr.length!==count||new Set(ids).size!==count||ids.some(i=>typeof i!=='string'||!/^[a-z0-9-]+$/.test(i)))throw Error('original stable identity mismatch');
  const media=new Set();for(const q of arr){
   const u=q.image??q.media;if(typeof u!=='string'||!u.startsWith('https://')||media.has(u)&&name!=='anthem')throw Error('invalid canonical URL');
   media.add(u);if(name!=='anthem'){const valid={paintings:/^paintings-v1\/p[a-z0-9]+\.webp$/,landmarks:/^landmarks-v1\/l\d+\.webp$/,music:/^music-v1\/m[a-z0-9]+\.mp3$/,portraits:/^portraits-v1\/p\d+\.webp$/};
    const prefix='https://dimkazantsev.github.io/ORG/next/assets/',p=u.slice(prefix.length);if(!u.startsWith(prefix)||!valid[name].test(p))throw Error('unexpected asset path '+name+': '+p);await access(new URL('../../next/assets/'+p,import.meta.url));}
  }
  const start=s.indexOf('INSERT INTO public.qwiz_bank('),end=s.indexOf('WHERE NOT EXISTS',start);
  let select=s.slice(start,end).trim().replace('INSERT INTO public.qwiz_bank','INSERT INTO pg_temp.library_expected');
  if(start<0||end<=start||select.includes(';')||select.includes('public.'))throw Error('unexpected original insert');
  return {name,topic,count,tag,idTag,pack,select};
 }));
}
