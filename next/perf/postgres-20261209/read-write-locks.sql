-- PostgreSQL P0 follow-up: additive pure snapshots, shorter completion/award work.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='45s';
DO $guard$ BEGIN
 IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase<>'finished') THEN RAISE EXCEPTION 'Active room: deferred'; END IF;
 IF md5(pg_get_functiondef('public.org_next_state(text)'::regprocedure)) <> '0739ff1e86f3ac299b019af94b41b091' THEN RAISE EXCEPTION 'Unexpected function org_next_state'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_arcade_question_milestone()'::regprocedure)) <> 'fe13a561ea65de09844f5d5ddf56c95a' THEN RAISE EXCEPTION 'Unexpected function qwiz_arcade_question_milestone'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_party_projection(text)'::regprocedure)) <> '75ec1a32cd34be246251793b145be514' THEN RAISE EXCEPTION 'Unexpected function qwiz_party_projection'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_party_state(text)'::regprocedure)) <> '55545d83e5ac8459546937151c1ad22f' THEN RAISE EXCEPTION 'Unexpected function qwiz_party_state'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_public_screen(text)'::regprocedure)) <> '7db5b68306b73d9c575a87ad0ec47726' THEN RAISE EXCEPTION 'Unexpected function qwiz_public_screen'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_stage_everyone_done(uuid)'::regprocedure)) <> 'c31e587a053bb80d482914887be27dd9' THEN RAISE EXCEPTION 'Unexpected function qwiz_stage_everyone_done'; END IF;
END $guard$;
CREATE SCHEMA qwiz_internal;
REVOKE ALL ON SCHEMA qwiz_internal FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION qwiz_internal.org_next_state_read(p_code text)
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
end $function$;

