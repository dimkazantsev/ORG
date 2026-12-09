-- Additive staged readers. Original RPCs unchanged; migrate clients only after tests.
SET LOCAL lock_timeout='3s';
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('public.qwiz_arcade_extras(text)'::regprocedure)) <> '58ee345ed12cc2f9f37626a5255cc5c1' THEN RAISE EXCEPTION 'Source changed: qwiz_arcade_extras'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_arcade_state(text)'::regprocedure)) <> '1a6f11c87cb02a7eef7cd277e6b505f4' THEN RAISE EXCEPTION 'Source changed: qwiz_arcade_state'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_geo_play(uuid,text)'::regprocedure)) <> 'a2a0a1b6262358b3eda3d0ecb15631e4' THEN RAISE EXCEPTION 'Source changed: qwiz_geo_play'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_party_arcade(text)'::regprocedure)) <> '6d8bf4aa655323d43f35cae7e7232b89' THEN RAISE EXCEPTION 'Source changed: qwiz_party_arcade'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_roulette_snapshot(text)'::regprocedure)) <> '4cdb72a4347e3f39cdc4bf0f3ff33fc2' THEN RAISE EXCEPTION 'Source changed: qwiz_roulette_snapshot'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_secret_code_state(text)'::regprocedure)) <> '09e41721b099506c0f4373892bb9997a' THEN RAISE EXCEPTION 'Source changed: qwiz_secret_code_state'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION qwiz_internal.qwiz_secret_code_state_read(p_code text)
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
 SELECT * INTO challenge FROM public.qwiz_secret_code_sessions WHERE room_id=r.id AND card_position=v.card_position;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO template FROM public.qwiz_secret_code_catalog WHERE n=challenge.template_no;
 spent:=greatest(0,floor(extract(epoch FROM clock_timestamp()-v.started_at)*1000)::bigint);
 idx:=least(jsonb_array_length(challenge.code)-1,floor(greatest(0,spent-5000)*jsonb_array_length(challenge.code)/16000.0)::int);
 secs:=public.qwiz_arcade_duration(a.settings,'sequence_memory');
 was_awarded:=v.awarded_at IS NOT NULL OR clock_timestamp()>=v.started_at+make_interval(secs=>secs);
 IF was_awarded THEN phase:='result';
 
 ELSIF spent<5000 THEN phase:='prepare'; ELSIF spent<21000 THEN phase:='show';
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
  'show_ms',16000.0/jsonb_array_length(challenge.code),'ready_ms',5000,'started_at',v.started_at,'server_now',clock_timestamp(),
  'submitted',mine.player_id IS NOT NULL,
  'my_points',CASE WHEN was_awarded THEN mine.points ELSE NULL END,
  'my_exact',CASE WHEN was_awarded THEN mine.exact ELSE NULL END,
  'solution',CASE WHEN was_awarded THEN challenge.code ELSE NULL END,
  'answer_count',(SELECT count(*) FROM public.qwiz_secret_code_answers ans WHERE ans.room_id=r.id AND ans.card_position=v.card_position)
 );
END $function$;

