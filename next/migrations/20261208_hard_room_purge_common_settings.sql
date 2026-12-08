ALTER TABLE public.qwiz_builds ADD COLUMN IF NOT EXISTS common_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.qwiz_effective_card_settings(p_type text,p_card jsonb,p_common jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE s jsonb:=coalesce(p_card,'{}'::jsonb); g jsonb:=coalesce(p_common->'general','{}'::jsonb); b jsonb:=coalesce(p_common->'bonus','{}'::jsonb); m text:=s->>'arcade_mode'; k text; val jsonb; lo integer; hi integer; playable boolean;
BEGIN
 IF jsonb_typeof(g)<>'object' OR jsonb_typeof(b)<>'object' THEN RAISE EXCEPTION 'Некорректные общие настройки'; END IF;
 playable:=p_type='round' OR m IN ('tug','blitz','captain','sequence_memory','russia_map');
 FOR k,val IN SELECT key,value FROM jsonb_each(g) LOOP
  IF k NOT IN ('count','seconds','answer_seconds','lead_seconds','stats_seconds','sound') THEN RAISE EXCEPTION 'Неизвестная общая настройка: %',k; END IF;
  IF k='sound' THEN
   IF val#>>'{}' NOT IN ('fanfare','synth','funny','victory','sparkle','arcade','mystery','cosmic','retro','triumphant','heartbeat','bells','sprint','sunrise','jazz','suspense','none') THEN RAISE EXCEPTION 'Недопустимый звук'; END IF;
  ELSE
   lo:=CASE k WHEN 'count' THEN 1 WHEN 'seconds' THEN 10 WHEN 'answer_seconds' THEN 5 WHEN 'lead_seconds' THEN 1 ELSE 5 END;
   hi:=CASE k WHEN 'count' THEN 100 WHEN 'seconds' THEN 120 WHEN 'answer_seconds' THEN 30 WHEN 'lead_seconds' THEN 5 ELSE 10 END;
   IF jsonb_typeof(val)<>'number' OR (val#>>'{}')::numeric<>trunc((val#>>'{}')::numeric) OR (val#>>'{}')::numeric NOT BETWEEN lo AND hi THEN RAISE EXCEPTION 'Недопустимая общая настройка: %',k; END IF;
  END IF;
  IF (k IN ('lead_seconds','stats_seconds','sound') AND playable) OR (p_type='round' AND k IN ('seconds','answer_seconds')) OR (p_type='round' AND coalesce(m,'')='' AND k='count') THEN s:=jsonb_set(s,ARRAY[k],val,true); END IF;
 END LOOP;
 IF m='russia_map' AND (g?'seconds' OR g?'answer_seconds') THEN s:=jsonb_set(s,'{geo_seconds}',to_jsonb(coalesce((s->>'geo_count')::int,15)*(coalesce((s->>'seconds')::int,30)+coalesce((s->>'answer_seconds')::int,10))),true); END IF;
 IF m IN ('tug','blitz','captain','sequence_memory','russia_map') THEN
  FOR k,val IN SELECT key,value FROM jsonb_each(b) LOOP
   IF NOT (k='arcade_seconds' OR (m IN ('tug','captain','sequence_memory') AND k IN ('arcade_score_points','bonus_min_points','bonus_lead','bonus_vote_seconds','adaptive_team_size')) OR (m IN ('tug','sequence_memory') AND k='bonus_percent')) THEN CONTINUE; END IF;
   IF k='adaptive_team_size' THEN
    IF jsonb_typeof(val)<>'boolean' THEN RAISE EXCEPTION 'Некорректный учёт размера команд'; END IF;
   ELSIF k='bonus_vote_seconds' AND val='null'::jsonb THEN s:=s-k; CONTINUE;
   ELSE
    lo:=CASE k WHEN 'arcade_seconds' THEN 5 WHEN 'bonus_vote_seconds' THEN 2 WHEN 'bonus_percent' THEN 5 WHEN 'bonus_min_points' THEN 1 ELSE 0 END;
    hi:=CASE WHEN k IN ('arcade_seconds','bonus_vote_seconds') THEN 2147480000 WHEN k='bonus_percent' THEN 100 WHEN m='sequence_memory' AND k IN ('arcade_score_points','bonus_min_points') THEN 10 ELSE 200 END;
    IF jsonb_typeof(val)<>'number' OR (val#>>'{}')::numeric<>trunc((val#>>'{}')::numeric) OR (val#>>'{}')::numeric NOT BETWEEN lo AND hi THEN RAISE EXCEPTION 'Общие бонусы: % не подходит для % (от % до %)',k,m,lo,hi; END IF;
   END IF;
   s:=jsonb_set(s,ARRAY[k],val,true);
  END LOOP;
 END IF;
 RETURN s;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_effective_card_settings(text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_purge_room_history() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 DELETE FROM public.qwiz_task_history WHERE room_id=OLD.id;
 DELETE FROM public.qwiz_secret_template_history WHERE room_id=OLD.id;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_purge_room_history() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS qwiz_purge_room_history ON public.org_next_rooms;
CREATE TRIGGER qwiz_purge_room_history BEFORE DELETE ON public.org_next_rooms FOR EACH ROW EXECUTE FUNCTION public.qwiz_purge_room_history();

CREATE OR REPLACE FUNCTION public.qwiz_remove_room(p_room uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_owner uuid:=(SELECT auth.uid()); v_quiz uuid;
BEGIN
 IF v_owner IS NULL OR NOT public.org_quiz_is_admin_check() THEN RAISE EXCEPTION 'Недостаточно прав'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qwiz-room-owner:'||v_owner::text,0));
 DELETE FROM public.org_next_rooms WHERE id=p_room AND owner_id=v_owner RETURNING quiz_id INTO v_quiz;
 IF NOT FOUND THEN RAISE EXCEPTION 'Комната не найдена или нет прав'; END IF;
 DELETE FROM public.org_next_quizzes q WHERE q.id=v_quiz AND q.owner_id=v_owner AND NOT EXISTS(SELECT 1 FROM public.org_next_rooms r WHERE r.quiz_id=q.id);
 RETURN jsonb_build_object('removed',true,'archived',false);
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_clear_finished_rooms(p_confirm boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_owner uuid:=(SELECT auth.uid()); v_count integer:=0; v_ids uuid[]; v_orphans uuid[]; v_quizzes uuid[];
BEGIN
 IF v_owner IS NULL OR NOT public.org_quiz_is_admin_check() THEN RAISE EXCEPTION 'Недостаточно прав'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qwiz-room-owner:'||v_owner::text,0));
 SELECT coalesce(array_agg(r.id),ARRAY[]::uuid[]),coalesce(array_agg(DISTINCT r.quiz_id),ARRAY[]::uuid[]) INTO v_ids,v_quizzes
 FROM public.org_next_rooms r WHERE r.owner_id=v_owner AND (r.phase='finished' OR EXISTS(SELECT 1 FROM public.qwiz_archived_rooms a WHERE a.room_id=r.id));
 SELECT coalesce(array_agg(DISTINCT h.room_id),ARRAY[]::uuid[]) INTO v_orphans FROM
 (SELECT room_id,build_id FROM public.qwiz_task_history UNION SELECT room_id,build_id FROM public.qwiz_secret_template_history) h
 JOIN public.qwiz_builds b ON b.id=h.build_id AND b.owner_id=v_owner
 WHERE NOT EXISTS(SELECT 1 FROM public.org_next_rooms r WHERE r.id=h.room_id);
 v_count:=cardinality(v_ids)+cardinality(v_orphans);
 IF NOT coalesce(p_confirm,false) THEN RETURN jsonb_build_object('count',v_count,'deleted',false); END IF;
 DELETE FROM public.org_next_rooms r WHERE r.owner_id=v_owner AND r.id=ANY(v_ids);
 DELETE FROM public.qwiz_task_history h USING public.qwiz_builds b WHERE h.build_id=b.id AND b.owner_id=v_owner AND h.room_id=ANY(v_orphans);
 DELETE FROM public.qwiz_secret_template_history h USING public.qwiz_builds b WHERE h.build_id=b.id AND b.owner_id=v_owner AND h.room_id=ANY(v_orphans);
 DELETE FROM public.org_next_quizzes q WHERE q.owner_id=v_owner AND q.id=ANY(v_quizzes) AND NOT EXISTS(SELECT 1 FROM public.org_next_rooms r WHERE r.quiz_id=q.id);
 RETURN jsonb_build_object('count',v_count,'deleted',true);
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_studio(p_action text, p_input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid; v_id uuid; v_build uuid; v_obj jsonb; v_cards jsonb;
v_cards_arr jsonb; v_card jsonb; v_pos integer; v_topic uuid; v_kind text;
begin
 v_user := (select auth.uid());
 if v_user is null or not public.org_quiz_is_admin_check() then raise exception 'Недостаточно прав'; end if;
 if p_action='overview' then
  return jsonb_build_object(
   'topics',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'category',t.category) order by t.category,t.name),'[]'::jsonb) from public.qwiz_topics t where t.owner_id=v_user),
   'builds',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'description',b.description,'updated_at',b.updated_at) order by b.updated_at desc),'[]'::jsonb) from public.qwiz_builds b where b.owner_id=v_user),
   'types',jsonb_build_array('single','boolean','multi','match','order','text','number','image','audio','video','flag','portrait','map','date','estimate','sequence','hotspot','puzzle','riddle','auction','blitz','poll')
  );
 elsif p_action='topic_save' then
  if char_length(trim(coalesce(p_input->>'name',''))) not between 2 and 90 then raise exception 'Укажите название темы'; end if;
  if coalesce(p_input->>'id','')<>'' then
   update public.qwiz_topics set name=trim(p_input->>'name'),category=left(coalesce(p_input->>'category','Общие знания'),80)
   where id=(p_input->>'id')::uuid and owner_id=v_user returning id into v_id;
  else
   insert into public.qwiz_topics(owner_id,name,category)
   values(v_user,trim(p_input->>'name'),left(coalesce(p_input->>'category','Общие знания'),80)) returning id into v_id;
  end if;
  if v_id is null then raise exception 'Тема не найдена'; end if;
  return jsonb_build_object('id',v_id);
 elsif p_action='questions' then
  return jsonb_build_object(
   'total',(select count(*) from public.qwiz_bank q where q.owner_id=v_user
 AND CASE coalesce(p_input->>'cinema_mode','')
   WHEN 'frames' THEN q.kind = 'single' AND
    (q.solution->>'cinema_media' IN ('frame','still')
      OR q.solution->>'illustration_url' ~ '/media/cinema/frame-[0-9]{2}\.jpg$')
   WHEN 'clips' THEN q.kind = 'video' AND
    q.solution->>'media_url' ~ '^https://rutube\.ru/play/embed/[a-f0-9]{32}\?t='
   ELSE true
 END
 and (nullif(p_input->>'topic_id','') is null or q.topic_id=(p_input->>'topic_id')::uuid)
     and (nullif(p_input->>'kind','') is null or (q.kind=p_input->>'kind' or (p_input->>'kind'='flag' and q.solution->>'flag_mode' in ('assemble','multiple'))))
     and (nullif(p_input->>'mode','') is null or q.solution->>'flag_mode'=p_input->>'mode')
     and (nullif(p_input->>'search','') is null or q.prompt ilike '%'||(p_input->>'search')||'%')),
   'items',(select coalesce(jsonb_agg(s.data order by s.ord),'[]'::jsonb) from
      (select jsonb_build_object('id',q.id,'prompt',q.prompt,'topic_id',q.topic_id,'kind',q.kind,'difficulty',q.difficulty,
       'options',q.options,'explanation',q.explanation,'tags',q.tags,
       'solution',q.solution) as data,
       row_number() over(order by
        case when p_input->>'sort'='oldest' then q.created_at end asc nulls last,
        case when p_input->>'sort'='difficulty' then q.difficulty end desc nulls last,
        q.created_at desc) ord
       from public.qwiz_bank q where q.owner_id=v_user
 AND CASE coalesce(p_input->>'cinema_mode','')
   WHEN 'frames' THEN q.kind = 'single' AND
    (q.solution->>'cinema_media' IN ('frame','still')
      OR q.solution->>'illustration_url' ~ '/media/cinema/frame-[0-9]{2}\.jpg$')
   WHEN 'clips' THEN q.kind = 'video' AND
    q.solution->>'media_url' ~ '^https://rutube\.ru/play/embed/[a-f0-9]{32}\?t='
   ELSE true
 END

       and (nullif(p_input->>'topic_id','') is null or q.topic_id=(p_input->>'topic_id')::uuid)
       and (nullif(p_input->>'kind','') is null or (q.kind=p_input->>'kind' or (p_input->>'kind'='flag' and q.solution->>'flag_mode' in ('assemble','multiple'))))
       and (nullif(p_input->>'mode','') is null or q.solution->>'flag_mode'=p_input->>'mode')
       and (nullif(p_input->>'search','') is null or q.prompt ilike '%'||(p_input->>'search')||'%')
       order by ord limit greatest(1,least(100,coalesce((p_input->>'limit')::int,25))) offset greatest(0,least(100000,coalesce((p_input->>'offset')::int,0)))
      )s)
  );
 elsif p_action='question_save' then
  v_kind := coalesce(p_input->>'kind','single');
  if v_kind not in ('single','boolean','multi','match','order','text','number','image','audio','video','flag','portrait','map','date','estimate','sequence','hotspot','puzzle','riddle','auction','blitz','poll') then raise exception 'Неизвестный тип'; end if;
  if char_length(trim(coalesce(p_input->>'prompt',''))) not between 4 and 3000 then raise exception 'Текст вопроса слишком короткий или длинный'; end if;
  if jsonb_typeof(p_input->'options') is distinct from 'array' or jsonb_typeof(p_input->'solution') is distinct from 'object' then raise exception 'Некорректные данные ответа'; end if;
  if v_kind in ('single','boolean','flag','portrait','image') then
   if jsonb_array_length(p_input->'options') not between 2 and 6 or
   jsonb_typeof(p_input->'solution'->'correct') is distinct from 'number'
   or (p_input->'solution'->>'correct')::int not between 0 and jsonb_array_length(p_input->'options')-1 then
    raise exception 'Для этого типа нужны 2–6 вариантов и номер правильного'; end if;
  end if;
  if p_input ? 'topic_id' and nullif(p_input->>'topic_id','') is not null then
   v_topic:=(p_input->>'topic_id')::uuid;
   if not exists(select 1 from public.qwiz_topics where id=v_topic and owner_id=v_user) then raise exception 'Тема недоступна'; end if;
  else v_topic:=null;end if;
  if nullif(p_input->>'id','') is not null then
    update public.qwiz_bank set topic_id=v_topic,kind=v_kind,prompt=trim(p_input->>'prompt'),options=p_input->'options',
     solution=p_input->'solution',difficulty=greatest(1,least(5,coalesce((p_input->>'difficulty')::int,2))),
     explanation=left(coalesce(p_input->>'explanation',''),3000),tags=array_remove(tags,'fw:published')
    where id=(p_input->>'id')::uuid and owner_id=v_user returning id into v_id;
  else
    insert into public.qwiz_bank(owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation)
    values(v_user,v_topic,v_kind,trim(p_input->>'prompt'),p_input->'options',p_input->'solution',
       greatest(1,least(5,coalesce((p_input->>'difficulty')::int,2))),left(coalesce(p_input->>'explanation',''),3000))
    returning id into v_id;
  end if;
  if v_id is null then raise exception 'Вопрос не найден'; end if;
  return jsonb_build_object('id',v_id);
 elsif p_action='flag_publish' then
   v_id:=nullif(p_input->>'id','')::uuid;
   if v_id is null then raise exception 'Укажите вопрос';end if;
   if not exists(select 1 from public.qwiz_bank q
       join public.qwiz_topics t on t.id=q.topic_id
       where q.id=v_id and q.owner_id=v_user and t.owner_id=v_user
       and t.name='Флаги мира' and public.qwiz_flags_question_valid(q.kind,q.options,q.solution)) then
       raise exception 'Вопрос не прошёл проверку формы и правильного ответа';end if;
   update public.qwiz_bank set tags=case when 'fw:published'=any(tags)
      then tags else tags || array['fw:published']::text[] end
   where id=v_id and owner_id=v_user;
   return jsonb_build_object('id',v_id,'published',true);
 elsif p_action='build_delete' then
   if nullif(p_input->>'id','') is null then raise exception 'Укажите сборку';end if;
   v_id:=(p_input->>'id')::uuid;
   delete from public.qwiz_builds where id=v_id and owner_id=v_user returning id into v_build;
   if v_build is null then raise exception 'Сборка не найдена или нет прав';end if;
   -- Existing room snapshots and scores are retained (room_builds.build_id ON DELETE SET NULL).
   return jsonb_build_object('deleted',true,'id',v_id);
 elsif p_action='build_get' then
   v_id:=(p_input->>'id')::uuid;
   if not exists(select 1 from public.qwiz_builds where id=v_id and owner_id=v_user) then raise exception 'Сборка не найдена'; end if;
   return jsonb_build_object('build',(select jsonb_build_object('id',b.id,'title',b.title,'description',b.description,'common_settings',b.common_settings) from public.qwiz_builds b where id=v_id),
    'cards',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'type',c.card_type,'title',c.title,'icon',c.icon,'topic_id',c.topic_id,'settings',c.settings) order by c.position),'[]'::jsonb) from public.qwiz_build_cards c where c.build_id=v_id));
 elsif p_action='build_save' then
   if char_length(trim(coalesce(p_input->>'title',''))) not between 2 and 140 or jsonb_typeof(p_input->'cards') is distinct from 'array' or jsonb_array_length(p_input->'cards') not between 1 and 60 then
    raise exception 'Укажите название и от 1 до 60 карточек'; end if;
   if nullif(p_input->>'id','') is not null then
    update public.qwiz_builds set title=trim(p_input->>'title'),description=left(coalesce(p_input->>'description',''),500),updated_at=now()
    where id=(p_input->>'id')::uuid and owner_id=v_user returning id into v_id;
    if v_id is null then raise exception 'Сборка не найдена'; end if;
    delete from public.qwiz_build_cards where build_id=v_id;
   else
    insert into public.qwiz_builds(owner_id,title,description) values(v_user,trim(p_input->>'title'),left(coalesce(p_input->>'description',''),500)) returning id into v_id;
   end if;
   IF p_input ? 'common_settings' THEN
    IF jsonb_typeof(p_input->'common_settings') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверные общие настройки'; END IF;
    UPDATE public.qwiz_builds SET common_settings=p_input->'common_settings' WHERE id=v_id AND owner_id=v_user;
   END IF;
   IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_input->'cards') c
    WHERE c->'settings'->>'arcade_mode'='rocket'
   ) THEN RAISE EXCEPTION 'Дино-забег удалён из доступных игровых механик'; END IF;
   v_pos:=0;
   for v_card in select value from jsonb_array_elements(p_input->'cards') loop
    if coalesce(v_card->>'type','') not in ('round','intro','break','team_stats','player_stats','bonus','duel','finale') then raise exception 'Неверный тип карточки'; end if;
    if jsonb_typeof(v_card->'settings') is distinct from 'object' then raise exception 'Неверные настройки карточки'; end if;
    v_topic:=nullif(v_card->>'topic_id','')::uuid;
    if v_topic is not null and not exists(select 1 from public.qwiz_topics where id=v_topic and owner_id=v_user) then raise exception 'Чужая тема';end if;
    insert into public.qwiz_build_cards(build_id,position,card_type,title,icon,topic_id,settings)
    values(v_id,v_pos,v_card->>'type',left(coalesce(nullif(v_card->>'title',''),'Раунд'),120),
      left(coalesce(v_card->>'icon','layers'),40),v_topic,public.qwiz_effective_card_settings(v_card->>'type',v_card->'settings',(SELECT common_settings FROM public.qwiz_builds WHERE id=v_id)));
    v_pos:=v_pos+1;
   end loop;
   if (select card_type from public.qwiz_build_cards where build_id=v_id order by position desc limit 1)<>'finale' then
      raise exception 'Последней карточкой должен быть финал'; end if;
   return jsonb_build_object('id',v_id,'cards',v_pos);
 else raise exception 'Неизвестная команда студии'; end if;
end $function$;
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
