-- Run after migration in a transaction; rollback every QA row.
BEGIN;

DO $qa$
DECLARE owner uuid; quiz uuid; room uuid; team uuid; code text; rr public.qwiz_roulette_rounds%rowtype; member record; idx integer:=0; advanced boolean; snap jsonb; n integer; loser uuid;
BEGIN
 SELECT id INTO owner FROM auth.users ORDER BY created_at LIMIT 1;
 INSERT INTO public.org_next_quizzes(owner_id,title,questions) VALUES(owner,'QA rollback roulette','[{"round_index":2,"kind":"single","prompt":"QA","options":["A","B"],"correct":0},{"round_index":2,"kind":"single","prompt":"QA2","options":["A","B"],"correct":0},{"round_index":3,"kind":"single","prompt":"QA3","options":["A","B"],"correct":0}]') RETURNING id INTO quiz;
 code:=upper(substr(encode(extensions.gen_random_bytes(8),'hex'),1,8));
 INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title,phase) VALUES(quiz,owner,code,'QA rollback roulette','intermission') RETURNING id INTO room;
 INSERT INTO public.org_next_teams(room_id,position,name) VALUES(room,1,'QA test team') RETURNING id INTO team;
 INSERT INTO public.qwiz_room_builds(room_id,timeline) VALUES(room,'[{"type":"bonus","settings":{"arcade_mode":"blitz","arcade_seconds":30}},{"type":"break"},{"type":"round","first_question":0,"settings":{}},{"type":"round","first_question":2,"settings":{}}]');
 INSERT INTO public.org_next_players(room_id,user_id,name,team_id,joined_at) SELECT room,id,'QA player',team,clock_timestamp()-interval '1 minute' FROM auth.users ORDER BY id LIMIT 40;
 INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings,entered_at) VALUES(room,0,'Русская рулетка','bonus','{"arcade_mode":"blitz","arcade_seconds":30}',clock_timestamp());
 rr:=public.qwiz_roulette_ensure(room);
 IF cardinality(rr.blocked_slots) NOT BETWEEN 1 AND 7 OR (SELECT count(DISTINCT s) FROM unnest(rr.blocked_slots) s)<>cardinality(rr.blocked_slots) THEN RAISE EXCEPTION 'random draw failed';END IF;
 snap:=public.qwiz_party_arcade(code);
 IF snap#>>'{roulette,stage}'<>'intro' OR snap#>>'{roulette,blocked_slots}' IS NOT NULL THEN RAISE EXCEPTION 'intro visibility failed';END IF;
 IF public.qwiz_tick(code) THEN RAISE EXCEPTION 'premature advance';END IF;
 UPDATE public.qwiz_roulette_rounds SET started_at=clock_timestamp()-interval '11 seconds',betting_ends_at=clock_timestamp()+interval '30 seconds',result_ends_at=clock_timestamp()+interval '36 seconds',blocked_slots=ARRAY[1,3,5] WHERE room_id=room AND card_position=0;
 FOR member IN SELECT id,user_id FROM public.org_next_players WHERE room_id=room ORDER BY id LOOP
  idx:=idx+1;
  PERFORM set_config('request.jwt.claim.sub',member.user_id::text,true);
  snap:=public.qwiz_roulette_pick(room,0,1+((idx-1)%8));
  IF NOT coalesce((snap->>'ok')::boolean,false) THEN RAISE EXCEPTION 'pick failed';END IF;
  IF idx=39 THEN
   snap:=public.qwiz_party_arcade(code);
   IF snap#>>'{roulette,stage}' IS DISTINCT FROM 'betting' OR snap#>>'{roulette,blocked_slots}' IS NOT NULL OR (snap#>>'{roulette,accepted}')::int<>39 THEN RAISE EXCEPTION 'betting snapshot failed before last pick';END IF;
  END IF;
 END LOOP;
 IF idx<>40 THEN RAISE EXCEPTION 'roster failed';END IF;
 -- The existing early-completion migration ends betting as soon as every eligible player has answered.
 snap:=public.qwiz_party_arcade(code);
 IF (snap#>>'{roulette,accepted}')::int<>40 THEN RAISE EXCEPTION 'not all picks accepted';END IF;
 IF snap#>>'{roulette,stage}'<>'result' OR (snap#>>'{roulette,eliminated}')::int<>15 OR (snap#>>'{roulette,survived}')::int<>25 THEN RAISE EXCEPTION 'resolution failed: %',snap;END IF;
 SELECT count(*) INTO n FROM public.qwiz_roulette_picks WHERE room_id=room AND skip_card=2;
 IF n<>15 THEN RAISE EXCEPTION 'skip count %',n;END IF;
 SELECT player_id INTO loser FROM public.qwiz_roulette_picks WHERE room_id=room AND skip_card=2 LIMIT 1;
 IF public.qwiz_answer_eligible(room,loser,0) OR public.qwiz_answer_eligible(room,loser,1) OR NOT public.qwiz_answer_eligible(room,loser,2) THEN RAISE EXCEPTION 'exactly one playable round failed';END IF;
 IF public.qwiz_tick(code) THEN RAISE EXCEPTION 'result advanced before deadline';END IF;
 UPDATE public.qwiz_roulette_rounds SET result_ends_at=clock_timestamp()-interval '1 second' WHERE room_id=room AND card_position=0;
 advanced:=public.qwiz_tick(code);
 IF NOT advanced THEN RAISE EXCEPTION 'tick returned false: %', (SELECT row_to_json(a) FROM public.qwiz_room_activity a WHERE a.room_id=room);END IF;
 IF NOT EXISTS(SELECT 1 FROM public.qwiz_room_activity WHERE room_id=room AND kind='round_stats') THEN RAISE EXCEPTION 'advance activity mismatch: %',(SELECT row_to_json(a) FROM public.qwiz_room_activity a WHERE a.room_id=room);END IF;
 snap:=public.qwiz_round_results(room,0);
 IF snap->>'mode'<>'roulette' OR (snap#>>'{teams,0,score}')::int<>25 OR jsonb_array_length(snap->'players')<>40 THEN RAISE EXCEPTION 'round statistics failed: %',snap;END IF;
 IF has_table_privilege('authenticated','public.qwiz_roulette_rounds','SELECT') OR has_function_privilege('authenticated','public.qwiz_roulette_ensure(uuid)','EXECUTE') THEN RAISE EXCEPTION 'private state exposed';END IF;
END $qa$;
SELECT '40 server submissions, early completion, 15 skipped, 25 survived, visibility, deadlines, eligibility, transition, ACL all passed' AS qa;

ROLLBACK;
