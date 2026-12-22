-- Disposable public-schema Noise persistence only. Rust computes all timings
-- and ratings. No recording or changes to ordinary scores or awards.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'qwiz_geo_stand' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR
   NOT EXISTS(SELECT FROM public.qwiz_rust_public_answer_fixture WHERE marker) THEN RAISE EXCEPTION 'fixture refused'; END IF;
END $$;

CREATE TABLE public.qwiz_noise_attempt(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 card_position int NOT NULL,
 mode text NOT NULL CHECK(mode IN ('hall','devices')),
 seconds int NOT NULL CHECK(seconds BETWEEN 5 AND 120),
 roster jsonb NOT NULL CHECK(jsonb_typeof(roster)='array'),
 cancel bool NOT NULL DEFAULT false,
 hall_source uuid,
 UNIQUE(room_id,card_position)
);
CREATE TABLE public.qwiz_noise_result(
 attempt uuid REFERENCES public.qwiz_noise_attempt(id) ON DELETE CASCADE,
 subject uuid NOT NULL,team uuid NOT NULL,
 quiet int NOT NULL CHECK(quiet BETWEEN 0 AND 600),
 observed int NOT NULL CHECK(observed BETWEEN quiet AND 600),
 PRIMARY KEY(attempt,subject)
);
CREATE INDEX qwiz_fixture_noise_team_receipts ON public.qwiz_noise_result(attempt,team);
ALTER TABLE public.qwiz_noise_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_noise_result ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_noise_attempt,public.qwiz_noise_result FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_noise_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $activity$
DECLARE cfg jsonb; frozen jsonb; attempt uuid;
BEGIN
 IF NEW.settings->>'arcade_mode' IS DISTINCT FROM 'noise' THEN RETURN NEW; END IF;
 IF NEW.kind<>'bonus' THEN RAISE EXCEPTION 'Unsupported Noise activity'; END IF;
 IF TG_OP='UPDATE' AND OLD.card_position=NEW.card_position AND OLD.kind='bonus'
    AND OLD.settings->>'arcade_mode'='noise' AND OLD.settings ? '_noise_attempt' THEN
   IF OLD.settings->>'_noise_attempt' IS DISTINCT FROM NEW.settings->>'_noise_attempt'
   THEN RAISE EXCEPTION 'Cannot replace active Noise attempt'; END IF;
   IF OLD.entered_at IS DISTINCT FROM NEW.entered_at THEN
     UPDATE public.qwiz_noise_attempt n SET cancel=true
     WHERE n.room_id=NEW.room_id AND n.card_position=NEW.card_position AND n.id=(OLD.settings->>'_noise_attempt')::uuid;
   END IF;
   RETURN NEW;
 END IF;
 -- ON CONFLICT invokes the BEFORE INSERT on EXCLUDED and then BEFORE
 -- UPDATE on the old round-stats row. Carry the attempt created by the
 -- first invocation into the activity without another roster or receipt lane.
 IF TG_OP='UPDATE' AND OLD.kind='round_stats' AND NEW.settings ? '_noise_attempt' THEN
  IF NOT EXISTS(SELECT FROM public.qwiz_noise_attempt n WHERE n.room_id=NEW.room_id
    AND n.card_position=NEW.card_position AND n.id::text=NEW.settings->>'_noise_attempt' AND NOT n.cancel)
  THEN RAISE EXCEPTION 'Noise attempt does not match prepared transition'; END IF;
  NEW.entered_at:=clock_timestamp();
  RETURN NEW;
 END IF;
 SELECT z.noise_config INTO cfg FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=NEW.room_id;
 IF cfg->>'mode' IS DISTINCT FROM 'noise' OR (cfg->>'card')::int IS DISTINCT FROM NEW.card_position
 THEN RAISE EXCEPTION 'Missing prepared Noise card'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'members',f.ids) ORDER BY t.position,t.id),'[]'::jsonb)
 INTO frozen FROM public.org_next_teams t CROSS JOIN LATERAL (
   SELECT jsonb_agg(p.id ORDER BY p.id) AS ids FROM public.org_next_players p
    WHERE (p.room_id,p.team_id)=(t.room_id,t.id)
 ) f WHERE t.room_id=NEW.room_id AND f.ids IS NOT NULL;
 INSERT INTO public.qwiz_noise_attempt(room_id,card_position,mode,seconds,roster)
 VALUES(NEW.room_id,NEW.card_position,cfg->>'noise_mode',(cfg->>'duration_seconds')::int,frozen) RETURNING id INTO attempt;
 NEW.entered_at:=clock_timestamp();
 NEW.settings:=NEW.settings||jsonb_build_object('_noise_attempt',attempt);
 RETURN NEW;
