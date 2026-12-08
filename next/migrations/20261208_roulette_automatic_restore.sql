-- Restore the pre-#223 automatic roulette transition while preserving other function changes.
BEGIN;
DO $patch$
DECLARE src text; old text; new text; fn text; matches int;
BEGIN
 src:=pg_get_functiondef('public.qwiz_advance_room(uuid,text)'::regprocedure);
 old:='in (''rocket'',''tug'',''captain'',''russia_map'',''sequence_memory'',''blitz'')';
 new:='in (''rocket'',''tug'',''captain'',''russia_map'',''sequence_memory'')';
 matches:=(length(src)-length(replace(src,old,'')))/length(old);
 IF matches<>2 THEN RAISE EXCEPTION 'Expected two queue anchors, got %',matches; END IF;
 EXECUTE replace(src,old,new);
 src:=pg_get_functiondef('public.qwiz_tick(text)'::regprocedure);
 old:=chr(10)||'   if a.kind=''card_intro'' and a.settings#>>''{queued_settings,arcade_mode}''=''blitz'' then return false;end if;';
 matches:=(length(src)-length(replace(src,old,'')))/length(old);
 IF matches<>2 THEN RAISE EXCEPTION 'Expected two tick guards, got %',matches; END IF;
 EXECUTE replace(src,old,'');
 FOREACH fn IN ARRAY ARRAY['public.org_next_state(text)','public.qwiz_public_screen(text)'] LOOP
  src:=pg_get_functiondef(fn::regprocedure);
  old:=' and not (a.kind=''card_intro'' and coalesce(a.settings#>>''{queued_settings,arcade_mode}'','''')=''blitz'')';
  IF (length(src)-length(replace(src,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'Waiting deadline anchor %',fn; END IF;
  EXECUTE replace(src,old,'');
 END LOOP;
END $patch$;
COMMIT;