CREATE OR REPLACE FUNCTION qwiz_internal.qwiz_arcade_state_read(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype; me public.org_next_players%rowtype; my_wallet public.qwiz_arcade_wallets%rowtype;
 v_secs int; v_team uuid; v_question jsonb; v_teams jsonb; v_awards jsonb; v_my jsonb; v_captain uuid; v_achievements jsonb; v_next_team uuid; v_active_teams int;
begin
 if p_code !~ '^[A-F0-9]{8}$' then raise exception 'Неверный код комнаты';end if;
 select * into r from public.org_next_rooms where code=p_code;
 if not found then raise exception 'Комната не найдена';end if;
 if r.phase='intermission' then
   select * into a from public.qwiz_room_activity where room_id=r.id;
   select * into v from public.qwiz_arcade_runs where room_id=r.id and card_position=a.card_position;
 else
   select * into v from public.qwiz_arcade_runs where room_id=r.id order by card_position desc limit 1;
 end if;
 if v.room_id is null then return jsonb_build_object('mode',null,'server_now',clock_timestamp(),'mine',public.qwiz_arcade_wallet_state(r.id));end if;
 v_secs:=public.qwiz_arcade_duration(a.settings,v.mode);
 select coalesce(jsonb_agg(jsonb_build_object('id',s.team_id,'name',s.name,'points',s.points,
 'taps',s.taps,'active',s.active,'members',s.members,'place',s.place) order by s.place),'[]'::jsonb)
 into v_teams from public.qwiz_arcade_rank(r.id,v.card_position) s;
 if v.mode='blitz' and clock_timestamp()>=v.started_at+interval '3 seconds'
    and v.question_id is not null and r.phase='intermission' then
   select jsonb_build_object('prompt',q.prompt,
     'options',coalesce((select jsonb_agg(q.options->(e.value::int) ORDER BY e.ordinality)
       from jsonb_array_elements_text(v.option_order) with ordinality e(value,ordinality)),q.options),
     'media_url',coalesce(q.solution->>'media_url',''),
     'explanation',CASE WHEN v.awarded_at IS NOT NULL OR clock_timestamp()>=v.started_at+
       make_interval(secs=>v_secs) THEN q.explanation ELSE NULL END,
     'correct',CASE WHEN v.awarded_at IS NOT NULL OR clock_timestamp()>=v.started_at+
       make_interval(secs=>v_secs) THEN
       to_jsonb(coalesce((SELECT (e.ordinality-1)::int from jsonb_array_elements_text(v.option_order)
         with ordinality e(value,ordinality)
         WHERE e.value::int=(q.solution->>'correct')::int),(q.solution->>'correct')::int))
       ELSE NULL END)
     into v_question from public.qwiz_bank q WHERE q.id=v.question_id;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('team_id',z.team_id,'title',z.title,'credits',z.credits) order by z.awarded_at),'[]'::jsonb)
 into v_awards from public.qwiz_arcade_achievements z where z.room_id=r.id and z.card_position=v.card_position;
 if (select auth.uid()) is not null then
   select * into me from public.org_next_players p where p.room_id=r.id
   and (p.user_id=(select auth.uid()) or exists(select 1 from public.qwiz_player_device_access d where d.room_id=r.id and d.player_id=p.id and d.user_id=(select auth.uid()))) limit 1;
 end if;
 if me.id is not null and me.team_id is not null then
   select * into my_wallet from public.qwiz_arcade_wallets where room_id=r.id and team_id=me.team_id;
   select coalesce((select c.player_id from public.qwiz_lobby_captains c where c.room_id=r.id and c.team_id=me.team_id), (select p.id from public.org_next_players p where p.team_id=me.team_id order by p.joined_at,p.id limit 1)) into v_captain;
   select coalesce(jsonb_agg(jsonb_build_object('title',z.title,'credits',z.credits,'code',z.code) order by z.awarded_at desc),'[]'::jsonb)
   into v_achievements from public.qwiz_arcade_achievements z where z.room_id=r.id and z.team_id=me.team_id;
   v_my:=jsonb_build_object('team_id',me.team_id,'player_id',me.id,'captain',v_captain=me.id,
     'credits',coalesce(my_wallet.credits,0),'turbo',coalesce(my_wallet.turbo,0),
     'grip',coalesce(my_wallet.grip,0),'navigator',coalesce(my_wallet.navigator,0),
     'achievements',v_achievements);
 end if;
 return jsonb_build_object('mode',v.mode,'running',r.phase='intermission' and a.card_position=v.card_position,
 'card_position',v.card_position,'started_at',v.started_at,
 'capture_until',case when v.mode='blitz' then v.started_at+interval '7 seconds' else null end,
 'ends_at',v.started_at+make_interval(secs=>v_secs),'server_now',clock_timestamp(),
 'teams',v_teams,'question',v_question,'secret_code',CASE WHEN v.mode='sequence_memory' AND r.phase='intermission' THEN qwiz_internal.qwiz_secret_code_state_read(p_code) ELSE NULL END,'consensus',CASE WHEN v.mode='blitz' THEN public.qwiz_consensus_state(r.id,v.card_position) ELSE NULL END,'answer_team',v.answer_team,
 'answer_correct',v.answer_correct,'answered_at',v.answered_at,'blitz_attempts',v.blitz_attempts,'blitz_eligible_team',v_next_team,
 'winner_team',v.winner_team,'awarded_at',v.awarded_at,
 'awards',v_awards,'mine',v_my);
end $function$;

