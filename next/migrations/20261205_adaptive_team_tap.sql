BEGIN;
SET LOCAL lock_timeout = '3s';
DO $verify_base$
BEGIN
 IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid='public.qwiz_arcade_rank(uuid,integer)'::regprocedure)
    IS DISTINCT FROM '6f3b7cfcb41c1b2cd4e349263f1e1440'
 OR (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid='public.qwiz_arcade_finalize(uuid,integer)'::regprocedure)
    IS DISTINCT FROM '12d08a9ce379fb6dd3cb6c89e968d835' THEN
   RAISE EXCEPTION 'Unexpected QWIZ arcade functions; migration stopped';
 END IF;
END
$verify_base$;

CREATE OR REPLACE FUNCTION public.qwiz_blitz_roster_support(p_room uuid,p_position integer,p_team uuid,p_started timestamptz)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $support$
 SELECT count(v.player_id)::numeric/greatest(count(p.id),1)
 FROM public.org_next_players p
 LEFT JOIN public.qwiz_consensus_votes v
  ON v.room_id=p_room AND v.card_position=p_position AND v.team_id=p_team AND v.player_id=p.id
  AND v.choice=public.qwiz_consensus_choice(p_room,p_position,p_team)
 WHERE p.room_id=p_room AND p.team_id=p_team AND p.joined_at<=p_started;
$support$;
REVOKE ALL ON FUNCTION public.qwiz_blitz_roster_support(uuid,integer,uuid,timestamptz) FROM public,anon,authenticated;

