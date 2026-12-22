-- Disposable public-UUID storage for editor Tug. No direct client access.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'qwiz_geo_stand' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR
   NOT EXISTS(SELECT FROM public.qwiz_rust_public_answer_fixture WHERE marker) THEN RAISE EXCEPTION 'fixture refused'; END IF;
END $$;
CREATE TABLE public.qwiz_arcade_clicks(
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 card_position int NOT NULL, player_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,
 clicks int NOT NULL DEFAULT 0 CHECK(clicks>=0), tokens numeric NOT NULL DEFAULT 12,
 touched_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(room_id,card_position,player_id));
CREATE TABLE public.qwiz_arcade_tap_batches(
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 user_id uuid NOT NULL,batch_id uuid NOT NULL,tap_count int NOT NULL CHECK(tap_count BETWEEN 1 AND 6),
 result jsonb,PRIMARY KEY(room_id,user_id,batch_id));
ALTER TABLE public.qwiz_arcade_clicks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_arcade_tap_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_arcade_clicks,public.qwiz_arcade_tap_batches FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;

-- A shared room lock permits independent subjects to tap concurrently while
-- the exclusive transition/settlement lock fences the deadline and ranks.
CREATE FUNCTION public.qwiz_fixture_tug_lock(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint,p_batch uuid,p_count int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE r public.org_next_rooms%rowtype; a int; ids uuid[]; old public.qwiz_arcade_tap_batches%rowtype;
 c public.qwiz_arcade_clicks%rowtype; at timestamptz;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR SHARE;
 IF NOT FOUND THEN RETURN '{"error":"denied"}'; END IF;
 at:=clock_timestamp();
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN '{"error":"session"}'; END IF;
 SELECT array_agg(v.id) INTO ids FROM (
  SELECT p.id FROM public.org_next_players p WHERE p.room_id=p_room AND p.user_id=p_sub AND p.team_id IS NOT NULL
  UNION SELECT p.id FROM public.qwiz_player_device_access d JOIN public.org_next_players p
    ON (p.room_id,p.id)=(d.room_id,d.player_id) WHERE d.room_id=p_room AND d.user_id=p_sub AND p.team_id IS NOT NULL) v;
 IF cardinality(ids) IS DISTINCT FROM 1 OR r.owner_id=p_sub THEN RETURN '{"error":"denied"}'; END IF;
 INSERT INTO public.qwiz_arcade_tap_batches(room_id,user_id,batch_id,tap_count) VALUES(p_room,p_sub,p_batch,p_count)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  SELECT * INTO STRICT old FROM public.qwiz_arcade_tap_batches WHERE (room_id,user_id,batch_id)=(p_room,p_sub,p_batch);
  IF old.tap_count<>p_count OR old.result IS NULL THEN RETURN '{"error":"conflict"}'; END IF;
  RETURN jsonb_build_object('replay',old.result);
 END IF;
 SELECT x.card_position INTO a FROM public.qwiz_room_activity x JOIN public.qwiz_arcade_runs v USING(room_id,card_position)
 WHERE x.room_id=p_room AND x.kind='bonus' AND x.settings->>'arcade_mode'='tug' AND v.mode='tug'
  AND v.awarded_at IS NULL AND r.phase='intermission' AND NOT public.qwiz_party_paused(p_room);
 IF NOT FOUND OR r.ends_at IS NULL THEN RETURN '{"error":"closed"}'; END IF;
 IF public.qwiz_roulette_skipped(p_room,ids[1],a) THEN RETURN '{"error":"denied"}'; END IF;
 INSERT INTO public.qwiz_arcade_clicks(room_id,card_position,player_id) VALUES(p_room,a,ids[1]) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT c FROM public.qwiz_arcade_clicks WHERE (room_id,card_position,player_id)=(p_room,a,ids[1]) FOR UPDATE;
 at:=clock_timestamp();
 IF at>r.ends_at THEN RETURN '{"error":"closed"}'; END IF;
 RETURN jsonb_build_object('card',a,'player',ids[1],'now_us',(extract(epoch FROM at)*1000000)::bigint,
   'touched_us',(extract(epoch FROM c.touched_at)*1000000)::bigint,'micro_tokens',(least(c.tokens,12)*1000000)::bigint);
END $$;

CREATE FUNCTION public.qwiz_fixture_tug_save(p_room uuid,p_sub uuid,p_batch uuid,p_card int,p_player uuid,p_count int,p_tokens bigint,p_now bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 UPDATE public.qwiz_arcade_tap_batches SET result=jsonb_build_object('ok',true,'action','tap','count',p_count)
 WHERE (room_id,user_id,batch_id,tap_count)=(p_room,p_sub,p_batch,p_count) AND result IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.qwiz_arcade_clicks SET clicks=clicks+p_count,tokens=p_tokens::numeric/1000000,
  touched_at=to_timestamp(p_now::double precision/1000000)
 WHERE (room_id,card_position,player_id)=(p_room,p_card,p_player);
 RETURN FOUND;
END $$;

CREATE FUNCTION public.qwiz_fixture_tug_totals(p_room uuid,p_card int)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
 SELECT jsonb_agg(to_jsonb(row) ORDER BY row.position,row.id) FROM (
 SELECT t.id,t.name,t.position,count(p.id) AS members,count(c.player_id) FILTER(WHERE c.clicks>0) AS active,coalesce(sum(c.clicks),0) AS taps
 FROM public.org_next_teams t JOIN public.qwiz_arcade_runs v ON (v.room_id,v.card_position)=(t.room_id,p_card)
 JOIN public.qwiz_room_activity act ON (act.room_id,act.card_position)=(v.room_id,v.card_position)
 LEFT JOIN public.org_next_players p ON (p.room_id,p.team_id)=(t.room_id,t.id)
   AND (act.settings->'adaptive_team_size' IS DISTINCT FROM 'true'::jsonb OR p.joined_at<=v.started_at)
 LEFT JOIN public.qwiz_arcade_clicks c ON (c.room_id,c.card_position,c.player_id)=(p_room,p_card,p.id)
 WHERE t.room_id=p_room GROUP BY t.id,t.name,t.position) row;
$$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_tug_lock(uuid,uuid,uuid,bigint,uuid,int),
 public.qwiz_fixture_tug_save(uuid,uuid,uuid,int,uuid,int,bigint,bigint),public.qwiz_fixture_tug_totals(uuid,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_tug_lock(uuid,uuid,uuid,bigint,uuid,int),
 public.qwiz_fixture_tug_save(uuid,uuid,uuid,int,uuid,int,bigint,bigint) TO qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_tug_mine(p_room uuid,p_player uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
 SELECT jsonb_build_object('team_id',p.team_id,'player_id',p.id,
 'captain',p.id=coalesce(k.player_id,(SELECT q.id FROM public.org_next_players q WHERE q.room_id=p_room AND q.team_id=p.team_id ORDER BY q.joined_at,q.id LIMIT 1)),
 'credits',coalesce(w.credits,0),'turbo',coalesce(w.turbo,0),'grip',coalesce(w.grip,0),'navigator',coalesce(w.navigator,0),
 'achievements',coalesce((SELECT jsonb_agg(jsonb_build_object('code',a.code,'credits',a.credits,'title',a.title)
 ORDER BY a.awarded_at DESC,a.code) FROM public.qwiz_arcade_achievements a WHERE (a.room_id,a.team_id)=(p_room,p.team_id)),'[]'))
 FROM public.org_next_players p LEFT JOIN public.qwiz_arcade_wallets w USING(room_id,team_id)
 LEFT JOIN public.qwiz_lobby_captains k USING(room_id,team_id) WHERE p.room_id=p_room AND p.id=p_player;
$$;
CREATE FUNCTION public.qwiz_fixture_tug_results(p_room uuid,p_card int,p_me uuid,p_host boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
 WITH summary AS (
  SELECT x.winner_team,o.ranking,(z.captain_config->>'rating_points')::int points FROM public.qwiz_arcade_runs x
  JOIN public.qwiz_fixture_captain_outcomes o USING(room_id,card_position) JOIN public.qwiz_fixture_prepared_rooms z USING(room_id)
  WHERE x.room_id=p_room AND x.card_position=p_card AND x.mode='tug' AND x.awarded_at IS NOT NULL)
 SELECT jsonb_build_object('mode','tug','team_unit','баллы рейтинга','player_unit','баллы за вопросы','metric_unit','нажатия',
 'teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'total_score',t.score,
 'score',CASE WHEN t.id=s.winner_team THEN s.points ELSE 0 END,'metric',(q->>'points')::numeric,'answers',0,'correct',0)
 ORDER BY (q->>'points')::numeric DESC,t.name) FROM summary s CROSS JOIN LATERAL jsonb_array_elements(s.ranking) q
 JOIN public.org_next_teams t ON t.id=(q->>'id')::uuid AND t.room_id=p_room),'[]'),
 'players',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'nickname',p.name,'team_id',p.team_id,'team_name',t.name,
 'score',0,'metric',coalesce(c.clicks,0),'answers',0,'correct',0) ORDER BY coalesce(c.clicks,0) DESC,p.name)
 FROM public.org_next_players p LEFT JOIN public.org_next_teams t ON t.id=p.team_id
 LEFT JOIN public.qwiz_arcade_clicks c ON (c.room_id,c.card_position,c.player_id)=(p_room,p_card,p.id)
 WHERE p.room_id=p_room AND (p_host OR p.id=p_me)),'[]'),
 'reward',(SELECT jsonb_build_object('choice',b.choice,'target',t.name,
 'tone',CASE WHEN b.choice IN ('fog','storm','drain','time_fog','blind_zone','resource_intercept') THEN 'harm' ELSE 'boost' END,
 'title',CASE b.choice WHEN 'headstart' THEN 'Фора +12' WHEN 'teamwork' THEN 'Командный рывок'
 WHEN 'momentum' THEN 'Импульс' WHEN 'fog' THEN 'Туман соперника' WHEN 'storm' THEN 'Штормовой заслон' WHEN 'drain' THEN 'Энергетический отток'
 WHEN 'time_fog' THEN 'Туман времени' WHEN 'blind_zone' THEN 'Слепая зона' WHEN 'resource_intercept' THEN 'Перехват ресурсов' ELSE 'Командное преимущество' END,
 'pending',b.applied_at IS NULL) FROM public.qwiz_round_boosts b JOIN public.org_next_teams t ON t.id=b.team_id
 WHERE b.room_id=p_room AND b.card_position=p_card ORDER BY b.team_id LIMIT 1));
$$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_tug_mine(uuid,uuid),
 public.qwiz_fixture_tug_results(uuid,int,uuid,bool) FROM PUBLIC,anon,authenticated;
COMMIT;
