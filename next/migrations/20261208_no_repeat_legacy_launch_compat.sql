-- Keep the legacy launch RPC's fresh-room behavior and response shape.
CREATE OR REPLACE FUNCTION public.qwiz_launch_build(p_build uuid,p_title text DEFAULT NULL::text,p_teams integer DEFAULT 4)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE v_owner uuid; compiled jsonb; v_quiz uuid; v_code text; v_room uuid;
BEGIN
 v_owner:=(select auth.uid());
 IF v_owner IS NULL OR NOT public.org_quiz_is_admin_check() THEN RAISE EXCEPTION 'Недостаточно прав'; END IF;
 IF p_teams IS NULL OR p_teams NOT BETWEEN 1 AND 15 THEN RAISE EXCEPTION 'Количество команд от 1 до 15'; END IF;
 PERFORM 1 FROM public.qwiz_builds WHERE id=p_build AND owner_id=v_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Сборка не найдена'; END IF;
 compiled:=public.qwiz_compile_build(p_build,p_title,false);
 INSERT INTO public.org_next_quizzes(owner_id,title,questions)
 VALUES(v_owner,compiled->>'title',compiled->'questions') RETURNING id INTO v_quiz;
 v_code:=public.org_next_create_room(v_quiz,compiled->>'title',p_teams);
 SELECT id INTO v_room FROM public.org_next_rooms WHERE code=v_code AND owner_id=v_owner;
 INSERT INTO public.qwiz_room_builds(room_id,build_id,timeline) VALUES(v_room,p_build,compiled->'timeline');
 RETURN jsonb_build_object('code',v_code,'room_id',v_room,'total_questions',jsonb_array_length(compiled->'questions'),'total_cards',jsonb_array_length(compiled->'timeline'));
END $fn$;
