-- P0 PostgreSQL: preserve RPC signatures, privileges and results; no table writes.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='45s';
DO $guard$ BEGIN
 IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase<>'finished') THEN RAISE EXCEPTION 'Active room: migration deferred'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_arcade_extras(text)'::regprocedure)) <> '11cd61bdbe52b2f8cc410df7bb73ad32' THEN RAISE EXCEPTION 'Unexpected function definition: qwiz_arcade_extras'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_boost_teams(jsonb,uuid,integer)'::regprocedure)) <> '0dbcce3154d1ab39ef8ad7b0b6eb8d0a' THEN RAISE EXCEPTION 'Unexpected function definition: qwiz_boost_teams'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_cinema_snapshot(jsonb,uuid)'::regprocedure)) <> 'dff11c78b038e6938c3c5f5c3ffeda06' THEN RAISE EXCEPTION 'Unexpected function definition: qwiz_cinema_snapshot'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_party_state(text)'::regprocedure)) <> '55545d83e5ac8459546937151c1ad22f' THEN RAISE EXCEPTION 'Unexpected function definition: qwiz_party_state'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_team_state(uuid,boolean,uuid)'::regprocedure)) <> 'cb9f6aaaf81a69602de8aa0a5feb8e7c' THEN RAISE EXCEPTION 'Unexpected function definition: qwiz_team_state'; END IF;
