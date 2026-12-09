-- Compare full-roster count against deployed early-exit check in a rollback-only room.
DO $bench$
DECLARE v_owner uuid;v_quiz uuid;v_room uuid;v_team uuid;v_code text:=upper(substr(md5(gen_random_uuid()::text),1,8));
 v_users uuid[];v_players uuid[];v_actor uuid;v_n int;i int;j int;k int;v_eligible int;v_answered int;
 v_old boolean;v_new boolean;v_deadline timestamptz;v_t timestamptz;old_ms numeric:=0;new_ms numeric:=0;
 v_iterations int:=0;v_checks int:=0;v_result jsonb;
 v_q jsonb:='{"kind":"single","prompt":"SQL benchmark","options":["A","B"],"correct":0,"duration":120,"answer_duration":8,"round_index":0}'::jsonb;
BEGIN
 BEGIN
  IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase<>'finished') THEN RAISE EXCEPTION 'Active room: skip fixture'; END IF;
  SELECT owner_id INTO v_owner FROM public.org_next_rooms LIMIT 1;
  SELECT array_agg(user_id ORDER BY user_id) INTO v_users FROM (SELECT DISTINCT user_id FROM public.org_next_players WHERE user_id<>v_owner ORDER BY user_id LIMIT 18) p;
  v_n:=cardinality(v_users);
  IF v_n<6 THEN RAISE EXCEPTION 'Insufficient test actors'; END IF;
  INSERT INTO public.org_next_quizzes(owner_id,title,questions) VALUES(v_owner,'SQL benchmark (rolled back)',jsonb_build_array(v_q)) RETURNING id INTO v_quiz;
  INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title) VALUES(v_quiz,v_owner,v_code,'SQL benchmark (rolled back)') RETURNING id INTO v_room;
  INSERT INTO public.org_next_teams(room_id,position,name) VALUES(v_room,1,'Test team') RETURNING id INTO v_team;
  FOR i IN 1..v_n LOOP
   INSERT INTO public.org_next_players(room_id,user_id,name,team_id) VALUES(v_room,v_users[i],'Test player '||i,v_team);
  END LOOP;
  SELECT array_agg(id ORDER BY id) INTO v_players FROM public.org_next_players WHERE room_id=v_room;
  v_deadline:=clock_timestamp()+interval '120 seconds';
  UPDATE public.org_next_rooms SET phase='question',question_index=0,ends_at=v_deadline WHERE id=v_room;
  FOR i IN 1..v_n LOOP
   INSERT INTO public.org_next_answers(room_id,player_id,question_index,choice,correct,points) VALUES(v_room,v_players[i],0,1,false,0);
   FOR j IN 1..10 LOOP
    -- Alternate order to limit cache warming bias.
    FOR k IN 1..2 LOOP
     v_t:=clock_timestamp();
     IF mod(j+k,2)=0 THEN
       WITH eligible_players AS MATERIALIZED (
        SELECT p.id FROM public.org_next_players p
        WHERE p.room_id=v_room AND p.team_id IS NOT NULL AND public.qwiz_answer_eligible(v_room,p.id,0)
       )
       SELECT count(*)::int,count(*) FILTER(WHERE ans.player_id IS NOT NULL OR
        (v_deadline IS NOT NULL AND penalty.data->>'kind'='time_fog' AND clock_timestamp()>=v_deadline-make_interval(secs=>(penalty.data->>'cut_seconds')::double precision)))::int
       INTO v_eligible,v_answered FROM eligible_players ep
       JOIN public.org_next_players pl ON pl.id=ep.id
       LEFT JOIN LATERAL (SELECT public.qwiz_penalty_for_question(v_room,pl.team_id,0) AS data) penalty ON true
       LEFT JOIN public.org_next_answers ans ON ans.room_id=v_room AND ans.question_index=0 AND ans.player_id=ep.id;
       v_old:=v_eligible>0 AND v_eligible=v_answered;
       IF i<v_n THEN old_ms:=old_ms+extract(epoch from clock_timestamp()-v_t)*1000; END IF;
     ELSE
       v_new:=public.qwiz_stage_everyone_done(v_room);
       IF i<v_n THEN new_ms:=new_ms+extract(epoch from clock_timestamp()-v_t)*1000; END IF;
     END IF;
    END LOOP;
    IF v_old IS DISTINCT FROM v_new OR v_new IS DISTINCT FROM (i=v_n) THEN RAISE EXCEPTION 'Completion mismatch %',i; END IF;
    v_checks:=v_checks+1;
    IF i<v_n THEN v_iterations:=v_iterations+1; END IF;
   END LOOP;
  END LOOP;
  v_result:=jsonb_build_object('players',v_n,'nonfinal_iterations_per_variant',v_iterations,'equivalence_checks',v_checks,'old_total_ms',round(old_ms,3),'new_total_ms',round(new_ms,3),'old_avg_ms',round(old_ms/v_iterations,3),'new_avg_ms',round(new_ms/v_iterations,3));
  RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='ROLLBACK_VERIFIED_BENCH';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN
  IF SQLERRM<>'ROLLBACK_VERIFIED_BENCH' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE code=v_code) THEN RAISE EXCEPTION 'Fixture persisted'; END IF;
 PERFORM set_config('qwiz.perf_result',v_result::text,true);
END $bench$;
SELECT current_setting('qwiz.perf_result',true)::jsonb AS benchmark;
