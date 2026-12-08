BEGIN;
-- Analytics requires non-null run dates even while the public answer clock is paused for media.
-- Keep the membership snapshot at question entry; anchor actual timing when the projector starts.
DO $patch$
DECLARE f text; needle text;
BEGIN
 f:=pg_get_functiondef('public.qwiz_record_stage()'::regprocedure);
 needle:='  start_time:=finish_time-make_interval(secs=>secs);';
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Unexpected stage recorder'; END IF;
 EXECUTE replace(f,needle,$body$
  IF (new.phase='question' AND new.cinema_mode IS NOT NULL)
     OR (new.phase='result' AND old.cinema_mode IS NOT NULL) THEN
   secs:=10;
   finish_time:=coalesce(finish_time,clock_timestamp()+interval '10 seconds');
  END IF;
$body$||needle);
 f:=pg_get_functiondef('public.qwiz_cinema_ready(text,int,timestamptz,text,uuid)'::regprocedure);
 needle:=' BEGIN PERFORM realtime.send';
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Unexpected cinema readiness function'; END IF;
 EXECUTE replace(f,needle,$body$
 IF p_mode IN ('video','frame') AND r.ends_at IS NULL THEN
  UPDATE public.qwiz_question_runs run
   SET started_at=x.ends_at-interval '10 seconds',deadline=x.ends_at,duration=10
   FROM public.org_next_rooms x
   WHERE x.id=r.id AND run.room_id=r.id AND run.question_index=r.question_index
     AND x.ends_at IS NOT NULL;
 END IF;
$body$||needle);
END $patch$;
COMMIT;
