-- Preserve topic metadata in room snapshots and recover it from questions in legacy rooms.
CREATE OR REPLACE FUNCTION public.qwiz_compile_build(p_build uuid, p_title text DEFAULT NULL::text, p_allow_empty boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid; v_build public.qwiz_builds%rowtype; v_card public.qwiz_build_cards%rowtype;
 v_question public.qwiz_bank%rowtype; v_questions jsonb:='[]'::jsonb; v_timeline jsonb:='[]'::jsonb;
 v_n integer; v_secs integer; v_limit integer;
 v_quiz uuid; v_code text; v_room uuid; v_count integer; v_opts jsonb; v_sol jsonb; v_match_choices jsonb; v_missing jsonb:='[]'::jsonb; v_modes jsonb; v_flags boolean;v_geo_round boolean:=false;v_geography boolean:=false; v_history jsonb; v_local jsonb:='{}'::jsonb; v_task_key text; v_topic_name text;
begin
 v_owner:=(select auth.uid());
 if v_owner is null or not public.org_quiz_is_admin_check() then raise exception 'Недостаточно прав'; end if;
 
 select * into v_build from public.qwiz_builds where id=p_build and owner_id=v_owner;
 if not found then raise exception 'Сборка не найдена'; end if;
 v_history:=public.qwiz_build_task_usage(p_build);
 for v_card in select * from public.qwiz_build_cards where build_id=p_build order by position loop
   v_card.settings:=public.qwiz_effective_card_settings(v_card.card_type,v_card.settings,v_build.common_settings);
   if v_card.card_type in ('round','bonus') and v_card.settings->>'arcade_mode'='russia_map' then v_geography:=true;end if;
   
   -- Unconfigured arcade card must not be scheduled.
   IF v_card.card_type IN ('team_stats','player_stats') THEN
     v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
       'title',v_card.title,
       'reason','Устаревшая отдельная карточка рейтинга. Откройте сборку и сохраните её'));
     CONTINUE;
   END IF;
   IF v_card.card_type IN ('bonus','duel')
      AND COALESCE(v_card.settings->>'arcade_mode','') NOT IN
         ('rocket','blitz','tug','captain','sequence_memory','russia_map') THEN
     v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
       'title',v_card.title,'reason','Укажите механику мини-игры или удалите карточку'));
     CONTINUE;
   END IF;
   IF v_card.settings->>'arcade_mode'='russia_map' THEN
     IF NOT (CASE WHEN jsonb_typeof(v_card.settings->'geo_modes')='array'
      THEN jsonb_array_length(v_card.settings->'geo_modes')>0 ELSE false END) THEN
       v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
         'title',v_card.title,'reason','Выберите хотя бы одну механику карты России'));
       CONTINUE;
     END IF;
     IF EXISTS(
       SELECT 1 FROM jsonb_array_elements_text(v_card.settings->'geo_modes') item
       WHERE item.value NOT IN
       ('locate','identify','capital','flag','silhouette','neighbour','detective','district')
     ) THEN
       RAISE EXCEPTION 'Карточка «%»: недопустимая механика карты России',v_card.title;
     END IF;
   END IF;
   SELECT t.name INTO v_topic_name FROM public.qwiz_topics t WHERE t.id=v_card.topic_id;
   v_timeline:=v_timeline||jsonb_build_array(jsonb_build_object(
    'type',v_card.card_type,'title',CASE WHEN v_card.card_type='round' THEN coalesce(v_topic_name,v_card.title) ELSE v_card.title END,'icon',v_card.icon,'topic_id',v_card.topic_id,'topic_name',v_topic_name,
    'settings',v_card.settings,'first_question',jsonb_array_length(v_questions)));
   if v_card.card_type='round' and coalesce(v_card.settings->>'arcade_mode','') <> 'russia_map' then
     if v_card.topic_id is null then
      v_missing:=v_missing||jsonb_build_array(jsonb_build_object('title',v_card.title,'topic_id',null,'reason','Не выбрана тема'));continue;
     end if;
     v_limit:=greatest(1,least(100,coalesce((v_card.settings->>'count')::integer,5)));
     v_secs:=greatest(10,least(120,coalesce((v_card.settings->>'seconds')::integer,30)));
     v_flags:=exists(select 1 from public.qwiz_topics t where t.id=v_card.topic_id and t.name='Флаги мира');
     v_geo_round:=exists(select 1 from public.qwiz_topics t where t.id=v_card.topic_id and t.name='География России');
     v_modes:='[]'::jsonb;
     if v_flags then
      v_modes:=v_card.settings->'flag_modes';
      if v_modes is null or v_modes='[]'::jsonb then v_missing:=v_missing||jsonb_build_array(jsonb_build_object('title',v_card.title,'reason','Выберите механики флагов'));continue;end if;
      if jsonb_typeof(v_modes)<>'array' then raise exception 'Раунд «%»: неверный список механик',v_card.title;end if;
      if jsonb_array_length(v_modes)>12 or exists(select 1 from jsonb_array_elements_text(v_modes) x where x.value not in ('country','picker','colors','symbols','fragments','errors','similar','assemble','multiple','memory','geo','history')) then
       raise exception 'Раунд «%»: неверный список механик',v_card.title;
      end if;
     elsif v_geo_round then
       v_modes:=v_card.settings->'geo_modes';
       IF jsonb_typeof(v_modes) IS DISTINCT FROM 'array'
          OR jsonb_array_length(v_modes)=0 THEN
         v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
           'title',v_card.title,'reason','Выберите механики географических вопросов: административный центр или федеральный округ'));
         CONTINUE;
       END IF;
       IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(v_modes) item
                 WHERE item.value NOT IN ('capital','district')) THEN
         RAISE EXCEPTION 'Раунд «%»: недопустимые механики обычной географии',v_card.title;
       END IF;
     end if;
     v_count:=0;
     for v_question in
      select * from public.qwiz_round_sample_with_usage(v_owner,v_card.topic_id,v_modes,v_card.settings->>'cinema_mode',v_limit,v_history,v_local)
     loop
       
       v_task_key:=public.qwiz_task_key(v_question.kind,v_question.prompt,v_question.options,v_question.solution);
       v_local:=jsonb_set(v_local,array[v_task_key],to_jsonb(coalesce((v_local->>v_task_key)::int,0)+1),true);
       v_opts:=v_question.options;v_sol:=v_question.solution;v_match_choices:='[]'::jsonb;
       if v_question.kind not in ('order','sequence','match','hotspot') then
         select x->'options',x->'solution' into v_opts,v_sol from
           public.qwiz_shuffle_question_options(v_opts,v_sol) x;
       end if;
       if v_question.kind in ('order','sequence') then
         select coalesce(jsonb_agg(x.val order by case when v_question.solution->>'flag_mode'='assemble' then random() else x.ordinality end desc),'[]'::jsonb)
         into v_opts from jsonb_array_elements(v_question.options) with ordinality as x(val,ordinality);
         v_sol:=v_question.solution||jsonb_build_object('order',coalesce(v_question.solution->'order',v_question.options));
       elsif v_question.kind='match' then
         select coalesce(jsonb_agg(to_jsonb(trim(split_part(x.value,'=',1))) order by x.ordinality),'[]'::jsonb),
          coalesce(jsonb_agg(to_jsonb(trim(split_part(x.value,'=',2))) order by x.ordinality desc),'[]'::jsonb),
          coalesce(jsonb_agg(to_jsonb(trim(split_part(x.value,'=',2))) order by x.ordinality),'[]'::jsonb)
         into v_opts,v_match_choices,v_sol from jsonb_array_elements_text(v_question.options) with ordinality as x(value,ordinality);
         v_sol:=jsonb_build_object('matches',v_sol);
       end if;
       v_questions:=v_questions||jsonb_build_array(jsonb_build_object(
         'task_key',v_task_key,'prompt',v_question.prompt,'options',v_opts,'match_choices',v_match_choices, 'solution',v_sol,
         'correct',case when v_sol ? 'correct' then (v_sol->>'correct')::integer else null end,
         'explanation',v_question.explanation,
         'flag_visual',coalesce(v_question.solution->'flag_visual','null'::jsonb),
         'flag_assembly',v_question.solution->'flag_assembly','flag_memory',v_question.solution->'flag_memory',
         'media_url',coalesce(v_question.solution->>'media_url',''),'illustration_url',coalesce(v_question.solution->>'illustration_url',''),
         'answer_duration',greatest(5,least(30,coalesce((v_card.settings->>'answer_seconds')::int,10))),'duration',greatest(v_secs,coalesce((v_question.solution->'flag_memory'->>'seconds')::int,0)+10),'topic',(select t.name from public.qwiz_topics t where t.id=v_card.topic_id),'round_title',coalesce(v_topic_name,v_card.title),'round_sound',coalesce(v_card.settings->>'sound','fanfare'),'card_type',v_card.card_type,
         'round_index',v_card.position,'kind',v_question.kind));
       
       v_count:=v_count+1;
     end loop;
     if v_count=0 then v_missing:=v_missing||jsonb_build_array(jsonb_build_object('title',v_card.title,'topic_id',v_card.topic_id,'reason',case when v_flags then 'Нет опубликованных вопросов выбранных механик' else 'Нет игровых вопросов' end));end if;
   end if;
 end loop;
 if jsonb_array_length(v_questions)>100 then raise exception 'В сборке не больше 100 игровых вопросов';end if;
 if jsonb_array_length(v_questions)=0 AND NOT v_geography
  AND NOT EXISTS(
    SELECT 1 FROM jsonb_array_elements(v_timeline) c
    WHERE c->>'type' IN ('round','bonus','duel')
      AND c->'settings'->>'arcade_mode' IN ('blitz','captain','tug','sequence_memory','russia_map')
  )
  AND v_missing='[]'::jsonb THEN
  v_missing:=jsonb_build_array(jsonb_build_object('title','Сборка',
    'reason','Добавьте хотя бы одну игровую карточку или раунд вопросов'));
 end if;
 if not p_allow_empty and v_missing<>'[]'::jsonb then raise exception 'Сборка ещё не готова: % — %',v_missing->0->>'title',v_missing->0->>'reason';end if;
 return jsonb_build_object('title',coalesce(nullif(trim(p_title),''),v_build.title),'questions',v_questions,'timeline',v_timeline,'issues',v_missing);
