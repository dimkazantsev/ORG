-- Exclude repeated tasks in random Secret Code and per-player map runs.
CREATE TABLE IF NOT EXISTS public.qwiz_secret_template_history (
 build_id uuid, room_id uuid NOT NULL, card_position integer NOT NULL, template_no integer NOT NULL,
 PRIMARY KEY(room_id,card_position)
);
ALTER TABLE public.qwiz_secret_template_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_secret_template_history FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS qwiz_secret_template_history_build_idx ON public.qwiz_secret_template_history(build_id,template_no);
INSERT INTO public.qwiz_secret_template_history(build_id,room_id,card_position,template_no)
 SELECT rb.build_id,s.room_id,s.card_position,s.template_no FROM public.qwiz_secret_code_sessions s
 LEFT JOIN public.qwiz_room_builds rb ON rb.room_id=s.room_id ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.qwiz_secret_code_ensure(p_room uuid, p_position integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a public.qwiz_room_activity%rowtype; r public.qwiz_arcade_runs%rowtype;
 c public.qwiz_secret_code_catalog%rowtype; selected integer; answer jsonb:='[]'::jsonb;
 n integer; index_ integer; label text; picked jsonb;
 symbols jsonb; palette jsonb; source_build uuid;
BEGIN
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room AND card_position=p_position;
 IF a.room_id IS NULL OR a.settings->>'arcade_mode'<>'sequence_memory' THEN RETURN;END IF;
 SELECT * INTO r FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=p_position;
 IF r.room_id IS NULL THEN RETURN;END IF;
 IF EXISTS(SELECT 1 FROM public.qwiz_secret_code_sessions WHERE room_id=p_room AND card_position=p_position) THEN RETURN; END IF;
 SELECT build_id INTO source_build FROM public.qwiz_room_builds WHERE room_id=p_room;
 PERFORM pg_advisory_xact_lock(hashtextextended('qwiz-secret:'||coalesce(source_build,p_room)::text,0));
 IF EXISTS(SELECT 1 FROM public.qwiz_secret_code_sessions WHERE room_id=p_room AND card_position=p_position) THEN RETURN; END IF;
 IF (a.settings->>'secret_challenge') ~ '^([1-9]|[12][0-9]|30)$' THEN
   selected:=(a.settings->>'secret_challenge')::int;
 ELSE
   SELECT sc.n INTO selected FROM public.qwiz_secret_code_catalog sc
   LEFT JOIN (
     SELECT h.template_no,count(*) AS uses FROM public.qwiz_secret_template_history h
     WHERE (source_build IS NOT NULL AND h.build_id=source_build)
        OR (source_build IS NULL AND h.room_id=p_room)
     GROUP BY h.template_no
   ) history ON history.template_no=sc.n
   ORDER BY coalesce(history.uses,0),random() LIMIT 1;
 END IF;
 SELECT sc.* INTO c FROM public.qwiz_secret_code_catalog AS sc WHERE sc.n=selected;
 IF c.n IS NULL THEN RAISE EXCEPTION 'Задания Секретного кода не установлены'; END IF;
 palette:=c.palette;
 FOR n IN 1..c.length LOOP
  index_:=((('x'||substr(md5(gen_random_uuid()::text),1,8))::bit(32)::bigint
    % jsonb_array_length(palette))::int);
  answer:=answer||jsonb_build_array(palette->index_);
 END LOOP;
 INSERT INTO public.qwiz_secret_code_sessions(room_id,card_position,template_no,code,choices)
 VALUES(p_room,p_position,c.n,answer,palette) ON CONFLICT DO NOTHING;
 INSERT INTO public.qwiz_secret_template_history(build_id,room_id,card_position,template_no)
 SELECT source_build,s.room_id,s.card_position,s.template_no FROM public.qwiz_secret_code_sessions s
 WHERE s.room_id=p_room AND s.card_position=p_position ON CONFLICT DO NOTHING;
END $function$;
CREATE OR REPLACE FUNCTION public.qwiz_geo_play(p_room uuid, p_answer text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype;a public.qwiz_room_activity%rowtype;
p public.org_next_players%rowtype; run public.qwiz_geo_runs%rowtype;
ids text[]; all_ids text[]; opts text[]; n int;i int; previous_tasks jsonb;
modes jsonb;v_mode text;v_id text;v_answer text;v_neighbor text;v_options jsonb;v_tasks jsonb:='[]'::jsonb;
v_region public.qwiz_geo_regions%rowtype;v_task jsonb;v_hit boolean;v_award int:=0;
v_count int;v_sec int;v_per_question int;v_expired int;v_open boolean;v_remaining int;v_paused boolean;v_timed_out boolean:=false;
begin
 perform public.qwiz_roulette_assert_active(p_room);
 if (select auth.uid()) is null then raise exception 'Требуется вход';end if;
 if p_answer is not null then
   select * into r from public.org_next_rooms where id=p_room for update;
 else
   select * into r from public.org_next_rooms where id=p_room;
 end if;
 if not found then raise exception 'Комната не найдена';end if;
 select * into p from public.org_next_players x where x.room_id=p_room and x.team_id is not null
  and (x.user_id=(select auth.uid()) or exists(
   select 1 from public.qwiz_player_device_access d where d.room_id=p_room
    and d.player_id=x.id and d.user_id=(select auth.uid()))) limit 1;
 if not found then raise exception 'Сначала вступите в команду';end if;
 select * into a from public.qwiz_room_activity where room_id=p_room;
 if r.phase<>'intermission' or not found or a.settings->>'arcade_mode'<>'russia_map' then
   return jsonb_build_object('active',false);end if;
 if p.joined_at>a.entered_at then
   return jsonb_build_object('active',false,'eligible',false);
 end if;
 -- The map uses the same explicit round caps as ordinary questions.
 if not public.qwiz_geo_player_eligible(p_room,p.id,a.card_position,a.entered_at,a.settings) then
   return jsonb_build_object('active',false,'eligible',false);
 end if;
 v_sec:=public.qwiz_geo_total_seconds(a.settings);
 v_paused:=public.qwiz_party_paused(p_room);
 v_remaining:=greatest(0,coalesce((select ceil(x.remaining_ms/1000.0)::int from public.qwiz_room_pauses x where x.room_id=p_room),ceil(extract(epoch from a.entered_at+make_interval(secs=>v_sec)-clock_timestamp()))::int));
 v_open:=v_remaining>0;
 select * into run from public.qwiz_geo_runs x
 where x.room_id=p_room and x.player_id=p.id and x.card_position=a.card_position for update;
 if not found then
   PERFORM pg_advisory_xact_lock(hashtextextended('qwiz-geo:'||p_room::text||':'||p.id::text,0));
   select * into run from public.qwiz_geo_runs x where x.room_id=p_room and x.player_id=p.id and x.card_position=a.card_position for update;
 end if;
 if not found then
   n:=greatest(1,least(89,coalesce((a.settings->>'geo_count')::int,15)));
   -- Map modes must be selected explicitly; never run all modes by default.
   modes:=a.settings->'geo_modes';
   if jsonb_typeof(modes) is distinct from 'array' or jsonb_array_length(modes)=0 then
    raise exception 'Для карты России выберите механики и пересоздайте игровую комнату.';
   end if;
   if exists(select 1 from jsonb_array_elements_text(modes) selected(mode)
     where selected.mode not in ('locate','identify','capital','flag','silhouette','neighbour','detective','district')) then
    raise exception 'Недопустимая механика карты России. Пересохраните сборку.';
   end if;
   -- Prefer a region not yet assigned; never repeat a mechanic/region pair while an unseen eligible pair exists.
   SELECT coalesce(jsonb_agg(t.value),'[]'::jsonb) INTO previous_tasks
   FROM public.qwiz_geo_runs old_run CROSS JOIN LATERAL jsonb_array_elements(old_run.tasks) t(value)
   WHERE old_run.room_id=p_room AND old_run.player_id=p.id AND old_run.card_position<>a.card_position;
   for i in 1..n loop
    v_mode:=modes->>((i-1)%jsonb_array_length(modes));
    SELECT candidate.* INTO v_region FROM public.qwiz_geo_regions candidate
    LEFT JOIN LATERAL (
      SELECT count(*) total_uses,count(*) FILTER(WHERE x.value->>'mode'=v_mode) mode_uses
      FROM jsonb_array_elements(previous_tasks||v_tasks) x(value)
      WHERE x.value->>'region'=candidate.id
    ) h ON true
    WHERE (v_mode<>'neighbour' OR cardinality(candidate.neighbors)>0)
      AND (v_mode<>'flag' OR candidate.flag IS NOT NULL)
    ORDER BY (h.total_uses>0),h.mode_uses,h.total_uses,
      md5(candidate.id||':'||p.id::text||':'||p_room::text||':'||a.card_position::text||':'||i::text)
    LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Нет доступных заданий механики %',v_mode; END IF;
    v_id:=v_region.id;
    v_answer:=case when v_mode='neighbour'
       then v_region.neighbors[1+mod(i+length(p.id::text),cardinality(v_region.neighbors))]
       else v_id end;
    if v_mode='district' then
     select array_agg(z.id order by md5(z.id||':'||p.id::text||':'||i::text)) into all_ids
     from (select distinct on (fd) id,fd from public.qwiz_geo_regions
      where fd<>v_region.fd order by fd,id) z;
    elsif v_mode='capital' then
     select array_agg(z.id order by md5(z.id||':'||p.id::text||':'||i::text)) into all_ids
     from (select distinct on (capital) id,capital from public.qwiz_geo_regions
      where capital<>v_region.capital order by capital,id) z;
    elsif v_mode='neighbour' then
     select array_agg(z.id order by md5(z.id||':'||p.id::text||':'||i::text)) into all_ids
       from public.qwiz_geo_regions z where z.id<>v_answer and not(z.id=any(v_region.neighbors));
    else
     select array_agg(z.id order by md5(z.id||':'||p.id::text||':'||i::text)) into all_ids
       from public.qwiz_geo_regions z where z.id<>v_answer;
    end if;
    opts:=array[v_answer,all_ids[1],all_ids[2],all_ids[3]];
    select jsonb_agg(jsonb_build_object('id',x.id,'text',
      case when v_mode='capital' then z.capital when v_mode='district' then z.fd else z.name end)
      order by random())
      into v_options from unnest(opts) x(id) join public.qwiz_geo_regions z on z.id=x.id;
    -- Options for textual answers use opaque one-time tokens. SVG map answers retain region IDs.
    if v_mode<>'locate' then
      with tokens as (
       select x.v->>'id' original,md5(random()::text||clock_timestamp()::text||x.ordinality::text) token,
       x.v->>'text' label,x.ordinality ord
       from jsonb_array_elements(v_options) with ordinality x(v,ordinality)
      )
      select jsonb_agg(jsonb_build_object('id',token,'text',label) order by ord),
       max(token) filter(where original=v_answer) into v_options,v_answer from tokens;
    end if;
    v_tasks:=v_tasks||jsonb_build_array(jsonb_build_object(
      'mode',v_mode,'region',v_id,'answer',v_answer,
      'name',v_region.name,'capital',v_region.capital,
      'district',v_region.fd,'region_type',v_region.kind,
      'flag',v_region.flag,'options',v_options));
   end loop;
   insert into public.qwiz_geo_runs(room_id,player_id,card_position,tasks)
     values(p_room,p.id,a.card_position,v_tasks) returning * into run;
 end if;
 -- Check configured selections for existing runs, too.
 modes:=a.settings->'geo_modes';
 if jsonb_typeof(modes) is distinct from 'array' or jsonb_array_length(modes)=0 then
   raise exception 'Для карты России выберите механики и пересоздайте комнату.';
 end if;
 if exists(select 1 from jsonb_array_elements(run.tasks) as old_task(value)
   where not (modes ? (old_task.value->>'mode'))) then
   raise exception 'В комнате сохранены задания невыбранных механик. Создайте новую комнату из исправленной сборки.';
 end if;
 v_count:=jsonb_array_length(run.tasks);
 -- Each question expires independently, including unanswered map selections.
 -- updated_at marks the start of the current question and is moved after each accepted answer.
 v_per_question:=public.qwiz_geo_question_seconds(a.settings);
 IF NOT v_paused AND v_open AND run.current_index<v_count THEN
   v_expired:=least(v_count-run.current_index, greatest(0,floor(
     extract(epoch FROM (clock_timestamp()-run.updated_at)) / v_per_question
   )::int));
   IF v_expired>0 THEN
      v_task:=run.tasks->run.current_index;
      v_timed_out:=true;
      UPDATE public.qwiz_geo_runs x
       SET current_index=x.current_index+v_expired,updated_at=clock_timestamp()
       WHERE x.room_id=p_room AND x.player_id=p.id AND x.card_position=a.card_position
       RETURNING * INTO run;
      -- A submission from an expired displayed question cannot answer the next question.
      p_answer:=NULL;
   END IF;
 END IF;
 v_remaining:=greatest(0,least(v_remaining,
    v_per_question-greatest(0,ceil(extract(epoch FROM (clock_timestamp()-run.updated_at)))::int)));
 v_open:=v_open AND run.current_index<v_count;
 if p_answer is not null and v_open and not v_paused and run.current_index<v_count then
   v_task:=run.tasks->run.current_index;v_hit:=p_answer=v_task->>'answer';
   v_award:=case when v_hit then 10 else 0 end;
   update public.qwiz_geo_runs x set current_index=x.current_index+1,
    score=x.score+v_award,correct_count=x.correct_count+case when v_hit then 1 else 0 end,
    updated_at=clock_timestamp()
    where x.room_id=p_room and x.player_id=p.id and x.card_position=a.card_position returning * into run;
   if v_award>0 then
     update public.org_next_teams t set score=t.score+v_award where t.id=p.team_id and t.room_id=p_room;
   end if;
 end if;
 if p_answer is not null and run.current_index>=v_count and public.qwiz_stage_everyone_done(p_room) then
   perform public.qwiz_tick(r.code);
 end if;
 return jsonb_build_object(
 'active',true,'open',v_open,'paused',v_paused,'remaining',v_remaining,'index',run.current_index,
 'total',v_count,'question_seconds',v_per_question,'answer_seconds',greatest(1,least(30,coalesce((a.settings->>'answer_seconds')::int,8))),'score',run.score,'correct',run.correct_count,'finished',run.current_index>=v_count,
 'last_correct',case when p_answer is not null then v_hit when v_timed_out then false else null end,
 'timed_out',v_timed_out,
 'last_award',v_award,
 'last_answer',case when (p_answer is not null or v_timed_out) and v_task is not null then
 jsonb_build_object(
  'correct',v_hit,
  'correct_text',case when v_task->>'mode'='locate' then
     (select name from public.qwiz_geo_regions where id=v_task->>'answer')
    else (select choice->>'text' from jsonb_array_elements(v_task->'options') choice
          where choice->>'id'=v_task->>'answer' limit 1) end,
  'correct_region_id',case when v_task->>'mode'='locate' then v_task->>'answer' else null end,
  'selected_region_id',case when v_task->>'mode'='locate' then p_answer else null end
 ) else null end,
 'question',case when v_open and run.current_index<v_count
 then case run.tasks->run.current_index->>'mode'
 when 'locate' then (run.tasks->run.current_index)-'answer'-'region'-'capital'-'district'-'region_type'-'flag'-'options'
 when 'identify' then (run.tasks->run.current_index)-'answer'-'name'-'capital'-'district'-'region_type'-'flag'
 when 'silhouette' then (run.tasks->run.current_index)-'answer'-'name'-'capital'-'district'-'region_type'-'flag'
 when 'flag' then (run.tasks->run.current_index)-'answer'-'name'-'region'-'capital'-'district'-'region_type'
 when 'detective' then (run.tasks->run.current_index)-'answer'-'name'-'region'-'flag'
 else (run.tasks->run.current_index)-'answer'-'region'-'capital'-'district'-'region_type'-'flag'
 end else null end);
end $function$;
CREATE OR REPLACE FUNCTION public.qwiz_arcade_ensure(p_room uuid)
 RETURNS qwiz_arcade_runs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.qwiz_room_activity%rowtype; r public.org_next_rooms%rowtype; item public.qwiz_arcade_runs%rowtype; qid uuid; md text;
begin
 select * into a from public.qwiz_room_activity where room_id=p_room;
 if not found then return null;end if;
 md:=a.settings->>'arcade_mode';
 if md is null or md not in ('rocket','blitz','tug','captain','sequence_memory') then return null;end if;
 select * into item from public.qwiz_arcade_runs where room_id=p_room and card_position=a.card_position;
 if found then if item.mode='sequence_memory' then perform public.qwiz_secret_code_ensure(p_room,item.card_position);end if;return item;end if;
 select * into r from public.org_next_rooms where id=p_room;
 if md='blitz' then
   perform public.qwiz_roulette_ensure(p_room);
   select * into item from public.qwiz_arcade_runs where room_id=p_room and card_position=a.card_position;
   if found then return item;end if;
   -- Legacy non-roulette blitz: avoid tasks already scheduled or used in this room.
   WITH used AS MATERIALIZED (
     SELECT coalesce(q.value->>'task_key',public.qwiz_task_key(q.value->>'kind',q.value->>'prompt',q.value->'options',q.value->'solution')) k
     FROM public.org_next_quizzes z CROSS JOIN LATERAL jsonb_array_elements(z.questions) q(value) WHERE z.id=r.quiz_id
     UNION ALL
     SELECT public.qwiz_task_key(previous.kind,previous.prompt,previous.options,previous.solution)
     FROM public.qwiz_arcade_runs ar JOIN public.qwiz_bank previous ON previous.id=ar.question_id WHERE ar.room_id=p_room
   ), counts AS (SELECT k,count(*) uses FROM used GROUP BY k)
   select b.id into qid from public.qwiz_bank b
   LEFT JOIN counts h ON h.k=public.qwiz_task_key(b.kind,b.prompt,b.options,b.solution)
   where b.owner_id=r.owner_id and b.kind='flag'
   and b.tags @> array['fw:published']::text[] and jsonb_array_length(b.options)=4
   and public.qwiz_flags_question_valid(b.kind,b.options,b.solution)
   order by coalesce(h.uses,0),random() limit 1;
 end if;
 insert into public.qwiz_arcade_runs(room_id,card_position,mode,started_at,question_id)
 values(p_room,a.card_position,md,a.entered_at,qid)
 on conflict(room_id,card_position) do nothing;
 update public.qwiz_arcade_runs ar set option_order=(select jsonb_agg((i-1) order by random()) from generate_series(1,4) i) where ar.room_id=p_room and ar.card_position=a.card_position and ar.mode='blitz' and ar.option_order is null;
 select * into item from public.qwiz_arcade_runs where room_id=p_room and card_position=a.card_position;
 if item.mode='sequence_memory' then perform public.qwiz_secret_code_ensure(p_room,item.card_position);end if;
 return item;
end $function$;