CREATE OR REPLACE FUNCTION qwiz_internal.qwiz_roulette_snapshot_read(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; rr public.qwiz_roulette_rounds%rowtype; player public.org_next_players%rowtype;
 picked integer; stage text; total integer; chosen integer; survived integer; eliminated integer; deadline timestamptz; now_at timestamptz;
BEGIN
 IF p_code IS NULL OR p_code !~ '^[A-F0-9]{8}$' THEN RETURN NULL; END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code AND phase='intermission';
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT x.* INTO rr FROM public.qwiz_roulette_rounds x JOIN public.qwiz_room_activity a ON a.room_id=x.room_id AND a.card_position=x.card_position WHERE x.room_id=r.id AND a.settings->>'arcade_mode'='blitz';
 IF rr.room_id IS NULL THEN RETURN NULL; END IF;
 now_at:=clock_timestamp();
 stage:=CASE WHEN rr.cancelled THEN 'cancelled' WHEN now_at<rr.started_at+interval '10 seconds' THEN 'intro'
 WHEN now_at<rr.betting_ends_at THEN 'betting' ELSE 'result' END;
 SELECT * INTO player FROM public.org_next_players p WHERE p.room_id=r.id
 AND (p.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
 WHERE d.room_id=r.id AND d.player_id=p.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 SELECT slot INTO picked FROM public.qwiz_roulette_picks WHERE room_id=r.id AND card_position=rr.card_position AND player_id=player.id;
 SELECT count(*) INTO total FROM public.org_next_players p WHERE p.room_id=r.id AND p.team_id IS NOT NULL
 AND p.joined_at<=rr.started_at AND NOT public.qwiz_roulette_skipped(r.id,p.id,rr.card_position);
 SELECT count(*),count(*) FILTER(WHERE NOT(slot=ANY(rr.blocked_slots))),count(*) FILTER(WHERE slot=ANY(rr.blocked_slots))
 INTO chosen,survived,eliminated FROM public.qwiz_roulette_picks WHERE room_id=r.id AND card_position=rr.card_position;
 deadline:=CASE stage WHEN 'intro' THEN rr.started_at+interval '10 seconds' WHEN 'betting' THEN rr.betting_ends_at ELSE rr.result_ends_at END;
 RETURN jsonb_build_object('mode','blitz','running',true,'card_position',rr.card_position,'server_now',now_at,'started_at',rr.started_at,
 'ends_at',deadline,'vote',NULL,'teams','[]'::jsonb,'awards','[]'::jsonb,
 'roulette',jsonb_build_object('stage',stage,'blocked_count',cardinality(rr.blocked_slots),'accepted',chosen,'eligible_count',total,
 'can_pick',player.id IS NOT NULL AND player.team_id IS NOT NULL AND player.joined_at<=rr.started_at AND NOT public.qwiz_roulette_skipped(r.id,player.id,rr.card_position),
 'my_pick',picked,'betting_ends_at',rr.betting_ends_at,'result_ends_at',rr.result_ends_at,
 'blocked_slots',CASE WHEN stage='result' THEN to_jsonb(rr.blocked_slots) ELSE NULL END,
 'survived',CASE WHEN stage='result' THEN survived ELSE NULL END,'eliminated',CASE WHEN stage='result' THEN eliminated ELSE NULL END,
 'my_result',CASE WHEN stage<>'result' OR player.id IS NULL THEN NULL WHEN picked IS NULL THEN 'no_pick'
 WHEN picked=ANY(rr.blocked_slots) THEN 'eliminated' ELSE 'survived' END));
END $function$;

CREATE OR REPLACE FUNCTION qwiz_internal.qwiz_arcade_extras_read(p_code text)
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
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=r.id AND card_position=a.card_position;
 IF v.room_id IS NULL OR v.card_position<>a.card_position THEN RETURN result;END IF;
 sec:=public.qwiz_arcade_duration(a.settings,v.mode);
 -- A room-card is initialized only once. Selection is random across ALL team members.
 IF v.mode='rocket' THEN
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

CREATE OR REPLACE FUNCTION public.qwiz_geo_read(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype;a public.qwiz_room_activity%rowtype;
p public.org_next_players%rowtype; run public.qwiz_geo_runs%rowtype;
ids text[]; all_ids text[]; opts text[]; n int;i int; region_usage jsonb; pair_usage jsonb; pair_key text;
modes jsonb;v_mode text;v_id text;v_answer text;v_neighbor text;v_options jsonb;v_tasks jsonb:='[]'::jsonb;
v_region public.qwiz_geo_regions%rowtype;v_task jsonb;v_hit boolean;v_award int:=0;
v_count int;v_sec int;v_per_question int;v_expired int;v_open boolean;v_remaining int;v_paused boolean;v_timed_out boolean:=false;
begin
 perform public.qwiz_roulette_assert_active(p_room);
 if (select auth.uid()) is null then raise exception 'Требуется вход';end if;
 select * into r from public.org_next_rooms where id=p_room;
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
 where x.room_id=p_room and x.player_id=p.id and x.card_position=a.card_position;
 if run.room_id IS NULL THEN RETURN jsonb_build_object('active',true,'_write_required',true); END IF;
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
   IF v_expired>0 THEN RETURN jsonb_build_object('active',true,'_write_required',true); END IF;
 END IF;
 v_remaining:=greatest(0,least(v_remaining,
    v_per_question-greatest(0,ceil(extract(epoch FROM (clock_timestamp()-run.updated_at)))::int)));
 v_open:=v_open AND run.current_index<v_count;
 return jsonb_build_object(
 'active',true,'open',v_open,'paused',v_paused,'remaining',v_remaining,'index',run.current_index,
 'total',v_count,'question_seconds',v_per_question,'answer_seconds',greatest(1,least(30,coalesce((a.settings->>'answer_seconds')::int,8))),'score',run.score,'correct',run.correct_count,'finished',run.current_index>=v_count,
 'last_correct',NULL,'timed_out',false,'last_award',0,'last_answer',NULL,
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
CREATE FUNCTION qwiz_internal.arcade_write_required(p_room uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE a public.qwiz_room_activity%rowtype; v public.qwiz_arcade_runs%rowtype; md text;
BEGIN
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.org_next_rooms WHERE id=p_room AND phase='intermission') THEN RETURN false; END IF;
 md:=a.settings->>'arcade_mode';
 IF md IS NULL OR md NOT IN ('rocket','blitz','tug','captain','sequence_memory') THEN RETURN false; END IF;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position;
 IF NOT FOUND THEN RETURN true; END IF;
 IF md='blitz' AND EXISTS(SELECT 1 FROM public.qwiz_roulette_rounds x WHERE x.room_id=p_room AND x.card_position=a.card_position AND x.settled_at IS NULL AND x.betting_ends_at<=clock_timestamp()) THEN RETURN true; END IF;
 IF md='sequence_memory' THEN RETURN NOT EXISTS(SELECT 1 FROM public.qwiz_secret_code_sessions x WHERE x.room_id=p_room AND x.card_position=a.card_position); END IF;
 IF md IN ('rocket','captain') AND EXISTS(SELECT 1 FROM public.org_next_teams t WHERE t.room_id=p_room
   AND EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=p_room AND p.team_id=t.id AND p.joined_at<=v.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,v.card_position))
   AND ((md='rocket' AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_runner_players x WHERE x.room_id=p_room AND x.card_position=a.card_position AND x.team_id=t.id))
   OR (md='captain' AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_memory_players x WHERE x.room_id=p_room AND x.card_position=a.card_position AND x.team_id=t.id)))) THEN RETURN true; END IF;
 IF md='rocket' AND EXISTS(SELECT 1 FROM public.qwiz_arcade_runner_players rp WHERE rp.room_id=p_room AND rp.card_position=a.card_position AND rp.eliminated_at IS NULL
  AND clock_timestamp()<v.started_at+make_interval(secs=>public.qwiz_arcade_duration(a.settings,v.mode))
  AND clock_timestamp()>v.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(rp.cleared+1)+0.42)) THEN RETURN true; END IF;
 RETURN false;