END $guard$;
DO $verify$
DECLARE before_state jsonb; after_state jsonb; before_player jsonb; after_player jsonb; rec record; old_claim text:=current_setting('request.jwt.claim.sub',true); old_claims text:=current_setting('request.jwt.claims',true);
BEGIN
 SELECT jsonb_build_object(
 'team_states', (SELECT jsonb_agg(jsonb_build_object('id',r.id,'host',public.qwiz_team_state(r.id,true,null),'guest',public.qwiz_team_state(r.id,false,null)) ORDER BY r.id) FROM public.org_next_rooms r),
 'player_states', (SELECT jsonb_agg(jsonb_build_object('id',p.id,'value',public.qwiz_team_state(p.room_id,false,p.id)) ORDER BY p.id) FROM public.org_next_players p),
 'boosts', (SELECT jsonb_agg(jsonb_build_object('room',r.id,'index',q.i,'value',public.qwiz_boost_teams(public.qwiz_team_state(r.id,true,null)->'teams',r.id,q.i)) ORDER BY r.id,q.i) FROM public.org_next_rooms r JOIN public.org_next_quizzes z ON z.id=r.quiz_id CROSS JOIN LATERAL generate_series(-1,jsonb_array_length(z.questions)-1) q(i)),
 'projections', (SELECT jsonb_agg((public.qwiz_party_projection(r.code)-'server_now') ORDER BY r.id) FROM public.org_next_rooms r),
 'arcade_extras', (SELECT jsonb_agg(public.qwiz_arcade_extras(r.code) ORDER BY r.id) FROM public.org_next_rooms r)
 ) INTO before_state;
 SELECT coalesce(jsonb_agg(x.value ORDER BY x.id),'[]'::jsonb) INTO before_player FROM (SELECT null::uuid id, null::jsonb value WHERE false) x;
 FOR rec IN SELECT p.id,p.user_id,r.code FROM public.org_next_players p JOIN public.org_next_rooms r ON r.id=p.room_id WHERE p.user_id IS NOT NULL ORDER BY p.id LOOP
  PERFORM set_config('request.jwt.claim.sub',rec.user_id::text,true); PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',rec.user_id,'role','authenticated')::text,true);
  before_player:=before_player||jsonb_build_array(public.qwiz_party_state(rec.code)-'server_now');
 END LOOP;
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_claim,''),true); PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 EXECUTE $ddl0$CREATE OR REPLACE FUNCTION public.qwiz_arcade_extras(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 v public.qwiz_arcade_runs%rowtype; me public.org_next_players%rowtype;
 record_row record; board public.qwiz_arcade_memory_players%rowtype;
 runner public.qwiz_arcade_runner_players%rowtype;
 result jsonb:='{}'::jsonb; scoreboard jsonb:='[]'::jsonb; tiles jsonb:='[]'::jsonb;
 sec int; now_at timestamptz:=clock_timestamp();
 BEGIN
 IF p_code !~ '^[A-F0-9]{8}$' THEN RETURN result;END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
 IF NOT FOUND OR r.phase<>'intermission' THEN RETURN result;END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=r.id;
 IF NOT FOUND OR a.settings->>'arcade_mode' NOT IN ('captain','rocket') THEN RETURN result;END IF;
 v:=public.qwiz_arcade_ensure(r.id);
 IF v.room_id IS NULL OR v.card_position<>a.card_position THEN RETURN result;END IF;
 sec:=public.qwiz_arcade_duration(a.settings,v.mode);
 -- A room-card is initialized only once. Selection is random across ALL team members.
 IF v.mode='rocket' THEN
   WITH missing_teams AS MATERIALIZED (
    SELECT t.id FROM public.org_next_teams t WHERE t.room_id=r.id
    AND NOT EXISTS (SELECT 1 FROM public.qwiz_arcade_runner_players rp
      WHERE rp.room_id=r.id AND rp.card_position=v.card_position AND rp.team_id=t.id)
   )
   INSERT INTO public.qwiz_arcade_runner_players(room_id,card_position,team_id,player_id)
   SELECT r.id,v.card_position,t.id,(SELECT p.id FROM public.org_next_players p
      WHERE p.room_id=r.id AND p.team_id=t.id AND p.joined_at<=v.started_at AND NOT public.qwiz_roulette_skipped(r.id,p.id,v.card_position) ORDER BY random() LIMIT 1)
   FROM missing_teams t WHERE EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=r.id AND p.team_id=t.id AND p.joined_at<=v.started_at AND NOT public.qwiz_roulette_skipped(r.id,p.id,v.card_position))
   ON CONFLICT(room_id,card_position,team_id) DO NOTHING;
   UPDATE public.qwiz_arcade_runner_players rp
    SET eliminated_at=now_at FROM public.qwiz_arcade_runs rr
    WHERE rp.room_id=r.id AND rp.card_position=v.card_position
      AND rr.room_id=rp.room_id AND rr.card_position=rp.card_position
      AND rp.eliminated_at IS NULL AND now_at<rr.started_at+make_interval(secs=>sec)
      AND now_at>rr.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(rp.cleared+1)+0.42);
   SELECT * INTO runner FROM public.qwiz_arcade_runner_players rp
      WHERE rp.room_id=r.id AND rp.card_position=v.card_position
       AND rp.player_id IN (SELECT p.id FROM public.org_next_players p
        WHERE p.room_id=r.id AND (p.user_id=(SELECT auth.uid()) OR EXISTS
         (SELECT 1 FROM public.qwiz_player_device_access d WHERE d.player_id=p.id
           AND d.room_id=r.id AND d.user_id=(SELECT auth.uid())))) LIMIT 1;
   SELECT coalesce(jsonb_agg(jsonb_build_object('team_id',rp.team_id,
       'player',p.name,'cleared',rp.cleared,'eliminated',rp.eliminated_at IS NOT NULL)
       ORDER BY rp.cleared DESC,rp.eliminated_at DESC NULLS FIRST),'[]'::jsonb)
     INTO scoreboard FROM public.qwiz_arcade_runner_players rp
     JOIN public.org_next_players p ON p.id=rp.player_id
     WHERE rp.room_id=r.id AND rp.card_position=v.card_position;
   RETURN jsonb_build_object('kind','runner','selected',runner.player_id IS NOT NULL,
      'alive',runner.player_id IS NOT NULL AND runner.eliminated_at IS NULL,
      'cleared',coalesce(runner.cleared,0),'next_at',
      CASE WHEN runner.player_id IS NOT NULL THEN v.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(runner.cleared+1)) ELSE NULL END,
      'started_at',v.started_at,'ends_at',v.started_at+make_interval(secs=>sec),
      'players',scoreboard);
 END IF;
 -- Every captain plays in parallel. Each has a freshly shuffled, privately stored deck.
 WITH missing_teams AS MATERIALIZED (
  SELECT t.id FROM public.org_next_teams t WHERE t.room_id=r.id
  AND NOT EXISTS (SELECT 1 FROM public.qwiz_arcade_memory_players m
   WHERE m.room_id=r.id AND m.card_position=v.card_position AND m.team_id=t.id)
 )
 INSERT INTO public.qwiz_arcade_memory_players(room_id,card_position,team_id,player_id,deck)
 SELECT r.id,v.card_position,t.id,p.id,
   (SELECT jsonb_agg(jsonb_build_object('pair',x.pair,'icon',
     (ARRAY['🚀','🌈','💎','⭐','🎮','🎯'])[x.pair]) ORDER BY random())
      FROM (SELECT ((i+1)/2)::int AS pair FROM generate_series(1,12) i) x)
 FROM missing_teams t
 JOIN LATERAL (SELECT COALESCE( (SELECT c.player_id FROM public.qwiz_lobby_captains c JOIN public.org_next_players cp ON cp.id=c.player_id AND cp.room_id=r.id AND cp.team_id=t.id AND cp.joined_at<=v.started_at WHERE c.room_id=r.id AND c.team_id=t.id AND NOT public.qwiz_roulette_skipped(r.id,cp.id,v.card_position)), (SELECT x.id FROM public.org_next_players x WHERE x.team_id=t.id AND x.room_id=r.id AND x.joined_at<=v.started_at AND NOT public.qwiz_roulette_skipped(r.id,x.id,v.card_position) ORDER BY x.joined_at,x.id LIMIT 1)) AS id) p ON p.id IS NOT NULL
 ON CONFLICT(room_id,card_position,team_id) DO NOTHING;
 SELECT * INTO board FROM public.qwiz_arcade_memory_players m
 WHERE m.room_id=r.id AND m.card_position=v.card_position
 AND m.player_id IN (SELECT p.id FROM public.org_next_players p
        WHERE p.room_id=r.id AND (p.user_id=(SELECT auth.uid()) OR EXISTS
        (SELECT 1 FROM public.qwiz_player_device_access d WHERE d.player_id=p.id
           AND d.room_id=r.id AND d.user_id=(SELECT auth.uid())))) LIMIT 1;
 IF board.player_id IS NOT NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('index',idx-1,
    'icon', CASE WHEN board.matched @> jsonb_build_array(idx-1) OR (board.first_tile=idx-1 AND (board.second_tile IS NULL OR now_at<board.hide_until))
      OR (board.second_tile=idx-1 AND now_at<board.hide_until)
      THEN board.deck->(idx-1)->>'icon' ELSE NULL END,
    'matched',board.matched @> jsonb_build_array(idx-1),'open',
       (board.first_tile=idx-1 AND (board.second_tile IS NULL OR now_at<board.hide_until))
        OR (board.second_tile=idx-1 AND now_at<board.hide_until))
       ORDER BY idx),'[]'::jsonb)
  INTO tiles FROM generate_series(1,12) idx;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('team_id',m.team_id,'captain',p.name,
     'pairs',jsonb_array_length(m.matched)/2,'moves',m.moves,
     'completed_ms',CASE WHEN m.completed_at IS NULL THEN NULL ELSE
      greatest(0,round(extract(epoch from (m.completed_at-v.started_at))*1000)) END)
     ORDER BY m.completed_at ASC NULLS LAST,jsonb_array_length(m.matched) DESC,m.moves ASC),'[]'::jsonb)
 INTO scoreboard FROM public.qwiz_arcade_memory_players m
 JOIN public.org_next_players p ON p.id=m.player_id
 WHERE m.room_id=r.id AND m.card_position=v.card_position;
 RETURN jsonb_build_object('kind','memory','captain',board.player_id IS NOT NULL,
   'tiles',tiles,'pairs',CASE WHEN board.player_id IS NULL THEN 0 ELSE jsonb_array_length(board.matched)/2 END,
   'moves',board.moves,'completed_ms',
   CASE WHEN board.completed_at IS NULL THEN NULL ELSE greatest(0,round(extract(epoch from (board.completed_at-v.started_at))*1000)) END,
   'locked_until',board.hide_until,'players',scoreboard);
