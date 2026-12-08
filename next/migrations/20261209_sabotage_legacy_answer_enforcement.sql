-- Route legacy answers through the same authoritative checks.
CREATE OR REPLACE FUNCTION public.org_next_answer(p_room uuid,p_choice integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF p_choice IS NULL THEN RAISE EXCEPTION 'Неверный вариант'; END IF;
 RETURN public.qwiz_submit_answer(p_room,jsonb_build_object('index',p_choice));
END $$;
