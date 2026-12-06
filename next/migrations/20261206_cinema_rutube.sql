-- QWIZ-PARTY: add a film round filter on the existing read paths and seed official embeds.
-- Keep only candidates with verified playback or positive provider availability.
-- Georestricted animation remains in the still-image round, not the video seed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='25s';
DO $release$
DECLARE
 r record;
 body text;
 anchor text;
 predicate text;
 value_expr text;
 filter_sql text := $filter$
 AND CASE coalesce(@mode@,'')
   WHEN 'frames' THEN @alias@.kind = 'single' AND
    (@alias@.solution->>'cinema_media' IN ('frame','still')
      OR @alias@.solution->>'illustration_url' ~ '/media/cinema/frame-[0-9]{2}\.jpg$')
   WHEN 'clips' THEN @alias@.kind = 'video' AND
    @alias@.solution->>'media_url' ~ '^https://rutube\.ru/play/embed/[a-f0-9]{32}\?t='
   ELSE true
 END
$filter$;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('qwiz_studio(text,jsonb)','from public.qwiz_bank q where q.owner_id=v_user','q','p_input->>''cinema_mode''',2),
  ('qwiz_compile_build(uuid,text,boolean)','b.owner_id=v_owner and b.topic_id=v_card.topic_id','b','v_card.settings->>''cinema_mode''',1)
 ) AS f(sig,needle,alias_,expr,n)
 LOOP
  body:=pg_get_functiondef(('public.'||r.sig)::regprocedure);
  anchor:=r.needle;
  value_expr:=r.expr;
  IF strpos(body,value_expr)>0 THEN CONTINUE; END IF;
  IF ((length(body)-length(replace(body,anchor,'')))/length(anchor))<>r.n THEN
   RAISE EXCEPTION 'Unrecognized QWIZ definition for %, no changes applied',r.sig;
  END IF;
  predicate:=replace(replace(filter_sql,'@alias@',r.alias_),'@mode@',value_expr);
  EXECUTE replace(body,anchor,anchor||predicate);
 END LOOP;
END
$release$;
DO $seed$
DECLARE
 library_owner uuid;
 target_topic uuid;
