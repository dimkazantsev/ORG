CREATE OR REPLACE FUNCTION public.qwiz_penalty_for_question(p_room uuid, p_team uuid, p_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE qs jsonb; q jsonb; b record; n integer; elapsed integer; cut numeric; pair jsonb;
BEGIN
 IF p_team IS NULL OR p_index<0 THEN RETURN NULL; END IF;
 SELECT z.questions INTO qs FROM public.org_next_rooms r JOIN public.org_next_quizzes z ON z.id=r.quiz_id WHERE r.id=p_room;
 q:=qs->p_index;
 IF q IS NULL THEN RETURN NULL; END IF;
 FOR b IN SELECT * FROM public.qwiz_round_boosts WHERE room_id=p_room AND team_id=p_team
  AND choice IN ('time_fog','blind_zone') AND applied_at IS NOT NULL AND first_question<=p_index
  ORDER BY card_position DESC LOOP
  IF b.choice='blind_zone' THEN
   IF coalesce(q->>'kind','single') NOT IN ('single','boolean','flag','portrait','image','audio','video','map','poll','multi') OR jsonb_typeof(q->'options') IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
   n:=jsonb_array_length(q->'options'); IF n<2 THEN CONTINUE; END IF;
   SELECT count(*) INTO elapsed FROM generate_series(b.first_question,p_index) i
   WHERE coalesce(qs->i->>'kind','single') IN ('single','boolean','flag','portrait','image','audio','video','map','poll','multi')
    AND CASE WHEN jsonb_typeof(qs->i->'options')='array' THEN jsonb_array_length(qs->i->'options')>=2 ELSE false END;
   IF elapsed>3 THEN CONTINUE; END IF;
   SELECT jsonb_agg(idx ORDER BY idx) INTO pair FROM (SELECT i AS idx FROM generate_series(0,n-1) i
    ORDER BY md5(b.penalty_seed::text||':'||p_index||':'||i),i LIMIT 2) choices;
   RETURN jsonb_build_object('kind','blind_zone','allowed_indices',pair,'remaining',4-elapsed);
  ELSE
   elapsed:=p_index-b.first_question+1;
   IF elapsed>3 THEN CONTINUE; END IF;
   cut:=greatest(0,coalesce((q->>'duration')::numeric,30)-coalesce((q->'flag_memory'->>'seconds')::numeric,0))*0.25;
   RETURN jsonb_build_object('kind','time_fog','cut_seconds',cut,'remaining',4-elapsed);
  END IF;
 END LOOP;
 RETURN NULL;
END $function$
;
CREATE OR REPLACE FUNCTION public.qwiz_submit_answer(p_room uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room public.org_next_rooms%rowtype;v_player public.org_next_players%rowtype;
 q jsonb; sol jsonb; kind text; v_correct boolean:=false; v_points integer:=0; a_id uuid;
 v_index integer; v_idx jsonb; expected text[]; supplied text[]; v_ans text; target numeric; actual numeric;
 xp numeric; yp numeric; penalty jsonb;
begin
 if (select auth.uid()) is null then raise exception 'Необходим вход';end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or pg_column_size(p_payload)>4096
 then raise exception 'Некорректный формат ответа';end if;
 select * into v_room from public.org_next_rooms where id=p_room for update;
 if not found or v_room.phase<>'question' or ((v_room.ends_at IS NULL AND NOT coalesce(v_room.cinema_mode='waiting' AND v_room.cinema_wait_until>clock_timestamp(),false)) OR v_room.ends_at<=now() OR public.qwiz_party_paused(p_room)) then raise exception 'Время ответа завершено';end if;
 select * into v_player from public.org_next_players p
  where p.room_id=p_room and (p.user_id=(select auth.uid()) or exists(
   select 1 from public.qwiz_player_device_access d where d.room_id=p_room and d.player_id=p.id and d.user_id=(select auth.uid())))
 limit 1;
 if not found then raise exception 'Участник не найден';end if;
 if not public.qwiz_answer_eligible(p_room,v_player.id,v_room.question_index) then
  raise exception 'Этот раунд вам недоступен';end if;
 select questions->v_room.question_index into q from public.org_next_quizzes where id=v_room.quiz_id;
 if q->'flag_memory'->>'seconds' is not null and clock_timestamp()<v_room.ends_at-make_interval(secs=>(q->>'duration')::int-(q->'flag_memory'->>'seconds')::int) then raise exception 'Сначала запомните флаг. Ответ откроется после скрытия';end if;
 if q is null then raise exception 'Вопрос отсутствует';end if;
 penalty:=public.qwiz_penalty_for_question(p_room,v_player.team_id,v_room.question_index);
 IF penalty->>'kind'='time_fog' AND v_room.ends_at IS NOT NULL AND clock_timestamp()>=v_room.ends_at-make_interval(secs=>(penalty->>'cut_seconds')::double precision) THEN
  RAISE EXCEPTION 'Туман времени: время вашей команды истекло';
 END IF;
 kind:=coalesce(q->>'kind','single');
 sol:=coalesce(q->'solution',jsonb_build_object('correct',q->'correct'));
 if kind in ('single','boolean','flag','portrait','image','audio','video','map','poll') then
  if jsonb_typeof(p_payload->'index')<>'number' then raise exception 'Выберите вариант ответа';end if;
  v_index:=(p_payload->>'index')::int;
  if v_index not between 0 and jsonb_array_length(q->'options')-1 then raise exception 'Неверный вариант';end if;
  IF penalty->>'kind'='blind_zone' AND NOT (penalty->'allowed_indices' @> jsonb_build_array(v_index)) THEN RAISE EXCEPTION 'Слепая зона: вариант заморожен'; END IF;
  if kind<>'poll' then v_correct:=v_index=(q->>'correct')::int;end if;
 elsif kind='multi' then
  if jsonb_typeof(p_payload->'indices')<>'array' or jsonb_array_length(p_payload->'indices')>6
    or jsonb_array_length(p_payload->'indices')<1 then raise exception 'Выберите правильные варианты';end if;
  if exists(select 1 from jsonb_array_elements(p_payload->'indices') x
      where jsonb_typeof(x.value)<>'number' or (x.value#>>'{}')::integer not between 0 and jsonb_array_length(q->'options')-1)
   then raise exception 'Некорректные варианты';end if;
  IF penalty->>'kind'='blind_zone' AND NOT (penalty->'allowed_indices' @> (p_payload->'indices')) THEN RAISE EXCEPTION 'Слепая зона: вариант заморожен'; END IF;
  select array_agg((x.value#>>'{}')::text order by (x.value#>>'{}')::int) into supplied from
   (select distinct value from jsonb_array_elements(p_payload->'indices'))x;
  select array_agg((x.value#>>'{}')::text order by (x.value#>>'{}')::int) into expected from
   (select distinct value from jsonb_array_elements(sol->'correct_indices'))x;
  v_correct:=supplied=expected;
 elsif kind in ('order','sequence','match') then
  if jsonb_typeof(p_payload->'items')<>'array' or jsonb_array_length(p_payload->'items')<>jsonb_array_length(q->'options')
  then raise exception 'Заполните все позиции';end if;
  if kind='match' then
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into supplied from jsonb_array_elements(p_payload->'items') with ordinality x(value,ordinality);
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into expected from jsonb_array_elements(sol->'matches') with ordinality x(value,ordinality);
  else
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into supplied from jsonb_array_elements(p_payload->'items') with ordinality x(value,ordinality);
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into expected from jsonb_array_elements(sol->'order') with ordinality x(value,ordinality);
  end if;

  IF jsonb_typeof(q->'flag_assembly')='object' AND kind IN ('order','sequence') THEN
    SELECT array_agg(lower(btrim(coalesce(q->'flag_assembly'->'colors'->>(x.value#>>'{}'),x.value#>>'{}'))) ORDER BY x.ordinality)
    INTO supplied FROM jsonb_array_elements(p_payload->'items') WITH ORDINALITY x(value,ordinality);
    SELECT array_agg(lower(btrim(coalesce(q->'flag_assembly'->'colors'->>(x.value#>>'{}'),x.value#>>'{}'))) ORDER BY x.ordinality)
    INTO expected FROM jsonb_array_elements(sol->'order') WITH ORDINALITY x(value,ordinality);
  END IF;
  v_correct:=coalesce(supplied=expected,false);
 elsif kind in ('text','riddle','puzzle','blitz','date') then

  v_ans:=public.qwiz_normalize_answer(left(p_payload->>'text',200));
  if v_ans='' then raise exception 'Введите ответ';end if;
  v_correct:=v_ans=public.qwiz_normalize_answer(sol->>'answer');
  if not v_correct and jsonb_typeof(sol->'alternatives')='array' then
   v_correct:=exists(select 1 from jsonb_array_elements_text(sol->'alternatives') x
    where public.qwiz_normalize_answer(x.value)=v_ans);
  end if;
 elsif kind in ('number','estimate') then
  if coalesce(p_payload->>'text','') !~ '^-?[0-9]+([.,][0-9]+)?$' then raise exception 'Введите число';end if;
  actual:=replace(p_payload->>'text',',','.')::numeric;
  target:=replace(sol->>'answer',',','.')::numeric;
  v_correct:=abs(actual-target)<=greatest(0,least(1000000,coalesce(nullif(sol->>'tolerance','')::numeric,0)));
 elsif kind='hotspot' then
  if jsonb_typeof(p_payload->'x')<>'number' or jsonb_typeof(p_payload->'y')<>'number' then raise exception 'Нажмите на изображение';end if;
  xp:=(p_payload->>'x')::numeric;yp:=(p_payload->>'y')::numeric;
  if xp not between 0 and 100 or yp not between 0 and 100 then raise exception 'Неверные координаты';end if;
  v_correct:=(xp-(sol->>'x')::numeric)^2+(yp-(sol->>'y')::numeric)^2 <= ((sol->>'radius')::numeric)^2;
 else raise exception 'Тип пока не поддерживает игровые ответы';end if;
 v_points:=case when v_correct then 10 else 0 end;
 insert into public.org_next_answers(room_id,player_id,question_index,choice,correct,points)
 values(p_room,v_player.id,v_room.question_index,
   case when kind in ('single','boolean','flag','portrait','image','audio','video','map','poll') then v_index else 0 end,
   v_correct,v_points)
 on conflict(room_id,player_id,question_index) do nothing returning id into a_id;
 if a_id is null then raise exception 'Ответ уже принят';end if;
 insert into public.qwiz_answer_details(answer_id,response) values(a_id,p_payload);
 if v_points>0 then update public.org_next_teams set score=score+v_points where id=v_player.team_id and room_id=p_room;end if;
 -- The room lock serializes final responses; scoring is committed before revealing.
 if v_room.ends_at IS NOT NULL AND public.qwiz_stage_everyone_done(p_room) then
   perform public.qwiz_advance_room(p_room,'reveal');
 end if;
 return jsonb_build_object('accepted',true);
end $function$
;