END $activity$;
CREATE TRIGGER qwiz_fixture_attach_noise_activity
 BEFORE INSERT OR UPDATE ON public.qwiz_room_activity FOR EACH ROW EXECUTE FUNCTION public.qwiz_fixture_noise_activity();
CREATE TRIGGER qwiz_fixture_event_noise_activity
 AFTER INSERT OR UPDATE ON public.qwiz_room_activity FOR EACH ROW
 WHEN (NEW.kind='bonus' AND NEW.settings->>'arcade_mode'='noise')
 EXECUTE FUNCTION public.qwiz_fixture_log_event('room_id');

-- Bounded window derived entirely from the prepared card and frozen roster.
CREATE FUNCTION public.qwiz_fixture_noise_deadline(p_room uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path TO '' AS $deadline$
 SELECT a.entered_at+make_interval(secs=>33+n.seconds*slots.n+greatest(0,slots.n-1)*2)
 FROM public.qwiz_room_activity a JOIN public.qwiz_noise_attempt n
 ON (n.room_id,n.card_position,n.id)=(a.room_id,a.card_position,(a.settings->>'_noise_attempt')::uuid)
 CROSS JOIN LATERAL (SELECT CASE WHEN n.mode='hall' THEN jsonb_array_length(n.roster) ELSE 1 END AS n) slots
 WHERE a.room_id=p_room AND a.kind='bonus' AND a.settings->>'arcade_mode'='noise'
$deadline$;

CREATE FUNCTION public.qwiz_fixture_noise_next_lock(p_room uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $done_context$
DECLARE at timestamptz; decision jsonb;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN NULL; END IF;
 at:=clock_timestamp();
 SELECT jsonb_build_object('start_us',(extract(epoch FROM a.entered_at)*1000000)::bigint,
   'now_us',(extract(epoch FROM at)*1000000)::bigint,
   'mode',n.mode,'seconds',n.seconds,'slots',CASE WHEN n.mode='hall' THEN jsonb_array_length(n.roster) ELSE 1 END)
 INTO decision FROM public.org_next_rooms r JOIN public.qwiz_room_activity a ON a.room_id=r.id
 JOIN public.qwiz_noise_attempt n ON (n.room_id,n.card_position,n.id)=(r.id,a.card_position,(a.settings->>'_noise_attempt')::uuid)
 WHERE r.id=p_room AND r.phase='intermission' AND a.kind='bonus' AND a.settings->>'arcade_mode'='noise'
   AND NOT public.qwiz_party_paused(r.id);
 RETURN decision;
END $done_context$;

CREATE FUNCTION public.qwiz_fixture_noise_next(p_room uuid,p_force bool) RETURNS bool
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $next$
DECLARE at timestamptz; r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 deadline timestamptz; successor jsonb;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN false; END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF r.phase<>'intermission' OR public.qwiz_party_paused(p_room) THEN RETURN false; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity x WHERE x.room_id=p_room AND x.kind='bonus' AND x.settings->>'arcade_mode'='noise';
 IF NOT FOUND THEN RETURN false; END IF;
 deadline:=public.qwiz_fixture_noise_deadline(p_room);
 at:=clock_timestamp();
 IF deadline IS NULL OR (p_force IS DISTINCT FROM true AND at<deadline) THEN RETURN false; END IF;
 SELECT b.timeline->(a.card_position+1) INTO successor FROM public.qwiz_room_builds b WHERE b.room_id=p_room;
 IF successor->>'type' IS DISTINCT FROM 'round' OR coalesce(successor->'settings'->>'arcade_mode','')<>''
   OR (successor->>'first_question')::int IS DISTINCT FROM r.question_index+1 THEN RETURN false; END IF;
 RETURN public.qwiz_advance_room(p_room,'next')='countdown';
END $next$;

CREATE FUNCTION public.qwiz_fixture_noise_read(p_code text,p_sub uuid,p_sid uuid,p_exp bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $read$
DECLARE at timestamptz:=clock_timestamp(); x record; roster jsonb; deadline timestamptz;
BEGIN
 IF p_code IS NULL OR p_code!~'^[A-F0-9]{8}$' THEN RETURN NULL; END IF;
 SELECT r.id AS rid,r.owner_id,a.entered_at,n.* INTO x
 FROM public.org_next_rooms r JOIN public.qwiz_room_activity a ON a.room_id=r.id
 JOIN public.qwiz_noise_attempt n ON (n.room_id,n.card_position,n.id)=(r.id,a.card_position,(a.settings->>'_noise_attempt')::uuid)
 WHERE r.code=p_code AND r.phase='intermission' AND a.kind='bonus' AND a.settings->>'arcade_mode'='noise';
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_sub IS NOT NULL THEN
  IF p_sid IS NULL OR p_exp IS NULL OR at>=to_timestamp(p_exp::double precision)
   OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at) THEN RETURN NULL; END IF;
  IF NOT ((x.owner_id=p_sub AND EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub))
      OR EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=x.rid AND p.user_id=p_sub)
      OR EXISTS(SELECT FROM public.qwiz_player_device_access d WHERE d.room_id=x.rid AND d.user_id=p_sub)) THEN RETURN NULL; END IF;
 ELSIF p_sid IS NOT NULL OR p_exp IS NOT NULL THEN RETURN NULL;
 END IF;
 deadline:=public.qwiz_fixture_noise_deadline(x.rid);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.entry->>'id','name',t.entry->>'name',
  'members',jsonb_array_length(t.entry->'members'),
  'valid',coalesce(rc.valid,0),'quiet_sum',coalesce(rc.quiet_sum,0)) ORDER BY t.ord),'[]'::jsonb)
 INTO roster FROM jsonb_array_elements(x.roster) WITH ORDINALITY t(entry,ord)
 LEFT JOIN LATERAL (SELECT count(*) valid,coalesce(sum(z.quiet),0) quiet_sum FROM public.qwiz_noise_result z
   WHERE at>=deadline-interval '8 seconds' AND z.attempt=x.id AND z.team=(t.entry->>'id')::uuid) rc ON true;
 RETURN jsonb_build_object('room',x.rid,'attempt',x.id,'start',x.entered_at,'now',at,
   'start_us',(extract(epoch FROM x.entered_at)*1000000)::bigint,'now_us',(extract(epoch FROM at)*1000000)::bigint,
   'mode',x.mode,'seconds',x.seconds,'paused',public.qwiz_party_paused(x.rid),'cancelled',x.cancel,'roster',roster);