end $function$
;
CREATE OR REPLACE FUNCTION public.qwiz_card_intro_title(p_room uuid,p_card integer)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c jsonb; topic_name text; game text; question_title text;
BEGIN
 SELECT rb.timeline->p_card INTO c FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room;
 game:=coalesce(c->'settings'->>'arcade_mode','');
 IF game='blitz' THEN RETURN 'Русская рулетка'; END IF;
 IF game='captain' THEN RETURN 'Дуэль капитанов'; END IF;
 IF game='tug' THEN RETURN 'Тап-баттл'; END IF;
 IF game='sequence_memory' THEN RETURN 'Секретный код'; END IF;
 IF game='russia_map' THEN RETURN 'География России'; END IF;
 IF game<>'' OR (c IS NOT NULL AND c->>'type' IS DISTINCT FROM 'round') THEN RETURN coalesce(nullif(c->>'title',''),'Следующая карточка'); END IF;
 topic_name:=nullif(btrim(c->>'topic_name'),'');
 IF topic_name IS NULL THEN
  SELECT nullif(btrim(q.value->>'topic'),''),nullif(btrim(q.value->>'round_title'),'') INTO topic_name,question_title
  FROM public.org_next_rooms r JOIN public.org_next_quizzes z ON z.id=r.quiz_id
  CROSS JOIN LATERAL jsonb_array_elements(z.questions) WITH ORDINALITY q(value,ord)
  WHERE r.id=p_room AND coalesce((q.value->>'round_index')::integer,0)=p_card
  AND nullif(btrim(q.value->>'topic'),'') IS NOT NULL
  ORDER BY q.ord LIMIT 1;
 END IF;
 IF topic_name IS NULL AND nullif(c->>'topic_id','') IS NOT NULL THEN
  SELECT t.name INTO topic_name FROM public.qwiz_topics t WHERE t.id=(c->>'topic_id')::uuid;
 END IF;
 IF topic_name IS NOT NULL THEN RETURN topic_name; END IF;
 question_title:=coalesce(question_title,nullif(btrim(c->>'title'),''));
 IF question_title IS NOT NULL AND lower(question_title) NOT IN ('раунд вопросов','новый раунд','раунд','следующий раунд') THEN RETURN question_title; END IF;
 RETURN 'Тематический раунд';
