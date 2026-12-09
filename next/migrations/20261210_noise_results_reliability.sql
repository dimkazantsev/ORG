BEGIN;
CREATE OR REPLACE FUNCTION public.qwiz_noise_snapshot(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; rating jsonb; finish_at timestamptz; n int;
BEGIN
 IF p_code IS NULL OR p_code !~ '^[A-F0-9]{8}$' THEN RETURN NULL;END IF;
 SELECT r.id AS rid,r.owner_id,x.entered_at,q.* INTO a
 FROM public.org_next_rooms r JOIN public.qwiz_room_activity x ON x.room_id=r.id
 JOIN public.qwiz_noise_attempt q ON q.id::text=x.settings->>'_noise_attempt' AND q.room_id=r.id
 WHERE r.code=p_code AND r.phase='intermission' AND x.settings->>'arcade_mode'='noise';
 IF NOT FOUND THEN RETURN NULL;END IF;
 n:=CASE WHEN a.mode='hall' THEN jsonb_array_length(a.roster) ELSE 1 END;
 finish_at:=a.entered_at+make_interval(secs=>25+n*a.seconds+greatest(0,n-1)*2);
 IF clock_timestamp()>=finish_at THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'score',points,'valid',valid,'total',total)
   ORDER BY points DESC NULLS LAST,ord),'[]') INTO rating
  FROM (
   SELECT t.value->>'id' id,t.value->>'name' name,t.ord,
    COUNT(z.subject) valid,CASE WHEN a.mode='hall' THEN 1 ELSE jsonb_array_length(t.value->'members') END total,
    CASE WHEN NOT a.cancel AND COUNT(z.subject)*5>=4*(CASE WHEN a.mode='hall' THEN 1 ELSE jsonb_array_length(t.value->'members') END)
      THEN round(avg(z.quiet::numeric*20/a.seconds),1) ELSE NULL END points
   FROM jsonb_array_elements(a.roster) WITH ORDINALITY t(value,ord)
   LEFT JOIN public.qwiz_noise_result z ON z.attempt=a.id AND z.team=(t.value->>'id')::uuid
   GROUP BY t.value,t.ord
  ) grouped;
 END IF;
 RETURN jsonb_build_object('attempt',a.id,'start',a.entered_at,'now',clock_timestamp(),'mode',a.mode,
  'seconds',a.seconds,'settle_ms',5000,'paused',public.qwiz_party_paused(a.rid),'cancelled',a.cancel,'rating',rating,
  'teams',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.value->>'id','name',t.value->>'name') ORDER BY t.ord),'[]')
           FROM jsonb_array_elements(a.roster) WITH ORDINALITY t(value,ord)));
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_noise_submit(p_attempt uuid,p_slot int,p_quiet int,p_observed int,p_instance uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x record; own uuid; chosen_team uuid; deadline timestamptz; expected int;
BEGIN
 IF auth.uid() IS NULL OR p_slot IS NULL OR p_quiet IS NULL OR p_observed IS NULL THEN RETURN false;END IF;
 SELECT a.entered_at,r.owner_id,q.* INTO x
 FROM public.qwiz_noise_attempt q JOIN public.org_next_rooms r ON r.id=q.room_id
 JOIN public.qwiz_room_activity a ON a.room_id=r.id AND a.settings->>'_noise_attempt'=q.id::text
 WHERE q.id=p_attempt AND r.phase='intermission' AND NOT public.qwiz_party_paused(r.id) AND NOT q.cancel;
 IF NOT FOUND THEN RETURN false;END IF;
 expected:=x.seconds*5;
 IF p_quiet<0 OR p_observed>expected OR p_quiet>p_observed OR p_observed*10<expected*9 THEN RETURN false;END IF;
 IF x.mode='hall' THEN
  IF x.owner_id IS DISTINCT FROM auth.uid() OR NOT public.org_quiz_is_admin_check()
   OR p_instance IS NULL OR x.hall_source IS DISTINCT FROM p_instance OR p_slot<0 OR p_slot>=jsonb_array_length(x.roster)
  THEN RETURN false;END IF;
  chosen_team:=(x.roster->p_slot->>'id')::uuid;own:=chosen_team;
 ELSE
  IF p_slot<>0 THEN RETURN false;END IF;
  SELECT p.id,(t.value->>'id')::uuid INTO own,chosen_team
  FROM public.org_next_players p CROSS JOIN LATERAL jsonb_array_elements(x.roster) t(value)
  WHERE p.room_id=x.room_id AND (t.value->'members') ? p.id::text
   AND (p.user_id=auth.uid() OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
    WHERE d.room_id=x.room_id AND d.player_id=p.id AND d.user_id=auth.uid())) LIMIT 1;
  IF own IS NULL THEN RETURN false;END IF;
 END IF;
 deadline:=x.entered_at+make_interval(secs=>20+x.seconds+p_slot*(x.seconds+2));
 IF clock_timestamp()<deadline OR clock_timestamp()>deadline+interval '5 seconds' THEN RETURN false;END IF;
 INSERT INTO public.qwiz_noise_result(attempt,subject,team,quiet,observed)
 VALUES(p_attempt,own,chosen_team,p_quiet,p_observed) ON CONFLICT DO NOTHING;
 IF FOUND THEN RETURN true;END IF;
 RETURN EXISTS(SELECT 1 FROM public.qwiz_noise_result z WHERE z.attempt=p_attempt AND z.subject=own AND z.team=chosen_team AND z.quiet=p_quiet AND z.observed=p_observed);
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_tick(p_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; n int;
BEGIN
 SELECT q.mode,q.seconds,q.roster,x.entered_at,r.id,q.id AS attempt INTO a
 FROM public.org_next_rooms r JOIN public.qwiz_room_activity x ON x.room_id=r.id AND x.settings->>'arcade_mode'='noise'
 JOIN public.qwiz_noise_attempt q ON q.id::text=x.settings->>'_noise_attempt' AND q.room_id=r.id
 WHERE r.code=p_code AND r.phase='intermission';
 IF NOT FOUND THEN RETURN public.qwiz_tick_pre_noise(p_code);END IF;
 n:=CASE WHEN a.mode='hall' THEN jsonb_array_length(a.roster) ELSE 1 END;
 IF clock_timestamp()<a.entered_at+make_interval(secs=>33+n*a.seconds+greatest(0,n-1)*2)
 OR public.qwiz_party_paused(a.id) THEN RETURN false;END IF;
 PERFORM 1 FROM public.org_next_rooms r WHERE r.id=a.id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.qwiz_room_activity x WHERE x.room_id=a.id AND x.settings->>'_noise_attempt'=a.attempt::text)
 OR public.qwiz_party_paused(a.id) THEN RETURN false;END IF;
 PERFORM public.qwiz_advance_room(a.id,'next');
 BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||p_code,false);
 EXCEPTION WHEN OTHERS THEN NULL;END;
 RETURN true;
END $$;

COMMIT;