END $read$;

CREATE FUNCTION public.qwiz_fixture_noise_lock(p_attempt uuid,p_sub uuid,p_sid uuid,p_exp bigint,p_instance uuid,p_slot int,p_claim bool)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $lock$
DECLARE at timestamptz; room uuid; x record; ids uuid[]; subject uuid; team uuid; slots int; is_host bool;
BEGIN
 SELECT n.room_id INTO room FROM public.qwiz_noise_attempt n WHERE n.id=p_attempt;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_claim THEN
  IF NOT public.qwiz_fixture_lock_answer_room(room) THEN RETURN NULL; END IF;
 ELSE
  -- Submissions write independent receipt rows. Share this room lock to
  -- exclude transitions and source claims without serializing every device.
  PERFORM FROM public.org_next_rooms r WHERE r.id=room FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 at:=clock_timestamp();
 IF p_sub IS NULL OR p_sid IS NULL OR p_exp IS NULL OR at>=to_timestamp(p_exp::double precision)
   OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at) THEN RETURN NULL; END IF;
 SELECT r.owner_id,a.entered_at,n.* INTO x FROM public.qwiz_room_activity a
 JOIN public.org_next_rooms r ON r.id=a.room_id
 JOIN public.qwiz_noise_attempt n ON (n.room_id,n.card_position,n.id)=(a.room_id,a.card_position,(a.settings->>'_noise_attempt')::uuid)
 WHERE r.id=room AND r.phase='intermission' AND a.kind='bonus' AND a.settings->>'arcade_mode'='noise'
 AND n.id=p_attempt AND NOT n.cancel AND NOT public.qwiz_party_paused(room);
 IF NOT FOUND THEN RETURN NULL; END IF;
 is_host:=x.owner_id=p_sub AND EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub);
 slots:=CASE WHEN x.mode='hall' THEN jsonb_array_length(x.roster) ELSE 1 END;
 IF p_claim THEN
  IF x.mode<>'hall' OR NOT is_host OR p_instance IS NULL
    OR (x.hall_source IS NOT NULL AND x.hall_source IS DISTINCT FROM p_instance)
  THEN RETURN NULL; END IF;
 ELSIF x.mode='hall' THEN
  IF NOT is_host OR p_instance IS NULL OR x.hall_source IS DISTINCT FROM p_instance OR p_slot IS NULL OR p_slot<0 OR p_slot>=slots
  THEN RETURN NULL; END IF;
  team:=(x.roster->p_slot->>'id')::uuid;subject:=team;
 ELSE
  IF p_slot IS DISTINCT FROM 0 THEN RETURN NULL; END IF;
  SELECT array_agg(v.id) INTO ids FROM (
   SELECT p.id FROM public.org_next_players p WHERE p.room_id=room AND p.user_id=p_sub
   UNION SELECT d.player_id FROM public.qwiz_player_device_access d WHERE d.room_id=room AND d.user_id=p_sub
  ) v;
  IF coalesce(cardinality(ids),0)<>1 THEN RETURN NULL; END IF;
  SELECT p.id,p.team_id INTO subject,team FROM public.org_next_players p
  WHERE p.room_id=room AND p.id=ids[1] AND EXISTS(SELECT FROM jsonb_array_elements(x.roster) e(t)
    WHERE e.t->>'id'=p.team_id::text AND (e.t->'members') ? p.id::text);
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 RETURN jsonb_build_object('mode',x.mode,'seconds',x.seconds,'slots',slots,
 'start_us',(extract(epoch FROM x.entered_at)*1000000)::bigint,'now_us',(extract(epoch FROM at)*1000000)::bigint,
 'subject',subject,'team',team);
