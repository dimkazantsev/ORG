-- Three new sabotage effects; legacy point deductions remain historical.
ALTER TABLE public.qwiz_round_boosts ADD COLUMN IF NOT EXISTS first_question integer, ADD COLUMN IF NOT EXISTS penalty_seed uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.qwiz_round_boosts DROP CONSTRAINT qwiz_round_boosts_choice_check;
ALTER TABLE public.qwiz_round_boosts ADD CONSTRAINT qwiz_round_boosts_choice_check CHECK(choice IN ('headstart','teamwork','momentum','fog','storm','drain','time_fog','blind_zone','resource_intercept'));
ALTER TABLE public.qwiz_bonus_ballots DROP CONSTRAINT qwiz_bonus_ballots_choice_check;
ALTER TABLE public.qwiz_bonus_ballots ADD CONSTRAINT qwiz_bonus_ballots_choice_check CHECK(choice IN ('support','sabotage','headstart','teamwork','momentum','fog','storm','drain','time_fog','blind_zone','resource_intercept'));
-- A private random seed fixes the pair for each team and question; no solution is consulted.
CREATE OR REPLACE FUNCTION public.qwiz_penalty_for_question(p_room uuid,p_team uuid,p_index integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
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
   IF coalesce(q->>'kind','single') NOT IN ('single','boolean','flag','portrait','image','audio','video','map','poll') OR jsonb_typeof(q->'options') IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
   n:=jsonb_array_length(q->'options'); IF n<2 THEN CONTINUE; END IF;
   SELECT count(*) INTO elapsed FROM generate_series(b.first_question,p_index) i
   WHERE coalesce(qs->i->>'kind','single') IN ('single','boolean','flag','portrait','image','audio','video','map','poll')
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
END $$;
REVOKE ALL ON FUNCTION public.qwiz_penalty_for_question(uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.qwiz_boost_lock(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a public.qwiz_room_activity%rowtype;v public.qwiz_arcade_runs%rowtype;
 r public.org_next_rooms%rowtype;tl jsonb;qs jsonb;target int;idx int;
 leader uuid;recipient uuid;chosen_effect text;strategy text;members int;votes int;
BEGIN
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.settings->>'arcade_mode' NOT IN ('rocket','blitz','tug','captain','sequence_memory') THEN RETURN;END IF;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position FOR UPDATE;
 IF NOT FOUND THEN RETURN;END IF;
 PERFORM public.qwiz_arcade_finalize(p_room,a.card_position);
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position;
 IF v.winner_team IS NULL OR NOT public.qwiz_bonus_eligible(p_room,a.card_position)
 OR EXISTS(SELECT 1 FROM public.qwiz_round_boosts WHERE room_id=p_room AND card_position=a.card_position) THEN RETURN;END IF;
 SELECT count(*) INTO members FROM public.qwiz_bonus_voters(p_room,a.card_position);
 strategy:=public.qwiz_bonus_strategy(p_room,a.card_position);
 IF strategy IS NULL THEN RETURN;END IF;
 SELECT ballot.choice,count(*) INTO chosen_effect,votes FROM public.qwiz_bonus_ballots AS ballot
 JOIN public.qwiz_bonus_voters(p_room,a.card_position) e ON e.player_id=ballot.player_id AND e.team_id=ballot.team_id
 WHERE ballot.room_id=p_room AND ballot.card_position=a.card_position AND ballot.team_id=v.winner_team AND ballot.vote_phase='option'
 AND ((strategy='support' AND ballot.choice IN ('headstart','teamwork','momentum'))
 OR (strategy='sabotage' AND ballot.choice IN ('time_fog','blind_zone','resource_intercept')))
 GROUP BY ballot.choice ORDER BY count(*) DESC,ballot.choice LIMIT 1;
 IF votes IS NULL OR votes<=members/2 THEN RETURN;END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 SELECT b.timeline,q.questions INTO tl,qs FROM public.qwiz_room_builds b
 JOIN public.org_next_quizzes q ON q.id=r.quiz_id WHERE b.room_id=p_room;
 IF tl IS NULL THEN RETURN;END IF;
 FOR idx IN a.card_position+1..jsonb_array_length(tl)-1 LOOP
 IF tl->idx->>'type'='round' AND coalesce(tl->idx->'settings'->>'arcade_mode','')<>'russia_map' THEN
 target:=coalesce((tl->idx->>'first_question')::int,r.question_index+1);EXIT;END IF; END LOOP;
 IF target IS NULL OR qs->target IS NULL THEN RETURN;END IF;
 recipient:=v.winner_team;
 IF strategy='sabotage' THEN
  SELECT team_id INTO recipient FROM public.qwiz_arcade_rank(p_room,a.card_position)
   WHERE team_id<>v.winner_team ORDER BY place LIMIT 1;
 END IF;
 IF recipient IS NULL THEN RETURN;END IF;
 INSERT INTO public.qwiz_round_boosts(room_id,card_position,team_id,choice,round_index)
 VALUES(p_room,a.card_position,recipient,chosen_effect,coalesce((qs->target->>'round_index')::int,0))
 ON CONFLICT DO NOTHING;
END $function$
;
CREATE OR REPLACE FUNCTION public.qwiz_vote_boost(p_room uuid, p_choice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype;a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype;p public.org_next_players%rowtype;
 seconds integer;elapsed numeric;stage text;strategy text;vote_window integer;first_window integer;members integer;strategy_votes integer;
BEGIN
 perform public.qwiz_roulette_assert_active(p_room);
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Войдите в игру';END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR r.phase<>'intermission' OR public.qwiz_party_paused(p_room) THEN RAISE EXCEPTION 'Голосование завершено или на паузе';END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position;
 IF NOT FOUND THEN RAISE EXCEPTION 'Нет соревнования';END IF;
 seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
 elapsed:=extract(epoch FROM clock_timestamp()-public.qwiz_arcade_vote_start(p_room,a.card_position));
 vote_window:=public.qwiz_bonus_window(p_room,a.card_position);
 first_window:=ceil(vote_window*0.46)::integer;
 IF elapsed<0 OR elapsed>=vote_window OR NOT public.qwiz_bonus_eligible(p_room,a.card_position) THEN
   RAISE EXCEPTION 'Сейчас нельзя голосовать';END IF;
 strategy:=public.qwiz_bonus_strategy(p_room,a.card_position);
 SELECT count(*) INTO members FROM public.qwiz_bonus_voters(p_room,a.card_position);
 SELECT count(*) INTO strategy_votes FROM public.qwiz_bonus_ballots WHERE room_id=p_room
   AND card_position=a.card_position AND team_id=v.winner_team AND vote_phase='strategy';
 stage:=CASE WHEN elapsed>=first_window OR
     (strategy IS NOT NULL AND EXISTS (SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position))
       AND NOT EXISTS (
         SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position) e
         WHERE NOT EXISTS (SELECT 1 FROM public.qwiz_bonus_ballots ballot
           WHERE ballot.room_id=r.id AND ballot.card_position=a.card_position
           AND ballot.team_id=e.team_id AND ballot.player_id=e.player_id AND ballot.vote_phase='strategy')
       )) THEN 'option' ELSE 'strategy' END;
 IF stage='strategy' AND p_choice NOT IN ('support','sabotage') THEN RAISE EXCEPTION 'Сначала выберите стратегию';END IF;
 IF stage='option' AND (strategy IS NULL OR
  (strategy='support' AND p_choice NOT IN ('headstart','teamwork','momentum')) OR
  (strategy='sabotage' AND p_choice NOT IN ('time_fog','blind_zone','resource_intercept')))
 THEN RAISE EXCEPTION 'Нужно выбрать вариант одобренной стратегии';END IF;
 IF stage='strategy' AND p_choice='sabotage' AND NOT EXISTS(
   SELECT 1 FROM public.org_next_teams other_team
   WHERE other_team.room_id=p_room AND other_team.id<>v.winner_team
 ) THEN RAISE EXCEPTION 'Нет команды-соперника: выберите усиление своей команды'; END IF;
 SELECT * INTO p FROM public.org_next_players x WHERE x.room_id=p_room AND
 (x.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
 WHERE d.room_id=p_room AND d.player_id=x.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 IF p.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.qwiz_bonus_voters(p_room,a.card_position) e WHERE e.player_id=p.id) THEN RAISE EXCEPTION 'Голосуют допущенные участники команды-победителя';END IF;
 INSERT INTO public.qwiz_bonus_ballots(room_id,card_position,team_id,player_id,vote_phase,choice)
 VALUES(p_room,a.card_position,p.team_id,p.id,stage,p_choice)
 ON CONFLICT(room_id,card_position,player_id,vote_phase) DO UPDATE SET choice=excluded.choice,voted_at=clock_timestamp();
 BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
 IF public.qwiz_bonus_vote_complete(p_room,a.card_position) THEN PERFORM public.qwiz_tick(r.code); END IF;
 RETURN jsonb_build_object('ok',true,'stage',stage,'choice',p_choice);
END $function$
;
CREATE OR REPLACE FUNCTION public.qwiz_apply_round_boost()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE current_round int;b public.qwiz_round_boosts%rowtype;members int;points int;prior int;winner uuid;
BEGIN
 IF new.phase<>'question' OR (old.phase='question' AND old.question_index=new.question_index) THEN RETURN new;END IF;
 SELECT coalesce((q.questions->new.question_index->>'round_index')::int,0)
 INTO current_round FROM public.org_next_quizzes q WHERE q.id=new.quiz_id;
 FOR b IN SELECT * FROM public.qwiz_round_boosts WHERE room_id=new.id AND round_index=current_round AND applied_at IS NULL FOR UPDATE LOOP
 SELECT count(*) INTO members FROM public.org_next_players WHERE team_id=b.team_id;
 SELECT score INTO prior FROM public.org_next_teams WHERE id=b.team_id FOR UPDATE;
 IF b.choice IN ('time_fog','blind_zone') THEN
  UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),first_question=new.question_index,points_awarded=0
  WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
  CONTINUE;
 END IF;
 IF b.choice='resource_intercept' THEN
  SELECT winner_team INTO winner FROM public.qwiz_arcade_runs WHERE room_id=new.id AND card_position=b.card_position;
  IF winner IS NOT NULL AND winner<>b.team_id AND EXISTS(SELECT 1 FROM public.org_next_teams WHERE id=winner AND room_id=new.id) THEN
   points:=least(10,greatest(0,coalesce(prior,0)/10));
   UPDATE public.org_next_teams SET score=score-points WHERE id=b.team_id AND room_id=new.id;
   UPDATE public.org_next_teams SET score=score+points WHERE id=winner AND room_id=new.id;
   UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),points_awarded=-points,first_question=new.question_index
   WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
  ELSE
   UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),points_awarded=0 WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
  END IF;
  CONTINUE;
 END IF;
 points:=CASE b.choice WHEN 'headstart' THEN 12 WHEN 'teamwork' THEN least(24,3*members)
 WHEN 'momentum' THEN least(30,greatest(5,round(coalesce(prior,0)*0.15)::int))
 WHEN 'fog' THEN -5 WHEN 'storm' THEN -8 WHEN 'drain' THEN -12 ELSE 0 END;
 UPDATE public.org_next_teams SET score=greatest(0,score+points) WHERE id=b.team_id AND room_id=new.id;
 UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),points_awarded=CASE WHEN points<0 THEN -least(-points,coalesce(prior,0)) ELSE points END
 WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
 END LOOP;
 RETURN new;
