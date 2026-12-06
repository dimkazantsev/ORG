-- Import only the isolated QWIZ owner's UN anthem theme. No other questions change.
BEGIN;
SET LOCAL statement_timeout='25s';
SET LOCAL lock_timeout='5s';
DO $anthem_seed$
DECLARE
  own uuid;
  tid uuid;
  topic_name constant text:='Гимны государств — членов ООН';
  pack_tag constant text:='anthem:un-members-v1';
  payload constant jsonb:=$anthem_payload$__ANTHEM_PACK__$anthem_payload$::jsonb;
  pack constant jsonb:=payload->'cards';
  n constant integer:=jsonb_array_length(pack);
BEGIN
  IF jsonb_array_length(payload->'members')<>193 OR n<1 OR n>193 OR
     (SELECT count(DISTINCT x->>'iso') FROM jsonb_array_elements(pack) x)<>n OR
     EXISTS (SELECT 1 FROM jsonb_array_elements(pack) x WHERE
       NOT ((payload->'members') ? (x->>'iso')) OR
       jsonb_array_length(x->'options')<>4 OR
       (x->>'correct')::int NOT BETWEEN 0 AND 3 OR
       (x->'options'->>((x->>'correct')::int)) IS DISTINCT FROM x->>'country' OR
       (x->>'media') !~ '^https://[^[:space:]]+$' OR
       (x->>'source') !~ '^https://[^[:space:]]+$')
  THEN RAISE EXCEPTION 'Invalid anthem pack'; END IF;
  SELECT t.owner_id INTO STRICT own FROM public.qwiz_topics t
  WHERE t.name='Флаги мира' AND EXISTS (
    SELECT 1 FROM public.qwiz_topics g WHERE g.owner_id=t.owner_id AND g.name='География России');
  PERFORM pg_advisory_xact_lock(hashtext(own::text||':'||pack_tag));
  IF (SELECT count(*) FROM public.qwiz_topics WHERE owner_id=own AND name=topic_name)>1
  THEN RAISE EXCEPTION 'Ambiguous anthem theme'; END IF;
  SELECT id INTO tid FROM public.qwiz_topics WHERE owner_id=own AND name=topic_name;
  IF tid IS NULL THEN
    INSERT INTO public.qwiz_topics(owner_id,name,category) VALUES(own,topic_name,'География') RETURNING id INTO tid;
  END IF;
  -- Only withdraw generated entries explicitly listed as omitted in the catalogue.
  -- Prior media and answer data remain recoverable from repository history.
  DELETE FROM public.qwiz_bank b USING jsonb_array_elements(payload->'omitted') x
  WHERE b.owner_id=own AND b.topic_id=tid AND b.kind='audio'
    AND b.tags @> ARRAY[pack_tag,'anthem:published','anthem:iso:'||(x->>'iso')]
    AND b.solution->>'anthem_iso'=x->>'iso';
  UPDATE public.qwiz_bank b
  SET options=q.options,
      solution=b.solution||jsonb_build_object('correct',q.correct,'media_url',q.media,
        'anthem_title',q.title,'source_urls',jsonb_build_array(q.source,q."licenseUrl",q."statusSource"),
        'attribution',q.credit,'license',q.license),
      explanation=q.explanation
  FROM jsonb_to_recordset(pack) AS q(iso text,title text,options jsonb,correct integer,media text,
      source text,"licenseUrl" text,"statusSource" text,credit text,license text,explanation text)
  WHERE b.owner_id=own AND b.topic_id=tid AND b.kind='audio'
    AND b.tags @> ARRAY[pack_tag,'anthem:published','anthem:iso:'||q.iso]
    AND b.solution->>'anthem_iso'=q.iso
    AND (b.solution->>'media_url',b.options,b.explanation,b.solution->'source_urls')
      IS DISTINCT FROM (q.media,q.options,q.explanation,jsonb_build_array(q.source,q."licenseUrl",q."statusSource"));
  INSERT INTO public.qwiz_bank(owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation,tags)
  SELECT own,tid,'audio','Гимн какого государства звучит?',q.options,
    jsonb_build_object('correct',q.correct,'media_url',q.media,'anthem_iso',q.iso,
      'anthem_title',q.title,'source_urls',jsonb_build_array(q.source,q."licenseUrl",q."statusSource"),
      'attribution',q.credit,'license',q.license),
    2,q.explanation,ARRAY[pack_tag,'anthem:published','anthem:iso:'||q.iso]
  FROM jsonb_to_recordset(pack) AS q(iso text,title text,options jsonb,correct integer,media text,
      source text,"licenseUrl" text,"statusSource" text,credit text,license text,explanation text)
  WHERE NOT EXISTS (SELECT 1 FROM public.qwiz_bank b WHERE b.owner_id=own AND b.topic_id=tid
      AND b.tags @> ARRAY[pack_tag,'anthem:iso:'||q.iso]);
  IF (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=own AND b.topic_id=tid
      AND b.kind='audio' AND b.tags @> ARRAY[pack_tag,'anthem:published'])<>n
  THEN RAISE EXCEPTION 'Anthem topic verification failed'; END IF;
END $anthem_seed$;
COMMIT;
