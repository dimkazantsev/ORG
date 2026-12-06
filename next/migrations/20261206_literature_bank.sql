-- One new topic; no changes to untagged questions or other topics.
-- The deployment script supplies a validated JSON payload for the data marker.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='35s';
DO $seed$
DECLARE
  library_owner uuid;
  topic uuid;
  topic_name constant text:='Русские писатели и поэты';
  pack_tag constant text:='literature:20261206';
  pack constant jsonb:=$catalog$__QWIZ_LITERATURE_DATA__$catalog$::jsonb;
BEGIN
  IF jsonb_typeof(pack)<>'array' OR jsonb_array_length(pack)<>400 OR
     (SELECT count(*) FROM jsonb_array_elements(pack) x WHERE x->>'scope'='ru')<>300 OR
     (SELECT count(*) FROM jsonb_array_elements(pack) x WHERE x->>'scope'='world')<>100 OR
     (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(pack) x)<>400 OR
     (SELECT count(DISTINCT x->>'excerpt') FROM jsonb_array_elements(pack) x)<>400 OR
     EXISTS(SELECT 1 FROM jsonb_array_elements(pack) x WHERE
       coalesce(x->>'format','') NOT IN ('poetry','prose') OR
       coalesce(x->>'units','') NOT IN ('5','6') OR
       coalesce(x->>'source','') !~ '^https://[^ /]+/[^ ]+$' OR
       coalesce(char_length(x->>'excerpt'),0) NOT BETWEEN 50 AND 620 OR
       coalesce(x->>'author','')='' OR coalesce(x->>'title','')='' OR
       coalesce(x->>'scope','') NOT IN ('ru','world') OR
       jsonb_typeof(x->'options') IS DISTINCT FROM 'array' OR
       jsonb_array_length(x->'options')<>4 OR
       (SELECT count(DISTINCT a) FROM jsonb_array_elements_text(x->'options') a)<>4 OR
       (x->>'correct')::int NOT BETWEEN 0 AND 3 OR
       (x->'options'->>((x->>'correct')::int)) IS DISTINCT FROM x->>'author')
  THEN RAISE EXCEPTION 'Invalid QWIZ literature pack'; END IF;

  SELECT DISTINCT t.owner_id INTO STRICT library_owner FROM public.qwiz_topics t
  WHERE t.name='Флаги мира' AND EXISTS (
    SELECT 1 FROM public.qwiz_topics g WHERE g.owner_id=t.owner_id AND g.name='География России'
  );
  PERFORM pg_advisory_xact_lock(hashtext(library_owner::text||':'||pack_tag));
  SELECT t.id INTO topic FROM public.qwiz_topics t WHERE t.owner_id=library_owner AND t.name=topic_name;
  IF (SELECT count(*) FROM public.qwiz_topics t WHERE t.owner_id=library_owner AND t.name=topic_name)>1
  THEN RAISE EXCEPTION 'Duplicate QWIZ literature topic; nothing changed'; END IF;
  IF topic IS NULL THEN
    INSERT INTO public.qwiz_topics(owner_id,name,category)
    VALUES(library_owner,topic_name,'Культура и искусство') RETURNING id INTO topic;
  END IF;

  INSERT INTO public.qwiz_bank(owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation,tags)
  SELECT library_owner,topic,'single','Кто написал этот отрывок?'||E'\n\n'||q.excerpt,q.options,
    jsonb_strip_nulls(jsonb_build_object(
      'correct',q.correct,'source_urls',jsonb_build_array(q.source),'literature_scope',q.scope,
      'literature_format',q.format,'work_title',q.title,'work_author',q.author,
      'country',nullif(q.country,''),'translation',nullif(q.translation,''),'license','Public domain source'
    )),
    CASE WHEN q.scope='world' THEN 3 ELSE 2 END,
    q.author||'. «'||q.title||'».'||
      CASE WHEN nullif(q.translation,'') IS NOT NULL THEN ' '||q.translation||'.' ELSE '' END,
    ARRAY[pack_tag,'literature:published','literature:'||q.scope,'literature:'||q.format,'literature:id:'||q.id]
  FROM jsonb_to_recordset(pack) AS q(id text,scope text,format text,author text,title text,
    excerpt text,source text,country text,translation text,options jsonb,correct integer)
  WHERE NOT EXISTS(SELECT 1 FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic
    AND b.tags @> ARRAY[pack_tag,'literature:id:'||q.id]);

  IF (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic AND b.tags @> ARRAY[pack_tag,'literature:published'])<>400 OR
     (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic AND b.tags @> ARRAY[pack_tag,'literature:published','literature:ru'])<>300 OR
     (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic AND b.tags @> ARRAY[pack_tag,'literature:published','literature:world'])<>100
  THEN RAISE EXCEPTION 'QWIZ literature publication verification failed'; END IF;
END $seed$;
COMMIT;
