-- Manual Next ends the current stage immediately, including a running bonus ballot.
-- Automatic transitions still require a complete ballot or timeout; display
-- timers, the existing tally, ownership checks and revision are left in place.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
DO $manual_next$
DECLARE src text; needle text; gate text;
BEGIN
 SELECT pg_get_functiondef('public.qwiz_party_control(uuid,text)'::regprocedure) INTO STRICT src;
 IF position('p_action=''next'' and r.phase=''countdown''' IN src)=0
  OR position('p_action=''finish'' or p_action=''next''' IN src)=0
  OR position('qwiz_geo_control_steps' IN src)=0 THEN
   RAISE EXCEPTION 'Manual Next expects the current pause, countdown and geography control';
 END IF;
 gate:=$gate$      -- Do not consume the audience vote with moderator Next.
      IF public.qwiz_bonus_eligible(p_room,a.card_position) AND
        clock_timestamp()<public.qwiz_arcade_vote_start(p_room,a.card_position)
          +make_interval(secs=>public.qwiz_bonus_window(p_room,a.card_position)) THEN
        RETURN jsonb_build_object('phase','intermission','bonus_voting',true);
      END IF;
$gate$;
 needle:=$anchor$perform public.qwiz_arcade_finalize(p_room,a.card_position);$anchor$||chr(10)||gate||
   $anchor$      perform public.qwiz_boost_lock(p_room);$anchor$;
 IF length(src)-length(replace(src,needle,''))=length(needle) THEN
   src:=replace(src,needle,replace(needle,gate,''));
   EXECUTE src;
 ELSIF position('''bonus_voting''' IN src)>0
    OR position(replace(needle,gate,'') IN src)=0 THEN
   RAISE EXCEPTION 'Unexpected moderator vote gate; no functions changed';
 END IF;
END $manual_next$;

-- Keep the two automatic ballot checks (before and after the room lock) in
-- agreement. Resume live voting once the entire eligible team has voted.
DO $completed_vote$
DECLARE src text; needle text; replacement text; f regprocedure;
BEGIN
 f:='public.qwiz_tick(text)'::regprocedure;
 src:=pg_get_functiondef(f);
 IF position('public.qwiz_stage_everyone_done(r.id)' IN src)=0 THEN
   RAISE EXCEPTION 'Automatic Next expects completion-aware room ticks';
 END IF;
 needle:='+make_interval(secs=>public.qwiz_bonus_window(r.id,a.card_position))';
 replacement:=needle||chr(10)||'       AND NOT public.qwiz_bonus_vote_complete(r.id,a.card_position)';
 IF length(src)-length(replace(src,'public.qwiz_bonus_vote_complete(r.id,a.card_position)',''))=0 THEN
   IF length(src)-length(replace(src,needle,''))<>2*length(needle) THEN
     RAISE EXCEPTION 'Unexpected two automatic vote wait points; no functions changed';
   END IF;
   EXECUTE replace(src,needle,replacement);
 ELSIF length(src)-length(replace(src,'public.qwiz_bonus_vote_complete(r.id,a.card_position)',''))
       <>2*length('public.qwiz_bonus_vote_complete(r.id,a.card_position)') THEN
   RAISE EXCEPTION 'Incomplete automatic vote guard; no functions changed';
 END IF;

 -- Enter option selection as soon as everyone votes and a strategy won.
 -- A tie has no option to vote on and is handled by vote_complete above.
 needle:=$stage$stage:=CASE WHEN elapsed>=first_window THEN 'option' ELSE 'strategy' END;$stage$;
 FOREACH f IN ARRAY ARRAY['public.qwiz_boost_view(text)'::regprocedure,
                          'public.qwiz_vote_boost(uuid,text)'::regprocedure] LOOP
   src:=pg_get_functiondef(f);
   replacement:=$stage$stage:=CASE WHEN elapsed>=first_window OR
     (strategy IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.org_next_players member
       WHERE member.room_id=r.id AND member.team_id=v.winner_team
     ) AND NOT EXISTS (
       SELECT 1 FROM public.org_next_players member
       WHERE member.room_id=r.id AND member.team_id=v.winner_team AND NOT EXISTS (
         SELECT 1 FROM public.qwiz_bonus_ballots ballot
         WHERE ballot.room_id=r.id AND ballot.card_position=a.card_position
           AND ballot.team_id=v.winner_team AND ballot.player_id=member.id AND ballot.vote_phase='strategy'
       )
     )) THEN 'option' ELSE 'strategy' END;$stage$;
   IF length(src)-length(replace(src,needle,''))=length(needle) THEN
      EXECUTE replace(src,needle,replacement);
   ELSIF position(replacement IN src)=0 THEN
      RAISE EXCEPTION 'Unexpected strategy stage; no functions changed';
   END IF;
 END LOOP;
END $completed_vote$;
COMMIT;
