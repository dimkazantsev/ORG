-- Opt-in classroom storage on the already enrolled isolated Render store.
-- This does not enroll a database, open a room, reset a password or replace v1.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $classroom$ BEGIN
 IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_catalog.pg_get_userbyid(datdba)=session_user)
    OR NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1)
    OR NOT EXISTS(SELECT 1 FROM qwiz_release.enrollment WHERE revision=1)
    OR EXISTS(SELECT 1 FROM qwiz_release.first_group)
    OR EXISTS(SELECT 1 FROM public.org_next_rooms)
 THEN RAISE EXCEPTION 'dedicated idle QWIZ release store required'; END IF;
END $classroom$;

CREATE TABLE qwiz_release.classroom_group (
 singleton boolean PRIMARY KEY CHECK(singleton),
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 room_code text NOT NULL CHECK(room_code COLLATE "C" ~ '^[A-F0-9]{8}$'),
 max_players integer NOT NULL CHECK(max_players BETWEEN 1 AND 100),
 mixed_editor boolean NOT NULL DEFAULT false,
 enrolled_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 admit_until timestamptz,
 expires_at timestamptz NOT NULL CHECK(expires_at>enrolled_at),
 CHECK((admit_until IS NULL AND expires_at<=enrolled_at+interval '600 seconds') OR
       (admit_until IS NOT NULL AND enrolled_at<admit_until AND admit_until<expires_at
        AND admit_until<=enrolled_at+interval '600 seconds' AND expires_at<=enrolled_at+interval '900 seconds'))
);
REVOKE ALL ON qwiz_release.classroom_group FROM PUBLIC;

