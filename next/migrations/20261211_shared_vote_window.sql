BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='5s';
LOCK TABLE public.org_next_rooms IN SHARE MODE NOWAIT;
DO $quiet$ BEGIN
 IF EXISTS (SELECT 1 FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN
  RAISE EXCEPTION 'Release skipped: at least one room is not finished';
 END IF;
END $quiet$;
DO $verify$ BEGIN
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_bonus_window(uuid,integer)'::regprocedure) IS DISTINCT FROM '0bf0c9d2478816b2d0bcd5a7f52ebb28' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_bonus_window'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_bonus_window(uuid,integer)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_bonus_window'; END IF;
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_bonus_vote_complete(uuid,integer)'::regprocedure) IS DISTINCT FROM 'e803fddfcc113eb2f82621ee233b57cb' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_bonus_vote_complete'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_bonus_vote_complete(uuid,integer)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_bonus_vote_complete'; END IF;
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_effective_card_settings(text,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM 'c72bea50a66d4e2241e0dea0666c8082' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_effective_card_settings'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_effective_card_settings(text,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_effective_card_settings'; END IF;
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_boost_view(text)'::regprocedure) IS DISTINCT FROM 'cd951ba086015aa72d3f260ffa145c14' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_boost_view'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_boost_view(text)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_boost_view'; END IF;
END $verify$;
CREATE OR REPLACE FUNCTION public.qwiz_bonus_window(p_room uuid, p_position integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE configured text;
BEGIN
 SELECT rb.timeline->p_position->'settings'->>'bonus_vote_seconds'
 INTO configured FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room;
 IF configured ~ '^[0-9]{1,10}$' THEN
  IF configured::bigint BETWEEN 2 AND 2147480000 THEN RETURN configured::integer; END IF;
 END IF;
 RETURN 60;
END
$function$
;
CREATE OR REPLACE FUNCTION public.qwiz_bonus_vote_complete(p_room uuid, p_position integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v public.qwiz_arcade_runs%rowtype; members int; strategy_votes int; support_votes int; sabotage_votes int; option_votes int;
BEGIN
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=p_position;
 IF NOT FOUND OR v.winner_team IS NULL THEN RETURN false;END IF;
 WITH eligible AS MATERIALIZED(SELECT * FROM public.qwiz_bonus_voters(p_room,p_position))
 SELECT count(DISTINCT e.player_id), count(*) FILTER(WHERE b.vote_phase='strategy'),
  count(*) FILTER(WHERE b.vote_phase='strategy' AND b.choice='support'),
  count(*) FILTER(WHERE b.vote_phase='strategy' AND b.choice='sabotage'),
  count(*) FILTER(WHERE b.vote_phase='option')
 INTO members,strategy_votes,support_votes,sabotage_votes,option_votes
 FROM eligible e LEFT JOIN public.qwiz_bonus_ballots b ON b.room_id=p_room AND b.card_position=p_position
  AND b.player_id=e.player_id AND b.team_id=e.team_id;
 IF members=0 THEN RETURN true;END IF;
 IF support_votes<=members/2 AND sabotage_votes<=members/2 THEN RETURN strategy_votes=members; END IF;
 RETURN option_votes=members AND (strategy_votes=members OR
  clock_timestamp()>=public.qwiz_arcade_vote_start(p_room,p_position)+
  make_interval(secs=>ceil(public.qwiz_bonus_window(p_room,p_position)*0.46)::int));
END $function$
;
CREATE OR REPLACE FUNCTION public.qwiz_effective_card_settings(p_type text, p_card jsonb, p_common jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE s jsonb:=coalesce(p_card,'{}'::jsonb); g jsonb:=coalesce(p_common->'general','{}'::jsonb); b jsonb:=coalesce(p_common->'bonus','{}'::jsonb); m text:=s->>'arcade_mode'; k text; val jsonb; lo integer; hi integer; playable boolean;
BEGIN
 IF jsonb_typeof(g)<>'object' OR jsonb_typeof(b)<>'object' THEN RAISE EXCEPTION 'Некорректные общие настройки'; END IF;
 playable:=p_type='round' OR m IN ('tug','blitz','captain','sequence_memory','russia_map');
 FOR k,val IN SELECT key,value FROM jsonb_each(g) LOOP
  IF k NOT IN ('count','seconds','answer_seconds','lead_seconds','stats_seconds','sound') THEN RAISE EXCEPTION 'Неизвестная общая настройка: %',k; END IF;
  IF k='sound' THEN
   IF val#>>'{}' NOT IN ('fanfare','synth','funny','victory','sparkle','arcade','mystery','cosmic','retro','triumphant','heartbeat','bells','sprint','sunrise','jazz','suspense','none') THEN RAISE EXCEPTION 'Недопустимый звук'; END IF;
  ELSE
   lo:=CASE k WHEN 'count' THEN 1 WHEN 'seconds' THEN 10 WHEN 'answer_seconds' THEN 5 WHEN 'lead_seconds' THEN 1 ELSE 5 END;
   hi:=CASE k WHEN 'count' THEN 100 WHEN 'seconds' THEN 120 WHEN 'answer_seconds' THEN 30 WHEN 'lead_seconds' THEN 5 ELSE 10 END;
   IF jsonb_typeof(val)<>'number' OR (val#>>'{}')::numeric<>trunc((val#>>'{}')::numeric) OR (val#>>'{}')::numeric NOT BETWEEN lo AND hi THEN RAISE EXCEPTION 'Недопустимая общая настройка: %',k; END IF;
  END IF;
  IF (k IN ('lead_seconds','stats_seconds','sound') AND playable) OR (p_type='round' AND k IN ('seconds','answer_seconds')) OR (p_type='round' AND coalesce(m,'')='' AND k='count') THEN s:=jsonb_set(s,ARRAY[k],val,true); END IF;
 END LOOP;
 IF m='russia_map' AND (g?'seconds' OR g?'answer_seconds') THEN s:=jsonb_set(s,'{geo_seconds}',to_jsonb(coalesce((s->>'geo_count')::int,15)*(coalesce((s->>'seconds')::int,30)+coalesce((s->>'answer_seconds')::int,10))),true); END IF;
 IF p_type IN ('round','bonus','duel') AND nullif(m,'') IS NOT NULL THEN
  FOR k,val IN SELECT key,value FROM jsonb_each(b) LOOP
   IF NOT (k='bonus_vote_seconds' OR (k='arcade_seconds' AND m IN ('tug','blitz','captain','sequence_memory','russia_map','noise','rocket')) OR (m IN ('tug','captain','sequence_memory','rocket') AND k IN ('arcade_score_points','bonus_min_points','bonus_lead','adaptive_team_size')) OR (m IN ('tug','sequence_memory','rocket') AND k='bonus_percent')) THEN CONTINUE; END IF;
   IF k='arcade_seconds' AND m IN ('noise','russia_map') AND s->>'arcade_seconds_override'='true' THEN CONTINUE; END IF;
   IF k='arcade_seconds' AND m='noise' AND jsonb_typeof(val)='number' AND (val#>>'{}')::numeric BETWEEN 121 AND 2147480000 AND (val#>>'{}')::numeric=trunc((val#>>'{}')::numeric) THEN CONTINUE; END IF;
   IF k='adaptive_team_size' THEN
    IF jsonb_typeof(val)<>'boolean' THEN RAISE EXCEPTION 'Некорректный учёт размера команд'; END IF;
   ELSIF k='bonus_vote_seconds' AND val='null'::jsonb THEN s:=s-k; CONTINUE;
   ELSE
    lo:=CASE k WHEN 'arcade_seconds' THEN 5 WHEN 'bonus_vote_seconds' THEN 2 WHEN 'bonus_percent' THEN 5 WHEN 'bonus_min_points' THEN 1 ELSE 0 END;
    hi:=CASE WHEN k='arcade_seconds' AND m='noise' THEN 120 WHEN k IN ('arcade_seconds','bonus_vote_seconds') THEN 2147480000 WHEN k='bonus_percent' THEN 100 WHEN m='sequence_memory' AND k IN ('arcade_score_points','bonus_min_points') THEN 10 ELSE 200 END;
    IF jsonb_typeof(val)<>'number' OR (val#>>'{}')::numeric<>trunc((val#>>'{}')::numeric) OR (val#>>'{}')::numeric NOT BETWEEN lo AND hi THEN RAISE EXCEPTION 'Общие бонусы: % не подходит для % (от % до %)',k,m,lo,hi; END IF;
   END IF;
   s:=jsonb_set(s,ARRAY[k],val,true);
  END LOOP;
 END IF;
 RETURN s;
END $function$
;
CREATE OR REPLACE FUNCTION public.qwiz_boost_view(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype;p public.org_next_players%rowtype;
 total int;choices jsonb;picked text;seconds int;elapsed numeric;
 stage text;strategy text;phase_ends timestamptz;target_name text;vote_window integer;first_window integer;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
 IF NOT FOUND OR r.phase<>'intermission' THEN RETURN NULL;END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=r.id;
 IF a.settings->>'arcade_mode' NOT IN ('rocket','blitz','tug','captain','sequence_memory') THEN RETURN NULL;END IF;
 SELECT * INTO v FROM public.qwiz_arcade_runs WHERE room_id=r.id AND card_position=a.card_position;
 IF NOT FOUND THEN RETURN NULL;END IF;
 seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
 elapsed:=extract(epoch FROM clock_timestamp()-public.qwiz_arcade_vote_start(r.id,a.card_position));
 vote_window:=public.qwiz_bonus_window(r.id,a.card_position);
 first_window:=ceil(vote_window*0.46)::integer;
 IF elapsed<0 OR elapsed>=vote_window OR NOT public.qwiz_bonus_eligible(r.id,a.card_position) THEN RETURN NULL;END IF;
 strategy:=public.qwiz_bonus_strategy(r.id,a.card_position);
 SELECT count(*) INTO total FROM public.qwiz_bonus_voters(r.id,a.card_position);
 stage:=CASE WHEN elapsed>=first_window OR
     (strategy IS NOT NULL AND EXISTS (SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position))
       AND NOT EXISTS (
         SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position) e
         WHERE NOT EXISTS (SELECT 1 FROM public.qwiz_bonus_ballots ballot
           WHERE ballot.room_id=r.id AND ballot.card_position=a.card_position
           AND ballot.team_id=e.team_id AND ballot.player_id=e.player_id AND ballot.vote_phase='strategy')
       )) THEN 'option' ELSE 'strategy' END;
 phase_ends:=public.qwiz_arcade_vote_start(r.id,a.card_position)+make_interval(secs=>CASE WHEN stage='strategy' THEN first_window ELSE vote_window END);
 IF (SELECT auth.uid()) IS NOT NULL THEN
  SELECT * INTO p FROM public.org_next_players x WHERE x.room_id=r.id
   AND(x.user_id=(SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.qwiz_player_device_access d WHERE d.room_id=r.id AND d.player_id=x.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 END IF;
 SELECT coalesce(jsonb_object_agg(choice,n),'{}'::jsonb) INTO choices FROM
 (SELECT b.choice,count(*) n FROM public.qwiz_bonus_ballots b JOIN public.qwiz_bonus_voters(r.id,a.card_position) e ON e.player_id=b.player_id AND e.team_id=b.team_id WHERE b.room_id=r.id
  AND b.card_position=a.card_position AND b.vote_phase=stage GROUP BY b.choice) x;
 SELECT choice INTO picked FROM public.qwiz_bonus_ballots
 WHERE room_id=r.id AND card_position=a.card_position AND player_id=p.id AND vote_phase=stage;
 SELECT name INTO target_name FROM public.qwiz_arcade_rank(r.id,a.card_position) 
 WHERE team_id<>v.winner_team ORDER BY place LIMIT 1;
 RETURN jsonb_build_object('winner_team',v.winner_team,'team_members',total,'counts',choices,
 'my_choice',picked,'stage',stage,'strategy',strategy,'target_name',target_name,
 'can_vote',p.id IS NOT NULL AND EXISTS(SELECT 1 FROM public.qwiz_bonus_voters(r.id,a.card_position) e WHERE e.player_id=p.id) AND (stage='strategy' OR strategy IS NOT NULL),
 'open',elapsed<vote_window,'auto_vote_seconds',CASE WHEN a.settings->>'bonus_vote_seconds' IS NULL THEN vote_window ELSE NULL END,'vote_ends_at',phase_ends,'full_vote_ends_at',public.qwiz_arcade_vote_start(r.id,a.card_position)+make_interval(secs=>vote_window));
END $function$
;
DO $verify$ BEGIN
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_bonus_window(uuid,integer)'::regprocedure) IS DISTINCT FROM 'f23226562573b2e0ce61dc884b54e337' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_bonus_window'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_bonus_window(uuid,integer)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_bonus_window'; END IF;
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_bonus_vote_complete(uuid,integer)'::regprocedure) IS DISTINCT FROM 'c5bd3ee36646b5da535501a7c9a1ac6e' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_bonus_vote_complete'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_bonus_vote_complete(uuid,integer)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_bonus_vote_complete'; END IF;
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_effective_card_settings(text,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM 'aa35f46be38728c447f27094e43ddb12' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_effective_card_settings'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_effective_card_settings(text,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_effective_card_settings'; END IF;
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.qwiz_boost_view(text)'::regprocedure) IS DISTINCT FROM '30ccf14b0f19f9ccbe143360aba0d10d' THEN RAISE EXCEPTION 'Unexpected definition: qwiz_boost_view'; END IF;
 IF (SELECT proacl::text FROM pg_proc WHERE oid='public.qwiz_boost_view(text)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Unexpected function permissions: qwiz_boost_view'; END IF;
END $verify$;
COMMIT;
