-- Isolated «Шум и гам». Do not enable the UI until staged database tests pass.
BEGIN;
CREATE TABLE IF NOT EXISTS public.qwiz_noise_attempt (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 card_position integer NOT NULL,
 mode text NOT NULL CHECK (mode IN ('hall','devices')),
 seconds integer NOT NULL CHECK (seconds BETWEEN 5 AND 120),
 roster jsonb NOT NULL,
 cancel boolean NOT NULL DEFAULT false,
 hall_source uuid
);
CREATE INDEX IF NOT EXISTS qwiz_noise_attempt_room ON public.qwiz_noise_attempt(room_id);
CREATE TABLE IF NOT EXISTS public.qwiz_noise_result (
 attempt uuid NOT NULL REFERENCES public.qwiz_noise_attempt(id) ON DELETE CASCADE,
 subject uuid NOT NULL,
 team uuid NOT NULL,
 quiet integer NOT NULL CHECK (quiet BETWEEN 0 AND 600),
 observed integer NOT NULL CHECK (observed BETWEEN quiet AND 600),
 PRIMARY KEY(attempt,subject)
);
ALTER TABLE public.qwiz_noise_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_noise_result ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_noise_attempt,public.qwiz_noise_result FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_noise_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ident uuid; r jsonb; secs integer;
BEGIN
 IF NEW.settings->>'arcade_mode' IS DISTINCT FROM 'noise' THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' AND OLD.card_position=NEW.card_position AND OLD.settings->>'arcade_mode'='noise' AND OLD.settings->>'_noise_attempt'=NEW.settings->>'_noise_attempt' THEN
   IF OLD.entered_at IS DISTINCT FROM NEW.entered_at THEN
    UPDATE public.qwiz_noise_attempt SET cancel=true WHERE id=(OLD.settings->>'_noise_attempt')::uuid;
   END IF;
   RETURN NEW;
 END IF;
 secs:=CASE WHEN coalesce(NEW.settings->>'arcade_seconds','') ~ '^\d{1,3}$' THEN greatest(5,least(120,(NEW.settings->>'arcade_seconds')::int)) ELSE 20 END;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'members',p.ids) ORDER BY t.position),'[]') INTO r
 FROM public.org_next_teams t CROSS JOIN LATERAL (
  SELECT jsonb_agg(m.id ORDER BY m.id) ids FROM public.org_next_players m WHERE m.room_id=NEW.room_id AND m.team_id=t.id
 ) p WHERE t.room_id=NEW.room_id AND p.ids IS NOT NULL;
 INSERT INTO public.qwiz_noise_attempt(room_id,card_position,mode,seconds,roster)
 VALUES(NEW.room_id,NEW.card_position,CASE WHEN NEW.settings->>'noise_mode'='devices' THEN 'devices' ELSE 'hall' END,secs,r)
 RETURNING id INTO ident;
 NEW.entered_at:=clock_timestamp();
 NEW.settings:=NEW.settings||jsonb_build_object('_noise_attempt',ident);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS qwiz_noise_activity ON public.qwiz_room_activity;