-- Keep unmarked rooms unchanged. For an opted-in card, use its starting roster.
-- Individual games are averaged, captain results are intentionally not divided.
CREATE OR REPLACE FUNCTION public.qwiz_arcade_rank(p_room uuid, p_position integer)
 RETURNS TABLE(team_id uuid, name text, points numeric, taps integer, active integer, members integer, place integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 WITH stage AS (
  SELECT ar.mode, ar.started_at,
    (ar.mode IN ('tug','sequence_memory','captain','blitz') AND rb.timeline->p_position->'settings'->'adaptive_team_size'='true'::jsonb) IS TRUE AS adapt
  FROM public.qwiz_arcade_runs ar
  LEFT JOIN public.qwiz_room_builds rb ON rb.room_id=ar.room_id
  WHERE ar.room_id=p_room AND ar.card_position=p_position
 ),
 totals AS (
 SELECT t.id team_id,t.name,t.position,
  CASE WHEN bool_or(s.adapt) THEN count(p.id)::integer
   ELSE (SELECT count(*)::int FROM public.org_next_players p WHERE p.team_id=t.id) END AS members,
  coalesce(sum(c.clicks),0)::int taps,
  count(c.player_id) FILTER(WHERE c.clicks>0 OR c.reacted_at IS NOT NULL)::int tapped_members,
  coalesce(max(w.turbo),0) turbo,coalesce(max(w.grip),0) grip,coalesce(max(w.navigator),0) navigator,
  max(s.mode) mode,max(s.started_at) started_at,bool_or(s.adapt) adapt
 FROM public.org_next_teams t CROSS JOIN stage s
 LEFT JOIN public.org_next_players p ON p.team_id=t.id AND (NOT s.adapt OR p.joined_at<=s.started_at)
 LEFT JOIN public.qwiz_arcade_clicks c ON c.player_id=p.id AND c.room_id=p_room AND c.card_position=p_position
 LEFT JOIN public.qwiz_arcade_wallets w ON w.room_id=p_room AND w.team_id=t.id
 WHERE t.room_id=p_room GROUP BY t.id,t.name,t.position
 ), scores AS (
 SELECT x.*,
  (CASE WHEN mode='captain' THEN
     CASE WHEN mp.completed_at IS NOT NULL THEN
      (60 + greatest(0,40-least(40,ceil(extract(epoch from (mp.completed_at-x.started_at)))::int)))::numeric
     ELSE (coalesce(jsonb_array_length(mp.matched)/2,0)*10)::numeric END
   WHEN mode='rocket' THEN CASE WHEN coalesce(rp.cleared,0)=0 THEN 0::numeric ELSE coalesce(rp.cleared,0)::numeric
     +coalesce(least(0.99::numeric,greatest(0::numeric,
       extract(epoch from (coalesce(rp.eliminated_at,clock_timestamp())-x.started_at))::numeric/200)),0) END
   WHEN mode='sequence_memory' THEN (
      SELECT coalesce(avg(coalesce(ans.points,0))::numeric,0) FROM public.org_next_players member
      LEFT JOIN public.qwiz_secret_code_answers ans ON ans.room_id=p_room AND ans.card_position=p_position AND ans.player_id=member.id
      WHERE member.team_id=x.team_id AND member.room_id=p_room AND member.joined_at<=x.started_at)
   WHEN mode='tug' THEN CASE WHEN x.adapt
     THEN round(x.taps::numeric/greatest(x.members,1),1)
     ELSE x.taps::numeric END
   WHEN mode='blitz' THEN
    CASE WHEN EXISTS(SELECT 1 FROM public.qwiz_arcade_runs ar
       WHERE ar.room_id=p_room AND ar.card_position=p_position
       AND (ar.awarded_at IS NOT NULL OR clock_timestamp()>=ar.started_at+
         make_interval(secs=>public.qwiz_arcade_duration(
           coalesce((select a.settings from public.qwiz_room_activity a
             where a.room_id=p_room and a.card_position=p_position),'{}'::jsonb),'blitz'))))
       AND EXISTS(SELECT 1 FROM public.qwiz_arcade_runs ar
          JOIN public.qwiz_bank q ON q.id=ar.question_id
          WHERE ar.room_id=p_room AND ar.card_position=p_position
           AND public.qwiz_consensus_choice(p_room,p_position,x.team_id) IS NOT NULL
           AND (ar.option_order->>public.qwiz_consensus_choice(p_room,p_position,x.team_id))::int
                  =(q.solution->>'correct')::int)
       THEN 10::numeric ELSE 0::numeric END
   ELSE round((x.taps::numeric/greatest(x.members,1))*
    (1+0.10*x.navigator),0)
   END) AS pts,
   CASE WHEN mode='captain' THEN CASE WHEN mp.moves>0 THEN 1 ELSE 0 END
    WHEN mode='rocket' THEN CASE WHEN rp.cleared>0 THEN 1 ELSE 0 END
    WHEN mode='sequence_memory' THEN
      (SELECT count(*)::int FROM public.qwiz_secret_code_answers ans WHERE ans.room_id=p_room AND ans.card_position=p_position AND ans.team_id=x.team_id AND (NOT x.adapt OR EXISTS(
          SELECT 1 FROM public.org_next_players member
          WHERE member.id=ans.player_id AND member.team_id=x.team_id AND member.joined_at<=x.started_at)))
    WHEN mode='blitz' THEN
       ((SELECT count(*) FROM public.qwiz_consensus_votes cv
         WHERE cv.room_id=p_room AND cv.card_position=p_position AND cv.team_id=x.team_id)
       + (SELECT count(*) FROM public.qwiz_consensus_decisions cd
         WHERE cd.room_id=p_room AND cd.card_position=p_position AND cd.team_id=x.team_id))::int
    ELSE x.tapped_members END AS players_active,
   coalesce(mp.moves,0) AS moves
 FROM totals x
 LEFT JOIN public.qwiz_arcade_memory_players mp ON mp.room_id=p_room AND mp.card_position=p_position AND mp.team_id=x.team_id
 LEFT JOIN public.qwiz_arcade_runner_players rp ON rp.room_id=p_room AND rp.card_position=p_position AND rp.team_id=x.team_id
 )
 SELECT x.team_id,x.name,CASE WHEN x.mode='sequence_memory' OR x.adapt THEN round(x.pts,1) ELSE round(x.pts) END::numeric,x.taps,x.players_active,x.members,
 row_number() OVER (ORDER BY x.pts DESC,CASE WHEN x.adapt AND x.mode='blitz' AND x.pts>0 THEN
  public.qwiz_blitz_roster_support(p_room,p_position,x.team_id,x.started_at)
  ELSE 0 END DESC,CASE WHEN x.mode='captain' THEN x.moves ELSE 0 END ASC,x.position)::int
 FROM scores x ORDER BY 7;
$function$;

CREATE OR REPLACE FUNCTION public.qwiz_arcade_finalize(p_room uuid, p_position integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.qwiz_arcade_runs%rowtype; best_team uuid; last_team uuid; t record; v_title text; target int; correct_answer int; entry record; is_correct boolean; v_rating_points integer; v_adaptive boolean;
begin
 select * into r from public.qwiz_arcade_runs where room_id=p_room and card_position=p_position for update;
 if not found or r.awarded_at is not null then return;end if;
 SELECT greatest(0,least(200,coalesce(
  (rb.timeline->p_position->'settings'->>'arcade_score_points')::integer,
  CASE WHEN r.mode='blitz' THEN 10 ELSE 0 END)))
, (rb.timeline->p_position->'settings'->'adaptive_team_size'='true'::jsonb) IS TRUE
 INTO v_rating_points,v_adaptive FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room;
 v_rating_points:=coalesce(v_rating_points,CASE WHEN r.mode='blitz' THEN 10 ELSE 0 END);
 IF r.mode IN ('blitz','sequence_memory') THEN v_rating_points:=least(10,v_rating_points); END IF;
 if r.mode='blitz' then
   SELECT (q.solution->>'correct')::int INTO correct_answer
     FROM public.qwiz_bank q WHERE q.id=r.question_id;
   FOR entry IN SELECT tm.id,tm.position FROM public.org_next_teams tm
     WHERE tm.room_id=p_room ORDER BY tm.position LOOP
     target:=public.qwiz_consensus_choice(p_room,p_position,entry.id);
     is_correct:=target IS NOT NULL AND (r.option_order->>target)::int=correct_answer;
     IF is_correct THEN
       UPDATE public.org_next_teams SET score=score+v_rating_points WHERE id=entry.id AND room_id=p_room;
       PERFORM public.qwiz_arcade_award(p_room,p_position,entry.id,'blitz_answer',
         'Знатоки консенсуса',20);
     END IF;
   END LOOP;
   -- Equal correct answers earn 10 each; majority support breaks ties for bonus winner.
   SELECT tm.id INTO best_team FROM public.org_next_teams tm
     WHERE tm.room_id=p_room
       AND public.qwiz_consensus_choice(p_room,p_position,tm.id) IS NOT NULL
       AND (r.option_order->>public.qwiz_consensus_choice(p_room,p_position,tm.id))::int=correct_answer
     ORDER BY
       CASE WHEN v_adaptive THEN public.qwiz_blitz_roster_support(p_room,p_position,tm.id,r.started_at) ELSE
       (SELECT count(*) FROM public.qwiz_consensus_votes vv WHERE vv.room_id=p_room
          AND vv.card_position=p_position AND vv.team_id=tm.id
          AND vv.choice=public.qwiz_consensus_choice(p_room,p_position,tm.id))::numeric END DESC,
       (SELECT min(vv.updated_at) FROM public.qwiz_consensus_votes vv WHERE vv.room_id=p_room
          AND vv.card_position=p_position AND vv.team_id=tm.id) ASC NULLS LAST,
       tm.position ASC LIMIT 1;
   IF best_team IS NOT NULL THEN
      PERFORM public.qwiz_arcade_award(p_room,p_position,best_team,
        'blitz_consensus','Командный консенсус',12);
   END IF;
 else
   SELECT team_id INTO best_team FROM public.qwiz_arcade_rank(p_room,p_position)
     WHERE points>0 ORDER BY place LIMIT 1;
   IF best_team IS NOT NULL THEN
     IF r.mode IN ('tug','captain','sequence_memory') AND v_rating_points>0 THEN
       UPDATE public.org_next_teams SET score=score+v_rating_points
       WHERE id=best_team AND room_id=p_room;
     END IF;
     v_title:=CASE r.mode WHEN 'rocket' THEN 'Покорители препятствий'
       WHEN 'tug' THEN 'Мастера тапов' WHEN 'sequence_memory' THEN 'Хранители кода' ELSE 'Мастера памяти' END;
     PERFORM public.qwiz_arcade_award(p_room,p_position,best_team,r.mode||'_win',v_title,15);
   END IF;
 end if;
 for t in select team_id,active from public.qwiz_arcade_rank(p_room,p_position) where active>0 loop
  perform public.qwiz_arcade_award(p_room,p_position,t.team_id,'participant','Команда в деле',5);
  if t.active>=3 then perform public.qwiz_arcade_award(p_room,p_position,t.team_id,'coordinated','Слаженная команда',8);end if;
 end loop;
 update public.qwiz_arcade_runs set awarded_at=clock_timestamp(),winner_team=best_team
 where room_id=p_room and card_position=p_position;
end $function$;

COMMIT;
SELECT to_regprocedure('public.qwiz_blitz_roster_support(uuid,integer,uuid,timestamptz)') IS NOT NULL
 AND strpos(pg_get_functiondef('public.qwiz_arcade_rank(uuid,integer)'::regprocedure),'adaptive_team_size')>0
 AND strpos(pg_get_functiondef('public.qwiz_arcade_finalize(uuid,integer)'::regprocedure),'qwiz_blitz_roster_support')>0 AS adaptive_team_scoring_updated;
