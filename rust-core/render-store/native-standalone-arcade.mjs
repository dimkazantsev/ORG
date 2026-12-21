// Exact source-only standalone Captain/Secret lanes, including old readiness
// and real rules/stats/finale. Does not enable Noise-only or unknown arcades.
import {renderNativeNoiseEdges} from './native-noise-edges.mjs';
import {renderLessonDuration} from './classroom-duration-upgrade.mjs';
import {renderNativeNoisePositions,read,extract,replaceFunction} from './native-noise-position.mjs';
import {writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';
export async function renderNativeStandaloneArcade(){
 const [old,positions,answer,v3]=await Promise.all([renderNativeNoiseEdges(),renderNativeNoisePositions(),read('../tests/fixtures/public_answer_schema.sql'),renderLessonDuration()]);
 const arm=replaceFunction(extract(v3.replace('$native_arm$$function_change$','$native_arm$;$function_change$'),'qwiz_release.native_launch_arm','$native_arm$'),'qwiz_release.native_launch_arm(uuid,uuid,bigint,uuid,uuid,boolean)',[
 ["IF NOT FOUND OR points NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;","IF NOT FOUND OR points NOT BETWEEN 0 AND 100 THEN RETURN false; END IF;"]
 ],true);
 const gate=replaceFunction(extract(old,'qwiz_release.catalog_layout_v2','$catalog_layout$'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
 ["seen_n int:=0; noise_by_card jsonb;","seen_n int:=0; noise_by_card jsonb; standalone bool;"],
 ["OR jsonb_array_length(t) NOT BETWEEN 2 AND 60 OR jsonb_array_length(qs) NOT BETWEEN 1 AND 100","OR jsonb_array_length(t) NOT BETWEEN 2 AND 60 OR jsonb_array_length(qs) NOT BETWEEN 0 AND 100"],
 [" SELECT p.native_noise_by_card INTO noise_by_card",[" standalone:=coalesce(captain->>'_standalone'='true',false);",
  " IF standalone IS DISTINCT FROM (jsonb_array_length(qs)=0) OR (standalone AND jsonb_array_length(t)<>(CASE WHEN intro THEN 3 ELSE 2 END)) THEN RETURN false; END IF;",
  " SELECT p.native_noise_by_card INTO noise_by_card"].join('\n')],
 ["IF i<>0 OR NOT (coalesce(t->1->>'type'='round'","IF i<>0 OR NOT (standalone OR coalesce(t->1->>'type'='round'"],
 ["qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 AND NOT coalesce(mode='noise'","qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 AND NOT (standalone AND mode IN ('captain','sequence_memory')) AND NOT coalesce(mode='noise'"],
 ["RETURN qi=jsonb_array_length(qs) AND","RETURN qi=jsonb_array_length(qs) AND (NOT standalone OR (seen_c AND NOT seen_r AND seen_n=0 AND geo_count=0)) AND"]
 ],false);
 const host=replaceFunction(extract(old,'public.qwiz_fixture_host_context','$host_context$'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
 ["noise_first bool:=false;", "standalone bool:=false; noise_first bool:=false;"],
 ["SELECT z.captain_config IS NOT NULL", "SELECT coalesce(z.captain_config->>'_standalone'='true',false),z.captain_config IS NOT NULL"],
 ["INTO captain_pending,noise_pending,roulette_pending,editor_starts,geo_pending", "INTO standalone,captain_pending,noise_pending,roulette_pending,editor_starts,geo_pending"],
 ["'noise_first',noise_first,","'standalone_arcade',coalesce(standalone,false),'noise_first',noise_first,"]
 ],true);
 const lane=replaceFunction(extract(positions,'public.qwiz_fixture_role_lane','$lane$'),
 'public.qwiz_fixture_role_lane(text,boolean,uuid,uuid,bigint)',[
 ["'phase',r.phase,'index',r.question_index,'total',size,","'phase',r.phase,'index',r.question_index,'total',size,'standalone_arcade',prepared AND size=0 AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id AND z.captain_config->>'_standalone'='true'),"]
 ],true);
 const start=replaceFunction(extract(old,'public.qwiz_fixture_intro_start','$intro_start$'),
 'public.qwiz_fixture_intro_start(uuid)',[
 ["DECLARE first_card jsonb; BEGIN","DECLARE first_card jsonb; solo_card jsonb; BEGIN"],
 [" IF FOUND THEN\n UPDATE public.org_next_rooms",[" SELECT b.timeline->0 INTO solo_card FROM public.qwiz_room_builds b JOIN public.qwiz_fixture_prepared_rooms p USING(room_id)",
  " WHERE b.room_id=p_room AND p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='0' AND b.timeline->0#>>'{settings,arcade_mode}' IN ('captain','sequence_memory');",
  " IF first_card IS NOT NULL OR solo_card IS NOT NULL THEN",
  " UPDATE public.org_next_rooms"].join('\n')],
 [" IF NOT FOUND THEN RAISE EXCEPTION 'Noise opening not ready'; END IF;"," IF NOT FOUND THEN RAISE EXCEPTION 'Arcade opening not ready'; END IF;\n IF solo_card IS NOT NULL THEN\n INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings,entered_at) VALUES(p_room,0,solo_card->>'title','card_intro',jsonb_build_object('queued_kind',solo_card->>'type','queued_settings',solo_card->'settings','queued_icon',solo_card->>'icon','lead_seconds',10),clock_timestamp());\n RETURN 'intermission'; END IF;"]
 ],true);
 const intro=replaceFunction(extract(old,'public.qwiz_fixture_editor_intro_open','$ii$'),
 'public.qwiz_fixture_editor_intro_open(uuid,boolean)',[
 ["noise_first boolean; first_card jsonb;", "noise_first boolean; first_card jsonb; standalone boolean;"],
 ["b.timeline->1 INTO lead_secs,noise_first,first_card","b.timeline->1,coalesce(p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='1',false) INTO lead_secs,noise_first,first_card,standalone"],
 [" IF noise_first THEN"," IF standalone THEN\n UPDATE public.qwiz_room_activity SET card_position=1,title=first_card->>'title',kind='card_intro',settings=jsonb_build_object('queued_kind',first_card->>'type','queued_settings',first_card->'settings','queued_icon',first_card->>'icon','lead_seconds',10),entered_at=clock_timestamp() WHERE room_id=room AND kind='intro' AND card_position=0;\n RETURN FOUND; END IF;\n IF noise_first THEN"]
 ],true);
 const next=replaceFunction(extract(answer,'public.qwiz_fixture_captain_next','$next$','19797a68894bb92adf8c371aebfa7828b9a76a830f8d8e1e9aa00737a1e2e62a'),
 'public.qwiz_fixture_captain_next(uuid)',[
 ["question jsonb; ix int;","question jsonb; ix int; solo bool;"],
 ["SELECT b.timeline->(a.card_position+1) INTO follow FROM public.qwiz_room_activity a",
  "SELECT b.timeline->(a.card_position+1),coalesce(z.captain_config->>'_standalone'='true' AND (z.captain_config->>'card')::int=a.card_position,false) INTO follow,solo FROM public.qwiz_room_activity a"],
 ["  JOIN public.qwiz_fixture_captain_outcomes o USING(room_id,card_position)","  JOIN public.qwiz_fixture_captain_outcomes o USING(room_id,card_position) JOIN public.qwiz_fixture_prepared_rooms z USING(room_id)"],
 [" IF NOT FOUND OR follow->>'type' IS DISTINCT FROM 'round' THEN RETURN false; END IF;",
  " IF NOT FOUND THEN RETURN false; END IF;\n IF solo AND follow->>'type'='finale' THEN RETURN public.qwiz_advance_room(p_room,'next')='intermission'; END IF;\n IF follow->>'type' IS DISTINCT FROM 'round' THEN RETURN false; END IF;"]
 ],true);
 const vote=replaceFunction(extract(answer,'public.qwiz_fixture_captain_vote_close','$close$','0b6cac7d7d2f7be6ebe9a7398d93d317c47823583b51ffc8d6e83727f7480511'),
 'public.qwiz_fixture_captain_vote_close(uuid,integer,text,uuid)',[
 ["   IF target_round IS NULL THEN RAISE EXCEPTION 'Missing target round for captain bonus'; END IF;\n   INSERT INTO public.qwiz_round_boosts(room_id,card_position,team_id,choice,round_index)\n   VALUES(p_room,p_card,p_target,p_effect,target_round);",
  ["   IF target_round IS NOT NULL THEN",
   "    INSERT INTO public.qwiz_round_boosts(room_id,card_position,team_id,choice,round_index) VALUES(p_room,p_card,p_target,p_effect,target_round);",
   "   ELSIF NOT EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=p_room AND p.captain_config->>'_standalone'='true' AND (p.captain_config->>'card')::int=p_card) THEN",
   "    RAISE EXCEPTION 'Missing target round for captain bonus'; END IF;"].join('\n')]
 ],true);
 const duration=replaceFunction(extract(positions,'qwiz_release.lesson_seconds','$length$'),'qwiz_release.lesson_seconds(uuid,integer)',[
 ["CROSS JOIN LATERAL jsonb_array_elements(quiz.questions) q","LEFT JOIN LATERAL jsonb_array_elements(quiz.questions) q ON true"]
 ],false);
 const guard=old.slice(0,old.indexOf("DO $change$"));
 return [guard,gate,arm,host,lane,start,intro,next,vote,duration,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeStandaloneArcade(),{flag:'wx',mode:0o600});
}
