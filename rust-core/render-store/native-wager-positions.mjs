
// Idle isolated install: repeated stock Roulette/Tug use only saved card plans.
// Existing per-card runs, tap budgets and ballot keys are deliberately unchanged.
import {renderNativeArcadePositions} from './native-arcade-position.mjs';
import {renderNativeStandaloneGeo} from './native-standalone-geo.mjs';
import {read,extract,replaceFunction} from './native-noise-position.mjs';
import {writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';

export async function renderNativeWagerPositions(){
 const [base,old,answer,rouletteSql,tugSql]=await Promise.all([
   renderNativeArcadePositions(),renderNativeStandaloneGeo(),read('../tests/fixtures/public_answer_schema.sql'),
   read('../tests/fixtures/public_roulette_storage.sql'),read('../tests/fixtures/public_tug_storage.sql')]);
 const prepare=replaceFunction(extract(base,'public.qwiz_fixture_prepare_apply','$prepare_apply$','f1706b1d02e6bbe22cd4a070d0735a26d4fbd4863c2a02881540761dae0647e2'),
 'public.qwiz_fixture_prepare_apply(uuid,uuid,text,integer,boolean,jsonb,jsonb,jsonb)',[
 ["p_captain-'mode'-'captain'-'noise'-'roulette'-'noise_by_card'-'arcade_by_card'",
  "p_captain-'mode'-'captain'-'noise'-'roulette'-'noise_by_card'-'arcade_by_card'-'roulette_by_card'"],
 ["THEN RAISE EXCEPTION 'invalid composed slot'; END IF;",
  "OR (p_captain ? 'roulette_by_card' AND (p_captain ? 'roulette' OR jsonb_typeof(p_captain->'roulette_by_card') IS DISTINCT FROM 'object' OR p_captain->'roulette_by_card'='{}'::jsonb))\n THEN RAISE EXCEPTION 'invalid composed slot'; END IF;"],
 ["native_noise_by_card,native_arcade_by_card)\n VALUES","native_noise_by_card,native_arcade_by_card,native_roulette_by_card)\n VALUES"],
 ["p_captain->'noise_by_card',p_captain->'arcade_by_card')","p_captain->'noise_by_card',p_captain->'arcade_by_card',p_captain->'roulette_by_card')"],
 ["native_arcade_by_card=excluded.native_arcade_by_card;","native_arcade_by_card=excluded.native_arcade_by_card,native_roulette_by_card=excluded.native_roulette_by_card;"],
 ["native_arcade_by_card=NULL;","native_arcade_by_card=NULL,native_roulette_by_card=NULL;"]
 ],true);
 const gate=replaceFunction(extract(old,'qwiz_release.catalog_layout_v2','$catalog_layout$','5f737f3203f0ddabcbd81a29fc79beb973ba439d71520802bc35d0a08eb5506b'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
 ["seen_r boolean:=false;","seen_r int:=0; roulette_by_card jsonb; wagers bool;"],
 ["SELECT p.native_noise_by_card,p.native_arcade_by_card INTO noise_by_card,arcade_by_card FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=expected_room;",
  ["SELECT p.native_noise_by_card,p.native_arcade_by_card,p.native_roulette_by_card INTO noise_by_card,arcade_by_card,roulette_by_card FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=expected_room;",
   " wagers:=roulette_by_card IS NOT NULL OR EXISTS(SELECT FROM jsonb_each(coalesce(arcade_by_card,'{}'::jsonb)) w WHERE w.value->>'mode'='tug');"].join('\n')],
 ["   IF ty='intro' AND mode IS NULL THEN",
  "   IF wagers AND mode IS NOT NULL AND mode NOT IN ('blitz','tug') THEN RETURN false; END IF;\n   IF ty='intro' AND mode IS NULL THEN"],
 ["     IF mode='blitz' THEN\n       slot:=roulette;\n       IF seen_r OR slot->>'mode' IS DISTINCT FROM 'roulette' THEN RETURN false; END IF;\n       seen_r:=true;",
  ["     IF wagers AND (i=0 OR NOT EXISTS(SELECT FROM jsonb_array_elements(t) WITH ORDINALITY p(card,pos)",
   "          WHERE p.pos=i AND ((p.card->>'type'='round' AND p.card#>>'{settings,arcade_mode}' IS NULL)",
   "            OR (p.card->>'type'='bonus' AND p.card#>>'{settings,arcade_mode}' IN ('blitz','tug'))))",
   "        OR NOT EXISTS(SELECT FROM jsonb_array_elements(t) WITH ORDINALITY n(card,pos)",
   "          WHERE n.pos=i+2 AND ((n.card->>'type'='round' AND n.card#>>'{settings,arcade_mode}' IS NULL)",
   "            OR (n.card->>'type'='bonus' AND n.card#>>'{settings,arcade_mode}' IN ('blitz','tug'))))) THEN RETURN false; END IF;",
   "     IF mode='blitz' THEN",
   "       slot:=CASE WHEN roulette_by_card IS NULL THEN roulette ELSE roulette_by_card->i::text END;",
   "       IF (roulette_by_card IS NULL AND seen_r>0) OR slot->>'mode' IS DISTINCT FROM 'roulette'",
   "          OR (wagers AND (slot->'skip_card' IS DISTINCT FROM to_jsonb(i+1) OR NOT coalesce((slot->>'seconds') ~ '^[0-9]{1,3}$',false)",
   "            OR (slot->>'seconds')::int NOT BETWEEN 1 AND 120)) THEN RETURN false; END IF;",
   "       seen_r:=seen_r+1;"].join('\n')],
 ["mode NOT IN ('captain','sequence_memory') OR","NOT (mode IN ('captain','sequence_memory') OR wagers AND mode='tug') OR"],
 ["AND NOT seen_r AND seen_n=0","AND seen_r=0 AND seen_n=0"],
 ["AND (roulette IS NOT NULL)=seen_r",
  "AND (NOT wagers OR greatest(seen_r,seen_c)>=2) AND (CASE WHEN roulette_by_card IS NOT NULL THEN (SELECT count(*) FROM jsonb_object_keys(roulette_by_card)) WHEN roulette IS NOT NULL THEN 1 ELSE 0 END)=seen_r"]
 ],false);
 const host=replaceFunction(extract(old,'public.qwiz_fixture_host_context','$host_context$','73466fb8cdcce89a483406cc31bb9f896fb28e5450a2cbf0581fc0783caf093b'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
 ["z.roulette_config IS NOT NULL","(z.roulette_config IS NOT NULL OR z.native_roulette_by_card IS NOT NULL)"],
 ["(z.roulette_config->>'card')::int=a.card_position,\n    a.kind='round_stats' AND (z.roulette_config->>'card')::int=a.card_position+1 INTO roulette_active,next_is_roulette",
  "(CASE WHEN z.native_roulette_by_card IS NOT NULL THEN z.native_roulette_by_card ? a.card_position::text ELSE (z.roulette_config->>'card')::int=a.card_position END),\n    a.kind='round_stats' AND (CASE WHEN z.native_roulette_by_card IS NOT NULL THEN z.native_roulette_by_card ? (a.card_position+1)::text ELSE (z.roulette_config->>'card')::int=a.card_position+1 END) INTO roulette_active,next_is_roulette"]
 ],true);
 const lane=replaceFunction(extract(old,'public.qwiz_fixture_role_lane','$lane$','dfdfc8c87a1da815d5f738368c3b6ac8497f287237267123f85f7f92d480372f'),
 'public.qwiz_fixture_role_lane(text,boolean,uuid,uuid,bigint)',[
 ["roulette_target int; editor_source","roulette_target int; wager_roulette bool:=false; roulette_current int; editor_source"],
 ["z.has_editor_intro INTO roulette_position,roulette_target,editor_source",
  "z.has_editor_intro,z.native_roulette_by_card IS NOT NULL INTO roulette_position,roulette_target,editor_source,wager_roulette"],
 ["IF roulette_position=activity_row.card_position THEN",
  "IF roulette_position=activity_row.card_position OR (wager_roulette AND EXISTS(SELECT FROM public.qwiz_roulette_rounds b WHERE (b.room_id,b.card_position)=(r.id,activity_row.card_position))) THEN"],
 [" RETURN jsonb_build_object('role',role_name,",
  " roulette_current:=CASE WHEN r.phase='intermission' THEN activity_row.card_position WHEN r.phase IN ('countdown','question','result') THEN (deck->r.question_index->>'round_index')::int END;\n RETURN jsonb_build_object('role',role_name,"],
 ["'roulette_skip',CASE WHEN roulette_target IS NOT NULL AND me IS NOT NULL AND NOT host AND\n     CASE WHEN r.phase='intermission' THEN activity_row.card_position WHEN r.phase IN ('countdown','question','result')\n          THEN (deck->r.question_index->>'round_index')::int END=roulette_target\n     THEN public.qwiz_roulette_skipped(r.id,(me->>'id')::uuid,roulette_target) ELSE false END,",
  "'roulette_skip',CASE WHEN me IS NOT NULL AND NOT host AND (wager_roulette OR roulette_current=roulette_target)\n     THEN public.qwiz_roulette_skipped(r.id,(me->>'id')::uuid,roulette_current) ELSE false END,"]
 ],true);
 const readWager=replaceFunction(extract(answer,'public.qwiz_fixture_captain_read','$read$','97a58fde49049edb7fe74c74fc282a995c29dea2c88cae91b8d7d84dcbc2ceaa'),
 'public.qwiz_fixture_captain_read(text,uuid,uuid,bigint,boolean)',[
 ["x.card_position=(z.roulette_config->>'card')::int));",
  "(CASE WHEN z.native_roulette_by_card IS NOT NULL THEN z.native_roulette_by_card ? x.card_position::text ELSE x.card_position=(z.roulette_config->>'card')::int END)));"]
 ],true);
 const rouletteEntry=replaceFunction(extract(rouletteSql,'public.qwiz_fixture_roulette_entry','$$','a8628121535f13397521e7ca821e6cd98a32c76e0ba2ba513c3213ccdecd34ec'),
 'public.qwiz_fixture_roulette_entry()',[
 [" SELECT (z.roulette_config->>'seconds')::int,(z.roulette_config->>'skip_card')::int INTO seconds,target FROM public.qwiz_fixture_prepared_rooms z\n WHERE z.room_id=NEW.room_id AND (z.roulette_config->>'card')::int=NEW.card_position;",
  [" SELECT (p.cfg->>'seconds')::int,(p.cfg->>'skip_card')::int INTO seconds,target FROM public.qwiz_fixture_prepared_rooms z",
   " CROSS JOIN LATERAL (SELECT CASE WHEN z.native_roulette_by_card IS NOT NULL",
   "    THEN z.native_roulette_by_card->NEW.card_position::text ELSE z.roulette_config END) AS p(cfg)",
   " WHERE z.room_id=NEW.room_id AND p.cfg->>'card'=NEW.card_position::text;"].join('\n')]
 ],true);
 const tugResults=replaceFunction(extract(tugSql,'public.qwiz_fixture_tug_results','$$','707499bdf48535763804c2277caf1194895c047607e293ba580bb8f2ff05c24b'),
 'public.qwiz_fixture_tug_results(uuid,int,uuid,bool)',[
 ["(z.captain_config->>'rating_points')::int points",
  "((CASE WHEN z.native_arcade_by_card IS NOT NULL THEN z.native_arcade_by_card->p_card::text ELSE z.captain_config END)->>'rating_points')::int points"]
 ],false);
 const clock=replaceFunction(extract(base,'qwiz_release.lesson_seconds','$length$','f4eae7728c6d6b1cda3876117570cc5cf9e7014386cc3d08bca7abe3284a81e6'),'qwiz_release.lesson_seconds(uuid,integer)',[
 ["native_noise_by_card noise_plan,native_arcade_by_card arcade_plan","native_noise_by_card noise_plan,native_arcade_by_card arcade_plan,native_roulette_by_card roulette_plan"],
 ["IF special.rc IS NOT NULL THEN amount:=amount+10+(special.rc->>'seconds')::bigint; END IF;",
  "FOR cfg IN SELECT value FROM jsonb_each(coalesce(special.roulette_plan,'{}'::jsonb)) UNION ALL SELECT special.rc WHERE special.roulette_plan IS NULL AND special.rc IS NOT NULL LOOP amount:=amount+10+(cfg->>'seconds')::bigint; END LOOP;"]
 ],false);
 const guard=base.slice(0,base.indexOf('ALTER TABLE public.qwiz_fixture_prepared_rooms'));
 return [guard,
 "ALTER TABLE public.qwiz_fixture_prepared_rooms ADD COLUMN IF NOT EXISTS native_roulette_by_card jsonb CHECK(native_roulette_by_card IS NULL OR jsonb_typeof(native_roulette_by_card)='object');",
 "CREATE OR REPLACE FUNCTION qwiz_release.lock_tug_position() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $tug_slot$",
 "DECLARE plan jsonb; cfg jsonb; BEGIN",
 " SELECT p.native_arcade_by_card INTO plan FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=NEW.room_id;",
 " IF plan IS NULL THEN RETURN NEW; END IF; cfg:=plan->NEW.card_position::text;",
 " IF cfg IS NULL OR cfg->>'card' IS DISTINCT FROM NEW.card_position::text OR cfg->>'mode' IS DISTINCT FROM 'tug' THEN RAISE EXCEPTION 'active Tug position must match prepared plan'; END IF;",
 " UPDATE public.qwiz_fixture_prepared_rooms p SET captain_config=cfg WHERE p.room_id=NEW.room_id AND captain_config IS DISTINCT FROM cfg;",
 " RETURN NEW; END $tug_slot$;",
 "REVOKE ALL ON FUNCTION qwiz_release.lock_tug_position() FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator,qwiz_fixture_answer_runtime;",
 "CREATE OR REPLACE TRIGGER qwiz_native_tug_position BEFORE INSERT OR UPDATE OF card_position,kind,settings ON public.qwiz_room_activity FOR EACH ROW",
 " WHEN(NEW.settings->>'arcade_mode'='tug' OR NEW.settings->'queued_settings'->>'arcade_mode'='tug') EXECUTE FUNCTION qwiz_release.lock_tug_position();",
 prepare,gate,host,lane,readWager,rouletteEntry,tugResults,clock,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeWagerPositions(),{flag:'wx',mode:0o600});
}
