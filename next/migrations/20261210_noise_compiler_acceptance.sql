-- Accept the existing «Шум и гам» bonus card in the per-card compiler guard.
BEGIN;
SET LOCAL lock_timeout='2500ms';
SET LOCAL statement_timeout='30s';
DO $$
DECLARE
 body text:=pg_get_functiondef('public.qwiz_compile_build(uuid,text,boolean)'::regprocedure);
 old_guard text:=$old$AND COALESCE(v_card.settings->>'arcade_mode','') NOT IN
         ('rocket','blitz','tug','captain','sequence_memory','russia_map') THEN$old$;
 new_guard text:=$new$AND COALESCE(v_card.settings->>'arcade_mode','') NOT IN
         ('rocket','blitz','tug','captain','sequence_memory','russia_map','noise') THEN$new$;
BEGIN
 IF strpos(body,new_guard)>0 THEN RETURN;END IF;
 IF length(body)-length(replace(body,old_guard,''))<>length(old_guard) THEN
  RAISE EXCEPTION 'Unexpected quiz card compiler guard; noise acceptance was not updated';
 END IF;
 EXECUTE replace(body,old_guard,new_guard);
END $$;
COMMIT;