END $function$
;
CREATE OR REPLACE FUNCTION public.qwiz_boost_teams(p_teams jsonb, p_room uuid, p_index integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT coalesce(jsonb_agg(t.row||CASE WHEN b.choice IS NULL THEN '{}'::jsonb
 ELSE jsonb_build_object('boost',jsonb_build_object(
   'title',CASE b.choice
    WHEN 'headstart' THEN 'Фора +12'
    WHEN 'teamwork' THEN 'Командный рывок'
    WHEN 'momentum' THEN 'Импульс +15%'
    WHEN 'fog' THEN 'Туман −5'
    WHEN 'storm' THEN 'Шторм −8'
    WHEN 'drain' THEN 'Потеря −12'
    WHEN 'time_fog' THEN 'Туман времени'
    WHEN 'blind_zone' THEN 'Слепая зона'
    WHEN 'resource_intercept' THEN 'Перехват ресурсов'
    ELSE b.choice END,
   'tone',CASE WHEN b.choice IN ('fog','storm','drain','time_fog','blind_zone','resource_intercept') THEN 'harm' ELSE 'boost' END,
   'points',b.points_awarded)) END ORDER BY t.n),'[]'::jsonb)
FROM jsonb_array_elements(coalesce(p_teams,'[]'::jsonb)) WITH ORDINALITY t(row,n)
LEFT JOIN LATERAL (
 SELECT choice,points_awarded FROM public.qwiz_round_boosts x
 JOIN public.org_next_rooms rr ON rr.id=x.room_id
 JOIN public.org_next_quizzes q ON q.id=rr.quiz_id
 WHERE x.room_id=p_room AND x.team_id=(t.row->>'id')::uuid
  AND x.round_index=coalesce((q.questions->greatest(p_index,0)->>'round_index')::int,0)
 ORDER BY x.card_position DESC LIMIT 1
) b ON true;
$function$
;
CREATE OR REPLACE FUNCTION public.qwiz_round_results(p_room uuid, p_card integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT CASE WHEN EXISTS(SELECT 1 FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=p_card) THEN public.qwiz_roulette_round_results(p_room,p_card) ELSE (WITH card AS (
 SELECT coalesce(rb.timeline->p_card->'settings'->>'arcade_mode','') mode
 FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room
), room_questions AS (
 SELECT q.questions FROM public.org_next_rooms rm JOIN public.org_next_quizzes q ON q.id=rm.quiz_id WHERE rm.id=p_room
), answers AS (
 SELECT a.player_id,p.team_id,a.points,a.correct FROM public.org_next_answers a
 JOIN public.org_next_players p ON p.id=a.player_id AND p.room_id=a.room_id CROSS JOIN room_questions rq
 WHERE a.room_id=p_room AND coalesce((rq.questions->a.question_index->>'round_index')::int,0)=p_card
), player_scores AS (
 SELECT p.id,p.name,p.team_id,coalesce(sum(a.points),0)::int question_points,
 coalesce((SELECT g.score FROM public.qwiz_geo_runs g WHERE g.room_id=p_room AND g.player_id=p.id AND g.card_position=p_card),0)::int map_points,
 coalesce((SELECT c.clicks FROM public.qwiz_arcade_clicks c WHERE c.room_id=p_room AND c.player_id=p.id AND c.card_position=p_card),0)::int taps,
 coalesce((SELECT round(rank.points)::int
    FROM public.qwiz_arcade_memory_players mp JOIN public.qwiz_arcade_rank(p_room,p_card) rank
     ON rank.team_id=mp.team_id
    WHERE mp.room_id=p_room AND mp.card_position=p_card AND mp.player_id=p.id
    LIMIT 1),0)::int memory_points,
 coalesce((SELECT CASE WHEN (ar.option_order->>cv.choice)::int=(q.solution->>'correct')::int
    THEN coalesce((SELECT greatest(0,least(10,(rb.timeline->p_card->'settings'->>'arcade_score_points')::integer))
           FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room),10) ELSE 0 END
    FROM public.qwiz_consensus_votes cv
    JOIN public.qwiz_arcade_runs ar ON ar.room_id=cv.room_id AND ar.card_position=cv.card_position
    JOIN public.qwiz_bank q ON q.id=ar.question_id
    WHERE cv.room_id=p_room AND cv.card_position=p_card AND cv.player_id=p.id),0)::int consensus_points,
 coalesce((SELECT sc.points FROM public.qwiz_secret_code_answers sc WHERE sc.room_id=p_room AND sc.card_position=p_card AND sc.player_id=p.id),0)::int secret_points,
 coalesce((SELECT sc.exact FROM public.qwiz_secret_code_answers sc WHERE sc.room_id=p_room AND sc.card_position=p_card AND sc.player_id=p.id),0)::int secret_exact,
 count(a.player_id)::int answers,count(*) FILTER(WHERE a.correct)::int correct
 FROM public.org_next_players p LEFT JOIN answers a ON a.player_id=p.id WHERE p.room_id=p_room
 GROUP BY p.id,p.name,p.team_id
), team_scores AS (
 SELECT t.id,t.name,t.score AS total_score,
 coalesce(sum(p.question_points),0)::int question_points,coalesce(sum(p.map_points),0)::int map_points,
 coalesce((SELECT ar.points FROM public.qwiz_arcade_rank(p_room,p_card) ar WHERE ar.team_id=t.id),0)::numeric arcade_points,
 coalesce((SELECT CASE WHEN ar.winner_team=t.id THEN greatest(0,least(200,coalesce(
    (rb.timeline->p_card->'settings'->>'arcade_score_points')::integer,0))) ELSE 0 END
    FROM public.qwiz_arcade_runs ar JOIN public.qwiz_room_builds rb ON rb.room_id=ar.room_id
    WHERE ar.room_id=p_room AND ar.card_position=p_card),0)::int win_points,
 coalesce((SELECT CASE WHEN
  public.qwiz_consensus_choice(p_room,p_card,t.id) IS NOT NULL
  AND (ar.option_order->>public.qwiz_consensus_choice(p_room,p_card,t.id))::int=(q.solution->>'correct')::int
  THEN coalesce((SELECT greatest(0,least(10,(rb.timeline->p_card->'settings'->>'arcade_score_points')::integer))
      FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room),10) ELSE 0 END FROM public.qwiz_arcade_runs ar
  JOIN public.qwiz_bank q ON q.id=ar.question_id
  WHERE ar.room_id=p_room AND ar.card_position=p_card AND ar.mode='blitz'),0)::int blitz_points,
 coalesce((SELECT count(*) FROM public.qwiz_consensus_votes cv WHERE cv.room_id=p_room AND cv.card_position=p_card AND cv.team_id=t.id),0)::int consensus_votes_count,
 coalesce(sum(p.taps),0)::int taps,coalesce(sum(p.answers),0)::int answers,coalesce(sum(p.correct),0)::int correct
 FROM public.org_next_teams t LEFT JOIN player_scores p ON p.team_id=t.id WHERE t.room_id=p_room GROUP BY t.id,t.name,t.score
), info AS (SELECT coalesce((SELECT mode FROM card),'') mode)
SELECT jsonb_build_object('mode',info.mode,
 'team_unit',case when info.mode in ('tug','captain','blitz','sequence_memory') then 'баллы рейтинга' else 'баллы за вопросы' end,
 'player_unit','баллы за вопросы',
 'metric_unit',case info.mode when 'tug' then 'нажатия' when 'rocket' then 'препятствия' when 'captain' then 'результат мэмори' when 'blitz' then 'голосов' when 'sequence_memory' then 'средний балл' else null end,
 'teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'score',case
    when info.mode='russia_map' then map_points
    when info.mode='blitz' then blitz_points
    when info.mode in ('tug','captain','sequence_memory') then win_points
    when info.mode='rocket' then 0
    else question_points end,'metric',case when info.mode='blitz' then consensus_votes_count when info.mode in ('rocket','tug','captain','sequence_memory') then arcade_points else null end,'total_score',total_score,'answers',answers,'correct',correct)
 ORDER BY (case when info.mode='russia_map' then map_points::numeric
 when info.mode='blitz' then blitz_points::numeric when info.mode in ('rocket','tug','captain','sequence_memory') then arcade_points else question_points::numeric end) DESC,name)
 FROM team_scores),'[]'::jsonb),
 'players',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'nickname',name,'team_id',team_id,'team_name',(SELECT tt.name FROM public.org_next_teams tt WHERE tt.id=player_scores.team_id),'score',case
    when info.mode='russia_map' then map_points
    when info.mode='blitz' then consensus_points
    when info.mode='sequence_memory' then secret_points
    when info.mode in ('rocket','tug','captain') then 0
    else question_points end,'metric',case when info.mode='sequence_memory' then secret_exact
    when info.mode='captain' then memory_points when info.mode in ('rocket','tug') then taps else null end,'answers',answers,'correct',correct)
 ORDER BY (case when info.mode='russia_map' then map_points
 when info.mode='sequence_memory' then secret_exact
    when info.mode='captain' then memory_points
 when info.mode='blitz' then consensus_points when info.mode in ('rocket','tug') then taps when info.mode='sequence_memory' then secret_points else question_points end) DESC,name)
 FROM player_scores),'[]'::jsonb),
 'reward',(SELECT jsonb_build_object('choice',b.choice,'target',t.name,
 'tone',case when b.choice in ('fog','storm','drain','time_fog','blind_zone','resource_intercept') then 'harm' else 'boost' end,
 'title',case b.choice when 'headstart' then 'Фора +12'
  when 'teamwork' then 'Командный рывок'
  when 'momentum' then 'Импульс'
  when 'fog' then 'Туман соперника'
  when 'storm' then 'Штормовой заслон'
  when 'drain' then 'Энергетический отток'
    WHEN 'time_fog' THEN 'Туман времени'
    WHEN 'blind_zone' THEN 'Слепая зона'
    WHEN 'resource_intercept' THEN 'Перехват ресурсов'
  else 'Командное преимущество' end,
 'pending',b.applied_at is null)
 FROM public.qwiz_round_boosts b JOIN public.org_next_teams t ON t.id=b.team_id
 WHERE b.room_id=p_room AND b.card_position=p_card ORDER BY b.team_id LIMIT 1))
FROM info) END;
$function$
;
CREATE OR REPLACE FUNCTION public.qwiz_party_state(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; r uuid; left_ms bigint; penalty jsonb;
begin
 s:=public.org_next_state(p_code);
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
end $function$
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
   SELECT count(*)::int,count(*) FILTER (WHERE ans.player_id IS NOT NULL OR
     (r.ends_at IS NOT NULL AND (penalty.data->>'kind')='time_fog' AND clock_timestamp()>=r.ends_at-make_interval(secs=>(penalty.data->>'cut_seconds')::double precision)))::int INTO eligible,answered
   FROM eligible_players ep
   JOIN public.org_next_players pl ON pl.id=ep.id
   LEFT JOIN LATERAL (SELECT public.qwiz_penalty_for_question(p_room,pl.team_id,r.question_index) AS data) penalty ON true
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
END $function$
;
