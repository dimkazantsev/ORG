// Final exact stock wager edge adapter over the isolated per-position plans.
// The finale is not a skip target and a missing future ordinary round cannot
// receive a Tug bonus. This retains the existing phases, outcomes, and roles.
import {renderNativeWagerPositions} from './native-wager-positions.mjs';
import {renderNativeStandaloneGeo} from './native-standalone-geo.mjs';
import {read,extract,replaceFunction} from './native-noise-position.mjs';
import {writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';
export async function renderNativeWagerEdges(){
 const [old,geo,rs,as]=await Promise.all([renderNativeWagerPositions(),renderNativeStandaloneGeo(),read('../tests/fixtures/public_roulette_storage.sql'),read('../tests/fixtures/public_answer_schema.sql')]);
 const positions="(CASE WHEN intro THEN 1 ELSE 0 END)",ending="(jsonb_array_length(t)-2)";
 const wagerSlot="(CASE WHEN mode='blitz' THEN roulette_by_card->i::text ELSE arcade_by_card->i::text END)";
 const markers="coalesce("+wagerSlot+"->>'_opening'='true',false) IS DISTINCT FROM (i="+positions+") OR coalesce("+wagerSlot+"->>'_terminal'='true',false) IS DISTINCT FROM (i="+ending+") OR coalesce("+wagerSlot+"->>'_zero_ordinary'='true',false) IS DISTINCT FROM zero_wager";
 const gate=replaceFunction(extract(old,'qwiz_release.catalog_layout_v2','$catalog_layout$'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
 ["wagers bool;","wagers bool; zero_wager bool;"],
 ["zero_chain:=jsonb_array_length(qs)=0 AND arcade_by_card IS NOT NULL AND captain IS NULL;",
  "zero_wager:=wagers AND jsonb_array_length(qs)=0;\n zero_chain:=NOT wagers AND jsonb_array_length(qs)=0 AND arcade_by_card IS NOT NULL AND captain IS NULL;"],
 ["IF standalone IS DISTINCT FROM (jsonb_array_length(qs)=0)","IF (standalone OR zero_wager) IS DISTINCT FROM (jsonb_array_length(qs)=0)"],
 ["NOT (standalone OR coalesce(arcade_by_card","NOT (standalone OR zero_wager OR coalesce(roulette_by_card->'1'->>'_opening'='true',false) OR coalesce(arcade_by_card"],
 ["qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 AND NOT (standalone","qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 AND NOT wagers AND NOT (standalone"],
 ["IF wagers AND (i=0 OR NOT EXISTS(SELECT FROM jsonb_array_elements(t) WITH ORDINALITY p(card,pos)",
  "IF wagers AND (("+markers+") OR (i<>"+positions+" AND NOT EXISTS(SELECT FROM jsonb_array_elements(t) WITH ORDINALITY p(card,pos)"],
 ["OR (p.card->>'type'='bonus' AND p.card#>>'{settings,arcade_mode}' IN ('blitz','tug'))))\n        OR NOT EXISTS(SELECT FROM jsonb_array_elements(t) WITH ORDINALITY n(card,pos)",
  "OR (p.card->>'type'='bonus' AND p.card#>>'{settings,arcade_mode}' IN ('blitz','tug')))))\n        OR (i<>"+ending+" AND NOT EXISTS(SELECT FROM jsonb_array_elements(t) WITH ORDINALITY n(card,pos)"],
 ["OR (n.card->>'type'='bonus' AND n.card#>>'{settings,arcade_mode}' IN ('blitz','tug'))))) THEN RETURN false; END IF;",
  "OR (n.card->>'type'='bonus' AND n.card#>>'{settings,arcade_mode}' IN ('blitz','tug')))))) THEN RETURN false; END IF;"],
 ["slot->'skip_card' IS DISTINCT FROM to_jsonb(i+1)","slot->'skip_card' IS DISTINCT FROM (CASE WHEN i="+ending+" THEN 'null'::jsonb ELSE to_jsonb(i+1) END)"],
 ["OR (arcade_by_card IS NOT NULL AND (slot IS NULL OR NOT (mode IN ('captain','sequence_memory') OR wagers AND mode='tug') OR",
  "OR (wagers AND mode='tug' AND (slot IS NULL OR coalesce(slot->>'_no_bonus'='true',false) IS DISTINCT FROM (NOT EXISTS(SELECT FROM jsonb_array_elements(t) WITH ORDINALITY later(card,pos) WHERE later.pos>i+1 AND later.card->>'type'='round' AND later.card#>>'{settings,arcade_mode}' IS NULL))))\n       OR (arcade_by_card IS NOT NULL AND NOT wagers AND (slot IS NULL OR mode NOT IN ('captain','sequence_memory') OR"],
 ["AND (NOT wagers OR greatest(seen_r,seen_c)>=2)","AND (NOT wagers OR (seen_r+seen_c>=1 AND seen_n=0 AND geo_count=0))"]
 ],false);
 const host=replaceFunction(extract(old,'public.qwiz_fixture_host_context','$host_context$'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
 ["standalone bool:=false;","standalone bool:=false; wager_first bool:=false; intro_to_wager bool:=false; wager_next_ordinary bool:=false;"],
 ["(coalesce(z.captain_config->>'_standalone'='true',false) OR",
  "(coalesce(z.native_roulette_by_card->(CASE WHEN z.has_editor_intro THEN '1' ELSE '0' END)->>'_zero_ordinary'='true',false) OR coalesce(z.captain_config->>'_standalone'='true',false) OR"],
 ["z.has_editor_intro AND r.phase='lobby',r.phase='intermission' AND EXISTS","z.has_editor_intro AND r.phase='lobby',coalesce(z.native_roulette_by_card->'0'->>'_opening'='true',false),coalesce(z.native_roulette_by_card->'1'->>'_opening'='true',false),r.phase='intermission' AND EXISTS"],
 ["roulette_pending,editor_starts,geo_pending","roulette_pending,editor_starts,wager_first,intro_to_wager,geo_pending"],
 ["INTO round_stats,editor_intro FROM public.qwiz_room_activity a WHERE a.room_id=r.id;",
  ["INTO round_stats,editor_intro FROM public.qwiz_room_activity a WHERE a.room_id=r.id;",
   " IF round_stats THEN SELECT coalesce((z.native_roulette_by_card ? a.card_position::text OR z.native_arcade_by_card->a.card_position::text->>'mode'='tug') AND b.timeline->(a.card_position+1)->>'type'='round' AND b.timeline->(a.card_position+1)#>>'{settings,arcade_mode}' IS NULL,false) INTO wager_next_ordinary",
   " FROM public.qwiz_room_activity a JOIN public.qwiz_fixture_prepared_rooms z USING(room_id) JOIN public.qwiz_room_builds b USING(room_id) WHERE a.room_id=r.id; END IF;"].join('\n')],
 ["'standalone_geo',coalesce(standalone_geo,false),","'wager_first',wager_first,'intro_to_wager',intro_to_wager,'wager_next_ordinary',wager_next_ordinary,'standalone_geo',coalesce(standalone_geo,false),"]
 ],true);
 const lane=replaceFunction(extract(old,'public.qwiz_fixture_role_lane','$lane$'),
 'public.qwiz_fixture_role_lane(text,boolean,uuid,uuid,bigint)',[
 ["OR z.native_arcade_by_card->(CASE WHEN z.has_editor_intro THEN '1' ELSE '0' END)->>'_zero_ordinary'='true'))",
  "OR z.native_arcade_by_card->(CASE WHEN z.has_editor_intro THEN '1' ELSE '0' END)->>'_zero_ordinary'='true' OR z.native_roulette_by_card->(CASE WHEN z.has_editor_intro THEN '1' ELSE '0' END)->>'_zero_ordinary'='true'))"]
 ],true);
 const start=replaceFunction(extract(geo,'public.qwiz_fixture_intro_start','$intro_start$'),'public.qwiz_fixture_intro_start(uuid)',[
 ["p.native_noise_by_card ? '0' AND b.timeline->0#>>'{settings,arcade_mode}'='noise';",
  "(p.native_noise_by_card ? '0' AND b.timeline->0#>>'{settings,arcade_mode}'='noise' OR p.native_roulette_by_card->'0'->>'_opening'='true' AND b.timeline->0#>>'{settings,arcade_mode}'='blitz');"],
 ["b.timeline->0#>>'{settings,arcade_mode}' IN ('captain','sequence_memory');",
  "b.timeline->0#>>'{settings,arcade_mode}' IN ('captain','sequence_memory','tug');"]
 ],true);
 const intro=replaceFunction(extract(geo,'public.qwiz_fixture_editor_intro_open','$ii$'),'public.qwiz_fixture_editor_intro_open(uuid,boolean)',[
 ["coalesce(p.native_noise_by_card ? '1' AND b.timeline->1#>>'{settings,arcade_mode}'='noise',false)",
  "coalesce(p.native_noise_by_card ? '1' AND b.timeline->1#>>'{settings,arcade_mode}'='noise' OR p.native_roulette_by_card->'1'->>'_opening'='true' AND b.timeline->1#>>'{settings,arcade_mode}'='blitz',false)"]
 ],true);
 const entry=replaceFunction(extract(old,'public.qwiz_fixture_roulette_entry','$$'),'public.qwiz_fixture_roulette_entry()',[
 ["seconds int; roster uuid[]; target int;","seconds int; roster uuid[]; target int; terminal bool;"],
 ["(p.cfg->>'skip_card')::int INTO seconds,target","(p.cfg->>'skip_card')::int,coalesce(p.cfg->>'_terminal'='true',false) INTO seconds,target,terminal"],
 ["OR target IS NULL OR target<=NEW.card_position","OR (target IS NULL AND terminal IS DISTINCT FROM true) OR (target IS NOT NULL AND target<=NEW.card_position)"]
 ],true);
 const settle=replaceFunction(extract(rs,'public.qwiz_fixture_roulette_settle','$$'),'public.qwiz_fixture_roulette_settle(uuid,integer,bigint,bigint,bigint,boolean)',[
 [" IF NOT cancel THEN\n", " IF NOT cancel AND target IS NOT NULL THEN\n"],
 ["IF target IS NULL OR target<=card THEN","IF target<=card THEN"]
 ],true);
 const show=replaceFunction(extract(rs,'public.qwiz_fixture_roulette_read','$$'),'public.qwiz_fixture_roulette_read(uuid,integer,uuid,timestamptz)',[
 ["count(*) FILTER(WHERE p.skip_card IS NOT NULL) eliminated,\n  count(*) FILTER(WHERE p.skip_card IS NULL) survived",
  "count(*) FILTER(WHERE b.settled_at IS NOT NULL AND NOT b.cancelled AND p.slot=ANY(b.blocked_slots)) eliminated,\n  count(*) FILTER(WHERE b.settled_at IS NULL OR b.cancelled OR NOT(p.slot=ANY(b.blocked_slots))) survived"]
 ],false);
 const tug=replaceFunction(extract(as,'public.qwiz_fixture_captain_commit','$commit$','bc7521098c5b60c2ded110f93b846debf8194d95252c9fe7fcf1aa2be2e69853'),
 'public.qwiz_fixture_captain_commit(uuid,integer,uuid,integer,jsonb,boolean)',[
 [" INSERT INTO public.qwiz_fixture_captain_outcomes VALUES(p_room,p_card,p_ranking,p_pending);",
  [" -- A winning team still receives the current Tug award; a future-round",
   " -- bonus requires a real ordinary recipient in the prepared schedule.",
   " IF p_pending AND run_mode='tug' AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=p_room AND p.native_arcade_by_card->p_card::text->>'_no_bonus'='true')",
   "   AND NOT EXISTS(SELECT FROM public.qwiz_room_builds s,jsonb_array_elements(s.timeline) WITH ORDINALITY later(card,pos) WHERE s.room_id=p_room AND later.pos>p_card+1 AND later.card->>'type'='round' AND later.card#>>'{settings,arcade_mode}' IS NULL)",
   " THEN p_pending:=false; END IF;",
   " INSERT INTO public.qwiz_fixture_captain_outcomes VALUES(p_room,p_card,p_ranking,p_pending);"].join('\n')]
 ],true);
 return [old.slice(0,old.indexOf("ALTER TABLE public.qwiz_fixture_prepared_rooms")),gate,host,lane,start,intro,entry,settle,show,tug,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeWagerEdges(),{flag:'wx',mode:0o600});
}