END $$;
CREATE FUNCTION public.qwiz_party_arcade_read(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE snapshot jsonb; rid uuid;
BEGIN
 SELECT id INTO rid FROM public.org_next_rooms WHERE code=p_code;
 IF qwiz_internal.arcade_write_required(rid) THEN RETURN jsonb_build_object('_write_required',true); END IF;
 snapshot:=qwiz_internal.qwiz_roulette_snapshot_read(p_code);
 IF snapshot IS NOT NULL THEN RETURN snapshot; END IF;
 RETURN qwiz_internal.qwiz_arcade_state_read(p_code)||jsonb_build_object('vote',public.qwiz_boost_view(p_code),'extra',qwiz_internal.qwiz_arcade_extras_read(p_code));
END $$;
CREATE FUNCTION public.qwiz_arcade_prepare(p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE rid uuid;
BEGIN
 SELECT id INTO rid FROM public.org_next_rooms WHERE code=p_code AND phase='intermission';
 IF rid IS NULL OR NOT qwiz_internal.arcade_write_required(rid) THEN RETURN true; END IF;
 PERFORM 1 FROM public.org_next_rooms WHERE id=rid AND phase='intermission' FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN false; END IF;
 IF qwiz_internal.arcade_write_required(rid) THEN PERFORM public.qwiz_party_arcade(p_code); END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION qwiz_internal.qwiz_secret_code_state_read(text),qwiz_internal.qwiz_arcade_state_read(text),qwiz_internal.qwiz_roulette_snapshot_read(text),qwiz_internal.qwiz_arcade_extras_read(text),qwiz_internal.arcade_write_required(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.qwiz_party_arcade_read(text),public.qwiz_arcade_prepare(text),public.qwiz_geo_read(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_party_arcade_read(text),public.qwiz_arcade_prepare(text) TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.qwiz_geo_read(uuid) TO authenticated,service_role;

DO $check$
DECLARE rid uuid; qid uuid; owner uuid; tm uuid; actor uuid; v_code text:=upper(substr(md5(gen_random_uuid()::text),1,8)); mode text; snap jsonb; old jsonb; pos int:=0;
BEGIN
 BEGIN
  IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase<>'finished') THEN RAISE EXCEPTION 'Active room: deferred'; END IF;
  SELECT owner_id INTO owner FROM public.org_next_rooms LIMIT 1;
  SELECT user_id INTO actor FROM public.org_next_players WHERE user_id<>owner LIMIT 1;
  INSERT INTO public.org_next_quizzes(owner_id,title,questions) VALUES(owner,'Mini-game rollback fixture','[]') RETURNING id INTO qid;
  INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title) VALUES(qid,owner,v_code,'Mini-game rollback fixture') RETURNING id INTO rid;
  INSERT INTO public.org_next_teams(room_id,position,name) VALUES(rid,1,'Test') RETURNING id INTO tm;
  INSERT INTO public.org_next_players(room_id,user_id,name,team_id) VALUES(rid,actor,'Test player',tm);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  UPDATE public.org_next_rooms SET phase='intermission' WHERE id=rid;
  FOREACH mode IN ARRAY ARRAY['tug','captain','sequence_memory','blitz','rocket','russia_map'] LOOP
    pos:=pos+1;
    INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings,entered_at)
     VALUES(rid,pos,'Test','round',jsonb_build_object('arcade_mode',mode,'geo_modes',jsonb_build_array('identify'),'geo_count',3),clock_timestamp())
     ON CONFLICT(room_id) DO UPDATE SET card_position=excluded.card_position,settings=excluded.settings,entered_at=excluded.entered_at;
    IF mode='russia_map' THEN
      IF public.qwiz_geo_read(rid)->>'_write_required'<>'true' THEN RAISE EXCEPTION 'Geo init hint missing'; END IF;
      IF EXISTS(SELECT 1 FROM public.qwiz_geo_runs WHERE room_id=rid) THEN RAISE EXCEPTION 'Geo read initialized run'; END IF;
      old:=public.qwiz_geo_play(rid,NULL);
      snap:=public.qwiz_geo_read(rid);
      IF snap->>'active'<>'true' OR snap->'question' ? 'answer' OR snap->'question' IS DISTINCT FROM old->'question' THEN RAISE EXCEPTION 'Geo reader mismatch'; END IF;
    ELSE
      IF public.qwiz_party_arcade_read(v_code)->>'_write_required'<>'true' THEN RAISE EXCEPTION 'Arcade init hint missing %',mode; END IF;
      IF EXISTS(SELECT 1 FROM public.qwiz_arcade_runs WHERE room_id=rid AND card_position=pos) THEN RAISE EXCEPTION 'Read initialized %',mode; END IF;
      IF NOT public.qwiz_arcade_prepare(v_code) THEN RAISE EXCEPTION 'Prepare failed %',mode; END IF;
      snap:=public.qwiz_party_arcade_read(v_code);
      IF snap->>'mode' IS DISTINCT FROM mode OR snap ? '_write_required' THEN RAISE EXCEPTION 'Snapshot mismatch %',mode; END IF;
      IF mode='captain' AND (snap#>>'{extra,captain}')<>'true' THEN RAISE EXCEPTION 'Captain not initialized'; END IF;
      IF mode='sequence_memory' AND (snap#>'{secret_code,solution}') IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Secret solution revealed'; END IF;
      IF mode='blitz' AND (snap#>'{roulette,blocked_slots}') IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Roulette solution revealed'; END IF;
      IF NOT public.qwiz_arcade_prepare(v_code) THEN RAISE EXCEPTION 'Repeated prepare failed'; END IF;
      IF (SELECT count(*) FROM public.qwiz_arcade_runs WHERE room_id=rid AND card_position=pos)<>1 THEN RAISE EXCEPTION 'Duplicate run %',mode; END IF;
    END IF;
  END LOOP;
  RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='rollback fixture';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN
  IF SQLERRM<>'rollback fixture' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.org_next_rooms r WHERE r.code=v_code) THEN RAISE EXCEPTION 'Fixture persisted'; END IF;
END $check$;
