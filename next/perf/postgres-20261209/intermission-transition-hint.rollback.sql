CREATE OR REPLACE FUNCTION qwiz_internal.transition_hint(p_room uuid, p_phase text, p_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; now_at timestamptz:=clock_timestamp(); due_at timestamptz;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF NOT FOUND OR r.phase IS DISTINCT FROM p_phase OR r.question_index IS DISTINCT FROM p_index THEN
  RETURN jsonb_build_object('action','refresh');
 END IF;
 -- Intermissions still have lazy initialization in the legacy mini-game RPCs.
 IF r.phase='intermission' THEN RETURN jsonb_build_object('action','legacy'); END IF;
 IF r.phase IN ('lobby','finished') OR public.qwiz_party_paused(r.id) THEN
  RETURN jsonb_build_object('action','none');
 END IF;
 IF r.phase='question' AND r.cinema_mode IS NOT NULL AND r.ends_at IS NULL THEN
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
