-- Isolated UUID storage for a single prepared editor roulette. No production DDL.
BEGIN;
DO $$ BEGIN IF current_database()<>'qwiz_geo_stand' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR
 NOT EXISTS(SELECT FROM public.qwiz_rust_public_answer_fixture WHERE marker) THEN RAISE EXCEPTION 'fixture refused'; END IF; END $$;

ALTER TABLE public.qwiz_roulette_rounds ADD COLUMN started_at timestamptz, ADD COLUMN betting_ends_at timestamptz,
 ADD COLUMN result_ends_at timestamptz, ADD COLUMN blocked_slots integer[], ADD COLUMN settled_at timestamptz,
 ADD COLUMN cancelled boolean NOT NULL DEFAULT false, ADD COLUMN roster uuid[], ADD COLUMN target_card int;
-- Mirror the live index for the ordinary-answer eligibility and skip-screen reads.
CREATE INDEX qwiz_roulette_skip_ix ON public.qwiz_roulette_picks(room_id,player_id,skip_card) WHERE skip_card IS NOT NULL;
ALTER TABLE public.qwiz_roulette_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_roulette_picks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_roulette_rounds, public.qwiz_roulette_picks FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_roulette_entry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer; slots integer[]; seconds int; roster uuid[]; target int;
BEGIN
 IF TG_OP='UPDATE' AND OLD.kind='bonus' AND OLD.card_position=NEW.card_position AND OLD.settings->>'arcade_mode'='blitz' THEN RETURN NULL;END IF;
 SELECT (z.roulette_config->>'seconds')::int,(z.roulette_config->>'skip_card')::int INTO seconds,target FROM public.qwiz_fixture_prepared_rooms z
 WHERE z.room_id=NEW.room_id AND (z.roulette_config->>'card')::int=NEW.card_position;
 IF seconds IS NULL OR seconds NOT BETWEEN 1 AND 120 OR target IS NULL OR target<=NEW.card_position THEN RAISE EXCEPTION 'Unsupported roulette card';END IF;
 LOOP n:=get_byte(uuid_send(gen_random_uuid()),0); EXIT WHEN n<252; END LOOP;
 SELECT array_agg(v ORDER BY v) INTO slots FROM (SELECT i v FROM generate_series(1,8) i ORDER BY gen_random_uuid() LIMIT (1+n%7)) d;
 SELECT coalesce(array_agg(p.id ORDER BY p.id),'{}'::uuid[]) INTO roster FROM public.org_next_players p WHERE p.room_id=NEW.room_id
 AND p.team_id IS NOT NULL AND p.joined_at<=NEW.entered_at AND NOT public.qwiz_roulette_skipped(NEW.room_id,p.id,NEW.card_position);
 INSERT INTO public.qwiz_roulette_rounds(room_id,card_position,started_at,betting_ends_at,result_ends_at,blocked_slots,roster,target_card)
 VALUES(NEW.room_id,NEW.card_position,NEW.entered_at,NEW.entered_at+make_interval(secs=>10+seconds),NEW.entered_at+make_interval(secs=>16+seconds),slots,roster,target);
 RETURN NULL;
END $$;
CREATE TRIGGER qwiz_fixture_roulette_entry AFTER INSERT OR UPDATE OF kind,card_position ON public.qwiz_room_activity
 FOR EACH ROW WHEN(NEW.kind='bonus' AND NEW.settings->>'arcade_mode'='blitz') EXECUTE FUNCTION public.qwiz_fixture_roulette_entry();
CREATE TRIGGER qwiz_fixture_roulette_event AFTER INSERT OR UPDATE ON public.qwiz_room_activity FOR EACH ROW
 WHEN(NEW.kind='bonus' AND NEW.settings->>'arcade_mode'='blitz') EXECUTE FUNCTION public.qwiz_fixture_log_event('room_id');

