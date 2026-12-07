-- Expand configurable mini-game durations and participation thresholds.
-- Secret Code preserves at least the configured response time after its 9-second symbol display.
CREATE OR REPLACE FUNCTION public.qwiz_arcade_duration(p_settings jsonb, p_mode text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 SELECT CASE WHEN p_mode='sequence_memory' THEN greatest(5,least(2147480000,coalesce(nullif(p_settings->>'arcade_seconds','')::int,45)))+19 /* 10s rules + 9s symbol display; configured answer time */
 WHEN p_mode='captain' THEN greatest(5,least(2147480000,coalesce(nullif(p_settings->>'arcade_seconds','')::int,100)))
 ELSE greatest(5,least(2147480000,coalesce(nullif(p_settings->>'arcade_seconds','')::int,
   CASE p_mode WHEN 'rocket' THEN 45 WHEN 'blitz' THEN 60 WHEN 'tug' THEN 45 ELSE 45 END))) END;
$function$;
CREATE OR REPLACE FUNCTION public.qwiz_bonus_eligible(p_room uuid, p_position integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v public.qwiz_arcade_runs%rowtype; r record; other_points numeric;
 pct integer; gap integer; card jsonb;
BEGIN
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=p_position;
 IF NOT FOUND OR v.winner_team IS NULL OR v.awarded_at IS NULL THEN RETURN false;END IF;
 SELECT rb.timeline->p_position INTO card FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room;
 pct:=greatest(5,least(100,coalesce((card->'settings'->>'bonus_percent')::int,70)));
 gap:=greatest(0,least(200,coalesce((card->'settings'->>'bonus_lead')::int,15)));
 SELECT * INTO r FROM public.qwiz_arcade_rank(p_room,p_position) a WHERE a.team_id=v.winner_team;
 SELECT max(a.points) INTO other_points FROM public.qwiz_arcade_rank(p_room,p_position) a WHERE a.team_id<>v.winner_team;
 -- Team-wide participation applies to tap games; blitz and captain games are played by one delegate.
 -- No award when there is no competing team with a measurable score.
 RETURN r.team_id IS NOT NULL
   AND r.points>=greatest(1,least(200,coalesce((card->'settings'->>'bonus_min_points')::integer,1))) AND (other_points IS NULL OR (v.mode='blitz' AND r.points>=other_points OR v.mode<>'blitz' AND r.points-other_points>=gap))
   AND (v.mode IN ('blitz','captain') AND r.active>=1
        OR v.mode IN ('rocket','tug','sequence_memory') AND r.active*100>=pct*greatest(r.members,1));
END $function$;
CREATE OR REPLACE FUNCTION public.qwiz_geo_total_seconds(p_settings jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ SELECT CASE WHEN nullif(p_settings->>'arcade_seconds','') IS NOT NULL THEN greatest(5,least(2147480000,(p_settings->>'arcade_seconds')::integer)) ELSE greatest(1,least(89,coalesce(nullif(p_settings->>'geo_count','')::integer,15)))
 * (public.qwiz_geo_question_seconds(p_settings)+greatest(1,least(30,coalesce((p_settings->>'answer_seconds')::integer,8)))) END $function$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_bet_seconds(s jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 SELECT greatest(5,least(2147480000,coalesce(nullif(s->>'arcade_seconds','')::integer,60)))
$function$;
CREATE OR REPLACE FUNCTION public.qwiz_secret_code_state(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype; challenge public.qwiz_secret_code_sessions%rowtype;
 template public.qwiz_secret_code_catalog%rowtype; me uuid;
 spent bigint; idx integer; visible text; phase text; secs integer; was_awarded boolean;
 mine public.qwiz_secret_code_answers%rowtype;
BEGIN
 IF p_code !~ '^[A-F0-9]{8}$' THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=r.id;
 IF a.settings->>'arcade_mode'<>'sequence_memory' THEN RETURN NULL; END IF;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=r.id AND card_position=a.card_position;
 IF v.room_id IS NULL THEN RETURN NULL;END IF;
 PERFORM public.qwiz_secret_code_ensure(r.id,v.card_position);
 SELECT * INTO challenge FROM public.qwiz_secret_code_sessions WHERE room_id=r.id AND card_position=v.card_position;
 SELECT * INTO template FROM public.qwiz_secret_code_catalog WHERE n=challenge.template_no;
 spent:=greatest(0,floor(extract(epoch FROM clock_timestamp()-v.started_at)*1000)::bigint);
 idx:=least(jsonb_array_length(challenge.code)-1,floor(greatest(0,spent-10000)*jsonb_array_length(challenge.code)/9000.0)::int);
 secs:=public.qwiz_arcade_duration(a.settings,'sequence_memory');
 was_awarded:=v.awarded_at IS NOT NULL OR clock_timestamp()>=v.started_at+make_interval(secs=>secs);
 IF was_awarded THEN phase:='result';
 ELSIF spent<10000 THEN phase:='ready';
 ELSIF spent<19000 THEN phase:='show';
 ELSE phase:='answer';END IF;
 visible:=CASE WHEN phase='show' THEN challenge.code->>idx ELSE NULL END;
 SELECT p.id INTO me FROM public.org_next_players p
  WHERE p.room_id=r.id AND (p.user_id=(SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.qwiz_player_device_access d
    WHERE d.room_id=r.id AND d.player_id=p.id AND d.user_id=(SELECT auth.uid())))
  LIMIT 1;
 IF me IS NOT NULL THEN
  SELECT * INTO mine FROM public.qwiz_secret_code_answers
    WHERE room_id=r.id AND card_position=v.card_position AND player_id=me;
 END IF;
 RETURN jsonb_build_object(
  'phase',phase,'template',template.title,'level',template.level,'length',template.length,
  'index',CASE WHEN phase='show' THEN idx+1 ELSE NULL END,
  'symbol',visible,'choices',challenge.choices,
  'show_ms',9000.0/jsonb_array_length(challenge.code),'ready_ms',10000,'started_at',v.started_at,'server_now',clock_timestamp(),
  'submitted',mine.player_id IS NOT NULL,
  'my_points',CASE WHEN was_awarded THEN mine.points ELSE NULL END,
  'my_exact',CASE WHEN was_awarded THEN mine.exact ELSE NULL END,
  'solution',CASE WHEN was_awarded THEN challenge.code ELSE NULL END,
  'answer_count',(SELECT count(*) FROM public.qwiz_secret_code_answers ans WHERE ans.room_id=r.id AND ans.card_position=v.card_position)
 );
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
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF r.id IS NULL OR r.phase<>'intermission' OR public.qwiz_party_paused(p_room) THEN RAISE EXCEPTION 'Раунд не активен';END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF a.settings->>'arcade_mode'<>'sequence_memory' THEN RAISE EXCEPTION 'Сейчас другая мини-игра';END IF;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position;
 IF v.room_id IS NULL OR v.awarded_at IS NOT NULL THEN RAISE EXCEPTION 'Раунд не запущен';END IF;
 SELECT * INTO p FROM public.org_next_players x WHERE x.room_id=p_room AND
  (x.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
    WHERE d.room_id=p_room AND d.player_id=x.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 IF p.id IS NULL OR p.team_id IS NULL THEN RAISE EXCEPTION 'Сначала выберите команду';END IF;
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
 RETURN jsonb_build_object('ok',true,'submitted',true);
END $function$;
CREATE OR REPLACE FUNCTION public.qwiz_teacher_bonus_rules(p_action text, p_build uuid, p_card uuid DEFAULT NULL::uuid, p_settings jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_user uuid := (SELECT auth.uid());
 v_mode text;
 v_percent integer;
 v_gap integer;
 v_min integer;
 v_vote integer;
 v_reward integer;
BEGIN
 IF v_user IS NULL OR NOT public.org_quiz_is_admin_check() THEN RAISE EXCEPTION 'Недостаточно прав'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.qwiz_builds b WHERE b.id=p_build AND b.owner_id=v_user)
 THEN RAISE EXCEPTION 'Сборка недоступна'; END IF;
 IF p_action='save' THEN
  SELECT c.settings->>'arcade_mode' INTO v_mode
  FROM public.qwiz_build_cards c WHERE c.build_id=p_build AND c.id=p_card FOR UPDATE;
  IF NOT FOUND OR v_mode NOT IN ('tug','blitz','captain','sequence_memory')
  THEN RAISE EXCEPTION 'Действующая мини-игра не найдена'; END IF;
  IF jsonb_typeof(p_settings) <> 'object'
   OR jsonb_typeof(p_settings->'bonus_percent') <> 'number'
   OR jsonb_typeof(p_settings->'bonus_lead') <> 'number'
   OR (p_settings ? 'arcade_score_points' AND jsonb_typeof(p_settings->'arcade_score_points') <> 'number')
   OR jsonb_typeof(p_settings->'bonus_min_points') <> 'number'
   OR NOT (p_settings ? 'bonus_vote_seconds')
   OR jsonb_typeof(p_settings->'bonus_vote_seconds') NOT IN ('number','null')
  THEN RAISE EXCEPTION 'Некорректные настройки бонуса'; END IF;
  v_percent := (p_settings->>'bonus_percent')::integer;
  v_gap := (p_settings->>'bonus_lead')::integer;
  v_min := (p_settings->>'bonus_min_points')::integer;
  v_vote := (p_settings->>'bonus_vote_seconds')::integer;
  v_reward := CASE WHEN p_settings ? 'arcade_score_points'
   THEN (p_settings->>'arcade_score_points')::integer
   ELSE (SELECT (c.settings->>'arcade_score_points')::integer
         FROM public.qwiz_build_cards c WHERE c.id=p_card AND c.build_id=p_build)
   END;
  v_reward := coalesce(v_reward,CASE WHEN v_mode IN ('blitz','sequence_memory') THEN 10 ELSE 15 END);
  IF v_reward NOT BETWEEN 0 AND 200 OR (v_mode IN ('blitz','sequence_memory') AND v_reward>10) OR v_percent NOT BETWEEN 5 AND 100 OR v_gap NOT BETWEEN 0 AND 200
   OR v_min NOT BETWEEN 1 AND 200
   OR (v_mode IN ('blitz','sequence_memory') AND v_min>10)
   OR (v_vote IS NOT NULL AND v_vote NOT BETWEEN 18 AND 24)
  THEN RAISE EXCEPTION 'Значения вне допустимых границ'; END IF;
  UPDATE public.qwiz_build_cards c
  SET settings=(coalesce(c.settings,'{}'::jsonb)-'bonus_vote_seconds')
    || jsonb_build_object('arcade_score_points',v_reward,'bonus_percent',v_percent,'bonus_lead',v_gap,'bonus_min_points',v_min)
    || CASE WHEN v_vote IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('bonus_vote_seconds',v_vote) END
  WHERE c.id=p_card AND c.build_id=p_build;
  UPDATE public.qwiz_builds SET updated_at=clock_timestamp() WHERE id=p_build AND owner_id=v_user;
 ELSIF p_action<>'list' THEN
  RAISE EXCEPTION 'Неизвестное действие';
 END IF;
 RETURN jsonb_build_object('cards',coalesce((
  SELECT jsonb_agg(jsonb_build_object(
   'id',c.id,'title',c.title,'position',c.position,
   'mode',c.settings->>'arcade_mode',
   'arcade_score_points',greatest(0,least(CASE WHEN c.settings->>'arcade_mode' IN ('blitz','sequence_memory') THEN 10 ELSE 200 END,coalesce((c.settings->>'arcade_score_points')::integer,
      CASE WHEN c.settings->>'arcade_mode' IN ('blitz','sequence_memory') THEN 10 ELSE 15 END))),
   'bonus_percent',greatest(5,least(100,coalesce((c.settings->>'bonus_percent')::integer,70))),
   'bonus_lead',greatest(0,least(200,coalesce((c.settings->>'bonus_lead')::integer,15))),
   'bonus_min_points',greatest(1,least(200,coalesce((c.settings->>'bonus_min_points')::integer,1))),
   'bonus_vote_seconds',nullif(c.settings->>'bonus_vote_seconds','')::integer
  ) ORDER BY c.position)
  FROM public.qwiz_build_cards c WHERE c.build_id=p_build
   AND c.settings->>'arcade_mode' IN ('tug','blitz','captain','sequence_memory')
 ),'[]'::jsonb));
END $function$;
