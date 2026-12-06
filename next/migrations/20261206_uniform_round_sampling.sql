-- Selection from the entire eligible pool, per round independently.
-- PostgreSQL 17 bounded integer random() uses rejection sampling.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='25s';

CREATE OR REPLACE FUNCTION public.qwiz_uniform_question_ids(p_ids uuid[], p_count integer)
RETURNS uuid[] LANGUAGE plpgsql VOLATILE SET search_path TO '' AS $$
DECLARE
  pool uuid[]:=coalesce(p_ids,'{}'::uuid[]);
  n integer:=cardinality(pool);
  k integer:=least(greatest(coalesce(p_count,0),0),n);
  i integer;
  j integer;
  keep uuid;
BEGIN
  -- Partial Fisher–Yates: choose uniformly from the unused suffix at each step.
  FOR i IN 1..k LOOP
    j:=pg_catalog.random(i,n);
    keep:=pool[i];
    pool[i]:=pool[j];
    pool[j]:=keep;
  END LOOP;
  RETURN pool[1:k];
END
$$;
REVOKE ALL ON FUNCTION public.qwiz_uniform_question_ids(uuid[],integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_round_sample(p_owner uuid, p_topic uuid, p_modes jsonb, p_cinema text, p_count integer)
RETURNS SETOF public.qwiz_bank LANGUAGE plpgsql VOLATILE SET search_path TO '' AS $$
DECLARE
  topic_name text;
  ids uuid[];
  sample uuid[];
  modes jsonb:=CASE WHEN jsonb_typeof(p_modes)='array' THEN p_modes ELSE '[]'::jsonb END;
BEGIN
  SELECT t.name INTO topic_name FROM public.qwiz_topics t WHERE t.id=p_topic AND t.owner_id=p_owner;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT array_agg(b.id) INTO ids
  FROM public.qwiz_bank b
  WHERE b.owner_id=p_owner AND b.topic_id=p_topic
    AND b.kind IN ('single','boolean','multi','match','order','sequence','text','number','date','estimate','riddle','puzzle','blitz','flag','portrait','image','audio','video','map','poll','hotspot')
    AND (topic_name<>'География России' OR b.solution->>'geo_mode' IN (SELECT jsonb_array_elements_text(modes)))
    AND (topic_name<>'Флаги мира' OR (
      b.kind IN ('flag','order','multi') AND b.tags @> ARRAY['fw:published']::text[]
      AND b.solution->>'flag_mode' IN (SELECT jsonb_array_elements_text(modes))
      AND public.qwiz_flags_question_valid(b.kind,b.options,b.solution)))
    AND CASE coalesce(p_cinema,'')
      WHEN 'frames' THEN b.kind='single' AND (b.solution->>'cinema_media' IN ('frame','still')
        OR b.solution->>'illustration_url' ~ '/media/cinema/frame-[0-9]{2}\.jpg$')
      WHEN 'clips' THEN b.kind='video' AND b.solution->>'media_url' ~ '^https://rutube\.ru/play/embed/[a-f0-9]{32}\?t='
      ELSE true
    END;
  sample:=public.qwiz_uniform_question_ids(ids,least(100,greatest(1,coalesce(p_count,5))));
  RETURN QUERY SELECT b.* FROM unnest(sample) WITH ORDINALITY x(id,ord)
    JOIN public.qwiz_bank b ON b.id=x.id AND b.owner_id=p_owner AND b.topic_id=p_topic
    ORDER BY x.ord;
END
$$;
REVOKE ALL ON FUNCTION public.qwiz_round_sample(uuid,uuid,jsonb,text,integer) FROM PUBLIC, anon, authenticated;

-- Preview uses the same server-side pool; no old page, offset, or per-mode quotas.
CREATE OR REPLACE FUNCTION public.qwiz_preview_round_sample(p_topic uuid,p_modes jsonb,p_cinema text,p_count integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE owner_id uuid:=(select auth.uid());
BEGIN
  IF owner_id IS NULL OR NOT coalesce(public.org_quiz_is_admin_check(),false) THEN
    RAISE EXCEPTION 'Недостаточно прав';
  END IF;
  RETURN (SELECT jsonb_build_object('items',coalesce(
    jsonb_agg(to_jsonb(q)-'owner_id'-'ordinality' ORDER BY q.ordinality),'[]'::jsonb))
    FROM public.qwiz_round_sample(owner_id,p_topic,p_modes,p_cinema,p_count) WITH ORDINALITY q);
END
$$;
REVOKE ALL ON FUNCTION public.qwiz_preview_round_sample(uuid,jsonb,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_preview_round_sample(uuid,jsonb,text,integer) TO authenticated;

-- Reuse the deployed compiler and change only the row-selection block. Preserve
-- all validation, timer logic, timeline structure, and answer transformations.
DO $release$
DECLARE
  body text:=pg_get_functiondef('public.qwiz_compile_build(uuid,text,boolean)'::regprocedure);
  start_pos integer;
  end_pos integer;
  old_query text;
  needed text;
  launcher text:=pg_get_functiondef('public.qwiz_launch_build(uuid,text,integer)'::regprocedure);
BEGIN
  IF strpos(launcher,'qwiz_compile_build(')=0 THEN
    RAISE EXCEPTION 'Launcher does not use the common QWIZ compiler; no changes applied';
  END IF;
  IF strpos(body,'public.qwiz_round_sample(v_owner,')>0 THEN RETURN; END IF;
  start_pos:=strpos(body,'select * from public.qwiz_bank b where b.owner_id=v_owner and b.topic_id=v_card.topic_id');
  end_pos:=strpos(body,'limit v_limit offset v_skip');
  IF start_pos=0 OR end_pos<=start_pos THEN
    RAISE EXCEPTION 'Unexpected QWIZ selection block; no changes applied';
  END IF;
  old_query:=substring(body from start_pos for end_pos-start_pos+length('limit v_limit offset v_skip'));
  FOREACH needed IN ARRAY ARRAY['v_card.settings->>''cinema_mode''','b.id=any(v_used)','v_geo_round','v_flags','qwiz_flags_question_valid','order by case when v_order'] LOOP
    IF strpos(old_query,needed)=0 THEN RAISE EXCEPTION 'Unexpected QWIZ filter %; no changes applied',needed; END IF;
  END LOOP;
  body:=overlay(body placing
    'select * from public.qwiz_round_sample(v_owner,v_card.topic_id,v_modes,v_card.settings->>''cinema_mode'',v_limit)'
    from start_pos for length(old_query));
  body:=replace(body,'v_used:=array_append(v_used,v_question.id);','');
  body:=regexp_replace(body,'v_used uuid\[\]:=\x27\{\}\x27::uuid\[\];[ ]*','','g');
  body:=replace(replace(body,' v_skip integer;',''),' v_order text;','');
  body:=regexp_replace(body,'^[ \t]*v_(skip|order):=[^;]*;\n','','gn');
  body:=replace(body,' с выбранного номера','');
  IF body ~ '\mv_(skip|order|used)\M' THEN RAISE EXCEPTION 'Legacy sampling still present; no changes applied'; END IF;
  EXECUTE body;
END
$release$;
NOTIFY pgrst, 'reload schema';
COMMIT;
