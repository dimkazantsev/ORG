-- Verified, non-partisan true/false questions. This only inserts into its named topic.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='35s';
DO $seed$
DECLARE
 library_owner uuid;
 topic uuid;
 topic_name constant text:='Политическое устройство России';
 pack_tag constant text:='politics:20261207';
 pack constant jsonb:=$catalog$__QWIZ_POLITICS_DATA__$catalog$::jsonb;
BEGIN
 IF jsonb_typeof(pack)<>'array' OR jsonb_array_length(pack)<>300 OR
    (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(pack) x)<>300 OR
    (SELECT count(DISTINCT x->>'claim') FROM jsonb_array_elements(pack) x)<>300 OR
    (SELECT count(*) FROM jsonb_array_elements(pack) x WHERE x->>'truth'='true')<>150 OR
    EXISTS (SELECT 1 FROM jsonb_array_elements(pack) x WHERE
      jsonb_typeof(x->'truth') IS DISTINCT FROM 'boolean' OR
      coalesce(x->>'claim','')='' OR coalesce(x->>'explanation','')='' OR
      coalesce(x->>'source','') !~ '^https://[^ /]+/[^ ]+$' OR
      coalesce(x->>'reference','')='' OR coalesce(x->>'section','')='' OR
      (x->>'correct')::int IS DISTINCT FROM CASE WHEN (x->>'truth')::boolean THEN 0 ELSE 1 END)
 THEN RAISE EXCEPTION 'Invalid QWIZ politics pack'; END IF;
 SELECT DISTINCT t.owner_id INTO STRICT library_owner FROM public.qwiz_topics t
 WHERE t.name='Флаги мира' AND EXISTS (
   SELECT 1 FROM public.qwiz_topics g WHERE g.owner_id=t.owner_id AND g.name='География России'
 );
 PERFORM pg_advisory_xact_lock(hashtext(library_owner::text||':'||pack_tag));
 IF (SELECT count(*) FROM public.qwiz_topics t WHERE t.owner_id=library_owner AND t.name=topic_name)>1
 THEN RAISE EXCEPTION 'Duplicate QWIZ politics topic; nothing changed'; END IF;
 SELECT t.id INTO topic FROM public.qwiz_topics t WHERE t.owner_id=library_owner AND t.name=topic_name;
 IF topic IS NULL THEN
   INSERT INTO public.qwiz_topics(owner_id,name,category)
   VALUES(library_owner,topic_name,'Общество и право') RETURNING id INTO topic;
 END IF;

 INSERT INTO public.qwiz_bank(owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation,tags)
 SELECT library_owner,topic,'boolean',q.claim,jsonb_build_array('Верно','Неверно'),
   jsonb_build_object('correct',q.correct,'source_urls',jsonb_build_array(q.source),
     'legal_reference',q.reference,'legal_snapshot','2025-12-31','civics_section',q.section),
   2, q.explanation||' Основание: '||rtrim(q.reference,'.')||'.',
   ARRAY[pack_tag,'politics:published','politics:id:'||q.id, CASE WHEN q.truth THEN 'politics:true' ELSE 'politics:false' END]
 FROM jsonb_to_recordset(pack) AS q(id text,claim text,truth boolean,correct integer,
   explanation text,source text,reference text,section text)
 WHERE NOT EXISTS(SELECT 1 FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic
   AND b.tags @> ARRAY[pack_tag,'politics:id:'||q.id]);

 IF (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic AND b.tags @> ARRAY[pack_tag,'politics:published'])<>300 OR
    (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic AND b.tags @> ARRAY[pack_tag,'politics:true'])<>150 OR
    (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=library_owner AND b.topic_id=topic AND b.tags @> ARRAY[pack_tag,'politics:false'])<>150
 THEN RAISE EXCEPTION 'QWIZ politics publication verification failed'; END IF;
END $seed$;
COMMIT;
