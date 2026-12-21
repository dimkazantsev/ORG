-- Opt-in native classroom launcher. Apply only once to the idle isolated
-- store after the classroom policy. This does not enroll an owner, open a
-- room, create credentials, or enable public requests.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $classroom_launch_install$
BEGIN
 IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup'
 OR current_user<>session_user
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_catalog.pg_get_userbyid(datdba)=session_user)
 OR NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1)
 OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1)
 THEN RAISE EXCEPTION 'expected enrolled isolated launcher setup'; END IF;
 LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group)
 OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished')
 THEN RAISE EXCEPTION 'native launch installation requires an idle store'; END IF;
END
$classroom_launch_install$;

CREATE TABLE qwiz_release.native_classroom_launch (
 lease uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
 owner_id uuid NOT NULL,
 build_id uuid NOT NULL,
 request_title text,
 team_count int NOT NULL CHECK(team_count BETWEEN 1 AND 15),
 force_new boolean NOT NULL,
 pending_xid xid8,
 pending_sid uuid,
 room_id uuid UNIQUE,
 room_code text,
 armed_event_seq bigint,
 game_until timestamptz,
 repeat_source uuid,
 reply jsonb,
 CHECK((pending_xid IS NOT NULL AND pending_sid IS NOT NULL AND room_id IS NULL AND room_code IS NULL AND armed_event_seq IS NULL AND game_until IS NULL AND reply IS NULL)
 OR (pending_xid IS NULL AND pending_sid IS NULL AND room_id IS NOT NULL AND room_code IS NOT NULL AND armed_event_seq IS NOT NULL AND game_until IS NOT NULL AND reply IS NOT NULL))
);
REVOKE ALL ON qwiz_release.native_classroom_launch FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator,qwiz_fixture_answer_runtime;
CREATE FUNCTION qwiz_release.native_launch_must_finish() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $sealed_launch$
BEGIN
 IF EXISTS(SELECT FROM qwiz_release.native_classroom_launch x WHERE x.lease=NEW.lease AND x.pending_xid IS NOT NULL)
 THEN RAISE EXCEPTION 'native launch was not completed in its own transaction'; END IF;
 RETURN NULL;
END
$sealed_launch$;
REVOKE ALL ON FUNCTION qwiz_release.native_launch_must_finish() FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime,qwiz_preview_authenticator;
CREATE CONSTRAINT TRIGGER native_launch_completed
 AFTER INSERT OR UPDATE ON qwiz_release.native_classroom_launch
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qwiz_release.native_launch_must_finish();

