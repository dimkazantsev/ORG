import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {flagsEditorBody} from './flags-base-editor.mjs';
const pins={
 qwiz_flags_remaining_six:'4f589683e6618b50d2343c3bdfc58675ac1251c532f22f9aebc1e91f46445db9',
 qwiz_flags_six_metadata_validation:'bf20e33722e78e194f781296a2d62fa8c8478611533d79cb61968d5f61488825',
 qwiz_flags_colors_first_20:'26103a20f2adcaead5f3b4e8c94dad0c0b5b7a16127f7bc5954272bfc24707b5',
 qwiz_flags_symbols_fragments_first_set:'ffed33efb027ba0f74e6c467f37a2ef0ef095d5dbd7c84067532a5897f5b2c05',
 qwiz_flags_find_errors_seed24:'be7f73d5256543e732123d60aa297e9c294645b7219b7f2819433bd4fa09565f',
 qwiz_flags_remaining_six_seed:'35ed3cb5f0e3e056c0c75854a04265e5adbe97d8b8aef3b707477d6a999dad6c',
 history:'c72da321f81375fcb095ba783055ee9a906e2f9441acc70c78088d68435561f0',
 retire:'1b53f1af02cd5011acd7300a880aaa28ae10fe6899b852eb3d90ae0fec5ee30a'};
const path={history:'20261028_replace_history_12_with_russian_symbols',retire:'20261028_retire_flag_memory_12'};
export async function fullFlagStages(stage){
 const source={};for(const [n,pin] of Object.entries(pins)){const s=(await readFile(new URL('../../next/migrations/'+(path[n]||n)+'.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');if(createHash('sha256').update(s).digest('hex')!==pin)throw Error('unknown original flag revision');source[n]=s;}
 const verified=s=>{let b=stage(s);if(/public\./.test(b))throw Error('outside temporary flag source');return b;};
 let v=source.qwiz_flags_remaining_six.match(/CREATE OR REPLACE FUNCTION public.qwiz_flags_question_valid[\s\S]*?end \$function\$;/i)?.[0];
 const tighten=source.qwiz_flags_six_metadata_validation.split('$code$');if(!v||tighten.length!==3)throw Error('metadata validator source');
 const anchor=" if v_mode in ('similar','assemble','multiple','memory','geo','history') then";
 if(!v.includes(anchor))throw Error('flag validator version');v=v.replace(anchor,()=>anchor+tighten[1]);
 const blocks=Object.keys(pins).slice(2,6).map(n=>{const b=source[n].match(/^do \$(seed|pilot)\$[\s\S]*?^end \$\1\$;/im)?.[0];if(!b)throw Error('missing source seed');return verified(b);});
 // The historical final update joins a production UUID AND the exact old prompt.
 // In temporary source-only rows map this UUID using the exact unique original
 // prompt+old history tags; retain both the real UUID and the final correct facts.
 let history=source.history.slice(source.history.indexOf('DO $replace_symbols$')).trim();
 if(!history.includes('SET prompt=x.new_prompt')||!history.includes('WHERE q.id=x.id\n    AND q.prompt=x.old_prompt'))throw Error('unknown history source identity');
 history=history.replace('SET prompt=x.new_prompt','SET id=x.id,prompt=x.new_prompt').replace('WHERE q.id=x.id\n    AND q.prompt=x.old_prompt','WHERE q.prompt=x.old_prompt');
 const retire=source.retire.match(/DELETE FROM public.qwiz_bank q[\s\S]*?IF v_n<>12 THEN[^\n]+/i)?.[0];if(!retire)throw Error('missing original retirement');
 return [verified(v),...blocks,verified(history),verified('DO $remove_retired$ DECLARE v_n int; BEGIN '+retire+' END $remove_retired$;'),
 "DO $check$ BEGIN IF EXISTS(SELECT FROM pg_temp.qwiz_flag_expected WHERE solution->>'flag_mode'='memory' OR NOT pg_temp.qwiz_flags_question_valid(kind,options,solution)) THEN RAISE EXCEPTION 'invalid final flag source'; END IF; END $check$;"];
}
export function flagsFullBody(name,from){
 let body=flagsEditorBody(name,from);
 const change=(a,b)=>{if(body.split(a).length!==2)throw Error('expected two-mode editor predecessor');body=body.replace(a,()=>b);};
 if(name==='studio_records'){
  change("'questions_flags_base')","'questions_flags_base','questions_flags_full')");
  change("AND (body->>'kind'='' OR q.kind=body->>'kind')","AND (body->>'kind'='' OR q.kind=body->>'kind' OR (action IN ('questions_flags_base','questions_flags_full') AND (q.kind,q.solution->>'flag_mode') IN (('order','assemble'),('multi','multiple'))))");
  change("action<>'questions_flags_base' OR (q.kind='flag'","action NOT IN ('questions_flags_base','questions_flags_full') OR ((q.kind='flag' OR (q.kind,q.solution->>'flag_mode') IN (('order','assemble'),('multi','multiple'))) AND q.solution->>'flag_mode'<>'memory'");
 }else{
  change("AND k.kind='flag'","AND (k.kind='flag' OR (k.kind,k.solution->>'flag_mode') IN (('order','assemble'),('multi','multiple'))) AND k.solution->>'flag_mode'<>'memory'");
  change('LIMIT 389)','LIMIT 537)');change('jsonb_array_length(flagbank)>388','jsonb_array_length(flagbank)>536');
 }
 return body;
}
flagsFullBody.predecessor=flagsEditorBody;
