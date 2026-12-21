// Offline reference; original SQL is independently executed by the isolated importer.
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const pins={
 qwiz_flags_seed_first_40_verified:'cd4c4851c3c1b67333ed65aa2f53306f5f5bf0bde8f3187fb03ce8b3eeb114d3',
 qwiz_flags_seed_remaining_155:'e40bb8e95c4b858b2a43540375456cb0a95e1d3fae0ef76d61846a02492348e3',
 qwiz_flags_use_local_svg_assets:'9b1674e58c8f4ebd868b2ba0d19bd9424e96d5bebc43cf0230634225eb4cc6a4',
 qwiz_flags_195_use_local_assets:'268c23e10e7722aac61b396bbf5305a256ab204e6f01f32a082d34dfd27911f1',
};
export async function flagScripts(){
 const read=async n=>(await readFile(new URL('../../next/migrations/'+n+'.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const hash=s=>createHash('sha256').update(s).digest('hex');
 const scripts=await Promise.all(Object.entries(pins).map(async([n,h])=>{const s=await read(n);if(hash(s)!==h)throw Error('unknown original flag migration');return s;}));
 const valid=(await read('qwiz_flags_mechanics_round_selection')).match(/create or replace function public.qwiz_flags_question_valid[\s\S]*?end \$\$;/i)?.[0];
 if(!valid||hash(valid)!=='b05db2c8c3cb68ccd2bcd4a933c45687846ee8ab3c8724cc336575e5e09290e6')throw Error('unknown two-mode flag validator');
 return {scripts,valid};
}
export async function flagReference(){
 const {scripts}=await flagScripts();const entries=s=>[...s.matchAll(/'([A-Z]{2})\|([^']+)'/g)].map(m=>m.slice(1));
 const pilot=entries(scripts[0]),all=entries(scripts[1]);const codes=new Set(pilot.map(x=>x[0]));
 if(codes.size!==40||all.length!==195||new Set(all.map(x=>x[0])).size!==195)throw Error('incomplete original flag roster');
 const assets=new Set(await readdir(new URL('../../next/assets/flags-world/',import.meta.url)));
 const url=code=>'https://dimkazantsev.github.io/ORG/next/assets/flags-world/'+code.toLowerCase()+'.svg';
 const prompts=[...scripts[0].match(/v_prompts text\[\]:=array\[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m=>m[1]);if(prompts.length!==5)throw Error('flag prompt source');
 const rows={};for(const [list,first] of [[pilot,true],[all,false]]){
 for(let j=0;j<list.length;j++){const [code,name]=list[j],i=j+1;if(!first&&codes.has(code))continue;
 if(!assets.has(code.toLowerCase()+'.svg'))throw Error('missing stock SVG '+code);
 const pool=(first?[0,5,17,29]:[0,41,83,127]).map(v=>list[(j+v)%list.length]);
 const tags=first?['fw:published','fw:pilot','iso:'+code,'source:hampusborgos']:['fw:catalog195','iso:'+code,'source:hampusborgos',code==='AF'?'fw:needs_review':'fw:published'];
 for(const mode of ['country','picker']){const c=mode==='country',right=(first?(c?j:i+1):(c?i*3+1:i*7+2))%4;
 const order=Array.from({length:4},(_,k)=>pool[(k-right+4)%4]),opts=order.map(([iso,label])=>c?label:{image_url:url(iso)}),
 sol=c?{flag_mode:mode,correct:right,media_url:url(code)}:{flag_mode:mode,correct:right,option_labels:order.map(x=>x[1])};
 const prompt=c?(first?prompts[j%5]:prompts[0]):(first?'Найдите государственный флаг страны «':'Выберите флаг государства «')+name+'».',
 explanation=(c?(first?'На изображении государственный флаг страны «':'Это государственный флаг страны «'):(first?'Правильный вариант — государственный флаг страны «':'Правильный ответ — государственный флаг страны «'))+name+'».';
 rows[code+':'+mode]=[prompt,opts,sol,explanation,tags,first&&i%6===0?3:2];
 }}}
 return rows;
}