CREATE TRIGGER qwiz_noise_activity BEFORE INSERT OR UPDATE ON public.qwiz_room_activity
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_noise_activity();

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
 finish_at:=a.entered_at+make_interval(secs=>22+n*a.seconds+greatest(0,n-1)*2);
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
  'seconds',a.seconds,'paused',public.qwiz_party_paused(a.rid),'cancelled',a.cancel,'rating',rating,
  'teams',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.value->>'id','name',t.value->>'name') ORDER BY t.ord),'[]')
           FROM jsonb_array_elements(a.roster) WITH ORDINALITY t(value,ord)));
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_noise_claim(p_attempt uuid,p_instance uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR p_instance IS NULL THEN RETURN false;END IF;
 UPDATE public.qwiz_noise_attempt q SET hall_source=p_instance
 FROM public.org_next_rooms r,public.qwiz_room_activity a
 WHERE q.id=p_attempt AND q.room_id=r.id AND a.room_id=r.id AND q.mode='hall'
 AND a.settings->>'_noise_attempt'=q.id::text AND r.phase='intermission'
 AND r.owner_id=auth.uid() AND public.org_quiz_is_admin_check() AND NOT public.qwiz_party_paused(r.id)
 AND clock_timestamp()<a.entered_at+interval '17 seconds'
 AND NOT q.cancel AND (q.hall_source IS NULL OR q.hall_source=p_instance);
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_noise_submit(p_attempt uuid,p_slot int,p_quiet int,p_observed int,p_instance uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x record; own uuid; team uuid; deadline timestamptz; expected int;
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
  team:=(x.roster->p_slot->>'id')::uuid;own:=team;
 ELSE
  IF p_slot<>0 THEN RETURN false;END IF;
  SELECT p.id,(t.value->>'id')::uuid INTO own,team
  FROM public.org_next_players p CROSS JOIN LATERAL jsonb_array_elements(x.roster) t(value)
  WHERE p.room_id=x.room_id AND (t.value->'members') ? p.id::text
   AND (p.user_id=auth.uid() OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
    WHERE d.room_id=x.room_id AND d.player_id=p.id AND d.user_id=auth.uid())) LIMIT 1;
  IF own IS NULL THEN RETURN false;END IF;
 END IF;
 deadline:=x.entered_at+make_interval(secs=>20+x.seconds+p_slot*(x.seconds+2));
 IF clock_timestamp()<deadline OR clock_timestamp()>deadline+interval '2 seconds' THEN RETURN false;END IF;
 INSERT INTO public.qwiz_noise_result(attempt,subject,team,quiet,observed)
 VALUES(p_attempt,own,team,p_quiet,p_observed) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;

-- Preserve the known-live implementation for all existing activity types.
DO $$
BEGIN
 IF to_regprocedure('public.qwiz_tick_pre_noise(text)') IS NULL THEN
  ALTER FUNCTION public.qwiz_tick(text) RENAME TO qwiz_tick_pre_noise;
 END IF;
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
 IF clock_timestamp()<a.entered_at+make_interval(secs=>30+n*a.seconds+greatest(0,n-1)*2)
 OR public.qwiz_party_paused(a.id) THEN RETURN false;END IF;
 PERFORM 1 FROM public.org_next_rooms r WHERE r.id=a.id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.qwiz_room_activity x WHERE x.room_id=a.id AND x.settings->>'_noise_attempt'=a.attempt::text)
 OR public.qwiz_party_paused(a.id) THEN RETURN false;END IF;
 PERFORM public.qwiz_advance_room(a.id,'next');
 BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||p_code,false);
 EXCEPTION WHEN OTHERS THEN NULL;END;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.qwiz_noise_activity(),public.qwiz_tick_pre_noise(text),public.qwiz_tick(text),public.qwiz_noise_snapshot(text),public.qwiz_noise_claim(uuid,uuid),public.qwiz_noise_submit(uuid,int,int,int,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_tick(text),public.qwiz_noise_snapshot(text) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_noise_claim(uuid,uuid),public.qwiz_noise_submit(uuid,int,int,int,uuid) TO authenticated;
DO $$
DECLARE body text; needle text:=$old$IN ('blitz','captain','tug','sequence_memory','russia_map')$old$;
BEGIN
 body:=pg_get_functiondef('public.qwiz_compile_build(uuid,text,boolean)'::regprocedure);
 IF strpos(body,needle)>0 THEN
  EXECUTE replace(body,needle,$new$IN ('blitz','captain','tug','sequence_memory','russia_map','noise')$new$);
 ELSIF strpos(body,$new$IN ('blitz','captain','tug','sequence_memory','russia_map','noise')$new$)=0 THEN
  RAISE EXCEPTION 'Unexpected build compiler version; noise round was not installed';
 END IF;
END $$;
DO $$
DECLARE body text; needle text:=$old$IN ('russia_map','blitz','captain','tug','sequence_memory')$old$;
BEGIN
 body:=pg_get_functiondef('public.qwiz_check_room_start(uuid)'::regprocedure);
 IF strpos(body,needle)>0 THEN
  EXECUTE replace(body,needle,$new$IN ('russia_map','blitz','captain','tug','sequence_memory','noise')$new$);
 ELSIF strpos(body,$new$IN ('russia_map','blitz','captain','tug','sequence_memory','noise')$new$)=0 THEN
  RAISE EXCEPTION 'Unexpected room-start guard; noise round was not installed';
 END IF;
END $$;
COMMIT;
