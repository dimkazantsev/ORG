-- Roll back only this follow-up, with no active rooms.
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
 select count(distinct a.question_index)::integer into v_distinct
 from public.org_next_answers a
 join public.org_next_players p on p.id=a.player_id and p.room_id=a.room_id
 where a.room_id=new.room_id and p.team_id=v_team and a.correct;
 if v_distinct>=3 then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_3','Первые три верных вопроса',10);end if;
 if v_distinct>=7 then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_7','Знатоки семи вопросов',15);end if;
 if v_distinct>=12 then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_12','Интеллектуальный марафон',20);end if;
 return new;
end $function$;
DROP FUNCTION public.qwiz_party_state_read(text);
DROP FUNCTION public.qwiz_party_projection_read(text);
DROP FUNCTION qwiz_internal.org_next_state_read(text);
DROP FUNCTION qwiz_internal.qwiz_public_screen_read(text);
DROP SCHEMA qwiz_internal;
