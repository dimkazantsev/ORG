-- Cinema waiting state permits early video guesses only; projector still releases answer timer.
-- Secret Code: 5s preparation + existing 16s display + existing configured answer duration.
DO $patch$
DECLARE f text; old text; new text;
BEGIN
 f:=pg_get_functiondef('public.qwiz_submit_answer(uuid,jsonb)'::regprocedure);
 old:='v_room.ends_at IS NULL OR v_room.ends_at<=now() OR public.qwiz_party_paused(p_room)';
 new:='(v_room.ends_at IS NULL AND NOT coalesce(v_room.cinema_mode=''waiting'' AND v_room.cinema_wait_until>clock_timestamp(),false)) OR v_room.ends_at<=now() OR public.qwiz_party_paused(p_room)';
 IF strpos(f,old)=0 THEN RAISE EXCEPTION 'Unexpected answer gate'; END IF;
 f:=replace(f,old,new);
 old:='if public.qwiz_stage_everyone_done(p_room) then';
 IF strpos(f,old)=0 THEN RAISE EXCEPTION 'Unexpected early reveal gate'; END IF;
 f:=replace(f,old,'if v_room.ends_at IS NOT NULL AND public.qwiz_stage_everyone_done(p_room) then');
 EXECUTE f;
 f:=pg_get_functiondef('public.qwiz_secret_code_state(text)'::regprocedure);
 IF strpos(f,'spent-3000')=0 OR strpos(f,'spent<3000')=0 OR strpos(f,'spent<19000')=0 OR strpos(f,'''ready_ms'',3000')=0 THEN RAISE EXCEPTION 'Unexpected secret state timing'; END IF;
 f:=replace(replace(replace(replace(f,'spent-3000','spent-5000'),'spent<3000','spent<5000'),'spent<19000','spent<21000'),'''ready_ms'',3000','''ready_ms'',5000');EXECUTE f;
 f:=pg_get_functiondef('public.qwiz_secret_code_submit(uuid,jsonb)'::regprocedure);
 IF strpos(f,'elapsed<19000')=0 THEN RAISE EXCEPTION 'Unexpected secret submit timing'; END IF;
 EXECUTE replace(f,'elapsed<19000','elapsed<21000');
 f:=pg_get_functiondef('public.qwiz_arcade_duration(jsonb,text)'::regprocedure);
 IF strpos(f,'+19 /* 3s preparation')=0 THEN RAISE EXCEPTION 'Unexpected duration'; END IF;
 EXECUTE replace(f,'+19 /* 3s preparation','+21 /* 5s preparation');
END $patch$;
