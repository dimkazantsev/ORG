-- Disposable, synthetic PostgreSQL component fixture.
-- NO production data, credentials, auth or realtime services.
-- Real qwiz_submit_answer is loaded from answer-critical-section.rollback.sql.
-- The surrounding phase writer and permission/penalty helpers below are test adapters.
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE TABLE public.org_next_quizzes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES auth.users(id),
 title text NOT NULL, questions jsonb NOT NULL
);
CREATE TABLE public.org_next_rooms(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), quiz_id uuid NOT NULL REFERENCES public.org_next_quizzes(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES auth.users(id), code text UNIQUE NOT NULL,title text NOT NULL,
 phase text NOT NULL DEFAULT 'lobby', question_index integer NOT NULL DEFAULT -1,
 ends_at timestamptz, cinema_mode text, cinema_wait_until timestamptz
);
CREATE TABLE public.org_next_teams(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 position integer NOT NULL,name text NOT NULL,score integer NOT NULL DEFAULT 0,
 UNIQUE(room_id,position)
);
CREATE TABLE public.org_next_players(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id),name text NOT NULL,team_id uuid REFERENCES public.org_next_teams(id) ON DELETE CASCADE,
 UNIQUE(room_id,user_id)
);
CREATE TABLE public.qwiz_player_device_access(
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 player_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id),PRIMARY KEY(room_id,player_id,user_id)
);
CREATE TABLE public.org_next_answers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 player_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,question_index integer NOT NULL,
 choice integer NOT NULL,correct boolean NOT NULL,points integer NOT NULL,
 UNIQUE(room_id,player_id,question_index)
);
CREATE TABLE public.qwiz_answer_details(
 answer_id uuid PRIMARY KEY REFERENCES public.org_next_answers(id) ON DELETE CASCADE,response jsonb NOT NULL
);
CREATE TABLE public.qwiz_room_pauses(room_id uuid PRIMARY KEY REFERENCES public.org_next_rooms(id) ON DELETE CASCADE);
CREATE FUNCTION public.qwiz_party_paused(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.qwiz_room_pauses WHERE room_id=$1)
$$;
CREATE FUNCTION public.qwiz_answer_eligible(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=$1 AND p.id=$2 AND p.team_id IS NOT NULL)
$$;
CREATE FUNCTION public.qwiz_penalty_for_question(uuid,uuid,integer) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULL::jsonb $$;
CREATE FUNCTION public.qwiz_normalize_answer(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(btrim($1)) $$;
-- Ordinary-question branch of the production everyone-done predicate; no mini-game adapters.
CREATE FUNCTION public.qwiz_stage_everyone_done(p_room uuid) RETURNS boolean
 LANGUAGE plpgsql STABLE SET search_path TO '' AS $$
DECLARE r public.org_next_rooms%rowtype;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF NOT FOUND OR public.qwiz_party_paused(p_room) OR r.phase<>'question' THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.org_next_answers ans WHERE ans.room_id=p_room AND ans.question_index=r.question_index) THEN RETURN false; END IF;
 IF EXISTS (
     SELECT 1 FROM public.org_next_players p
     WHERE p.room_id=p_room AND p.team_id IS NOT NULL
       AND NOT EXISTS(SELECT 1 FROM public.org_next_answers ans
         WHERE ans.room_id=p_room AND ans.question_index=r.question_index AND ans.player_id=p.id)
       AND public.qwiz_answer_eligible(p_room,p.id,r.question_index)
       AND NOT coalesce(r.ends_at IS NOT NULL AND
         (public.qwiz_penalty_for_question(p_room,p.team_id,r.question_index)->>'kind')='time_fog'
         AND clock_timestamp()>=r.ends_at-make_interval(secs=>((public.qwiz_penalty_for_question(p_room,p.team_id,r.question_index))->>'cut_seconds')::double precision),false)
   ) THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM public.org_next_players p
     WHERE p.room_id=p_room AND p.team_id IS NOT NULL
       AND public.qwiz_answer_eligible(p_room,p.id,r.question_index));
END $$;
CREATE FUNCTION public.qwiz_advance_room(p_room uuid,p_action text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r public.org_next_rooms%rowtype;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF r.phase='question' AND p_action='reveal' THEN
  UPDATE public.org_next_rooms SET phase='result',ends_at=clock_timestamp()+interval '8 seconds' WHERE id=p_room;
 END IF;
 RETURN 'result';
END $$;
CREATE FUNCTION public.qwiz_tick(p_code text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE r public.org_next_rooms%rowtype;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR r.phase<>'countdown' THEN RETURN false; END IF;
 UPDATE public.org_next_rooms SET phase='question',ends_at=clock_timestamp()+interval '120 seconds' WHERE id=r.id;
 RETURN true;
END $$;
INSERT INTO auth.users(id) SELECT gen_random_uuid() FROM generate_series(1,101);