END $$;
CREATE OR REPLACE FUNCTION public.org_next_state(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room public.org_next_rooms%rowtype; v_host boolean; v_player public.org_next_players%rowtype;
 v_q jsonb; v_quiz public.org_next_quizzes%rowtype;
 v_teams jsonb; v_players jsonb; v_answers int;
begin
 if (select auth.uid()) is null then raise exception 'Необходим вход'; end if;
 select * into v_room from public.org_next_rooms where code=upper(trim(p_code));
 if not found then raise exception 'Комната не найдена'; end if;
 v_host:=v_room.owner_id=(select auth.uid()) and public.org_quiz_is_admin_check();
 select * into v_player from public.org_next_players p
 where p.room_id=v_room.id and (p.user_id=(select auth.uid())
 or exists(select 1 from public.qwiz_player_device_access d
    where d.room_id=v_room.id and d.player_id=p.id and d.user_id=(select auth.uid()))) limit 1;
 if not v_host and v_player.id is null then raise exception 'Нет доступа к комнате'; end if;
 perform public.qwiz_tick(v_room.code);
 select * into v_room from public.org_next_rooms where id=v_room.id;
 select * into v_quiz from public.org_next_quizzes where id=v_room.quiz_id;
 if v_room.question_index>=0 then
  v_q:=v_quiz.questions->v_room.question_index;
  if v_room.phase in ('lobby','countdown','intermission') then v_q:=null;
  elsif not v_host and v_room.phase not in ('result','finished') then v_q:=v_q-'correct'-'solution'-'explanation';end if;
 else v_q:=null; end if;
 if not v_host then v_q:=public.qwiz_flag_memory_view(v_q,v_room.phase,v_room.ends_at);end if;

 -- PERF-STATE-ROSTER-READS-20261025: values below are overwritten by
 -- qwiz_team_state; skip duplicate teams and host player queries.
 select count(*) into v_answers from public.org_next_answers where room_id=v_room.id and question_index=v_room.question_index;
 return jsonb_build_object(
 'room_id',v_room.id,'code',v_room.code,'title',v_room.title,'phase',v_room.phase,
 'index',v_room.question_index,'total',jsonb_array_length(v_quiz.questions),
 'server_now',clock_timestamp(),'duration',case when v_room.phase='result' then greatest(5,least(30,coalesce((v_q->>'answer_duration')::int,10))) else coalesce((v_q->>'duration')::int,30) end,
 'public_stats',public.qwiz_screen_metrics(v_room.id,v_room.question_index,
  v_room.phase in ('result','finished') or exists(select 1 from public.qwiz_room_activity x where x.room_id=v_room.id and x.kind='round_stats'),v_room.phase='finished'),
 'round_results',case when v_room.phase='intermission' and exists(select 1 from public.qwiz_room_activity x where x.room_id=v_room.id and x.kind='round_stats')
  then public.qwiz_round_results(v_room.id,(select x.card_position from public.qwiz_room_activity x where x.room_id=v_room.id)) else null end,
 'answer',case when v_room.phase='result' then public.qwiz_answer_display(v_quiz.questions->v_room.question_index) else null end,
 'ends_at',case when v_room.phase='intermission' then
 (select a.entered_at+make_interval(secs=>case when a.kind='card_intro'
 then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10)))
 when a.kind='intro' then 9 when a.kind='round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7)))
 else 5 end)
  from public.qwiz_room_activity a where a.room_id=v_room.id and a.kind in ('card_intro','round_stats','intro'))
 else v_room.ends_at end,'question',v_q,'teams',v_teams,'players',v_players,
 'me',case when v_player.id is null then null else jsonb_build_object('id',v_player.id,'team_id',v_player.team_id) end,
 'host',v_host,'eligible',case when v_player.id is null then true else public.qwiz_answer_eligible(v_room.id,v_player.id,v_room.question_index) end,'activity',case when v_room.phase='countdown' then
 jsonb_build_object('type','round_intro','title',public.qwiz_card_intro_title(v_room.id,coalesce((v_quiz.questions->v_room.question_index->>'round_index')::int,0)),
 'topic_name',nullif(v_quiz.questions->v_room.question_index->>'topic',''),
 'icon',(select rb.timeline->coalesce((v_quiz.questions->v_room.question_index->>'round_index')::int,0)->>'icon' from public.qwiz_room_builds rb where rb.room_id=v_room.id))
 when v_room.phase='finished' then
 (select jsonb_build_object('type','finale','title',rb.timeline->(jsonb_array_length(rb.timeline)-1)->>'title','sound',coalesce(rb.timeline->(jsonb_array_length(rb.timeline)-1)->'settings'->>'sound','fanfare')) from public.qwiz_room_builds rb where rb.room_id=v_room.id)
 else (select jsonb_build_object('type',a.kind,'title',case when a.kind='card_intro' then public.qwiz_card_intro_title(v_room.id,a.card_position) else a.title end,'icon',case when a.kind='card_intro' then a.settings->>'queued_icon' else null end,'settings',a.settings) from public.qwiz_room_activity a where a.room_id=v_room.id) end,
 'answers_count',v_answers,
 'has_answer',case when v_player.id is null then false else exists(select 1 from public.org_next_answers where room_id=v_room.id and player_id=v_player.id and question_index=v_room.question_index) end)||public.qwiz_team_state(v_room.id,v_host,v_player.id);
end $function$
;
