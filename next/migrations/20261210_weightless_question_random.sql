-- Equal-probability question draws; no historical weights or additional RPC.
-- The existing compiler and snapshot/authorization contract are preserved.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION public.qwiz_round_sample_with_usage(p_owner uuid, p_topic uuid, p_modes jsonb, p_cinema text, p_count integer, p_history jsonb, p_local jsonb)
 RETURNS SETOF qwiz_bank
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  topic_name text;
  sample uuid[]:='{}'::uuid[];
  bucket record;
  remaining integer:=least(100,greatest(1,coalesce(p_count,5)));
  modes jsonb:=CASE WHEN jsonb_typeof(p_modes)='array' THEN p_modes ELSE '[]'::jsonb END;
BEGIN
  SELECT t.name INTO topic_name FROM public.qwiz_topics t WHERE t.id=p_topic AND t.owner_id=p_owner;
  IF NOT FOUND THEN RETURN; END IF;

  -- Only one eligible pool scan; duplicate content has one ticket.
  -- Historical usage is deliberately ignored, including through legacy callers.
  FOR bucket IN
    WITH candidates AS MATERIALIZED (
   SELECT b.id,public.qwiz_task_key(b.kind,b.prompt,b.options,b.solution) AS task_key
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
    END
    ), unique_tasks AS (
      SELECT DISTINCT ON (task_key) id,task_key FROM candidates ORDER BY task_key,id
    )
    SELECT coalesce((p_local->>task_key)::int,0) AS cycle,
           array_agg(id ORDER BY id) AS ids
    FROM unique_tasks GROUP BY 1 ORDER BY 1
  LOOP
    -- Current-game cycle only: no repeat before the eligible pool is exhausted.
    -- Every question in the eligible cycle has exactly one ticket.
    sample:=sample||public.qwiz_uniform_question_ids(bucket.ids,remaining);
    remaining:=least(100,greatest(1,coalesce(p_count,5)))-cardinality(sample);
    EXIT WHEN remaining<=0;
  END LOOP;

  RETURN QUERY SELECT b.* FROM unnest(sample) WITH ORDINALITY x(id,ord)
    JOIN public.qwiz_bank b ON b.id=x.id AND b.owner_id=p_owner AND b.topic_id=p_topic
    ORDER BY x.ord;
END
$function$;

REVOKE ALL ON FUNCTION public.qwiz_round_sample_with_usage(uuid,uuid,jsonb,text,integer,jsonb,jsonb) FROM PUBLIC,anon,authenticated;

DO $patch$
DECLARE body text:=pg_get_functiondef('public.qwiz_compile_build(uuid,text,boolean)'::regprocedure);
BEGIN
 IF strpos(body,'v_history:=public.qwiz_build_task_usage(p_build);')>0 THEN
   IF strpos(body,'v_limit,v_history,v_local)')=0 THEN
     RAISE EXCEPTION 'Unexpected question compiler; refusing migration';
   END IF;
   body:=replace(body,'v_history:=public.qwiz_build_task_usage(p_build);','');
   body:=replace(body,' v_history jsonb;','');
   body:=replace(body,'v_limit,v_history,v_local)','v_limit,''{}''::jsonb,v_local)');
   IF strpos(body,'v_history')>0 THEN RAISE EXCEPTION 'Historical selection remains'; END IF;
   EXECUTE body;
 ELSIF strpos(body,'v_limit,''{}''::jsonb,v_local)')=0 THEN
   RAISE EXCEPTION 'Unexpected question compiler; refusing migration';
 END IF;
END
$patch$;

-- Existing historical rows remain intact; new question opens need no history write
-- for selection. Preserve all game results and question-run tracking.
ALTER TABLE public.qwiz_question_runs DISABLE TRIGGER qwiz_task_history_insert;

-- Fail the migration if the real catalog contradicts history independence,
-- unique selection or current-game exclusion. No test data is written.
DO $verify$
DECLARE
  own uuid; topic uuid; first_draw uuid[]; second_draw uuid[]; next_draw uuid[];
  historical jsonb; used_here jsonb;
BEGIN
 SELECT t.owner_id,t.id INTO own,topic
 FROM public.qwiz_topics t JOIN public.qwiz_bank b ON b.topic_id=t.id AND b.owner_id=t.owner_id
 WHERE t.name NOT IN ('Флаги мира','География России')
 AND b.kind IN ('single','boolean','multi','match','order','sequence','text','number','date','estimate','riddle','puzzle','blitz','flag','portrait','image','audio','video','map','poll','hotspot')
 GROUP BY t.owner_id,t.id HAVING count(DISTINCT public.qwiz_task_key(b.kind,b.prompt,b.options,b.solution))>=10
 ORDER BY t.id LIMIT 1;
 IF topic IS NOT NULL THEN
   SELECT jsonb_object_agg(task_key,999) INTO historical FROM (
     SELECT DISTINCT public.qwiz_task_key(b.kind,b.prompt,b.options,b.solution) task_key
     FROM public.qwiz_bank b WHERE b.owner_id=own AND b.topic_id=topic
     ORDER BY 1 LIMIT 8
   ) keys;
   PERFORM pg_catalog.setseed(0.341);
   SELECT array_agg(q.id ORDER BY q.ordinality),
          jsonb_object_agg(public.qwiz_task_key(q.kind,q.prompt,q.options,q.solution),1)
     INTO first_draw,used_here
     FROM public.qwiz_round_sample_with_usage(own,topic,'[]','',5,'{}','{}') WITH ORDINALITY q;
   PERFORM pg_catalog.setseed(0.341);
   SELECT array_agg(q.id ORDER BY q.ordinality) INTO second_draw
     FROM public.qwiz_round_sample_with_usage(own,topic,'[]','',5,historical,'{}') WITH ORDINALITY q;
   SELECT array_agg(q.id ORDER BY q.ordinality) INTO next_draw
     FROM public.qwiz_round_sample_with_usage(own,topic,'[]','',5,historical,used_here) WITH ORDINALITY q;
   IF cardinality(first_draw)<>5 OR first_draw IS DISTINCT FROM second_draw
      OR cardinality(next_draw)<>5 OR first_draw && next_draw THEN
     RAISE EXCEPTION 'QWIZ uniform selection verification failed';
   END IF;
 END IF;
END
$verify$;
