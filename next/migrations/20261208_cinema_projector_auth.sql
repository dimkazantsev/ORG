BEGIN;
-- The room code alone remains read-only. A moderator's projection capability is private.
CREATE TABLE IF NOT EXISTS public.qwiz_cinema_projector_keys(
 room_id uuid PRIMARY KEY REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 control_key uuid NOT NULL DEFAULT gen_random_uuid()
);
ALTER TABLE public.qwiz_cinema_projector_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_cinema_projector_keys FROM PUBLIC,anon,authenticated;
INSERT INTO public.qwiz_cinema_projector_keys(room_id) SELECT id FROM public.org_next_rooms ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION public.qwiz_cinema_projector_key_create() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO public.qwiz_cinema_projector_keys(room_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_cinema_projector_key_create() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS qwiz_cinema_projector_key_create ON public.org_next_rooms;
CREATE TRIGGER qwiz_cinema_projector_key_create AFTER INSERT ON public.org_next_rooms FOR EACH ROW
 EXECUTE FUNCTION public.qwiz_cinema_projector_key_create();

DO $patch$
DECLARE f text; needle text;
BEGIN
 f:=pg_get_functiondef('public.qwiz_party_state(text)'::regprocedure);
 needle:=' s:=public.qwiz_cinema_snapshot(s,r);';
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Missing cinema snapshot'; END IF;
 EXECUTE replace(f,needle,needle||$body$
 IF coalesce((s->>'host')::boolean,false) AND EXISTS(SELECT 1 FROM public.org_next_rooms x WHERE x.id=r AND x.owner_id=(SELECT auth.uid())) THEN
  s:=s||jsonb_build_object('cinema_control_key',(SELECT k.control_key FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=r));
 END IF;
$body$);
 f:=pg_get_functiondef('public.qwiz_cinema_ready(text,int,timestamptz,text)'::regprocedure);
 f:=replace(f,'p_mode text)', 'p_mode text, p_key uuid DEFAULT NULL)');
 needle:=' IF p_mode=''skip'' THEN';
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Missing cinema control'; END IF;
 EXECUTE replace(f,needle,$body$
 IF NOT (r.owner_id IS NOT DISTINCT FROM (SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=r.id AND k.control_key=p_key
 )) THEN RETURN false; END IF;
$body$||needle);
END $patch$;
REVOKE ALL ON FUNCTION public.qwiz_cinema_ready(text,int,timestamptz,text) FROM PUBLIC,anon,authenticated;
DROP FUNCTION public.qwiz_cinema_ready(text,int,timestamptz,text);
REVOKE ALL ON FUNCTION public.qwiz_cinema_ready(text,int,timestamptz,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qwiz_cinema_ready(text,int,timestamptz,text,uuid) TO anon,authenticated;
COMMIT;
