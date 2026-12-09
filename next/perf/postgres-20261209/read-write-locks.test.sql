-- Transactional regression fixture: no data persists; no existing room is edited.
DO $test$
DECLARE v_owner uuid; v_quiz uuid; v_room uuid; v_code text:=upper(substr(md5(gen_random_uuid()::text),1,8));
 v_teams uuid[]; v_users uuid[]; v_actor uuid; v_snapshot jsonb; v_answer jsonb; i int;j int;
 v_q jsonb:=jsonb_build_object('kind','single','prompt','SQL regression','options',jsonb_build_array('A','B'),'correct',0,'duration',30,'answer_duration',8,'round_index',0);
BEGIN
 BEGIN
  IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase<>'finished') THEN RAISE EXCEPTION 'Active room: skip fixture'; END IF;
  SELECT owner_id INTO v_owner FROM public.org_next_rooms LIMIT 1;
  SELECT array_agg(user_id ORDER BY user_id) INTO v_users FROM (SELECT DISTINCT user_id FROM public.org_next_players WHERE user_id<>v_owner ORDER BY user_id LIMIT 6) p;
  IF cardinality(v_users) IS DISTINCT FROM 6 THEN RAISE EXCEPTION 'Not enough test actors'; END IF;
  INSERT INTO public.org_next_quizzes(owner_id,title,questions)
    SELECT v_owner,'SQL regression (rolled back)',jsonb_agg(v_q) FROM generate_series(1,13) RETURNING id INTO v_quiz;
  INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title) VALUES(v_quiz,v_owner,v_code,'SQL regression (rolled back)') RETURNING id INTO v_room;
  WITH ins AS (INSERT INTO public.org_next_teams(room_id,position,name) VALUES(v_room,1,'Test 1'),(v_room,2,'Test 2') RETURNING id,position)
   SELECT array_agg(id ORDER BY position) INTO v_teams FROM ins;
  FOR i IN 1..6 LOOP
   INSERT INTO public.org_next_players(room_id,user_id,name,team_id) VALUES(v_room,v_users[i],'Test player '||i,v_teams[1+mod(i,2)]);
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',v_users[1]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_users[1],'role','authenticated')::text,true);
  UPDATE public.org_next_rooms SET phase='countdown',question_index=0,ends_at=clock_timestamp()-interval '1 second' WHERE id=v_room;
  IF public.qwiz_party_state_read(v_code)->>'phase'<>'countdown' THEN RAISE EXCEPTION 'Player read changed phase'; END IF;
  IF public.qwiz_party_projection_read(v_code)->>'phase'<>'countdown' THEN RAISE EXCEPTION 'Projector read changed phase'; END IF;
  IF (SELECT phase FROM public.org_next_rooms WHERE id=v_room)<>'countdown' THEN RAISE EXCEPTION 'Read changed DB phase'; END IF;
  IF public.qwiz_party_state_read(v_code)#>>'{_transition,action}'<>'tick' OR public.qwiz_party_projection_read(v_code)#>>'{_transition,action}'<>'tick' THEN RAISE EXCEPTION 'Expired countdown hint missing'; END IF;
  IF NOT public.qwiz_tick(v_code) THEN RAISE EXCEPTION 'Explicit tick failed'; END IF;
  v_snapshot:=public.qwiz_party_state_read(v_code);
  IF v_snapshot#>>'{_transition,action}'<>'none' THEN RAISE EXCEPTION 'Unexpected tick during active question'; END IF;
  IF v_snapshot->>'phase'<>'question' OR v_snapshot->'question' ? 'correct' OR v_snapshot->'question' ? 'solution' THEN RAISE EXCEPTION 'Question snapshot/redaction invalid'; END IF;
  IF (public.qwiz_party_projection_read(v_code)->'question') ? 'correct' THEN RAISE EXCEPTION 'Public solution leaked'; END IF;
  FOR j IN 0..12 LOOP
   IF public.qwiz_stage_everyone_done(v_room) THEN RAISE EXCEPTION 'Empty question completed'; END IF;
   FOR i IN 1..6 LOOP
    PERFORM set_config('request.jwt.claim.sub',v_users[i]::text,true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_users[i],'role','authenticated')::text,true);
    v_answer:=public.qwiz_submit_answer(v_room,'{"index":0}'::jsonb);
    IF v_answer->>'accepted'<>'true' THEN RAISE EXCEPTION 'Answer not accepted'; END IF;
    IF i<6 AND (SELECT phase FROM public.org_next_rooms WHERE id=v_room)<>'question' THEN RAISE EXCEPTION 'Premature reveal'; END IF;
    IF i=1 THEN
     BEGIN
      PERFORM public.qwiz_submit_answer(v_room,'{"index":0}'::jsonb);
      RAISE EXCEPTION USING ERRCODE='ZX002',MESSAGE='Duplicate accepted';
     EXCEPTION WHEN SQLSTATE 'P0001' THEN
      IF SQLERRM<>'Ответ уже принят' THEN RAISE; END IF;
     END;
    END IF;
   END LOOP;
   IF (SELECT phase FROM public.org_next_rooms WHERE id=v_room)<>'result' THEN RAISE EXCEPTION 'Last answer did not reveal'; END IF;
   IF (SELECT count(*) FROM public.org_next_answers WHERE room_id=v_room AND question_index=j)<>6 THEN RAISE EXCEPTION 'Answer count mismatch'; END IF;
   IF j<12 THEN PERFORM public.qwiz_advance_room(v_room,'next'); END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.org_next_answers WHERE room_id=v_room)<>78 THEN RAISE EXCEPTION 'Total answers mismatch'; END IF;
  IF (SELECT count(*) FROM public.org_next_teams WHERE room_id=v_room AND score=390)<>2 THEN RAISE EXCEPTION 'Team score mismatch'; END IF;
  IF (SELECT count(*) FROM public.qwiz_arcade_achievements WHERE room_id=v_room AND card_position=-1 AND code IN ('knowledge_3','knowledge_7','knowledge_12'))<>6 THEN RAISE EXCEPTION 'Milestone count mismatch'; END IF;
  IF (SELECT count(*) FROM public.qwiz_arcade_wallets WHERE room_id=v_room AND credits=45)<>2 THEN RAISE EXCEPTION 'Wallet credits mismatch'; END IF;
  RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='ROLLBACK_VERIFIED_FIXTURE';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN
  IF SQLERRM<>'ROLLBACK_VERIFIED_FIXTURE' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE code=v_code) THEN RAISE EXCEPTION 'Fixture persisted'; END IF;
END $test$;
SELECT 'PASS: 6 actors, 13 questions, 78 accepted answers, 13 duplicate rejections, 13 early completions, 6 milestones, 2 wallets, no read-triggered phase, no leaked solution, rollback' AS verification;
