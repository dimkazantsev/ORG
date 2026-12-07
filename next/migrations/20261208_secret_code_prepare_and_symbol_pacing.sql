DO $patch$
DECLARE f text; g text;
BEGIN
 IF EXISTS(SELECT 1 FROM public.qwiz_arcade_runs WHERE mode='sequence_memory' AND awarded_at IS NULL AND started_at>now()-interval '1 day') THEN RAISE EXCEPTION 'Active Secret Code run'; END IF;
 f:=pg_get_functiondef('public.qwiz_arcade_duration(jsonb,text)'::regprocedure);
 g:=replace(f,'+12 /* 12s symbol display; configured answer time; rules are in card_intro */','+19 /* 3s preparation + 16s symbols; configured answer time; rules in card_intro */');
 IF g=f THEN RAISE EXCEPTION 'Unexpected duration'; END IF; EXECUTE g;
 f:=pg_get_functiondef('public.qwiz_secret_code_state(text)'::regprocedure);
 g:=replace(f,'greatest(0,spent)*jsonb_array_length(challenge.code)/12000.0','greatest(0,spent-3000)*jsonb_array_length(challenge.code)/16000.0');
 IF g=f THEN RAISE EXCEPTION 'Unexpected index'; END IF; f:=g;
 g:=replace(f,'ELSIF spent<12000 THEN phase:=''show'';','ELSIF spent<3000 THEN phase:=''prepare''; ELSIF spent<19000 THEN phase:=''show'';');
 IF g=f THEN RAISE EXCEPTION 'Unexpected phase'; END IF; f:=g;
 g:=replace(f,'''show_ms'',12000.0/jsonb_array_length(challenge.code),''ready_ms'',0','''show_ms'',16000.0/jsonb_array_length(challenge.code),''ready_ms'',3000');
 IF g=f THEN RAISE EXCEPTION 'Unexpected timing'; END IF; EXECUTE g;
 f:=pg_get_functiondef('public.qwiz_secret_code_submit(uuid,jsonb)'::regprocedure);
 g:=replace(f,'IF elapsed<12000 THEN','IF elapsed<19000 THEN');
 IF g=f THEN RAISE EXCEPTION 'Unexpected submit gate'; END IF; EXECUTE g;
END $patch$;