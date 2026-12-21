// The stock intro and finale can bracket Noise with a real ordinary round
// elsewhere. This advances via the existing activity/room update only.
import {renderNativeNoisePositions,read,extract,replaceFunction} from './native-noise-position.mjs';
import {writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';import {isAbsolute} from 'node:path';
export async function renderNativeNoiseEdges(){
 const [old,answer,noise]=await Promise.all([renderNativeNoisePositions(),read('../tests/fixtures/public_answer_schema.sql'),read('../tests/fixtures/public_noise_storage.sql')]);
 const gate=replaceFunction(extract(old,'qwiz_release.catalog_layout_v2','$catalog_layout$'),
 'qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)',[
 ["IF i<>0 OR t->1->>'type' IS DISTINCT FROM 'round' OR t->1#>>'{settings,arcade_mode}' IS NOT NULL THEN RETURN false; END IF;",
  "IF i<>0 OR NOT (coalesce(t->1->>'type'='round' AND t->1#>>'{settings,arcade_mode}' IS NULL,false) OR coalesce(t->1->>'type'='bonus' AND t->1#>>'{settings,arcade_mode}'='noise' AND noise_by_card ? '1',false)) THEN RETURN false; END IF;"],
 ["IF qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 OR (ty='duel' AND mode<>'captain') THEN RETURN false; END IF;",
  ["IF (ty='duel' AND mode<>'captain') OR (qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 AND NOT coalesce(mode='noise' AND noise_by_card ? i::text AND (",
   "   (qi=0 AND (i=0 OR (i=1 AND t->0->>'type'='intro')) AND t->(i+1)->>'type'='round' AND t->(i+1)#>>'{settings,arcade_mode}' IS NULL) OR",
   "   (qi=jsonb_array_length(qs) AND i=jsonb_array_length(t)-2 AND t->(i-1)->>'type'='round' AND t->(i-1)#>>'{settings,arcade_mode}' IS NULL)),false)) THEN RETURN false; END IF;"].join('\n')]
 ],false);
 const host=replaceFunction(extract(old,'public.qwiz_fixture_host_context','$host_context$'),
 'public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint)',[
 ["editor_intro bool:=false;", "noise_first bool:=false; intro_to_noise bool:=false; noise_to_finale bool:=false; editor_intro bool:=false;"],
 ["   INTO noise_active,next_is_noise FROM public.qwiz_room_activity a JOIN public.qwiz_fixture_prepared_rooms z USING(room_id) WHERE a.room_id=r.id;",
 ["   INTO noise_active,next_is_noise FROM public.qwiz_room_activity a JOIN public.qwiz_fixture_prepared_rooms z USING(room_id) WHERE a.room_id=r.id;",
  "   IF editor_intro OR noise_active THEN",
  "   SELECT coalesce(editor_intro AND z.native_noise_by_card ? '1' AND b.timeline->1#>>'{settings,arcade_mode}'='noise',false),",
  "    coalesce(noise_active AND z.native_noise_by_card ? a.card_position::text AND b.timeline->(a.card_position+1)->>'type'='finale',false)",
  "   INTO intro_to_noise,noise_to_finale FROM public.qwiz_fixture_prepared_rooms z JOIN public.qwiz_room_builds b USING(room_id) JOIN public.qwiz_room_activity a USING(room_id) WHERE z.room_id=r.id; END IF;"].join('\n')],
 [" prepared:=FOUND;",[" prepared:=FOUND;",
  " IF prepared AND r.phase='lobby' AND NOT editor_starts THEN",
  " SELECT coalesce(z.native_noise_by_card ? '0' AND b.timeline->0#>>'{settings,arcade_mode}'='noise',false) INTO noise_first",
  " FROM public.qwiz_fixture_prepared_rooms z JOIN public.qwiz_room_builds b USING(room_id) WHERE z.room_id=r.id; END IF;"].join('\n')],
 ["'noise_active',coalesce(noise_active,false),'next_is_noise',coalesce(next_is_noise,false),",
  "'noise_active',coalesce(noise_active,false),'next_is_noise',coalesce(next_is_noise,false),'noise_first',noise_first,'intro_to_noise',intro_to_noise,'noise_to_finale',noise_to_finale,"]
 ],true);
 const start=replaceFunction(extract(answer,'public.qwiz_fixture_intro_start','$intro_start$','83b5119602fa64ac4c4ef433dae8a690e4ba44aa47af328cdb9742b2e2c6f952'),
 'public.qwiz_fixture_intro_start(uuid)',[
 ["\nBEGIN\n UPDATE",["\nDECLARE first_card jsonb; BEGIN",
  " SELECT b.timeline->0 INTO first_card FROM public.qwiz_room_builds b JOIN public.qwiz_fixture_prepared_rooms p USING(room_id)",
  " WHERE b.room_id=p_room AND p.native_noise_by_card ? '0' AND b.timeline->0#>>'{settings,arcade_mode}'='noise';",
  " IF FOUND THEN",
  " UPDATE public.org_next_rooms r SET phase='intermission',question_index=0,ends_at=NULL WHERE r.id=p_room AND r.phase='lobby'",
  " AND public.qwiz_fixture_lobby_ready(r.id,r.team_mode) AND EXISTS(SELECT FROM public.org_next_players g WHERE g.room_id=r.id AND g.team_id IS NOT NULL);",
  " IF NOT FOUND THEN RAISE EXCEPTION 'Noise opening not ready'; END IF;",
  " INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings,entered_at) VALUES(p_room,0,first_card->>'title','bonus',first_card->'settings',clock_timestamp());",
  " RETURN 'intermission'; END IF;",
  " UPDATE"].join('\n')]
 ],true);
 const fromIntro=replaceFunction(extract(answer,'public.qwiz_fixture_editor_intro_open','$ii$','35a7504f2afe526f49a2f1846f2f83e70e965bc8643d033a55b683be6c3ebc9b'),
 'public.qwiz_fixture_editor_intro_open(uuid,boolean)',[
 ["DECLARE lead_secs int;","DECLARE lead_secs int; noise_first boolean; first_card jsonb;"],
 ["INTO lead_secs\n FROM public.org_next_rooms r",", coalesce(p.native_noise_by_card ? '1' AND b.timeline->1#>>'{settings,arcade_mode}'='noise',false),b.timeline->1 INTO lead_secs,noise_first,first_card\n FROM public.org_next_rooms r"],
 ["JOIN public.qwiz_room_activity a ON a.room_id=r.id","JOIN public.qwiz_room_activity a ON a.room_id=r.id JOIN public.qwiz_fixture_prepared_rooms p ON p.room_id=r.id"],
 [" IF NOT FOUND THEN RETURN false;END IF;"," IF NOT FOUND THEN RETURN false;END IF;\n IF noise_first THEN\n UPDATE public.qwiz_room_activity SET card_position=1,title=first_card->>'title',kind='bonus',settings=first_card->'settings',entered_at=clock_timestamp() WHERE room_id=room AND kind='intro' AND card_position=0;\n RETURN FOUND; END IF;"]
 ],true);
 const next=replaceFunction(extract(noise,'public.qwiz_fixture_noise_next','$next$','3928282246492f3824caf79613eef9dd7a3c87a2b44c31d130cd14cee2adfa62'),
 'public.qwiz_fixture_noise_next(uuid,boolean)',[
 ["deadline timestamptz; successor jsonb;","deadline timestamptz; successor jsonb; at_opening bool; stage_plan bool;"],
 [" SELECT b.timeline->(a.card_position+1) INTO successor FROM public.qwiz_room_builds b WHERE b.room_id=p_room;",
  [" SELECT b.timeline->(a.card_position+1),coalesce(p.native_noise_by_card ? a.card_position::text,false),",
   "  (a.card_position=0 OR (a.card_position=1 AND b.timeline->0->>'type'='intro'))",
   " INTO successor,stage_plan,at_opening FROM public.qwiz_room_builds b JOIN public.qwiz_fixture_prepared_rooms p USING(room_id) WHERE b.room_id=p_room;",
   " IF stage_plan AND successor->>'type'='finale' THEN RETURN public.qwiz_advance_room(p_room,'next')='finished'; END IF;"].join('\n')],
 ["(successor->>'first_question')::int IS DISTINCT FROM r.question_index+1","(successor->>'first_question')::int IS DISTINCT FROM (CASE WHEN stage_plan AND at_opening THEN 0 ELSE r.question_index+1 END)"]
 ],true);
 return [old.slice(0,old.indexOf("ALTER TABLE public.qwiz_fixture_prepared_rooms")),gate,host,start,fromIntro,next,"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeNoiseEdges(),{flag:'wx',mode:0o600});
}