-- Called before prepare_context/prepare_apply: reusing an existing empty
-- lobby can rewrite its deck, so a replay/conflict must never call prepare.
-- The owner is the verified JWT subject, not a value accepted by the HTTP RPC.
CREATE FUNCTION qwiz_release.native_launch_begin(p_sub uuid,p_sid uuid,p_exp bigint,
 p_build uuid,p_title text,p_teams int,p_force boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $native_launch$
DECLARE at timestamptz; live qwiz_release.classroom_group%rowtype;
 previous qwiz_release.native_classroom_launch%rowtype; phase text; never_started boolean; claim uuid;
BEGIN
 at:=pg_catalog.clock_timestamp();
 IF session_user<>'qwiz_fixture_answer_runtime' OR p_sid IS NULL OR p_sub IS NULL
 OR p_exp IS NULL OR p_exp NOT BETWEEN 1 AND 253402300799
 OR at>=pg_catalog.to_timestamp(p_exp::double precision)
 OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN '{"error":"session"}'; END IF;
 IF NOT EXISTS(SELECT FROM public.qwiz_fixture_host_acl WHERE user_id=p_sub)
 OR NOT EXISTS(SELECT FROM public.qwiz_builds WHERE id=p_build AND owner_id=p_sub)
 THEN RETURN '{"error":"denied"}'; END IF;
 IF p_teams IS NULL OR p_teams NOT BETWEEN 1 AND 15 OR p_force IS NULL
 OR p_title IS NOT NULL AND pg_catalog.char_length(p_title)>140 THEN RETURN '{"error":"invalid"}'; END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1) THEN RETURN '{"error":"conflict"}'; END IF;
 LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 IF EXISTS(SELECT FROM qwiz_release.first_group) THEN RETURN '{"error":"conflict"}'; END IF;
 SELECT * INTO live FROM qwiz_release.classroom_group WHERE singleton FOR UPDATE;
 IF FOUND THEN
   SELECT * INTO previous FROM qwiz_release.native_classroom_launch WHERE room_id=live.room_id;
   IF NOT FOUND OR previous.owner_id<>p_sub OR previous.game_until IS DISTINCT FROM live.expires_at
   THEN RETURN '{"error":"conflict"}'; END IF;
   SELECT r.phase,(r.phase='lobby' AND r.question_index=-1 AND r.ends_at IS NULL
          AND r.qwiz_question_generation IS NULL AND r.cinema_mode IS NULL)
   INTO phase,never_started FROM public.org_next_rooms r
   WHERE (r.id,r.owner_id,r.code)=(live.room_id,p_sub,live.room_code) FOR UPDATE;
   IF NOT FOUND THEN RETURN '{"error":"conflict"}'; END IF;
   at:=pg_catalog.clock_timestamp();
   IF phase<>'finished' AND at<live.expires_at THEN
     IF previous.build_id<>p_build OR previous.request_title IS DISTINCT FROM p_title
        OR previous.team_count<>p_teams OR previous.force_new<>p_force
        OR NOT qwiz_release.classroom_accepts(p_sub,live.room_id,live.room_code,live.max_players,extract(epoch from live.expires_at)::bigint)
        THEN RETURN '{"error":"conflict"}'; END IF;
     RETURN pg_catalog.jsonb_build_object('replay',previous.reply||'{"reused":true}'::jsonb);
   ELSIF phase<>'finished' THEN
     -- The existing journal increments on any member insert even if a member
     -- were later removed; its bounded prune never lowers the last sequence.
     -- A missing/changed history is not proof that the lobby was untouched.
     IF NOT never_started
       OR NOT EXISTS(SELECT FROM public.qwiz_fixture_event_rooms e WHERE e.room_id=live.room_id)
       OR previous.armed_event_seq IS DISTINCT FROM
          (SELECT coalesce(max(e.seq),0) FROM public.qwiz_fixture_events e WHERE e.room_id=live.room_id)
       OR EXISTS(SELECT FROM public.org_next_players WHERE room_id=live.room_id)
       OR EXISTS(SELECT FROM public.org_next_answers WHERE room_id=live.room_id)
       OR EXISTS(SELECT FROM public.qwiz_room_activity WHERE room_id=live.room_id)
       OR EXISTS(SELECT FROM public.qwiz_question_runs WHERE room_id=live.room_id)
     THEN RETURN '{"error":"conflict"}'; END IF;
     UPDATE public.org_next_rooms SET phase='finished' WHERE id=live.room_id;
   END IF;
   -- Retire admission sessions with the existing trigger. Real completed
   -- games are not changed; an expired unused lobby only changes phase.
   DELETE FROM qwiz_release.classroom_group WHERE room_id=live.room_id;
 END IF;
 IF EXISTS(SELECT FROM qwiz_release.native_classroom_launch WHERE pending_xid=pg_catalog.pg_current_xact_id())
 THEN RETURN '{"error":"conflict"}'; END IF;
 INSERT INTO qwiz_release.native_classroom_launch(owner_id,build_id,request_title,team_count,force_new,pending_xid,pending_sid)
 VALUES(p_sub,p_build,p_title,p_teams,p_force,pg_catalog.pg_current_xact_id(),p_sid)
 RETURNING lease INTO claim;
 RETURN pg_catalog.jsonb_build_object('claim',claim);
END
$native_launch$;

