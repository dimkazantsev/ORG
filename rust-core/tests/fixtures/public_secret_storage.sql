-- Disposable public-schema fixture only. No installation on application databases.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'qwiz_geo_stand' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR
    NOT EXISTS (SELECT FROM public.qwiz_rust_public_answer_fixture WHERE marker) THEN RAISE EXCEPTION 'fixture refused'; END IF;
END $$;
-- The catalogue and public-shaped tables are the original 30 authored templates.
CREATE TABLE IF NOT EXISTS public.qwiz_secret_code_catalog(
 n integer PRIMARY KEY CHECK(n between 1 and 30),
 title text NOT NULL, level integer NOT NULL CHECK(level between 1 and 5),
 length integer NOT NULL CHECK(length between 4 and 8), palette jsonb NOT NULL
);
INSERT INTO public.qwiz_secret_code_catalog(n,title,level,length,palette)
SELECT (x->>'n')::integer,x->>'name',(x->>'level')::integer,(x->>'length')::integer,x->'palette'
FROM jsonb_array_elements('[{"n":1,"name":"Красный сигнал","level":1,"length":4,"palette":["red","blue","yellow","green"]},{"n":2,"name":"Четыре цвета","level":1,"length":4,"palette":["red","blue","yellow","green"]},{"n":3,"name":"Первый повтор","level":1,"length":4,"palette":["red","blue","yellow","green"]},{"n":4,"name":"Двойной сигнал","level":1,"length":4,"palette":["red","blue","yellow","green"]},{"n":5,"name":"Перемена порядка","level":1,"length":4,"palette":["red","blue","yellow","green"]},{"n":6,"name":"Цветовая комбинация","level":1,"length":4,"palette":["red","blue","yellow","green"]},{"n":7,"name":"Европейская комбинация","level":2,"length":5,"palette":["ru","cn","br","jp","fr","de","it"]},{"n":8,"name":"Азиатский маршрут","level":2,"length":5,"palette":["ru","cn","br","jp","fr","de","it"]},{"n":9,"name":"Пять государств","level":2,"length":5,"palette":["ru","cn","br","jp","fr","de","it"]},{"n":10,"name":"Похожие триколоры","level":2,"length":5,"palette":["ru","cn","br","jp","fr","de","it"]},{"n":11,"name":"Возвращение флага","level":2,"length":5,"palette":["ru","cn","br","jp","fr","de","it"]},{"n":12,"name":"Международный код","level":2,"length":5,"palette":["ru","cn","br","jp","fr","de","it"]},{"n":13,"name":"Геральдический ряд","level":3,"length":6,"palette":["star","shield","crown","eagle","globe","torch"]},{"n":14,"name":"Короны и щиты","level":3,"length":6,"palette":["star","shield","crown","eagle","globe","torch"]},{"n":15,"name":"Повтор звезды","level":3,"length":6,"palette":["star","shield","crown","eagle","globe","torch"]},{"n":16,"name":"Государственные знаки","level":3,"length":6,"palette":["star","shield","crown","eagle","globe","torch"]},{"n":17,"name":"Запутанная последовательность","level":3,"length":6,"palette":["star","shield","crown","eagle","globe","torch"]},{"n":18,"name":"Дипломатический шифр","level":3,"length":6,"palette":["star","shield","crown","eagle","globe","torch"]},{"n":19,"name":"Код делегации","level":4,"length":7,"palette":["letter","dove","globe","key","shield","seal","star"]},{"n":20,"name":"Сигнал посольства","level":4,"length":7,"palette":["letter","dove","globe","key","shield","seal","star"]},{"n":21,"name":"Повторяющийся шифр","level":4,"length":7,"palette":["letter","dove","globe","key","shield","seal","star"]},{"n":22,"name":"Протокол саммита","level":4,"length":7,"palette":["letter","dove","globe","key","shield","seal","star"]},{"n":23,"name":"Смешанная последовательность","level":4,"length":7,"palette":["letter","dove","globe","key","shield","seal","star"]},{"n":24,"name":"Последнее сообщение","level":4,"length":7,"palette":["letter","dove","globe","key","shield","seal","star"]},{"n":25,"name":"Восьмёрка","level":5,"length":8,"palette":["red","blue","crown","star","ru","jp","cn","shield","globe"]},{"n":26,"name":"Обманчивые повторы","level":5,"length":8,"palette":["red","blue","crown","star","ru","jp","cn","shield","globe"]},{"n":27,"name":"Символы трёх стран","level":5,"length":8,"palette":["red","blue","crown","star","ru","jp","cn","shield","globe"]},{"n":28,"name":"Двойной шифр","level":5,"length":8,"palette":["red","blue","crown","star","ru","jp","cn","shield","globe"]},{"n":29,"name":"Последняя комбинация","level":5,"length":8,"palette":["red","blue","crown","star","ru","jp","cn","shield","globe"]},{"n":30,"name":"Финальный мастер-код","level":5,"length":8,"palette":["red","blue","crown","star","ru","jp","cn","shield","globe"]}]'::jsonb) x
ON CONFLICT(n) DO UPDATE SET title=excluded.title,level=excluded.level,length=excluded.length,palette=excluded.palette;
CREATE TABLE IF NOT EXISTS public.qwiz_secret_code_sessions(
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 card_position integer NOT NULL, template_no integer NOT NULL REFERENCES public.qwiz_secret_code_catalog(n),
 code jsonb NOT NULL, choices jsonb NOT NULL,
 PRIMARY KEY(room_id,card_position)
);
CREATE TABLE IF NOT EXISTS public.qwiz_secret_code_answers(
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 card_position integer NOT NULL,
 player_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,
 team_id uuid NOT NULL REFERENCES public.org_next_teams(id) ON DELETE CASCADE,
 answer jsonb NOT NULL, exact integer NOT NULL CHECK(exact between 0 and 8),
 points integer NOT NULL CHECK(points IN (0,3,6,10)),
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(room_id,card_position,player_id)
);
CREATE INDEX IF NOT EXISTS qwiz_secret_code_answers_team ON public.qwiz_secret_code_answers(room_id,card_position,team_id);
ALTER TABLE public.qwiz_secret_code_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_secret_code_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_secret_code_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_secret_code_sessions,public.qwiz_secret_code_answers FROM anon,authenticated;
REVOKE ALL ON public.qwiz_secret_code_catalog FROM anon,authenticated;
CREATE TABLE IF NOT EXISTS public.qwiz_secret_template_history (
 build_id uuid, room_id uuid NOT NULL, card_position integer NOT NULL, template_no integer NOT NULL,
 PRIMARY KEY(room_id,card_position)
);
ALTER TABLE public.qwiz_secret_template_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_secret_template_history FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS qwiz_secret_template_history_build_idx ON public.qwiz_secret_template_history(build_id,template_no);
REVOKE ALL ON public.qwiz_secret_code_catalog,public.qwiz_secret_code_answers,public.qwiz_secret_code_sessions,
 public.qwiz_secret_template_history FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;

