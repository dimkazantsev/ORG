DO $patch$
DECLARE f text; old text; patched text;
BEGIN
 f:=pg_get_functiondef('public.qwiz_stage_everyone_done(uuid)'::regprocedure);
 old:='p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at';
 patched:=replace(f,old,old||' AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position)');
 IF patched=f THEN RAISE EXCEPTION 'Unexpected team completion function'; END IF;
 EXECUTE patched;
 f:=pg_get_functiondef('public.qwiz_secret_code_submit(uuid,jsonb)'::regprocedure);
 old:='SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected Secret Code room lock'; END IF;
 f:=replace(f,old,'SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR SHARE;');
 old:='IF p.id IS NULL OR p.team_id IS NULL THEN RAISE EXCEPTION ''Сначала выберите команду'';END IF;';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected Secret Code player check'; END IF;
 f:=replace(f,old,old||' IF p.joined_at>v.started_at THEN RAISE EXCEPTION ''Участвовать можно со следующего раунда''; END IF;');
 EXECUTE f;
 f:=pg_get_functiondef('public.qwiz_host_slide_deck(text)'::regprocedure);
 old:='   slides:=slides||jsonb_build_array(visible_card);';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected teacher stage deck'; END IF;
 f:=replace(f,old,$body$
   IF slot=0 AND r.phase='intermission' AND activity.kind='round_stats' THEN
     visible_card:=visible_card||jsonb_build_object('kind','activity','type','round_stats',
      'title','Итоги раунда','prompt','Результаты команд и участников','mode',null,
      'media_url',null,'options','[]'::jsonb,'correct',null);
   ELSIF slot=0 AND r.phase='result' THEN
     visible_card:=visible_card||jsonb_build_object('type','question_result');
   END IF;
   slides:=slides||jsonb_build_array(visible_card);
$body$);
 EXECUTE f;
END $patch$;