BEGIN;
DO $qa$
DECLARE owner uuid; player uuid; quiz uuid; room uuid; team uuid; code text; res jsonb; rejected boolean:=false;
BEGIN
 SELECT user_id INTO owner FROM public.platform_admins ORDER BY user_id LIMIT 1;
 SELECT id INTO player FROM auth.users WHERE id<>owner ORDER BY id LIMIT 1;
 IF owner IS NULL OR player IS NULL THEN RAISE EXCEPTION 'No fixture accounts'; END IF;
 PERFORM set_config('request.jwt.claim.sub',owner::text,true);
 INSERT INTO public.org_next_quizzes(owner_id,title,questions) VALUES(owner,'QA cinema early answer','[{"kind":"video","prompt":"QA","options":["A","B"],"correct":0,"duration":30,"media_url":"https://rutube.ru/play/embed/12345678901234567890123456789012?t=10&stopTime=20"}]') RETURNING id INTO quiz;
 code:=upper(substr(encode(extensions.gen_random_bytes(8),'hex'),1,8));
 INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title,phase) VALUES(quiz,owner,code,'QA cinema early answer','lobby') RETURNING id INTO room;
 INSERT INTO public.org_next_teams(room_id,position,name) VALUES(room,1,'QA') RETURNING id INTO team;
 INSERT INTO public.org_next_players(room_id,user_id,name,team_id,joined_at) VALUES(room,player,'QA player',team,clock_timestamp()-interval '1 minute');
 UPDATE public.org_next_rooms SET phase='question',question_index=0,ends_at=clock_timestamp()+interval '30 seconds' WHERE id=room;
 IF NOT EXISTS(SELECT 1 FROM public.org_next_rooms WHERE id=room AND cinema_mode='waiting' AND ends_at IS NULL) THEN RAISE EXCEPTION 'Cinema wait fixture failed'; END IF;
 PERFORM set_config('request.jwt.claim.sub',player::text,true);
 res:=public.qwiz_submit_answer(room,'{"index":0}');
 IF res->>'accepted' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Early answer rejected %',res; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.org_next_rooms WHERE id=room AND phase='question' AND ends_at IS NULL) THEN RAISE EXCEPTION 'Early answer interrupted projector'; END IF;
 BEGIN PERFORM public.qwiz_submit_answer(room,'{"index":1}'); EXCEPTION WHEN OTHERS THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Duplicate accepted'; END IF;
 IF public.qwiz_arcade_duration('{"arcade_seconds":45}','sequence_memory')<>66 OR public.qwiz_arcade_duration('{"arcade_seconds":45}','tug')<>45 THEN RAISE EXCEPTION 'Timing changed unexpectedly'; END IF;
END $qa$;
SELECT 'Early answer accepted; projector remains waiting; duplicate rejected; secret 5+16+45' AS qa;
ROLLBACK;
