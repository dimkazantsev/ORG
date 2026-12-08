-- Media-gated authoritative question clock. Only new question entries are affected.
BEGIN;
ALTER TABLE public.org_next_rooms ADD COLUMN IF NOT EXISTS cinema_wait_until timestamptz,
 ADD COLUMN IF NOT EXISTS cinema_mode text, ADD COLUMN IF NOT EXISTS cinema_frame_url text;

CREATE OR REPLACE FUNCTION public.qwiz_cinema_frame(q jsonb, owner_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(nullif(q->>'illustration_url',''),nullif(q#>>'{solution,illustration_url}',''),
  (SELECT b.solution->>'illustration_url'
   FROM public.qwiz_bank b JOIN public.qwiz_topics t ON t.id=b.topic_id
   WHERE b.owner_id=$2 AND t.name IN ('Кино и мультфильмы','Стоп-кадр: кино и мультфильмы')
     AND b.kind='single' AND nullif(b.solution->>'illustration_url','') IS NOT NULL
     AND coalesce(b.solution->>'cinema_media','') NOT IN ('photo','poster')
     AND CASE WHEN b.solution->>'correct' ~ '^[0-9]+$' THEN b.options->>((b.solution->>'correct')::int) END
        = CASE WHEN coalesce(q#>>'{solution,correct}',q->>'correct') ~ '^[0-9]+$'
            THEN q->'options'->>(coalesce(q#>>'{solution,correct}',q->>'correct')::int) END
   ORDER BY b.id LIMIT 1))
$$;
REVOKE ALL ON FUNCTION public.qwiz_cinema_frame(jsonb,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_cinema_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q jsonb;
BEGIN
 IF NEW.phase IS NOT DISTINCT FROM OLD.phase AND NEW.question_index IS NOT DISTINCT FROM OLD.question_index THEN RETURN NEW; END IF;
 NEW.cinema_wait_until:=NULL; NEW.cinema_mode:=NULL; NEW.cinema_frame_url:=NULL;
 IF NEW.phase='question' THEN
  SELECT z.questions->NEW.question_index INTO q FROM public.org_next_quizzes z WHERE z.id=NEW.quiz_id;
  IF q->>'kind'='video' THEN
   NEW.cinema_wait_until:=clock_timestamp()+interval '35 seconds';
   NEW.cinema_mode:='waiting'; NEW.cinema_frame_url:=public.qwiz_cinema_frame(q,NEW.owner_id);
   NEW.ends_at:=NULL;
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_cinema_entry() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS qwiz_cinema_entry ON public.org_next_rooms;
CREATE TRIGGER qwiz_cinema_entry BEFORE UPDATE OF phase,question_index ON public.org_next_rooms
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_cinema_entry();

CREATE OR REPLACE FUNCTION public.qwiz_cinema_snapshot(s jsonb,p_room uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r public.org_next_rooms%rowtype;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF s->>'phase'='question' AND r.cinema_mode IS NOT NULL AND (s->>'index')::int=r.question_index THEN
  s:=s||jsonb_build_object('cinema_wait_until',r.cinema_wait_until,'cinema_mode',r.cinema_mode);
  IF r.cinema_frame_url IS NOT NULL AND jsonb_typeof(s->'question')='object' THEN
   s:=jsonb_set(s,'{question,illustration_url}',to_jsonb(r.cinema_frame_url),true);
  END IF;
 END IF;
 RETURN s;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_cinema_snapshot(jsonb,uuid) FROM PUBLIC,anon,authenticated;

-- The audience screen already uses the public room-code projection API.
-- Scope this one-shot signal to the exact current video generation, not arbitrary deadlines.
CREATE OR REPLACE FUNCTION public.qwiz_cinema_ready(p_code text,p_index int,p_expected timestamptz,p_mode text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.org_next_rooms%rowtype;
BEGIN
 IF p_code IS NULL OR p_code !~ '^[A-F0-9]{8}$' OR p_mode IS NULL OR p_mode NOT IN ('video','frame','skip') OR p_expected IS NULL THEN RETURN false; END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code FOR UPDATE;
 IF NOT FOUND OR r.phase<>'question' OR r.question_index IS DISTINCT FROM p_index
   OR r.cinema_wait_until IS DISTINCT FROM p_expected OR r.cinema_mode IS NULL
   OR public.qwiz_party_paused(r.id) THEN RETURN false; END IF;
 IF p_mode='skip' THEN
   PERFORM public.qwiz_advance_room(r.id,'reveal');
 ELSIF p_mode='frame' AND r.cinema_frame_url IS NOT NULL AND (r.ends_at IS NULL OR r.cinema_mode<>'frame') THEN
   UPDATE public.org_next_rooms SET cinema_mode='frame',ends_at=coalesce(r.ends_at,clock_timestamp()+interval '10 seconds') WHERE id=r.id;
 ELSIF p_mode='video' AND r.cinema_mode='waiting' AND r.ends_at IS NULL THEN
   UPDATE public.org_next_rooms SET cinema_mode='video',ends_at=clock_timestamp()+interval '10 seconds' WHERE id=r.id;
 ELSE RETURN false;
 END IF;
 BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_cinema_ready(text,int,timestamptz,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qwiz_cinema_ready(text,int,timestamptz,text) TO anon,authenticated;

DO $patch$
DECLARE f text; needle text;
BEGIN
 f:=pg_get_functiondef('public.qwiz_party_projection(text)'::regprocedure);
 needle:='  RETURN s||jsonb_build_object';
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Unexpected projection wrapper'; END IF;
 EXECUTE replace(f,needle,'  s:=public.qwiz_cinema_snapshot(s,r.id);'||chr(10)||needle);
 f:=pg_get_functiondef('public.qwiz_party_state(text)'::regprocedure);
 needle:=' return s||jsonb_build_object';
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Unexpected player wrapper'; END IF;
 EXECUTE replace(f,needle,' s:=public.qwiz_cinema_snapshot(s,r);'||chr(10)||needle);
 f:=pg_get_functiondef('public.qwiz_tick(text)'::regprocedure);
 needle:=' if r.ends_at is null or (r.ends_at>clock_timestamp()';
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Unexpected room tick'; END IF;
 -- Insert only before the first deadline guard, not the post-lock guard.
 f:=overlay(f placing $guard$
 IF r.phase='question' AND r.cinema_mode IS NOT NULL AND r.ends_at IS NULL THEN
  IF r.cinema_wait_until>clock_timestamp() THEN RETURN false; END IF;
  SELECT * INTO r FROM public.org_next_rooms WHERE id=r.id FOR UPDATE;
  IF r.phase<>'question' OR r.cinema_mode IS NULL OR r.ends_at IS NOT NULL
     OR r.cinema_wait_until>clock_timestamp() OR public.qwiz_party_paused(r.id) THEN RETURN false; END IF;
  IF r.cinema_mode='waiting' AND r.cinema_frame_url IS NOT NULL THEN
    UPDATE public.org_next_rooms SET cinema_mode='frame',cinema_wait_until=clock_timestamp()+interval '10 seconds' WHERE id=r.id;
  ELSE
    PERFORM public.qwiz_advance_room(r.id,'reveal');
  END IF;
  BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
  RETURN true;
 END IF;
$guard$ from position(needle IN f) for 0);
 EXECUTE f;
END $patch$;
COMMIT;