CREATE OR REPLACE FUNCTION qwiz_internal.qwiz_public_screen_read(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype;q jsonb;total int;activity jsonb;metrics jsonb;reveal boolean;final_card jsonb;
begin
 if p_code is null or p_code !~ '^[A-F0-9]{8}$' then raise exception 'Неверный код';end if;
 select * into r from public.org_next_rooms where code=p_code;
 if not found then raise exception 'Комната не найдена';end if;
 select jsonb_array_length(x.questions),case when r.question_index>=0 then x.questions->r.question_index else null end into total,q from public.org_next_quizzes x where x.id=r.quiz_id;
 if r.phase='intermission' then
  select jsonb_build_object('type',a.kind,'title',case when a.kind='card_intro' then public.qwiz_card_intro_title(r.id,a.card_position) else a.title end,'icon',case when a.kind='card_intro' then coalesce(a.settings->>'queued_icon','flag') else '◉' end,'sound',coalesce(a.settings->>'sound','none'),'settings',jsonb_build_object('arcade_mode',coalesce(a.settings->>'arcade_mode',a.settings->'queued_settings'->>'arcade_mode'),'arcade_seconds',coalesce(a.settings->>'arcade_seconds',a.settings->'queued_settings'->>'arcade_seconds'))) into activity from public.qwiz_room_activity a where a.room_id=r.id;
 elsif r.phase='countdown' then
  select rb.timeline->coalesce((q->>'round_index')::int,0) into final_card from public.qwiz_room_builds rb where rb.room_id=r.id;
  if final_card is not null then
   activity:=jsonb_build_object('type','round_intro','title',public.qwiz_card_intro_title(r.id,coalesce((q->>'round_index')::int,0)),
    'icon',coalesce(final_card->>'icon','round'),'settings',final_card->'settings');
  end if;
 elsif r.phase='finished' then
  select rb.timeline->(jsonb_array_length(rb.timeline)-1) into final_card from public.qwiz_room_builds rb where rb.room_id=r.id;
  activity:=jsonb_build_object('type','finale','title',coalesce(final_card->>'title','Финал игры'),'sound',coalesce(final_card->'settings'->>'sound','fanfare'));
 end if;
 reveal:=r.phase in ('result','finished') or exists(select 1 from public.qwiz_room_activity x where x.room_id=r.id and r.phase='intermission' and x.kind='round_stats') or coalesce(activity->>'type','') in ('team_stats','player_stats');
 metrics:=public.qwiz_screen_metrics(r.id,r.question_index,reveal,r.phase='finished');
 return jsonb_build_object('code',r.code,'title',r.title,'phase',r.phase,'index',r.question_index,'total',total,
 'server_now',clock_timestamp(),'ends_at',case when r.phase='intermission' then
 (select a.entered_at+make_interval(secs=>case when a.kind='card_intro'
 then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10)))
 when a.kind='intro' then 9 when a.kind='round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7)))
 else 5 end)
 from public.qwiz_room_activity a where a.room_id=r.id and a.kind in ('card_intro','round_stats','intro'))
 else r.ends_at end,'duration',case when r.phase='result' then greatest(5,least(30,coalesce((q->>'answer_duration')::int,10))) else coalesce((q->>'duration')::int,30) end,
 'question',case when r.phase in ('question','result') then public.qwiz_flag_memory_view(q-'correct'-'solution'-'explanation',r.phase,r.ends_at) else null end,
 'answer',case when r.phase='result' then public.qwiz_answer_display(q) else null end,
 'activity',activity,'round_results',case when r.phase='intermission' and exists(select 1 from public.qwiz_room_activity x where x.room_id=r.id and x.kind='round_stats')
  then public.qwiz_round_results(r.id,(select x.card_position from public.qwiz_room_activity x where x.room_id=r.id)) else null end,
 'round_sound',q->>'round_sound',
 'lobby_teams',case when r.phase='lobby' then (select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'position',t.position,'name',t.name,'members',(select count(*) from public.org_next_players p where p.team_id=t.id)) order by t.position),'[]'::jsonb) from public.org_next_teams t where t.room_id=r.id) else '[]'::jsonb end)||metrics;
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_party_state_read(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; r uuid; left_ms bigint; penalty jsonb;
begin
 s:=qwiz_internal.org_next_state_read(p_code);
 r:=(s->>'room_id')::uuid;
 s:=jsonb_set(s,'{public_stats,teams}',public.qwiz_boost_teams(s#>'{public_stats,teams}',r,coalesce((s->>'index')::int,-1)),true);
 select p.remaining_ms into left_ms from public.qwiz_room_pauses p where p.room_id=r;
 if left_ms is not null and left_ms>=0 then
   s:=jsonb_set(s,'{ends_at}',to_jsonb(clock_timestamp()+make_interval(secs=>left_ms/1000.0)),true);
   -- Guest state: never reveal memory choices before the frozen study interval ends.
   if s->>'phase'='question'
     and coalesce((s->>'host')::boolean,false)=false
     and jsonb_typeof(s->'question')='object' then
     s:=jsonb_set(s,'{question}',public.qwiz_flag_memory_view(
       s->'question','question',(s->>'ends_at')::timestamptz),true);
   end if;
 end if;
 s:=public.qwiz_cinema_snapshot(s,r);
 IF NOT coalesce((s->>'host')::boolean,false) AND s#>>'{question,kind}'='video' THEN
  s:=s#-'{question,media_url}';
 END IF;
 IF coalesce((s->>'host')::boolean,false) AND EXISTS(SELECT 1 FROM public.org_next_rooms x WHERE x.id=r AND x.owner_id=(SELECT auth.uid())) THEN
  s:=s||jsonb_build_object('cinema_control_key',(SELECT k.control_key FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=r));
 END IF;

 IF s->>'phase'='question' AND NOT coalesce((s->>'host')::boolean,false) THEN
  penalty:=public.qwiz_penalty_for_question(r,(s#>>'{me,team_id}')::uuid,(s->>'index')::int);
  IF penalty IS NOT NULL THEN
   s:=s||jsonb_build_object('penalty',penalty);
   IF penalty->>'kind'='time_fog' THEN
    IF s->>'ends_at' IS NOT NULL THEN
     s:=jsonb_set(s,'{ends_at}',to_jsonb((s->>'ends_at')::timestamptz-make_interval(secs=>(penalty->>'cut_seconds')::double precision)),true);
    END IF;
    s:=jsonb_set(s,'{duration}',to_jsonb(greatest(1,coalesce((s->>'duration')::numeric,30)-(penalty->>'cut_seconds')::numeric)),true);
   END IF;
  END IF;
 END IF;
 return s||jsonb_build_object('roulette_skip',public.qwiz_roulette_skipped(r,(s->'me'->>'id')::uuid,public.qwiz_roulette_current_card(r)))||jsonb_build_object('team_effects',public.qwiz_team_effect_history(r,coalesce((s->>'host')::boolean,false)),'team_lobby',public.qwiz_lobby_view(r,false))||jsonb_build_object('control_revision',case when coalesce((s->>'host')::boolean,false) then public.qwiz_control_revision(r) else null end,'paused',left_ms is not null,
  'has_geo_round',exists(select 1 from public.qwiz_room_builds rb,
     jsonb_array_elements(rb.timeline) card
     where rb.room_id=r and card->'settings'->>'arcade_mode'='russia_map'),
  'has_arcade_round',exists(select 1 from public.qwiz_room_builds rb
     cross join lateral jsonb_array_elements(rb.timeline) card
     where rb.room_id=r
       and card->>'type' in ('round','bonus','duel')
       and card->'settings'->>'arcade_mode' in ('blitz','captain','tug','sequence_memory')));
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_party_projection_read(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  s jsonb;
  r public.org_next_rooms%rowtype;
  left_ms bigint;
BEGIN
  s:=qwiz_internal.qwiz_public_screen_read(p_code);
  SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
  IF NOT FOUND THEN RETURN s; END IF;

  s:=jsonb_set(s,'{teams}',
    public.qwiz_boost_teams(s->'teams',r.id,coalesce((s->>'index')::int,-1)),true);
  SELECT p.remaining_ms INTO left_ms
  FROM public.qwiz_room_pauses p WHERE p.room_id=r.id;
  IF left_ms IS NOT NULL AND left_ms>=0 THEN
    s:=jsonb_set(s,'{ends_at}',
      to_jsonb(clock_timestamp()+make_interval(secs=>left_ms/1000.0)),true);
    -- Apply memory redaction to the frozen deadline before returning public state.
    IF s->>'phase'='question' AND jsonb_typeof(s->'question')='object' THEN
      s:=jsonb_set(s,'{question}',public.qwiz_flag_memory_view(
        s->'question','question',(s->>'ends_at')::timestamptz),true);
    END IF;
  END IF;

  IF s->>'phase' = 'result' THEN
    -- Result is controlled by the DB room phase. q.options contain any
    -- image_url records; s.answer comes from qwiz_answer_display.
    -- Never expose solution keys on either phase.
    IF jsonb_typeof(s->'question')='object' THEN
      s:=jsonb_set(s,'{question}',(s->'question') -
        'correct'::text-'solution'::text-'option_labels'::text,true);
    END IF;
  ELSE
    IF jsonb_typeof(s->'question')='object' THEN
      s:=jsonb_set(s,'{question}',(s->'question') -
        'correct'::text-'solution'::text -
        'option_labels'::text,true);
    END IF;
    s:=s-'answer';
  END IF;

  s:=public.qwiz_cinema_snapshot(s,r.id);
  RETURN s||jsonb_build_object('team_lobby',public.qwiz_lobby_view(r.id,true))||jsonb_build_object('paused',left_ms IS NOT NULL,
    'screen_settings',coalesce(
      (SELECT jsonb_build_object('sound_enabled',p.sound_enabled,'volume',p.volume,'music_enabled',p.music_enabled)
       FROM public.qwiz_projector_preferences p WHERE p.room_id=r.id),
      jsonb_build_object('sound_enabled',true,'volume',45)));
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
   -- Most submissions are not the final answer. Find one outstanding
   -- eligible participant and stop, rather than counting the entire roster.
   IF EXISTS (
     SELECT 1 FROM public.org_next_players p
     WHERE p.room_id=p_room AND p.team_id IS NOT NULL
       AND NOT EXISTS(SELECT 1 FROM public.org_next_answers ans
         WHERE ans.room_id=p_room AND ans.question_index=r.question_index AND ans.player_id=p.id)
       AND public.qwiz_answer_eligible(p_room,p.id,r.question_index)
       AND NOT coalesce(r.ends_at IS NOT NULL AND
         (public.qwiz_penalty_for_question(p_room,p.team_id,r.question_index)->>'kind')='time_fog'
         AND clock_timestamp()>=r.ends_at-make_interval(secs=>((public.qwiz_penalty_for_question(p_room,p.team_id,r.question_index))->>'cut_seconds')::double precision),false)
   ) THEN RETURN false; END IF;
   -- Preserve the old requirement that at least one participant is eligible.
   RETURN EXISTS(SELECT 1 FROM public.org_next_players p
     WHERE p.room_id=p_room AND p.team_id IS NOT NULL
       AND public.qwiz_answer_eligible(p_room,p.id,r.question_index));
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

CREATE OR REPLACE FUNCTION public.qwiz_arcade_question_milestone()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_team uuid; v_distinct integer;
begin
 if new.correct is distinct from true then return new;end if;
 select p.team_id into v_team from public.org_next_players p where p.id=new.player_id and p.room_id=new.room_id;
 if v_team is null then return new;end if;
 -- Once all milestones are credited, avoid rescanning all historic answers.
 IF (SELECT count(*) FROM public.qwiz_arcade_achievements a
     WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team
       AND a.code IN ('knowledge_3','knowledge_7','knowledge_12'))=3 THEN RETURN NEW; END IF;
 select count(distinct a.question_index)::integer into v_distinct
 from public.org_next_answers a
 join public.org_next_players p on p.id=a.player_id and p.room_id=a.room_id
 where a.room_id=new.room_id and p.team_id=v_team and a.correct;
 if v_distinct>=3 AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_achievements a WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team AND a.code='knowledge_3') then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_3','Первые три верных вопроса',10);end if;
 if v_distinct>=7 AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_achievements a WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team AND a.code='knowledge_7') then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_7','Знатоки семи вопросов',15);end if;
 if v_distinct>=12 AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_achievements a WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team AND a.code='knowledge_12') then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_12','Интеллектуальный марафон',20);end if;
 return new;
end $function$;
REVOKE ALL ON FUNCTION qwiz_internal.org_next_state_read(text),qwiz_internal.qwiz_public_screen_read(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.qwiz_party_state_read(text),public.qwiz_party_projection_read(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_party_state_read(text) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.qwiz_party_projection_read(text) TO anon,authenticated,service_role;
-- Compatibility: existing clients still call old RPCs until explicitly migrated.
DO $verify$
DECLARE rec record; a jsonb;b jsonb;old_sub text:=current_setting('request.jwt.claim.sub',true);old_claims text:=current_setting('request.jwt.claims',true);
BEGIN
 FOR rec IN SELECT code FROM public.org_next_rooms LOOP
  a:=public.qwiz_party_projection(rec.code)-'server_now';
  b:=public.qwiz_party_projection_read(rec.code)-'server_now';
  IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'Projection mismatch'; END IF;
 END LOOP;
 FOR rec IN SELECT p.user_id,r.code FROM public.org_next_players p JOIN public.org_next_rooms r ON r.id=p.room_id LOOP
  PERFORM set_config('request.jwt.claim.sub',rec.user_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',rec.user_id,'role','authenticated')::text,true);
  a:=public.qwiz_party_state(rec.code)-'server_now';
  b:=public.qwiz_party_state_read(rec.code)-'server_now';
  IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'Player snapshot mismatch'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
END $verify$;
