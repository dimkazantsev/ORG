-- QWIZ-PARTY: atomic early completion of finite-answer stages.
-- Keep timed tap competitions, existing score formulas, results and rule windows.
CREATE OR REPLACE FUNCTION public.qwiz_geo_player_eligible(p_room uuid,p_player uuid,p_card integer,p_started timestamptz,p_settings jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $fn$
 SELECT EXISTS(
  SELECT 1 FROM public.org_next_players p JOIN public.org_next_teams t ON t.id=p.team_id AND t.room_id=p_room
  WHERE p.room_id=p_room AND p.id=p_player AND p.joined_at<=p_started
    AND NOT public.qwiz_roulette_skipped(p_room,p.id,p_card)
    AND (nullif(p_settings->>'team_cap','') IS NULL OR t.position<=(p_settings->>'team_cap')::int)
    AND (nullif(p_settings->>'player_cap','') IS NULL OR (SELECT count(*) FROM public.org_next_players other
       WHERE other.room_id=p_room AND (other.joined_at,other.id)<=(p.joined_at,p.id))<=(p_settings->>'player_cap')::int)
 );
$fn$;
REVOKE ALL ON FUNCTION public.qwiz_geo_player_eligible(uuid,uuid,integer,timestamptz,jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.org_next_answer(p_room uuid, p_choice integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room public.org_next_rooms%rowtype; v_player public.org_next_players%rowtype;
 v_question jsonb; v_correct boolean; v_points integer; v_ans uuid;
begin
 if (select auth.uid()) is null then raise exception 'Необходим вход'; end if;
 select * into v_room from public.org_next_rooms where id=p_room for update;
 if not found or v_room.phase!='question' or (v_room.ends_at IS NULL OR v_room.ends_at<=now() OR public.qwiz_party_paused(p_room))
 then raise exception 'Время ответа закончилось'; end if;
 select * into v_player from public.org_next_players p
 where p.room_id=p_room and (p.user_id=(select auth.uid())
 or exists(select 1 from public.qwiz_player_device_access d
    where d.room_id=p_room and d.player_id=p.id and d.user_id=(select auth.uid()))) limit 1;
 if not found then raise exception 'Игрок не найден'; end if;
 if not public.qwiz_answer_eligible(p_room,v_player.id,v_room.question_index) then raise exception 'Этот раунд не назначен вашей команде или участнику'; end if;
 select questions->v_room.question_index into v_question from public.org_next_quizzes where id=v_room.quiz_id;
 if v_question->'flag_memory'->>'seconds' is not null and clock_timestamp()<v_room.ends_at-make_interval(secs=>(v_question->>'duration')::int-(v_question->'flag_memory'->>'seconds')::int) then raise exception 'Сначала запомните флаг. Ответ откроется после скрытия';end if;
 if coalesce(v_question->>'kind','single') not in ('single','boolean','flag','portrait','image')
 then raise exception 'Используйте обработчик сложного вопроса';end if;
 if p_choice is null or p_choice<0 or p_choice>=jsonb_array_length(v_question->'options') then raise exception 'Неверный вариант'; end if;
 v_correct:=p_choice=(v_question->>'correct')::integer;
 v_points:=case when v_correct then 10 else 0 end;
 insert into public.org_next_answers(room_id,player_id,question_index,choice,correct,points)
 values(p_room,v_player.id,v_room.question_index,p_choice,v_correct,v_points)
 on conflict(room_id,player_id,question_index) do nothing returning id into v_ans;
 if v_ans is null then raise exception 'Ответ уже принят'; end if;
 if v_points>0 then update public.org_next_teams set score=score+v_points where id=v_player.team_id and room_id=p_room; end if;
 -- The room lock serializes final responses; scoring is committed before revealing.
 if public.qwiz_stage_everyone_done(p_room) then
   perform public.qwiz_advance_room(p_room,'reveal');
 end if;
 return jsonb_build_object('accepted',true);
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_arcade_extras(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype; me public.org_next_players%rowtype;
 record_row record; board public.qwiz_arcade_memory_players%rowtype;
 runner public.qwiz_arcade_runner_players%rowtype;
 result jsonb:='{}'::jsonb; scoreboard jsonb:='[]'::jsonb; tiles jsonb:='[]'::jsonb;
 sec int; now_at timestamptz:=clock_timestamp();
 BEGIN
 IF p_code !~ '^[A-F0-9]{8}$' THEN RETURN result;END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
 IF NOT FOUND OR r.phase<>'intermission' THEN RETURN result;END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=r.id;
 IF NOT FOUND OR a.settings->>'arcade_mode' NOT IN ('captain','rocket') THEN RETURN result;END IF;
 v:=public.qwiz_arcade_ensure(r.id);
 IF v.room_id IS NULL OR v.card_position<>a.card_position THEN RETURN result;END IF;
 sec:=public.qwiz_arcade_duration(a.settings,v.mode);
 -- A room-card is initialized only once. Selection is random across ALL team members.
 IF v.mode='rocket' THEN
   INSERT INTO public.qwiz_arcade_runner_players(room_id,card_position,team_id,player_id)
   SELECT r.id,v.card_position,t.id,(SELECT p.id FROM public.org_next_players p
      WHERE p.room_id=r.id AND p.team_id=t.id AND p.joined_at<=v.started_at AND NOT public.qwiz_roulette_skipped(r.id,p.id,v.card_position) ORDER BY random() LIMIT 1)
   FROM public.org_next_teams t WHERE t.room_id=r.id
    AND EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=r.id AND p.team_id=t.id AND p.joined_at<=v.started_at AND NOT public.qwiz_roulette_skipped(r.id,p.id,v.card_position))
   ON CONFLICT(room_id,card_position,team_id) DO NOTHING;
   UPDATE public.qwiz_arcade_runner_players rp
    SET eliminated_at=now_at FROM public.qwiz_arcade_runs rr
    WHERE rp.room_id=r.id AND rp.card_position=v.card_position
      AND rr.room_id=rp.room_id AND rr.card_position=rp.card_position
      AND rp.eliminated_at IS NULL AND now_at<rr.started_at+make_interval(secs=>sec)
      AND now_at>rr.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(rp.cleared+1)+0.42);
   SELECT * INTO runner FROM public.qwiz_arcade_runner_players rp
      WHERE rp.room_id=r.id AND rp.card_position=v.card_position
       AND rp.player_id IN (SELECT p.id FROM public.org_next_players p
        WHERE p.room_id=r.id AND (p.user_id=(SELECT auth.uid()) OR EXISTS
         (SELECT 1 FROM public.qwiz_player_device_access d WHERE d.player_id=p.id
           AND d.room_id=r.id AND d.user_id=(SELECT auth.uid())))) LIMIT 1;
   SELECT coalesce(jsonb_agg(jsonb_build_object('team_id',rp.team_id,
       'player',p.name,'cleared',rp.cleared,'eliminated',rp.eliminated_at IS NOT NULL)
       ORDER BY rp.cleared DESC,rp.eliminated_at DESC NULLS FIRST),'[]'::jsonb)
     INTO scoreboard FROM public.qwiz_arcade_runner_players rp
     JOIN public.org_next_players p ON p.id=rp.player_id
     WHERE rp.room_id=r.id AND rp.card_position=v.card_position;
   RETURN jsonb_build_object('kind','runner','selected',runner.player_id IS NOT NULL,
      'alive',runner.player_id IS NOT NULL AND runner.eliminated_at IS NULL,
      'cleared',coalesce(runner.cleared,0),'next_at',
      CASE WHEN runner.player_id IS NOT NULL THEN v.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(runner.cleared+1)) ELSE NULL END,
      'started_at',v.started_at,'ends_at',v.started_at+make_interval(secs=>sec),
      'players',scoreboard);
 END IF;
 -- Every captain plays in parallel. Each has a freshly shuffled, privately stored deck.
 INSERT INTO public.qwiz_arcade_memory_players(room_id,card_position,team_id,player_id,deck)
 SELECT r.id,v.card_position,t.id,p.id,
   (SELECT jsonb_agg(jsonb_build_object('pair',x.pair,'icon',
     (ARRAY['🚀','🌈','💎','⭐','🎮','🎯'])[x.pair]) ORDER BY random())
      FROM (SELECT ((i+1)/2)::int AS pair FROM generate_series(1,12) i) x)
 FROM public.org_next_teams t
 JOIN LATERAL (SELECT COALESCE( (SELECT c.player_id FROM public.qwiz_lobby_captains c JOIN public.org_next_players cp ON cp.id=c.player_id AND cp.room_id=r.id AND cp.team_id=t.id AND cp.joined_at<=v.started_at WHERE c.room_id=r.id AND c.team_id=t.id AND NOT public.qwiz_roulette_skipped(r.id,cp.id,v.card_position)), (SELECT x.id FROM public.org_next_players x WHERE x.team_id=t.id AND x.room_id=r.id AND x.joined_at<=v.started_at AND NOT public.qwiz_roulette_skipped(r.id,x.id,v.card_position) ORDER BY x.joined_at,x.id LIMIT 1)) AS id) p ON p.id IS NOT NULL
 WHERE t.room_id=r.id
 ON CONFLICT(room_id,card_position,team_id) DO NOTHING;
 SELECT * INTO board FROM public.qwiz_arcade_memory_players m
 WHERE m.room_id=r.id AND m.card_position=v.card_position
 AND m.player_id IN (SELECT p.id FROM public.org_next_players p
        WHERE p.room_id=r.id AND (p.user_id=(SELECT auth.uid()) OR EXISTS
        (SELECT 1 FROM public.qwiz_player_device_access d WHERE d.player_id=p.id
           AND d.room_id=r.id AND d.user_id=(SELECT auth.uid())))) LIMIT 1;
 IF board.player_id IS NOT NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('index',idx-1,
    'icon', CASE WHEN board.matched @> jsonb_build_array(idx-1) OR (board.first_tile=idx-1 AND (board.second_tile IS NULL OR now_at<board.hide_until))
      OR (board.second_tile=idx-1 AND now_at<board.hide_until)
      THEN board.deck->(idx-1)->>'icon' ELSE NULL END,
    'matched',board.matched @> jsonb_build_array(idx-1),'open',
       (board.first_tile=idx-1 AND (board.second_tile IS NULL OR now_at<board.hide_until))
        OR (board.second_tile=idx-1 AND now_at<board.hide_until))
       ORDER BY idx),'[]'::jsonb)
  INTO tiles FROM generate_series(1,12) idx;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('team_id',m.team_id,'captain',p.name,
     'pairs',jsonb_array_length(m.matched)/2,'moves',m.moves,
     'completed_ms',CASE WHEN m.completed_at IS NULL THEN NULL ELSE
      greatest(0,round(extract(epoch from (m.completed_at-v.started_at))*1000)) END)
     ORDER BY m.completed_at ASC NULLS LAST,jsonb_array_length(m.matched) DESC,m.moves ASC),'[]'::jsonb)
 INTO scoreboard FROM public.qwiz_arcade_memory_players m
 JOIN public.org_next_players p ON p.id=m.player_id
 WHERE m.room_id=r.id AND m.card_position=v.card_position;
 RETURN jsonb_build_object('kind','memory','captain',board.player_id IS NOT NULL,
   'tiles',tiles,'pairs',CASE WHEN board.player_id IS NULL THEN 0 ELSE jsonb_array_length(board.matched)/2 END,
   'moves',board.moves,'completed_ms',
   CASE WHEN board.completed_at IS NULL THEN NULL ELSE greatest(0,round(extract(epoch from (board.completed_at-v.started_at))*1000)) END,
   'locked_until',board.hide_until,'players',scoreboard);
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_arcade_play(p_room uuid, p_action text, p_tile integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype;a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype;p public.org_next_players%rowtype;
 m public.qwiz_arcade_memory_players%rowtype;
 runner public.qwiz_arcade_runner_players%rowtype;
 target_time timestamptz; now_at timestamptz:=clock_timestamp();
 secs int;is_match boolean;matched_new jsonb;
BEGIN
 perform public.qwiz_roulette_assert_active(p_room);
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Авторизация обязательна';END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR r.phase<>'intermission' THEN RAISE EXCEPTION 'Игра не активна';END IF;
 IF public.qwiz_party_paused(p_room) THEN RAISE EXCEPTION 'Игра на паузе';END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 v:=public.qwiz_arcade_ensure(p_room);
 IF v.room_id IS NULL OR v.card_position IS DISTINCT FROM a.card_position OR v.awarded_at IS NOT NULL
    THEN RAISE EXCEPTION 'Мини-игра не активна';END IF;
 secs:=public.qwiz_arcade_duration(a.settings,v.mode);
 IF now_at>v.started_at+make_interval(secs=>secs) THEN RAISE EXCEPTION 'Время закончилось';END IF;
 SELECT * INTO p FROM public.org_next_players x
 WHERE x.room_id=p_room AND (x.user_id=(SELECT auth.uid()) OR EXISTS
   (SELECT 1 FROM public.qwiz_player_device_access d WHERE d.room_id=p_room
    AND d.player_id=x.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 IF NOT FOUND OR p.team_id IS NULL THEN RAISE EXCEPTION 'Нет команды';END IF;
 IF p_action='jump' AND v.mode='rocket' THEN
  SELECT * INTO runner FROM public.qwiz_arcade_runner_players
   WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Управляет только выбранный бегун команды';END IF;
  IF runner.eliminated_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'eliminated',true);END IF;
  target_time:=v.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(runner.cleared+1));
  IF now_at>target_time+interval '420 milliseconds' THEN
   UPDATE public.qwiz_arcade_runner_players SET eliminated_at=now_at
     WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id;
   IF public.qwiz_stage_everyone_done(p_room) THEN PERFORM public.qwiz_tick(r.code); END IF;
   RETURN jsonb_build_object('ok',false,'eliminated',true);
  END IF;
  IF now_at<target_time-interval '720 milliseconds' THEN
   -- Early taps do not score, but do not instantly end a valid run.
   RETURN jsonb_build_object('ok',false,'early',true);
  END IF;
  UPDATE public.qwiz_arcade_runner_players SET cleared=cleared+1
   WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id;
  RETURN jsonb_build_object('ok',true,'cleared',runner.cleared+1);
 ELSIF p_action='flip' AND v.mode='captain' THEN
  IF p_tile IS NULL OR p_tile NOT BETWEEN 0 AND 11 THEN RAISE EXCEPTION 'Неверная плитка';END IF;
  SELECT * INTO m FROM public.qwiz_arcade_memory_players
   WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Дуэль проводят капитаны';END IF;
  IF m.completed_at IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'completed',true);END IF;
  IF m.second_tile IS NOT NULL THEN
    IF now_at<m.hide_until THEN RETURN jsonb_build_object('ok',false,'wait',true,
    'retry_ms',greatest(1,least(700,ceil(extract(epoch FROM (m.hide_until-now_at))*1000)::int)));END IF;
    UPDATE public.qwiz_arcade_memory_players SET first_tile=NULL,second_tile=NULL,hide_until=NULL
    WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id;
    m.first_tile:=NULL;m.second_tile:=NULL;
  END IF;
  IF m.matched @> jsonb_build_array(p_tile) OR m.first_tile=p_tile THEN
    RETURN jsonb_build_object('ok',false,'already_open',true);
  END IF;
  IF m.first_tile IS NULL THEN
    UPDATE public.qwiz_arcade_memory_players SET first_tile=p_tile
     WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id;
    RETURN jsonb_build_object('ok',true,'first',p_tile,'icon',m.deck->p_tile->>'icon');
  END IF;
  is_match=(m.deck->m.first_tile->>'pair')=(m.deck->p_tile->>'pair');
  IF is_match THEN
    matched_new:=m.matched||jsonb_build_array(m.first_tile,p_tile);
    UPDATE public.qwiz_arcade_memory_players
      SET first_tile=NULL,second_tile=NULL,hide_until=NULL,matched=matched_new,
       moves=moves+1,completed_at=CASE WHEN jsonb_array_length(matched_new)=12 THEN now_at ELSE NULL END
      WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id;
    IF jsonb_array_length(matched_new)=12 AND public.qwiz_stage_everyone_done(p_room) THEN
      PERFORM public.qwiz_tick(r.code);
    END IF;
    RETURN jsonb_build_object('ok',true,'match',true,'pairs',jsonb_array_length(matched_new)/2,
      'completed',jsonb_array_length(matched_new)=12,
      'first_icon',m.deck->m.first_tile->>'icon','icon',m.deck->p_tile->>'icon');
  END IF;
  UPDATE public.qwiz_arcade_memory_players SET second_tile=p_tile,
       hide_until=now_at+interval '640 milliseconds',moves=moves+1
    WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id;
  RETURN jsonb_build_object('ok',true,'match',false,
    'first_icon',m.deck->m.first_tile->>'icon','icon',m.deck->p_tile->>'icon',
    'hide_ms',640);
 END IF;
 RAISE EXCEPTION 'Недопустимое действие для данного режима';
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_consensus_vote(p_room uuid, p_choice integer, p_phase text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype; p public.org_next_players%rowtype;
 captain uuid; secs integer; cutoff timestamptz; now_at timestamptz:=clock_timestamp();
BEGIN
 perform public.qwiz_roulette_assert_active(p_room);
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Войдите в игру'; END IF;
 IF p_choice NOT BETWEEN 0 AND 3 THEN RAISE EXCEPTION 'Выберите один из четырёх ответов'; END IF;
 IF p_phase NOT IN ('vote','final') THEN RAISE EXCEPTION 'Недопустимый этап'; END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR r.phase<>'intermission' OR public.qwiz_party_paused(p_room)
   THEN RAISE EXCEPTION 'Раунд не активен'; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF a.settings->>'arcade_mode'<>'blitz' THEN RAISE EXCEPTION 'Не тот тип игры'; END IF;
 v:=public.qwiz_arcade_ensure(p_room);
 IF v.mode<>'blitz' OR v.question_id IS NULL OR v.awarded_at IS NOT NULL
  OR a.card_position<>v.card_position THEN RAISE EXCEPTION 'Блиц-консенсус недоступен'; END IF;
 SELECT * INTO p FROM public.org_next_players x WHERE x.room_id=p_room
  AND (x.user_id=(SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.qwiz_player_device_access d WHERE d.room_id=p_room
      AND d.player_id=x.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 IF NOT FOUND OR p.team_id IS NULL THEN RAISE EXCEPTION 'Вы не состоите в команде'; END IF;
 IF p.joined_at>v.started_at THEN RAISE EXCEPTION 'Участвовать можно со следующего раунда'; END IF;
 secs:=public.qwiz_arcade_duration(a.settings,'blitz');
 cutoff:=public.qwiz_consensus_vote_cutoff(p_room,v.card_position,v.started_at,v.started_at+make_interval(secs=>greatest(7,ceil(secs*0.65)::int)));
 IF now_at<v.started_at+interval '3 seconds' OR now_at>=v.started_at+make_interval(secs=>secs)
  THEN RAISE EXCEPTION 'Время ответа истекло или ещё не наступило'; END IF;
 IF p_phase='vote' THEN
  IF now_at>=cutoff THEN RAISE EXCEPTION 'Командное голосование завершено'; END IF;
  INSERT INTO public.qwiz_consensus_votes(room_id,card_position,player_id,team_id,choice)
   VALUES(p_room,v.card_position,p.id,p.team_id,p_choice)
   ON CONFLICT(room_id,card_position,player_id) DO UPDATE
    SET choice=EXCLUDED.choice,updated_at=clock_timestamp();
  RETURN jsonb_build_object('ok',true,'phase','vote','choice',p_choice);
 END IF;
 IF now_at<cutoff THEN RAISE EXCEPTION 'Выбор капитана ещё не открыт'; END IF;
 SELECT COALESCE((SELECT c.player_id FROM public.qwiz_lobby_captains c
   WHERE c.room_id=p_room AND c.team_id=p.team_id),
   (SELECT x.id FROM public.org_next_players x WHERE x.room_id=p_room AND x.team_id=p.team_id
    ORDER BY x.joined_at,x.id LIMIT 1)) INTO captain;
 IF captain IS DISTINCT FROM p.id THEN RAISE EXCEPTION 'Окончательный ответ выбирает капитан'; END IF;
 INSERT INTO public.qwiz_consensus_decisions(room_id,card_position,team_id,choice,captain_id)
  VALUES(p_room,v.card_position,p.team_id,p_choice,p.id)
  ON CONFLICT(room_id,card_position,team_id) DO UPDATE
   SET choice=EXCLUDED.choice,captain_id=EXCLUDED.captain_id,submitted_at=clock_timestamp();
 IF public.qwiz_stage_everyone_done(p_room) THEN PERFORM public.qwiz_tick(r.code); END IF;
 RETURN jsonb_build_object('ok',true,'phase','final','choice',p_choice);
END;
$function$;

CREATE OR REPLACE FUNCTION public.qwiz_consensus_vote_cutoff(p_room uuid, p_card integer, p_started timestamp with time zone, p_deadline timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT CASE WHEN count(*)>0 AND count(v.player_id)=count(*) THEN
   least(p_deadline,greatest(p_started+interval '3 seconds',max(v.updated_at)))
 ELSE p_deadline END
 FROM public.org_next_players eligible
 LEFT JOIN public.qwiz_consensus_votes v ON v.room_id=p_room AND v.card_position=p_card
  AND v.player_id=eligible.id AND v.team_id=eligible.team_id
 WHERE eligible.room_id=p_room AND eligible.team_id IS NOT NULL AND eligible.joined_at<=p_started
 AND NOT public.qwiz_roulette_skipped(p_room,eligible.id,p_card)
$function$;

CREATE OR REPLACE FUNCTION public.qwiz_geo_play(p_room uuid, p_answer text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype;a public.qwiz_room_activity%rowtype;
p public.org_next_players%rowtype; run public.qwiz_geo_runs%rowtype;
ids text[]; all_ids text[]; opts text[]; n int;i int;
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
   select array_agg(id order by md5(id||':'||p.id::text||':'||p_room::text||':'||a.card_position::text))
     into ids from public.qwiz_geo_regions;
   for i in 1..n loop
    v_id:=ids[i];select * into v_region from public.qwiz_geo_regions where id=v_id;
    v_mode:=modes->>((i-1)%jsonb_array_length(modes));
    if v_mode not in ('locate','identify','capital','flag','silhouette','neighbour','detective','district') then
      raise exception 'Некорректная механика карты России';
    end if;
    if v_mode='neighbour' and cardinality(v_region.neighbors)=0 then
      select * into v_region from public.qwiz_geo_regions candidate
       where cardinality(candidate.neighbors)>0
       order by md5(candidate.id||':'||p.id::text||':'||i::text) limit 1;
      if not found then raise exception 'Недостаточно регионов с соседними субъектами';end if;
      v_id:=v_region.id;
    end if;
    if v_mode='flag' and v_region.flag is null then
      select * into v_region from public.qwiz_geo_regions candidate
       where candidate.flag is not null
       order by md5(candidate.id||':'||p.id::text||':'||i::text) limit 1;
      if not found then raise exception 'Нет подходящих изображений флагов';end if;
      v_id:=v_region.id;
    end if;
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

CREATE OR REPLACE FUNCTION public.qwiz_roulette_pick(p_room uuid, p_card integer, p_slot integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a public.qwiz_room_activity%rowtype; rr public.qwiz_roulette_rounds%rowtype; player public.org_next_players%rowtype;
BEGIN
 IF (SELECT auth.uid()) IS NULL OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'Выберите номер от 1 до 8'; END IF;
 PERFORM 1 FROM public.org_next_rooms WHERE id=p_room AND phase='intermission' FOR SHARE;
 IF NOT FOUND OR public.qwiz_party_paused(p_room) THEN RAISE EXCEPTION 'Раунд не активен'; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room AND card_position=p_card;
 IF NOT FOUND OR a.settings->>'arcade_mode' IS DISTINCT FROM 'blitz' THEN RAISE EXCEPTION 'Раунд уже сменился'; END IF;
 SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=p_card FOR UPDATE;
 IF NOT FOUND OR rr.settled_at IS NOT NULL OR clock_timestamp()<rr.started_at+interval '10 seconds' OR clock_timestamp()>=rr.betting_ends_at THEN RAISE EXCEPTION 'Ставки закрыты'; END IF;
 SELECT * INTO player FROM public.org_next_players p WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=rr.started_at
 AND (p.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
 WHERE d.room_id=p_room AND d.player_id=p.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 IF NOT FOUND OR public.qwiz_roulette_skipped(p_room,player.id,p_card) THEN RAISE EXCEPTION 'Вы не участвуете в этом раунде'; END IF;
 INSERT INTO public.qwiz_roulette_picks(room_id,card_position,player_id,slot)
 VALUES(p_room,p_card,player.id,p_slot) ON CONFLICT(room_id,card_position,player_id)
 DO UPDATE SET slot=excluded.slot,updated_at=clock_timestamp();

 -- The roulette row is already locked, so two final votes cannot settle twice.
 IF NOT EXISTS(
   SELECT 1 FROM public.org_next_players p
   WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=rr.started_at
     AND NOT public.qwiz_roulette_skipped(p_room,p.id,p_card)
     AND NOT EXISTS(SELECT 1 FROM public.qwiz_roulette_picks rp
       WHERE rp.room_id=p_room AND rp.card_position=p_card AND rp.player_id=p.id)
 ) THEN
   UPDATE public.qwiz_roulette_rounds SET betting_ends_at=clock_timestamp(),
     result_ends_at=clock_timestamp()+interval '6 seconds'
   WHERE room_id=p_room AND card_position=p_card AND settled_at IS NULL;
   PERFORM public.qwiz_roulette_settle(p_room,p_card,false);
   BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||(SELECT code FROM public.org_next_rooms WHERE id=p_room),false); EXCEPTION WHEN OTHERS THEN NULL; END;
 END IF;
 RETURN jsonb_build_object('ok',true,'slot',p_slot,'card_position',p_card);

END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_secret_code_submit(p_room uuid, p_answer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype; p public.org_next_players%rowtype;
 c public.qwiz_secret_code_sessions%rowtype; existing public.qwiz_secret_code_answers%rowtype;
 elapsed bigint; n integer; exact_ integer:=0; points_ integer; v_seconds integer;
 BEGIN
 perform public.qwiz_roulette_assert_active(p_room);
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Требуется вход в игру';END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF r.id IS NULL OR r.phase<>'intermission' OR public.qwiz_party_paused(p_room) THEN RAISE EXCEPTION 'Раунд не активен';END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF a.settings->>'arcade_mode'<>'sequence_memory' THEN RAISE EXCEPTION 'Сейчас другая мини-игра';END IF;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position;
 IF v.room_id IS NULL OR v.awarded_at IS NOT NULL THEN RAISE EXCEPTION 'Раунд не запущен';END IF;
 SELECT * INTO p FROM public.org_next_players x WHERE x.room_id=p_room AND
  (x.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
    WHERE d.room_id=p_room AND d.player_id=x.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 IF p.id IS NULL OR p.team_id IS NULL THEN RAISE EXCEPTION 'Сначала выберите команду';END IF; IF p.joined_at>v.started_at THEN RAISE EXCEPTION 'Участвовать можно со следующего раунда'; END IF;
 SELECT * INTO existing FROM public.qwiz_secret_code_answers
  WHERE room_id=p_room AND card_position=v.card_position AND player_id=p.id;
 IF existing.player_id IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'already_submitted',true);END IF;
 SELECT * INTO c FROM public.qwiz_secret_code_sessions WHERE room_id=p_room AND card_position=v.card_position;
 IF c.room_id IS NULL OR jsonb_typeof(p_answer)<>'array' OR jsonb_array_length(p_answer)<>jsonb_array_length(c.code)
 THEN RAISE EXCEPTION 'Введите всю последовательность';END IF;
 elapsed:=floor(extract(epoch from clock_timestamp()-v.started_at)*1000)::bigint;
 v_seconds:=public.qwiz_arcade_duration(a.settings,'sequence_memory');
 IF elapsed<19000 THEN RAISE EXCEPTION 'Дождитесь завершения показа';END IF;
 IF elapsed>=v_seconds::bigint*1000 THEN RAISE EXCEPTION 'Время на ответ закончилось';END IF;
 FOR n IN 0..jsonb_array_length(c.code)-1 LOOP
  IF jsonb_typeof(p_answer->n)<>'string' OR NOT (c.choices ? (p_answer->>n))
    THEN RAISE EXCEPTION 'Неизвестный символ';END IF;
  IF p_answer->n=c.code->n THEN exact_:=exact_+1;END IF;
 END LOOP;
 points_:=CASE WHEN exact_=jsonb_array_length(c.code) THEN 10
    WHEN exact_=jsonb_array_length(c.code)-1 THEN 6
    WHEN exact_>=ceil(jsonb_array_length(c.code)/2.0) THEN 3 ELSE 0 END;
 INSERT INTO public.qwiz_secret_code_answers(room_id,card_position,player_id,team_id,answer,exact,points)
 VALUES(p_room,v.card_position,p.id,p.team_id,p_answer,exact_,points_)
 ON CONFLICT DO NOTHING;
 IF public.qwiz_stage_everyone_done(p_room) THEN PERFORM public.qwiz_tick(r.code); END IF;
 RETURN jsonb_build_object('ok',true,'submitted',true);
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_stage_everyone_done(p_room uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype;
 a public.qwiz_room_activity%rowtype;
 ar public.qwiz_arcade_runs%rowtype;
 eligible int; answered int;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF NOT FOUND OR public.qwiz_party_paused(p_room) THEN RETURN false; END IF;
 IF r.phase='question' THEN
   -- The common case (nobody has answered yet) avoids 40 eligibility checks.
   IF NOT EXISTS(SELECT 1 FROM public.org_next_answers ans
      WHERE ans.room_id=p_room AND ans.question_index=r.question_index) THEN RETURN false; END IF;
   -- Evaluate eligibility once per player, not twice per polling viewer.
   WITH eligible_players AS MATERIALIZED (
     SELECT p.id FROM public.org_next_players p
      WHERE p.room_id=p_room AND p.team_id IS NOT NULL
       AND public.qwiz_answer_eligible(p_room,p.id,r.question_index))
   SELECT count(*)::int,count(ans.player_id)::int INTO eligible,answered
   FROM eligible_players ep
   LEFT JOIN public.org_next_answers ans ON ans.room_id=p_room
     AND ans.question_index=r.question_index AND ans.player_id=ep.id;
   RETURN eligible>0 AND eligible=answered;
 END IF;
 IF r.phase<>'intermission' THEN RETURN false; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.kind IN ('card_intro','round_stats') THEN RETURN false; END IF;
 IF a.settings->>'arcade_mode'='russia_map' THEN
   SELECT count(*) INTO eligible FROM public.org_next_players p
    WHERE p.room_id=p_room AND public.qwiz_geo_player_eligible(p_room,p.id,a.card_position,a.entered_at,a.settings);
   IF eligible<1 THEN RETURN false; END IF;
   RETURN NOT EXISTS(SELECT 1 FROM public.org_next_players p
    WHERE p.room_id=p_room AND public.qwiz_geo_player_eligible(p_room,p.id,a.card_position,a.entered_at,a.settings)
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_geo_runs g
       WHERE g.room_id=p_room AND g.card_position=a.card_position
        AND g.player_id=p.id AND jsonb_array_length(g.tasks)>0
        AND g.current_index>=jsonb_array_length(g.tasks)));
 END IF;
 SELECT * INTO ar FROM public.qwiz_arcade_runs x
 WHERE x.room_id=p_room AND x.card_position=a.card_position;
 IF NOT FOUND THEN RETURN false; END IF;
 IF ar.awarded_at IS NOT NULL THEN RETURN true; END IF;
 IF ar.mode='sequence_memory' THEN
   SELECT count(*) INTO eligible FROM public.org_next_players p
    WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position);
   IF eligible<1 THEN RETURN false; END IF;
   RETURN NOT EXISTS(SELECT 1 FROM public.org_next_players p
    WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position)
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_secret_code_answers ans
       WHERE ans.room_id=p_room AND ans.card_position=a.card_position AND ans.player_id=p.id));
 ELSIF ar.mode IN ('captain','blitz','rocket') THEN
   SELECT count(*) INTO eligible FROM public.org_next_teams tm
    WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
     WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position));
   IF eligible<1 THEN RETURN false; END IF;
   IF ar.mode='captain' THEN
     RETURN NOT EXISTS(SELECT 1 FROM public.org_next_teams tm
      WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
       WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position))
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_memory_players m
       WHERE m.room_id=p_room AND m.card_position=a.card_position
        AND m.team_id=tm.id AND m.completed_at IS NOT NULL));
   ELSIF ar.mode='blitz' THEN
     RETURN NOT EXISTS(SELECT 1 FROM public.org_next_teams tm
      WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
       WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position))
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_consensus_decisions d
       WHERE d.room_id=p_room AND d.card_position=a.card_position AND d.team_id=tm.id));
   ELSE
     RETURN NOT EXISTS(SELECT 1 FROM public.org_next_teams tm
      WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
       WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position))
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_runner_players rp
       WHERE rp.room_id=p_room AND rp.card_position=a.card_position
         AND rp.team_id=tm.id AND (rp.eliminated_at IS NOT NULL OR
          clock_timestamp()>ar.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(rp.cleared+1)+0.42))));
   END IF;
 END IF;
 RETURN false;
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_submit_answer(p_room uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room public.org_next_rooms%rowtype;v_player public.org_next_players%rowtype;
 q jsonb; sol jsonb; kind text; v_correct boolean:=false; v_points integer:=0; a_id uuid;
 v_index integer; v_idx jsonb; expected text[]; supplied text[]; v_ans text; target numeric; actual numeric;
 xp numeric; yp numeric;
begin
 if (select auth.uid()) is null then raise exception 'Необходим вход';end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or pg_column_size(p_payload)>4096
 then raise exception 'Некорректный формат ответа';end if;
 select * into v_room from public.org_next_rooms where id=p_room for update;
 if not found or v_room.phase<>'question' or (v_room.ends_at IS NULL OR v_room.ends_at<=now() OR public.qwiz_party_paused(p_room)) then raise exception 'Время ответа завершено';end if;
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
 kind:=coalesce(q->>'kind','single');
 sol:=coalesce(q->'solution',jsonb_build_object('correct',q->'correct'));
 if kind in ('single','boolean','flag','portrait','image','audio','video','map','poll') then
  if jsonb_typeof(p_payload->'index')<>'number' then raise exception 'Выберите вариант ответа';end if;
  v_index:=(p_payload->>'index')::int;
  if v_index not between 0 and jsonb_array_length(q->'options')-1 then raise exception 'Неверный вариант';end if;
  if kind<>'poll' then v_correct:=v_index=(q->>'correct')::int;end if;
 elsif kind='multi' then
  if jsonb_typeof(p_payload->'indices')<>'array' or jsonb_array_length(p_payload->'indices')>6
    or jsonb_array_length(p_payload->'indices')<1 then raise exception 'Выберите правильные варианты';end if;
  if exists(select 1 from jsonb_array_elements(p_payload->'indices') x
      where jsonb_typeof(x.value)<>'number' or (x.value#>>'{}')::integer not between 0 and jsonb_array_length(q->'options')-1)
   then raise exception 'Некорректные варианты';end if;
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
 if public.qwiz_stage_everyone_done(p_room) then
   perform public.qwiz_advance_room(p_room,'reveal');
 end if;
 return jsonb_build_object('accepted',true);
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_tick(p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype; q jsonb; secs int;
 a public.qwiz_room_activity%rowtype; stage_seconds int;
begin
 if p_code is null or p_code !~ '^[A-F0-9]{8}$' then return false;end if;
 -- Most of the 40 simultaneous viewers only READ; do not acquire a write lock on every poll.
 select * into r from public.org_next_rooms where code=p_code;
 if not found or r.phase in ('lobby','finished') or public.qwiz_party_paused(r.id) then return false;end if;
 if r.phase='intermission' then
   select * into a from public.qwiz_room_activity where room_id=r.id;
   if not found then return false;end if;
   if a.settings->>'arcade_mode'='blitz' then
     perform public.qwiz_roulette_ensure(r.id);
     if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position) then
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.betting_ends_at<=clock_timestamp() and x.settled_at is null) then
         perform public.qwiz_roulette_settle(r.id,a.card_position,false);
       end if;
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.result_ends_at>clock_timestamp()) then return false;end if;
       select * into r from public.org_next_rooms where id=r.id for update;
       if r.phase<>'intermission' or public.qwiz_party_paused(r.id) or not exists(select 1 from public.qwiz_room_activity z where z.room_id=r.id and z.card_position=a.card_position and z.settings->>'arcade_mode'='blitz') then return false;end if;
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.result_ends_at>clock_timestamp()) then return false;end if;
       perform public.qwiz_arcade_finalize(r.id,a.card_position);
       perform public.qwiz_advance_room(r.id,'next');
       BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
       return true;
     end if;
   end if;
   if a.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory') then
     stage_seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
     -- Skip the remaining time only after every eligible action is finished.
     if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds)
       and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
     -- Already awarded rounds can wait for bonus voting without room writes.
     if exists(select 1 from public.qwiz_arcade_runs ar
       where ar.room_id=r.id and ar.card_position=a.card_position
        and ar.awarded_at IS NOT NULL)
       and public.qwiz_bonus_eligible(r.id,a.card_position)
       and clock_timestamp()<public.qwiz_arcade_vote_start(r.id,a.card_position)
         +make_interval(secs=>public.qwiz_bonus_window(r.id,a.card_position))
       AND NOT public.qwiz_bonus_vote_complete(r.id,a.card_position)
       
     then return false;end if;
   else
     stage_seconds:=case when a.settings->>'arcade_mode'='russia_map' then public.qwiz_geo_total_seconds(a.settings) else case a.kind when 'card_intro' then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10))) when 'round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7))) when 'intro' then 9 when 'break' then 12 when 'team_stats' then 9 when 'player_stats' then 9 else 10 end end;
     if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds) and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
   end if;
   select * into r from public.org_next_rooms where id=r.id for update;
   if r.phase<>'intermission' or public.qwiz_party_paused(r.id) then return false;end if;
   select * into a from public.qwiz_room_activity where room_id=r.id;
   if not found then return false;end if;
   if a.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory') then
      -- Recheck after acquiring the room lock: other tick callers may race.
      stage_seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
     if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds)
       and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
     if a.settings->>'arcade_mode'='rocket' then
       update public.qwiz_arcade_runner_players rp set eliminated_at=clock_timestamp()
       from public.qwiz_arcade_runs run where rp.room_id=r.id and rp.card_position=a.card_position
         and run.room_id=rp.room_id and run.card_position=rp.card_position and rp.eliminated_at is null
         and clock_timestamp()>run.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(rp.cleared+1)+0.42);
     end if;
     perform public.qwiz_arcade_finalize(r.id,a.card_position);
     if public.qwiz_bonus_eligible(r.id,a.card_position) AND
       clock_timestamp()<public.qwiz_arcade_vote_start(r.id,a.card_position)
         +make_interval(secs=>public.qwiz_bonus_window(r.id,a.card_position))
       AND NOT public.qwiz_bonus_vote_complete(r.id,a.card_position)
       
      then return false;end if;
     perform public.qwiz_boost_lock(r.id);
   else
      stage_seconds:=case when a.settings->>'arcade_mode'='russia_map' then public.qwiz_geo_total_seconds(a.settings) else case a.kind when 'card_intro' then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10))) when 'round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7))) when 'intro' then 9 when 'break' then 12 when 'team_stats' then 9 when 'player_stats' then 9 else 10 end end;
      if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds) and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
   end if;
   perform public.qwiz_advance_room(r.id,'next');
   BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
   return true;
 end if;
 if r.ends_at is null or (r.ends_at>clock_timestamp() and not (r.phase='question' and public.qwiz_stage_everyone_done(r.id))) then return false;end if;
 select * into r from public.org_next_rooms where id=r.id for update;
 if r.ends_at is null or (r.ends_at>clock_timestamp() and not (r.phase='question' and public.qwiz_stage_everyone_done(r.id))) or r.phase not in ('countdown','question','result') or public.qwiz_party_paused(r.id) then return false;end if;
 if r.phase='countdown' then
  select x.questions->r.question_index into q from public.org_next_quizzes x where x.id=r.quiz_id;
  secs:=greatest(10,least(120,coalesce((q->>'duration')::int,30)));
  update public.org_next_rooms set phase='question',ends_at=clock_timestamp()+make_interval(secs=>secs) where id=r.id;
 elsif r.phase='question' then perform public.qwiz_advance_room(r.id,'reveal');
 elsif r.phase='result' then perform public.qwiz_advance_room(r.id,'next');
 end if;
 return true;
end $function$;
