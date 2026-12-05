-- Give learners ten seconds to read before the first symbol, without reducing
-- their answer time. Keep the same shared server clock and scoring contract.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
DO $patch$
DECLARE
  src text;
  old_duration text:='THEN greatest(35,least(120,coalesce(nullif(p_settings->>''arcade_seconds'','''')::int,45)))';
  state_ready text:='spent<1500';
  state_index text:='spent-1500';
  state_payload text:='''show_ms'',1100,''started_at''';
  submit_ready text:='elapsed<1500+jsonb_array_length(c.code)*1100';
BEGIN
  SELECT pg_get_functiondef('public.qwiz_arcade_duration(jsonb,text)'::regprocedure) INTO src;
  IF position('/* secret-code-reading-window-v1 */' IN src)=0 THEN
    IF (length(src)-length(replace(src,old_duration,'')))/length(old_duration)<>1 THEN
      RAISE EXCEPTION 'Secret Code duration definition has drifted';
    END IF;
    -- The duration API uses whole seconds. +9 maintains the existing answer time.
    EXECUTE replace(src,old_duration,old_duration||'+9 /* secret-code-reading-window-v1 */');
  END IF;
  SELECT pg_get_functiondef('public.qwiz_secret_code_state(text)'::regprocedure) INTO src;
  IF position('''ready_ms'',10000' IN src)=0 THEN
    IF (length(src)-length(replace(src,state_ready,'')))/length(state_ready)<>1
      OR (length(src)-length(replace(src,state_index,'')))/length(state_index)<>1
      OR (length(src)-length(replace(src,state_payload,'')))/length(state_payload)<>1 THEN
      RAISE EXCEPTION 'Secret Code display definition has drifted';
    END IF;
    EXECUTE replace(replace(replace(src,state_ready,'spent<10000'),state_index,'spent-10000'),
      state_payload,'''show_ms'',1100,''ready_ms'',10000,''started_at''');
  END IF;
  SELECT pg_get_functiondef('public.qwiz_secret_code_submit(uuid,jsonb)'::regprocedure) INTO src;
  IF position('elapsed<10000+jsonb_array_length(c.code)*1100' IN src)=0 THEN
    IF (length(src)-length(replace(src,submit_ready,'')))/length(submit_ready)<>1 THEN
      RAISE EXCEPTION 'Secret Code submission definition has drifted';
    END IF;
    EXECUTE replace(src,submit_ready,'elapsed<10000+jsonb_array_length(c.code)*1100');
  END IF;
END $patch$;
COMMIT;