BEGIN
 SELECT owner_id INTO STRICT library_owner FROM public.qwiz_topics WHERE name='Флаги мира';
 IF NOT EXISTS (SELECT 1 FROM public.qwiz_topics WHERE owner_id=library_owner AND name='География России') THEN
  RAISE EXCEPTION 'Cannot verify the QWIZ library';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext(library_owner::text||':cinema-rutube-20261206'));
 SELECT id INTO STRICT target_topic FROM public.qwiz_topics WHERE owner_id=library_owner AND name IN ('Стоп-кадр: кино и мультфильмы','Кино и мультфильмы');
 UPDATE public.qwiz_topics SET name='Кино и мультфильмы' WHERE id=target_topic AND name<>'Кино и мультфильмы';
 INSERT INTO public.qwiz_bank(owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation,tags)
 SELECT library_owner,target_topic,'video',q.prompt,q.options,
  jsonb_build_object('correct',q.correct,'cinema',true,'cinema_media','rutube','media_url','https://rutube.ru/play/embed/'||q.id||'?t='||q.start_at||'&stopTime='||(q.start_at+10),
  'source_urls',jsonb_build_array('https://rutube.ru/video/'||q.id||'/')),
  2,'Правильный ответ: «'||(q.options->>q.correct)||'». Источник: официальный канал '||q.studio||' на RUTUBE.',
  ARRAY['cinema:rutube-10s:20261206','cinema:rutube:'||q.id]
 FROM (VALUES
    ('eb2ac6e99831ac6d065bbe98b56b771c', 24, 'Из какого фильма этот отрывок?', '["Застава Ильича", "Я шагаю по Москве", "Три тополя на Плющихе", "Девять дней одного года"]'::jsonb, 1, '«Мосфильма»'),
    ('8e8558827af070a377363f320f94c288', 19, 'Из какого фильма этот отрывок?', '["Чучело", "Доживём до понедельника", "Большая перемена", "Розыгрыш"]'::jsonb, 2, '«Мосфильма»'),
    ('abda3ca14eaffb5f9e27f9104a8cfb3c', 25, 'Из какого фильма этот отрывок?', '["Молчание доктора Ивенса", "Солярис", "Сталкер", "Через тернии к звёздам"]'::jsonb, 1, '«Мосфильма»'),
    ('c3473ffe835764b9c8b4e1889d0f7e11', 29, 'Из какого фильма этот отрывок?', '["Иван Васильевич меняет профессию", "Не может быть!", "Кавказская пленница", "Бриллиантовая рука"]'::jsonb, 0, '«Мосфильма»'),
    ('ef35652b05fe3872eee080cc9ed6077c', 53, 'Из какого фильма этот отрывок?', '["Совсем пропащий", "Мимино", "Афоня", "Осенний марафон"]'::jsonb, 2, '«Мосфильма»'),
    ('29adafa6ded04970161ecef6ae23f43c', 44, 'Из какого фильма этот отрывок?', '["По семейным обстоятельствам", "Будьте моим мужем", "Родня", "Суета сует"]'::jsonb, 0, '«Мосфильма»'),
    ('8ae6c9c9c315a3f8d1ae25b2d2e70297', 19, 'Из какого фильма этот отрывок?', '["Афоня", "Гараж", "Мимино", "Паспорт"]'::jsonb, 2, '«Мосфильма»'),
    ('7b0c9cd1646c90729d7fe5211a6a7c5d', 21, 'Из какого фильма этот отрывок?', '["Девчата", "Добровольцы", "Высота", "Неподдающиеся"]'::jsonb, 0, '«Мосфильма»'),
    ('7463b72242a06fb86232b19cd8e7f121', 200, 'Из какого фильма этот отрывок?', '["Зигзаг удачи", "Ирония судьбы, или С лёгким паром!", "Вокзал для двоих", "Старики-разбойники"]'::jsonb, 1, '«Мосфильма»'),
    ('e852c57b0bbd2d888029cce23ff103a1', 23, 'Из какого фильма этот отрывок?', '["Свой среди чужих, чужой среди своих", "Неуловимые мстители", "Белое солнце пустыни", "Достояние республики"]'::jsonb, 2, '«Мосфильма»'),
    ('fea1f9fbc3d8c3378058d9927e931010', 25, 'Из какого фильма этот отрывок?', '["Тот самый Мюнхгаузен", "Обыкновенное чудо", "Формула любви", "Дом, который построил Свифт"]'::jsonb, 0, '«Мосфильма»'),
    ('20fb6a8fb5dfa443870070a6c600bf84', 11, 'Из какого фильма этот отрывок?', '["Кин-дза-дза!", "Сталкер", "Солярис", "Письма мёртвого человека"]'::jsonb, 0, '«Мосфильма»'),
    ('cd7a7a1e11c7708117685e9417dbdaf4', 20, 'Из какого фильма этот отрывок?', '["Обыкновенное чудо", "Формула любви", "Дом, который построил Свифт", "Убить дракона"]'::jsonb, 1, '«Мосфильма»'),
    ('6d47b62c58c31764bfbf37740e5c66c2', 13, 'Из какого фильма этот отрывок?', '["Спортлото-82", "Бриллиантовая рука", "Кавказская пленница", "Операция «Ы» и другие приключения Шурика"]'::jsonb, 2, '«Мосфильма»'),
    ('2243613770b833814cc852605c676223', 31, 'Из какого фильма этот отрывок?', '["12 стульев", "Инкогнито из Петербурга", "Не может быть!", "Золотой телёнок"]'::jsonb, 0, '«Мосфильма»'),
    ('526f1ce0006100a2d49379fe21dce258', 71, 'Из какого фильма этот отрывок?', '["Сталкер", "Зеркало", "Ностальгия", "Солярис"]'::jsonb, 0, '«Мосфильма»'),
    ('09a28b2973967fecff76778cd16025a9', 13, 'Из какого фильма этот отрывок?', '["Розыгрыш", "Курьер", "Куколка", "Чучело"]'::jsonb, 1, '«Мосфильма»')
 ) AS q(id,start_at,prompt,options,correct,studio)
 WHERE NOT EXISTS (SELECT 1 FROM public.qwiz_bank b WHERE b.topic_id=target_topic AND 'cinema:rutube:'||q.id=ANY(b.tags));
END
$seed$;
COMMIT;
