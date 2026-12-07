-- Preserve the original ordered solution and compile a new quiz for a replay.
DO $patch$
DECLARE f text; old text;
BEGIN
 FOR f IN SELECT pg_get_functiondef(oid) FROM pg_proc
 WHERE oid IN ('public.qwiz_compile_build(uuid,text,boolean)'::regprocedure,'public.qwiz_launch_build(uuid,text,integer)'::regprocedure)
 LOOP
   old:='v_sol:=v_question.solution||jsonb_build_object(''order'',v_question.options);';
   IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected order compiler'; END IF;
   EXECUTE replace(f,old,'v_sol:=v_question.solution||jsonb_build_object(''order'',coalesce(v_question.solution->''order'',v_question.options));');
 END LOOP;

 f:=pg_get_functiondef('public.qwiz_round_sample(uuid,uuid,jsonb,text,integer)'::regprocedure);
 old:='sample:=public.qwiz_uniform_question_ids(ids,least(100,greatest(1,coalesce(p_count,5))));';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected sampling function'; END IF;
 f:=replace(f,old,$body$
 IF nullif(current_setting('qwiz.replay_build',true),'') IS NOT NULL THEN
   -- Choose the least-used questions in this build, with a random tie-break.
   -- Avoid selecting the same question twice in a newly compiled game
   -- unless the eligible pool has been exhausted.
   WITH history AS (
     SELECT q.value->>'prompt' AS prompt,count(DISTINCT r.id) AS uses
     FROM public.org_next_rooms r
     JOIN public.qwiz_room_builds rb ON rb.room_id=r.id
     JOIN public.org_next_quizzes z ON z.id=r.quiz_id
     CROSS JOIN LATERAL jsonb_array_elements(z.questions) q(value)
     WHERE r.owner_id=p_owner AND r.phase='finished'
       AND rb.build_id::text=current_setting('qwiz.replay_build',true)
     GROUP BY 1
   ), picked AS (
     SELECT b.id,
       CASE WHEN b.id=ANY(coalesce(nullif(current_setting('qwiz.replay_used',true),'')::uuid[],'{}'::uuid[])) THEN 1 ELSE 0 END AS used_now,
       coalesce(h.uses,0) AS uses,random() AS rnd
     FROM public.qwiz_bank b LEFT JOIN history h ON h.prompt=b.prompt
     WHERE b.id=ANY(ids) AND b.owner_id=p_owner AND b.topic_id=p_topic
     ORDER BY used_now,uses,rnd LIMIT least(100,greatest(1,coalesce(p_count,5)))
   )
   SELECT coalesce(array_agg(id ORDER BY used_now,uses,rnd),'{}'::uuid[]) INTO sample FROM picked;
   PERFORM set_config('qwiz.replay_used',
     (coalesce(nullif(current_setting('qwiz.replay_used',true),'')::uuid[],'{}'::uuid[])||sample)::text,true);
 ELSE
   sample:=public.qwiz_uniform_question_ids(ids,least(100,greatest(1,coalesce(p_count,5))));
 END IF;
$body$);
 EXECUTE f;

 f:=pg_get_functiondef('public.qwiz_repeat_finished_room(uuid)'::regprocedure);
 old:='fresh_id uuid; fresh_code text; team_count integer; question_count integer;';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected repeat declaration'; END IF;
 f:=replace(f,old,old||' source_build uuid; compiled jsonb; fresh_quiz uuid; previous_build text; previous_used text;');
 old:=' -- Same finished-room row lock serializes replay requests from two devices.';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected replay implementation'; END IF;
 f:=replace(f,old,$body$
 SELECT b.build_id INTO source_build FROM public.qwiz_room_builds b WHERE b.room_id=p_room;
 IF source_build IS NOT NULL THEN
   -- No reuse of the old quiz ID: changing a new lobby must never change
   -- the archived question order or the archived results.
   previous_build:=coalesce(current_setting('qwiz.replay_build',true),'');
   previous_used:=coalesce(current_setting('qwiz.replay_used',true),'');
   PERFORM set_config('qwiz.replay_build',source_build::text,true);
   PERFORM set_config('qwiz.replay_used','{}',true);
   compiled:=public.qwiz_compile_build(source_build,old_room.title,false);
   PERFORM set_config('qwiz.replay_build',previous_build,true);
   PERFORM set_config('qwiz.replay_used',previous_used,true);
   INSERT INTO public.org_next_quizzes(owner_id,title,questions)
     VALUES(old_room.owner_id,compiled->>'title',compiled->'questions') RETURNING id INTO fresh_quiz;
   fresh_code:=public.org_next_create_room(fresh_quiz,old_room.title,team_count);
   SELECT r.id INTO fresh_id FROM public.org_next_rooms r WHERE r.code=fresh_code AND r.owner_id=old_room.owner_id;
   IF fresh_id IS NULL THEN RAISE EXCEPTION 'Новая игровая комната не создана'; END IF;
   INSERT INTO public.qwiz_room_builds(room_id,build_id,timeline) VALUES(fresh_id,source_build,compiled->'timeline');
   UPDATE public.org_next_rooms SET setup_issues=compiled->'issues' WHERE id=fresh_id;
   UPDATE public.org_next_teams t SET name=old_team.name
     FROM public.org_next_teams old_team
     WHERE t.room_id=fresh_id AND old_team.room_id=p_room AND t.position=old_team.position;
   INSERT INTO public.qwiz_lobby_config(room_id) VALUES(fresh_id) ON CONFLICT DO NOTHING;
   RETURN jsonb_build_object('room_id',fresh_id,'code',fresh_code,'phase','lobby','source_room',old_room.code,
     'total_questions',jsonb_array_length(compiled->'questions'),'teams',team_count,'players',0,'reused',false);
 END IF;
 -- Same finished-room row lock serializes replay requests from two devices.
$body$);
 EXECUTE f;
END $patch$;
