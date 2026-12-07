-- Bonus ballots: only the winning team's admitted players determine completion.
CREATE OR REPLACE FUNCTION public.qwiz_bonus_voters(p_room uuid,p_position integer)
RETURNS TABLE(player_id uuid,team_id uuid) LANGUAGE sql STABLE SET search_path TO '' AS $fn$
 SELECT p.id,p.team_id FROM public.qwiz_arcade_runs ar
 JOIN public.org_next_players p ON p.room_id=ar.room_id AND p.team_id=ar.winner_team AND p.joined_at<=ar.started_at
 WHERE ar.room_id=p_room AND ar.card_position=p_position
 AND NOT public.qwiz_roulette_skipped(p_room,p.id,p_position);
$fn$;
REVOKE ALL ON FUNCTION public.qwiz_bonus_voters(uuid,integer) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_bonus_strategy(p_room uuid, p_position integer)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 WITH eligible AS MATERIALIZED (SELECT * FROM public.qwiz_bonus_voters(p_room,p_position)),
 tally AS (
 SELECT count(*) AS members,
 count(*) FILTER(WHERE b.choice='support') AS support,
 count(*) FILTER(WHERE b.choice='sabotage') AS sabotage
 FROM eligible e LEFT JOIN public.qwiz_bonus_ballots b ON b.room_id=p_room
 AND b.card_position=p_position AND b.player_id=e.player_id AND b.team_id=e.team_id AND b.vote_phase='strategy'
 )
 SELECT CASE WHEN support>members/2 THEN 'support' WHEN sabotage>members/2 THEN 'sabotage' ELSE NULL END FROM tally
$function$;

CREATE OR REPLACE FUNCTION public.qwiz_bonus_vote_complete(p_room uuid, p_position integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v public.qwiz_arcade_runs%rowtype; members int; votes int; mode text;
BEGIN
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=p_position;
 IF NOT FOUND OR v.winner_team IS NULL THEN RETURN false;END IF;
 SELECT count(*) INTO members FROM public.qwiz_bonus_voters(p_room,p_position);
 IF members=0 THEN RETURN true;END IF;
 SELECT count(*) INTO votes FROM public.qwiz_bonus_voters(p_room,p_position) e
 JOIN public.qwiz_bonus_ballots b ON b.room_id=p_room AND b.card_position=p_position
 AND b.player_id=e.player_id AND b.team_id=e.team_id AND b.vote_phase='strategy';
 IF votes<>members THEN RETURN false;END IF;
 mode:=public.qwiz_bonus_strategy(p_room,p_position);
 IF mode IS NULL THEN RETURN true;END IF;
 SELECT count(*) INTO votes FROM public.qwiz_bonus_voters(p_room,p_position) e
 JOIN public.qwiz_bonus_ballots b ON b.room_id=p_room AND b.card_position=p_position
 AND b.player_id=e.player_id AND b.team_id=e.team_id AND b.vote_phase='option';
 RETURN votes=members;
END $function$;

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
 OR (strategy='sabotage' AND ballot.choice IN ('fog','storm','drain')))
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
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_boost_view(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype;p public.org_next_players%rowtype;
 total int;choices jsonb;picked text;seconds int;elapsed numeric;
 stage text;strategy text;phase_ends timestamptz;target_name text;vote_window integer;first_window integer;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
 IF NOT FOUND OR r.phase<>'intermission' THEN RETURN NULL;END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=r.id;
 IF a.settings->>'arcade_mode' NOT IN ('rocket','blitz','tug','captain','sequence_memory') THEN RETURN NULL;END IF;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=r.id AND card_position=a.card_position;
 IF NOT FOUND THEN RETURN NULL;END IF;
 seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
 elapsed:=extract(epoch FROM clock_timestamp()-public.qwiz_arcade_vote_start(r.id,a.card_position));
 vote_window:=public.qwiz_bonus_window(r.id,a.card_position);
 first_window:=ceil(vote_window*0.46)::integer;
 IF elapsed<0 OR elapsed>=vote_window OR NOT public.qwiz_bonus_eligible(r.id,a.card_position) THEN RETURN NULL;END IF;
 strategy:=public.qwiz_bonus_strategy(r.id,a.card_position);
 SELECT count(*) INTO total FROM public.qwiz_bonus_voters(r.id,a.card_position);
 stage:=CASE WHEN elapsed>=first_window OR
     (strategy IS NOT NULL AND EXISTS (SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position))
       AND NOT EXISTS (
         SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position) e
         WHERE NOT EXISTS (SELECT 1 FROM public.qwiz_bonus_ballots ballot
           WHERE ballot.room_id=r.id AND ballot.card_position=a.card_position
           AND ballot.team_id=e.team_id AND ballot.player_id=e.player_id AND ballot.vote_phase='strategy')
       )) THEN 'option' ELSE 'strategy' END;
 phase_ends:=public.qwiz_arcade_vote_start(r.id,a.card_position)+make_interval(secs=>CASE WHEN stage='strategy' THEN first_window ELSE vote_window END);
 IF (SELECT auth.uid()) IS NOT NULL THEN
  SELECT * INTO p FROM public.org_next_players x WHERE x.room_id=r.id
   AND(x.user_id=(SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.qwiz_player_device_access d WHERE d.room_id=r.id AND d.player_id=x.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 END IF;
 SELECT coalesce(jsonb_object_agg(choice,n),'{}'::jsonb) INTO choices FROM
 (SELECT b.choice,count(*) n FROM public.qwiz_bonus_ballots b JOIN public.qwiz_bonus_voters(r.id,a.card_position) e ON e.player_id=b.player_id AND e.team_id=b.team_id WHERE b.room_id=r.id
  AND b.card_position=a.card_position AND b.vote_phase=stage GROUP BY b.choice) x;
 SELECT choice INTO picked FROM public.qwiz_bonus_ballots
 WHERE room_id=r.id AND card_position=a.card_position AND player_id=p.id AND vote_phase=stage;
 SELECT name INTO target_name FROM public.qwiz_arcade_rank(r.id,a.card_position) 
 WHERE team_id<>v.winner_team ORDER BY place LIMIT 1;
 RETURN jsonb_build_object('winner_team',v.winner_team,'team_members',total,'counts',choices,
 'my_choice',picked,'stage',stage,'strategy',strategy,'target_name',target_name,
 'can_vote',p.id IS NOT NULL AND EXISTS(SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position) e WHERE e.player_id=p.id) AND (stage='strategy' OR strategy IS NOT NULL),
 'open',elapsed<vote_window,'vote_ends_at',phase_ends,'full_vote_ends_at',public.qwiz_arcade_vote_start(r.id,a.card_position)+make_interval(secs=>vote_window));
END $function$;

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
  (strategy='sabotage' AND p_choice NOT IN ('fog','storm','drain')))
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
END $function$;