CREATE FUNCTION qwiz_release.native_launch_arm(p_sub uuid,p_sid uuid,p_exp bigint,p_claim uuid,p_room uuid,p_reused boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $native_arm$
DECLARE receipt qwiz_release.native_classroom_launch%rowtype; rcode text; mixed boolean;
 points int; issues jsonb; armed timestamptz; ends timestamptz; cutoff timestamptz;
BEGIN
 armed:=pg_catalog.clock_timestamp();
 IF session_user<>'qwiz_fixture_answer_runtime' OR p_exp IS NULL OR p_exp NOT BETWEEN 1 AND 253402300799
 OR armed>=pg_catalog.to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,armed)
 OR p_reused IS NULL THEN RETURN false; END IF;
 SELECT * INTO receipt FROM qwiz_release.native_classroom_launch b
 WHERE b.lease=p_claim AND b.owner_id=p_sub AND b.pending_sid=p_sid AND b.pending_xid=pg_catalog.pg_current_xact_id()
 AND b.room_id IS NULL FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM qwiz_release.first_group)
 OR EXISTS(SELECT FROM qwiz_release.classroom_group)
 OR EXISTS(SELECT FROM qwiz_release.native_classroom_launch WHERE room_id=p_room) THEN RETURN false; END IF;
 SELECT r.code,qwiz_release.classroom_timeline(b.timeline,true),
  pg_catalog.jsonb_array_length(q.questions),r.setup_issues INTO rcode,mixed,points,issues
 FROM public.org_next_rooms r
 JOIN public.qwiz_fixture_host_acl a ON a.user_id=r.owner_id
 JOIN public.qwiz_room_builds b ON b.room_id=r.id AND b.build_id=receipt.build_id
 JOIN public.qwiz_builds source ON (source.id,source.owner_id)=(b.build_id,r.owner_id)
 JOIN public.org_next_quizzes q ON (q.id,q.owner_id)=(r.quiz_id,r.owner_id)
 JOIN public.qwiz_fixture_prepared_rooms n ON n.room_id=r.id
 JOIN public.qwiz_fixture_event_rooms e ON e.room_id=r.id
 JOIN public.qwiz_lobby_config c ON c.room_id=r.id
 WHERE r.id=p_room AND r.owner_id=p_sub AND r.phase='lobby' AND r.team_mode='random'
 AND r.xmin=pg_catalog.pg_current_xact_id()::xid AND c.confirmed_at IS NULL
 AND (SELECT count(*) FROM public.org_next_teams WHERE room_id=r.id)=receipt.team_count
 AND (qwiz_release.classroom_timeline(b.timeline,false)
 OR (qwiz_release.classroom_timeline(b.timeline,true) AND n.has_editor_intro AND n.roulette_config IS NOT NULL AND n.captain_config IS NOT NULL))
 AND NOT EXISTS(SELECT FROM public.qwiz_fixture_compiled_builds f WHERE f.build_id=b.build_id)
 AND NOT EXISTS(SELECT FROM public.org_next_players WHERE room_id=r.id)
 AND NOT EXISTS(SELECT FROM auth.qwiz_preview_guests WHERE room_id=r.id)
 FOR UPDATE OF r FOR SHARE OF a,b,source,n,e,c;
 IF NOT FOUND OR points NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
 armed:=pg_catalog.clock_timestamp();
 IF armed>=pg_catalog.to_timestamp(p_exp::double precision)
 OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,armed) THEN RETURN false; END IF;
 -- SQL and the existing profile consume the same exact, server-issued epoch
 -- second. No invite or game deadline is taken from the browser.
 cutoff:=pg_catalog.date_trunc('second',armed)+interval '540 seconds';
 ends:=pg_catalog.date_trunc('second',armed)+interval '840 seconds';
 INSERT INTO qwiz_release.classroom_group(singleton,room_id,room_code,max_players,mixed_editor,enrolled_at,admit_until,expires_at)
 VALUES(true,p_room,rcode,100,mixed,armed,cutoff,ends);
 IF NOT qwiz_release.classroom_accepts(p_sub,p_room,rcode,100,extract(epoch from ends)::bigint)
 OR NOT qwiz_release.classroom_window_matches(p_room,extract(epoch from ends)::bigint,extract(epoch from cutoff)::bigint)
 THEN RAISE EXCEPTION 'prepared classroom did not attest'; END IF;
 IF receipt.repeat_source IS NOT NULL THEN
   -- Keep the names only; a new room never inherits score, players or answers.
   UPDATE public.org_next_teams n SET name=o.name FROM public.org_next_teams o
   WHERE n.room_id=p_room AND o.room_id=receipt.repeat_source AND o.position=n.position AND o.name IS DISTINCT FROM n.name;
 END IF;
 UPDATE qwiz_release.native_classroom_launch
 SET pending_xid=NULL,pending_sid=NULL,room_id=p_room,room_code=rcode,game_until=ends,
     armed_event_seq=(SELECT coalesce(max(e.seq),0) FROM public.qwiz_fixture_events e WHERE e.room_id=p_room),
     reply=pg_catalog.jsonb_build_object('code',rcode,'room_id',p_room,'total_questions',points,'issues',issues,'reused',p_reused)
 WHERE lease=p_claim;
 RETURN true;
