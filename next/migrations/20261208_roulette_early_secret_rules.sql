-- Keep the state machine authoritative: settle roulette as soon as the last
-- eligible player votes, and restore the shared Secret Code rules stage.
DO $patch$
DECLARE f text; old text; new text;
BEGIN
 IF EXISTS(SELECT 1 FROM public.org_next_rooms r JOIN public.qwiz_room_activity a ON a.room_id=r.id
   WHERE r.phase='intermission' AND a.settings->>'arcade_mode' IN ('blitz','sequence_memory'))
 THEN RAISE EXCEPTION 'An affected live round exists; refusing to modify its timing'; END IF;

 f:=pg_get_functiondef('public.qwiz_advance_room(uuid,text)'::regprocedure);
 old:='v_next_card->''settings''->>''arcade_mode'' in (''rocket'',''tug'',''captain'',''russia_map'')';
 IF (length(f)-length(replace(f,old,'')))/length(old)<>2 THEN RAISE EXCEPTION 'Unexpected rules-stage definition'; END IF;
 f:=replace(f,old,'v_next_card->''settings''->>''arcade_mode'' in (''rocket'',''tug'',''captain'',''russia_map'',''sequence_memory'')');
 EXECUTE f;

 f:=pg_get_functiondef('public.qwiz_secret_code_state(text)'::regprocedure);
 IF position('spent<9000' in f)=0 OR position('/9000.0' in f)=0 OR position('9000.0/jsonb_array_length' in f)=0
 THEN RAISE EXCEPTION 'Unexpected Secret Code state definition'; END IF;
 f:=replace(replace(replace(f,'spent<9000','spent<12000'),'/9000.0','/12000.0'),'9000.0/jsonb_array_length','12000.0/jsonb_array_length');
 EXECUTE f;
 f:=pg_get_functiondef('public.qwiz_secret_code_submit(uuid,jsonb)'::regprocedure);
 IF position('elapsed<9000' in f)=0 THEN RAISE EXCEPTION 'Unexpected Secret Code submit definition'; END IF;
 f:=replace(f,'elapsed<9000','elapsed<12000');
 EXECUTE f;
 f:=pg_get_functiondef('public.qwiz_arcade_duration(jsonb,text)'::regprocedure);
 old:='+9 /* 9s symbol display; configured answer time; rules are in card_intro */';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected Secret Code duration definition'; END IF;
 f:=replace(f,old,'+12 /* 12s symbol display; configured answer time; rules are in card_intro */');
 EXECUTE f;

 f:=pg_get_functiondef('public.qwiz_stage_everyone_done(uuid)'::regprocedure);
 old:='p.team_id IS NOT NULL AND p.joined_at<=ar.started_at';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected stage eligibility definition'; END IF;
 f:=replace(f,old,old||' AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position)');
 old:='p.team_id IS NOT NULL AND p.joined_at<=a.entered_at';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected geography eligibility definition'; END IF;
 f:=replace(f,old,old||' AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position)');
 EXECUTE f;

 f:=pg_get_functiondef('public.qwiz_roulette_pick(uuid,integer,integer)'::regprocedure);
 old:=' RETURN jsonb_build_object(''ok'',true,''slot'',p_slot,''card_position'',p_card);';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected roulette pick definition'; END IF;
 new:=$body$
 -- The roulette row is already locked, so two final votes cannot settle twice.
 IF NOT EXISTS(
   SELECT 1 FROM public.org_next_players p
   WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=rr.started_at
     AND NOT public.qwiz_roulette_skipped(p_room,p.id,p_card)
     AND NOT EXISTS(SELECT 1 FROM public.qwiz_roulette_picks rp
       WHERE rp.room_id=p_room AND rp.card_position=p_card AND rp.player_id=p.id)
 ) THEN
   UPDATE public.qwiz_roulette_rounds SET betting_ends_at=clock_timestamp(),
     result_ends_at=clock_timestamp()+interval '6 seconds'
   WHERE room_id=p_room AND card_position=p_card AND settled_at IS NULL;
   PERFORM public.qwiz_roulette_settle(p_room,p_card,false);
 END IF;
 RETURN jsonb_build_object('ok',true,'slot',p_slot,'card_position',p_card);
$body$;
 f:=replace(f,old,new);EXECUTE f;
END $patch$;
