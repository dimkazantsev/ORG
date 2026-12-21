-- Source-compiled classroom formats, installed only on the dedicated idle store.
-- catalog_layout=2 is minted by native_launch_arm in the owner's launch transaction.
-- No client or worker can write the flag. Existing static profiles stay at revision 1.
ALTER TABLE qwiz_release.classroom_group ADD COLUMN catalog_layout smallint NOT NULL DEFAULT 1
 CHECK(catalog_layout IN(1,2));
CREATE FUNCTION qwiz_release.catalog_layout_v2(t jsonb, qs jsonb, expected_build uuid, expected_room uuid,
 intro boolean, captain jsonb, roulette jsonb, noise jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $catalog_layout$
DECLARE i int:=0; qi int:=0; startq int; cfg jsonb; ty text; mode text; slot jsonb; c jsonb;
 geo_count int:=0; seen_c boolean:=false; seen_r boolean:=false; seen_n boolean:=false;
BEGIN
 IF jsonb_typeof(t) IS DISTINCT FROM 'array' OR jsonb_typeof(qs) IS DISTINCT FROM 'array'
 OR jsonb_array_length(t) NOT BETWEEN 2 AND 60 OR jsonb_array_length(qs) NOT BETWEEN 1 AND 100
 OR t->-1->>'type' IS DISTINCT FROM 'finale' OR intro IS DISTINCT FROM (t->0->>'type'='intro')
 OR (SELECT count(*) FROM public.qwiz_build_cards WHERE build_id=expected_build)<>jsonb_array_length(t) THEN RETURN false; END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(t) LOOP
   ty:=c->>'type'; cfg:=c->'settings'; mode:=cfg->>'arcade_mode';
   IF jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR (c->'first_question') IS DISTINCT FROM to_jsonb(qi)
    OR NOT EXISTS(SELECT FROM public.qwiz_build_cards s WHERE s.build_id=expected_build AND s.position=i
        AND s.card_type=ty AND (s.settings->>'arcade_mode') IS NOT DISTINCT FROM mode
        AND to_jsonb(s.topic_id) IS NOT DISTINCT FROM NULLIF(c->'topic_id','null'::jsonb))
    THEN RETURN false; END IF;
   IF ty='intro' AND mode IS NULL THEN
     IF i<>0 OR t->1->>'type' IS DISTINCT FROM 'round' OR t->1#>>'{settings,arcade_mode}' IS NOT NULL THEN RETURN false; END IF;
   ELSIF ty='finale' AND mode IS NULL THEN
     IF i<>jsonb_array_length(t)-1 THEN RETURN false; END IF;
   ELSIF ty='round' AND mode IS NULL THEN
     startq:=qi;
     WHILE qi<jsonb_array_length(qs) AND qs->qi->'round_index'=to_jsonb(i) LOOP qi:=qi+1; END LOOP;
     IF startq=qi THEN RETURN false; END IF;
   ELSIF ty='round' AND mode='russia_map' THEN
     IF qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 OR NOT EXISTS(
       SELECT FROM public.qwiz_fixture_geo_cards g WHERE g.room_id=expected_room AND g.card_position=i
       AND g.config->'card'=to_jsonb(i) AND g.config->'geo_modes'=cfg->'geo_modes') THEN RETURN false; END IF;
     geo_count:=geo_count+1;
   ELSIF ty IN('duel','bonus') AND mode IN('blitz','tug','noise','captain','sequence_memory') THEN
     IF qi NOT BETWEEN 1 AND jsonb_array_length(qs)-1 OR (ty='duel' AND mode<>'captain') THEN RETURN false; END IF;
     IF mode='blitz' THEN
       slot:=roulette;
       IF seen_r OR slot->>'mode' IS DISTINCT FROM 'roulette' THEN RETURN false; END IF;
       seen_r:=true;
     ELSIF mode='noise' THEN
       slot:=noise;
       IF seen_n OR slot->>'mode' IS DISTINCT FROM 'noise'
         OR slot->>'noise_mode' IS DISTINCT FROM coalesce(cfg->>'noise_mode','hall') THEN RETURN false; END IF;
       seen_n:=true;
     ELSE
       slot:=captain;
       IF seen_c OR slot->>'mode' IS DISTINCT FROM (CASE WHEN mode='captain' THEN NULL::text ELSE mode END) THEN RETURN false; END IF;
       seen_c:=true;
     END IF;
     IF slot->'card' IS DISTINCT FROM to_jsonb(i) THEN RETURN false; END IF;
   ELSE RETURN false;
   END IF;
   i:=i+1;
 END LOOP;
 RETURN qi=jsonb_array_length(qs) AND (roulette IS NOT NULL)=seen_r AND (captain IS NOT NULL)=seen_c
   AND (noise IS NOT NULL)=seen_n AND geo_count=(SELECT count(*) FROM public.qwiz_fixture_geo_cards WHERE room_id=expected_room);
END $catalog_layout$;
REVOKE ALL ON FUNCTION qwiz_release.catalog_layout_v2(jsonb,jsonb,uuid,uuid,boolean,jsonb,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator,qwiz_fixture_answer_runtime;