END
$native_arm$;

-- Narrow permission to terminate one currently attested teacher-owned
-- classroom. Recheck the revision and the full game lease, not admissions.
CREATE FUNCTION qwiz_release.native_classroom_finish(p_sub uuid,p_sid uuid,p_exp bigint,
 p_room uuid,p_revision text,p_code text,p_cap integer,p_end bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $native_finish$
DECLARE room public.org_next_rooms%rowtype;
BEGIN
 IF session_user<>'qwiz_fixture_answer_runtime' OR p_exp IS NULL OR p_exp NOT BETWEEN 1 AND 253402300799
 OR pg_catalog.clock_timestamp()>=pg_catalog.to_timestamp(p_exp::double precision)
 OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,pg_catalog.clock_timestamp()) THEN RETURN false; END IF;
 SELECT r.* INTO room FROM public.org_next_rooms r
 JOIN qwiz_release.classroom_group g ON g.room_id=r.id
 JOIN qwiz_release.native_classroom_launch l ON (l.room_id,l.owner_id,l.game_until)=(g.room_id,r.owner_id,g.expires_at)
 WHERE (r.id,r.owner_id,r.code)=(p_room,p_sub,p_code)
 AND g.max_players=p_cap AND g.expires_at=pg_catalog.to_timestamp(p_end::double precision)
 AND g.expires_at>pg_catalog.clock_timestamp() AND r.phase IN ('countdown','question','result','intermission')
 AND qwiz_release.classroom_accepts(p_sub,p_room,p_code,p_cap,p_end)
 FOR UPDATE OF r FOR SHARE OF g,l;
 IF NOT FOUND OR public.qwiz_fixture_lane_revision(room) IS DISTINCT FROM p_revision THEN RETURN false; END IF;
 DELETE FROM public.qwiz_room_pauses WHERE room_id=room.id;
 RETURN public.qwiz_advance_room(room.id,'finish')='finished';
END
$native_finish$;
REVOKE ALL ON FUNCTION qwiz_release.native_classroom_finish(uuid,uuid,bigint,uuid,text,text,integer,bigint) FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.native_classroom_finish(uuid,uuid,bigint,uuid,text,text,integer,bigint) TO qwiz_fixture_answer_runtime;

