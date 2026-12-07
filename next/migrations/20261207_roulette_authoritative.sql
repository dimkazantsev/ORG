
-- The existing blitz identifier remains a compatibility alias for future rounds.
-- A separate authoritative record prevents the old consensus awards from running.
CREATE TABLE IF NOT EXISTS public.qwiz_roulette_rounds(
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 card_position integer NOT NULL,
 started_at timestamptz NOT NULL,
 betting_ends_at timestamptz NOT NULL,
 result_ends_at timestamptz NOT NULL,
 blocked_slots integer[] NOT NULL CHECK(cardinality(blocked_slots) BETWEEN 1 AND 7),
 settled_at timestamptz,
 cancelled boolean NOT NULL DEFAULT false,
 PRIMARY KEY(room_id,card_position)
);
CREATE TABLE IF NOT EXISTS public.qwiz_roulette_picks(
 room_id uuid NOT NULL,
 card_position integer NOT NULL,
 player_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,
 slot integer NOT NULL CHECK(slot BETWEEN 1 AND 8),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 skip_card integer,
 PRIMARY KEY(room_id,card_position,player_id),
 FOREIGN KEY(room_id,card_position) REFERENCES public.qwiz_roulette_rounds(room_id,card_position) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS qwiz_roulette_skip_ix ON public.qwiz_roulette_picks(room_id,player_id,skip_card) WHERE skip_card IS NOT NULL;
ALTER TABLE public.qwiz_roulette_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_roulette_picks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_roulette_rounds,public.qwiz_roulette_picks FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_roulette_bet_seconds(s jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT greatest(1,least(120,coalesce(nullif(s->>'arcade_seconds','')::integer,60)))
$$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_current_card(p_room uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN r.phase='intermission' THEN a.card_position
  WHEN r.phase IN ('countdown','question','result') THEN (q.questions->r.question_index->>'round_index')::integer
  ELSE NULL END
 FROM public.org_next_rooms r JOIN public.org_next_quizzes q ON q.id=r.quiz_id
 LEFT JOIN public.qwiz_room_activity a ON a.room_id=r.id WHERE r.id=p_room
$$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_skipped(p_room uuid,p_player uuid,p_card integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.qwiz_roulette_picks x
  WHERE x.room_id=p_room AND x.player_id=p_player AND x.skip_card=p_card)
$$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_assert_active(p_room uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=p_room
 AND (p.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
 WHERE d.room_id=p_room AND d.player_id=p.id AND d.user_id=(SELECT auth.uid())))
 AND public.qwiz_roulette_skipped(p_room,p.id,public.qwiz_roulette_current_card(p_room))) THEN
  RAISE EXCEPTION 'Вы пропускаете этот раунд';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_roulette_ensure(p_room uuid) RETURNS public.qwiz_roulette_rounds
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.qwiz_room_activity%rowtype; rr public.qwiz_roulette_rounds%rowtype;
 n integer; b integer; slots integer[]; seconds integer;
BEGIN
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.settings->>'arcade_mode' IS DISTINCT FROM 'blitz' OR a.kind='card_intro' THEN RETURN NULL; END IF;
 SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=a.card_position;
 IF FOUND THEN RETURN rr; END IF;
 -- No legacy round is changed. Lock only initial creation.
 PERFORM 1 FROM public.org_next_rooms WHERE id=p_room AND phase='intermission' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.settings->>'arcade_mode' IS DISTINCT FROM 'blitz' OR a.kind='card_intro' THEN RETURN NULL; END IF;
 SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=a.card_position;
 IF FOUND THEN RETURN rr; END IF;
 IF EXISTS(SELECT 1 FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position) THEN RETURN NULL; END IF;
 LOOP
  b:=get_byte(extensions.gen_random_bytes(1),0); EXIT WHEN b<252;
 END LOOP;
 n:=1+b%7;
 SELECT array_agg(x ORDER BY x) INTO slots FROM
   (SELECT i AS x FROM generate_series(1,8) i ORDER BY extensions.gen_random_bytes(16) LIMIT n) draw;
 seconds:=public.qwiz_roulette_bet_seconds(a.settings);
 INSERT INTO public.qwiz_arcade_runs(room_id,card_position,mode,started_at)
 VALUES(p_room,a.card_position,'blitz',a.entered_at);
 INSERT INTO public.qwiz_roulette_rounds(room_id,card_position,started_at,betting_ends_at,result_ends_at,blocked_slots)
 VALUES(p_room,a.card_position,a.entered_at,a.entered_at+make_interval(secs=>10+seconds),
 a.entered_at+make_interval(secs=>16+seconds),slots) RETURNING * INTO rr;
 RETURN rr;
END $$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_settle(p_room uuid,p_card integer,p_force boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rr public.qwiz_roulette_rounds%rowtype; next_card integer;
BEGIN
 SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=p_card FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF rr.settled_at IS NOT NULL THEN RETURN true; END IF;
 IF clock_timestamp()<rr.betting_ends_at THEN
  IF NOT p_force THEN RETURN false; END IF;
  UPDATE public.qwiz_roulette_rounds SET settled_at=clock_timestamp(),cancelled=true WHERE room_id=p_room AND card_position=p_card;
  RETURN true;
 END IF;
 SELECT (ord-1)::integer INTO next_card FROM public.qwiz_room_builds rb
 CROSS JOIN LATERAL jsonb_array_elements(rb.timeline) WITH ORDINALITY AS c(card,ord)
 WHERE rb.room_id=p_room AND ord-1>p_card AND (card->>'type'='round' OR
 (card->>'type' IN ('bonus','duel') AND card->'settings'->>'arcade_mode' IN ('blitz','tug','captain','rocket','sequence_memory','russia_map')))
 ORDER BY ord LIMIT 1;
 UPDATE public.qwiz_roulette_picks SET skip_card=next_card WHERE room_id=p_room AND card_position=p_card AND slot=ANY(rr.blocked_slots);
 UPDATE public.qwiz_roulette_rounds SET settled_at=clock_timestamp() WHERE room_id=p_room AND card_position=p_card;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_pick(p_room uuid,p_card integer,p_slot integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.qwiz_room_activity%rowtype; rr public.qwiz_roulette_rounds%rowtype; player public.org_next_players%rowtype;
BEGIN
 IF (SELECT auth.uid()) IS NULL OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'Выберите номер от 1 до 8'; END IF;
 PERFORM 1 FROM public.org_next_rooms WHERE id=p_room AND phase='intermission' FOR SHARE;
 IF NOT FOUND OR public.qwiz_party_paused(p_room) THEN RAISE EXCEPTION 'Раунд не активен'; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room AND card_position=p_card;
 IF NOT FOUND OR a.settings->>'arcade_mode' IS DISTINCT FROM 'blitz' THEN RAISE EXCEPTION 'Раунд уже сменился'; END IF;
 SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=p_card FOR UPDATE;
 IF NOT FOUND OR rr.settled_at IS NOT NULL OR clock_timestamp()<rr.started_at+interval '10 seconds' OR clock_timestamp()>=rr.betting_ends_at THEN RAISE EXCEPTION 'Ставки закрыты'; END IF;
 SELECT * INTO player FROM public.org_next_players p WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=rr.started_at
 AND (p.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
 WHERE d.room_id=p_room AND d.player_id=p.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 IF NOT FOUND OR public.qwiz_roulette_skipped(p_room,player.id,p_card) THEN RAISE EXCEPTION 'Вы не участвуете в этом раунде'; END IF;
 INSERT INTO public.qwiz_roulette_picks(room_id,card_position,player_id,slot)
 VALUES(p_room,p_card,player.id,p_slot) ON CONFLICT(room_id,card_position,player_id)
 DO UPDATE SET slot=excluded.slot,updated_at=clock_timestamp();
 RETURN jsonb_build_object('ok',true,'slot',p_slot,'card_position',p_card);
END $$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_snapshot(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.org_next_rooms%rowtype; rr public.qwiz_roulette_rounds%rowtype; player public.org_next_players%rowtype;
 picked integer; stage text; total integer; chosen integer; survived integer; eliminated integer; deadline timestamptz; now_at timestamptz;
BEGIN
 IF p_code IS NULL OR p_code !~ '^[A-F0-9]{8}$' THEN RETURN NULL; END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code AND phase='intermission';
 IF NOT FOUND THEN RETURN NULL; END IF;
 rr:=public.qwiz_roulette_ensure(r.id);
 IF rr.room_id IS NULL THEN RETURN NULL; END IF;
 now_at:=clock_timestamp();
 stage:=CASE WHEN rr.cancelled THEN 'cancelled' WHEN now_at<rr.started_at+interval '10 seconds' THEN 'intro'
 WHEN now_at<rr.betting_ends_at THEN 'betting' ELSE 'result' END;
 IF stage='result' AND rr.settled_at IS NULL THEN PERFORM public.qwiz_roulette_settle(r.id,rr.card_position,false); END IF;
 SELECT * INTO player FROM public.org_next_players p WHERE p.room_id=r.id
 AND (p.user_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM public.qwiz_player_device_access d
 WHERE d.room_id=r.id AND d.player_id=p.id AND d.user_id=(SELECT auth.uid()))) LIMIT 1;
 SELECT slot INTO picked FROM public.qwiz_roulette_picks WHERE room_id=r.id AND card_position=rr.card_position AND player_id=player.id;
 SELECT count(*) INTO total FROM public.org_next_players p WHERE p.room_id=r.id AND p.team_id IS NOT NULL
 AND p.joined_at<=rr.started_at AND NOT public.qwiz_roulette_skipped(r.id,p.id,rr.card_position);
 SELECT count(*),count(*) FILTER(WHERE NOT(slot=ANY(rr.blocked_slots))),count(*) FILTER(WHERE slot=ANY(rr.blocked_slots))
 INTO chosen,survived,eliminated FROM public.qwiz_roulette_picks WHERE room_id=r.id AND card_position=rr.card_position;
 deadline:=CASE stage WHEN 'intro' THEN rr.started_at+interval '10 seconds' WHEN 'betting' THEN rr.betting_ends_at ELSE rr.result_ends_at END;
 RETURN jsonb_build_object('mode','blitz','running',true,'card_position',rr.card_position,'server_now',now_at,'started_at',rr.started_at,
 'ends_at',deadline,'vote',NULL,'teams','[]'::jsonb,'awards','[]'::jsonb,
 'roulette',jsonb_build_object('stage',stage,'blocked_count',cardinality(rr.blocked_slots),'accepted',chosen,'eligible_count',total,
 'can_pick',player.id IS NOT NULL AND player.team_id IS NOT NULL AND player.joined_at<=rr.started_at AND NOT public.qwiz_roulette_skipped(r.id,player.id,rr.card_position),
 'my_pick',picked,'betting_ends_at',rr.betting_ends_at,'result_ends_at',rr.result_ends_at,
 'blocked_slots',CASE WHEN stage='result' THEN to_jsonb(rr.blocked_slots) ELSE NULL END,
 'survived',CASE WHEN stage='result' THEN survived ELSE NULL END,'eliminated',CASE WHEN stage='result' THEN eliminated ELSE NULL END,
 'my_result',CASE WHEN stage<>'result' OR player.id IS NULL THEN NULL WHEN picked IS NULL THEN 'no_pick'
 WHEN picked=ANY(rr.blocked_slots) THEN 'eliminated' ELSE 'survived' END));
END $$;

REVOKE ALL ON FUNCTION public.qwiz_roulette_bet_seconds(jsonb),public.qwiz_roulette_current_card(uuid),public.qwiz_roulette_skipped(uuid,uuid,integer),public.qwiz_roulette_assert_active(uuid),public.qwiz_roulette_ensure(uuid),public.qwiz_roulette_settle(uuid,integer,boolean),public.qwiz_roulette_snapshot(text),public.qwiz_roulette_pick(uuid,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_roulette_pick(uuid,integer,integer) TO authenticated;

-- Patch the current deployed functions with verified anchors, preserving all other mechanics.
DO $patch$
DECLARE src text; old text; new text; f regprocedure; fn text;
BEGIN
 f:='public.qwiz_arcade_ensure(uuid)'::regprocedure; src:=pg_get_functiondef(f);
 old:=' if md=''blitz'' then';
 new:=' if md=''blitz'' then
   perform public.qwiz_roulette_ensure(p_room);
   select * into item from public.qwiz_arcade_runs where room_id=p_room and card_position=a.card_position;
   if found then return item;end if;';
 IF strpos(src,old)=0 THEN RAISE EXCEPTION 'arcade ensure anchor'; END IF;
 EXECUTE replace(src,old,new);
 f:='public.qwiz_tick(text)'::regprocedure; src:=pg_get_functiondef(f);
 old:='   if not found then return false;end if;'||chr(10)||'   if a.settings->>''arcade_mode'' in';
 new:='   if not found then return false;end if;
   if a.settings->>''arcade_mode''=''blitz'' then
     perform public.qwiz_roulette_ensure(r.id);
     if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position) then
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.betting_ends_at<=clock_timestamp() and x.settled_at is null) then
         perform public.qwiz_roulette_settle(r.id,a.card_position,false);
       end if;
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.result_ends_at>clock_timestamp()) then return false;end if;
       select * into r from public.org_next_rooms where id=r.id for update;
       if r.phase<>''intermission'' or not exists(select 1 from public.qwiz_room_activity z where z.room_id=r.id and z.card_position=a.card_position and z.settings->>''arcade_mode''=''blitz'') then return false;end if;
       perform public.qwiz_arcade_finalize(r.id,a.card_position);
       perform public.qwiz_advance_room(r.id,''next'');return true;
     end if;
   end if;
   if a.settings->>''arcade_mode'' in';
 IF strpos(src,old)=0 THEN RAISE EXCEPTION 'tick anchor';END IF;
 -- Only the initial non-locking branch. The second branch has a similar anchor.
 src:=overlay(src placing new from strpos(src,old) for length(old)); EXECUTE src;
 f:='public.qwiz_arcade_finalize(uuid,integer)'::regprocedure; src:=pg_get_functiondef(f);
 old:=' select * into r from public.qwiz_arcade_runs';
 new:=' if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=p_room and x.card_position=p_position) then
   perform public.qwiz_roulette_settle(p_room,p_position,true);
   update public.qwiz_arcade_runs set awarded_at=coalesce(awarded_at,clock_timestamp()),winner_team=null where room_id=p_room and card_position=p_position;
   return;
 end if;
 select * into r from public.qwiz_arcade_runs';
 IF strpos(src,old)=0 THEN RAISE EXCEPTION 'finalize anchor';END IF;EXECUTE replace(src,old,new);
 f:='public.qwiz_answer_eligible(uuid,uuid,integer)'::regprocedure;src:=pg_get_functiondef(f);
 old:=' if p_index<0 then return true;end if;';
 new:=old||chr(10)||' if public.qwiz_roulette_skipped(p_room,p_player,(select (q.questions->p_index->>''round_index'')::integer from public.org_next_rooms r join public.org_next_quizzes q on q.id=r.quiz_id where r.id=p_room)) then return false;end if;';
 IF strpos(src,old)=0 THEN RAISE EXCEPTION 'eligibility anchor';END IF;EXECUTE replace(src,old,new);
 f:='public.qwiz_party_state(text)'::regprocedure;src:=pg_get_functiondef(f);
 old:=' return s||jsonb_build_object(''team_effects''';
 new:=' return s||jsonb_build_object(''roulette_skip'',public.qwiz_roulette_skipped(r,(s->''me''->>''id'')::uuid,public.qwiz_roulette_current_card(r)))||jsonb_build_object(''team_effects''';
 IF strpos(src,old)=0 THEN RAISE EXCEPTION 'state anchor';END IF;EXECUTE replace(src,old,new);
 f:='public.qwiz_card_intro_title(uuid,integer)'::regprocedure;src:=pg_get_functiondef(f);
 old:='IF game=''blitz'' THEN RETURN ''Блиц-консенсус'';END IF;';
 new:='IF game=''blitz'' THEN RETURN ''Русская рулетка'';END IF;';
 IF strpos(src,old)=0 THEN RAISE EXCEPTION 'title anchor';END IF;EXECUTE replace(src,old,new);
 FOREACH fn IN ARRAY ARRAY['public.qwiz_arcade_action(uuid,text,integer,text,integer)','public.qwiz_arcade_play(uuid,text,integer)','public.qwiz_geo_play(uuid,text)','public.qwiz_secret_code_submit(uuid,jsonb)','public.qwiz_vote_boost(uuid,text)','public.qwiz_consensus_vote(uuid,integer,text)'] LOOP
  f:=fn::regprocedure;src:=pg_get_functiondef(f);
  old:=substring(src FROM '(?i)\n[ ]*begin\r?\n');
  IF old IS NULL THEN RAISE EXCEPTION 'action anchor %',fn;END IF;
  new:=old||' perform public.qwiz_roulette_assert_active(p_room);'||chr(10);
  EXECUTE overlay(src placing new from strpos(src,old) for length(old));
 END LOOP;
END $patch$;

CREATE OR REPLACE FUNCTION public.qwiz_party_arcade(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb;
BEGIN
 snapshot:=public.qwiz_roulette_snapshot(p_code);
 IF snapshot IS NOT NULL THEN RETURN snapshot; END IF;
 RETURN public.qwiz_arcade_state(p_code)||jsonb_build_object('vote',public.qwiz_boost_view(p_code))||jsonb_build_object('extra',public.qwiz_arcade_extras(p_code));
END $$;

-- Use survivor counts on the subsequent standard statistics screen, without
-- awarding old Blitz points or exposing unrevealed positions.
CREATE OR REPLACE FUNCTION public.qwiz_roulette_round_results(p_room uuid,p_card integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH settled AS (SELECT * FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=p_card AND settled_at IS NOT NULL),
 choices AS (
 SELECT p.id,p.name,p.team_id,x.slot,CASE WHEN s.cancelled OR x.slot IS NULL THEN NULL ELSE NOT(x.slot=ANY(s.blocked_slots)) END AS survived
 FROM public.org_next_players p CROSS JOIN settled s
 LEFT JOIN public.qwiz_roulette_picks x ON x.room_id=p_room AND x.card_position=p_card AND x.player_id=p.id
 WHERE p.room_id=p_room),
 teams AS (SELECT t.id,t.name,t.score,count(c.id) FILTER(WHERE c.survived)::integer AS survivors,
 count(c.slot)::integer AS picks FROM public.org_next_teams t LEFT JOIN choices c ON c.team_id=t.id WHERE t.room_id=p_room GROUP BY t.id,t.name,t.score)
 SELECT jsonb_build_object('mode','roulette','team_unit','продолжают игру','player_unit','продолжение игры',
 'metric_unit','ставок','teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'score',survivors,'metric',picks,'total_score',score) ORDER BY survivors DESC,name) FROM teams),'[]'::jsonb),
 'players',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'nickname',c.name,'team_id',c.team_id,'team_name',t.name,'score',CASE WHEN c.survived THEN 1 ELSE 0 END,'status',CASE WHEN c.survived IS NULL THEN 'no_pick' WHEN c.survived THEN 'survived' ELSE 'eliminated' END) ORDER BY c.survived DESC NULLS LAST,c.name) FROM choices c LEFT JOIN public.org_next_teams t ON t.id=c.team_id),'[]'::jsonb),
 'reward',NULL)
$$;
REVOKE ALL ON FUNCTION public.qwiz_roulette_round_results(uuid,integer) FROM PUBLIC,anon,authenticated;
DO $stats$
DECLARE src text; old text; new text;
BEGIN
 src:=pg_get_functiondef('public.qwiz_round_results(uuid,integer)'::regprocedure);
 old:='WITH card AS (';
 new:='SELECT CASE WHEN EXISTS(SELECT 1 FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=p_card) THEN public.qwiz_roulette_round_results(p_room,p_card) ELSE (WITH card AS (';
 IF strpos(src,old)=0 OR strpos(src,'FROM info;')=0 THEN RAISE EXCEPTION 'statistics anchor';END IF;
 EXECUTE replace(replace(src,old,new),'FROM info;','FROM info) END;');
END $stats$;

-- Rename only editable source cards. Historical room snapshots remain intact.
UPDATE public.qwiz_build_cards SET title='Русская рулетка'
 WHERE settings->>'arcade_mode'='blitz' AND title IN ('Блиц-вопрос','Блиц-консенсус','Блиц');