-- A single room lookup/authentication in the existing arcade read; no extra browser RPC.
CREATE FUNCTION public.qwiz_fixture_roulette_read(room uuid,card int,me uuid,at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('mode','roulette_context','room_id',room,'card',card,'now',at,'start',b.started_at,
 'intro_end',b.started_at+interval '10 seconds','bet',b.betting_ends_at,'end',b.result_ends_at,
 'start_us',(extract(epoch FROM b.started_at)*1000000)::bigint,'now_us',(extract(epoch FROM at)*1000000)::bigint,
 'bet_us',(extract(epoch FROM b.betting_ends_at)*1000000)::bigint,'settled',b.settled_at IS NOT NULL,'cancelled',b.cancelled,
 'paused',public.qwiz_party_paused(room),'eligible',coalesce(me=ANY(b.roster),false),'total',cardinality(b.roster),
 'count',cardinality(b.blocked_slots),'blocked',CASE WHEN b.settled_at IS NOT NULL AND NOT b.cancelled THEN b.blocked_slots END,
 'accepted',k.accepted,'survived',k.survived,'eliminated',k.eliminated,'own',k.own)
 FROM public.qwiz_roulette_rounds b CROSS JOIN LATERAL(
  SELECT count(*) accepted,count(*) FILTER(WHERE p.skip_card IS NOT NULL) eliminated,
  count(*) FILTER(WHERE p.skip_card IS NULL) survived,max(p.slot) FILTER(WHERE p.player_id=me) own
  FROM public.qwiz_roulette_picks p WHERE (p.room_id,p.card_position)=(b.room_id,b.card_position)) k
 WHERE (b.room_id,b.card_position)=(room,card)
$$;

CREATE FUNCTION public.qwiz_fixture_roulette_lock(room uuid,card int,sub_id uuid,sid uuid,exp bigint,need_player bool)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.qwiz_roulette_rounds%ROWTYPE;at timestamptz; ids uuid[];
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(room) THEN RETURN NULL;END IF;
 at:=clock_timestamp();
 IF NOT EXISTS(SELECT FROM public.qwiz_room_activity a JOIN public.org_next_rooms r ON r.id=a.room_id
 WHERE (a.room_id,a.card_position)=(room,card) AND a.kind='bonus' AND a.settings->>'arcade_mode'='blitz'
 AND r.phase='intermission' AND NOT public.qwiz_party_paused(room)) THEN RETURN NULL;END IF;
 SELECT * INTO b FROM public.qwiz_roulette_rounds x WHERE (x.room_id,x.card_position)=(room,card) FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF need_player THEN
  IF exp IS NULL OR sid IS NULL OR sub_id IS NULL OR at>=to_timestamp(exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(sid,sub_id,at)
     OR EXISTS(SELECT FROM public.org_next_rooms r WHERE r.id=room AND r.owner_id=sub_id) THEN RETURN NULL;END IF;
  SELECT array_agg(p.id) INTO ids FROM public.org_next_players p WHERE p.room_id=room
   AND (p.user_id=sub_id OR EXISTS(SELECT FROM public.qwiz_player_device_access d WHERE (d.room_id,d.player_id,d.user_id)=(room,p.id,sub_id)));
  IF coalesce(cardinality(ids),0)<>1 OR NOT(ids[1]=ANY(b.roster)) THEN RETURN NULL;END IF;
 END IF;
 RETURN jsonb_build_object('start',(extract(epoch FROM b.started_at)*1000000)::bigint,'bet',(extract(epoch FROM b.betting_ends_at)*1000000)::bigint,
 'end',(extract(epoch FROM b.result_ends_at)*1000000)::bigint,'now',(extract(epoch FROM at)*1000000)::bigint,
 'settled',b.settled_at IS NOT NULL,'player',ids[1],'blocked',b.blocked_slots);
END $$;

CREATE FUNCTION public.qwiz_fixture_roulette_save(room uuid,card int,me uuid,choice int) RETURNS bool
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO public.qwiz_roulette_picks(room_id,card_position,player_id,slot) VALUES(room,card,me,choice)
 ON CONFLICT(room_id,card_position,player_id) DO UPDATE SET slot=excluded.slot,updated_at=clock_timestamp();
 RETURN NOT EXISTS(SELECT FROM public.qwiz_roulette_rounds b CROSS JOIN LATERAL unnest(b.roster) m(uid)
   WHERE (b.room_id,b.card_position)=(room,card) AND NOT EXISTS(SELECT FROM public.qwiz_roulette_picks p
    WHERE (p.room_id,p.card_position,p.player_id)=(room,card,m.uid)));
END $$;
CREATE FUNCTION public.qwiz_fixture_roulette_settle(room uuid,card int,at_us bigint,bet_us bigint,end_us bigint,cancel bool)
RETURNS bool LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mask int[]; target int;
BEGIN
 UPDATE public.qwiz_roulette_rounds SET betting_ends_at=timestamptz 'epoch'+bet_us*interval '1 microsecond',
  result_ends_at=timestamptz 'epoch'+end_us*interval '1 microsecond',settled_at=timestamptz 'epoch'+at_us*interval '1 microsecond',cancelled=cancel
 WHERE (room_id,card_position)=(room,card) AND settled_at IS NULL RETURNING blocked_slots,target_card INTO mask,target;
 IF NOT FOUND THEN RETURN false;END IF;
 IF NOT cancel THEN
  -- The compiler resolved the actual next playable card: an ordinary round
  -- or the admitted adjacent Tug bonus. Never infer a question index here.
  IF target IS NULL OR target<=card THEN RAISE EXCEPTION 'Missing roulette target'; END IF;
  UPDATE public.qwiz_roulette_picks SET skip_card=target WHERE (room_id,card_position)=(room,card) AND slot=ANY(mask);
 END IF;
 -- One existing realtime signal for the result edge, not one per ballot.
 UPDATE public.org_next_rooms SET ends_at=timestamptz 'epoch'+end_us*interval '1 microsecond' WHERE id=room;
 RETURN true;
END $$;
CREATE FUNCTION public.qwiz_fixture_roulette_advance(room uuid,card int) RETURNS bool LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM public.qwiz_roulette_rounds b JOIN public.qwiz_room_activity a USING(room_id,card_position)
 WHERE (b.room_id,b.card_position)=(room,card) AND a.kind='bonus' AND a.settings->>'arcade_mode'='blitz' AND b.settled_at IS NOT NULL)
 THEN public.qwiz_advance_room(room,'next')='intermission' ELSE false END
$$;

CREATE FUNCTION public.qwiz_fixture_roulette_pause(room uuid,card int,act text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE at timestamptz:=clock_timestamp(); stop timestamptz; deadline timestamptz;
BEGIN
 IF act='pause' THEN
  SELECT CASE WHEN settled_at IS NULL THEN betting_ends_at ELSE result_ends_at END INTO STRICT deadline
   FROM public.qwiz_roulette_rounds WHERE (room_id,card_position)=(room,card);
  INSERT INTO public.qwiz_room_pauses(room_id,paused_at,remaining_ms) VALUES(room,at,greatest(0,floor(extract(epoch FROM deadline-at)*1000)::bigint))
   ON CONFLICT DO NOTHING;
 ELSIF act='resume' THEN
  DELETE FROM public.qwiz_room_pauses WHERE room_id=room RETURNING paused_at INTO stop;
  IF FOUND THEN UPDATE public.qwiz_roulette_rounds SET started_at=started_at+(at-stop),betting_ends_at=betting_ends_at+(at-stop),
    result_ends_at=result_ends_at+(at-stop) WHERE (room_id,card_position)=(room,card);
   UPDATE public.qwiz_room_activity SET entered_at=entered_at+(at-stop) WHERE room_id=room; END IF;
 ELSE RAISE EXCEPTION 'Unsupported roulette control'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.qwiz_fixture_roulette_results(p_room uuid,p_card integer,p_player uuid,p_host boolean) RETURNS jsonb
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
 'players',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'nickname',c.name,'team_id',c.team_id,'team_name',t.name,'score',CASE WHEN c.survived THEN 1 ELSE 0 END,'status',CASE WHEN c.survived IS NULL THEN 'no_pick' WHEN c.survived THEN 'survived' ELSE 'eliminated' END) ORDER BY c.survived DESC NULLS LAST,c.name) FROM choices c LEFT JOIN public.org_next_teams t ON t.id=c.team_id WHERE p_host OR c.id=p_player),'[]'::jsonb),
 'reward',NULL)
$$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_roulette_entry(), public.qwiz_fixture_roulette_read(uuid,int,uuid,timestamptz), public.qwiz_fixture_roulette_lock(uuid,int,uuid,uuid,bigint,bool), public.qwiz_fixture_roulette_save(uuid,int,uuid,int), public.qwiz_fixture_roulette_settle(uuid,int,bigint,bigint,bigint,bool), public.qwiz_fixture_roulette_advance(uuid,int), public.qwiz_fixture_roulette_pause(uuid,int,text), public.qwiz_fixture_roulette_results(uuid,int,uuid,bool) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_roulette_lock(uuid,int,uuid,uuid,bigint,bool), public.qwiz_fixture_roulette_save(uuid,int,uuid,int), public.qwiz_fixture_roulette_settle(uuid,int,bigint,bigint,bigint,bool), public.qwiz_fixture_roulette_advance(uuid,int) TO qwiz_fixture_answer_runtime;
COMMIT;