-- Resolve the original browser Repeat ABI only from the teacher's own archived
-- scoped classroom. A different live room is never superseded by this action.
CREATE FUNCTION qwiz_release.native_repeat_begin(p_sub uuid,p_sid uuid,p_exp bigint,p_source uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $native_repeat$
DECLARE source public.org_next_rooms%rowtype; live public.org_next_rooms%rowtype;
        original qwiz_release.native_classroom_launch%rowtype; created qwiz_release.native_classroom_launch%rowtype;
        n integer; claimed jsonb;
BEGIN
 IF session_user<>'qwiz_fixture_answer_runtime' OR p_exp IS NULL OR p_exp NOT BETWEEN 1 AND 253402300799
 OR pg_catalog.clock_timestamp()>=pg_catalog.to_timestamp(p_exp::double precision)
 OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,pg_catalog.clock_timestamp()) THEN RETURN '{"error":"session"}'; END IF;
 IF NOT EXISTS(SELECT FROM public.qwiz_fixture_host_acl WHERE user_id=p_sub) THEN RETURN '{"error":"denied"}'; END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1) THEN RETURN '{"error":"conflict"}'; END IF;
 SELECT * INTO source FROM public.org_next_rooms WHERE (id,owner_id)=(p_source,p_sub) FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"error":"denied"}'; END IF;
 IF source.phase<>'finished' THEN RETURN '{"error":"conflict"}'; END IF;
 SELECT x.* INTO original FROM qwiz_release.native_classroom_launch x
 JOIN public.qwiz_room_builds b ON (b.room_id,b.build_id)=(x.room_id,x.build_id)
 WHERE (x.room_id,x.owner_id)=(p_source,p_sub);
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.qwiz_builds b WHERE (b.id,b.owner_id)=(original.build_id,p_sub))
 THEN RETURN '{"error":"denied"}'; END IF;
 SELECT count(*) INTO n FROM public.org_next_teams WHERE room_id=source.id;
 IF n NOT BETWEEN 1 AND 15 THEN RETURN '{"error":"conflict"}'; END IF;
 SELECT r.* INTO live FROM qwiz_release.classroom_group g JOIN public.org_next_rooms r ON r.id=g.room_id WHERE g.singleton FOR UPDATE OF r;
 IF FOUND AND live.phase<>'finished' THEN
   SELECT x.* INTO created FROM qwiz_release.native_classroom_launch x
   WHERE (x.room_id,x.owner_id,x.repeat_source)=(live.id,p_sub,p_source);
   IF NOT FOUND OR live.phase<>'lobby' OR live.question_index IS DISTINCT FROM -1 OR live.ends_at IS NOT NULL
      OR live.qwiz_question_generation IS NOT NULL OR live.cinema_mode IS NOT NULL
      OR NOT EXISTS(SELECT FROM public.qwiz_lobby_config c WHERE c.room_id=live.id AND c.confirmed_at IS NULL)
      OR created.armed_event_seq IS DISTINCT FROM (SELECT coalesce(max(e.seq),0) FROM public.qwiz_fixture_events e WHERE e.room_id=live.id)
      OR EXISTS(SELECT FROM public.qwiz_room_activity WHERE room_id=live.id)
      OR EXISTS(SELECT FROM public.qwiz_question_runs WHERE room_id=live.id)
      OR NOT EXISTS(SELECT FROM qwiz_release.classroom_group g
      WHERE g.room_id=live.id AND g.admit_until>pg_catalog.clock_timestamp())
      OR EXISTS(SELECT FROM public.org_next_players WHERE room_id=live.id)
      OR EXISTS(SELECT FROM public.org_next_answers WHERE room_id=live.id)
   THEN RETURN '{"error":"conflict"}'; END IF;
   RETURN pg_catalog.jsonb_build_object('replay',pg_catalog.jsonb_build_object(
      'room_id',live.id,'code',live.code,'phase','lobby','source_room',source.code,
      'total_questions',created.reply->'total_questions','teams',n,'players',0,'reused',true));
 END IF;
 IF EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RETURN '{"error":"conflict"}'; END IF;
 claimed:=qwiz_release.native_launch_begin(p_sub,p_sid,p_exp,original.build_id,source.title,n,true);
 IF NOT (claimed ? 'claim') THEN RETURN CASE WHEN claimed ? 'error' THEN claimed ELSE '{"error":"conflict"}'::jsonb END; END IF;
 UPDATE qwiz_release.native_classroom_launch SET repeat_source=p_source
 WHERE lease=(claimed->>'claim')::uuid AND pending_xid=pg_catalog.pg_current_xact_id() AND owner_id=p_sub;
 IF NOT FOUND THEN RAISE EXCEPTION 'incomplete native repeat claim'; END IF;
 RETURN claimed || pg_catalog.jsonb_build_object('build',original.build_id,'title',source.title,'teams',n,'source_room',source.code);
