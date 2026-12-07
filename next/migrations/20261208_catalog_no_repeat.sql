-- No-repeat catalog selection: stable task keys, history and serialized lobby starts.
CREATE OR REPLACE FUNCTION public.qwiz_task_key(p_kind text,p_prompt text,p_options jsonb,p_solution jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $fn$
 SELECT md5(jsonb_build_array(p_kind,regexp_replace(trim(p_prompt),'[[:space:]]+',' ','g'),
  CASE WHEN jsonb_typeof(p_options)='array' THEN
   (SELECT coalesce(jsonb_agg(item ORDER BY item),'[]'::jsonb) FROM (
    SELECT jsonb_build_array(o.value,p_solution->'option_labels'->((o.ordinality-1)::int),
      coalesce(p_solution->>'correct'=(o.ordinality-1)::text,false)
       OR coalesce(p_solution->'correct_indices' @> jsonb_build_array(o.ordinality-1),false)) item
    FROM jsonb_array_elements(p_options) WITH ORDINALITY o(value,ordinality)) x)
  ELSE p_options END,
  CASE WHEN p_kind IN ('order','sequence') THEN
    coalesce(p_solution,'{}'::jsonb)||jsonb_build_object('order',coalesce(p_solution->'order',p_options))
  ELSE coalesce(p_solution,'{}'::jsonb)-'correct'-'correct_indices'-'option_labels' END)::text);
$fn$;
CREATE TABLE IF NOT EXISTS public.qwiz_task_history (
 build_id uuid NOT NULL, room_id uuid NOT NULL, question_index integer NOT NULL, task_key text NOT NULL,
 PRIMARY KEY(room_id,question_index)
);
ALTER TABLE public.qwiz_task_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_task_history FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS qwiz_task_history_build_key_idx ON public.qwiz_task_history(build_id,task_key);
-- Preserve history even if a finished room is deleted. Record only questions actually opened.
CREATE OR REPLACE FUNCTION public.qwiz_record_task_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
BEGIN
 INSERT INTO public.qwiz_task_history(build_id,room_id,question_index,task_key)
 SELECT rb.build_id,NEW.room_id,NEW.question_index,
   coalesce(q.value->>'task_key',public.qwiz_task_key(q.value->>'kind',q.value->>'prompt',q.value->'options',q.value->'solution'))
 FROM public.qwiz_room_builds rb JOIN public.org_next_rooms r ON r.id=rb.room_id
 JOIN public.org_next_quizzes z ON z.id=r.quiz_id
 CROSS JOIN LATERAL (SELECT z.questions->NEW.question_index value) q
 WHERE rb.room_id=NEW.room_id AND rb.build_id IS NOT NULL AND q.value IS NOT NULL
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.qwiz_record_task_history() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS qwiz_task_history_insert ON public.qwiz_question_runs;
CREATE TRIGGER qwiz_task_history_insert AFTER INSERT ON public.qwiz_question_runs
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_record_task_history();
INSERT INTO public.qwiz_task_history(build_id,room_id,question_index,task_key)
 SELECT rb.build_id,run.room_id,run.question_index,
  coalesce(q.value->>'task_key',public.qwiz_task_key(q.value->>'kind',q.value->>'prompt',q.value->'options',q.value->'solution'))
 FROM public.qwiz_question_runs run JOIN public.qwiz_room_builds rb ON rb.room_id=run.room_id
 JOIN public.org_next_rooms r ON r.id=rb.room_id JOIN public.org_next_quizzes z ON z.id=r.quiz_id
 CROSS JOIN LATERAL (SELECT z.questions->run.question_index value) q
 WHERE rb.build_id IS NOT NULL AND q.value IS NOT NULL ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION public.qwiz_build_task_usage(p_build uuid,p_exclude_room uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $fn$
 SELECT coalesce(jsonb_object_agg(task_key,uses),'{}'::jsonb) FROM (
  SELECT task_key,count(*) uses FROM (
   SELECT h.task_key FROM public.qwiz_task_history h WHERE h.build_id=p_build
   UNION ALL
   SELECT coalesce(q.value->>'task_key',public.qwiz_task_key(q.value->>'kind',q.value->>'prompt',q.value->'options',q.value->'solution'))
   FROM public.qwiz_room_builds rb JOIN public.org_next_rooms r ON r.id=rb.room_id
   JOIN public.org_next_quizzes z ON z.id=r.quiz_id
   CROSS JOIN LATERAL jsonb_array_elements(z.questions) WITH ORDINALITY q(value,ord)
   WHERE rb.build_id=p_build AND r.phase NOT IN ('lobby','finished') AND r.id IS DISTINCT FROM p_exclude_room
   AND NOT EXISTS(SELECT 1 FROM public.qwiz_task_history h WHERE h.room_id=r.id AND h.question_index=q.ord-1)
  ) all_tasks GROUP BY task_key
 ) totals;
$fn$;
REVOKE ALL ON FUNCTION public.qwiz_build_task_usage(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_round_sample_with_usage(p_owner uuid, p_topic uuid, p_modes jsonb, p_cinema text, p_count integer, p_history jsonb, p_local jsonb)
 RETURNS SETOF qwiz_bank
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  topic_name text;
  ids uuid[];
  sample uuid[];
  modes jsonb:=CASE WHEN jsonb_typeof(p_modes)='array' THEN p_modes ELSE '[]'::jsonb END;
BEGIN
  SELECT t.name INTO topic_name FROM public.qwiz_topics t WHERE t.id=p_topic AND t.owner_id=p_owner;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT array_agg(b.id) INTO ids
  FROM public.qwiz_bank b
  WHERE b.owner_id=p_owner AND b.topic_id=p_topic
    AND b.kind IN ('single','boolean','multi','match','order','sequence','text','number','date','estimate','riddle','puzzle','blitz','flag','portrait','image','audio','video','map','poll','hotspot')
    AND (topic_name<>'География России' OR b.solution->>'geo_mode' IN (SELECT jsonb_array_elements_text(modes)))
    AND (topic_name<>'Флаги мира' OR (
      b.kind IN ('flag','order','multi') AND b.tags @> ARRAY['fw:published']::text[]
      AND b.solution->>'flag_mode' IN (SELECT jsonb_array_elements_text(modes))
      AND public.qwiz_flags_question_valid(b.kind,b.options,b.solution)))
    AND CASE coalesce(p_cinema,'')
      WHEN 'frames' THEN b.kind='single' AND (b.solution->>'cinema_media' IN ('frame','still')
        OR b.solution->>'illustration_url' ~ '/media/cinema/frame-[0-9]{2}\.jpg$')
      WHEN 'clips' THEN b.kind='video' AND b.solution->>'media_url' ~ '^https://rutube\.ru/play/embed/[a-f0-9]{32}\?t='
      ELSE true
    END;
  
 WITH candidates AS MATERIALIZED (
   SELECT b.id,public.qwiz_task_key(b.kind,b.prompt,b.options,b.solution) AS task_key
   FROM public.qwiz_bank b WHERE b.id=ANY(ids)
 ), unique_tasks AS (
   SELECT DISTINCT ON (task_key) id,task_key FROM candidates ORDER BY task_key,id
 ), picked AS (
   SELECT id,coalesce((p_local->>task_key)::int,0) AS local_uses,
    coalesce((p_history->>task_key)::bigint,0)+coalesce((p_local->>task_key)::int,0) AS total_uses,random() AS rnd
   FROM unique_tasks
   ORDER BY local_uses,total_uses,rnd LIMIT least(100,greatest(1,coalesce(p_count,5)))
 )
 SELECT coalesce(array_agg(id ORDER BY local_uses,total_uses,rnd),'{}'::uuid[]) INTO sample FROM picked;

  RETURN QUERY SELECT b.* FROM unnest(sample) WITH ORDINALITY x(id,ord)
    JOIN public.qwiz_bank b ON b.id=x.id AND b.owner_id=p_owner AND b.topic_id=p_topic
    ORDER BY x.ord;
END
$function$;
CREATE OR REPLACE FUNCTION public.qwiz_round_sample(p_owner uuid,p_topic uuid,p_modes jsonb,p_cinema text,p_count integer)
RETURNS SETOF public.qwiz_bank LANGUAGE sql SET search_path TO '' AS $fn$
 SELECT * FROM public.qwiz_round_sample_with_usage(p_owner,p_topic,p_modes,p_cinema,p_count,'{}'::jsonb,'{}'::jsonb);
$fn$;

CREATE OR REPLACE FUNCTION public.qwiz_compile_build(p_build uuid, p_title text DEFAULT NULL::text, p_allow_empty boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid; v_build public.qwiz_builds%rowtype; v_card public.qwiz_build_cards%rowtype;
 v_question public.qwiz_bank%rowtype; v_questions jsonb:='[]'::jsonb; v_timeline jsonb:='[]'::jsonb;
 v_n integer; v_secs integer; v_limit integer;
 v_quiz uuid; v_code text; v_room uuid; v_count integer; v_opts jsonb; v_sol jsonb; v_match_choices jsonb; v_missing jsonb:='[]'::jsonb; v_modes jsonb; v_flags boolean;v_geo_round boolean:=false;v_geography boolean:=false; v_history jsonb; v_local jsonb:='{}'::jsonb; v_task_key text;
begin
 v_owner:=(select auth.uid());
 if v_owner is null or not public.org_quiz_is_admin_check() then raise exception 'Недостаточно прав'; end if;
 
 select * into v_build from public.qwiz_builds where id=p_build and owner_id=v_owner;
 if not found then raise exception 'Сборка не найдена'; end if;
 v_history:=public.qwiz_build_task_usage(p_build);
 for v_card in select * from public.qwiz_build_cards where build_id=p_build order by position loop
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
   v_timeline:=v_timeline||jsonb_build_array(jsonb_build_object(
    'type',v_card.card_type,'title',v_card.title,'icon',v_card.icon,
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
         'answer_duration',greatest(5,least(30,coalesce((v_card.settings->>'answer_seconds')::int,10))),'duration',greatest(v_secs,coalesce((v_question.solution->'flag_memory'->>'seconds')::int,0)+10),'topic',(select t.name from public.qwiz_topics t where t.id=v_card.topic_id),'round_title',v_card.title,'round_sound',coalesce(v_card.settings->>'sound','fanfare'),'card_type',v_card.card_type,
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
end $function$;
CREATE OR REPLACE FUNCTION public.qwiz_check_room_start(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype;q_count integer;v_source_build uuid;v_stored_timeline jsonb;v_current jsonb;
begin
 select * into r from public.org_next_rooms x where x.id=p_room for update;
 if r.id is null or r.owner_id is distinct from (select auth.uid()) or not public.org_quiz_is_admin_check() then raise exception 'Недостаточно прав';end if;
 if r.phase<>'lobby' then return;end if;
 if r.setup_issues<>'[]'::jsonb then perform public.qwiz_refresh_room_content(p_room);select * into r from public.org_next_rooms x where x.id=p_room;end if;
 -- Reject stale compiled room timelines, including removed mechanisms.
 select snapshot.build_id,snapshot.timeline into v_source_build,v_stored_timeline
 from public.qwiz_room_builds snapshot where snapshot.room_id=p_room;
 if v_source_build is not null then
   -- Serialize starts of the same build; active rooms reserve their remaining tasks.
   PERFORM pg_advisory_xact_lock(hashtextextended('qwiz-task-build:'||v_source_build::text,0));
   v_current:=public.qwiz_compile_build(v_source_build,r.title,false);
   if (select jsonb_agg(x.value-'first_question' order by x.ord) from jsonb_array_elements(v_stored_timeline) with ordinality x(value,ord))
      is distinct from (select jsonb_agg(x.value-'first_question' order by x.ord) from jsonb_array_elements(v_current->'timeline') with ordinality x(value,ord)) then
     raise exception 'Сборка изменена после создания комнаты. Подготовьте комнату заново, чтобы исключить старые механики.';
   end if;
   -- Refresh only the lobby; already running and archived quizzes stay immutable.
   UPDATE public.org_next_quizzes SET questions=v_current->'questions' WHERE id=r.quiz_id;
   UPDATE public.qwiz_room_builds SET timeline=v_current->'timeline' WHERE room_id=p_room;
 end if;
 select jsonb_array_length(q.questions) into q_count from public.org_next_quizzes q where q.id=r.quiz_id;
 if (
  coalesce(q_count,0)=0
  AND NOT EXISTS(
    SELECT 1 FROM public.qwiz_room_builds b
    CROSS JOIN LATERAL jsonb_array_elements(b.timeline) card
    WHERE b.room_id=p_room
      AND card->>'type' IN ('round','bonus','duel')
      AND card->'settings'->>'arcade_mode' IN ('russia_map','blitz','captain','tug','sequence_memory')
  )
 ) OR r.setup_issues<>'[]'::jsonb THEN
  RAISE EXCEPTION 'Добавьте игровую карточку или вопросы, затем обновите комнату';
 END IF;
 if exists(select 1 from public.org_next_players p where p.room_id=p_room and p.team_id is null) then raise exception 'Сначала распределите всех участников по командам';end if;
end $function$;
CREATE OR REPLACE FUNCTION public.qwiz_launch_build(p_build uuid, p_title text DEFAULT NULL::text, p_teams integer DEFAULT 4)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 RETURN public.qwiz_prepare_room(p_build,p_title,p_teams);
END $function$;
