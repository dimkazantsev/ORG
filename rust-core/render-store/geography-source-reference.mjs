// Offline reference generated from, and compared to, the original PostgreSQL seed.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const hash=(k,s)=>createHash(k).update(s).digest('hex');
export async function nativeGeographyReference(){
 const read=async n=>(await readFile(new URL('../../next/migrations/'+n+'.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const bank=await read('20261024_geo_verified_question_bank'),s=(await read('20261023_geo_russia_first_seven')).split('$geo_reg$')[1];
 if(hash('sha256',bank)!=='6cc93f3d968b0389b0dc166fac6d697c5017232764cc993f545c393eb5cfe0aa'||hash('sha256',s)!=='b8b4badfeb91148bd34adc0b4c62c4e3a3f953aea59ce0c74354ff6153bd43e3')throw Error('stock geography source changed');
 const regions=JSON.parse(s),pairs={};
 for(const r of regions){pairs[r.id]={};for(const mode of ['capital','district']){
   const isCapital=mode==='capital',column=isCapital?'capital':'fd',answer=r[column],key=r.id+':'+mode;
   const others=[...new Set(regions.map(i=>i[column]))].filter(v=>v!==answer).map(v=>({v,order:hash('md5',key+':'+v)}))
    .sort((a,b)=>a.order<b.order?-1:a.order>b.order?1:0).slice(0,3).map(x=>x.v);
   const index=hash('md5',key).charCodeAt(0)%4;others.splice(index,0,answer);
   pairs[r.id][mode]=[isCapital?'Какой город является административным центром субъекта РФ «'+r.name+'»?':'К какому федеральному округу относится субъект РФ «'+r.name+'»?',
    others,index,isCapital?'Административный центр субъекта РФ «'+r.name+'» — '+answer+'.':'Субъект РФ «'+r.name+'» относится к федеральному округу '+answer+'.'];
 }}return pairs;
}
