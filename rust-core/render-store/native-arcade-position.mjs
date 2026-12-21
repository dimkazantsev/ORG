// Persist a known Captain/Secret plan per position. The preexisting active
// slot still backs all role/decision statements, but changes atomically when
// the existing activity changes. Ordinary and prior standalone lanes stay put.
import {renderNativeStandaloneArcade} from './native-standalone-arcade.mjs';
import {renderNativeNoisePositions,extract,replaceFunction} from './native-noise-position.mjs';
import {writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';
export async function renderNativeArcadePositions(){
 const [old,positions]=await Promise.all([renderNativeStandaloneArcade(),renderNativeNoisePositions()]);
 const prepare=replaceFunction(extract(positions,'public.qwiz_fixture_prepare_apply','$prepare_apply$'),
 'public.qwiz_fixture_prepare_apply(uuid,uuid,text,integer,boolean,jsonb,jsonb,jsonb)',[
 ["p_captain-'mode'-'captain'-'noise'-'roulette'-'noise_by_card'","p_captain-'mode'-'captain'-'noise'-'roulette'-'noise_by_card'-'arcade_by_card'"],
 ["THEN RAISE EXCEPTION 'invalid composed slot'; END IF;",
  "OR (p_captain ? 'arcade_by_card' AND (p_captain ? 'captain' OR jsonb_typeof(p_captain->'arcade_by_card') IS DISTINCT FROM 'object' OR p_captain->'arcade_by_card'='{}'::jsonb))\n THEN RAISE EXCEPTION 'invalid composed slot'; END IF;"],
 ["has_editor_intro,native_noise_by_card)\n VALUES","has_editor_intro,native_noise_by_card,native_arcade_by_card)\n VALUES"],
 ["p_captain->'noise_by_card')\n ON CONFLICT","p_captain->'noise_by_card',p_captain->'arcade_by_card')\n ON CONFLICT"],
 ["native_noise_by_card=excluded.native_noise_by_card;","native_noise_by_card=excluded.native_noise_by_card,native_arcade_by_card=excluded.native_arcade_by_card;"],
 ["native_noise_by_card=NULL;","native_noise_by_card=NULL,native_arcade_by_card=NULL;"]
 ],true);
 const gate=replaceFunction(extract(old,'qwiz_release.catalog_layout_v2','$catalog_layout$'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
 ["seen_c boolean:=false;", "seen_c int:=0; arcade_by_card jsonb;"],
 ["SELECT p.native_noise_by_card INTO noise_by_card","SELECT p.native_noise_by_card,p.native_arcade_by_card INTO noise_by_card,arcade_by_card"],
 ["NOT (standalone OR coalesce(t->1->>'type'='round'","NOT (standalone OR coalesce(arcade_by_card->'1'->>'_opening'='true',false) OR coalesce(t->1->>'type'='round'"],
 ["NOT (standalone AND mode IN ('captain','sequence_memory')) AND NOT coalesce(mode='noise'","NOT (standalone AND mode IN ('captain','sequence_memory')) AND NOT coalesce(mode IN ('captain','sequence_memory') AND arcade_by_card ? i::text AND (arcade_by_card->i::text->>'_opening'='true' OR arcade_by_card->i::text->>'_terminal'='true'),false) AND NOT coalesce(mode='noise'"],
 ["slot:=captain;\n       IF seen_c OR slot->>'mode' IS DISTINCT FROM (CASE WHEN mode='captain' THEN NULL::text ELSE mode END) THEN RETURN false; END IF;\n       seen_c:=true;",
  ["slot:=CASE WHEN arcade_by_card IS NULL THEN captain ELSE arcade_by_card->i::text END;",
   "       IF (arcade_by_card IS NULL AND seen_c>0) OR slot->>'mode' IS DISTINCT FROM (CASE WHEN mode='captain' THEN NULL::text ELSE mode END)",
   "       OR (arcade_by_card IS NOT NULL AND (slot IS NULL OR mode NOT IN ('captain','sequence_memory') OR",
   "            coalesce(slot->>'_opening'='true',false) IS DISTINCT FROM (qi=0) OR coalesce(slot->>'_terminal'='true',false) IS DISTINCT FROM (qi=jsonb_array_length(qs))",
   "            OR (qi=0 AND NOT ((i=0 OR (i=1 AND t->0->>'type'='intro')) AND t->(i+1)->>'type'='round' AND t->(i+1)#>>'{settings,arcade_mode}' IS NULL))",
   "            OR (qi=jsonb_array_length(qs) AND NOT (i=jsonb_array_length(t)-2 AND t->(i-1)->>'type'='round' AND t->(i-1)#>>'{settings,arcade_mode}' IS NULL))))",
   "       THEN RETURN false; END IF; seen_c:=seen_c+1;"].join('\n')],
 ["(seen_c AND NOT seen_r AND seen_n=0 AND geo_count=0)","(seen_c=1 AND NOT seen_r AND seen_n=0 AND geo_count=0)"],
 ["(captain IS NOT NULL)=seen_c","(CASE WHEN arcade_by_card IS NOT NULL THEN (SELECT count(*) FROM jsonb_object_keys(arcade_by_card)) WHEN captain IS NOT NULL THEN 1 ELSE 0 END)=seen_c"]
 ],false);
 const host=replaceFunction(extract(old,'public.qwiz_fixture_host_context','$host_context$'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
 ["standalone bool:=false;", "standalone bool:=false; arcade_first bool:=false; intro_to_arcade bool:=false; arcade_terminal bool:=false;"],
 ["SELECT coalesce(z.captain_config->>'_standalone'='true',false),z.captain_config IS NOT NULL,",
  "SELECT coalesce(z.captain_config->>'_standalone'='true',false),coalesce(z.native_arcade_by_card->'0'->>'_opening'='true',false),coalesce(z.native_arcade_by_card->'1'->>'_opening'='true',false),coalesce(z.captain_config->>'_terminal'='true',false),(z.captain_config IS NOT NULL OR z.native_arcade_by_card IS NOT NULL),"],
 ["INTO standalone,captain_pending,noise_pending,roulette_pending,editor_starts,geo_pending","INTO standalone,arcade_first,intro_to_arcade,arcade_terminal,captain_pending,noise_pending,roulette_pending,editor_starts,geo_pending"],
 ["a.kind='round_stats' AND a.card_position+1=(p.captain_config->>'card')::int,",
  "a.kind='round_stats' AND (CASE WHEN p.native_arcade_by_card IS NOT NULL THEN p.native_arcade_by_card ? (a.card_position+1)::text ELSE a.card_position+1=(p.captain_config->>'card')::int END),"],
 ["'standalone_arcade',coalesce(standalone,false),'noise_first'","'standalone_arcade',coalesce(standalone,false),'arcade_first',arcade_first,'intro_to_arcade',intro_to_arcade,'arcade_terminal',arcade_terminal,'noise_first'"]
 ],true);
 const start=replaceFunction(extract(old,'public.qwiz_fixture_intro_start','$intro_start$'),'public.qwiz_fixture_intro_start(uuid)',[
 ["p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='0'","(coalesce(p.native_arcade_by_card->'0'->>'_opening'='true',false) OR p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='0')"]
 ],true);
 const intro=replaceFunction(extract(old,'public.qwiz_fixture_editor_intro_open','$ii$'),'public.qwiz_fixture_editor_intro_open(uuid,boolean)',[
 ["coalesce(p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='1',false)","(coalesce(p.native_arcade_by_card->'1'->>'_opening'='true',false) OR coalesce(p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='1',false))"]
 ],true);
 const next=replaceFunction(extract(old,'public.qwiz_fixture_captain_next','$next$'),'public.qwiz_fixture_captain_next(uuid)',[
 ["ix int; solo bool;", "ix int; solo bool; opening bool;"],
 ["coalesce(z.captain_config->>'_standalone'='true' AND (z.captain_config->>'card')::int=a.card_position,false) INTO follow,solo",
  "coalesce((z.captain_config->>'_standalone'='true' OR z.captain_config->>'_terminal'='true') AND (z.captain_config->>'card')::int=a.card_position,false),coalesce(z.captain_config->>'_opening'='true' AND (z.captain_config->>'card')::int=a.card_position,false) INTO follow,solo,opening"],
 ["ix IS DISTINCT FROM r.question_index+1","ix IS DISTINCT FROM (CASE WHEN opening THEN 0 ELSE r.question_index+1 END)"]
 ],true);
 const vote=replaceFunction(extract(old,'public.qwiz_fixture_captain_vote_close','$close$'),'public.qwiz_fixture_captain_vote_close(uuid,integer,text,uuid)',[
 ["p.captain_config->>'_standalone'='true' AND (p.captain_config->>'card')::int=p_card","(p.captain_config->>'_standalone'='true' OR p.captain_config->>'_terminal'='true') AND (p.captain_config->>'card')::int=p_card"]
 ],true);
 const clock=replaceFunction(extract(old,'qwiz_release.lesson_seconds','$length$'),'qwiz_release.lesson_seconds(uuid,integer)',[
 ["native_noise_by_card noise_plan","native_noise_by_card noise_plan,native_arcade_by_card arcade_plan"],
 ["IF special.cc IS NOT NULL THEN amount:=amount+(special.cc->>'duration_seconds')::bigint+coalesce((special.cc->>'bonus_vote_seconds')::bigint,60); END IF;",
  "FOR cfg IN SELECT value FROM jsonb_each(coalesce(special.arcade_plan,'{}'::jsonb)) UNION ALL SELECT special.cc WHERE special.arcade_plan IS NULL AND special.cc IS NOT NULL LOOP amount:=amount+(cfg->>'duration_seconds')::bigint+coalesce((cfg->>'bonus_vote_seconds')::bigint,60); END LOOP;"]
 ],false);
 return [old.slice(0,old.indexOf("DO $change$")),
 "ALTER TABLE public.qwiz_fixture_prepared_rooms ADD COLUMN IF NOT EXISTS native_arcade_by_card jsonb CHECK(native_arcade_by_card IS NULL OR jsonb_typeof(native_arcade_by_card)='object');",
 "CREATE OR REPLACE FUNCTION qwiz_release.lock_arcade_position() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $position$",
 "DECLARE mode text; plan jsonb; cfg jsonb; BEGIN",
 " mode:=CASE WHEN NEW.kind='card_intro' THEN NEW.settings->'queued_settings'->>'arcade_mode' ELSE NEW.settings->>'arcade_mode' END;",
 " IF mode NOT IN ('captain','sequence_memory') OR mode IS NULL THEN RETURN NEW; END IF;",
 " SELECT p.native_arcade_by_card INTO plan FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=NEW.room_id;",
 " IF plan IS NULL THEN RETURN NEW; END IF; cfg:=plan->NEW.card_position::text;",
 " IF cfg IS NULL OR cfg->>'card' IS DISTINCT FROM NEW.card_position::text OR coalesce(cfg->>'mode','captain')<>mode THEN RAISE EXCEPTION 'active arcade position must match prepared plan'; END IF;",
 " UPDATE public.qwiz_fixture_prepared_rooms p SET captain_config=cfg WHERE p.room_id=NEW.room_id AND captain_config IS DISTINCT FROM cfg;",
 " RETURN NEW; END $position$;",
 "REVOKE ALL ON FUNCTION qwiz_release.lock_arcade_position() FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator,qwiz_fixture_answer_runtime;",
 "CREATE OR REPLACE TRIGGER qwiz_native_arcade_position BEFORE INSERT OR UPDATE OF card_position,kind,settings ON public.qwiz_room_activity FOR EACH ROW",
 " WHEN(NEW.settings->>'arcade_mode' IN ('captain','sequence_memory') OR NEW.settings->'queued_settings'->>'arcade_mode' IN ('captain','sequence_memory')) EXECUTE FUNCTION qwiz_release.lock_arcade_position();",
 prepare,gate,host,start,intro,next,vote,clock,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeArcadePositions(),{flag:'wx',mode:0o600});
}
