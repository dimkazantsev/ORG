// Restore only the original one-map zero-trivia form. No artificial
// geography readiness on an invalid mode or a missing original topic.
import {renderNativeZeroArcadeChain} from './native-zero-arcade-chain.mjs';
import {renderNativeArcadePositions} from './native-arcade-position.mjs';
import {extract,replaceFunction} from './native-noise-position.mjs';
import {writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';
export async function renderNativeStandaloneGeo(){
 const [old,positions]=await Promise.all([renderNativeZeroArcadeChain(),renderNativeArcadePositions()]);
 const gate=replaceFunction(extract(old,'qwiz_release.catalog_layout_v2','$catalog_layout$'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
 ["zero_chain bool;","zero_chain bool; zero_geo bool;"],
 ["standalone:=coalesce(captain->>'_standalone'='true',false) OR zero_chain;",
  [" zero_geo:=jsonb_array_length(qs)=0 AND arcade_by_card IS NULL AND captain IS NULL AND roulette IS NULL AND noise IS NULL AND noise_by_card IS NULL AND EXISTS(",
   "  SELECT FROM public.qwiz_fixture_geo_cards g WHERE g.room_id=expected_room AND g.config->>'_standalone'='true');",
   " standalone:=coalesce(captain->>'_standalone'='true',false) OR zero_chain OR zero_geo;"].join('\n')],
 ["IF qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 OR NOT EXISTS(",
  "IF (NOT zero_geo AND qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1) OR NOT EXISTS("],
 ["AND g.config->'card'=to_jsonb(i) AND g.config->'geo_modes'=cfg->'geo_modes')",
  "AND g.config->'card'=to_jsonb(i) AND g.config->'geo_modes'=cfg->'geo_modes' AND (NOT zero_geo OR (g.config->>'_standalone'='true' AND c->>'topic_name'='География России' AND i=(CASE WHEN intro THEN 1 ELSE 0 END))))"],
 ["(NOT standalone OR ((CASE WHEN zero_chain THEN seen_c>=2 ELSE seen_c=1 END) AND NOT seen_r AND seen_n=0 AND geo_count=0))",
  "(NOT standalone OR ((CASE WHEN zero_geo THEN geo_count=1 AND seen_c=0 WHEN zero_chain THEN seen_c>=2 AND geo_count=0 ELSE seen_c=1 AND geo_count=0 END) AND NOT seen_r AND seen_n=0))"]
 ],false);
 const host=replaceFunction(extract(old,'public.qwiz_fixture_host_context','$host_context$'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
 ["standalone bool:=false;", "standalone bool:=false; standalone_geo bool:=false;"],
 ["SELECT (coalesce(z.captain_config->>'_standalone'",
  "SELECT EXISTS(SELECT FROM public.qwiz_fixture_geo_cards g WHERE g.room_id=r.id AND g.config->>'_standalone'='true'),(coalesce(z.captain_config->>'_standalone'"],
 ["INTO standalone,arcade_first,","INTO standalone_geo,standalone,arcade_first,"],
 ["'standalone_arcade',coalesce(standalone,false),","'standalone_geo',coalesce(standalone_geo,false),'standalone_arcade',coalesce(standalone,false),"]
 ],true);
 const lane=replaceFunction(extract(old,'public.qwiz_fixture_role_lane','$lane$'),
 'public.qwiz_fixture_role_lane(text,boolean,uuid,uuid,bigint)',[
 ["'total',size,'standalone_arcade',","'total',size,'standalone_geo',prepared AND size=0 AND EXISTS(SELECT FROM public.qwiz_fixture_geo_cards g WHERE g.room_id=r.id AND g.config->>'_standalone'='true'),'standalone_arcade',"]
 ],true);
 const start=replaceFunction(extract(positions,'public.qwiz_fixture_intro_start','$intro_start$'),'public.qwiz_fixture_intro_start(uuid)',[
 ["IF first_card IS NOT NULL OR solo_card IS NOT NULL THEN",
  ["IF solo_card IS NULL THEN",
   " SELECT b.timeline->0 INTO solo_card FROM public.qwiz_room_builds b JOIN public.qwiz_fixture_geo_cards g USING(room_id) WHERE b.room_id=p_room",
   " AND g.card_position=0 AND g.config->>'_standalone'='true' AND b.timeline->0#>>'{settings,arcade_mode}'='russia_map'; END IF;",
   " IF first_card IS NOT NULL OR solo_card IS NOT NULL THEN"].join('\n')]
 ],true);
 const intro=replaceFunction(extract(positions,'public.qwiz_fixture_editor_intro_open','$ii$'),'public.qwiz_fixture_editor_intro_open(uuid,boolean)',[
 ["OR coalesce(p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='1',false)) INTO lead_secs",
 "OR coalesce(p.captain_config->>'_standalone'='true' AND p.captain_config->>'card'='1',false) OR EXISTS(SELECT FROM public.qwiz_fixture_geo_cards g WHERE g.room_id=room AND g.card_position=1 AND g.config->>'_standalone'='true')) INTO lead_secs"]
 ],true);
 return [old.slice(0,old.indexOf("DO $change$")),gate,host,lane,start,intro,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeStandaloneGeo(),{flag:'wx',mode:0o600});
}