-- The room lock precedes the source-build lock everywhere; do not make
-- different rooms using the same build choose from the same stale history.
CREATE FUNCTION public.qwiz_fixture_secret_material(p_room uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE source uuid; pos int; fixed text; vals jsonb;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN '[]'::jsonb; END IF;
 SELECT a.card_position,a.settings->>'secret_challenge',b.build_id INTO pos,fixed,source
 FROM public.qwiz_room_activity a JOIN public.qwiz_arcade_runs v USING(room_id,card_position)
 JOIN public.org_next_rooms r ON r.id=a.room_id LEFT JOIN public.qwiz_room_builds b ON b.room_id=a.room_id
 WHERE a.room_id=p_room AND r.phase='intermission' AND a.kind='bonus'
 AND a.settings->>'arcade_mode'='sequence_memory' AND v.mode='sequence_memory' AND v.awarded_at IS NULL;
 IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('qwiz-secret:'||coalesce(source,p_room)::text,0));
 IF EXISTS(SELECT FROM public.qwiz_secret_code_sessions s WHERE (s.room_id,s.card_position)=(p_room,pos)) THEN RETURN '[]'::jsonb; END IF;
 WITH counts AS (SELECT h.template_no,count(*) AS used FROM public.qwiz_secret_template_history h
    WHERE (source IS NOT NULL AND h.build_id=source) OR (source IS NULL AND h.room_id=p_room) GROUP BY h.template_no),
 candidates AS (SELECT c.n,c.length,c.palette,coalesce(h.used,0) AS uses FROM public.qwiz_secret_code_catalog c
   LEFT JOIN counts h ON h.template_no=c.n), eligible AS (
   SELECT * FROM candidates c WHERE CASE WHEN fixed~'^([1-9]|[12][0-9]|30)$' THEN c.n=fixed::int
    ELSE c.uses=(SELECT min(x.uses) FROM candidates x) END)
 SELECT coalesce(jsonb_agg(jsonb_build_object('n',n,'length',length,'palette',palette) ORDER BY n),'[]'::jsonb)
 INTO vals FROM eligible;
 RETURN vals;
END $$;

