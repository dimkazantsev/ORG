// Layered on the exact native composition and V3 lesson installs. The first
// supported repeated mode has no room-global mutable configuration.
import {readFile,writeFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';import {pathToFileURL} from 'node:url';
import {renderNativeModeComposition} from './native-mode-composition.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
export const read=async n=>(await readFile(new URL(n,import.meta.url),'utf8')).replace(/\r\n/g,'\n');
const change=(s,a,b)=>{if(s.split(a).length!==2)throw Error('unknown position plan source: '+a.slice(0,100));return s.replace(a,()=>b);};
export const extract=(s,n,delim,pin)=>{
 const i=s.indexOf('FUNCTION '+n+'('),st=s.indexOf('AS '+delim,i)+3+delim.length,e=s.indexOf(delim+';',st),body=s.slice(st,e);
 const h=sha(body);if(i<0||e<=st||pin!==undefined&&h!==pin)throw Error('unknown prior definition: '+n);
 return {body,h,sig:'CREATE OR REPLACE '+s.slice(i,st),tail:delim+';'};
};
export function replaceFunction(ref,p,edits,definer){
 let b=ref.body;for(const [a,v] of edits)b=change(b,a,v);
 return ["DO $change$ DECLARE got text; BEGIN",
 " SELECT encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') INTO got FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('"+p+"') AND prosecdef="+definer+" AND pg_get_userbyid(proowner)=session_user;",
 " IF got='"+sha(b)+"' THEN RETURN; END IF; IF got IS DISTINCT FROM '"+ref.h+"' THEN RAISE EXCEPTION 'expected known position-runtime revision: "+p+"'; END IF;",
 " EXECUTE $next_body$"+ref.sig+b+ref.tail+"$next_body$; END $change$;"].join('\n');
}
export async function renderNativeNoisePositions(){
 const [old,answer,noise,v2,v3]=await Promise.all([renderNativeModeComposition(),read('../tests/fixtures/public_answer_schema.sql'),read('../tests/fixtures/public_noise_storage.sql'),read('classroom-catalog-v2.sql'),read('classroom-duration-v3.sql')]);
 const draw=extract(old,'public.qwiz_fixture_prepare_apply','$prepare_apply$');
 const prepare=replaceFunction(draw,'public.qwiz_fixture_prepare_apply(uuid,uuid,text,integer,boolean,jsonb,jsonb,jsonb)',[
 ["p_captain-'mode'-'captain'-'noise'-'roulette'","p_captain-'mode'-'captain'-'noise'-'roulette'-'noise_by_card'"],
 [" THEN RAISE EXCEPTION 'invalid composed slot'; END IF;"," OR (p_captain ? 'noise_by_card' AND (p_captain ? 'noise' OR jsonb_typeof(p_captain->'noise_by_card') IS DISTINCT FROM 'object' OR p_captain->'noise_by_card'='{}'::jsonb)) THEN RAISE EXCEPTION 'invalid composed slot'; END IF;"],
 ["has_editor_intro)\n VALUES(v_room,p_captain->'captain'","has_editor_intro,native_noise_by_card)\n VALUES(v_room,p_captain->'captain'"],
 ["p_captain->'roulette',coalesce(compiled.timeline->0->>'type'='intro',false))","p_captain->'roulette',coalesce(compiled.timeline->0->>'type'='intro',false),p_captain->'noise_by_card')"],
 ["has_editor_intro=excluded.has_editor_intro;\n ELSE","has_editor_intro=excluded.has_editor_intro,native_noise_by_card=excluded.native_noise_by_card;\n ELSE"],
 ["has_editor_intro=excluded.has_editor_intro;\n END IF;","has_editor_intro=excluded.has_editor_intro,native_noise_by_card=NULL;\n END IF;"]
 ],true);
 const gate=replaceFunction(extract(v2,'qwiz_release.catalog_layout_v2','$catalog_layout$','0835763d8a212cca30083c14fc83e81117a6d6aaa151635bed42b997b1fa0d2f'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
  ['seen_n boolean:=false;', 'seen_n int:=0; noise_by_card jsonb;'],
  [' FOR c IN SELECT value FROM jsonb_array_elements(t) LOOP',' SELECT p.native_noise_by_card INTO noise_by_card FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=expected_room;\n FOR c IN SELECT value FROM jsonb_array_elements(t) LOOP'],
  ["slot:=noise;\n       IF seen_n OR slot->>'mode' IS DISTINCT FROM 'noise'", "slot:=CASE WHEN noise_by_card IS NULL THEN noise ELSE noise_by_card->i::text END;\n       IF (noise_by_card IS NULL AND seen_n>0) OR slot->>'mode' IS DISTINCT FROM 'noise'"],
  ['seen_n:=true;','seen_n:=seen_n+1;'],
  ['(noise IS NOT NULL)=seen_n','(CASE WHEN noise_by_card IS NOT NULL THEN (SELECT count(*) FROM jsonb_object_keys(noise_by_card)) WHEN noise IS NOT NULL THEN 1 ELSE 0 END)=seen_n']
 ],false);
 const host=replaceFunction(extract(answer,'public.qwiz_fixture_host_context','$host_context$','82b0e472f1bf6c35a2269f61e35ea6ceb210bd7c944a18f3ec299e94cb07a11e'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
  ['z.noise_config IS NOT NULL','(z.noise_config IS NOT NULL OR z.native_noise_by_card IS NOT NULL)'],
  ["(z.noise_config->>'card')::int=a.card_position+1","(CASE WHEN z.native_noise_by_card IS NOT NULL THEN z.native_noise_by_card ? (a.card_position+1)::text ELSE (z.noise_config->>'card')::int=a.card_position+1 END)"],
  ["(z.noise_config->>'card')::int=a.card_position,false)","(CASE WHEN z.native_noise_by_card IS NOT NULL THEN z.native_noise_by_card ? a.card_position::text ELSE (z.noise_config->>'card')::int=a.card_position END),false)"]
 ],true);
 const lane=replaceFunction(extract(answer,'public.qwiz_fixture_role_lane','$lane$','e2c797bcaf4329ad9356eaa4c846d5d332d53d4e9dceaa7aab5515783b2d825a'),
 'public.qwiz_fixture_role_lane(text,boolean,uuid,uuid,bigint)',[
  ["(z.noise_config->>'card')::int=activity_row.card_position","(CASE WHEN z.native_noise_by_card IS NOT NULL THEN z.native_noise_by_card ? activity_row.card_position::text ELSE (z.noise_config->>'card')::int=activity_row.card_position END)"]
 ],true);
 const on=replaceFunction(extract(noise,'public.qwiz_fixture_noise_activity','$activity$','ebf29fd8c0fa8d4370408d2fdc7eb08f7566f82a250775c4714b9d43eccfebfa'),
 'public.qwiz_fixture_noise_activity()',[
  ['SELECT z.noise_config INTO cfg FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=NEW.room_id;',
   'SELECT CASE WHEN z.native_noise_by_card IS NOT NULL THEN z.native_noise_by_card->NEW.card_position::text ELSE z.noise_config END INTO cfg FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=NEW.room_id;']
 ],true);
 const clock=replaceFunction(extract(v3,'qwiz_release.lesson_seconds','$length$','f9534ee762077950dbaa050fedde396fb5305047d28c5636879a05b55025e797'),
 'qwiz_release.lesson_seconds(uuid,integer)',[
  ['special record;', 'special record; cfg jsonb;'],
  ['noise_config nc,roulette_config rc','noise_config nc,roulette_config rc,native_noise_by_card noise_plan'],
  [" IF special.nc IS NOT NULL THEN\n  team_slots:=CASE WHEN special.nc->>'noise_mode'='hall' THEN teams ELSE 1 END;\n  amount:=amount+33+team_slots*(special.nc->>'duration_seconds')::bigint+2*(team_slots-1);\n END IF;",
   [" FOR cfg IN SELECT value FROM jsonb_each(coalesce(special.noise_plan,'{}'::jsonb)) UNION ALL SELECT special.nc WHERE special.noise_plan IS NULL AND special.nc IS NOT NULL LOOP",
    "  team_slots:=CASE WHEN cfg->>'noise_mode'='hall' THEN teams ELSE 1 END;",
    "  amount:=amount+33+team_slots*(cfg->>'duration_seconds')::bigint+2*(team_slots-1);",
    " END LOOP;"].join('\n')]
 ],false);
 return [
 old.slice(0,old.indexOf(" SELECT encode(sha256")), // unchanged enrolled/idle barrier
 " END $mode_guard$;",
 "ALTER TABLE public.qwiz_fixture_prepared_rooms ADD COLUMN IF NOT EXISTS native_noise_by_card jsonb CHECK(native_noise_by_card IS NULL OR jsonb_typeof(native_noise_by_card)='object');",
 prepare,gate,host,lane,on,clock,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeNoisePositions(),{flag:'wx',mode:0o600});
}
