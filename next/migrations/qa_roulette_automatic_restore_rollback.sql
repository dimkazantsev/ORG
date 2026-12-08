BEGIN;
DO $qa$
DECLARE owner uuid; quiz uuid; room uuid; team uuid; code text; rev text; snap jsonb; rr public.qwiz_roulette_rounds%rowtype; rejected boolean:=false;
BEGIN
 SELECT user_id INTO owner FROM public.platform_admins ORDER BY user_id LIMIT 1;
 IF owner IS NULL THEN RAISE EXCEPTION 'No admin fixture owner'; END IF;
 PERFORM set_config('request.jwt.claim.sub',owner::text,true);
 INSERT INTO public.org_next_quizzes(owner_id,title,questions) VALUES(owner,'QA rollback roulette start','[{"round_index":2,"kind":"single","prompt":"QA","options":["A","B"],"correct":0}]') RETURNING id INTO quiz;
 code:=upper(substr(encode(extensions.gen_random_bytes(8),'hex'),1,8));
 INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title,phase) VALUES(quiz,owner,code,'QA rollback roulette start','intermission') RETURNING id INTO room;
 INSERT INTO public.org_next_teams(room_id,position,name) VALUES(room,1,'QA') RETURNING id INTO team;
 INSERT INTO public.qwiz_room_builds(room_id,timeline) VALUES(room,'[{"type":"break","title":"Break","settings":{}},{"type":"bonus","title":"Русская рулетка","settings":{"arcade_mode":"blitz","arcade_seconds":30}},{"type":"round","first_question":0,"settings":{}}]');
 INSERT INTO public.org_next_players(room_id,user_id,name,team_id,joined_at) SELECT room,id,'QA player',team,clock_timestamp()-interval '1 minute' FROM auth.users WHERE id<>owner ORDER BY id LIMIT 40;
 INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings,entered_at) VALUES(room,0,'Break','break','{}',clock_timestamp());
 PERFORM public.qwiz_advance_room(room,'next');
 rr:=public.qwiz_roulette_ensure(room);
 IF rr.room_id IS NULL OR rr.started_at<clock_timestamp()-interval '5 seconds' OR rr.betting_ends_at-rr.started_at<>interval '40 seconds' THEN RAISE EXCEPTION 'Automatic launch did not start full rules and betting timer'; END IF;
 snap:=public.qwiz_party_arcade(code);
 IF snap#>>'{roulette,stage}' IS DISTINCT FROM 'intro' THEN RAISE EXCEPTION 'Rules stage missing'; END IF;
 IF public.qwiz_tick(code) THEN RAISE EXCEPTION 'Rules advanced early'; END IF;
END $qa$;
SELECT 'Automatic launch, ten-second rules and no premature tick passed' AS qa;
ROLLBACK;
