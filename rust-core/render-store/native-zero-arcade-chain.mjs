// Admit only the original adjacent all-arcade Captain/Secret schedule
// whose mandatory finale and every immutable position were verified.
import {renderNativeArcadePositions} from './native-arcade-position.mjs';
import {renderNativeStandaloneArcade} from './native-standalone-arcade.mjs';
import {extract,replaceFunction} from './native-noise-position.mjs';
import {writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';
export async function renderNativeZeroArcadeChain(){
 const [old,solo]=await Promise.all([renderNativeArcadePositions(),renderNativeStandaloneArcade()]);
 const gate=replaceFunction(extract(old,'qwiz_release.catalog_layout_v2','$catalog_layout$'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
 ["standalone bool;","standalone bool; zero_chain bool;"],
 ["standalone:=coalesce(captain->>'_standalone'='true',false);\n IF standalone IS DISTINCT FROM (jsonb_array_length(qs)=0) OR (standalone AND jsonb_array_length(t)<>(CASE WHEN intro THEN 3 ELSE 2 END)) THEN RETURN false; END IF;\n SELECT p.native_noise_by_card,p.native_arcade_by_card INTO noise_by_card,arcade_by_card FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=expected_room;",
  ["SELECT p.native_noise_by_card,p.native_arcade_by_card INTO noise_by_card,arcade_by_card FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=expected_room;",
   " zero_chain:=jsonb_array_length(qs)=0 AND arcade_by_card IS NOT NULL AND captain IS NULL;",
   " IF zero_chain AND (SELECT count(*) FROM jsonb_object_keys(arcade_by_card))<2 THEN RETURN false; END IF;",
   " standalone:=coalesce(captain->>'_standalone'='true',false) OR zero_chain;",
   " IF standalone IS DISTINCT FROM (jsonb_array_length(qs)=0) OR (standalone AND NOT zero_chain AND jsonb_array_length(t)<>(CASE WHEN intro THEN 3 ELSE 2 END)) THEN RETURN false; END IF;"].join('\n')],
 ["coalesce(slot->>'_opening'='true',false) IS DISTINCT FROM (qi=0) OR coalesce(slot->>'_terminal'='true',false) IS DISTINCT FROM (qi=jsonb_array_length(qs))",
  "coalesce(slot->>'_zero_ordinary'='true',false) IS DISTINCT FROM zero_chain OR coalesce(slot->>'_opening'='true',false) IS DISTINCT FROM (CASE WHEN zero_chain THEN i=(CASE WHEN intro THEN 1 ELSE 0 END) ELSE qi=0 END) OR coalesce(slot->>'_terminal'='true',false) IS DISTINCT FROM (CASE WHEN zero_chain THEN i=jsonb_array_length(t)-2 ELSE qi=jsonb_array_length(qs) END)"],
 ["OR (qi=0 AND NOT ((i=0 OR (i=1 AND t->0->>'type'='intro'))", "OR (NOT zero_chain AND qi=0 AND NOT ((i=0 OR (i=1 AND t->0->>'type'='intro'))"],
 ["OR (qi=jsonb_array_length(qs) AND NOT (i=jsonb_array_length(t)-2","OR (NOT zero_chain AND qi=jsonb_array_length(qs) AND NOT (i=jsonb_array_length(t)-2"],
 ["(seen_c=1 AND NOT seen_r AND seen_n=0 AND geo_count=0)","((CASE WHEN zero_chain THEN seen_c>=2 ELSE seen_c=1 END) AND NOT seen_r AND seen_n=0 AND geo_count=0)"]
 ],false);
 const host=replaceFunction(extract(old,'public.qwiz_fixture_host_context','$host_context$'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
 ["SELECT coalesce(z.captain_config->>'_standalone'='true',false),",
  "SELECT (coalesce(z.captain_config->>'_standalone'='true',false) OR coalesce(z.native_arcade_by_card->(CASE WHEN z.has_editor_intro THEN '1' ELSE '0' END)->>'_zero_ordinary'='true',false)),"]
 ],true);
 const lane=replaceFunction(extract(solo,'public.qwiz_fixture_role_lane','$lane$'),
 'public.qwiz_fixture_role_lane(text,boolean,uuid,uuid,bigint)',[
 ["AND z.captain_config->>'_standalone'='true'),",
  "AND (z.captain_config->>'_standalone'='true' OR z.native_arcade_by_card->(CASE WHEN z.has_editor_intro THEN '1' ELSE '0' END)->>'_zero_ordinary'='true')),"]
 ],true);
 const advance=replaceFunction(extract(old,'public.qwiz_fixture_captain_next','$next$'),
 'public.qwiz_fixture_captain_next(uuid)',[
 ["solo bool; opening bool;","solo bool; opening bool; chained bool;"],
 ["false) INTO follow,solo,opening FROM public.qwiz_room_activity a",
  "false),coalesce(z.captain_config->>'_zero_ordinary'='true' AND (z.captain_config->>'card')::int=a.card_position,false) INTO follow,solo,opening,chained FROM public.qwiz_room_activity a"],
 ["IF solo AND follow->>'type'='finale' THEN","IF (solo AND follow->>'type'='finale') OR (chained AND follow#>>'{settings,arcade_mode}' IN ('captain','sequence_memory')) THEN"]
 ],true);
 const vote=replaceFunction(extract(old,'public.qwiz_fixture_captain_vote_close','$close$'),
 'public.qwiz_fixture_captain_vote_close(uuid,integer,text,uuid)',[
 ["p.captain_config->>'_terminal'='true')","p.captain_config->>'_terminal'='true' OR p.captain_config->>'_zero_ordinary'='true')"]
 ],true);
 return [old.slice(0,old.indexOf("ALTER TABLE public.qwiz_fixture_prepared_rooms")),gate,host,lane,advance,vote,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeZeroArcadeChain(),{flag:'wx',mode:0o600});
}