END $lock$;
CREATE FUNCTION public.qwiz_fixture_noise_claim_lock(uuid,uuid,uuid,bigint,uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT public.qwiz_fixture_noise_lock($1,$2,$3,$4,$5,NULL,true)
$$;
CREATE FUNCTION public.qwiz_fixture_noise_submit_lock(uuid,uuid,uuid,bigint,uuid,int) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT public.qwiz_fixture_noise_lock($1,$2,$3,$4,$5,$6,false)
$$;
CREATE FUNCTION public.qwiz_fixture_noise_claim_save(p_attempt uuid,p_instance uuid) RETURNS bool
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 UPDATE public.qwiz_noise_attempt n SET hall_source=p_instance WHERE n.id=p_attempt AND n.mode='hall' AND NOT n.cancel
  AND p_instance IS NOT NULL AND (n.hall_source IS NULL OR n.hall_source=p_instance);
 RETURN FOUND;
END $$;
CREATE FUNCTION public.qwiz_fixture_noise_submit_save(p_attempt uuid,p_subject uuid,p_team uuid,p_quiet int,p_observed int) RETURNS bool
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 INSERT INTO public.qwiz_noise_result(attempt,subject,team,quiet,observed)
 SELECT p_attempt,p_subject,p_team,p_quiet,p_observed FROM public.qwiz_noise_attempt n
 WHERE n.id=p_attempt AND NOT n.cancel AND EXISTS(SELECT FROM jsonb_array_elements(n.roster) e(t)
  WHERE e.t->>'id'=p_team::text AND ((n.mode='hall' AND p_subject=p_team) OR (n.mode='devices' AND (e.t->'members') ? p_subject::text)))
 ON CONFLICT DO NOTHING;
 RETURN FOUND OR EXISTS(SELECT FROM public.qwiz_noise_result z WHERE
  (z.attempt,z.subject,z.team,z.quiet,z.observed)=(p_attempt,p_subject,p_team,p_quiet,p_observed));
END $$;

REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_noise_activity(),public.qwiz_fixture_noise_deadline(uuid),
 public.qwiz_fixture_noise_next_lock(uuid),public.qwiz_fixture_noise_next(uuid,bool),public.qwiz_fixture_noise_read(text,uuid,uuid,bigint),
 public.qwiz_fixture_noise_lock(uuid,uuid,uuid,bigint,uuid,int,bool),
 public.qwiz_fixture_noise_claim_lock(uuid,uuid,uuid,bigint,uuid),public.qwiz_fixture_noise_submit_lock(uuid,uuid,uuid,bigint,uuid,int),
 public.qwiz_fixture_noise_claim_save(uuid,uuid),public.qwiz_fixture_noise_submit_save(uuid,uuid,uuid,int,int)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_noise_next_lock(uuid),public.qwiz_fixture_noise_next(uuid,bool),public.qwiz_fixture_noise_read(text,uuid,uuid,bigint),
 public.qwiz_fixture_noise_claim_lock(uuid,uuid,uuid,bigint,uuid),public.qwiz_fixture_noise_submit_lock(uuid,uuid,uuid,bigint,uuid,int),
 public.qwiz_fixture_noise_claim_save(uuid,uuid),public.qwiz_fixture_noise_submit_save(uuid,uuid,uuid,int,int)
 TO qwiz_fixture_answer_runtime;
COMMIT;
