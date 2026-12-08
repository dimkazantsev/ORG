-- Match video answers to explicitly catalogued stills, not actor answers or posters.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='25s';
WITH mapping(title,asset) AS (VALUES
 ('Большая перемена','c100-sov-bolshaya-peremena.jpg'),
 ('Бриллиантовая рука','c100-sov-brilliantovaya-ruka.jpg'),
 ('Девчата','c100-sov-devchata.jpg'),
 ('Джентльмены удачи','c100-sov-dzhentlmeny-udachi.jpg'),
 ('Иван Васильевич меняет профессию','c100-sov-ivan-vasilevich-menyaet-professiyu.jpg'),
 ('Ирония судьбы, или С лёгким паром!','c100-sov-ironiya-sudby-ili-s-legkim-parom.jpg'),
 ('Кавказская пленница','c100-sov-kavkazskaya-plennitsa-ili-novye-priklyucheniya-shurika.jpg'),
 ('Кавказская пленница, или Новые приключения Шурика','c100-sov-kavkazskaya-plennitsa-ili-novye-priklyucheniya-shurika.jpg'),
 ('Кин-дза-дза!','c100-sov-kin-dza-dza.jpg'),
 ('Любовь и голуби','c100-sov-lyubov-i-golubi.jpg'),
 ('Москва слезам не верит','c100-sov-moskva-slezam-ne-verit.jpg'),
 ('Они сражались за Родину','c100-sov-oni-srazhalis-za-rodinu.jpg'),
 ('Операция «Ы» и другие приключения Шурика','c100-sov-operatsiya-y-i-drugie-priklyucheniya-shurika.jpg'),
 ('Покровские ворота','c100-sov-pokrovskie-vorota.jpg'),
 ('Ширли-мырли','c100-shirli-myrli.jpg')
), candidates AS (
 SELECT DISTINCT ON(v.id) v.id,s.solution->>'illustration_url' AS image,s.solution->'source_urls' AS sources
 FROM public.qwiz_bank v
 JOIN public.qwiz_topics t ON t.id=v.topic_id
 JOIN mapping m ON m.title=CASE WHEN v.solution->>'correct' ~ '^[0-9]+$' THEN v.options->>((v.solution->>'correct')::int) END
 JOIN public.qwiz_bank s ON s.topic_id=v.topic_id AND s.owner_id=v.owner_id AND s.kind='single'
  AND s.solution->>'cinema_media'='still'
  AND s.solution->>'illustration_url'='https://dimkazantsev.github.io/ORG/next/media/cinema/'||m.asset
 WHERE t.name IN ('Кино и мультфильмы','Стоп-кадр: кино и мультфильмы')
  AND v.kind='video' AND nullif(v.solution->>'illustration_url','') IS NULL
 ORDER BY v.id,s.id
)
UPDATE public.qwiz_bank v
SET solution=v.solution||jsonb_strip_nulls(jsonb_build_object('illustration_url',c.image,'cinema_frame_sources',c.sources))
FROM candidates c WHERE v.id=c.id;

-- Previously compiled quizzes may lack the still. Resolve by the exact original clip
-- and owner, not by a question about an actor or a related location.
CREATE OR REPLACE FUNCTION public.qwiz_cinema_frame(q jsonb, owner_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
  (SELECT b.solution->>'illustration_url'
   FROM public.qwiz_bank b JOIN public.qwiz_topics t ON t.id=b.topic_id
   WHERE b.owner_id=$2 AND t.name IN ('Кино и мультфильмы','Стоп-кадр: кино и мультфильмы')
    AND b.kind='video' AND b.solution->>'media_url'=coalesce(nullif(q->>'media_url',''),q#>>'{solution,media_url}')
    AND b.solution->>'illustration_url' ~ '^https://'
    AND b.solution->>'illustration_url' !~ '/(altai-shukshin-house|solaris-set)[.]jpg$'
   ORDER BY b.id LIMIT 1),
  (SELECT f FROM (VALUES (nullif(q->>'illustration_url',''),1),(nullif(q#>>'{solution,illustration_url}',''),2)) AS a(f,priority)
   WHERE f ~ '^https://' AND f !~ '/(altai-shukshin-house|solaris-set)[.]jpg$' ORDER BY priority LIMIT 1),
  (SELECT b.solution->>'illustration_url'
   FROM public.qwiz_bank b JOIN public.qwiz_topics t ON t.id=b.topic_id
   WHERE b.owner_id=$2 AND t.name IN ('Кино и мультфильмы','Стоп-кадр: кино и мультфильмы')
    AND b.kind='single' AND b.solution->>'cinema_media' IN ('still','frame')
    AND b.solution->>'illustration_url' ~ '^https://'
    AND CASE WHEN b.solution->>'correct' ~ '^[0-9]+$' THEN b.options->>((b.solution->>'correct')::int) END
        = CASE WHEN coalesce(q#>>'{solution,correct}',q->>'correct') ~ '^[0-9]+$'
            THEN q->'options'->>(coalesce(q#>>'{solution,correct}',q->>'correct')::int) END
   ORDER BY b.id LIMIT 1)
 )
$$;
REVOKE ALL ON FUNCTION public.qwiz_cinema_frame(jsonb,uuid) FROM PUBLIC,anon,authenticated;
COMMIT;