END $function$
$ddl0$;
 EXECUTE $ddl1$CREATE OR REPLACE FUNCTION public.qwiz_boost_teams(p_teams jsonb, p_room uuid, p_index integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
WITH round_context AS MATERIALIZED (
 SELECT coalesce((q.questions->greatest(p_index,0)->>'round_index')::int,0) AS round_index
 FROM public.org_next_rooms rr JOIN public.org_next_quizzes q ON q.id=rr.quiz_id WHERE rr.id=p_room
)
SELECT coalesce(jsonb_agg(t.row||CASE WHEN b.choice IS NULL THEN '{}'::jsonb
 ELSE jsonb_build_object('boost',jsonb_build_object(
   'title',CASE b.choice
    WHEN 'headstart' THEN 'Фора +12'
    WHEN 'teamwork' THEN 'Командный рывок'
    WHEN 'momentum' THEN 'Импульс +15%'
    WHEN 'fog' THEN 'Туман −5'
    WHEN 'storm' THEN 'Шторм −8'
    WHEN 'drain' THEN 'Потеря −12'
    WHEN 'time_fog' THEN 'Туман времени'
    WHEN 'blind_zone' THEN 'Слепая зона'
    WHEN 'resource_intercept' THEN 'Перехват ресурсов'
    ELSE b.choice END,
   'tone',CASE WHEN b.choice IN ('fog','storm','drain','time_fog','blind_zone','resource_intercept') THEN 'harm' ELSE 'boost' END,
   'points',b.points_awarded)) END ORDER BY t.n),'[]'::jsonb)
FROM jsonb_array_elements(coalesce(p_teams,'[]'::jsonb)) WITH ORDINALITY t(row,n)
LEFT JOIN LATERAL (
 SELECT choice,points_awarded FROM public.qwiz_round_boosts x
 JOIN round_context rc ON rc.round_index=x.round_index
 WHERE x.room_id=p_room AND x.team_id=(t.row->>'id')::uuid
 ORDER BY x.card_position DESC LIMIT 1
) b ON true;
$function$
$ddl1$;
 EXECUTE $ddl2$CREATE OR REPLACE FUNCTION public.qwiz_cinema_snapshot(s jsonb, p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype;
BEGIN
 IF s->>'phase' IS DISTINCT FROM 'question' THEN RETURN s; END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF s->>'phase'='question' AND r.cinema_mode IS NOT NULL AND (s->>'index')::int=r.question_index THEN
  s:=s||jsonb_build_object('cinema_wait_until',r.cinema_wait_until,'cinema_mode',r.cinema_mode);
  IF r.cinema_frame_url IS NOT NULL AND jsonb_typeof(s->'question')='object' THEN
   s:=jsonb_set(s,'{question,illustration_url}',to_jsonb(r.cinema_frame_url),true);
  END IF;
 END IF;
 RETURN s;
END $function$
$ddl2$;
 EXECUTE $ddl3$CREATE OR REPLACE FUNCTION public.qwiz_party_state(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; r uuid; left_ms bigint; penalty jsonb; has_geo boolean; has_arcade boolean;
begin
 s:=public.org_next_state(p_code);
 r:=(s->>'room_id')::uuid;
 s:=jsonb_set(s,'{public_stats,teams}',public.qwiz_boost_teams(s#>'{public_stats,teams}',r,coalesce((s->>'index')::int,-1)),true);
 select p.remaining_ms into left_ms from public.qwiz_room_pauses p where p.room_id=r;
 if left_ms is not null and left_ms>=0 then
   s:=jsonb_set(s,'{ends_at}',to_jsonb(clock_timestamp()+make_interval(secs=>left_ms/1000.0)),true);
   -- Guest state: never reveal memory choices before the frozen study interval ends.
   if s->>'phase'='question'
     and coalesce((s->>'host')::boolean,false)=false
     and jsonb_typeof(s->'question')='object' then
     s:=jsonb_set(s,'{question}',public.qwiz_flag_memory_view(
       s->'question','question',(s->>'ends_at')::timestamptz),true);
   end if;
 end if;
 s:=public.qwiz_cinema_snapshot(s,r);
 IF NOT coalesce((s->>'host')::boolean,false) AND s#>>'{question,kind}'='video' THEN
  s:=s#-'{question,media_url}';
 END IF;
 IF coalesce((s->>'host')::boolean,false) AND EXISTS(SELECT 1 FROM public.org_next_rooms x WHERE x.id=r AND x.owner_id=(SELECT auth.uid())) THEN
  s:=s||jsonb_build_object('cinema_control_key',(SELECT k.control_key FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=r));
 END IF;

 IF s->>'phase'='question' AND NOT coalesce((s->>'host')::boolean,false) THEN
  penalty:=public.qwiz_penalty_for_question(r,(s#>>'{me,team_id}')::uuid,(s->>'index')::int);
  IF penalty IS NOT NULL THEN
   s:=s||jsonb_build_object('penalty',penalty);
   IF penalty->>'kind'='time_fog' THEN
    IF s->>'ends_at' IS NOT NULL THEN
     s:=jsonb_set(s,'{ends_at}',to_jsonb((s->>'ends_at')::timestamptz-make_interval(secs=>(penalty->>'cut_seconds')::double precision)),true);
    END IF;
    s:=jsonb_set(s,'{duration}',to_jsonb(greatest(1,coalesce((s->>'duration')::numeric,30)-(penalty->>'cut_seconds')::numeric)),true);
   END IF;
  END IF;
 END IF;
 select coalesce(bool_or(card->'settings'->>'arcade_mode'='russia_map'),false),
  coalesce(bool_or(card->>'type' in ('round','bonus','duel') and card->'settings'->>'arcade_mode' in ('blitz','captain','tug','sequence_memory')),false)
 into has_geo,has_arcade from public.qwiz_room_builds rb cross join lateral jsonb_array_elements(rb.timeline) card where rb.room_id=r;
 return s||jsonb_build_object('roulette_skip',public.qwiz_roulette_skipped(r,(s->'me'->>'id')::uuid,public.qwiz_roulette_current_card(r)))||jsonb_build_object('team_effects',public.qwiz_team_effect_history(r,coalesce((s->>'host')::boolean,false)),'team_lobby',public.qwiz_lobby_view(r,false))||jsonb_build_object('control_revision',case when coalesce((s->>'host')::boolean,false) then public.qwiz_control_revision(r) else null end,'paused',left_ms is not null,
  'has_geo_round',has_geo,'has_arcade_round',has_arcade);
end $function$
$ddl3$;
 EXECUTE $ddl4$CREATE OR REPLACE FUNCTION public.qwiz_team_state(p_room uuid, p_host boolean, p_player uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
WITH roster_counts AS MATERIALIZED (
 SELECT team_id,count(*) AS n FROM public.org_next_players WHERE room_id=p_room GROUP BY team_id
)
select jsonb_build_object('team_mode',r.team_mode,'setup_issues',case when p_host then r.setup_issues else '[]'::jsonb end,
 'unassigned_count',coalesce((select n from roster_counts where team_id is null),0),
 'teams',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'position',t.position,'name',t.name,'score',t.score,'players',coalesce(rc.n,0)) order by t.position),'[]'::jsonb) from public.org_next_teams t left join roster_counts rc on rc.team_id=t.id where t.room_id=r.id),
 'me',(select jsonb_build_object('id',p.id,'team_id',p.team_id,'entry_question',p.entry_question,'avatar',public.qwiz_room_avatar_key(p.room_avatar_ordinal)) from public.org_next_players p where p.id=p_player and p.room_id=r.id),
 'players',case when p_host then (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(a.full_name,p.name),'nickname',coalesce(a.nickname,p.name),'avatar',coalesce(public.qwiz_room_avatar_key(p.room_avatar_ordinal),a.avatar,'fox'),'group',p.group_name,'team_id',p.team_id,'entry_question',p.entry_question) order by p.joined_at,p.id),'[]'::jsonb)
  from public.org_next_players p left join public.qwiz_student_links l on l.user_id=p.user_id left join public.qwiz_student_accounts a on a.id=coalesce(p.student_account_id,l.account_id) where p.room_id=r.id) else '[]'::jsonb end)
from public.org_next_rooms r where r.id=p_room
$function$
$ddl4$;
 SELECT jsonb_build_object(
 'team_states', (SELECT jsonb_agg(jsonb_build_object('id',r.id,'host',public.qwiz_team_state(r.id,true,null),'guest',public.qwiz_team_state(r.id,false,null)) ORDER BY r.id) FROM public.org_next_rooms r),
 'player_states', (SELECT jsonb_agg(jsonb_build_object('id',p.id,'value',public.qwiz_team_state(p.room_id,false,p.id)) ORDER BY p.id) FROM public.org_next_players p),
 'boosts', (SELECT jsonb_agg(jsonb_build_object('room',r.id,'index',q.i,'value',public.qwiz_boost_teams(public.qwiz_team_state(r.id,true,null)->'teams',r.id,q.i)) ORDER BY r.id,q.i) FROM public.org_next_rooms r JOIN public.org_next_quizzes z ON z.id=r.quiz_id CROSS JOIN LATERAL generate_series(-1,jsonb_array_length(z.questions)-1) q(i)),
 'projections', (SELECT jsonb_agg((public.qwiz_party_projection(r.code)-'server_now') ORDER BY r.id) FROM public.org_next_rooms r),
 'arcade_extras', (SELECT jsonb_agg(public.qwiz_arcade_extras(r.code) ORDER BY r.id) FROM public.org_next_rooms r)
 ) INTO after_state;
 after_player:='[]'::jsonb;
 FOR rec IN SELECT p.id,p.user_id,r.code FROM public.org_next_players p JOIN public.org_next_rooms r ON r.id=p.room_id WHERE p.user_id IS NOT NULL ORDER BY p.id LOOP
  PERFORM set_config('request.jwt.claim.sub',rec.user_id::text,true); PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',rec.user_id,'role','authenticated')::text,true);
  after_player:=after_player||jsonb_build_array(public.qwiz_party_state(rec.code)-'server_now');
 END LOOP;
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_claim,''),true); PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 IF before_state IS DISTINCT FROM after_state THEN RAISE EXCEPTION 'Snapshot regression'; END IF;
 IF before_player IS DISTINCT FROM after_player THEN RAISE EXCEPTION 'Player RPC regression'; END IF;
END $verify$;
