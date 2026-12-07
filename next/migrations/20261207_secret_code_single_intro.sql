-- The shared card_intro already allocates ten seconds to the rules.
-- Do not modify an in-progress Secret Code run.
DO $patch$
DECLARE f text; g text; h text;
BEGIN
 IF EXISTS (
  SELECT 1 FROM public.qwiz_arcade_runs v
  JOIN public.qwiz_room_activity a ON a.room_id=v.room_id AND a.card_position=v.card_position
  JOIN public.org_next_rooms r ON r.id=v.room_id
  WHERE a.settings->>'arcade_mode'='sequence_memory' AND r.phase='intermission'
    AND v.awarded_at IS NULL AND clock_timestamp()<v.started_at+make_interval(secs=>public.qwiz_arcade_duration(a.settings,'sequence_memory'))
 ) THEN RAISE EXCEPTION 'Secret Code run in progress'; END IF;
 f:=pg_get_functiondef('public.qwiz_secret_code_state(text)'::regprocedure);
 g:=pg_get_functiondef('public.qwiz_secret_code_submit(uuid,jsonb)'::regprocedure);
 h:=pg_get_functiondef('public.qwiz_arcade_duration(jsonb,text)'::regprocedure);
 IF position('spent-10000' in f)=0 OR position('ELSIF spent<10000 THEN phase:=''ready'';' in f)=0
    OR position('ELSIF spent<19000 THEN phase:=''show'';' in f)=0 OR position('''ready_ms'',10000' in f)=0
    OR position('elapsed<19000' in g)=0 OR position('+19 /* 10s rules + 9s symbol display; configured answer time */' in h)=0
 THEN RAISE EXCEPTION 'Unexpected Secret Code timing definitions'; END IF;
 f:=replace(f,'spent-10000','spent');
 f:=replace(f,'ELSIF spent<10000 THEN phase:=''ready'';','');
 f:=replace(f,'ELSIF spent<19000 THEN phase:=''show'';','ELSIF spent<9000 THEN phase:=''show'';');
 f:=replace(f,'''ready_ms'',10000','''ready_ms'',0');
 g:=replace(g,'elapsed<19000','elapsed<9000');
 h:=replace(h,'+19 /* 10s rules + 9s symbol display; configured answer time */','+9 /* 9s symbol display; configured answer time; rules are in card_intro */');
 EXECUTE f; EXECUTE g; EXECUTE h;
END $patch$;
