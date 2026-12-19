-- Run only against the disposable schema, inside a rolled-back transaction.
-- pg_stat_xact_user_functions proves the rank query was executed on the full
-- path and not on frame reads (rather than merely omitted from the JSON).
SET LOCAL track_functions='all';
DO $contract$
DECLARE host uuid:=gen_random_uuid(); member uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 build uuid:=gen_random_uuid(); quiz uuid:=gen_random_uuid(); room uuid:=gen_random_uuid();
 team uuid:=gen_random_uuid(); player uuid:=gen_random_uuid(); code text:=upper(left(replace(room::text,'-',''),8));
 cfg jsonb:='{"mode":"sequence_memory","card":1,"challenge":1,"duration_seconds":66}'; full_row jsonb; frame jsonb;
 rank_calls bigint; before bigint; relation oid:='public.qwiz_fixture_secret_teams(uuid,integer)'::regprocedure;
BEGIN
 INSERT INTO auth.users VALUES(host),(member);
 INSERT INTO auth.sessions VALUES(sid,member,NULL);
 INSERT INTO public.qwiz_builds VALUES(build);
 INSERT INTO public.org_next_quizzes(id,owner_id,title) VALUES(quiz,host,'frame contract');
 INSERT INTO public.org_next_rooms(id,quiz_id,owner_id,code,title,phase,question_index)
   VALUES(room,quiz,host,code,'frame contract','intermission',0);
 INSERT INTO public.qwiz_room_builds(room_id,build_id) VALUES(room,build);
 INSERT INTO public.org_next_teams(id,room_id,position,name) VALUES(team,room,1,'test');
 INSERT INTO public.org_next_players(id,room_id,user_id,team_id,name) VALUES(player,room,member,team,'player');
 INSERT INTO public.qwiz_fixture_prepared_rooms VALUES(room,cfg);
 INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings) VALUES(room,1,'secret','card_intro',
 '{"queued_kind":"bonus","queued_settings":{"arcade_mode":"sequence_memory","secret_challenge":1,"arcade_seconds":45}}');
 IF NOT public.qwiz_fixture_captain_open(room,true)
    OR NOT public.qwiz_fixture_secret_store(room,1,'["red","blue","blue","green"]'::jsonb)
 THEN RAISE EXCEPTION 'Cannot prepare secret frame fixture'; END IF;
 before:=coalesce((SELECT calls FROM pg_stat_xact_user_functions WHERE funcid=relation),0);
 full_row:=public.qwiz_fixture_captain_read(code,member,sid,3999999999,false);
 rank_calls:=coalesce((SELECT calls FROM pg_stat_xact_user_functions WHERE funcid=relation),0);
 IF rank_calls<=before OR jsonb_array_length(full_row->'teams') IS DISTINCT FROM 1 THEN
   RAISE EXCEPTION 'Full arcade view did not calculate rankings'; END IF;
 frame:=public.qwiz_fixture_captain_read(code,member,sid,3999999999,true);
 IF frame ?| array['teams','awards','ballot','mine','board'] OR
   ((frame->'secret') - ARRAY['elapsed_ms','server_now']) IS DISTINCT FROM ((full_row->'secret') - ARRAY['elapsed_ms','server_now'])
   OR frame->'settlement_due' IS DISTINCT FROM full_row->'settlement_due'
   OR frame->'vote_due' IS DISTINCT FROM full_row->'vote_due'
 THEN RAISE EXCEPTION 'Light frame differs from full snapshot'; END IF;
 IF public.qwiz_fixture_secret_save(room,1,player,team,'["red","blue","blue","green"]',4,10) IS NOT TRUE THEN
   RAISE EXCEPTION 'Cannot prepare synthetic member answer'; END IF;
 frame:=public.qwiz_fixture_captain_read(code,NULL,NULL,NULL,true);
 IF frame#>>'{secret,my_points}' IS NOT NULL OR frame#>>'{secret,my_exact}' IS NOT NULL
 THEN RAISE EXCEPTION 'Anonymous frame contains a personal score'; END IF;
 IF public.qwiz_fixture_captain_read(code,member,gen_random_uuid(),3999999999,true)->>'error' IS DISTINCT FROM 'session'
 THEN RAISE EXCEPTION 'Wrong member session was accepted'; END IF;
 IF coalesce((SELECT calls FROM pg_stat_xact_user_functions WHERE funcid=relation),0)<>rank_calls
 THEN RAISE EXCEPTION 'Frame endpoint computed rankings'; END IF;
 -- A late in-flight frame read after the ordinary/final transition is
 -- an authorized empty read; an invalid room or a bad session is not.
 UPDATE public.org_next_rooms SET phase='finished' WHERE id=room;
 IF public.qwiz_fixture_captain_read(code,member,sid,3999999999,true) IS DISTINCT FROM '{}'::jsonb
    OR public.qwiz_fixture_captain_read(code,member,gen_random_uuid(),3999999999,true)->>'error' IS DISTINCT FROM 'session'
    OR public.qwiz_fixture_captain_read('NO_ROOM!',NULL,NULL,NULL,true)->>'error' IS DISTINCT FROM 'denied'
 THEN RAISE EXCEPTION 'Stale current-round read mixed up no session, no room and no active card'; END IF;
END $contract$;
