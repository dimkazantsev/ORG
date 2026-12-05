-- Seed only the library that owns the existing unique «Флаги мира» topic.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
DO $cinema$
DECLARE
  owner uuid;
  topic uuid;
  existing_topics integer;
  title constant text:='Стоп-кадр: кино и мультфильмы';
  base constant text:='https://dimkazantsev.github.io/ORG/next/media/cinema/';
BEGIN
  IF (SELECT count(*) FROM public.qwiz_topics t WHERE t.name='Флаги мира')<>1 THEN
    RAISE EXCEPTION 'Cannot identify a unique existing QWIZ library';
  END IF;
  SELECT t.owner_id INTO STRICT owner FROM public.qwiz_topics t WHERE t.name='Флаги мира';
  IF NOT EXISTS(SELECT 1 FROM public.qwiz_topics t WHERE t.owner_id=owner AND t.name='География России') THEN
    RAISE EXCEPTION 'Existing geography topic does not belong to the target library';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(owner::text||':cinema-starter-v1'));
  SELECT count(*) INTO existing_topics FROM public.qwiz_topics t WHERE t.owner_id=owner AND t.name=title;
  IF existing_topics>1 THEN RAISE EXCEPTION 'Duplicate Cinema topic: nothing changed'; END IF;
  SELECT t.id INTO topic FROM public.qwiz_topics t WHERE t.owner_id=owner AND t.name=title;
  IF topic IS NULL THEN
    INSERT INTO public.qwiz_topics(owner_id,name,category) VALUES(owner,title,'Кино и музыка') RETURNING id INTO topic;
  END IF;
  INSERT INTO public.qwiz_bank(owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation,tags)
  SELECT owner,topic,q.kind,q.prompt,q.options,
    jsonb_build_object('correct',q.correct,'cinema',true,'source_urls',jsonb_build_array(q.source))||
    CASE WHEN q.kind='video' THEN jsonb_build_object('media_url',base||q.asset)
         WHEN q.asset IS NOT NULL THEN jsonb_build_object('illustration_url',base||q.asset) ELSE '{}'::jsonb END,
    q.difficulty,q.explanation,ARRAY['cinema:starter:v1',q.tag]
  FROM (VALUES
    ('cinema:frame-01','single','Из какого немого фильма этот кадр с героиней в необычном марсианском костюме?',
     '["Аэлита","Луч смерти","Космический рейс","Межпланетная революция"]'::jsonb,0,2,
     '«Аэлита» (1924) — фантастический фильм Якова Протазанова. Кадр: Wikimedia Commons, общественное достояние.',
     'frame-01.jpg','https://commons.wikimedia.org/wiki/File:Aelita_screenshot.jpg'),
    ('cinema:frame-02','single','В каком фильме Сергея Эйзенштейна появляется этот корабль?',
     '["Стачка","Октябрь","Броненосец «Потёмкин»","Александр Невский"]'::jsonb,2,2,
     '«Броненосец „Потёмкин“» вышел в 1925 году. Кадр: Wikimedia Commons, общественное достояние.',
     'frame-02.jpg','https://commons.wikimedia.org/wiki/File:Battleship_Potemkin-Ship_portrait-2x3.jpg'),
    ('cinema:clip-03','video','Посмотрите короткий немой фрагмент. Из какого мультфильма он взят?',
     '["Почта","Каток","Межпланетная революция","Винтик-Шпинтик"]'::jsonb,1,2,
     'Это «Каток» (1927), рисованный мультфильм Юрия Желябужского. Фрагмент 00:53–00:58: Wikimedia Commons, общественное достояние.',
     'clip-03.webm','https://commons.wikimedia.org/wiki/File:1927._%D0%9A%D0%B0%D1%82%D0%BE%D0%BA.ogv'),
    ('cinema:clip-04','video','В каком советском мультфильме заказное письмо становится частью истории?',
     '["Каток","Китай в огне","Межпланетная революция","Почта"]'::jsonb,3,3,
     '«Почта» (1929) — немой мультфильм Михаила Цехановского по произведению Самуила Маршака. Фрагмент 00:43–00:48: Wikimedia Commons, общественное достояние.',
     'clip-04.webm','https://commons.wikimedia.org/wiki/File:%D0%9F%D0%BE%D1%87%D1%82%D0%B0_(1929,_%D0%BD%D0%B5%D0%BC%D0%BE%D0%B9).webm'),
    ('cinema:modern-01','single','Кто поставил российский семейный фильм «Чебурашка», вышедший в 2023 году?',
     '["Дмитрий Дьяченко","Алексей Учитель","Тимур Бекмамбетов","Николай Лебедев"]'::jsonb,0,1,
     'Режиссёр фильма — Дмитрий Дьяченко. Источник: киностудия Yellow, Black and White.',
     NULL,'https://ybw-group.ru/news/cheburashka-2-zapuschen-v-proizvodstvo'),
    ('cinema:modern-02','single','В каком российском фильме Иван из современной Москвы оказывается в сказочном Белогорье?',
     '["Конёк-горбунок","По щучьему велению","Последний богатырь","Огниво"]'::jsonb,2,1,
     'Это сюжет первого «Последнего богатыря» (2017). Источник: продюсерская компания «Кинослово».',
     NULL,'https://www.kinoslovo.com/films/posledniy-bogatyr')
  ) AS q(tag,kind,prompt,options,correct,difficulty,explanation,asset,source)
  WHERE NOT EXISTS (SELECT 1 FROM public.qwiz_bank b WHERE b.owner_id=owner AND b.topic_id=topic AND q.tag=ANY(b.tags));
  IF (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=owner AND b.topic_id=topic AND b.tags @> ARRAY['cinema:starter:v1'])<>6 THEN
    RAISE EXCEPTION 'Incomplete Cinema starter; transaction rolled back';
  END IF;
END $cinema$;
COMMIT;
