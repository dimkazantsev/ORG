DO $guard$ BEGIN IF md5(pg_get_functiondef('qwiz_internal.transition_hint(uuid,text,integer)'::regprocedure)) <> 'b4859101850cd472f0f48c605e6ac140' THEN RAISE EXCEPTION 'Source changed: transition_hint'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION qwiz_internal.transition_hint(p_room uuid, p_phase text, p_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; now_at timestamptz:=clock_timestamp(); due_at timestamptz; a public.qwiz_room_activity%rowtype; ar public.qwiz_arcade_runs%rowtype; rr public.qwiz_roulette_rounds%rowtype; n int; stage_seconds int; md text; noise record;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF NOT FOUND OR r.phase IS DISTINCT FROM p_phase OR r.question_index IS DISTINCT FROM p_index THEN
  RETURN jsonb_build_object('action','refresh');
 END IF;

 IF r.phase IN ('lobby','finished') OR public.qwiz_party_paused(r.id) THEN
  RETURN jsonb_build_object('action','none');
 END IF;
 IF r.phase='intermission' THEN
  SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=r.id;
  IF NOT FOUND THEN RETURN jsonb_build_object('action','none'); END IF;
  md:=a.settings->>'arcade_mode';
  IF md='noise' THEN
   SELECT q.mode,q.seconds,q.roster INTO noise FROM public.qwiz_noise_attempt q WHERE q.room_id=r.id AND q.id::text=a.settings->>'_noise_attempt';
   IF FOUND THEN
    n:=CASE WHEN noise.mode='hall' THEN jsonb_array_length(noise.roster) ELSE 1 END;
    due_at:=a.entered_at+make_interval(secs=>33+n*noise.seconds+greatest(0,n-1)*2);
   ELSE
    RETURN jsonb_build_object('action','none');
   END IF;
  ELSIF md='blitz' THEN
   SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=r.id AND card_position=a.card_position;
   IF FOUND THEN
    due_at:=CASE WHEN rr.settled_at IS NULL THEN rr.betting_ends_at ELSE rr.result_ends_at END;
   ELSIF NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_runs x WHERE x.room_id=r.id AND x.card_position=a.card_position) THEN
    due_at:=a.entered_at; -- explicit writer may initialize roulette
   END IF;
  END IF;
  IF due_at IS NULL THEN
   IF md IN ('rocket','blitz','tug','captain','sequence_memory') THEN
    stage_seconds:=public.qwiz_arcade_duration(a.settings,md);
    SELECT * INTO ar FROM public.qwiz_arcade_runs WHERE room_id=r.id AND card_position=a.card_position;
    IF ar.awarded_at IS NOT NULL AND public.qwiz_bonus_eligible(r.id,a.card_position)
      AND NOT public.qwiz_bonus_vote_complete(r.id,a.card_position) THEN
     due_at:=public.qwiz_arcade_vote_start(r.id,a.card_position)+make_interval(secs=>public.qwiz_bonus_window(r.id,a.card_position));
    END IF;
   ELSE
    stage_seconds:=CASE WHEN md='russia_map' THEN public.qwiz_geo_total_seconds(a.settings)
     ELSE CASE a.kind WHEN 'card_intro' THEN greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10)))
     WHEN 'round_stats' THEN greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7)))
     WHEN 'intro' THEN 9 WHEN 'break' THEN 12 WHEN 'team_stats' THEN 9 WHEN 'player_stats' THEN 9 ELSE 10 END END;
   END IF;
   IF due_at IS NULL THEN
    due_at:=a.entered_at+make_interval(secs=>stage_seconds);
    IF public.qwiz_stage_everyone_done(r.id) THEN due_at:=now_at; END IF;
   END IF;
  END IF;
  IF due_at IS NULL OR due_at>now_at THEN RETURN jsonb_build_object('action','none'); END IF;
 ELSIF r.phase='question' AND r.cinema_mode IS NOT NULL AND r.ends_at IS NULL THEN
  IF r.cinema_wait_until>now_at THEN RETURN jsonb_build_object('action','none'); END IF;
  due_at:=r.cinema_wait_until;
 ELSIF r.ends_at IS NOT NULL AND r.ends_at<=now_at THEN
  due_at:=r.ends_at;
 ELSIF r.phase='question' AND r.ends_at IS NOT NULL AND public.qwiz_stage_everyone_done(r.id) THEN
  due_at:=NULL;
 ELSE
  RETURN jsonb_build_object('action','none');
 END IF;
 RETURN jsonb_build_object('action','tick','age_ms',CASE WHEN due_at IS NOT NULL THEN greatest(0,floor(extract(epoch FROM now_at-due_at)*1000)) ELSE 0 END);
END $function$;
