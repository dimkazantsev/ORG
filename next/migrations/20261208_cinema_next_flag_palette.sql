-- Explicit host Next advances cinema rather than waiting for a provider.
-- Compare assembly colors by their displayed palette value, in stripe order.
DO $patch$
DECLARE f text; old text;
BEGIN
 f:=pg_get_functiondef('public.qwiz_party_control(uuid,text)'::regprocedure);
 old:='  if p_action=''next'' and r.phase=''countdown'' then';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected cinema control'; END IF;
 f:=replace(f,old,$body$
  IF p_action='next' AND r.phase='question' AND EXISTS (
    SELECT 1 FROM public.org_next_quizzes z
    WHERE z.id=r.quiz_id AND z.questions->r.question_index->>'kind'='video'
  ) THEN
    PERFORM public.org_next_advance(p_room,'reveal');
    RETURN jsonb_build_object('phase',public.org_next_advance(p_room,'next'),'paused',false);
  END IF;
  if p_action='next' and r.phase='countdown' then
$body$);
 EXECUTE f;
 f:=pg_get_functiondef('public.qwiz_submit_answer(uuid,jsonb)'::regprocedure);
 old:='  v_correct:=supplied=expected;
 elsif kind in (''text'',''riddle'',''puzzle'',''blitz'',''date'') then';
 IF position(old in f)=0 THEN RAISE EXCEPTION 'Unexpected ordered answer evaluator'; END IF;
 f:=replace(f,old,$body$
  IF jsonb_typeof(q->'flag_assembly')='object' AND kind IN ('order','sequence') THEN
    SELECT array_agg(lower(btrim(coalesce(q->'flag_assembly'->'colors'->>(x.value#>>'{}'),x.value#>>'{}'))) ORDER BY x.ordinality)
    INTO supplied FROM jsonb_array_elements(p_payload->'items') WITH ORDINALITY x(value,ordinality);
    SELECT array_agg(lower(btrim(coalesce(q->'flag_assembly'->'colors'->>(x.value#>>'{}'),x.value#>>'{}'))) ORDER BY x.ordinality)
    INTO expected FROM jsonb_array_elements(sol->'order') WITH ORDINALITY x(value,ordinality);
  END IF;
  v_correct:=coalesce(supplied=expected,false);
 elsif kind in ('text','riddle','puzzle','blitz','date') then
$body$);
 EXECUTE f;
END $patch$;