CREATE FUNCTION public.qwiz_fixture_secret_store(p_room uuid,p_template int,p_code jsonb) RETURNS bool
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE pos int; source uuid; c public.qwiz_secret_code_catalog%rowtype;
BEGIN
 SELECT a.card_position,b.build_id INTO pos,source FROM public.qwiz_room_activity a JOIN public.qwiz_arcade_runs v USING(room_id,card_position)
 JOIN public.org_next_rooms r ON r.id=a.room_id LEFT JOIN public.qwiz_room_builds b ON b.room_id=a.room_id WHERE a.room_id=p_room
 AND r.phase='intermission' AND a.kind='bonus' AND a.settings->>'arcade_mode'='sequence_memory' AND v.mode='sequence_memory' AND v.awarded_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO c FROM public.qwiz_secret_code_catalog WHERE n=p_template;
 IF NOT FOUND OR jsonb_typeof(p_code) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(p_code)<>c.length OR EXISTS(SELECT FROM jsonb_array_elements(p_code) AS t(elem)
   WHERE jsonb_typeof(elem)<>'string' OR NOT (c.palette ? (elem#>>'{}'))) THEN RETURN false; END IF;
 INSERT INTO public.qwiz_secret_code_sessions(room_id,card_position,template_no,code,choices)
 VALUES(p_room,pos,p_template,p_code,c.palette) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO public.qwiz_secret_template_history(build_id,room_id,card_position,template_no) VALUES(source,p_room,pos,p_template);
 RETURN true;
END $$;

-- Aggregate each frozen team once, including nonrespondents in the denominator.
CREATE FUNCTION public.qwiz_fixture_secret_teams(p_room uuid,p_card int)
RETURNS TABLE(id uuid,name text,"position" int,members bigint,scoring_members bigint,eligible bigint,active bigint,sum bigint,avg_score numeric)
LANGUAGE sql STABLE SET search_path TO '' AS $teams$
 SELECT t.id,t.name,t.position,
  count(p.id) FILTER(WHERE act.settings->'adaptive_team_size' IS DISTINCT FROM 'true'::jsonb OR p.joined_at<=v.started_at),
  count(p.id) FILTER(WHERE p.joined_at<=v.started_at),count(m.player_id),
  count(a.player_id) FILTER(WHERE act.settings->'adaptive_team_size' IS DISTINCT FROM 'true'::jsonb OR p.joined_at<=v.started_at),
  coalesce(sum(a.points) FILTER(WHERE p.joined_at<=v.started_at),0),
  coalesce(sum(a.points) FILTER(WHERE p.joined_at<=v.started_at),0)::numeric/greatest(1,count(p.id) FILTER(WHERE p.joined_at<=v.started_at))
 FROM public.org_next_teams t JOIN public.qwiz_arcade_runs v ON (v.room_id,v.card_position)=(t.room_id,p_card)
 JOIN public.qwiz_room_activity act ON (act.room_id,act.card_position)=(v.room_id,v.card_position)
 LEFT JOIN public.org_next_players p ON (p.room_id,p.team_id)=(t.room_id,t.id)
 LEFT JOIN public.qwiz_fixture_captain_members m ON (m.room_id,m.card_position,m.team_id,m.player_id)=(p_room,p_card,t.id,p.id)
 LEFT JOIN public.qwiz_secret_code_answers a ON (a.room_id,a.card_position,a.team_id,a.player_id)=(p_room,p_card,t.id,p.id)
 WHERE t.room_id=p_room GROUP BY t.id,t.name,t.position
$teams$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_secret_teams(uuid,int) FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;

-- Internal material only. HTTP serializers project per-role fields; a null
-- player never joins an answer. One caller-supplied wall clock for all values.
CREATE FUNCTION public.qwiz_fixture_secret_detail(p_room uuid,p_card int,p_player uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT jsonb_build_object('code',s.code,'choices',s.choices,'template',c.title,'level',c.level,
 'elapsed_ms',greatest(0,floor(extract(epoch FROM p_at-v.started_at)*1000)::bigint),
 'answer_count',(SELECT count(*) FROM public.qwiz_secret_code_answers t WHERE (t.room_id,t.card_position)=(s.room_id,s.card_position)),
 'my_points',mine.points,'my_exact',mine.exact,'started_at',v.started_at,'server_now',p_at,'settled',v.awarded_at IS NOT NULL)
 FROM public.qwiz_secret_code_sessions s JOIN public.qwiz_arcade_runs v USING(room_id,card_position)
 JOIN public.qwiz_secret_code_catalog c ON c.n=s.template_no LEFT JOIN public.qwiz_secret_code_answers mine
 ON (mine.room_id,mine.card_position,mine.player_id)=(s.room_id,s.card_position,p_player)
 WHERE (s.room_id,s.card_position)=(p_room,p_card) AND v.mode='sequence_memory'
$$;

CREATE FUNCTION public.qwiz_fixture_secret_lock(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE at timestamptz; ids uuid[]; own uuid; pos int; team uuid; started timestamptz; awarded timestamptz;
 ends timestamptz; secs int; submitted bool; code jsonb; choices jsonb;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN jsonb_build_object('error','denied'); END IF;
 at:=clock_timestamp();
 IF p_exp IS NULL OR p_sub IS NULL OR p_sid IS NULL OR at>=to_timestamp(p_exp::double precision)
  OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at) THEN RETURN jsonb_build_object('error','session'); END IF;
 SELECT r.owner_id INTO own FROM public.org_next_rooms r WHERE r.id=p_room;
 IF p_sub=own THEN RETURN jsonb_build_object('error','denied'); END IF;
 SELECT array_agg(v.id) INTO ids FROM (SELECT p.id FROM public.org_next_players p WHERE p.room_id=p_room AND p.user_id=p_sub
   UNION SELECT d.player_id FROM public.qwiz_player_device_access d WHERE d.room_id=p_room AND d.user_id=p_sub) v;
 IF coalesce(cardinality(ids),0)<>1 THEN RETURN jsonb_build_object('error','denied'); END IF;
 SELECT a.card_position,v.started_at,v.awarded_at,r.ends_at,
    21+greatest(5,least(2147480000,coalesce((a.settings->>'arcade_seconds')::int,45))),s.code,s.choices
 INTO pos,started,awarded,ends,secs,code,choices FROM public.qwiz_room_activity a
 JOIN public.org_next_rooms r ON r.id=a.room_id JOIN public.qwiz_arcade_runs v USING(room_id,card_position)
 JOIN public.qwiz_secret_code_sessions s USING(room_id,card_position) WHERE a.room_id=p_room AND r.phase='intermission'
 AND a.kind='bonus' AND a.settings->>'arcade_mode'='sequence_memory' AND v.mode='sequence_memory';
 IF NOT FOUND OR awarded IS NOT NULL OR public.qwiz_party_paused(p_room) THEN RETURN jsonb_build_object('error','closed'); END IF;
 SELECT m.team_id INTO team FROM public.qwiz_fixture_captain_members m JOIN public.org_next_players p
 ON (p.room_id,p.id,p.team_id)=(m.room_id,m.player_id,m.team_id)
 WHERE (m.room_id,m.card_position,m.player_id)=(p_room,pos,ids[1]);
 IF NOT FOUND THEN RETURN jsonb_build_object('error','denied'); END IF;
 SELECT EXISTS(SELECT FROM public.qwiz_secret_code_answers x WHERE (x.room_id,x.card_position,x.player_id)=(p_room,pos,ids[1])) INTO submitted;
 IF NOT submitted AND (ends IS NULL OR at<started OR at>=ends)
 THEN RETURN jsonb_build_object('error','closed'); END IF;
 RETURN jsonb_build_object('card',pos,'player',ids[1],'team',team,'code',code,'choices',choices,
 'elapsed_ms',floor(extract(epoch FROM at-started)*1000)::bigint,'duration_seconds',secs,'already_submitted',submitted);
END $$;

CREATE FUNCTION public.qwiz_fixture_secret_save(p_room uuid,p_card int,p_player uuid,p_team uuid,p_answer jsonb,p_exact int,p_points int) RETURNS bool
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 INSERT INTO public.qwiz_secret_code_answers(room_id,card_position,player_id,team_id,answer,exact,points)
 SELECT i.room_id,i.card_position,m.player_id,m.team_id,p_answer,p_exact,p_points FROM public.qwiz_room_activity i
 JOIN public.qwiz_arcade_runs v USING(room_id,card_position) JOIN public.qwiz_fixture_captain_members m USING(room_id,card_position)
 WHERE (i.room_id,i.card_position,m.player_id,m.team_id)=(p_room,p_card,p_player,p_team) AND i.kind='bonus'
   AND i.settings->>'arcade_mode'='sequence_memory' AND v.mode='sequence_memory' AND v.awarded_at IS NULL
 ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.qwiz_fixture_secret_material(uuid),public.qwiz_fixture_secret_store(uuid,int,jsonb),
 public.qwiz_fixture_secret_detail(uuid,int,uuid,timestamptz),public.qwiz_fixture_secret_lock(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_secret_save(uuid,int,uuid,uuid,jsonb,int,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_secret_material(uuid),public.qwiz_fixture_secret_store(uuid,int,jsonb),
 public.qwiz_fixture_secret_lock(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_secret_save(uuid,int,uuid,uuid,jsonb,int,int) TO qwiz_fixture_answer_runtime;
COMMIT;
