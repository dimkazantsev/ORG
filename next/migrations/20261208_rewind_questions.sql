-- Rewind only ordinary questions within one round. Do not replay completed
-- arcade stages, roulette outcomes or already-applied round boosts.
DO $patch$
DECLARE f text; old text;
BEGIN
 f:=pg_get_functiondef('public.qwiz_party_control(uuid,text)'::regprocedure);
 old:='a public.qwiz_room_activity%rowtype;v_stage_seconds integer;';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected control declaration'; END IF;
 f:=replace(f,old,old||' questions jsonb; target_index integer; target_question jsonb; achievement record;');
 old:=' if p_action=''pause'' then';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected control branch'; END IF;
 f:=replace(f,old,$body$
 if p_action='back' then
  IF r.phase NOT IN ('question','result','countdown') OR r.question_index<1 THEN
    RAISE EXCEPTION 'Возврат доступен после первого вопроса раунда';
  END IF;
  SELECT z.questions INTO questions FROM public.org_next_quizzes z WHERE z.id=r.quiz_id;
  target_index:=r.question_index-1;
  target_question:=questions->target_index;
  IF target_question IS NULL OR
    (target_question->>'round_index') IS DISTINCT FROM (questions->r.question_index->>'round_index') THEN
    RAISE EXCEPTION 'Возврат через границу раунда отключён: бонусы и мини-игры уже зафиксированы';
  END IF;
  -- The room row is locked above; concurrent answer submissions acquire a
  -- share lock on the same row, so score subtraction and reset are atomic.
  WITH totals AS (
   SELECT p.team_id,sum(ans.points)::integer AS points
   FROM public.org_next_answers ans JOIN public.org_next_players p
     ON p.id=ans.player_id AND p.room_id=ans.room_id
   WHERE ans.room_id=p_room AND ans.question_index>=target_index
   GROUP BY p.team_id
  )
  UPDATE public.org_next_teams t SET score=greatest(0,t.score-totals.points)
  FROM totals WHERE t.room_id=p_room AND t.id=totals.team_id;
  DELETE FROM public.org_next_answers ans WHERE ans.room_id=p_room AND ans.question_index>=target_index;
  -- Roll back knowledge milestones earned only through the cleared answers.
  -- Preserve unrelated arcade achievements and already-applied round boosts.
  FOR achievement IN
   SELECT ach.team_id,ach.code,ach.credits
   FROM public.qwiz_arcade_achievements ach
   WHERE ach.room_id=p_room AND ach.card_position=-1
    AND ach.code IN ('knowledge_3','knowledge_7','knowledge_12')
    AND (SELECT count(DISTINCT ans.question_index)
         FROM public.org_next_answers ans JOIN public.org_next_players pl
           ON pl.id=ans.player_id AND pl.room_id=ans.room_id
         WHERE ans.room_id=p_room AND pl.team_id=ach.team_id AND ans.correct)
        < CASE ach.code WHEN 'knowledge_3' THEN 3 WHEN 'knowledge_7' THEN 7 ELSE 12 END
  LOOP
    UPDATE public.qwiz_arcade_wallets w SET credits=w.credits-achievement.credits
    WHERE w.room_id=p_room AND w.team_id=achievement.team_id AND w.credits>=achievement.credits;
    IF NOT FOUND THEN RAISE EXCEPTION 'Нельзя отменить уже потраченные награды'; END IF;
    DELETE FROM public.qwiz_arcade_achievements ach
    WHERE ach.room_id=p_room AND ach.card_position=-1 AND ach.team_id=achievement.team_id AND ach.code=achievement.code;
  END LOOP;
  DELETE FROM public.qwiz_room_pauses WHERE room_id=p_room;
  DELETE FROM public.qwiz_room_activity WHERE room_id=p_room;
  UPDATE public.org_next_rooms SET phase='countdown',question_index=target_index,
     ends_at=clock_timestamp()+interval '5 seconds' WHERE id=p_room;
  RETURN jsonb_build_object('phase','countdown','index',target_index,'paused',false);
 end if;
 if p_action='pause' then
$body$);
 EXECUTE f;
END $patch$;