-- A setup operator explicitly opts this one room into the supported saved deck.
-- Ordinary classrooms keep the two-card gate. Never accept arbitrary timelines.
CREATE FUNCTION qwiz_release.classroom_timeline(t jsonb,mixed boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=''
AS $$ SELECT CASE WHEN jsonb_typeof(t)<>'array' THEN false WHEN NOT mixed THEN
 jsonb_array_length(t)=2 AND t->0->>'type'='round' AND t->1->>'type'='finale'
 ELSE jsonb_array_length(t)=6
 AND t->0->>'type'='intro' AND t->1->>'type'='round' AND t->2->>'type'='bonus'
 AND t->2#>>'{settings,arcade_mode}'='blitz' AND t->3->>'type'='bonus'
 AND t->3#>>'{settings,arcade_mode}'='tug' AND t->4->>'type'='round' AND t->5->>'type'='finale'
 AND t->1#>>'{settings,arcade_mode}' IS NULL AND t->4#>>'{settings,arcade_mode}' IS NULL
 AND t->1#>>'{settings,cinema_mode}' IS NULL AND t->4#>>'{settings,cinema_mode}' IS NULL
 END IS TRUE $$;
REVOKE ALL ON FUNCTION qwiz_release.classroom_timeline(jsonb,boolean) FROM PUBLIC;

CREATE FUNCTION qwiz_release.classroom_accepts(p_owner uuid,p_room uuid,p_code text,p_cap integer,p_end bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $classroom$
 SELECT EXISTS(
   SELECT 1 FROM qwiz_release.classroom_group f JOIN public.org_next_rooms r ON r.id=f.room_id
   JOIN public.qwiz_fixture_host_acl a ON a.user_id=r.owner_id
   JOIN public.qwiz_room_builds b ON b.room_id=r.id
   JOIN public.qwiz_fixture_prepared_rooms p ON p.room_id=r.id
   JOIN public.qwiz_fixture_event_rooms j ON j.room_id=r.id
   WHERE f.room_id=p_room AND f.room_code=p_code AND r.code=p_code AND r.owner_id=p_owner
     AND f.max_players=p_cap AND f.expires_at=to_timestamp(p_end::double precision)
     AND statement_timestamp()<f.expires_at
     AND r.team_mode='random' AND qwiz_release.classroom_timeline(b.timeline,f.mixed_editor)
     AND (NOT f.mixed_editor OR (p.has_editor_intro AND p.roulette_config IS NOT NULL AND p.captain_config IS NOT NULL
          AND EXISTS(SELECT 1 FROM public.qwiz_builds source WHERE source.id=b.build_id AND source.owner_id=r.owner_id)))
     AND NOT EXISTS (SELECT 1 FROM public.qwiz_fixture_compiled_builds c WHERE c.build_id=b.build_id)
 ) AND NOT EXISTS(SELECT 1 FROM qwiz_release.first_group)
$classroom$;

CREATE FUNCTION qwiz_release.classroom_window_matches(p_room uuid,p_end bigint,p_admit bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS(SELECT 1 FROM qwiz_release.classroom_group f WHERE f.room_id=p_room
 AND f.expires_at=to_timestamp(p_end::double precision)
 AND f.admit_until IS NOT DISTINCT FROM to_timestamp(p_admit::double precision)) $$;
REVOKE ALL ON FUNCTION qwiz_release.classroom_window_matches(uuid,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qwiz_release.classroom_window_matches(uuid,bigint,bigint) TO qwiz_preview_authenticator;

CREATE FUNCTION qwiz_release.classroom_guest_open(p_owner uuid,p_room uuid,p_code text,p_cap integer,p_end bigint,p_expiry timestamptz,p_cookie bytea,p_admit bigint DEFAULT NULL)
RETURNS TABLE(user_id uuid,session_id uuid,room_id uuid,code text,not_after timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $classroom$
DECLARE v_room uuid; v_user uuid; v_session uuid; v_stale uuid; v_expiry timestamptz; v_admit timestamptz;
 at timestamptz:=pg_catalog.statement_timestamp();
BEGIN
 IF p_cookie IS NULL OR pg_catalog.octet_length(p_cookie)<>32 OR p_expiry IS NULL
    OR p_expiry<=at OR p_expiry>at+interval '900 seconds'
    OR p_code IS NULL OR p_code COLLATE "C" !~ '^[A-F0-9]{8}$' THEN RETURN; END IF;
 -- Preserve the exact existing approved room capability. This is not a
 -- full-format rollout: ordinary prepared room, existing public guest lane.
 SELECT r.id,least(p_expiry,f.expires_at),coalesce(f.admit_until,f.expires_at) INTO v_room,v_expiry,v_admit
 FROM qwiz_release.classroom_group f JOIN public.org_next_rooms r ON r.id=f.room_id
  JOIN public.qwiz_fixture_host_acl a ON a.user_id=r.owner_id
  JOIN public.qwiz_room_builds b ON b.room_id=r.id
  JOIN public.qwiz_fixture_prepared_rooms p ON p.room_id=r.id
  JOIN public.qwiz_fixture_event_rooms j ON j.room_id=r.id
 WHERE f.room_id=p_room AND f.room_code=p_code AND r.code=p_code AND r.owner_id=p_owner
   AND f.max_players=p_cap AND f.expires_at=to_timestamp(p_end::double precision)
   AND f.admit_until IS NOT DISTINCT FROM to_timestamp(p_admit::double precision)
   AND at<coalesce(f.admit_until,f.expires_at)
   AND NOT EXISTS(SELECT 1 FROM qwiz_release.first_group)
   AND r.phase='lobby' AND r.team_mode='random'
   AND qwiz_release.classroom_timeline(b.timeline,f.mixed_editor)
     AND (NOT f.mixed_editor OR (p.has_editor_intro AND p.roulette_config IS NOT NULL AND p.captain_config IS NOT NULL
          AND EXISTS(SELECT 1 FROM public.qwiz_builds source WHERE source.id=b.build_id AND source.owner_id=r.owner_id)))
   AND NOT EXISTS (SELECT 1 FROM public.qwiz_fixture_compiled_builds c WHERE c.build_id=b.build_id)
 FOR UPDATE OF r FOR SHARE OF f FOR KEY SHARE OF a;
 IF NOT FOUND OR pg_catalog.clock_timestamp()>=v_admit THEN RETURN; END IF;
 FOR v_stale IN
  DELETE FROM auth.sessions s USING auth.qwiz_preview_guests g
  WHERE s.id=g.session_id AND g.room_id=v_room AND s.not_after<=at
    AND NOT EXISTS (SELECT 1 FROM public.org_next_players e WHERE e.room_id=v_room AND e.user_id=s.user_id)
  RETURNING s.user_id
 LOOP
   DELETE FROM auth.users u WHERE u.id=v_stale
    AND NOT EXISTS (SELECT 1 FROM auth.sessions x WHERE x.user_id=u.id);
 END LOOP;
 IF (SELECT count(*) FROM public.org_next_players e WHERE e.room_id=v_room)
    +(SELECT count(*) FROM auth.qwiz_preview_guests g JOIN auth.sessions s ON s.id=g.session_id
        WHERE g.room_id=v_room AND NOT EXISTS (SELECT 1 FROM public.org_next_players e
          WHERE e.room_id=v_room AND e.user_id=s.user_id)) >=p_cap THEN RETURN; END IF;
 IF pg_catalog.clock_timestamp()>=v_admit THEN RETURN; END IF;
 v_user:=pg_catalog.gen_random_uuid(); v_session:=pg_catalog.gen_random_uuid();
 INSERT INTO auth.users(id) VALUES(v_user);
 INSERT INTO auth.sessions(id,user_id,not_after) VALUES(v_session,v_user,v_expiry);
 INSERT INTO auth.qwiz_preview_guests(session_id,room_id,cookie_digest) VALUES(v_session,v_room,p_cookie);
 RETURN QUERY SELECT v_user,v_session,v_room,p_code,v_expiry;
END
$classroom$;

CREATE FUNCTION qwiz_release.classroom_guest_get(p_owner uuid,p_room uuid,p_code text,p_cap integer,p_end bigint,p_cookie bytea,p_admit bigint DEFAULT NULL)
RETURNS TABLE(user_id uuid,session_id uuid,room_id uuid,code text,not_after timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $classroom$
 SELECT g.* FROM auth.qwiz_preview_guest_get(p_owner,p_cookie) g
 JOIN qwiz_release.classroom_group f ON f.room_id=g.room_id
 WHERE g.room_id=p_room AND g.code=p_code AND qwiz_release.classroom_accepts(p_owner,p_room,p_code,p_cap,p_end)
 AND f.admit_until IS NOT DISTINCT FROM to_timestamp(p_admit::double precision)
 AND (f.admit_until IS NULL OR statement_timestamp()<f.admit_until OR EXISTS
     (SELECT 1 FROM public.org_next_players player WHERE (player.room_id,player.user_id)=(g.room_id,g.user_id)))
$classroom$;

CREATE TRIGGER qwiz_release_close_classroom AFTER DELETE OR UPDATE ON qwiz_release.classroom_group
 FOR EACH ROW EXECUTE FUNCTION qwiz_release.group_close_sessions();
REVOKE ALL ON FUNCTION qwiz_release.classroom_accepts(uuid,uuid,text,integer,bigint),
 qwiz_release.classroom_guest_open(uuid,uuid,text,integer,bigint,timestamptz,bytea,bigint),
 qwiz_release.classroom_guest_get(uuid,uuid,text,integer,bigint,bytea,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qwiz_release.classroom_accepts(uuid,uuid,text,integer,bigint)
 TO qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.classroom_guest_open(uuid,uuid,text,integer,bigint,timestamptz,bytea,bigint),
 qwiz_release.classroom_guest_get(uuid,uuid,text,integer,bigint,bytea,bigint) TO qwiz_preview_authenticator;
-- Additional classroom operations attest the selected, still-enrolled deck.
-- This function alone never returns game data, credentials, or write authority.
CREATE FUNCTION qwiz_release.classroom_mixed_access(p_room uuid,p_code text,p_cap integer,p_end bigint,
 p_lane text,p_sub uuid,p_sid uuid,p_ticket bytea) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS(
 SELECT 1 FROM qwiz_release.classroom_group f JOIN public.org_next_rooms r ON r.id=f.room_id
 WHERE f.mixed_editor AND f.room_id=p_room AND f.room_code=p_code AND r.code=p_code AND f.max_players=p_cap
 AND f.expires_at=to_timestamp(p_end::double precision) AND statement_timestamp()<f.expires_at
 AND qwiz_release.classroom_accepts(r.owner_id,p_room,p_code,p_cap,p_end)
 AND CASE WHEN p_lane='projector' THEN p_sub IS NULL AND p_sid IS NULL AND octet_length(p_ticket)=32
    AND EXISTS(SELECT 1 FROM public.qwiz_fixture_event_tickets x WHERE x.room_id=p_room
        AND x.digest=pg_catalog.sha256(p_ticket) AND x.expires_at>statement_timestamp())
 WHEN p_lane='host' THEN p_ticket IS NULL AND r.owner_id=p_sub
    AND public.qwiz_fixture_answer_session_valid(p_sid,p_sub,statement_timestamp())
 WHEN p_lane='player' THEN p_ticket IS NULL AND EXISTS(
    SELECT 1 FROM auth.qwiz_preview_guests g JOIN auth.sessions s ON s.id=g.session_id
    JOIN public.org_next_players player ON (player.room_id,player.user_id)=(g.room_id,s.user_id)
    WHERE g.room_id=p_room AND g.session_id=p_sid AND s.user_id=p_sub AND s.not_after>statement_timestamp())
 ELSE false END) $$;
REVOKE ALL ON FUNCTION qwiz_release.classroom_mixed_access(uuid,text,int,bigint,text,uuid,uuid,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qwiz_release.classroom_mixed_access(uuid,text,int,bigint,text,uuid,uuid,bytea) TO qwiz_fixture_answer_runtime;

-- BEGIN CLASSROOM NATIVE JOIN
-- Only the restricted Rust answer worker uses this second-stage write.
-- Unlike the legacy join_save, this requires a matching persisted class pin
-- and the exact still-active guest reservation of the authenticated actor.
CREATE FUNCTION qwiz_release.classroom_join_save(
 p_room uuid,p_code text,p_cap integer,p_end bigint,p_sub uuid,p_sid uuid,
 p_player uuid,p_team uuid,p_name text,p_group text,p_entry int
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $classroom_join$
DECLARE v_player uuid; v_phase text; v_entry int; v_at timestamptz; v_admit timestamptz;
BEGIN
 SELECT r.phase,CASE WHEN r.phase='lobby' THEN 0 ELSE greatest(0,r.question_index+1) END,f.admit_until
 INTO v_phase,v_entry,v_admit
 FROM public.org_next_rooms r JOIN qwiz_release.classroom_group f ON f.room_id=r.id
 WHERE r.id=p_room AND r.code=p_code AND f.room_code=p_code AND f.max_players=p_cap
   AND f.expires_at=to_timestamp(p_end::double precision) AND r.team_mode='random'
 FOR UPDATE OF r FOR SHARE OF f;
 IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('error','denied'); END IF;
 v_at:=pg_catalog.clock_timestamp();
 IF v_at>=to_timestamp(p_end::double precision)
    OR NOT EXISTS(SELECT 1 FROM auth.qwiz_preview_guests g
                  JOIN auth.sessions s ON s.id=g.session_id
                  WHERE (g.room_id,g.session_id,s.user_id)=(p_room,p_sid,p_sub)
                    AND s.not_after>v_at)
 THEN RETURN pg_catalog.jsonb_build_object('error','denied'); END IF;
 IF v_phase NOT IN ('lobby','question','result') OR v_entry IS DISTINCT FROM p_entry
 THEN RETURN pg_catalog.jsonb_build_object('error','denied'); END IF;
 IF p_player IS NOT NULL THEN
   -- The base function independently verifies the existing player identity;
   -- its new-member capacity check never runs in this branch.
   RETURN public.qwiz_fixture_join_save(p_room,p_sub,p_player,p_team,p_name,p_group,p_entry);
 END IF;
 -- The editor creates a random lobby before the teacher confirms its roster.
 -- In this phase join_context deliberately returns a NULL team, exactly as
 -- in the base join function. Do not assign early or accept a foreign team.
 IF (v_admit IS NOT NULL AND v_at>=v_admit) OR v_phase<>'lobby' OR (p_team IS NULL AND NOT EXISTS(
      SELECT 1 FROM public.qwiz_lobby_config c WHERE c.room_id=p_room AND c.confirmed_at IS NULL))
    OR (p_team IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM public.org_next_teams t WHERE (t.id,t.room_id)=(p_team,p_room)))
 THEN RETURN pg_catalog.jsonb_build_object('error','denied'); END IF;
 IF (SELECT count(*) FROM public.org_next_players p WHERE p.room_id=p_room)>=p_cap
 THEN RETURN pg_catalog.jsonb_build_object('error','room_full'); END IF;
 INSERT INTO public.org_next_players(room_id,user_id,name,group_name,team_id,entry_question)
 VALUES(p_room,p_sub,p_name,p_group,p_team,p_entry) RETURNING id INTO v_player;
 INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id)
 VALUES(p_room,v_player,p_sub) ON CONFLICT(room_id,user_id) DO NOTHING;
 RETURN pg_catalog.jsonb_build_object('code',p_code,'player_id',v_player,'team_id',p_team);
END
$classroom_join$;
REVOKE ALL ON FUNCTION qwiz_release.classroom_join_save(uuid,text,int,bigint,uuid,uuid,uuid,uuid,text,text,int)
 FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.classroom_join_save(uuid,text,int,bigint,uuid,uuid,uuid,uuid,text,text,int)
 TO qwiz_fixture_answer_runtime;
-- END CLASSROOM NATIVE JOIN
COMMIT;