END
$native_repeat$;
REVOKE ALL ON FUNCTION qwiz_release.native_repeat_begin(uuid,uuid,bigint,uuid) FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.native_repeat_begin(uuid,uuid,bigint,uuid) TO qwiz_fixture_answer_runtime;

-- Atomically read the latest attested private lease. The supervisor uses the
-- existing authority role; no member query gets this descriptor.
CREATE FUNCTION qwiz_release.native_classroom_lease(p_owner uuid)
RETURNS TABLE(generation uuid,room_id uuid,room_code text,capacity integer,admit_until bigint,expires_at bigint,mixed_editor boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $native_lease$
 SELECT a.lease,g.room_id,g.room_code,g.max_players,extract(epoch from g.admit_until)::bigint,
        extract(epoch from g.expires_at)::bigint,g.mixed_editor
 FROM qwiz_release.native_classroom_launch a
 JOIN qwiz_release.classroom_group g ON (g.room_id,g.room_code,g.expires_at)=(a.room_id,a.room_code,a.game_until)
 WHERE session_user='qwiz_preview_authenticator' AND a.owner_id=p_owner AND g.admit_until IS NOT NULL
 AND qwiz_release.classroom_accepts(p_owner,g.room_id,g.room_code,g.max_players,extract(epoch from g.expires_at)::bigint)
 AND qwiz_release.classroom_window_matches(g.room_id,extract(epoch from g.expires_at)::bigint,extract(epoch from g.admit_until)::bigint)
$native_lease$;
REVOKE ALL ON FUNCTION qwiz_release.native_launch_begin(uuid,uuid,bigint,uuid,text,integer,boolean),
 qwiz_release.native_launch_arm(uuid,uuid,bigint,uuid,uuid,boolean),qwiz_release.native_classroom_lease(uuid)
 FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.native_launch_begin(uuid,uuid,bigint,uuid,text,integer,boolean),
 qwiz_release.native_launch_arm(uuid,uuid,bigint,uuid,uuid,boolean) TO qwiz_fixture_answer_runtime;
GRANT EXECUTE ON FUNCTION qwiz_release.native_classroom_lease(uuid) TO qwiz_preview_authenticator;
-- Bounded window of at most three questions/cards. No answer data is
-- included in guest/projector reads. The regular role read and this window
-- are consumed by the private host in one SQL statement/snapshot.
CREATE FUNCTION qwiz_release.native_host_window(p_code text,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $window$
 WITH source AS (
  SELECT q.questions,b.timeline,r.phase,r.question_index,a.card_position,a.kind AS activity_kind
  FROM public.org_next_rooms r
  JOIN public.org_next_quizzes q ON (q.id,q.owner_id)=(r.quiz_id,p_sub)
  JOIN public.qwiz_room_builds b ON b.room_id=r.id
  JOIN qwiz_release.native_classroom_launch l ON (l.room_id,l.build_id,l.owner_id)=(r.id,b.build_id,p_sub)
  LEFT JOIN public.qwiz_room_activity a ON a.room_id=r.id
  WHERE r.code=p_code AND r.owner_id=p_sub AND session_user='qwiz_fixture_answer_runtime'
  AND p_exp BETWEEN 1 AND 253402300799 AND pg_catalog.statement_timestamp()<pg_catalog.to_timestamp(p_exp::double precision)
  AND public.qwiz_fixture_answer_session_valid(p_sid,p_sub,pg_catalog.statement_timestamp())
  AND EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub)
 ), limits AS (SELECT *,pg_catalog.jsonb_array_length(questions) AS n,pg_catalog.jsonb_array_length(timeline) AS nc FROM source),
 qi AS (SELECT *,greatest(0,least(greatest(n-1,0),question_index)) AS idx FROM limits),
 ci AS (SELECT *,greatest(0,least(greatest(nc-1,0),CASE WHEN phase='intermission' AND card_position IS NOT NULL THEN card_position WHEN phase='finished' THEN nc-1 WHEN phase='lobby' THEN 0 ELSE coalesce((questions->idx->>'round_index')::int,0) END)) AS card FROM qi)
 SELECT pg_catalog.jsonb_build_object('total',n,'cards_total',nc,'index',idx,'card',card,'activity_kind',activity_kind,'phase',phase,
  'q',pg_catalog.jsonb_build_array(CASE WHEN idx>0 THEN questions->(idx-1) END,questions->idx,questions->(idx+1)),
  'c',pg_catalog.jsonb_build_array(CASE WHEN card>0 THEN timeline->(card-1) END,timeline->card,timeline->(card+1))) FROM ci
$window$;
REVOKE ALL ON FUNCTION qwiz_release.native_host_window(text,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.native_host_window(text,uuid,uuid,bigint) TO qwiz_fixture_answer_runtime;
CREATE FUNCTION qwiz_release.native_noise_attempt_scope(p_room uuid,p_attempt uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $noise_scope$
BEGIN
 IF session_user<>'qwiz_fixture_answer_runtime' OR pg_catalog.to_regclass('public.qwiz_noise_attempt') IS NULL
 THEN RETURN false; END IF;
 RETURN EXISTS(
 SELECT FROM public.qwiz_noise_attempt n JOIN public.qwiz_room_activity a
 ON (a.room_id,a.card_position)=(n.room_id,n.card_position)
 WHERE (n.room_id,n.id)=(p_room,p_attempt) AND a.kind='bonus'
 AND a.settings->>'arcade_mode'='noise' AND a.settings->>'_noise_attempt'=p_attempt::text);
END $noise_scope$;
REVOKE ALL ON FUNCTION qwiz_release.native_noise_attempt_scope(uuid,uuid) FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.native_noise_attempt_scope(uuid,uuid) TO qwiz_fixture_answer_runtime;
-- This is the original projector's bounded ready mutation only. A matching
-- room ticket, scope, index and published timestamp are all required; no host
-- identity or legacy control key is supplied or disclosed.
CREATE FUNCTION qwiz_release.native_projector_cinema_ready(p_room uuid,p_code text,p_cap integer,p_end bigint,p_ticket bytea,
 p_index integer,p_expected text,p_mode text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $native_cinema$
DECLARE r public.org_next_rooms%rowtype;
BEGIN
 IF session_user<>'qwiz_fixture_answer_runtime' OR p_cap<>100 OR p_end NOT BETWEEN 1 AND 253402300799
 OR pg_catalog.octet_length(p_ticket) IS DISTINCT FROM 32
 OR p_mode IS NULL OR p_mode NOT IN ('video','frame','skip')
 OR NOT EXISTS(SELECT FROM public.qwiz_fixture_event_tickets x WHERE x.room_id=p_room
   AND x.digest=pg_catalog.sha256(p_ticket) AND x.expires_at>pg_catalog.clock_timestamp()) THEN RETURN false; END IF;
 SELECT a.* INTO r FROM public.org_next_rooms a JOIN qwiz_release.classroom_group g ON g.room_id=a.id
 WHERE a.id=p_room AND a.code=p_code AND g.room_code=p_code AND g.max_players=p_cap
 AND g.expires_at=pg_catalog.to_timestamp(p_end::double precision) AND g.expires_at>pg_catalog.clock_timestamp()
 AND a.phase='question' AND a.cinema_mode IS NOT NULL AND a.question_index=p_index
 AND (pg_catalog.to_jsonb(a.cinema_wait_until)#>>'{}')=p_expected
 AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms n WHERE n.room_id=p_room)
 FOR UPDATE OF a FOR SHARE OF g;
 IF NOT FOUND OR pg_catalog.clock_timestamp()>=pg_catalog.to_timestamp(p_end::double precision)
 OR NOT EXISTS(SELECT FROM public.qwiz_fixture_event_tickets x WHERE x.room_id=p_room
   AND x.digest=pg_catalog.sha256(p_ticket) AND x.expires_at>pg_catalog.clock_timestamp() FOR SHARE) THEN RETURN false; END IF;
 RETURN public.qwiz_fixture_cinema_apply(p_room,p_mode);
END $native_cinema$;
REVOKE ALL ON FUNCTION qwiz_release.native_projector_cinema_ready(uuid,text,integer,bigint,bytea,integer,text,text) FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.native_projector_cinema_ready(uuid,text,integer,bigint,bytea,integer,text,text) TO qwiz_fixture_answer_runtime;
-- Stock editor geography RPCs only; reuse the persisted owner bank and
-- verified region registry. An empty bank remains empty, never fabricated.
CREATE FUNCTION qwiz_release.native_geo_editor(p_sub uuid,p_sid uuid,p_exp bigint,p_catalog boolean,p_search text,
 p_mode text,p_sort text,p_offset integer,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $native_geo_editor$
DECLARE result jsonb;
BEGIN
 IF session_user<>'qwiz_fixture_answer_runtime' OR p_exp IS NULL OR p_exp NOT BETWEEN 1 AND 253402300799
 OR pg_catalog.statement_timestamp()>=pg_catalog.to_timestamp(p_exp::double precision)
 OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,pg_catalog.statement_timestamp()) THEN RETURN '{"error":"session"}'; END IF;
 IF NOT EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub) THEN RETURN '{"error":"denied"}'; END IF;
 IF p_catalog THEN
   SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',id,'name',name,'capital',capital,
     'district',fd,'region_type',kind,'flag',flag,'neighbors',neighbors) ORDER BY name,id),'[]'::jsonb)
   INTO result FROM public.qwiz_geo_regions;
   RETURN result;
 END IF;
 IF p_catalog IS DISTINCT FROM false OR p_search IS NULL OR char_length(p_search)>90
 OR p_mode IS NULL OR p_mode NOT IN ('','capital','district','locate','identify','flag','silhouette','neighbour','detective')
 OR p_sort IS NULL OR p_sort NOT IN ('newest','oldest','difficulty')
 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
 THEN RETURN '{"error":"invalid"}'; END IF;
 WITH matching AS MATERIALIZED(
   SELECT q.id,q.topic_id,q.kind,q.prompt,q.options,q.solution,q.explanation,q.difficulty,q.tags,q.created_at
   FROM public.qwiz_bank q JOIN public.qwiz_topics t ON (t.id,t.owner_id)=(q.topic_id,q.owner_id)
   WHERE q.owner_id=p_sub AND t.name='География России' AND (p_mode='' OR q.solution->>'geo_mode'=p_mode)
   AND (p_search='' OR q.prompt ILIKE '%'||p_search||'%' OR q.explanation ILIKE '%'||p_search||'%')
 ), page AS (
   SELECT to_jsonb(m)-'created_at' AS value,m.* FROM matching m
   ORDER BY CASE WHEN p_sort='oldest' THEN m.created_at END ASC NULLS LAST,
     CASE WHEN p_sort='difficulty' THEN m.difficulty END DESC NULLS LAST,m.created_at DESC,m.id
   LIMIT p_limit OFFSET p_offset
 )
 SELECT pg_catalog.jsonb_build_object('total',(SELECT count(*) FROM matching),'items',coalesce(
   pg_catalog.jsonb_agg(value ORDER BY CASE WHEN p_sort='oldest' THEN created_at END ASC NULLS LAST,
     CASE WHEN p_sort='difficulty' THEN difficulty END DESC NULLS LAST,created_at DESC,id),'[]'::jsonb))
 INTO result FROM page;
 RETURN result;
END $native_geo_editor$;
REVOKE ALL ON FUNCTION qwiz_release.native_geo_editor(uuid,uuid,bigint,boolean,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator;
GRANT EXECUTE ON FUNCTION qwiz_release.native_geo_editor(uuid,uuid,bigint,boolean,text,text,text,integer,integer) TO qwiz_fixture_answer_runtime;
COMMIT;
