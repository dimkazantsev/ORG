-- Candidate: keep final room serialization; move pure answer evaluation before it.
-- Deploy only after independent-session concurrency tests, including phase change and duplicates.
SET LOCAL lock_timeout='3s';
DO $guard$ BEGIN IF md5(pg_get_functiondef('public.qwiz_submit_answer(uuid,jsonb)'::regprocedure)) <> 'a0bfa8a12ebe89c28bca5a193ccbf86b' THEN RAISE EXCEPTION 'Source changed: qwiz_submit_answer'; END IF; END $guard$;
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
 locked_room public.org_next_rooms%rowtype; locked_player public.org_next_players%rowtype; locked_q jsonb; locked_penalty jsonb;
begin
 if (select auth.uid()) is null then raise exception 'Необходим вход';end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or pg_column_size(p_payload)>4096
 then raise exception 'Некорректный формат ответа';end if;
 -- Preflight and answer normalization are outside the exclusive room lock.
 select * into v_room from public.org_next_rooms where id=p_room;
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
 -- Keep the authoritative state check and all mutations atomic. The room
 -- transition writer continues to take this same lock.
 select * into locked_room from public.org_next_rooms where id=p_room for update;
 if not found or locked_room.phase<>'question'
   or locked_room.question_index IS DISTINCT FROM v_room.question_index
   or locked_room.quiz_id IS DISTINCT FROM v_room.quiz_id
   or locked_room.ends_at IS DISTINCT FROM v_room.ends_at
   or locked_room.cinema_mode IS DISTINCT FROM v_room.cinema_mode
   or locked_room.cinema_wait_until IS DISTINCT FROM v_room.cinema_wait_until
   or ((locked_room.ends_at IS NULL AND NOT coalesce(locked_room.cinema_mode='waiting' AND locked_room.cinema_wait_until>clock_timestamp(),false))
       OR locked_room.ends_at<=now() OR public.qwiz_party_paused(p_room))
 then raise exception 'Время ответа завершено';end if;
 select * into locked_player from public.org_next_players p
  where p.room_id=p_room and (p.user_id=(select auth.uid()) or exists(
   select 1 from public.qwiz_player_device_access d where d.room_id=p_room and d.player_id=p.id and d.user_id=(select auth.uid())))
 limit 1;
 if not found or locked_player.id IS DISTINCT FROM v_player.id or locked_player.team_id IS DISTINCT FROM v_player.team_id
 then raise exception 'Состав команды изменился. Повторите ответ';end if;
 if not public.qwiz_answer_eligible(p_room,locked_player.id,locked_room.question_index) then
  raise exception 'Этот раунд вам недоступен';end if;
 select questions->locked_room.question_index into locked_q from public.org_next_quizzes where id=locked_room.quiz_id;
 if locked_q IS DISTINCT FROM q then raise exception 'Вопрос изменился. Повторите ответ';end if;
 locked_penalty:=public.qwiz_penalty_for_question(p_room,locked_player.team_id,locked_room.question_index);
 if locked_penalty IS DISTINCT FROM penalty then raise exception 'Условия ответа изменились. Повторите ответ';end if;
 IF locked_penalty->>'kind'='time_fog' AND locked_room.ends_at IS NOT NULL AND clock_timestamp()>=locked_room.ends_at-make_interval(secs=>(locked_penalty->>'cut_seconds')::double precision) THEN
  RAISE EXCEPTION 'Туман времени: время вашей команды истекло';
 END IF;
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
end $function$;
