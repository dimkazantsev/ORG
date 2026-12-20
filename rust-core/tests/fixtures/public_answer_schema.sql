-- Disposable public-schema fixture, catalog captured 2026-12-18.
-- Only ordinary-answer paths are exercised. External foreign-key targets
-- are minimal identity stubs; ordinary triggers copied below; production policies not cloned.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'qwiz_geo_stand' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'fixture refused'; END IF;
END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE public.qwiz_student_accounts(id uuid PRIMARY KEY);
CREATE TABLE public.qwiz_bank(id uuid PRIMARY KEY);
CREATE TABLE public.qwiz_builds(id uuid PRIMARY KEY);
CREATE TABLE public.qwiz_roulette_rounds(room_id uuid,card_position integer,PRIMARY KEY(room_id,card_position));
CREATE TABLE public.qwiz_rust_public_answer_fixture(marker boolean PRIMARY KEY CHECK(marker));
-- Minimal Supabase Auth session contract from read-only catalog metadata.
-- Sign-out deletes rows, rather than writing a separate revocation column.
CREATE TABLE auth.sessions (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES auth.users(id),
 not_after timestamptz
);
ALTER TABLE auth.sessions ENABLE ROW LEVEL SECURITY;
INSERT INTO public.qwiz_rust_public_answer_fixture VALUES(true);
CREATE TABLE public.org_next_answers (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "room_id" uuid NOT NULL,
 "player_id" uuid NOT NULL,
 "question_index" integer NOT NULL,
 "choice" integer NOT NULL,
 "correct" boolean NOT NULL,
 "points" integer NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.org_next_players (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "room_id" uuid NOT NULL,
 "user_id" uuid NOT NULL,
 "name" text NOT NULL,
 "group_name" text DEFAULT ''::text NOT NULL,
 "team_id" uuid,
 "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
 "student_account_id" uuid,
 "entry_question" integer DEFAULT 0 NOT NULL,
 "room_avatar_ordinal" integer
);
CREATE TABLE public.org_next_quizzes (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "owner_id" uuid NOT NULL,
 "title" text NOT NULL,
 "questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.org_next_rooms (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "quiz_id" uuid NOT NULL,
 "owner_id" uuid NOT NULL,
 "code" text NOT NULL,
 "title" text NOT NULL,
 "phase" text DEFAULT 'lobby'::text NOT NULL,
 "question_index" integer DEFAULT '-1'::integer NOT NULL,
 "ends_at" timestamp with time zone,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "team_mode" text DEFAULT 'random'::text NOT NULL,
 "setup_issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
 "cinema_wait_until" timestamp with time zone,
 "cinema_mode" text,
 "cinema_frame_url" text,
 "qwiz_question_generation" uuid
);
CREATE TABLE public.org_next_teams (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "room_id" uuid NOT NULL,
 "position" integer NOT NULL,
 "name" text NOT NULL,
 "score" integer DEFAULT 0 NOT NULL
);
CREATE TABLE public.qwiz_answer_details (
 "answer_id" uuid NOT NULL,
 "response" jsonb NOT NULL
);
CREATE TABLE public.qwiz_arcade_runs (
 "room_id" uuid NOT NULL,
 "card_position" integer NOT NULL,
 "mode" text NOT NULL,
 "started_at" timestamp with time zone NOT NULL,
 "question_id" uuid,
 "answer_team" uuid,
 "answer_correct" boolean,
 "answered_at" timestamp with time zone,
 "awarded_at" timestamp with time zone,
 "winner_team" uuid,
 "blitz_attempts" integer DEFAULT 0 NOT NULL,
 "option_order" jsonb
);
CREATE TABLE public.qwiz_player_device_access (
 "room_id" uuid NOT NULL,
 "player_id" uuid NOT NULL,
 "user_id" uuid NOT NULL
);
CREATE TABLE public.qwiz_room_activity (
 "room_id" uuid NOT NULL,
 "card_position" integer NOT NULL,
 "title" text NOT NULL,
 "kind" text NOT NULL,
 "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
 "entered_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.qwiz_room_builds (
 "room_id" uuid NOT NULL,
 "build_id" uuid,
 "timeline" jsonb DEFAULT '[]'::jsonb NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.qwiz_room_pauses (
 "room_id" uuid NOT NULL,
 "paused_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
 "remaining_ms" bigint DEFAULT '-1'::integer NOT NULL
);
CREATE TABLE public.qwiz_roulette_picks (
 "room_id" uuid NOT NULL,
 "card_position" integer NOT NULL,
 "player_id" uuid NOT NULL,
 "slot" integer NOT NULL,
 "updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
 "skip_card" integer
);
CREATE TABLE public.qwiz_round_boosts (
 "room_id" uuid NOT NULL,
 "card_position" integer NOT NULL,
 "team_id" uuid NOT NULL,
 "choice" text NOT NULL,
 "round_index" integer NOT NULL,
 "applied_at" timestamp with time zone,
 "points_awarded" integer DEFAULT 0 NOT NULL,
 "first_question" integer,
 "penalty_seed" uuid DEFAULT gen_random_uuid() NOT NULL
);
ALTER TABLE public.org_next_answers ADD CONSTRAINT org_next_answers_choice_check CHECK (((choice >= 0) AND (choice <= 5)));
ALTER TABLE public.org_next_answers ADD CONSTRAINT org_next_answers_points_check CHECK (((points >= 0) AND (points <= 100)));
ALTER TABLE public.org_next_answers ADD CONSTRAINT org_next_answers_question_index_check CHECK ((question_index >= 0));
ALTER TABLE public.org_next_answers ADD CONSTRAINT org_next_answers_pkey PRIMARY KEY (id);
ALTER TABLE public.org_next_answers ADD CONSTRAINT org_next_answers_room_id_player_id_question_index_key UNIQUE (room_id, player_id, question_index);
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_entry_question_check CHECK ((entry_question >= 0));
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_name_check CHECK (((char_length(name) >= 2) AND (char_length(name) <= 100)));
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_room_avatar_ordinal_check CHECK (((room_avatar_ordinal IS NULL) OR (room_avatar_ordinal > 0)));
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_pkey PRIMARY KEY (id);
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_id_room_id_key UNIQUE (id, room_id);
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_room_id_user_id_key UNIQUE (room_id, user_id);
ALTER TABLE public.org_next_quizzes ADD CONSTRAINT org_next_quizzes_questions_check CHECK ((jsonb_typeof(questions) = 'array'::text));
ALTER TABLE public.org_next_quizzes ADD CONSTRAINT org_next_quizzes_title_check CHECK (((char_length(title) >= 2) AND (char_length(title) <= 140)));
ALTER TABLE public.org_next_quizzes ADD CONSTRAINT org_next_quizzes_pkey PRIMARY KEY (id);
ALTER TABLE public.org_next_rooms ADD CONSTRAINT org_next_rooms_code_check CHECK ((code ~ '^[A-Z0-9]{8}$'::text));
ALTER TABLE public.org_next_rooms ADD CONSTRAINT org_next_rooms_phase_check CHECK ((phase = ANY (ARRAY['lobby'::text, 'countdown'::text, 'question'::text, 'result'::text, 'intermission'::text, 'finished'::text])));
ALTER TABLE public.org_next_rooms ADD CONSTRAINT org_next_rooms_team_mode_check CHECK ((team_mode = ANY (ARRAY['random'::text, 'manual'::text, 'captain'::text])));
ALTER TABLE public.org_next_rooms ADD CONSTRAINT org_next_rooms_pkey PRIMARY KEY (id);
ALTER TABLE public.org_next_rooms ADD CONSTRAINT org_next_rooms_code_key UNIQUE (code);
ALTER TABLE public.org_next_teams ADD CONSTRAINT org_next_teams_position_check CHECK ((("position" >= 1) AND ("position" <= 15)));
ALTER TABLE public.org_next_teams ADD CONSTRAINT org_next_teams_score_check CHECK ((score >= 0));
ALTER TABLE public.org_next_teams ADD CONSTRAINT org_next_teams_pkey PRIMARY KEY (id);
ALTER TABLE public.org_next_teams ADD CONSTRAINT org_next_teams_id_room_id_key UNIQUE (id, room_id);
ALTER TABLE public.org_next_teams ADD CONSTRAINT org_next_teams_room_id_position_key UNIQUE (room_id, "position");
ALTER TABLE public.qwiz_answer_details ADD CONSTRAINT qwiz_answer_details_response_check CHECK ((jsonb_typeof(response) = 'object'::text));
ALTER TABLE public.qwiz_answer_details ADD CONSTRAINT qwiz_answer_details_pkey PRIMARY KEY (answer_id);
ALTER TABLE public.qwiz_arcade_runs ADD CONSTRAINT qwiz_arcade_runs_blitz_attempts_check CHECK (((blitz_attempts >= 0) AND (blitz_attempts <= 15)));
ALTER TABLE public.qwiz_arcade_runs ADD CONSTRAINT qwiz_arcade_runs_mode_check CHECK ((mode = ANY (ARRAY['rocket'::text, 'blitz'::text, 'tug'::text, 'captain'::text, 'sequence_memory'::text])));
ALTER TABLE public.qwiz_arcade_runs ADD CONSTRAINT qwiz_arcade_runs_pkey PRIMARY KEY (room_id, card_position);
ALTER TABLE public.qwiz_player_device_access ADD CONSTRAINT qwiz_player_device_access_pkey PRIMARY KEY (room_id, user_id);
ALTER TABLE public.qwiz_room_activity ADD CONSTRAINT qwiz_room_activity_pkey PRIMARY KEY (room_id);
ALTER TABLE public.qwiz_room_builds ADD CONSTRAINT qwiz_room_builds_timeline_check CHECK ((jsonb_typeof(timeline) = 'array'::text));
ALTER TABLE public.qwiz_room_builds ADD CONSTRAINT qwiz_room_builds_pkey PRIMARY KEY (room_id);
ALTER TABLE public.qwiz_room_pauses ADD CONSTRAINT qwiz_room_pauses_pkey PRIMARY KEY (room_id);
ALTER TABLE public.qwiz_roulette_picks ADD CONSTRAINT qwiz_roulette_picks_slot_check CHECK (((slot >= 1) AND (slot <= 8)));
ALTER TABLE public.qwiz_roulette_picks ADD CONSTRAINT qwiz_roulette_picks_pkey PRIMARY KEY (room_id, card_position, player_id);
ALTER TABLE public.qwiz_round_boosts ADD CONSTRAINT qwiz_round_boosts_choice_check CHECK ((choice = ANY (ARRAY['headstart'::text, 'teamwork'::text, 'momentum'::text, 'fog'::text, 'storm'::text, 'drain'::text, 'time_fog'::text, 'blind_zone'::text, 'resource_intercept'::text])));
ALTER TABLE public.qwiz_round_boosts ADD CONSTRAINT qwiz_round_boosts_pkey PRIMARY KEY (room_id, card_position, team_id);
ALTER TABLE public.org_next_answers ADD CONSTRAINT org_next_answers_player_id_room_id_fkey FOREIGN KEY (player_id, room_id) REFERENCES public.org_next_players(id, room_id);
ALTER TABLE public.org_next_answers ADD CONSTRAINT org_next_answers_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_student_account_id_fkey FOREIGN KEY (student_account_id) REFERENCES public.qwiz_student_accounts(id);
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_team_id_room_id_fkey FOREIGN KEY (team_id, room_id) REFERENCES public.org_next_teams(id, room_id);
ALTER TABLE public.org_next_players ADD CONSTRAINT org_next_players_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.org_next_quizzes ADD CONSTRAINT org_next_quizzes_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id);
ALTER TABLE public.org_next_rooms ADD CONSTRAINT org_next_rooms_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id);
ALTER TABLE public.org_next_rooms ADD CONSTRAINT org_next_rooms_quiz_id_fkey FOREIGN KEY (quiz_id) REFERENCES public.org_next_quizzes(id);
ALTER TABLE public.org_next_teams ADD CONSTRAINT org_next_teams_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_answer_details ADD CONSTRAINT qwiz_answer_details_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.org_next_answers(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_arcade_runs ADD CONSTRAINT qwiz_arcade_runs_answer_team_fkey FOREIGN KEY (answer_team) REFERENCES public.org_next_teams(id) ON DELETE SET NULL;
ALTER TABLE public.qwiz_arcade_runs ADD CONSTRAINT qwiz_arcade_runs_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.qwiz_bank(id) ON DELETE SET NULL;
ALTER TABLE public.qwiz_arcade_runs ADD CONSTRAINT qwiz_arcade_runs_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_arcade_runs ADD CONSTRAINT qwiz_arcade_runs_winner_team_fkey FOREIGN KEY (winner_team) REFERENCES public.org_next_teams(id) ON DELETE SET NULL;
ALTER TABLE public.qwiz_player_device_access ADD CONSTRAINT qwiz_player_device_access_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.org_next_players(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_player_device_access ADD CONSTRAINT qwiz_player_device_access_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_player_device_access ADD CONSTRAINT qwiz_player_device_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_room_activity ADD CONSTRAINT qwiz_room_activity_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_room_builds ADD CONSTRAINT qwiz_room_builds_build_id_fkey FOREIGN KEY (build_id) REFERENCES public.qwiz_builds(id) ON DELETE SET NULL;
ALTER TABLE public.qwiz_room_builds ADD CONSTRAINT qwiz_room_builds_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_room_pauses ADD CONSTRAINT qwiz_room_pauses_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_roulette_picks ADD CONSTRAINT qwiz_roulette_picks_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.org_next_players(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_roulette_picks ADD CONSTRAINT qwiz_roulette_picks_room_id_card_position_fkey FOREIGN KEY (room_id, card_position) REFERENCES public.qwiz_roulette_rounds(room_id, card_position) ON DELETE CASCADE;
ALTER TABLE public.qwiz_round_boosts ADD CONSTRAINT qwiz_round_boosts_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_round_boosts ADD CONSTRAINT qwiz_round_boosts_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.org_next_teams(id) ON DELETE CASCADE;
CREATE INDEX org_next_players_room_team_idx ON public.org_next_players(room_id,team_id);
CREATE INDEX org_next_answers_room_question_idx ON public.org_next_answers(room_id,question_index);
CREATE INDEX qwiz_player_device_player_idx ON public.qwiz_player_device_access(player_id);
CREATE INDEX fixture_players_cap_idx ON public.org_next_players(room_id,joined_at,id);
ALTER TABLE public.org_next_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_next_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_next_quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_next_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_next_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_answer_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_arcade_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_player_device_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_room_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_room_builds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_room_pauses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_roulette_picks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_round_boosts ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.qwiz_normalize_answer(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select regexp_replace(lower(btrim(coalesce(p_text,''))),'\s+',' ','g')
$function$;
CREATE OR REPLACE FUNCTION public.qwiz_party_paused(p_room uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.qwiz_room_pauses where room_id=p_room);
$function$;
CREATE OR REPLACE FUNCTION public.qwiz_roulette_skipped(p_room uuid, p_player uuid, p_card integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.qwiz_roulette_picks x
  WHERE x.room_id=p_room AND x.player_id=p_player AND x.skip_card=p_card)
$function$;
CREATE OR REPLACE FUNCTION public.qwiz_answer_eligible(p_room uuid, p_player uuid, p_index integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare settings jsonb; c_teams int;c_players int;v_pos int;v_round int; v_player public.org_next_players%rowtype;
begin
 select * into v_player from public.org_next_players p where p.id=p_player and p.room_id=p_room and p.team_id is not null and p.entry_question<=greatest(p_index,0);
 if not found then return false;end if;
 if p_index<0 then return true;end if;
 select (q.questions->p_index->>'round_index')::integer,rb.timeline->coalesce((q.questions->p_index->>'round_index')::int,0)->'settings'
 into v_round,settings
 from public.org_next_rooms r join public.org_next_quizzes q on q.id=r.quiz_id
 left join public.qwiz_room_builds rb on rb.room_id=r.id where r.id=p_room;
 if public.qwiz_roulette_skipped(p_room,p_player,v_round) then return false;end if;
 if settings is null then return true;end if;
 c_teams:=nullif(settings->>'team_cap','')::int;
 c_players:=nullif(settings->>'player_cap','')::int;
 if c_teams is not null then
  select t.position into v_pos from public.org_next_teams t where t.id=v_player.team_id and t.room_id=p_room;
  if v_pos>c_teams then return false;end if;
 end if;
 if c_players is not null then
  select count(*) into v_pos from public.org_next_players a
  where a.room_id=p_room and
   (a.joined_at,a.id)<=(v_player.joined_at,v_player.id);
  if v_pos>c_players then return false;end if;
 end if;
 return true;
end $function$;
CREATE OR REPLACE FUNCTION public.qwiz_penalty_for_question(p_room uuid, p_team uuid, p_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE qs jsonb; q jsonb; b record; n integer; elapsed integer; cut numeric; pair jsonb;
BEGIN
 IF p_team IS NULL OR p_index<0 THEN RETURN NULL; END IF;
 SELECT z.questions INTO qs FROM public.org_next_rooms r JOIN public.org_next_quizzes z ON z.id=r.quiz_id WHERE r.id=p_room;
 q:=qs->p_index;
 IF q IS NULL THEN RETURN NULL; END IF;
 FOR b IN SELECT * FROM public.qwiz_round_boosts WHERE room_id=p_room AND team_id=p_team
  AND choice IN ('time_fog','blind_zone') AND applied_at IS NOT NULL AND first_question<=p_index
  ORDER BY card_position DESC LOOP
  IF b.choice='blind_zone' THEN
   IF coalesce(q->>'kind','single') NOT IN ('single','boolean','flag','portrait','image','audio','video','map','poll','multi') OR jsonb_typeof(q->'options') IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
   n:=jsonb_array_length(q->'options'); IF n<2 THEN CONTINUE; END IF;
   SELECT count(*) INTO elapsed FROM generate_series(b.first_question,p_index) i
   WHERE coalesce(qs->i->>'kind','single') IN ('single','boolean','flag','portrait','image','audio','video','map','poll','multi')
    AND CASE WHEN jsonb_typeof(qs->i->'options')='array' THEN jsonb_array_length(qs->i->'options')>=2 ELSE false END;
   IF elapsed>3 THEN CONTINUE; END IF;
   SELECT jsonb_agg(idx ORDER BY idx) INTO pair FROM (SELECT i AS idx FROM generate_series(0,n-1) i
    ORDER BY md5(b.penalty_seed::text||':'||p_index||':'||i),i LIMIT 2) choices;
   RETURN jsonb_build_object('kind','blind_zone','allowed_indices',pair,'remaining',4-elapsed);
  ELSE
   elapsed:=p_index-b.first_question+1;
   IF elapsed>3 THEN CONTINUE; END IF;
   cut:=greatest(0,coalesce((q->>'duration')::numeric,30)-coalesce((q->'flag_memory'->>'seconds')::numeric,0))*0.25;
   RETURN jsonb_build_object('kind','time_fog','cut_seconds',cut,'remaining',4-elapsed);
  END IF;
 END LOOP;
 RETURN NULL;
END $function$;
CREATE OR REPLACE FUNCTION public.qwiz_stage_everyone_done(p_room uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype;
 a public.qwiz_room_activity%rowtype;
 ar public.qwiz_arcade_runs%rowtype;
 eligible int; answered int;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF NOT FOUND OR public.qwiz_party_paused(p_room) THEN RETURN false; END IF;
 IF r.phase='question' THEN
   -- The common case (nobody has answered yet) avoids 40 eligibility checks.
   IF NOT EXISTS(SELECT 1 FROM public.org_next_answers ans
      WHERE ans.room_id=p_room AND ans.question_index=r.question_index) THEN RETURN false; END IF;
   -- Most submissions are not the final answer. Find one outstanding
   -- eligible participant and stop, rather than counting the entire roster.
   IF EXISTS (
     WITH outstanding AS MATERIALIZED (
       SELECT p.id,p.team_id FROM public.org_next_players p
       WHERE p.room_id=p_room AND p.team_id IS NOT NULL
         AND NOT EXISTS(SELECT 1 FROM public.org_next_answers ans
           WHERE ans.room_id=p_room AND ans.question_index=r.question_index AND ans.player_id=p.id)
     )
     SELECT 1 FROM outstanding p
     WHERE public.qwiz_answer_eligible(p_room,p.id,r.question_index)
       AND NOT coalesce(r.ends_at IS NOT NULL AND
         (public.qwiz_penalty_for_question(p_room,p.team_id,r.question_index)->>'kind')='time_fog'
         AND clock_timestamp()>=r.ends_at-make_interval(secs=>((public.qwiz_penalty_for_question(p_room,p.team_id,r.question_index))->>'cut_seconds')::double precision),false)
   ) THEN RETURN false; END IF;
   -- Preserve the old requirement that at least one participant is eligible.
   RETURN EXISTS(SELECT 1 FROM public.org_next_players p
     WHERE p.room_id=p_room AND p.team_id IS NOT NULL
       AND public.qwiz_answer_eligible(p_room,p.id,r.question_index));
 END IF;
 IF r.phase<>'intermission' THEN RETURN false; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.kind IN ('card_intro','round_stats') THEN RETURN false; END IF;
 IF a.settings->>'arcade_mode'='russia_map' THEN
   SELECT count(*) INTO eligible FROM public.org_next_players p
    WHERE p.room_id=p_room AND public.qwiz_geo_player_eligible(p_room,p.id,a.card_position,a.entered_at,a.settings);
   IF eligible<1 THEN RETURN false; END IF;
   RETURN NOT EXISTS(SELECT 1 FROM public.org_next_players p
    WHERE p.room_id=p_room AND public.qwiz_geo_player_eligible(p_room,p.id,a.card_position,a.entered_at,a.settings)
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_geo_runs g
       WHERE g.room_id=p_room AND g.card_position=a.card_position
        AND g.player_id=p.id AND jsonb_array_length(g.tasks)>0
        AND g.current_index>=jsonb_array_length(g.tasks)));
 END IF;
 SELECT * INTO ar FROM public.qwiz_arcade_runs x
 WHERE x.room_id=p_room AND x.card_position=a.card_position;
 IF NOT FOUND THEN RETURN false; END IF;
 IF ar.awarded_at IS NOT NULL THEN RETURN true; END IF;
 IF ar.mode='sequence_memory' THEN
   SELECT count(*) INTO eligible FROM public.org_next_players p
    WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position);
   IF eligible<1 THEN RETURN false; END IF;
   RETURN NOT EXISTS(SELECT 1 FROM public.org_next_players p
    WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position)
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_secret_code_answers ans
       WHERE ans.room_id=p_room AND ans.card_position=a.card_position AND ans.player_id=p.id));
 ELSIF ar.mode IN ('captain','blitz','rocket') THEN
   SELECT count(*) INTO eligible FROM public.org_next_teams tm
    WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
     WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position));
   IF eligible<1 THEN RETURN false; END IF;
   IF ar.mode='captain' THEN
     RETURN NOT EXISTS(SELECT 1 FROM public.org_next_teams tm
      WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
       WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position))
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_memory_players m
       WHERE m.room_id=p_room AND m.card_position=a.card_position
        AND m.team_id=tm.id AND m.completed_at IS NOT NULL));
   ELSIF ar.mode='blitz' THEN
     RETURN NOT EXISTS(SELECT 1 FROM public.org_next_teams tm
      WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
       WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position))
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_consensus_decisions d
       WHERE d.room_id=p_room AND d.card_position=a.card_position AND d.team_id=tm.id));
   ELSE
     RETURN NOT EXISTS(SELECT 1 FROM public.org_next_teams tm
      WHERE tm.room_id=p_room AND EXISTS(SELECT 1 FROM public.org_next_players p
       WHERE p.room_id=p_room AND p.team_id=tm.id AND p.joined_at<=ar.started_at AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position))
      AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_runner_players rp
       WHERE rp.room_id=p_room AND rp.card_position=a.card_position
         AND rp.team_id=tm.id AND (rp.eliminated_at IS NOT NULL OR
          clock_timestamp()>ar.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(rp.cleared+1)+0.42))));
   END IF;
 END IF;
 RETURN false;
END $function$;
CREATE OR REPLACE FUNCTION public.qwiz_advance_room(p_room uuid, p_action text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype; q jsonb; v_active public.qwiz_room_activity%rowtype; v_questions jsonb; timeline jsonb;
 v_duration integer;v_next integer;v_prev_card integer;v_next_card jsonb;v_kind text;
 v_card_pos integer; v_stats_seconds integer; v_card jsonb;
begin
 select * into r from public.org_next_rooms where id=p_room for update;
 if not found then raise exception 'Комната не найдена';end if;
 if p_action='next' and r.phase='question' then p_action:='reveal';end if;
 select quiz.questions into v_questions from public.org_next_quizzes quiz where quiz.id=r.quiz_id;
 select rb.timeline into timeline from public.qwiz_room_builds rb where rb.room_id=p_room;
 if p_action='finish' then
  update public.org_next_rooms set phase='finished',ends_at=null where id=p_room;
  delete from public.qwiz_room_activity where room_id=p_room;
 elsif p_action='start' and r.phase='lobby' then
  IF public.qwiz_room_snapshot_issue(p_room) IS NOT NULL THEN
    RAISE EXCEPTION 'Невозможно начать старую комнату: %. Откройте исправленную сборку и создайте новую комнату.',
      public.qwiz_room_snapshot_issue(p_room);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.org_next_players participant WHERE participant.room_id=p_room) THEN
    RAISE EXCEPTION 'Для начала игры нужен хотя бы один подключённый участник. Пригласите игроков по QR-коду.';
  END IF;
  if timeline is not null and jsonb_array_length(timeline)>0 and (timeline->0->>'type'<>'round' or timeline->0->'settings'->>'arcade_mode'='russia_map') then
   v_next_card:=timeline->0;
   if v_next_card->'settings'->>'arcade_mode' in ('rocket','tug','captain','russia_map','sequence_memory') then
    insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
    values(p_room,0,v_next_card->>'title','card_intro',
       jsonb_build_object('queued_kind',v_next_card->>'type','queued_settings',v_next_card->'settings',
        'queued_icon',v_next_card->>'icon','lead_seconds',10))
    on conflict(room_id) do update set card_position=0,title=excluded.title,kind=excluded.kind,
       settings=excluded.settings,entered_at=clock_timestamp();
   else
   insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
    values(p_room,0,v_next_card->>'title',v_next_card->>'type',v_next_card->'settings')
    on conflict(room_id) do update set card_position=0,title=excluded.title,kind=excluded.kind,settings=excluded.settings,entered_at=now();
   end if;
   update public.org_next_rooms set phase='intermission',ends_at=null where id=p_room;
  else
   q:=v_questions->0;
   if timeline is not null then
    update public.org_next_rooms set phase='countdown',question_index=0,ends_at=now()+make_interval(secs=>greatest(1,least(5,coalesce((timeline->0->'settings'->>'lead_seconds')::int,5)))) where id=p_room;
   else
    v_duration:=greatest(10,least(120,coalesce((q->>'duration')::integer,30)));
    update public.org_next_rooms set phase='question',question_index=0,ends_at=now()+make_interval(secs=>v_duration) where id=p_room;
   end if;
  end if;
 elsif p_action='reveal' and r.phase='question' then
  q:=v_questions->r.question_index;
  update public.org_next_rooms set phase='result',
    ends_at=clock_timestamp()+make_interval(secs=>greatest(5,least(30,coalesce((q->>'answer_duration')::int,8))))
    where id=p_room;
 elsif p_action='next' and r.phase='intermission' then
  select a.* into v_active from public.qwiz_room_activity a where a.room_id=p_room for update;
  v_card_pos:=v_active.card_position;
  if v_card_pos is null or timeline is null then raise exception 'Переход не найден';end if;
  -- Moderator Next is an explicit override, including active arcade and ballots.
  if v_active.kind='card_intro' then
    update public.qwiz_room_activity
      set kind=v_active.settings->>'queued_kind',settings=v_active.settings->'queued_settings',
          entered_at=clock_timestamp()
      where room_id=p_room;
    return 'intermission';
  end if;
  v_card:=timeline->v_card_pos;
  if exists(select 1 from public.qwiz_room_activity x where x.room_id=p_room and x.kind<>'round_stats'
   and x.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory','russia_map')) then
     v_stats_seconds:=greatest(5,least(10,coalesce((v_card->'settings'->>'stats_seconds')::int,7)));
     update public.qwiz_room_activity set kind='round_stats',title='Итоги раунда',
       settings=jsonb_build_object('stats_seconds',v_stats_seconds,'round_card',v_card_pos),
       entered_at=clock_timestamp() where room_id=p_room;
     return 'intermission';
  end if;
  v_next_card:=timeline->(v_card_pos+1);
  if v_next_card is null or v_next_card->>'type'='finale' then
    update public.org_next_rooms set phase='finished',ends_at=null where id=p_room;
    delete from public.qwiz_room_activity where room_id=p_room;
  elsif (v_next_card->>'type'='round' and coalesce(v_next_card->'settings'->>'arcade_mode','')<>'russia_map') then
    v_next:=coalesce((v_next_card->>'first_question')::int,r.question_index+1);
    update public.org_next_rooms set phase='countdown',question_index=v_next,ends_at=now()+make_interval(secs=>greatest(1,least(5,coalesce((v_next_card->'settings'->>'lead_seconds')::int,5)))) where id=p_room;
    delete from public.qwiz_room_activity where room_id=p_room;
  else
    if v_next_card->'settings'->>'arcade_mode' in ('rocket','tug','captain','russia_map','sequence_memory') then
     insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
      values(p_room,v_card_pos+1,v_next_card->>'title','card_intro',
        jsonb_build_object('queued_kind',v_next_card->>'type','queued_settings',v_next_card->'settings',
          'queued_icon',v_next_card->>'icon','lead_seconds',10))
      on conflict(room_id) do update set card_position=excluded.card_position,title=excluded.title,kind=excluded.kind,
        settings=excluded.settings,entered_at=clock_timestamp();
    else
     insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
      values(p_room,v_card_pos+1,v_next_card->>'title',v_next_card->>'type',v_next_card->'settings')
      on conflict(room_id) do update set card_position=excluded.card_position,title=excluded.title,kind=excluded.kind,settings=excluded.settings,entered_at=now();
    end if;
    update public.org_next_rooms set phase='intermission',ends_at=null where id=p_room;
  end if;
 elsif p_action='next' and r.phase='result' then
  v_next:=r.question_index+1;
  if timeline is null then
    if v_next>=jsonb_array_length(v_questions) then
      update public.org_next_rooms set phase='finished',ends_at=null where id=p_room;
    else
      q:=v_questions->v_next;
      v_duration:=greatest(10,least(120,coalesce((q->>'duration')::integer,30)));
      update public.org_next_rooms set phase='question',question_index=v_next,ends_at=now()+make_interval(secs=>v_duration) where id=p_room;
    end if;
  else
    v_prev_card:=coalesce((v_questions->r.question_index->>'round_index')::int,0);
    if v_next<jsonb_array_length(v_questions) and
     coalesce((v_questions->v_next->>'round_index')::int,0)=v_prev_card then
      q:=v_questions->v_next;
      v_duration:=greatest(10,least(120,coalesce((q->>'duration')::integer,30)));
      update public.org_next_rooms set phase='question',question_index=v_next,ends_at=now()+make_interval(secs=>v_duration) where id=p_room;
    else
      v_card:=timeline->v_prev_card;
      v_stats_seconds:=greatest(5,least(10,coalesce((v_card->'settings'->>'stats_seconds')::int,7)));
      insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
       values(p_room,v_prev_card,'Итоги раунда','round_stats',
         jsonb_build_object('round_card',v_prev_card,'stats_seconds',v_stats_seconds))
      on conflict(room_id) do update set card_position=excluded.card_position,title=excluded.title,
       kind=excluded.kind,settings=excluded.settings,entered_at=clock_timestamp();
      update public.org_next_rooms set phase='intermission',ends_at=null where id=p_room;
      return 'intermission';
    end if;
  end if;
 else raise exception 'Недопустимое действие для текущего этапа';end if;
 return (select phase from public.org_next_rooms where id=p_room);
end $function$;
CREATE OR REPLACE FUNCTION public.qwiz_submit_answer(p_room uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room public.org_next_rooms%rowtype;v_player public.org_next_players%rowtype;
 q jsonb; sol jsonb; kind text; v_correct boolean:=false; v_points integer:=0; a_id uuid;
 v_index integer; v_idx jsonb; expected text[]; supplied text[]; v_ans text; target numeric; actual numeric;
 xp numeric; yp numeric; penalty jsonb;
begin
 if (select auth.uid()) is null then raise exception 'Необходим вход';end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or pg_column_size(p_payload)>4096
 then raise exception 'Некорректный формат ответа';end if;
 select * into v_room from public.org_next_rooms where id=p_room for update;
 if not found or v_room.phase<>'question' or ((v_room.ends_at IS NULL AND NOT coalesce(v_room.cinema_mode='waiting' AND v_room.cinema_wait_until>clock_timestamp(),false)) OR v_room.ends_at<=now() OR public.qwiz_party_paused(p_room)) then raise exception 'Время ответа завершено';end if;
 select * into v_player from public.org_next_players p
  where p.room_id=p_room and (p.user_id=(select auth.uid()) or exists(
   select 1 from public.qwiz_player_device_access d where d.room_id=p_room and d.player_id=p.id and d.user_id=(select auth.uid())))
 limit 1;
 if not found then raise exception 'Участник не найден';end if;
 IF p_payload ? 'expected_question_generation' OR p_payload ? 'expected_question_index' THEN
  IF jsonb_typeof(p_payload->'expected_question_generation') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_payload->'expected_question_index') IS DISTINCT FROM 'number'
  OR (p_payload->>'expected_question_generation') IS DISTINCT FROM v_room.qwiz_question_generation::text
  OR (p_payload->'expected_question_index') IS DISTINCT FROM to_jsonb(v_room.question_index) THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Вопрос был открыт заново. Ответ не засчитан.';
  END IF;
 END IF;
  if not public.qwiz_answer_eligible(p_room,v_player.id,v_room.question_index) then
  raise exception 'Этот раунд вам недоступен';end if;
 select questions->v_room.question_index into q from public.org_next_quizzes where id=v_room.quiz_id;
 if q->'flag_memory'->>'seconds' is not null and clock_timestamp()<v_room.ends_at-make_interval(secs=>(q->>'duration')::int-(q->'flag_memory'->>'seconds')::int) then raise exception 'Сначала запомните флаг. Ответ откроется после скрытия';end if;
 if q is null then raise exception 'Вопрос отсутствует';end if;
 penalty:=public.qwiz_penalty_for_question(p_room,v_player.team_id,v_room.question_index);
 IF penalty->>'kind'='time_fog' AND v_room.ends_at IS NOT NULL AND clock_timestamp()>=v_room.ends_at-make_interval(secs=>(penalty->>'cut_seconds')::double precision) THEN
  RAISE EXCEPTION 'Туман времени: время вашей команды истекло';
 END IF;
 kind:=coalesce(q->>'kind','single');
 sol:=coalesce(q->'solution',jsonb_build_object('correct',q->'correct'));
 if kind in ('single','boolean','flag','portrait','image','audio','video','map','poll') then
  if jsonb_typeof(p_payload->'index')<>'number' then raise exception 'Выберите вариант ответа';end if;
  v_index:=(p_payload->>'index')::int;
  if v_index not between 0 and jsonb_array_length(q->'options')-1 then raise exception 'Неверный вариант';end if;
  IF penalty->>'kind'='blind_zone' AND NOT (penalty->'allowed_indices' @> jsonb_build_array(v_index)) THEN RAISE EXCEPTION 'Слепая зона: вариант заморожен'; END IF;
  if kind<>'poll' then v_correct:=v_index=(q->>'correct')::int;end if;
 elsif kind='multi' then
  if jsonb_typeof(p_payload->'indices')<>'array' or jsonb_array_length(p_payload->'indices')>6
    or jsonb_array_length(p_payload->'indices')<1 then raise exception 'Выберите правильные варианты';end if;
  if exists(select 1 from jsonb_array_elements(p_payload->'indices') x
      where jsonb_typeof(x.value)<>'number' or (x.value#>>'{}')::integer not between 0 and jsonb_array_length(q->'options')-1)
   then raise exception 'Некорректные варианты';end if;
  IF penalty->>'kind'='blind_zone' AND NOT (penalty->'allowed_indices' @> (p_payload->'indices')) THEN RAISE EXCEPTION 'Слепая зона: вариант заморожен'; END IF;
  select array_agg((x.value#>>'{}')::text order by (x.value#>>'{}')::int) into supplied from
   (select distinct value from jsonb_array_elements(p_payload->'indices'))x;
  select array_agg((x.value#>>'{}')::text order by (x.value#>>'{}')::int) into expected from
   (select distinct value from jsonb_array_elements(sol->'correct_indices'))x;
  v_correct:=supplied=expected;
 elsif kind in ('order','sequence','match') then
  if jsonb_typeof(p_payload->'items')<>'array' or jsonb_array_length(p_payload->'items')<>jsonb_array_length(q->'options')
  then raise exception 'Заполните все позиции';end if;
  if kind='match' then
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into supplied from jsonb_array_elements(p_payload->'items') with ordinality x(value,ordinality);
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into expected from jsonb_array_elements(sol->'matches') with ordinality x(value,ordinality);
  else
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into supplied from jsonb_array_elements(p_payload->'items') with ordinality x(value,ordinality);
   select array_agg(public.qwiz_normalize_answer(x.value#>>'{}') order by x.ordinality)
    into expected from jsonb_array_elements(sol->'order') with ordinality x(value,ordinality);
  end if;

  IF jsonb_typeof(q->'flag_assembly')='object' AND kind IN ('order','sequence') THEN
    SELECT array_agg(lower(btrim(coalesce(q->'flag_assembly'->'colors'->>(x.value#>>'{}'),x.value#>>'{}'))) ORDER BY x.ordinality)
    INTO supplied FROM jsonb_array_elements(p_payload->'items') WITH ORDINALITY x(value,ordinality);
    SELECT array_agg(lower(btrim(coalesce(q->'flag_assembly'->'colors'->>(x.value#>>'{}'),x.value#>>'{}'))) ORDER BY x.ordinality)
    INTO expected FROM jsonb_array_elements(sol->'order') WITH ORDINALITY x(value,ordinality);
  END IF;
  v_correct:=coalesce(supplied=expected,false);
 elsif kind in ('text','riddle','puzzle','blitz','date') then

  v_ans:=public.qwiz_normalize_answer(left(p_payload->>'text',200));
  if v_ans='' then raise exception 'Введите ответ';end if;
  v_correct:=v_ans=public.qwiz_normalize_answer(sol->>'answer');
  if not v_correct and jsonb_typeof(sol->'alternatives')='array' then
   v_correct:=exists(select 1 from jsonb_array_elements_text(sol->'alternatives') x
    where public.qwiz_normalize_answer(x.value)=v_ans);
  end if;
 elsif kind in ('number','estimate') then
  if coalesce(p_payload->>'text','') !~ '^-?[0-9]+([.,][0-9]+)?$' then raise exception 'Введите число';end if;
  actual:=replace(p_payload->>'text',',','.')::numeric;
  target:=replace(sol->>'answer',',','.')::numeric;
  v_correct:=abs(actual-target)<=greatest(0,least(1000000,coalesce(nullif(sol->>'tolerance','')::numeric,0)));
 elsif kind='hotspot' then
  if jsonb_typeof(p_payload->'x')<>'number' or jsonb_typeof(p_payload->'y')<>'number' then raise exception 'Нажмите на изображение';end if;
  xp:=(p_payload->>'x')::numeric;yp:=(p_payload->>'y')::numeric;
  if xp not between 0 and 100 or yp not between 0 and 100 then raise exception 'Неверные координаты';end if;
  v_correct:=(xp-(sol->>'x')::numeric)^2+(yp-(sol->>'y')::numeric)^2 <= ((sol->>'radius')::numeric)^2;
 else raise exception 'Тип пока не поддерживает игровые ответы';end if;
 v_points:=case when v_correct then 10 else 0 end;
 insert into public.org_next_answers(room_id,player_id,question_index,choice,correct,points)
 values(p_room,v_player.id,v_room.question_index,
   case when kind in ('single','boolean','flag','portrait','image','audio','video','map','poll') then v_index else 0 end,
   v_correct,v_points)
 on conflict(room_id,player_id,question_index) do nothing returning id into a_id;
 if a_id is null then raise exception 'Ответ уже принят';end if;
 insert into public.qwiz_answer_details(answer_id,response) values(a_id,p_payload-'expected_question_generation'-'expected_question_index');
 if v_points>0 then update public.org_next_teams set score=score+v_points where id=v_player.team_id and room_id=p_room;end if;
 -- The room lock serializes final responses; scoring is committed before revealing.
 if v_room.ends_at IS NOT NULL AND public.qwiz_stage_everyone_done(p_room) then
   perform public.qwiz_advance_room(p_room,'reveal');
 end if;
 return jsonb_build_object('accepted',true);
end $function$;
-- Ordinary-answer/reveal side effects from the production catalog.
-- Realtime below is a transaction-local test sink, not the hosted service.
CREATE SCHEMA realtime;
CREATE TABLE public.qwiz_fixture_broadcasts(payload jsonb,event text,topic text,private boolean);
CREATE FUNCTION realtime.send(jsonb,text,text,boolean) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.qwiz_fixture_broadcasts VALUES($1,$2,$3,$4) $$;
CREATE TABLE public.qwiz_topics(id uuid PRIMARY KEY,name text);
ALTER TABLE public.qwiz_bank ADD COLUMN owner_id uuid, ADD COLUMN topic_id uuid,
 ADD COLUMN kind text, ADD COLUMN solution jsonb, ADD COLUMN options jsonb;
CREATE TABLE public.qwiz_arcade_achievements (
 "room_id" uuid NOT NULL,
 "card_position" integer NOT NULL,
 "team_id" uuid NOT NULL,
 "code" text NOT NULL,
 "title" text NOT NULL,
 "credits" integer NOT NULL,
 "awarded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE public.qwiz_arcade_wallets (
 "room_id" uuid NOT NULL,
 "team_id" uuid NOT NULL,
 "credits" integer DEFAULT 0 NOT NULL,
 "turbo" integer DEFAULT 0 NOT NULL,
 "grip" integer DEFAULT 0 NOT NULL,
 "navigator" integer DEFAULT 0 NOT NULL
);
CREATE TABLE public.qwiz_cinema_projector_keys (
 "room_id" uuid NOT NULL,
 "control_key" uuid DEFAULT gen_random_uuid() NOT NULL
);
CREATE TABLE public.qwiz_question_runs (
 "room_id" uuid NOT NULL,
 "question_index" integer NOT NULL,
 "started_at" timestamp with time zone NOT NULL,
 "deadline" timestamp with time zone NOT NULL,
 "closed_at" timestamp with time zone,
 "answer_deadline" timestamp with time zone,
 "duration" integer NOT NULL,
 "answer_duration" integer DEFAULT 10 NOT NULL
);
CREATE TABLE public.qwiz_run_members (
 "room_id" uuid NOT NULL,
 "question_index" integer NOT NULL,
 "player_id" uuid NOT NULL,
 "team_id" uuid
);
ALTER TABLE public.qwiz_arcade_achievements ADD CONSTRAINT qwiz_arcade_achievements_pkey PRIMARY KEY (room_id, card_position, team_id, code);
ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT qwiz_arcade_wallets_credits_check CHECK (((credits >= 0) AND (credits <= 1000)));
ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT qwiz_arcade_wallets_grip_check CHECK (((grip >= 0) AND (grip <= 1)));
ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT qwiz_arcade_wallets_navigator_check CHECK (((navigator >= 0) AND (navigator <= 1)));
ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT qwiz_arcade_wallets_pkey PRIMARY KEY (room_id, team_id);
ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT qwiz_arcade_wallets_turbo_check CHECK (((turbo >= 0) AND (turbo <= 1)));
ALTER TABLE public.qwiz_cinema_projector_keys ADD CONSTRAINT qwiz_cinema_projector_keys_pkey PRIMARY KEY (room_id);
ALTER TABLE public.qwiz_question_runs ADD CONSTRAINT qwiz_question_runs_answer_duration_check CHECK (((answer_duration >= 5) AND (answer_duration <= 30)));
ALTER TABLE public.qwiz_question_runs ADD CONSTRAINT qwiz_question_runs_duration_check CHECK (((duration >= 10) AND (duration <= 120)));
ALTER TABLE public.qwiz_question_runs ADD CONSTRAINT qwiz_question_runs_pkey PRIMARY KEY (room_id, question_index);
ALTER TABLE public.qwiz_question_runs ADD CONSTRAINT qwiz_question_runs_question_index_check CHECK ((question_index >= 0));
ALTER TABLE public.qwiz_run_members ADD CONSTRAINT qwiz_run_members_pkey PRIMARY KEY (room_id, question_index, player_id);
ALTER TABLE public.qwiz_arcade_achievements ADD CONSTRAINT qwiz_arcade_achievements_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_arcade_achievements ADD CONSTRAINT qwiz_arcade_achievements_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.org_next_teams(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT qwiz_arcade_wallets_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_arcade_wallets ADD CONSTRAINT qwiz_arcade_wallets_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.org_next_teams(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_cinema_projector_keys ADD CONSTRAINT qwiz_cinema_projector_keys_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_question_runs ADD CONSTRAINT qwiz_question_runs_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.org_next_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_run_members ADD CONSTRAINT qwiz_run_members_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.org_next_players(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_run_members ADD CONSTRAINT qwiz_run_members_room_id_question_index_fkey FOREIGN KEY (room_id, question_index) REFERENCES public.qwiz_question_runs(room_id, question_index) ON DELETE CASCADE;
ALTER TABLE public.qwiz_run_members ADD CONSTRAINT qwiz_run_members_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.org_next_teams(id) ON DELETE CASCADE;
ALTER TABLE public.qwiz_arcade_achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_arcade_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_cinema_projector_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_question_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qwiz_run_members ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.qwiz_arcade_award(p_room uuid, p_position integer, p_team uuid, p_code text, p_title text, p_credits integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_insert int;
begin
 if p_team is null or p_credits<1 or p_credits>40 then return;end if;
 insert into public.qwiz_arcade_achievements(room_id,card_position,team_id,code,title,credits)
 values(p_room,p_position,p_team,p_code,p_title,p_credits) on conflict do nothing;
 get diagnostics v_insert=row_count;
 if v_insert>0 then
   insert into public.qwiz_arcade_wallets(room_id,team_id,credits) values(p_room,p_team,p_credits)
   on conflict(room_id,team_id) do update set credits=least(1000,public.qwiz_arcade_wallets.credits+excluded.credits);
 end if;
end $function$;
CREATE OR REPLACE FUNCTION public.qwiz_cinema_frame(q jsonb, owner_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT coalesce(
  (SELECT b.solution->>'illustration_url'
   FROM public.qwiz_bank b JOIN public.qwiz_topics t ON t.id=b.topic_id
   WHERE b.owner_id=$2 AND t.name IN ('Кино и мультфильмы','Стоп-кадр: кино и мультфильмы')
    AND b.kind='video' AND b.solution->>'media_url'=coalesce(nullif(q->>'media_url',''),q#>>'{solution,media_url}')
    AND b.solution->>'illustration_url' ~ '^https://'
    AND b.solution->>'illustration_url' !~ '/(altai-shukshin-house|solaris-set)[.]jpg$'
   ORDER BY b.id LIMIT 1),
  (SELECT f FROM (VALUES (nullif(q->>'illustration_url',''),1),(nullif(q#>>'{solution,illustration_url}',''),2)) AS a(f,priority)
   WHERE f ~ '^https://' AND f !~ '/(altai-shukshin-house|solaris-set)[.]jpg$' ORDER BY priority LIMIT 1),
  (SELECT b.solution->>'illustration_url'
   FROM public.qwiz_bank b JOIN public.qwiz_topics t ON t.id=b.topic_id
   WHERE b.owner_id=$2 AND t.name IN ('Кино и мультфильмы','Стоп-кадр: кино и мультфильмы')
    AND b.kind='single' AND b.solution->>'cinema_media' IN ('still','frame')
    AND b.solution->>'illustration_url' ~ '^https://'
    AND CASE WHEN b.solution->>'correct' ~ '^[0-9]+$' THEN b.options->>((b.solution->>'correct')::int) END
        = CASE WHEN coalesce(q#>>'{solution,correct}',q->>'correct') ~ '^[0-9]+$'
            THEN q->'options'->>(coalesce(q#>>'{solution,correct}',q->>'correct')::int) END
   ORDER BY b.id LIMIT 1)
 )
$function$;
CREATE OR REPLACE FUNCTION public.qwiz_arcade_question_milestone()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_team uuid; v_distinct integer;
begin
 if new.correct is distinct from true then return new;end if;
 select p.team_id into v_team from public.org_next_players p where p.id=new.player_id and p.room_id=new.room_id;
 if v_team is null then return new;end if;
 -- Once all milestones are credited, avoid rescanning all historic answers.
 IF (SELECT count(*) FROM public.qwiz_arcade_achievements a
     WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team
       AND a.code IN ('knowledge_3','knowledge_7','knowledge_12'))=3 THEN RETURN NEW; END IF;
 select count(distinct a.question_index)::integer into v_distinct
 from public.org_next_answers a
 join public.org_next_players p on p.id=a.player_id and p.room_id=a.room_id
 where a.room_id=new.room_id and p.team_id=v_team and a.correct;
 if v_distinct>=3 AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_achievements a WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team AND a.code='knowledge_3') then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_3','Первые три верных вопроса',10);end if;
 if v_distinct>=7 AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_achievements a WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team AND a.code='knowledge_7') then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_7','Знатоки семи вопросов',15);end if;
 if v_distinct>=12 AND NOT EXISTS(SELECT 1 FROM public.qwiz_arcade_achievements a WHERE a.room_id=new.room_id AND a.card_position=-1 AND a.team_id=v_team AND a.code='knowledge_12') then perform public.qwiz_arcade_award(new.room_id,-1,v_team,'knowledge_12','Интеллектуальный марафон',20);end if;
 return new;
end $function$;
CREATE TRIGGER qwiz_arcade_knowledge_awards AFTER INSERT ON public.org_next_answers FOR EACH ROW WHEN ((new.correct IS TRUE)) EXECUTE FUNCTION public.qwiz_arcade_question_milestone();
CREATE OR REPLACE FUNCTION public.qwiz_assign_room_avatar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 -- The join RPC already takes this lock. Also take it for other insert paths so
 -- competing inserts in the same room read the previous allocation after commit.
 PERFORM r.id FROM public.org_next_rooms r WHERE r.id=NEW.room_id FOR NO KEY UPDATE;
 SELECT coalesce(max(p.room_avatar_ordinal),0)+1
 INTO NEW.room_avatar_ordinal FROM public.org_next_players p
 WHERE p.room_id=NEW.room_id AND p.room_avatar_ordinal IS NOT NULL;
 RETURN NEW;
END
$function$;
CREATE TRIGGER qwiz_assign_room_avatar_before_insert BEFORE INSERT ON public.org_next_players FOR EACH ROW EXECUTE FUNCTION public.qwiz_assign_room_avatar();
CREATE OR REPLACE FUNCTION public.qwiz_broadcast_player_join()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare code text; room_phase text; room_mode text;
begin
 select r.code,r.phase,r.team_mode into code,room_phase,room_mode from public.org_next_rooms r where r.id=new.room_id;
 if code is null then return new;end if;
 begin
 -- 1 means an unassigned lobby insert, not a captain or team mutation.
 -- Old clients ignore the payload value on the same legacy topic/event.
 perform realtime.send(jsonb_build_object('changed',case
   when room_phase='lobby' and room_mode='random' and new.team_id is null then '1'::jsonb
   else 'true'::jsonb end),'team','org-next-'||code,false);
 exception when others then null;
 end;
 return new;
end $function$;
CREATE TRIGGER qwiz_player_join_broadcast AFTER INSERT ON public.org_next_players FOR EACH ROW EXECUTE FUNCTION public.qwiz_broadcast_player_join();
CREATE OR REPLACE FUNCTION public.qwiz_cinema_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q jsonb;
BEGIN
 IF NEW.phase IS NOT DISTINCT FROM OLD.phase AND NEW.question_index IS NOT DISTINCT FROM OLD.question_index THEN RETURN NEW; END IF;
 NEW.cinema_wait_until:=NULL; NEW.cinema_mode:=NULL; NEW.cinema_frame_url:=NULL;
 IF NEW.phase='question' THEN
  NEW.qwiz_question_generation:=pg_catalog.gen_random_uuid();
  SELECT z.questions->NEW.question_index INTO q FROM public.org_next_quizzes z WHERE z.id=NEW.quiz_id;
  IF q->>'kind'='video' THEN
   NEW.cinema_wait_until:=clock_timestamp()+interval '35 seconds';
   NEW.cinema_mode:='waiting'; NEW.cinema_frame_url:=public.qwiz_cinema_frame(q,NEW.owner_id);
   NEW.ends_at:=NULL;
  END IF;
 END IF;
 RETURN NEW;
END $function$;
CREATE TRIGGER qwiz_cinema_entry BEFORE UPDATE OF phase, question_index ON public.org_next_rooms FOR EACH ROW EXECUTE FUNCTION public.qwiz_cinema_entry();
CREATE OR REPLACE FUNCTION public.qwiz_cinema_projector_key_create()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 INSERT INTO public.qwiz_cinema_projector_keys(room_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $function$;
CREATE TRIGGER qwiz_cinema_projector_key_create AFTER INSERT ON public.org_next_rooms FOR EACH ROW EXECUTE FUNCTION public.qwiz_cinema_projector_key_create();
CREATE OR REPLACE FUNCTION public.qwiz_record_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q jsonb; secs int; start_time timestamptz; finish_time timestamptz;
begin
 if new.phase in ('question','result') and (old.phase is distinct from new.phase or old.question_index<>new.question_index) then
  select x.questions->new.question_index into q from public.org_next_quizzes x where x.id=new.quiz_id;
  secs:=greatest(10,least(120,coalesce((q->>'duration')::int,30)));
  finish_time:=case when new.phase='question' then new.ends_at else old.ends_at end;

  IF (new.phase='question' AND new.cinema_mode IS NOT NULL)
     OR (new.phase='result' AND old.cinema_mode IS NOT NULL) THEN
   finish_time:=coalesce(finish_time,clock_timestamp()+make_interval(secs=>secs));
  END IF;
  start_time:=finish_time-make_interval(secs=>secs);
  insert into public.qwiz_question_runs(room_id,question_index,started_at,deadline,duration,answer_duration)
   values(new.id,new.question_index,start_time,finish_time,secs,greatest(5,least(30,coalesce((q->>'answer_duration')::int,10))))
   on conflict(room_id,question_index) do nothing;
  insert into public.qwiz_run_members(room_id,question_index,player_id,team_id)
   select new.id,new.question_index,p.id,p.team_id from public.org_next_players p
   where p.room_id=new.id and public.qwiz_answer_eligible(new.id,p.id,new.question_index)
   on conflict do nothing;
  if new.phase='result' then
   update public.qwiz_question_runs set closed_at=least(clock_timestamp(),deadline),answer_deadline=old.ends_at
    where room_id=new.id and question_index=new.question_index;
  end if;
 elsif new.phase='finished' and old.phase='question' then
  update public.qwiz_question_runs set closed_at=least(clock_timestamp(),deadline)
   where room_id=new.id and question_index=new.question_index;
 end if;
 return new;
end $function$;
CREATE TRIGGER qwiz_record_stage AFTER UPDATE ON public.org_next_rooms FOR EACH ROW EXECUTE FUNCTION public.qwiz_record_stage();
CREATE OR REPLACE FUNCTION public.qwiz_result_deadline()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare secs int;
begin
 if new.phase='result' and old.phase is distinct from new.phase and new.ends_at is null then
   select greatest(5,least(30,coalesce((q.questions->new.question_index->>'answer_duration')::int,10)))
   into secs from public.org_next_quizzes q where q.id=new.quiz_id;
   update public.org_next_rooms set ends_at=clock_timestamp()+make_interval(secs=>coalesce(secs,10)) where id=new.id;
 end if;
 return new;
end $function$;
CREATE TRIGGER qwiz_result_deadline_auto AFTER UPDATE OF phase ON public.org_next_rooms FOR EACH ROW EXECUTE FUNCTION public.qwiz_result_deadline();
CREATE OR REPLACE FUNCTION public.qwiz_broadcast_room_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 begin
 perform realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||new.code,false);
 exception when others then null;
 end;
 return new;
end $function$;
CREATE TRIGGER qwiz_room_change_broadcast AFTER UPDATE OF phase, question_index, ends_at ON public.org_next_rooms FOR EACH ROW WHEN (((old.phase IS DISTINCT FROM new.phase) OR (old.question_index IS DISTINCT FROM new.question_index) OR (old.ends_at IS DISTINCT FROM new.ends_at))) EXECUTE FUNCTION public.qwiz_broadcast_room_change();
CREATE OR REPLACE FUNCTION public.qwiz_apply_round_boost()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE current_round int;b public.qwiz_round_boosts%rowtype;members int;points int;prior int;winner uuid;
BEGIN
 IF new.phase<>'question' OR (old.phase='question' AND old.question_index=new.question_index) THEN RETURN new;END IF;
 SELECT coalesce((q.questions->new.question_index->>'round_index')::int,0)
 INTO current_round FROM public.org_next_quizzes q WHERE q.id=new.quiz_id;
 FOR b IN SELECT * FROM public.qwiz_round_boosts WHERE room_id=new.id AND round_index=current_round AND applied_at IS NULL FOR UPDATE LOOP
 SELECT count(*) INTO members FROM public.org_next_players WHERE team_id=b.team_id;
 SELECT score INTO prior FROM public.org_next_teams WHERE id=b.team_id FOR UPDATE;
 IF b.choice IN ('time_fog','blind_zone') THEN
  UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),first_question=new.question_index,points_awarded=0
  WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
  CONTINUE;
 END IF;
 IF b.choice='resource_intercept' THEN
  SELECT winner_team INTO winner FROM public.qwiz_arcade_runs WHERE room_id=new.id AND card_position=b.card_position;
  IF winner IS NOT NULL AND winner<>b.team_id AND EXISTS(SELECT 1 FROM public.org_next_teams WHERE id=winner AND room_id=new.id) THEN
   points:=least(10,greatest(0,coalesce(prior,0)/10));
   UPDATE public.org_next_teams SET score=score-points WHERE id=b.team_id AND room_id=new.id;
   UPDATE public.org_next_teams SET score=score+points WHERE id=winner AND room_id=new.id;
   UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),points_awarded=-points,first_question=new.question_index
   WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
  ELSE
   UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),points_awarded=0 WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
  END IF;
  CONTINUE;
 END IF;
 points:=CASE b.choice WHEN 'headstart' THEN 12 WHEN 'teamwork' THEN least(24,3*members)
 WHEN 'momentum' THEN least(30,greatest(5,round(coalesce(prior,0)*0.15)::int))
 WHEN 'fog' THEN -5 WHEN 'storm' THEN -8 WHEN 'drain' THEN -12 ELSE 0 END;
 UPDATE public.org_next_teams SET score=greatest(0,score+points) WHERE id=b.team_id AND room_id=new.id;
 UPDATE public.qwiz_round_boosts SET applied_at=clock_timestamp(),points_awarded=CASE WHEN points<0 THEN -least(-points,coalesce(prior,0)) ELSE points END
 WHERE room_id=b.room_id AND card_position=b.card_position AND team_id=b.team_id;
 END LOOP;
 RETURN new;
END $function$;
CREATE TRIGGER qwiz_round_boost_apply AFTER UPDATE OF phase, question_index ON public.org_next_rooms FOR EACH ROW EXECUTE FUNCTION public.qwiz_apply_round_boost();
CREATE OR REPLACE FUNCTION public.qwiz_stage_deadline()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q jsonb; secs int;
begin
 if new.phase='result' and old.phase='question' then
  select x.questions->new.question_index into q from public.org_next_quizzes x where x.id=new.quiz_id;
  secs:=greatest(5,least(30,coalesce((q->>'answer_duration')::int,10)));
  new.ends_at:=clock_timestamp()+make_interval(secs=>secs);
 end if;
 return new;
end $function$;
CREATE TRIGGER qwiz_stage_deadline BEFORE UPDATE ON public.org_next_rooms FOR EACH ROW EXECUTE FUNCTION public.qwiz_stage_deadline();
-- Disposable login used only by the HTTP binder, never by the direct oracle.
CREATE ROLE qwiz_fixture_answer_runtime LOGIN PASSWORD 'rust-answer-fixture-only'
 NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE FUNCTION public.qwiz_fixture_lock_answer_room(p_room uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $fixture$
 SELECT EXISTS(SELECT 1 FROM public.org_next_rooms r WHERE r.id=p_room FOR UPDATE OF r)
$fixture$;
CREATE FUNCTION public.qwiz_fixture_answer_session_valid(p_sid uuid,p_sub uuid,p_at timestamptz)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $fixture$
 SELECT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p_sid AND s.user_id=p_sub
   AND (s.not_after IS NULL OR s.not_after>p_at) FOR SHARE OF s)
$fixture$;
CREATE FUNCTION public.qwiz_fixture_finish_answer(p_room uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $fixture$
 SELECT CASE WHEN public.qwiz_stage_everyone_done(p_room) THEN public.qwiz_advance_room(p_room,'reveal') END
$fixture$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_submit_answer(uuid,jsonb) TO authenticated;
GRANT USAGE ON SCHEMA public TO qwiz_fixture_answer_runtime;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_lock_answer_room(uuid),
 public.qwiz_fixture_answer_session_valid(uuid,uuid,timestamptz), public.qwiz_fixture_finish_answer(uuid),
 public.qwiz_party_paused(uuid), public.qwiz_answer_eligible(uuid,uuid,integer),
 public.qwiz_penalty_for_question(uuid,uuid,integer), public.qwiz_normalize_answer(text)
 TO qwiz_fixture_answer_runtime;
GRANT SELECT(id,quiz_id,phase,question_index,ends_at,cinema_mode,cinema_wait_until,qwiz_question_generation)
 ON public.org_next_rooms TO qwiz_fixture_answer_runtime;
GRANT SELECT(id,questions) ON public.org_next_quizzes TO qwiz_fixture_answer_runtime;
GRANT SELECT(id,room_id,user_id,team_id) ON public.org_next_players TO qwiz_fixture_answer_runtime;
GRANT SELECT(room_id,player_id,user_id) ON public.qwiz_player_device_access TO qwiz_fixture_answer_runtime;
GRANT INSERT(room_id,player_id,question_index,choice,correct,points), SELECT(id,room_id,player_id,question_index)
 ON public.org_next_answers TO qwiz_fixture_answer_runtime;
GRANT INSERT(answer_id,response), SELECT(answer_id) ON public.qwiz_answer_details TO qwiz_fixture_answer_runtime;
GRANT SELECT(id,room_id,score), UPDATE(score) ON public.org_next_teams TO qwiz_fixture_answer_runtime;
CREATE POLICY qwiz_answer_runtime_read ON public.org_next_rooms FOR SELECT TO qwiz_fixture_answer_runtime USING (true);
CREATE POLICY qwiz_answer_runtime_read ON public.org_next_quizzes FOR SELECT TO qwiz_fixture_answer_runtime USING (true);
CREATE POLICY qwiz_answer_runtime_read ON public.org_next_players FOR SELECT TO qwiz_fixture_answer_runtime USING (true);
CREATE POLICY qwiz_answer_runtime_read ON public.qwiz_player_device_access FOR SELECT TO qwiz_fixture_answer_runtime USING (true);
CREATE POLICY qwiz_answer_runtime_read ON public.org_next_answers FOR SELECT TO qwiz_fixture_answer_runtime USING (true);
CREATE POLICY qwiz_answer_runtime_write ON public.org_next_answers FOR INSERT TO qwiz_fixture_answer_runtime WITH CHECK (true);
CREATE POLICY qwiz_answer_runtime_read ON public.qwiz_answer_details FOR SELECT TO qwiz_fixture_answer_runtime USING (true);
CREATE POLICY qwiz_answer_runtime_write ON public.qwiz_answer_details FOR INSERT TO qwiz_fixture_answer_runtime WITH CHECK (true);
CREATE POLICY qwiz_answer_runtime_read ON public.org_next_teams FOR SELECT TO qwiz_fixture_answer_runtime USING (true);
CREATE POLICY qwiz_answer_runtime_score ON public.org_next_teams FOR UPDATE TO qwiz_fixture_answer_runtime USING (true) WITH CHECK (true);
-- One IPC round trip for persistence. The commands remain distinct so
-- the receipt's AFTER INSERT trigger completes before details/score/reveal.
-- The caller (Rust) still owns validation, grading and transaction control.
CREATE FUNCTION public.qwiz_fixture_persist_answer(p_room uuid,p_player uuid,p_index int,
 p_choice int,p_correct bool,p_points int,p_payload jsonb,p_team uuid,p_can_reveal bool)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $persist$
DECLARE answer uuid; revealed text;
BEGIN
 INSERT INTO public.org_next_answers(room_id,player_id,question_index,choice,correct,points)
 VALUES(p_room,p_player,p_index,p_choice,p_correct,p_points)
 ON CONFLICT(room_id,player_id,question_index) DO NOTHING RETURNING id INTO answer;
 IF answer IS NULL THEN RETURN false; END IF;
 INSERT INTO public.qwiz_answer_details(answer_id,response)
 VALUES(answer,p_payload-'expected_question_generation'-'expected_question_index');
 IF p_points>0 THEN
   UPDATE public.org_next_teams SET score=score+p_points WHERE id=p_team AND room_id=p_room;
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing team for answer score'; END IF;
 END IF;
 IF p_can_reveal THEN
   revealed:=public.qwiz_fixture_finish_answer(p_room);
   IF revealed IS NOT NULL AND revealed<>'result' THEN RAISE EXCEPTION 'Unexpected answer reveal'; END IF;
 END IF;
 RETURN true;
END
$persist$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_persist_answer(uuid,uuid,int,int,bool,int,jsonb,uuid,bool) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_persist_answer(uuid,uuid,int,int,bool,int,jsonb,uuid,bool) TO qwiz_fixture_answer_runtime;


-- Separate commands inside VOLATILE preserve the fresh post-lock snapshot;
-- a single CTE containing the lock and read would not provide that property.
CREATE FUNCTION public.qwiz_fixture_answer_context(p_room uuid,p_sub uuid,p_payload jsonb,p_exp bigint,p_sid uuid,p_measure bool)
RETURNS TABLE(ctx_open bool,ctx_index int,ctx_question jsonb,ctx_player text,ctx_team text,
 ctx_eligible bool,ctx_current bool,ctx_flag_lock bool,ctx_fog bool,ctx_blind jsonb,
 ctx_size int,ctx_token_alive bool,ctx_can_reveal bool,ctx_session_ok bool,ctx_lock_us bigint)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $context$
DECLARE started timestamptz; elapsed_us bigint:=0;
BEGIN
 IF p_measure THEN started:=clock_timestamp(); END IF;
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN; END IF;
 IF p_measure THEN elapsed_us:=greatest(0,(extract(epoch FROM clock_timestamp()-started)*1000000)::bigint); END IF;
 RETURN QUERY
WITH r AS MATERIALIZED (
 SELECT r.id,r.phase,r.question_index,r.ends_at,r.cinema_mode,r.cinema_wait_until,
        r.qwiz_question_generation,q.questions->r.question_index AS question,
        clock_timestamp() AS at
 FROM public.org_next_rooms r JOIN public.org_next_quizzes q ON q.id=r.quiz_id
 WHERE r.id=p_room
), p AS MATERIALIZED (
 -- Two independent composite-key probes avoid scanning the room's roster.
 -- UNION deduplicates a link to the same player; two distinct matches still
 -- fail closed rather than choosing an arbitrary participant.
 SELECT p.id,p.team_id FROM public.org_next_players p
 WHERE p.room_id=p_room AND p.user_id=p_sub
 UNION
 SELECT p.id,p.team_id FROM public.qwiz_player_device_access d
 JOIN public.org_next_players p ON p.id=d.player_id AND p.room_id=d.room_id
 WHERE d.room_id=p_room AND d.user_id=p_sub
 LIMIT 2
), c AS MATERIALIZED (
 SELECT r.*,p.id AS player,p.team_id,
 public.qwiz_penalty_for_question(r.id,p.team_id,r.question_index) AS penalty
 FROM r LEFT JOIN p ON true
)
SELECT phase='question' AND NOT public.qwiz_party_paused(id)
 AND coalesce(ends_at>at,cinema_mode='waiting' AND cinema_wait_until>at,false),
 question_index,question,player::text,team_id::text,
 coalesce(public.qwiz_answer_eligible(id,player,question_index),false),
 CASE WHEN p_payload ? 'expected_question_generation' OR p_payload ? 'expected_question_index'
 THEN coalesce(jsonb_typeof(p_payload->'expected_question_generation')='string'
 AND (p_payload->>'expected_question_generation')=qwiz_question_generation::text
 AND (p_payload->'expected_question_index')=to_jsonb(question_index),false)
 ELSE true END,
 coalesce(question->'flag_memory'->>'seconds' IS NOT NULL AND
 at<ends_at-make_interval(secs=>(question->>'duration')::int-(question->'flag_memory'->>'seconds')::int),false),
 coalesce(penalty->>'kind'='time_fog' AND at>=ends_at-make_interval(secs=>(penalty->>'cut_seconds')::double precision),false),
 CASE WHEN penalty->>'kind'='blind_zone' THEN penalty->'allowed_indices' END,
 pg_column_size(p_payload), at<to_timestamp(p_exp::double precision),ends_at IS NOT NULL,
 CASE WHEN p_sid IS NULL THEN true
   ELSE public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at) END,
 elapsed_us
FROM c;
END
$context$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_answer_context(uuid,uuid,jsonb,bigint,uuid,bool) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_answer_context(uuid,uuid,jsonb,bigint,uuid,bool) TO qwiz_fixture_answer_runtime;

CREATE ROLE qwiz_fixture_answer_oracle LOGIN PASSWORD 'rust-oracle-fixture-only'
 NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE FUNCTION public.qwiz_fixture_legacy_answer(p_room uuid,p_payload jsonb,p_sid uuid,p_sub uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $oracle$
DECLARE now_at timestamptz := clock_timestamp();
BEGIN
 IF now_at>=to_timestamp(p_exp::double precision)
    OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,now_at) THEN
   RAISE SQLSTATE '28000' USING MESSAGE='Fixture session is invalid';
 END IF;
 PERFORM set_config('request.jwt.claim.sub',p_sub::text,true);
 RETURN public.qwiz_submit_answer(p_room,p_payload);
END
$oracle$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_legacy_answer(uuid,jsonb,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA public TO qwiz_fixture_answer_oracle;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_legacy_answer(uuid,jsonb,uuid,uuid,bigint) TO qwiz_fixture_answer_oracle;

-- A deliberately restricted public-schema fixture for the existing member and
-- projector read URLs. It is not the full production read RPC implementation.
CREATE TABLE public.qwiz_fixture_host_acl(user_id uuid PRIMARY KEY REFERENCES auth.users(id));
ALTER TABLE public.qwiz_fixture_host_acl ENABLE ROW LEVEL SECURITY;
-- In this restricted no-activity/no-geo lane the revision inputs match the
-- live checked-control contract, with no active card or geography step.
CREATE FUNCTION public.qwiz_fixture_lane_revision(r public.org_next_rooms)
RETURNS text LANGUAGE sql STABLE SET search_path TO '' AS $revision$
 SELECT md5(concat_ws('|',r.id::text,r.phase,coalesce(r.question_index::text,'-'),
   coalesce(extract(epoch from r.ends_at)::text,'-'),
   coalesce((SELECT extract(epoch from a.entered_at)::text FROM public.qwiz_room_activity a
     WHERE a.room_id=r.id AND r.phase='intermission' AND (a.kind IN ('round_stats','card_intro','duel','bonus') OR a.settings->>'arcade_mode'='russia_map')),'-'),'0',
   CASE WHEN public.qwiz_party_paused(r.id) THEN 'paused' ELSE 'running' END))
$revision$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_lane_revision(public.org_next_rooms) FROM PUBLIC,anon,authenticated;
-- The copied qwiz_cinema_entry trigger already rotates the generation on every opening.
CREATE FUNCTION public.qwiz_fixture_host_context(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $host_context$
DECLARE r public.org_next_rooms%rowtype; questions jsonb; at timestamptz; prepared boolean; round_stats boolean; captain_pending boolean; captain_intro boolean:=false; next_is_captain boolean:=false; captain_settled boolean:=false; tug_active boolean:=false; geo_intro boolean:=false; geo_active boolean:=false; next_is_geo boolean:=false; geo_pending boolean:=false; noise_active bool:=false; next_is_noise bool:=false; noise_pending bool:=false; roulette_pending bool:=false; editor_intro bool:=false; editor_starts bool:=false; roulette_active bool:=false; next_is_roulette bool:=false;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN
   RETURN jsonb_build_object('error','denied');
 END IF;
 at:=clock_timestamp();
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('error','session'); END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 IF r.owner_id IS DISTINCT FROM p_sub OR NOT EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub)
 THEN RETURN jsonb_build_object('error','denied'); END IF;
 SELECT z.captain_config IS NOT NULL,z.noise_config IS NOT NULL,z.roulette_config IS NOT NULL,
     z.has_editor_intro AND r.phase='lobby',r.phase='intermission' AND EXISTS(SELECT FROM public.qwiz_fixture_geo_cards g WHERE g.room_id=r.id)
   INTO captain_pending,noise_pending,roulette_pending,editor_starts,geo_pending
   FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id;
 prepared:=FOUND;
 round_stats:=false;
 IF prepared AND r.phase='intermission' THEN
   SELECT coalesce(bool_or(a.kind='round_stats'),false),coalesce(bool_or(a.kind='intro' AND a.card_position=0),false)
   INTO round_stats,editor_intro FROM public.qwiz_room_activity a WHERE a.room_id=r.id;
 END IF;
 IF captain_pending AND r.phase='intermission' THEN
   SELECT coalesce(a.kind='card_intro' AND a.settings->'queued_settings'->>'arcade_mode' IN ('captain','sequence_memory','tug')
     AND a.card_position=(p.captain_config->>'card')::int,false),
     a.kind='round_stats' AND a.card_position+1=(p.captain_config->>'card')::int,
     a.kind IN ('duel','bonus') AND EXISTS(SELECT FROM public.qwiz_fixture_captain_outcomes o
       WHERE (o.room_id,o.card_position)=(a.room_id,a.card_position)),
     a.kind='bonus' AND a.settings->>'arcade_mode'='tug' AND p.captain_config->>'mode'='tug'
       AND a.card_position=(p.captain_config->>'card')::int
   INTO captain_intro,next_is_captain,captain_settled,tug_active FROM public.qwiz_room_activity a
   JOIN public.qwiz_fixture_prepared_rooms p USING(room_id) WHERE a.room_id=r.id;
 END IF;
 IF geo_pending AND r.phase='intermission' THEN
   SELECT a.kind='card_intro' AND current_geo.card_position IS NOT NULL AND a.settings->'queued_settings'->>'arcade_mode'='russia_map',
      a.kind='round' AND current_geo.card_position IS NOT NULL AND a.settings->>'arcade_mode'='russia_map',
      a.kind='round_stats' AND next_geo.card_position IS NOT NULL INTO geo_intro,geo_active,next_is_geo
   FROM public.qwiz_room_activity a
   LEFT JOIN public.qwiz_fixture_geo_cards current_geo USING(room_id,card_position)
   LEFT JOIN public.qwiz_fixture_geo_cards next_geo ON (next_geo.room_id,next_geo.card_position)=(a.room_id,a.card_position+1)
   WHERE a.room_id=r.id;
 END IF;
 IF roulette_pending AND r.phase='intermission' THEN
   SELECT a.kind='bonus' AND a.settings->>'arcade_mode'='blitz' AND (z.roulette_config->>'card')::int=a.card_position,
    a.kind='round_stats' AND (z.roulette_config->>'card')::int=a.card_position+1 INTO roulette_active,next_is_roulette
    FROM public.qwiz_room_activity a JOIN public.qwiz_fixture_prepared_rooms z USING(room_id) WHERE a.room_id=r.id;
 END IF;
 IF noise_pending AND r.phase='intermission' THEN
   SELECT coalesce(a.kind='bonus' AND a.settings->>'arcade_mode'='noise' AND (z.noise_config->>'card')::int=a.card_position,false),
     coalesce(a.kind='round_stats' AND (z.noise_config->>'card')::int=a.card_position+1,false)
   INTO noise_active,next_is_noise FROM public.qwiz_room_activity a JOIN public.qwiz_fixture_prepared_rooms z USING(room_id) WHERE a.room_id=r.id;
 END IF;
 IF (r.phase NOT IN ('lobby','question','result') AND NOT (prepared AND r.phase='countdown') AND NOT editor_intro AND NOT coalesce(tug_active,false) AND NOT coalesce(roulette_active,false) AND NOT coalesce(noise_active,false) AND NOT round_stats AND NOT coalesce(captain_intro,false) AND NOT coalesce(captain_settled,false) AND NOT coalesce(geo_intro,false) AND NOT coalesce(geo_active,false)) OR (r.cinema_mode IS NOT NULL AND NOT prepared)
   OR (NOT prepared AND EXISTS(SELECT FROM public.qwiz_room_builds b WHERE b.room_id=r.id))
   OR (NOT round_stats AND NOT editor_intro AND NOT coalesce(tug_active,false) AND NOT coalesce(roulette_active,false) AND NOT coalesce(noise_active,false) AND NOT coalesce(captain_intro,false) AND NOT coalesce(captain_settled,false) AND NOT coalesce(geo_intro,false) AND NOT coalesce(geo_active,false) AND EXISTS(SELECT FROM public.qwiz_room_activity a WHERE a.room_id=r.id))
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 SELECT q.questions INTO questions FROM public.org_next_quizzes q WHERE q.id=r.quiz_id;
 RETURN jsonb_build_object('phase',r.phase,'revision',public.qwiz_fixture_lane_revision(r),
   'current',CASE WHEN r.question_index>=0 THEN questions->r.question_index END,
   'first',questions->0,'successor',questions->(r.question_index+1),
   'participants',(SELECT count(*) FROM public.org_next_players WHERE room_id=r.id AND team_id IS NOT NULL),
   'round_boundary',prepared AND (questions->(r.question_index+1) IS NULL OR
       coalesce(questions->r.question_index->>'round_index','0') <>
       coalesce(questions->(r.question_index+1)->>'round_index','0')),
   'lobby_ready',public.qwiz_fixture_lobby_ready(r.id,r.team_mode),'editor_starts',editor_starts,'editor_intro',editor_intro,'prepared_intro',prepared,'round_stats',round_stats,
   'geo_intro',coalesce(geo_intro,false),'geo_active',coalesce(geo_active,false),'next_is_geo',coalesce(next_is_geo,false),
   'secret_intro',coalesce(captain_intro AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id AND z.captain_config->>'mode'='sequence_memory'),false),
   'roulette_active',coalesce(roulette_active,false),'roulette_card',CASE WHEN roulette_active THEN (SELECT card_position FROM public.qwiz_room_activity WHERE room_id=r.id) END,'next_is_roulette',coalesce(next_is_roulette,false),
   'noise_active',coalesce(noise_active,false),'next_is_noise',coalesce(next_is_noise,false),
   'captain_pending',coalesce(captain_pending,false),'captain_intro',coalesce(captain_intro,false),
   'next_is_captain',coalesce(next_is_captain,false),'captain_settled',coalesce(captain_settled,false),
   'tug_active',coalesce(tug_active,false),
   'paused',public.qwiz_party_paused(r.id));
END
$host_context$;
-- Persist the bounded Rust start decision without invoking the legacy
-- room-snapshot gate, whose broader room-build dependencies are not admitted
-- by this plain fixture. The existing opening trigger creates the generation.
CREATE FUNCTION public.qwiz_fixture_host_start(p_room uuid,p_duration integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $host_start$
BEGIN
 IF p_duration NOT BETWEEN 10 AND 120 THEN RAISE EXCEPTION 'Invalid fixture start duration'; END IF;
 UPDATE public.org_next_rooms r
 SET phase='question',question_index=0,ends_at=clock_timestamp()+make_interval(secs=>p_duration)
 WHERE r.id=p_room AND r.phase='lobby'
   AND public.qwiz_fixture_lobby_ready(r.id,r.team_mode)
   AND NOT EXISTS(SELECT FROM public.qwiz_room_builds b WHERE b.room_id=r.id)
   AND EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=r.id AND p.team_id IS NOT NULL);
 IF NOT FOUND THEN RAISE EXCEPTION 'Fixture room is not ready'; END IF;
 RETURN 'question';
END
$host_start$;
CREATE FUNCTION public.qwiz_fixture_host_advance(p_room uuid,p_action text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $host_advance$
DECLARE r public.org_next_rooms%rowtype; remaining bigint; stats_seconds int; deadline timestamptz; a public.qwiz_room_activity%rowtype; cfg jsonb; stopped timestamptz; at timestamptz;
BEGIN
 IF p_action IN ('reveal','next','finish') THEN RETURN public.qwiz_advance_room(p_room,p_action); END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unsupported fixture transition'; END IF;
 IF r.phase='intermission' AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id) THEN
   SELECT x.* INTO a FROM public.qwiz_room_activity x WHERE x.room_id=r.id;
   IF a.kind='bonus' AND a.settings->>'arcade_mode'='blitz' THEN
     PERFORM public.qwiz_fixture_roulette_pause(r.id,a.card_position,p_action); RETURN 'intermission';
   END IF;
   IF a.kind='bonus' AND a.settings->>'arcade_mode'='noise' THEN
     at:=clock_timestamp();deadline:=public.qwiz_fixture_noise_deadline(r.id);
     IF deadline IS NULL THEN RAISE EXCEPTION 'Missing Noise deadline'; END IF;
     IF p_action='pause' THEN
       INSERT INTO public.qwiz_room_pauses(room_id,paused_at,remaining_ms) VALUES(r.id,at,
        greatest(0,floor(extract(epoch FROM deadline-at)*1000)::bigint)) ON CONFLICT DO NOTHING;
     ELSIF p_action='resume' THEN
       DELETE FROM public.qwiz_room_pauses WHERE room_id=r.id RETURNING paused_at INTO stopped;
       IF FOUND THEN UPDATE public.qwiz_room_activity SET entered_at=entered_at+(at-stopped) WHERE room_id=r.id; END IF;
     ELSE RAISE EXCEPTION 'Unsupported Noise control'; END IF;
     RETURN 'intermission';
   END IF;
   SELECT z.config INTO cfg FROM public.qwiz_fixture_geo_cards z
     WHERE (z.room_id,z.card_position)=(r.id,a.card_position);
   IF cfg IS NOT NULL AND (a.kind='card_intro' AND a.settings->'queued_settings'->>'arcade_mode'='russia_map'
       OR a.kind='round' AND a.settings->>'arcade_mode'='russia_map') THEN
     at:=clock_timestamp(); stats_seconds:=CASE WHEN a.kind='card_intro' THEN 10 ELSE (cfg->>'duration')::int END;
     IF p_action='pause' THEN
       INSERT INTO public.qwiz_room_pauses(room_id,paused_at,remaining_ms) VALUES(r.id,at,
          greatest(0,floor(extract(epoch FROM a.entered_at+make_interval(secs=>stats_seconds)-at)*1000)::bigint)) ON CONFLICT DO NOTHING;
     ELSIF p_action='resume' THEN
       DELETE FROM public.qwiz_room_pauses WHERE room_id=r.id RETURNING paused_at INTO stopped;
       IF FOUND THEN
         UPDATE public.qwiz_room_activity SET entered_at=entered_at+(at-stopped) WHERE room_id=r.id;
         IF a.kind='round' THEN UPDATE public.qwiz_geo_runs SET updated_at=updated_at+(at-stopped)
           WHERE room_id=r.id AND card_position=a.card_position AND current_index<jsonb_array_length(tasks); END IF;
       END IF;
     ELSE RAISE EXCEPTION 'Unsupported geo control'; END IF;
     RETURN 'intermission';
   END IF;
   SELECT CASE WHEN x.kind='intro' THEN 9 ELSE greatest(5,least(10,coalesce((x.settings->>'stats_seconds')::int,7))) END,x.entered_at
     INTO stats_seconds,deadline FROM public.qwiz_room_activity x
     WHERE x.room_id=r.id AND x.kind IN ('intro','round_stats');
   IF NOT FOUND THEN RAISE EXCEPTION 'Unsupported fixture intermission'; END IF;
   IF p_action='pause' THEN
     INSERT INTO public.qwiz_room_pauses(room_id,remaining_ms)
     VALUES(p_room,greatest(0,floor(extract(epoch FROM deadline+make_interval(secs=>stats_seconds)-clock_timestamp())*1000)::bigint))
     ON CONFLICT(room_id) DO NOTHING;
   ELSIF p_action='resume' THEN
     DELETE FROM public.qwiz_room_pauses WHERE room_id=p_room RETURNING remaining_ms INTO remaining;
     IF FOUND THEN UPDATE public.qwiz_room_activity
       SET entered_at=clock_timestamp()+make_interval(secs=>greatest(0.001,remaining/1000.0)-stats_seconds)
       WHERE room_id=p_room AND kind IN ('intro','round_stats');
     END IF;
   ELSE RAISE EXCEPTION 'Unsupported fixture transition'; END IF;
   RETURN 'intermission';
 END IF;
 IF r.phase NOT IN ('countdown','question','result') THEN RAISE EXCEPTION 'Unsupported fixture transition'; END IF;
 IF p_action='pause' THEN
   INSERT INTO public.qwiz_room_pauses(room_id,remaining_ms)
     VALUES(p_room,CASE WHEN r.ends_at IS NULL THEN -1
       ELSE greatest(0,floor(extract(epoch FROM r.ends_at-clock_timestamp())*1000)::bigint) END)
     ON CONFLICT(room_id) DO NOTHING;
   IF FOUND THEN UPDATE public.org_next_rooms SET ends_at=NULL WHERE id=p_room; END IF;
 ELSIF p_action='resume' THEN
   DELETE FROM public.qwiz_room_pauses WHERE room_id=p_room RETURNING remaining_ms INTO remaining;
   IF FOUND AND remaining>=0 THEN
     UPDATE public.org_next_rooms SET ends_at=clock_timestamp()+make_interval(secs=>greatest(0.001,remaining/1000.0))
       WHERE id=p_room;
   END IF;
 ELSE
   RAISE EXCEPTION 'Unsupported fixture transition';
 END IF;
 RETURN r.phase;
END
$host_advance$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_host_start(uuid,integer), public.qwiz_fixture_host_advance(uuid,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_host_context(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_host_start(uuid,integer), public.qwiz_fixture_host_advance(uuid,text) TO qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_role_lane(p_code text,p_projector bool,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $lane$
DECLARE r public.org_next_rooms%rowtype; q jsonb; candidate jsonb; me jsonb; host bool:=false;
 role_name text:='projector'; teams jsonb; size int; at timestamptz:=clock_timestamp();
 frozen bigint; deck jsonb; participants bigint; stats jsonb:='[]'; intro jsonb;
 prepared boolean; rounds jsonb; activity_row public.qwiz_room_activity%rowtype; show_seconds integer; stage_deadline timestamptz;
 finale_title text; noise_active bool:=false; roulette_active bool:=false; roulette_position int; roulette_target int; editor_source bool:=false;
BEGIN
 IF NOT p_projector AND (p_exp IS NULL OR at>=to_timestamp(p_exp::double precision)
    OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)) THEN
   RETURN jsonb_build_object('error','session');
 END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','denied'); END IF;
 IF NOT p_projector THEN
   host:=r.owner_id=p_sub AND EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub);
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'team_id',p.team_id)),'[]') INTO candidate FROM (
     SELECT p.id,p.team_id FROM public.org_next_players p WHERE p.room_id=r.id AND p.user_id=p_sub
     UNION SELECT p.id,p.team_id FROM public.qwiz_player_device_access d JOIN public.org_next_players p
       ON p.id=d.player_id AND p.room_id=d.room_id WHERE d.room_id=r.id AND d.user_id=p_sub
   ) p;
   IF jsonb_array_length(candidate)>1 OR (NOT host AND jsonb_array_length(candidate)<>1) THEN
     RETURN jsonb_build_object('error','denied');
   END IF;
   me:=candidate->0;
   role_name:=CASE WHEN host THEN 'host' ELSE 'player' END;
 END IF;
 SELECT questions INTO deck FROM public.org_next_quizzes WHERE id=r.quiz_id;
 SELECT (z.roulette_config->>'card')::int,(z.roulette_config->>'skip_card')::int,z.has_editor_intro INTO roulette_position,roulette_target,editor_source FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id;
 prepared:=FOUND;
 stage_deadline:=r.ends_at;
 size:=jsonb_array_length(deck);
 SELECT count(*) INTO participants FROM public.org_next_players WHERE room_id=r.id;
 IF r.phase IN ('question','result') THEN
   q:=deck->r.question_index;
   -- Cheap fixture boundary; Rust validates the kind, options and key
   -- before rendering a view or making a prepared transition.
   IF coalesce(q->>'kind','') NOT IN ('single','multi','text','number','order','sequence','match','boolean','poll','estimate','date','riddle','puzzle','blitz','image','portrait','map','audio','hotspot','video','flag') OR (r.cinema_mode IS NOT NULL AND NOT (prepared AND q->>'kind'='video'))
   THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 ELSIF r.phase='finished' THEN
   IF prepared THEN SELECT b.timeline->(jsonb_array_length(b.timeline)-1)->>'title' INTO finale_title
     FROM public.qwiz_room_builds b WHERE b.room_id=r.id; END IF;
   -- Aggregate only. The public finale never gets individual results.
   WITH recorded AS (
     SELECT a.question_index,count(*) AS answered,count(*) FILTER(WHERE a.correct) AS correct
     FROM public.org_next_answers a WHERE a.room_id=r.id GROUP BY a.question_index
   )
   SELECT coalesce(jsonb_agg(jsonb_build_object('index',v.position-1,'prompt',coalesce(v.question->>'text',''),
      'participants',participants,'answered',coalesce(a.answered,0),'correct',coalesce(a.correct,0),
      'incorrect',coalesce(a.answered,0)-coalesce(a.correct,0),'unanswered',greatest(0,participants-coalesce(a.answered,0)),
      'correct_rate',CASE WHEN participants>0 THEN round(100.0*coalesce(a.correct,0)/participants) END)
      ORDER BY v.position),'[]')
   INTO stats FROM jsonb_array_elements(deck) WITH ORDINALITY v(question,position)
   LEFT JOIN recorded a ON a.question_index=v.position-1 WHERE v.position<=r.question_index+1;
 ELSIF r.phase='countdown' THEN
   SELECT b.timeline->coalesce((deck->r.question_index->>'round_index')::int,0) INTO intro FROM public.qwiz_room_builds b
     JOIN public.qwiz_fixture_prepared_rooms z ON z.room_id=b.room_id WHERE b.room_id=r.id;
   IF intro IS NULL THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 ELSIF r.phase='intermission' AND prepared THEN
   SELECT * INTO activity_row FROM public.qwiz_room_activity x WHERE x.room_id=r.id;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','unsupported'); END IF;
   IF activity_row.kind='intro' AND activity_row.card_position=0 THEN
     show_seconds:=9;stage_deadline:=activity_row.entered_at+interval '9 seconds';
   ELSIF activity_row.kind='round_stats' THEN
     show_seconds:=greatest(5,least(10,coalesce((activity_row.settings->>'stats_seconds')::int,7)));
     stage_deadline:=activity_row.entered_at+make_interval(secs=>show_seconds);
     IF roulette_position=activity_row.card_position THEN
       rounds:=public.qwiz_fixture_roulette_results(r.id,activity_row.card_position,(me->>'id')::uuid,host);
     ELSIF EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id AND z.captain_config->>'mode'='tug'
       AND (z.captain_config->>'card')::int=activity_row.card_position) THEN
       rounds:=public.qwiz_fixture_tug_results(r.id,activity_row.card_position,(me->>'id')::uuid,host);
     ELSE rounds:=public.qwiz_fixture_ordinary_round_results(r.id,(me->>'id')::uuid,host,activity_row.card_position); END IF;
   ELSIF (activity_row.kind='card_intro' AND activity_row.settings->'queued_settings'->>'arcade_mode'='russia_map'
       OR activity_row.kind='round' AND activity_row.settings->>'arcade_mode'='russia_map') THEN
     SELECT CASE WHEN activity_row.kind='card_intro' THEN 10 ELSE (z.config->>'duration')::int END INTO show_seconds
       FROM public.qwiz_fixture_geo_cards z WHERE (z.room_id,z.card_position)=(r.id,activity_row.card_position);
     IF show_seconds IS NULL THEN RETURN jsonb_build_object('error','unsupported'); END IF;
     stage_deadline:=activity_row.entered_at+make_interval(secs=>show_seconds);
   ELSIF activity_row.kind='bonus' AND activity_row.settings->>'arcade_mode'='blitz' THEN
     SELECT CASE WHEN b.settled_at IS NULL THEN b.betting_ends_at ELSE b.result_ends_at END INTO stage_deadline
       FROM public.qwiz_roulette_rounds b WHERE (b.room_id,b.card_position)=(r.id,activity_row.card_position);
     IF stage_deadline IS NULL THEN RETURN jsonb_build_object('error','unsupported'); END IF;
     show_seconds:=ceil(extract(epoch FROM stage_deadline-activity_row.entered_at))::int;
     roulette_active:=true;
   ELSIF activity_row.kind='bonus' AND activity_row.settings->>'arcade_mode'='noise'
       AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id
           AND (z.noise_config->>'card')::int=activity_row.card_position) THEN
     stage_deadline:=public.qwiz_fixture_noise_deadline(r.id);
     IF stage_deadline IS NULL THEN RETURN jsonb_build_object('error','unsupported'); END IF;
     show_seconds:=ceil(extract(epoch FROM stage_deadline-activity_row.entered_at))::int;
     noise_active:=true;
   ELSIF EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id
       AND (z.captain_config->>'card')::int=activity_row.card_position) THEN
     IF activity_row.kind='card_intro' AND activity_row.settings->'queued_settings'->>'arcade_mode' IN ('captain','sequence_memory','tug') THEN
       show_seconds:=10;stage_deadline:=activity_row.entered_at+interval '10 seconds';
     ELSIF activity_row.kind IN ('duel','bonus') AND activity_row.settings->>'arcade_mode' IN ('captain','sequence_memory','tug') THEN
       SELECT (z.captain_config->>'duration_seconds')::int INTO show_seconds
       FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id;
     ELSE RETURN jsonb_build_object('error','unsupported'); END IF;
   ELSE RETURN jsonb_build_object('error','unsupported'); END IF;
 ELSIF r.phase<>'lobby' THEN RETURN jsonb_build_object('error','unsupported');
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'position',position,
      'score',CASE WHEN host OR r.phase IN ('result','finished','intermission') THEN score ELSE NULL END) ORDER BY position),'[]')
 INTO teams FROM public.org_next_teams WHERE room_id=r.id;
 SELECT remaining_ms INTO frozen FROM public.qwiz_room_pauses WHERE room_id=r.id;
 RETURN jsonb_build_object('role',role_name,'room_id',r.id,'code',r.code,'title',r.title,
   'phase',r.phase,'index',r.question_index,'total',size,'raw_question',q,'generation',r.qwiz_question_generation,
   'revision',CASE WHEN host THEN public.qwiz_fixture_lane_revision(r) ELSE NULL END,
   'server_now',at,'ends_at',CASE WHEN frozen>=0 THEN at+make_interval(secs=>frozen/1000.0) ELSE stage_deadline END,
   'cinema_wait_until',r.cinema_wait_until,'cinema_mode',r.cinema_mode,'cinema_frame_url',r.cinema_frame_url,
   'editor_intro_due',activity_row.kind='intro' AND activity_row.card_position=0 AND frozen IS NULL AND stage_deadline<=at,
   'intro_due',intro IS NOT NULL AND frozen IS NULL AND stage_deadline<=at,
   'prepared_due',prepared AND (r.phase IN ('question','result') OR rounds IS NOT NULL OR activity_row.settings->>'arcade_mode'='russia_map' OR activity_row.settings->'queued_settings'->>'arcade_mode'='russia_map') AND frozen IS NULL
      AND coalesce(stage_deadline,CASE WHEN r.cinema_mode='waiting' THEN r.cinema_wait_until END)<=at,
   'roulette_due',roulette_active AND frozen IS NULL AND stage_deadline<=at,'roulette_card',CASE WHEN roulette_active THEN activity_row.card_position END,
   'noise_due',noise_active AND frozen IS NULL AND stage_deadline<=at,
   'secret_intro',activity_row.kind='card_intro' AND activity_row.settings->'queued_settings'->>'arcade_mode'='sequence_memory',
   'captain_intro_due',activity_row.kind='card_intro' AND activity_row.settings->'queued_settings'->>'arcade_mode' IN ('captain','sequence_memory','tug')
     AND frozen IS NULL AND stage_deadline<=at,
   'captain_due',activity_row.kind IN ('duel','bonus') AND activity_row.settings->>'arcade_mode' IN ('captain','sequence_memory','tug')
     AND frozen IS NULL AND stage_deadline<=at AND EXISTS(SELECT FROM public.qwiz_arcade_runs b
       WHERE (b.room_id,b.card_position)=(r.id,activity_row.card_position) AND b.mode IN ('captain','sequence_memory','tug') AND b.awarded_at IS NULL),
   'captain_vote_due',activity_row.kind IN ('duel','bonus') AND activity_row.settings->>'arcade_mode' IN ('captain','sequence_memory','tug')
    AND frozen IS NULL AND stage_deadline<=at AND EXISTS(SELECT FROM public.qwiz_fixture_captain_outcomes o
     WHERE (o.room_id,o.card_position)=(r.id,activity_row.card_position) AND o.bonus_pending),
   'intro_question_duration',CASE WHEN intro IS NOT NULL THEN deck->r.question_index->'duration' END,
   'paused',frozen IS NOT NULL,'duration',CASE WHEN intro IS NOT NULL AND editor_source THEN greatest(1,least(5,coalesce((intro->'settings'->>'lead_seconds')::int,5))) WHEN intro IS NOT NULL THEN 5 WHEN show_seconds IS NOT NULL THEN show_seconds WHEN r.phase='result'
      THEN greatest(5,least(30,coalesce((q->>'answer_duration')::int,10)))
      ELSE coalesce((q->>'duration')::int,30) END,'teams',teams,'me',me,
   'roulette_skip',CASE WHEN roulette_target IS NOT NULL AND me IS NOT NULL AND NOT host AND
     CASE WHEN r.phase='intermission' THEN activity_row.card_position WHEN r.phase IN ('countdown','question','result')
          THEN (deck->r.question_index->>'round_index')::int END=roulette_target
     THEN public.qwiz_roulette_skipped(r.id,(me->>'id')::uuid,roulette_target) ELSE false END,
   'eligible',CASE WHEN me IS NULL THEN host
     ELSE public.qwiz_answer_eligible(r.id,(me->>'id')::uuid,r.question_index) END,
   'has_answer',EXISTS(SELECT FROM public.org_next_answers WHERE room_id=r.id
        AND question_index=r.question_index AND player_id=(me->>'id')::uuid),
   'answers_count',(SELECT count(*) FROM public.org_next_answers WHERE room_id=r.id AND question_index=r.question_index),
   'player_count',participants,'question_stats',stats,'round_results',rounds,
   'players',CASE WHEN host THEN (
     SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'group',p.group_name,'team_id',p.team_id)
       ORDER BY p.joined_at,p.id),'[]'::jsonb) FROM public.org_next_players p WHERE p.room_id=r.id) END,
   'team_lobby',public.qwiz_fixture_lobby_state(r.id,(me->>'id')::uuid,host),
   'activity',CASE WHEN intro IS NOT NULL THEN
     jsonb_build_object('type','round_intro','title',coalesce(intro->>'title','Раунд'),
       'icon',CASE WHEN p_projector THEN coalesce(intro->>'icon','round') ELSE intro->>'icon' END)
     || CASE WHEN p_projector THEN jsonb_build_object('settings',intro->'settings')
       ELSE jsonb_build_object('topic_name',nullif(deck->r.question_index->>'topic','')) END
     WHEN activity_row.kind IS NOT NULL THEN jsonb_build_object('type',activity_row.kind,'title',activity_row.title,'settings',activity_row.settings)
     WHEN r.phase='finished' THEN jsonb_build_object('type','finale','title',coalesce(finale_title,'Финал игры')) END);
END
$lane$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_role_lane(text,bool,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_role_lane(text,bool,uuid,uuid,bigint) TO qwiz_fixture_answer_runtime;

-- A single scoped read for the original participant result page. Unlike the
-- public projection this can see only the caller's own answer, not its payload.
CREATE FUNCTION public.qwiz_fixture_question_verdict(p_room uuid,p_index int,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $verdict$
DECLARE at timestamptz:=clock_timestamp(); ids uuid[]; result jsonb;
BEGIN
 IF p_exp IS NULL OR at>=to_timestamp(p_exp::double precision)
    OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('status','session'); END IF;
 SELECT array_agg(member.id) INTO ids FROM (
   SELECT p.id FROM public.org_next_players p WHERE p.room_id=p_room AND p.user_id=p_sub
   UNION SELECT p.id FROM public.qwiz_player_device_access d JOIN public.org_next_players p
     ON p.id=d.player_id AND p.room_id=d.room_id WHERE d.room_id=p_room AND d.user_id=p_sub
 ) member;
 IF coalesce(cardinality(ids),0)<>1 THEN RETURN jsonb_build_object('status','denied'); END IF;
 SELECT CASE
   WHEN p_index<0 OR p_index>=jsonb_array_length(q.questions) THEN jsonb_build_object('status','invalid')
   WHEN r.phase NOT IN ('result','finished') OR (r.phase='result' AND r.question_index<>p_index)
     THEN jsonb_build_object('status','closed')
   ELSE jsonb_build_object('status','open','correct',a.correct)
 END INTO result
 FROM public.org_next_rooms r JOIN public.org_next_quizzes q ON q.id=r.quiz_id
 LEFT JOIN public.org_next_answers a ON a.room_id=r.id AND a.player_id=ids[1] AND a.question_index=p_index
 WHERE r.id=p_room;
 RETURN coalesce(result,jsonb_build_object('status','denied'));
END
$verdict$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_question_verdict(uuid,int,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_question_verdict(uuid,int,uuid,uuid,bigint) TO qwiz_fixture_answer_runtime;

-- Prepared random room, lobby and plain-question phases only. Enrollment, selection and capacity stay under a
-- single room lock, the actual request still uses the original org_next_join.
-- Staged lobby fixtures; never installed on the live database.
CREATE TABLE public.qwiz_lobby_config (
 room_id uuid PRIMARY KEY REFERENCES public.org_next_rooms(id), confirmed_at timestamptz,
 captain_started_at timestamptz, election_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE public.qwiz_lobby_captains (
 room_id uuid REFERENCES public.qwiz_lobby_config(room_id),
 team_id uuid REFERENCES public.org_next_teams(id),
 player_id uuid NOT NULL REFERENCES public.org_next_players(id),
 PRIMARY KEY(room_id,team_id), UNIQUE(room_id,player_id)
);
CREATE TABLE IF NOT EXISTS public.qwiz_captain_ballots (
 room_id uuid NOT NULL REFERENCES public.qwiz_lobby_config(room_id) ON DELETE CASCADE,
 team_id uuid NOT NULL REFERENCES public.org_next_teams(id) ON DELETE CASCADE,
 voter_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,
 candidate_id uuid REFERENCES public.org_next_players(id) ON DELETE SET NULL,
 PRIMARY KEY (room_id,team_id,voter_id)
);
CREATE INDEX IF NOT EXISTS qwiz_captain_ballots_voter_idx ON public.qwiz_captain_ballots(voter_id);
CREATE INDEX IF NOT EXISTS qwiz_captain_ballots_candidate_idx ON public.qwiz_captain_ballots(candidate_id) WHERE candidate_id IS NOT NULL;
ALTER TABLE public.qwiz_captain_ballots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_captain_ballots FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_election_start(p_room uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM public.org_next_teams WHERE room_id=p_room;
 IF n=0 OR (SELECT count(*) FROM public.org_next_players WHERE room_id=p_room)<n THEN
  RAISE EXCEPTION 'Для выборов в каждой команде нужен хотя бы один участник';
 END IF;
 -- Build balanced teams in one statement, ignoring old provisional assignments.
 WITH players AS (SELECT id,row_number() OVER (ORDER BY random())-1 AS ix
                   FROM public.org_next_players WHERE room_id=p_room),
      teams AS (SELECT id,row_number() OVER (ORDER BY random())-1 AS ix
                FROM public.org_next_teams WHERE room_id=p_room)
 UPDATE public.org_next_players p SET team_id=t.id
 FROM players a JOIN teams t ON t.ix=mod(a.ix,n) WHERE p.id=a.id;
 INSERT INTO public.qwiz_captain_ballots(room_id,team_id,voter_id)
 SELECT p_room,team_id,id FROM public.org_next_players WHERE room_id=p_room;
 -- The only eligible member of a one-person team needs no ballot UI.
 INSERT INTO public.qwiz_lobby_captains(room_id,team_id,player_id)
 SELECT p_room,b.team_id,(array_agg(b.voter_id))[1]
 FROM public.qwiz_captain_ballots b WHERE b.room_id=p_room GROUP BY b.team_id HAVING count(*)=1;
 UPDATE public.qwiz_lobby_config SET confirmed_at=clock_timestamp() WHERE room_id=p_room;
END $$;

-- Called only by the existing SECURITY DEFINER lobby RPC after its room lock,
-- identity and ownership checks. Captain selection and ballot updates are atomic.
CREATE OR REPLACE FUNCTION public.qwiz_election_vote(p_room uuid,p_player uuid,p_candidate uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_team uuid; members integer; votes integer;
BEGIN
 SELECT b.team_id INTO v_team
 FROM public.qwiz_captain_ballots b JOIN public.org_next_players p
 ON p.id=b.voter_id AND p.team_id=b.team_id
 WHERE b.room_id=p_room AND b.voter_id=p_player;
 IF v_team IS NULL THEN RAISE EXCEPTION 'Голосуют участники, вошедшие до распределения команд';END IF;
 IF EXISTS(SELECT 1 FROM public.qwiz_lobby_captains WHERE room_id=p_room AND team_id=v_team) THEN RETURN;END IF;
 IF NOT EXISTS(SELECT 1 FROM public.qwiz_captain_ballots b JOIN public.org_next_players p
  ON p.id=b.voter_id AND p.team_id=b.team_id WHERE b.room_id=p_room AND b.team_id=v_team AND b.voter_id=p_candidate)
 THEN RAISE EXCEPTION 'Выберите участника своей команды';END IF;
 UPDATE public.qwiz_captain_ballots SET candidate_id=p_candidate
 WHERE room_id=p_room AND team_id=v_team AND voter_id=p_player AND candidate_id IS DISTINCT FROM p_candidate;
 SELECT count(*),count(*) FILTER (WHERE candidate_id=p_candidate) INTO members,votes
 FROM public.qwiz_captain_ballots WHERE room_id=p_room AND team_id=v_team;
 IF votes>members/2 THEN
  INSERT INTO public.qwiz_lobby_captains(room_id,team_id,player_id) VALUES(p_room,v_team,p_candidate);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_election_view(p_room uuid,p_player uuid,p_team uuid,p_ready boolean,p_n integer,p_claimed integer,p_open boolean,p_public boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO '' AS $$
DECLARE v_can_vote boolean:=false;v_vote uuid;v_candidates jsonb:='[]'::jsonb;
BEGIN
 -- Voters and candidates are scoped to the caller's team; projection gets only aggregate readiness.
 IF NOT p_public AND p_open AND p_ready AND p_player IS NOT NULL AND p_team IS NOT NULL AND
    NOT EXISTS(SELECT 1 FROM public.qwiz_lobby_captains WHERE room_id=p_room AND team_id=p_team) THEN
  SELECT b.candidate_id INTO v_vote FROM public.qwiz_captain_ballots b
   WHERE b.room_id=p_room AND b.team_id=p_team AND b.voter_id=p_player;
  v_can_vote:=FOUND;
  IF v_can_vote THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) ORDER BY p.joined_at,p.id),'[]'::jsonb)
    INTO v_candidates FROM public.qwiz_captain_ballots b JOIN public.org_next_players p
     ON p.id=b.voter_id AND p.team_id=b.team_id WHERE b.room_id=p_room AND b.team_id=p_team;
  END IF;
 END IF;
 RETURN jsonb_build_object('mode','election','captains_ready',p_n>0 AND p_n=p_claimed,
  'can_vote',v_can_vote,'my_vote',v_vote,'candidates',v_candidates);
END $$;

REVOKE ALL ON FUNCTION public.qwiz_election_start(uuid),public.qwiz_election_vote(uuid,uuid,uuid),
 public.qwiz_election_view(uuid,uuid,uuid,boolean,integer,integer,boolean,boolean) FROM PUBLIC,anon,authenticated;

-- Shared readiness for the original Start gate and the captain QR path.
CREATE FUNCTION public.qwiz_fixture_lobby_ready(p_room uuid,p_mode text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $ready$
 SELECT CASE
 WHEN EXISTS(SELECT FROM public.qwiz_lobby_config c WHERE c.room_id=p_room AND c.election_enabled) THEN
   EXISTS(SELECT FROM public.qwiz_lobby_config c WHERE c.room_id=p_room AND c.confirmed_at IS NOT NULL)
   AND EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=p_room)
   AND NOT EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=p_room AND NOT EXISTS(
     SELECT FROM public.qwiz_lobby_captains c WHERE (c.room_id,c.team_id)=(t.room_id,t.id)))
 WHEN p_mode='random' THEN NOT EXISTS(SELECT FROM public.qwiz_lobby_config c
     WHERE c.room_id=p_room AND (c.confirmed_at IS NULL OR c.election_enabled))
 WHEN p_mode='captain' THEN EXISTS(SELECT FROM public.qwiz_lobby_config c WHERE c.room_id=p_room AND NOT c.election_enabled)
     AND EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=p_room)
     AND NOT EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=p_room AND NOT EXISTS(
       SELECT FROM public.qwiz_lobby_captains c JOIN public.org_next_players p
         ON (p.room_id,p.team_id,p.id)=(c.room_id,c.team_id,c.player_id)
       WHERE (c.room_id,c.team_id)=(t.room_id,t.id)))
 WHEN p_mode='manual' THEN NOT EXISTS(SELECT FROM public.qwiz_lobby_config c WHERE c.room_id=p_room)
   AND NOT EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=p_room AND p.team_id IS NULL)
 ELSE false END
$ready$;

CREATE FUNCTION public.qwiz_fixture_lobby_state(p_room uuid,p_player uuid,p_host boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $state$
 SELECT jsonb_build_object('mode',r.team_mode,'confirmed',c.confirmed_at IS NOT NULL,
  'captain_started_at',c.captain_started_at,'team_count',n.n,'captain_count',a.n,
  'captains_ready',r.team_mode='captain' AND public.qwiz_fixture_lobby_ready(r.id,r.team_mode),
  'my_captain',mine.team_id IS NOT NULL,'captain_team',mine.team_id,
  'can_claim',coalesce(r.phase='lobby' AND r.team_mode='captain' AND p.id IS NOT NULL
    AND p.team_id IS NULL AND a.n<n.n AND (SELECT count(*) FROM public.org_next_players f
      WHERE f.room_id=r.id AND (f.joined_at,f.id)<=(p.joined_at,p.id))<=n.n,false),
  'team_members',CASE WHEN mine.team_id IS NULL THEN '[]'::jsonb ELSE
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name) ORDER BY m.joined_at,m.id),'[]'::jsonb)
      FROM public.org_next_players m WHERE m.room_id=r.id AND m.team_id=mine.team_id) END,
  'captains',CASE WHEN p_host THEN a.list ELSE '[]'::jsonb END,
  'effects_history',CASE WHEN p_host THEN
   (SELECT coalesce(jsonb_agg(jsonb_build_object('team_id',b.team_id,'choice',b.choice,
    'points_awarded',b.points_awarded,'applied_at',b.applied_at,'round_index',b.round_index,'card_position',b.card_position)
    ORDER BY b.card_position),'[]'::jsonb) FROM public.qwiz_round_boosts b WHERE b.room_id=r.id)
    ELSE '[]'::jsonb END,'election_supported',true)
  || CASE WHEN c.election_enabled THEN public.qwiz_election_view(r.id,p.id,p.team_id,
     c.confirmed_at IS NOT NULL,n.n::int,a.n::int,r.phase='lobby',p.id IS NULL AND NOT p_host)
     ELSE '{}'::jsonb END
 FROM public.org_next_rooms r JOIN public.qwiz_lobby_config c ON c.room_id=r.id
 LEFT JOIN public.org_next_players p ON (p.id,p.room_id)=(p_player,r.id)
 LEFT JOIN public.qwiz_lobby_captains mine ON (mine.room_id,mine.player_id)=(r.id,p.id)
 CROSS JOIN LATERAL (SELECT count(*) n FROM public.org_next_teams t WHERE t.room_id=r.id) n
 CROSS JOIN LATERAL (SELECT count(*) n,coalesce(jsonb_agg(jsonb_build_object('team_id',x.team_id,'player_id',x.player_id)
   ORDER BY x.team_id),'[]'::jsonb) list FROM public.qwiz_lobby_captains x WHERE x.room_id=r.id) a
 WHERE r.id=p_room
$state$;

-- Exact persistence fields needed to rehearse captain transfer without running the arcade.
CREATE TABLE public.qwiz_arcade_memory_players (
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id),
 card_position int NOT NULL,
 team_id uuid NOT NULL REFERENCES public.org_next_teams(id),
 player_id uuid NOT NULL REFERENCES public.org_next_players(id),
 deck jsonb NOT NULL, matched jsonb NOT NULL DEFAULT '[]'::jsonb,
 first_tile int, second_tile int, hide_until timestamptz, moves int NOT NULL DEFAULT 0,
 completed_at timestamptz, PRIMARY KEY(room_id,card_position,team_id)
);
CREATE FUNCTION public.qwiz_fixture_lobby_phase_allowed(p_room uuid,p_phase text,p_action text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $phase$
 SELECT
 CASE WHEN p_action IN ('claim','confirm','elect','restart_election') THEN p_phase='lobby'
          AND NOT EXISTS(SELECT FROM public.qwiz_room_activity a WHERE a.room_id=p_room)
      WHEN p_action IN ('rename','transfer') THEN
        (p_phase IN ('lobby','question','result') AND NOT EXISTS(
          SELECT FROM public.qwiz_room_activity a WHERE a.room_id=p_room))
        OR (p_phase='intermission' AND p_action='transfer' AND
          (SELECT count(*) FROM public.qwiz_room_activity a WHERE a.room_id=p_room)=1 AND EXISTS(
          SELECT FROM public.qwiz_room_activity a WHERE a.room_id=p_room AND a.kind='arcade'
            AND a.settings->>'arcade_mode'='captain'))
      ELSE false END
$phase$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_lobby_phase_allowed(uuid,text,text) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.qwiz_fixture_lobby_context(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint,p_action text,p_target uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $context$
DECLARE r public.org_next_rooms%rowtype; config public.qwiz_lobby_config%rowtype;
        at timestamptz; is_host boolean; actors jsonb; pid uuid; v jsonb; next_team uuid;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','denied'); END IF;
 at:=clock_timestamp();
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('error','session'); END IF;
 SELECT * INTO config FROM public.qwiz_lobby_config c WHERE c.room_id=p_room;
 IF NOT FOUND OR r.cinema_mode IS NOT NULL
   OR (config.election_enabled AND p_action NOT IN ('confirm','elect','restart_election'))
   OR (NOT config.election_enabled AND p_action IN ('elect','restart_election'))
   OR r.team_mode NOT IN ('captain','random')
   OR (EXISTS(SELECT FROM public.qwiz_room_builds b WHERE b.room_id=r.id)
      AND NOT (r.phase='lobby' AND p_action='confirm' AND EXISTS(
         SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id)))
   OR NOT public.qwiz_fixture_lobby_phase_allowed(r.id,r.phase,p_action)
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 is_host:=r.owner_id=p_sub AND EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub);
 IF NOT is_host THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'team',s.team_id)),'[]'::jsonb) INTO actors FROM (
     SELECT p.id,p.team_id FROM public.org_next_players p WHERE p.room_id=r.id AND p.user_id=p_sub
     UNION SELECT p.id,p.team_id FROM public.qwiz_player_device_access d JOIN public.org_next_players p
       ON (p.room_id,p.id)=(d.room_id,d.player_id) WHERE d.room_id=r.id AND d.user_id=p_sub
   ) s;
   IF jsonb_array_length(actors)<>1 THEN RETURN jsonb_build_object('error','denied'); END IF;
   pid:=(actors->0->>'id')::uuid;
 END IF;
 IF p_action='claim' THEN
   SELECT t.id INTO next_team FROM public.org_next_teams t WHERE t.room_id=r.id
    AND NOT EXISTS(SELECT FROM public.qwiz_lobby_captains c WHERE (c.room_id,c.team_id)=(r.id,t.id))
    ORDER BY t.position,t.id LIMIT 1;
 END IF;
 v:=public.qwiz_fixture_lobby_state(r.id,pid,is_host);
 RETURN jsonb_build_object('host',is_host,'player',pid,'my_team',actors->0->'team',
  'mode',v->'mode','confirmed',v->'confirmed','can_claim',v->'can_claim','already_captain',v->'my_captain',
  'next_team',next_team,
  'enough_voters',CASE WHEN config.election_enabled AND p_action='confirm' THEN
     EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=r.id) AND
       (SELECT count(*) FROM public.org_next_players p WHERE p.room_id=r.id)>=(v->>'team_count')::int
     ELSE false END,
  'has_players',p_action='confirm' AND EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=r.id),
  'target_on_team',CASE WHEN p_action='transfer' THEN EXISTS(
     SELECT FROM public.org_next_players p WHERE p.id=p_target AND p.room_id=r.id AND p.team_id=(actors->0->>'team')::uuid)
     ELSE false END);
END
$context$;

CREATE FUNCTION public.qwiz_fixture_lobby_apply(p_room uuid,p_action text,p_player uuid,p_team uuid,p_name text,p_target uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $apply_lobby$
DECLARE r public.org_next_rooms%rowtype; config public.qwiz_lobby_config%rowtype; assigned uuid; team uuid;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR NOT public.qwiz_fixture_lobby_phase_allowed(r.id,r.phase,p_action)
 THEN RAISE EXCEPTION 'Fixture lobby changed'; END IF;
 SELECT * INTO STRICT config FROM public.qwiz_lobby_config c WHERE c.room_id=p_room;
 IF config.election_enabled THEN
   IF p_action='confirm' AND config.confirmed_at IS NULL THEN
     PERFORM public.qwiz_election_start(p_room);
   ELSIF p_action='elect' AND config.confirmed_at IS NOT NULL AND EXISTS(
     SELECT FROM public.qwiz_captain_ballots b JOIN public.org_next_players p
       ON (p.room_id,p.team_id,p.id)=(b.room_id,b.team_id,b.voter_id)
       WHERE b.room_id=p_room AND b.voter_id=p_player) THEN
     IF EXISTS(SELECT FROM public.qwiz_lobby_captains c JOIN public.qwiz_captain_ballots b
       ON (b.room_id,b.team_id)=(c.room_id,c.team_id) WHERE b.room_id=p_room AND b.voter_id=p_player)
     THEN RETURN true; END IF;
     IF NOT EXISTS(SELECT FROM public.qwiz_captain_ballots b
       JOIN public.qwiz_captain_ballots candidate USING(room_id,team_id)
       JOIN public.org_next_players p ON (p.room_id,p.team_id,p.id)=(candidate.room_id,candidate.team_id,candidate.voter_id)
       WHERE b.room_id=p_room AND b.voter_id=p_player AND candidate.voter_id=p_target)
     THEN RETURN false; END IF;
     PERFORM public.qwiz_election_vote(p_room,p_player,p_target);
   ELSIF p_action='restart_election' AND config.confirmed_at IS NOT NULL THEN
     UPDATE public.qwiz_captain_ballots b SET candidate_id=NULL WHERE b.room_id=p_room AND b.candidate_id IS NOT NULL
       AND NOT EXISTS(SELECT FROM public.qwiz_lobby_captains c WHERE (c.room_id,c.team_id)=(b.room_id,b.team_id));
   ELSE RETURN false; END IF;
 ELSIF p_action='claim' AND r.team_mode='captain' THEN
   IF NOT EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=p_room AND t.id=p_team)
     OR (public.qwiz_fixture_lobby_state(p_room,p_player,false)->>'can_claim') IS DISTINCT FROM 'true'
   THEN RAISE EXCEPTION 'Fixture claim prerequisites changed'; END IF;
   UPDATE public.org_next_players SET team_id=p_team WHERE id=p_player AND room_id=p_room AND team_id IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Fixture candidate changed'; END IF;
   INSERT INTO public.qwiz_lobby_captains(room_id,team_id,player_id) VALUES(p_room,p_team,p_player);
   UPDATE public.qwiz_lobby_config SET captain_started_at=coalesce(captain_started_at,clock_timestamp()) WHERE room_id=p_room;
 ELSIF p_action='confirm' AND r.team_mode='random' THEN
   FOR assigned IN SELECT id FROM public.org_next_players WHERE room_id=p_room AND team_id IS NULL ORDER BY random() LOOP
     SELECT t.id INTO team FROM public.org_next_teams t WHERE t.room_id=p_room
      ORDER BY (SELECT count(*) FROM public.org_next_players p WHERE p.room_id=p_room AND p.team_id=t.id),random() LIMIT 1;
     IF team IS NULL THEN RAISE EXCEPTION 'Fixture room has no teams'; END IF;
     UPDATE public.org_next_players SET team_id=team WHERE id=assigned AND room_id=p_room AND team_id IS NULL;
   END LOOP;
   UPDATE public.qwiz_lobby_config SET confirmed_at=clock_timestamp() WHERE room_id=p_room AND confirmed_at IS NULL;
 ELSIF p_action IN ('rename','transfer') THEN
   IF NOT EXISTS(SELECT FROM public.qwiz_lobby_captains c JOIN public.org_next_players p
       ON (p.room_id,p.team_id,p.id)=(c.room_id,c.team_id,c.player_id)
       WHERE (c.room_id,c.team_id,c.player_id)=(p_room,p_team,p_player))
   THEN RETURN false; END IF;
   IF p_action='rename' THEN
     IF p_name IS NULL OR char_length(p_name) NOT BETWEEN 3 AND 40 OR p_name ~ '[[:cntrl:]]'
       OR EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=p_room AND t.id<>p_team AND lower(t.name)=lower(p_name))
     THEN RETURN false; END IF;
     UPDATE public.org_next_teams SET name=p_name WHERE room_id=p_room AND id=p_team;
   ELSE
     IF NOT EXISTS(SELECT FROM public.org_next_players p WHERE (p.room_id,p.team_id,p.id)=(p_room,p_team,p_target))
     THEN RETURN false; END IF;
     UPDATE public.qwiz_lobby_captains SET player_id=p_target
       WHERE (room_id,team_id,player_id)=(p_room,p_team,p_player);
     UPDATE public.qwiz_arcade_memory_players m SET player_id=p_target
       WHERE m.room_id=p_room AND m.team_id=p_team AND m.completed_at IS NULL
         AND EXISTS(SELECT FROM public.qwiz_room_activity a WHERE a.room_id=p_room AND a.card_position=m.card_position
           AND a.settings->>'arcade_mode'='captain');
   END IF;
 ELSE RAISE EXCEPTION 'Fixture lobby action not supported'; END IF;
 RETURN true;
END
$apply_lobby$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_lobby_ready(uuid,text),
 public.qwiz_fixture_lobby_state(uuid,uuid,boolean),public.qwiz_fixture_lobby_context(uuid,uuid,uuid,bigint,text,uuid),
 public.qwiz_fixture_lobby_apply(uuid,text,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_lobby_state(uuid,uuid,boolean),public.qwiz_fixture_lobby_context(uuid,uuid,uuid,bigint,text,uuid),
 public.qwiz_fixture_lobby_apply(uuid,text,uuid,uuid,text,uuid) TO qwiz_fixture_answer_runtime;

-- Prepared ordinary lobby settings, not production room creation.
-- Deliberately isolated original create-room contract, plain single-choice only.
CREATE FUNCTION public.qwiz_fixture_create_context(p_quiz uuid,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $create_context$
DECLARE at timestamptz:=clock_timestamp(); deck jsonb;
BEGIN
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('error','session'); END IF;
 IF NOT EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub)
 THEN RETURN jsonb_build_object('error','denied'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('qwiz-room-owner:'||p_sub::text,0));
 SELECT q.questions INTO deck FROM public.org_next_quizzes q WHERE q.id=p_quiz AND q.owner_id=p_sub FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','denied'); END IF;
 IF jsonb_typeof(deck)<>'array' OR jsonb_array_length(deck)>100
    OR pg_column_size(deck)>262144
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 PERFORM r.id FROM public.org_next_rooms r WHERE r.owner_id=p_sub AND r.phase<>'finished' ORDER BY r.id FOR UPDATE;
 IF EXISTS(SELECT FROM public.org_next_rooms r WHERE r.owner_id=p_sub AND r.phase<>'finished'
   AND (r.phase NOT IN ('lobby','question','result') OR r.cinema_mode IS NOT NULL
       OR EXISTS(SELECT FROM public.qwiz_room_builds b WHERE b.room_id=r.id)
       OR EXISTS(SELECT FROM public.qwiz_room_activity a WHERE a.room_id=r.id)))
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 RETURN jsonb_build_object('questions',deck);
END
$create_context$;
CREATE FUNCTION public.qwiz_fixture_create_apply(p_quiz uuid,p_sub uuid,p_title text,p_teams integer)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $create_apply$
DECLARE room uuid; code text; attempt integer;
BEGIN
 IF p_teams NOT BETWEEN 1 AND 15 OR char_length(p_title)>140 THEN RAISE EXCEPTION 'Invalid fixture room fields'; END IF;
 IF NOT EXISTS(SELECT FROM public.org_next_quizzes q WHERE q.id=p_quiz AND q.owner_id=p_sub)
 THEN RAISE EXCEPTION 'Fixture quiz ownership changed'; END IF;
 -- Canonical owner + row locks are already held by create_context.
 FOR attempt IN 1..15 LOOP
   code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
   INSERT INTO public.org_next_rooms(quiz_id,owner_id,code,title)
      VALUES(p_quiz,p_sub,code,p_title)
      ON CONFLICT ON CONSTRAINT org_next_rooms_code_key DO NOTHING RETURNING id INTO room;
   EXIT WHEN room IS NOT NULL;
 END LOOP;
 IF room IS NULL THEN RAISE EXCEPTION 'Fixture room code allocation failed'; END IF;
 INSERT INTO public.org_next_teams(room_id,position,name)
 SELECT room,row_number() OVER (ORDER BY draw)::int,word FROM (
   SELECT word,random() draw FROM unnest(ARRAY['Несгибаемые','Космические','Невесомые','Искристые','Парадоксальные','Безмятежные','Сверхзвуковые','Непредсказуемые','Бархатные','Лучезарные','Молниеносные','Таинственные','Неукротимые','Зазеркальные','Фантастические','Невероятные','Шелестящие','Искромётные','Гравитационные','Неслучайные','Лунные','Пружинистые','Невозмутимые','Запредельные','Лавандовые','Непотопляемые','Сумеречные','Пушистые','Ультрамариновые','Звёздные']) u(word)
   ORDER BY draw LIMIT p_teams
 ) t;
 INSERT INTO public.qwiz_lobby_config(room_id) VALUES(room);
 UPDATE public.org_next_rooms r SET phase='finished',ends_at=NULL
  WHERE r.owner_id=p_sub AND r.id<>room AND r.phase<>'finished';
 RETURN code;
END
$create_apply$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_create_context(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_create_apply(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_create_context(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_create_apply(uuid,uuid,text,integer) TO qwiz_fixture_answer_runtime;

-- Source snapshots stand in for the production compiler; only the narrow
-- shape verified by the Rust adapter is admitted here.
CREATE TABLE public.qwiz_fixture_compiled_builds (
 build_id uuid PRIMARY KEY REFERENCES public.qwiz_builds(id), owner_id uuid NOT NULL REFERENCES auth.users(id),
 title text NOT NULL, questions jsonb NOT NULL, timeline jsonb NOT NULL, issues jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE public.qwiz_fixture_prepared_rooms (
 room_id uuid PRIMARY KEY REFERENCES public.org_next_rooms(id),
 captain_config jsonb CHECK(captain_config IS NULL OR jsonb_typeof(captain_config)='object'),
 roulette_config jsonb,
 noise_config jsonb CHECK(noise_config IS NULL OR jsonb_typeof(noise_config)='object'),
 has_editor_intro boolean NOT NULL DEFAULT false
);
CREATE TABLE public.qwiz_fixture_geo_cards (
 room_id uuid NOT NULL REFERENCES public.qwiz_fixture_prepared_rooms(room_id) ON DELETE CASCADE,
 card_position integer NOT NULL,
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object' AND (config->>'card')::int=card_position),
 started_at timestamptz,
 PRIMARY KEY (room_id,card_position)
);
ALTER TABLE public.qwiz_fixture_geo_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_fixture_geo_cards FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;
CREATE FUNCTION public.qwiz_fixture_editor_intro_start(p_room uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $eis$
DECLARE first_card jsonb;
BEGIN
 SELECT rb.timeline->0 INTO first_card FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room;
 IF first_card->>'type'='intro' THEN
   UPDATE public.org_next_rooms r SET phase='intermission',question_index=0,ends_at=NULL WHERE r.id=p_room AND r.phase='lobby'
    AND public.qwiz_fixture_lobby_ready(r.id,r.team_mode) AND EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=r.id AND p.team_id IS NOT NULL);
   IF NOT FOUND THEN RAISE EXCEPTION 'Editor intro not ready'; END IF;
   INSERT INTO public.qwiz_room_activity(room_id,card_position,title,kind,settings,entered_at)
   VALUES(p_room,0,first_card->>'title','intro',first_card->'settings',clock_timestamp());
   RETURN 'intermission';
 END IF;
 RAISE EXCEPTION 'No editor intro';
END $eis$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_editor_intro_start(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_editor_intro_start(uuid) TO qwiz_fixture_answer_runtime;
CREATE FUNCTION public.qwiz_fixture_intro_start(p_room uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $intro_start$
BEGIN
 UPDATE public.org_next_rooms r
 SET phase='countdown',question_index=0,ends_at=clock_timestamp()+interval '5 seconds'
 WHERE r.id=p_room AND r.phase='lobby'
   AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id)
   AND public.qwiz_fixture_lobby_ready(r.id,r.team_mode)
   AND EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=r.id AND p.team_id IS NOT NULL);
 IF NOT FOUND THEN RAISE EXCEPTION 'Fixture intro not ready'; END IF;
 RETURN 'countdown';
END
$intro_start$;
CREATE FUNCTION public.qwiz_fixture_editor_intro_open(room uuid,manual bool) RETURNS bool LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $ii$
DECLARE lead_secs int;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(room) THEN RETURN false;END IF;
 SELECT greatest(1,least(5,coalesce((b.timeline->1->'settings'->>'lead_seconds')::int,5))) INTO lead_secs
 FROM public.org_next_rooms r JOIN public.qwiz_room_builds b ON b.room_id=r.id JOIN public.qwiz_room_activity a ON a.room_id=r.id
 WHERE r.id=room AND r.phase='intermission' AND a.kind='intro' AND a.card_position=0 AND NOT public.qwiz_party_paused(room)
 AND (manual OR a.entered_at+interval '9 seconds'<=clock_timestamp());
 IF NOT FOUND THEN RETURN false;END IF;
 DELETE FROM public.qwiz_room_activity WHERE room_id=room;
 UPDATE public.org_next_rooms r SET phase='countdown',question_index=0,ends_at=clock_timestamp()+make_interval(secs=>lead_secs) WHERE r.id=room;
 RETURN true;
END $ii$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_editor_intro_open(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_editor_intro_open(uuid,boolean) TO qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_intro_open(p_room uuid,p_seconds integer,p_skip boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $intro_open$
BEGIN
 IF p_seconds NOT BETWEEN 10 AND 120 THEN RAISE EXCEPTION 'Invalid fixture question duration'; END IF;
 -- Lock even when paused/disqualified so that a concurrent pause and an
 -- expired observer cannot decide from different versions of the same room.
 PERFORM r.id FROM public.org_next_rooms r WHERE r.id=p_room FOR UPDATE;
 UPDATE public.org_next_rooms r SET phase='question',ends_at=clock_timestamp()+make_interval(secs=>p_seconds)
 WHERE r.id=p_room AND r.phase='countdown' AND r.ends_at IS NOT NULL
   AND (p_skip OR r.ends_at<=clock_timestamp())
   AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=r.id)
   AND NOT public.qwiz_party_paused(r.id);
 RETURN FOUND;
END
$intro_open$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_intro_start(uuid),public.qwiz_fixture_intro_open(uuid,integer,boolean)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_intro_start(uuid),public.qwiz_fixture_intro_open(uuid,integer,boolean)
 TO qwiz_fixture_answer_runtime;

-- Geography of Russia: factual registry, individual per-player sessions, server-side scoring.
-- Region metadata: factual reference of 89 subjects from two source datasets. Borders are NOT copied here.
-- Boundaries runtime asset is separately sourced; publish only with license/provenance review.
create table if not exists public.qwiz_geo_regions(
 id text primary key, name text not null, capital text not null,
 fd text not null, kind text not null, flag text, neighbors text[] not null default '{}');
create table if not exists public.qwiz_geo_runs(
 room_id uuid not null references public.org_next_rooms(id) on delete cascade,
 player_id uuid not null references public.org_next_players(id) on delete cascade,
 card_position integer not null,
 tasks jsonb not null default '[]'::jsonb,
 current_index integer not null default 0,
 score integer not null default 0,
 correct_count integer not null default 0,
 updated_at timestamptz not null default now(),
 primary key(room_id,player_id,card_position)
);
create index if not exists qwiz_geo_runs_room_index on public.qwiz_geo_runs(room_id,card_position);
alter table public.qwiz_geo_regions enable row level security;
alter table public.qwiz_geo_runs enable row level security;
revoke all on table public.qwiz_geo_regions,public.qwiz_geo_runs from public,anon,authenticated;
insert into public.qwiz_geo_regions(id,name,capital,fd,kind,flag,neighbors)
select r.id,r.name,r.capital,r.fd,r.kind,r.flag,r.neighbors
from jsonb_to_recordset($geo_reg$[{"id":"karachay-cherkessia","name":"Карачаево-Черкесская Республика","capital":"Черкесск","fd":"СКФО","kind":"Республика","flag":"kc","neighbors":["kabardino-balkaria","krasnodar","stavropol"]},{"id":"karelia","name":"Республика Карелия","capital":"Петрозаводск","fd":"СЗФО","kind":"Республика","flag":"kr","neighbors":["arkhangelsk","leningrad","murmansk","vologda"]},{"id":"kemerovo","name":"Кемеровская область — Кузбасс","capital":"Кемерово","fd":"СФО","kind":"Область","flag":"kem","neighbors":["khakassia","altai-kray","altai-rep","novosibirsk","tomsk","krasnoyarsk"]},{"id":"khabarovsk","name":"Хабаровский край","capital":"Хабаровск","fd":"ДФО","kind":"Край","flag":"kha","neighbors":["amur","magadan","primorsky","sakha","jewish-ao"]},{"id":"khakassia","name":"Республика Хакасия","capital":"Абакан","fd":"СФО","kind":"Республика","flag":"kk","neighbors":["kemerovo","altai-rep","tuva","krasnoyarsk"]},{"id":"khmao","name":"Ханты-Мансийский автономный округ — Югра","capital":"Ханты-Мансийск","fd":"УФО","kind":"Автономный округ","flag":"khm","neighbors":["komi","sverdlovsk","tomsk","tyumen","yamalo-nenets","krasnoyarsk"]},{"id":"adygea","name":"Республика Адыгея","capital":"Майкоп","fd":"ЮФО","kind":"Республика","flag":"ad","neighbors":["krasnodar"]},{"id":"altai-kray","name":"Алтайский край","capital":"Барнаул","fd":"СФО","kind":"Край","flag":"alt","neighbors":["kemerovo","altai-rep","novosibirsk"]},{"id":"amur","name":"Амурская область","capital":"Благовещенск","fd":"ДФО","kind":"Область","flag":"amu","neighbors":["khabarovsk","sakha","jewish-ao","zabaykalsky"]},{"id":"arkhangelsk","name":"Архангельская область","capital":"Архангельск","fd":"СЗФО","kind":"Область","flag":"ark","neighbors":["karelia","kirov","komi","nenets","vologda"]},{"id":"astrakhan","name":"Астраханская область","capital":"Астрахань","fd":"ЮФО","kind":"Область","flag":"ast","neighbors":["kalmykia","volgograd"]},{"id":"bashkortostan","name":"Республика Башкортостан","capital":"Уфа","fd":"ПФО","kind":"Республика","flag":"ba","neighbors":["chelyabinsk","orenburg","sverdlovsk","tatarstan","udmurtia","perm"]},{"id":"belgorod","name":"Белгородская область","capital":"Белгород","fd":"ЦФО","kind":"Область","flag":"bel","neighbors":["kursk","voronezh"]},{"id":"bryansk","name":"Брянская область","capital":"Брянск","fd":"ЦФО","kind":"Область","flag":"bry","neighbors":["kaluga","kursk","oryol","smolensk"]},{"id":"buryatia","name":"Республика Бурятия","capital":"Улан-Удэ","fd":"ДФО","kind":"Республика","flag":"bu","neighbors":["tuva","zabaykalsky","irkutsk"]},{"id":"chechnya","name":"Чеченская Республика","capital":"Грозный","fd":"СКФО","kind":"Республика","flag":"ce","neighbors":["dagestan","ingushetia","north-ossetia","stavropol"]},{"id":"chelyabinsk","name":"Челябинская область","capital":"Челябинск","fd":"УФО","kind":"Область","flag":"che","neighbors":["bashkortostan","kurgan","orenburg","sverdlovsk"]},{"id":"chuvashia","name":"Чувашская Республика","capital":"Чебоксары","fd":"ПФО","kind":"Республика","flag":"cu","neighbors":["mari-el","mordovia","nizhny-novgorod","tatarstan","ulyanovsk"]},{"id":"spb","name":"Санкт-Петербург","capital":"Санкт-Петербург","fd":"СЗФО","kind":"Город федерального значения","flag":"spe","neighbors":["leningrad"]},{"id":"dagestan","name":"Республика Дагестан","capital":"Махачкала","fd":"СКФО","kind":"Республика","flag":"da","neighbors":["chechnya","kalmykia","stavropol"]},{"id":"altai-rep","name":"Республика Алтай","capital":"Горно-Алтайск","fd":"СФО","kind":"Республика","flag":"al","neighbors":["kemerovo","khakassia","altai-kray","tuva"]},{"id":"ingushetia","name":"Республика Ингушетия","capital":"Магас","fd":"СКФО","kind":"Республика","flag":"in","neighbors":["chechnya","north-ossetia"]},{"id":"ivanovo","name":"Ивановская область","capital":"Иваново","fd":"ЦФО","kind":"Область","flag":"iva","neighbors":["kostroma","nizhny-novgorod","vladimir","yaroslavl"]},{"id":"kabardino-balkaria","name":"Кабардино-Балкарская Республика","capital":"Нальчик","fd":"СКФО","kind":"Республика","flag":"kb","neighbors":["karachay-cherkessia","north-ossetia","stavropol"]},{"id":"kaliningrad","name":"Калининградская область","capital":"Калининград","fd":"СЗФО","kind":"Область","flag":"kgd","neighbors":[]},{"id":"kalmykia","name":"Республика Калмыкия","capital":"Элиста","fd":"ЮФО","kind":"Республика","flag":"kl","neighbors":["astrakhan","dagestan","rostov","stavropol","volgograd"]},{"id":"kaluga","name":"Калужская область","capital":"Калуга","fd":"ЦФО","kind":"Область","flag":"klu","neighbors":["bryansk","moscow-oblast","oryol","smolensk","tula"]},{"id":"kirov","name":"Кировская область","capital":"Киров","fd":"ПФО","kind":"Область","flag":"kir","neighbors":["arkhangelsk","komi","kostroma","mari-el","nizhny-novgorod","tatarstan","udmurtia","vologda","perm"]},{"id":"komi","name":"Республика Коми","capital":"Сыктывкар","fd":"СЗФО","kind":"Республика","flag":"ko","neighbors":["khmao","arkhangelsk","kirov","nenets","sverdlovsk","yamalo-nenets","perm"]},{"id":"kostroma","name":"Костромская область","capital":"Кострома","fd":"ЦФО","kind":"Область","flag":"kos","neighbors":["ivanovo","kirov","nizhny-novgorod","vologda","yaroslavl"]},{"id":"krasnodar","name":"Краснодарский край","capital":"Краснодар","fd":"ЮФО","kind":"Край","flag":"kda","neighbors":["karachay-cherkessia","adygea","rostov","stavropol"]},{"id":"kurgan","name":"Курганская область","capital":"Курган","fd":"УФО","kind":"Область","flag":"kgn","neighbors":["chelyabinsk","sverdlovsk","tyumen"]},{"id":"kursk","name":"Курская область","capital":"Курск","fd":"ЦФО","kind":"Область","flag":"krs","neighbors":["belgorod","bryansk","lipetsk","oryol","voronezh"]},{"id":"leningrad","name":"Ленинградская область","capital":"Гатчина","fd":"СЗФО","kind":"Область","flag":"len","neighbors":["karelia","spb","novgorod","pskov","vologda"]},{"id":"lipetsk","name":"Липецкая область","capital":"Липецк","fd":"ЦФО","kind":"Область","flag":"lip","neighbors":["kursk","oryol","ryazan","tambov","tula","voronezh"]},{"id":"magadan","name":"Магаданская область","capital":"Магадан","fd":"ДФО","kind":"Область","flag":"mag","neighbors":["khabarovsk","sakha","kamchatka","chukotka"]},{"id":"mari-el","name":"Республика Марий Эл","capital":"Йошкар-Ола","fd":"ПФО","kind":"Республика","flag":"me","neighbors":["chuvashia","kirov","nizhny-novgorod","tatarstan"]},{"id":"mordovia","name":"Республика Мордовия","capital":"Саранск","fd":"ПФО","kind":"Республика","flag":"mo","neighbors":["chuvashia","nizhny-novgorod","penza","ryazan","ulyanovsk"]},{"id":"moscow-oblast","name":"Московская область","capital":"Красногорск","fd":"ЦФО","kind":"Область","flag":"mos","neighbors":["kaluga","ryazan","smolensk","tula","tver","vladimir","yaroslavl"]},{"id":"murmansk","name":"Мурманская область","capital":"Мурманск","fd":"СЗФО","kind":"Область","flag":"mur","neighbors":["karelia"]},{"id":"nenets","name":"Ненецкий автономный округ","capital":"Нарьян-Мар","fd":"СЗФО","kind":"Автономный округ","flag":"nen","neighbors":["arkhangelsk","komi","yamalo-nenets"]},{"id":"nizhny-novgorod","name":"Нижегородская область","capital":"Нижний Новгород","fd":"ПФО","kind":"Область","flag":"niz","neighbors":["chuvashia","ivanovo","kirov","kostroma","mari-el","mordovia","ryazan","vladimir"]},{"id":"north-ossetia","name":"Республика Северная Осетия — Алания","capital":"Владикавказ","fd":"СКФО","kind":"Республика","flag":"se","neighbors":["chechnya","ingushetia","kabardino-balkaria","stavropol"]},{"id":"novgorod","name":"Новгородская область","capital":"Великий Новгород","fd":"СЗФО","kind":"Область","flag":"ngr","neighbors":["leningrad","pskov","tver","vologda"]},{"id":"novosibirsk","name":"Новосибирская область","capital":"Новосибирск","fd":"СФО","kind":"Область","flag":"nvs","neighbors":["kemerovo","altai-kray","omsk","tomsk"]},{"id":"omsk","name":"Омская область","capital":"Омск","fd":"СФО","kind":"Область","flag":"oms","neighbors":["novosibirsk","tomsk","tyumen"]},{"id":"oryol","name":"Орловская область","capital":"Орёл","fd":"ЦФО","kind":"Область","flag":"orl","neighbors":["bryansk","kaluga","kursk","lipetsk","tula"]},{"id":"orenburg","name":"Оренбургская область","capital":"Оренбург","fd":"ПФО","kind":"Область","flag":"ore","neighbors":["bashkortostan","chelyabinsk","samara","saratov","tatarstan"]},{"id":"penza","name":"Пензенская область","capital":"Пенза","fd":"ПФО","kind":"Область","flag":"pnz","neighbors":["mordovia","ryazan","saratov","tambov","ulyanovsk"]},{"id":"primorsky","name":"Приморский край","capital":"Владивосток","fd":"ДФО","kind":"Край","flag":"pri","neighbors":["khabarovsk"]},{"id":"pskov","name":"Псковская область","capital":"Псков","fd":"СЗФО","kind":"Область","flag":"psk","neighbors":["leningrad","novgorod","smolensk","tver"]},{"id":"rostov","name":"Ростовская область","capital":"Ростов-на-Дону","fd":"ЮФО","kind":"Область","flag":"ros","neighbors":["kalmykia","krasnodar","stavropol","volgograd","voronezh"]},{"id":"ryazan","name":"Рязанская область","capital":"Рязань","fd":"ЦФО","kind":"Область","flag":"rya","neighbors":["lipetsk","mordovia","moscow-oblast","nizhny-novgorod","penza","tambov","tula","vladimir"]},{"id":"sakha","name":"Республика Саха (Якутия)","capital":"Якутск","fd":"ДФО","kind":"Республика","flag":"sa","neighbors":["khabarovsk","amur","magadan","krasnoyarsk","zabaykalsky","irkutsk","chukotka"]},{"id":"sakhalin","name":"Сахалинская область","capital":"Южно-Сахалинск","fd":"ДФО","kind":"Область","flag":"sak","neighbors":[]},{"id":"samara","name":"Самарская область","capital":"Самара","fd":"ПФО","kind":"Область","flag":"sam","neighbors":["orenburg","saratov","tatarstan","ulyanovsk"]},{"id":"saratov","name":"Саратовская область","capital":"Саратов","fd":"ПФО","kind":"Область","flag":"sar","neighbors":["orenburg","penza","samara","tambov","ulyanovsk","volgograd","voronezh"]},{"id":"smolensk","name":"Смоленская область","capital":"Смоленск","fd":"ЦФО","kind":"Область","flag":"smo","neighbors":["bryansk","kaluga","moscow-oblast","pskov","tver"]},{"id":"stavropol","name":"Ставропольский край","capital":"Ставрополь","fd":"СКФО","kind":"Край","flag":"sta","neighbors":["karachay-cherkessia","chechnya","dagestan","kabardino-balkaria","kalmykia","krasnodar","north-ossetia","rostov"]},{"id":"sverdlovsk","name":"Свердловская область","capital":"Екатеринбург","fd":"УФО","kind":"Область","flag":"sve","neighbors":["khmao","bashkortostan","chelyabinsk","komi","kurgan","tyumen","perm"]},{"id":"tambov","name":"Тамбовская область","capital":"Тамбов","fd":"ЦФО","kind":"Область","flag":"tam","neighbors":["lipetsk","penza","ryazan","saratov","voronezh"]},{"id":"tatarstan","name":"Республика Татарстан","capital":"Казань","fd":"ПФО","kind":"Республика","flag":"ta","neighbors":["bashkortostan","chuvashia","kirov","mari-el","orenburg","samara","udmurtia","ulyanovsk"]},{"id":"tomsk","name":"Томская область","capital":"Томск","fd":"СФО","kind":"Область","flag":"tom","neighbors":["kemerovo","khmao","novosibirsk","omsk","tyumen","krasnoyarsk"]},{"id":"tula","name":"Тульская область","capital":"Тула","fd":"ЦФО","kind":"Область","flag":"tul","neighbors":["kaluga","lipetsk","moscow-oblast","oryol","ryazan"]},{"id":"tuva","name":"Республика Тыва","capital":"Кызыл","fd":"СФО","kind":"Республика","flag":"ty","neighbors":["khakassia","buryatia","altai-rep","krasnoyarsk","irkutsk"]},{"id":"tver","name":"Тверская область","capital":"Тверь","fd":"ЦФО","kind":"Область","flag":"tve","neighbors":["moscow-oblast","novgorod","pskov","smolensk","vologda","yaroslavl"]},{"id":"tyumen","name":"Тюменская область","capital":"Тюмень","fd":"УФО","kind":"Область","flag":"tyu","neighbors":["khmao","kurgan","omsk","sverdlovsk","tomsk"]},{"id":"udmurtia","name":"Удмуртская Республика","capital":"Ижевск","fd":"ПФО","kind":"Республика","flag":"ud","neighbors":["bashkortostan","kirov","tatarstan","perm"]},{"id":"ulyanovsk","name":"Ульяновская область","capital":"Ульяновск","fd":"ПФО","kind":"Область","flag":"uly","neighbors":["chuvashia","mordovia","penza","samara","saratov","tatarstan"]},{"id":"vladimir","name":"Владимирская область","capital":"Владимир","fd":"ЦФО","kind":"Область","flag":"vla","neighbors":["ivanovo","moscow-oblast","nizhny-novgorod","ryazan","yaroslavl"]},{"id":"volgograd","name":"Волгоградская область","capital":"Волгоград","fd":"ЮФО","kind":"Область","flag":"vgg","neighbors":["astrakhan","kalmykia","rostov","saratov","voronezh"]},{"id":"vologda","name":"Вологодская область","capital":"Вологда","fd":"СЗФО","kind":"Область","flag":"vlg","neighbors":["karelia","arkhangelsk","kirov","kostroma","leningrad","novgorod","tver","yaroslavl"]},{"id":"voronezh","name":"Воронежская область","capital":"Воронеж","fd":"ЦФО","kind":"Область","flag":"vor","neighbors":["belgorod","kursk","lipetsk","rostov","saratov","tambov","volgograd"]},{"id":"yamalo-nenets","name":"Ямало-Ненецкий автономный округ","capital":"Салехард","fd":"УФО","kind":"Автономный округ","flag":"yan","neighbors":["khmao","komi","nenets","krasnoyarsk"]},{"id":"yaroslavl","name":"Ярославская область","capital":"Ярославль","fd":"ЦФО","kind":"Область","flag":"yar","neighbors":["ivanovo","kostroma","moscow-oblast","tver","vladimir","vologda"]},{"id":"jewish-ao","name":"Еврейская автономная область","capital":"Биробиджан","fd":"ДФО","kind":"Автономная область","flag":"yev","neighbors":["khabarovsk","amur"]},{"id":"crimea","name":"Республика Крым","capital":"Симферополь","fd":"ЮФО","kind":"Республика","flag":"cr","neighbors":["sevastopol"]},{"id":"sevastopol","name":"Севастополь","capital":"Севастополь","fd":"ЮФО","kind":"Город федерального значения","flag":"sev","neighbors":["crimea"]},{"id":"krasnoyarsk","name":"Красноярский край","capital":"Красноярск","fd":"СФО","kind":"Край","flag":"kya","neighbors":["kemerovo","khakassia","khmao","sakha","tomsk","tuva","yamalo-nenets","irkutsk"]},{"id":"zabaykalsky","name":"Забайкальский край","capital":"Чита","fd":"ДФО","kind":"Край","flag":"zab","neighbors":["amur","buryatia","sakha","irkutsk"]},{"id":"irkutsk","name":"Иркутская область","capital":"Иркутск","fd":"СФО","kind":"Область","flag":"irk","neighbors":["buryatia","sakha","tuva","krasnoyarsk","zabaykalsky"]},{"id":"perm","name":"Пермский край","capital":"Пермь","fd":"ПФО","kind":"Край","flag":"per","neighbors":["bashkortostan","kirov","komi","sverdlovsk","udmurtia"]},{"id":"kamchatka","name":"Камчатский край","capital":"Петропавловск-Камчатский","fd":"ДФО","kind":"Край","flag":"kam","neighbors":["magadan","chukotka"]},{"id":"moscow","name":"Москва","capital":"Москва","fd":"ЦФО","kind":"Город федерального значения","flag":"mow","neighbors":[]},{"id":"chukotka","name":"Чукотский автономный округ","capital":"Анадырь","fd":"ДФО","kind":"Автономный округ","flag":"chu","neighbors":["magadan","sakha","kamchatka"]},{"id":"kherson","name":"Херсонская область","capital":"Геническ","fd":"ЮФО","kind":"Область","flag":"khe","neighbors":["zaporozhye"]},{"id":"lnr","name":"Луганская Народная Республика","capital":"Луганск","fd":"ЮФО","kind":"Республика","flag":"lnr","neighbors":["dnr"]},{"id":"dnr","name":"Донецкая Народная Республика","capital":"Донецк","fd":"ЮФО","kind":"Республика","flag":"dnr","neighbors":["lnr","zaporozhye"]},{"id":"zaporozhye","name":"Запорожская область","capital":"Мелитополь","fd":"ЮФО","kind":"Область","flag":"zap","neighbors":["kherson","dnr"]}]$geo_reg$::jsonb)
as r(id text,name text,capital text,fd text,kind text,flag text,neighbors text[])
on conflict(id) do update set name=excluded.name,capital=excluded.capital,
fd=excluded.fd,kind=excluded.kind,flag=excluded.flag,neighbors=excluded.neighbors;


-- QWIZ-PARTY: atomic early completion of finite-answer stages.
-- Keep timed tap competitions, existing score formulas, results and rule windows.
CREATE OR REPLACE FUNCTION public.qwiz_geo_player_eligible(p_room uuid,p_player uuid,p_card integer,p_started timestamptz,p_settings jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $fn$
 SELECT EXISTS(
  SELECT 1 FROM public.org_next_players p JOIN public.org_next_teams t ON t.id=p.team_id AND t.room_id=p_room
  WHERE p.room_id=p_room AND p.id=p_player AND p.joined_at<=coalesce((SELECT z.started_at FROM public.qwiz_fixture_geo_cards z
      WHERE (z.room_id,z.card_position)=(p_room,p_card)),p_started)
    AND NOT public.qwiz_roulette_skipped(p_room,p.id,p_card)
    AND (nullif(p_settings->>'team_cap','') IS NULL OR t.position<=(p_settings->>'team_cap')::int)
    AND (nullif(p_settings->>'player_cap','') IS NULL OR (SELECT count(*) FROM public.org_next_players other
       WHERE other.room_id=p_room AND (other.joined_at,other.id)<=(p.joined_at,p.id))<=(p_settings->>'player_cap')::int)
 );
$fn$;
REVOKE ALL ON FUNCTION public.qwiz_geo_player_eligible(uuid,uuid,integer,timestamptz,jsonb) FROM PUBLIC,anon,authenticated;


CREATE FUNCTION public.qwiz_fixture_ordinary_round_results(p_room uuid,p_player uuid,p_host boolean,p_card integer)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $round_results$
 WITH bounds AS (
   SELECT (b.timeline->p_card->>'first_question')::int AS first_index,
     coalesce(b.timeline->p_card->'settings'->>'arcade_mode','') AS mode,
     coalesce((b.timeline->(p_card+1)->>'first_question')::int,2147483647) AS end_index
   FROM public.qwiz_room_builds b WHERE b.room_id=p_room
 ), per_player AS MATERIALIZED (
   SELECT p.id,p.name,p.team_id,coalesce(g.score,sum(a.points),0) score,coalesce(g.current_index,count(a.id)) answers,
          coalesce(g.correct_count,count(a.id) FILTER(WHERE a.correct)) correct
   FROM public.org_next_players p CROSS JOIN bounds
   LEFT JOIN public.org_next_answers a ON a.room_id=p.room_id AND a.player_id=p.id
     AND a.question_index>=bounds.first_index AND a.question_index<bounds.end_index
   LEFT JOIN public.qwiz_geo_runs g ON bounds.mode='russia_map' AND (g.room_id,g.player_id,g.card_position)=(p.room_id,p.id,p_card)
   WHERE p.room_id=p_room GROUP BY p.id,p.name,p.team_id,g.score,g.current_index,g.correct_count
 ), per_team AS (
   SELECT t.id,t.name,t.position,t.score total_score,coalesce(sum(p.score),0) score,
          coalesce(sum(p.answers),0) answers,coalesce(sum(p.correct),0) correct
   FROM public.org_next_teams t LEFT JOIN per_player p ON p.team_id=t.id WHERE t.room_id=p_room
   GROUP BY t.id,t.name,t.position,t.score
 )
 SELECT jsonb_build_object('mode',CASE WHEN (SELECT mode FROM bounds)='russia_map' THEN 'russia_map' ELSE 'round' END,'team_unit','баллы за вопросы',
  'teams',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'score',score,'total_score',total_score,
    'answers',answers,'correct',correct) ORDER BY score DESC,position),'[]'::jsonb) FROM per_team),
  'players',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'nickname',p.name,'team_id',p.team_id,
    'team_name',t.name,'score',p.score,'answers',p.answers,'correct',p.correct) ORDER BY p.score DESC,p.id),'[]'::jsonb)
    FROM per_player p LEFT JOIN per_team t ON t.id=p.team_id WHERE p_host OR p.id=p_player),'reward',NULL)
$round_results$;

-- Private write primitive. Every call holds the same room lock as an answer.
CREATE FUNCTION public.qwiz_fixture_cinema_apply(p_room uuid,p_mode text)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $cinema_apply$
DECLARE r public.org_next_rooms%rowtype; q jsonb; secs integer; new_deadline timestamptz;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 SELECT questions->r.question_index INTO q FROM public.org_next_quizzes WHERE id=r.quiz_id;
 IF r.phase IS DISTINCT FROM 'question' OR r.cinema_mode IS NULL OR q->>'kind' IS DISTINCT FROM 'video'
   OR public.qwiz_party_paused(r.id) THEN RETURN false; END IF;
 IF p_mode='skip' THEN
   IF r.ends_at IS NOT NULL THEN RETURN false; END IF;
   PERFORM public.qwiz_advance_room(r.id,'reveal');
   RETURN true;
 END IF;
 IF NOT ((p_mode='video' AND r.cinema_mode='waiting' AND r.ends_at IS NULL)
   OR (p_mode='frame' AND r.cinema_frame_url IS NOT NULL AND r.cinema_mode<>'frame'))
 THEN RETURN false; END IF;
 secs:=greatest(10,least(120,coalesce((q->>'duration')::integer,30)));
 new_deadline:=coalesce(r.ends_at,clock_timestamp()+make_interval(secs=>secs));
 UPDATE public.org_next_rooms SET cinema_mode=p_mode,ends_at=new_deadline WHERE id=r.id;
 IF r.ends_at IS NULL THEN
   UPDATE public.qwiz_question_runs SET started_at=new_deadline-make_interval(secs=>secs),deadline=new_deadline,duration=secs
     WHERE room_id=r.id AND question_index=r.question_index;
 END IF;
 RETURN true;
END
$cinema_apply$;

CREATE FUNCTION public.qwiz_fixture_cinema_ready(p_code text,p_index int,p_expected text,p_mode text,
 p_key uuid,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $cinema_ready$
DECLARE r public.org_next_rooms%rowtype; at timestamptz;
BEGIN
 IF p_key IS NULL AND p_sub IS NULL THEN RETURN false; END IF;
 -- Filter unauthorized requests before taking the game lock.
 SELECT x.* INTO r FROM public.org_next_rooms x WHERE x.code=p_code AND x.phase='question'
 AND x.cinema_mode IS NOT NULL
 AND EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=x.id)
 AND ((x.owner_id=p_sub AND EXISTS(SELECT FROM public.qwiz_fixture_host_acl a WHERE a.user_id=p_sub))
      OR EXISTS(SELECT FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=x.id AND k.control_key=p_key))
 FOR UPDATE OF x;
 IF NOT FOUND OR r.question_index IS DISTINCT FROM p_index
 OR (to_jsonb(r.cinema_wait_until)#>>'{}') IS DISTINCT FROM p_expected THEN RETURN false; END IF;
 at:=clock_timestamp();
 IF NOT EXISTS(SELECT FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=r.id AND k.control_key=p_key FOR SHARE)
   AND NOT coalesce(r.owner_id=p_sub AND p_exp>extract(epoch FROM at)
       AND public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at),false)
 THEN RETURN false; END IF;
 RETURN public.qwiz_fixture_cinema_apply(r.id,p_mode);
END
$cinema_ready$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_cinema_apply(uuid,text),
 public.qwiz_fixture_cinema_ready(text,int,text,text,uuid,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_cinema_ready(text,int,text,text,uuid,uuid,uuid,bigint)
 TO qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_prepared_tick(p_room uuid,p_phase text,p_index integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $prepared_tick$
DECLARE r public.org_next_rooms%rowtype; deadline timestamptz;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR r.phase<>p_phase OR r.question_index<>p_index OR r.phase NOT IN ('question','result','intermission')
   OR NOT EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=p_room)
   OR public.qwiz_party_paused(r.id) THEN RETURN false; END IF;
 IF r.phase='question' AND r.cinema_mode='waiting' AND r.ends_at IS NULL THEN
   IF r.cinema_wait_until IS NULL OR r.cinema_wait_until>clock_timestamp() THEN RETURN false; END IF;
   RETURN public.qwiz_fixture_cinema_apply(r.id,CASE WHEN r.cinema_frame_url IS NULL THEN 'skip' ELSE 'frame' END);
 END IF;
 deadline:=r.ends_at;
 IF r.phase='intermission' THEN
   SELECT a.entered_at+make_interval(secs=>CASE
     WHEN a.kind='round_stats' THEN greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7)))
     WHEN z.card_position IS NOT NULL AND a.kind='card_intro' AND a.settings->'queued_settings'->>'arcade_mode'='russia_map' THEN 10
     WHEN z.card_position IS NOT NULL AND a.kind='round' AND a.settings->>'arcade_mode'='russia_map' THEN (z.config->>'duration')::int END)
    INTO deadline FROM public.qwiz_room_activity a LEFT JOIN public.qwiz_fixture_geo_cards z USING(room_id,card_position) WHERE a.room_id=r.id;
 END IF;
 IF deadline IS NULL OR deadline>clock_timestamp() THEN RETURN false; END IF;
 PERFORM public.qwiz_advance_room(r.id,CASE WHEN r.phase='question' THEN 'reveal' ELSE 'next' END);
 RETURN true;
END
$prepared_tick$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_ordinary_round_results(uuid,uuid,boolean,integer),
 public.qwiz_fixture_prepared_tick(uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_prepared_tick(uuid,text,integer) TO qwiz_fixture_answer_runtime;

CREATE TABLE public.qwiz_fixture_archived_rooms (
 room_id uuid PRIMARY KEY REFERENCES public.org_next_rooms(id)
);
CREATE FUNCTION public.qwiz_fixture_prepare_context(p_build uuid,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $prepare_context$
DECLARE at timestamptz:=clock_timestamp(); compiled public.qwiz_fixture_compiled_builds%rowtype; source jsonb;
BEGIN
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('error','session'); END IF;
 IF NOT EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub)
 THEN RETURN jsonb_build_object('error','denied'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('qwiz-room-owner:'||p_sub::text,0));
 SELECT * INTO compiled FROM public.qwiz_fixture_compiled_builds b WHERE b.build_id=p_build AND b.owner_id=p_sub FOR UPDATE;
 IF NOT FOUND THEN
   IF to_regprocedure('public.qwiz_fixture_studio_source(uuid,uuid)') IS NULL THEN RETURN '{"error":"denied"}'; END IF;
   source:=public.qwiz_fixture_studio_source(p_build,p_sub);
   IF source ? 'error' THEN RETURN source; END IF;
 END IF;
 IF jsonb_typeof(compiled.questions)<>'array' OR jsonb_array_length(compiled.questions)>100
    OR pg_column_size(compiled.questions)>262144 OR pg_column_size(compiled.timeline)>16384
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 PERFORM r.id FROM public.org_next_rooms r WHERE r.owner_id=p_sub AND r.phase<>'finished' ORDER BY r.id FOR UPDATE;
 IF EXISTS(SELECT FROM public.org_next_rooms r WHERE r.owner_id=p_sub AND r.phase<>'finished'
   AND (r.phase NOT IN ('lobby','question','result') OR r.cinema_mode IS NOT NULL
       OR EXISTS(SELECT FROM public.qwiz_room_builds b WHERE b.room_id=r.id AND
           (r.phase<>'lobby' OR NOT EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=r.id)))
       OR EXISTS(SELECT FROM public.qwiz_room_activity a WHERE a.room_id=r.id)))
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 IF source IS NOT NULL THEN RETURN jsonb_build_object('source',source);END IF;
 RETURN jsonb_build_object('title',compiled.title,'questions',compiled.questions,'timeline',compiled.timeline,'issues',compiled.issues);
END
$prepare_context$;
CREATE FUNCTION public.qwiz_fixture_prepare_apply(p_build uuid,p_sub uuid,p_title text,p_teams integer,p_force_new boolean,p_captain jsonb,p_geo jsonb,p_native jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $prepare_apply$
DECLARE compiled public.qwiz_fixture_compiled_builds%rowtype; v_quiz uuid; v_room uuid; v_code text; reused boolean:=false;
BEGIN
 IF p_native IS NULL THEN
   SELECT * INTO STRICT compiled FROM public.qwiz_fixture_compiled_builds b WHERE b.build_id=p_build AND b.owner_id=p_sub;
 ELSE
   -- Source row is locked and ownership was verified by prepare_context in this transaction.
   compiled.questions:=p_native->'questions';compiled.timeline:=p_native->'timeline';compiled.issues:=p_native->'issues';
 END IF;
 IF NOT p_force_new THEN
   SELECT r.id,r.code,r.quiz_id INTO v_room,v_code,v_quiz FROM public.org_next_rooms r
     JOIN public.qwiz_room_builds rb ON rb.room_id=r.id AND rb.build_id=p_build
     JOIN public.qwiz_fixture_prepared_rooms z ON z.room_id=r.id
     WHERE r.owner_id=p_sub AND r.phase='lobby'
       AND (SELECT count(*) FROM public.org_next_teams t WHERE t.room_id=r.id)=p_teams
       AND NOT EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=r.id)
       AND NOT EXISTS(SELECT FROM public.org_next_answers a WHERE a.room_id=r.id)
       AND NOT EXISTS(SELECT FROM public.qwiz_fixture_archived_rooms a WHERE a.room_id=r.id)
     ORDER BY r.created_at DESC,r.id DESC LIMIT 1;
 END IF;
 IF v_room IS NOT NULL THEN
   reused:=true;
   UPDATE public.org_next_rooms r SET phase='finished',ends_at=NULL
     WHERE r.owner_id=p_sub AND r.id<>v_room AND r.phase<>'finished';
   UPDATE public.org_next_quizzes SET title=p_title,questions=compiled.questions WHERE id=v_quiz AND owner_id=p_sub;
   UPDATE public.qwiz_room_builds SET timeline=compiled.timeline WHERE room_id=v_room;
   UPDATE public.org_next_rooms SET title=p_title,setup_issues=compiled.issues WHERE id=v_room;
 ELSE
   INSERT INTO public.org_next_quizzes(owner_id,title,questions)
     VALUES(p_sub,p_title,compiled.questions) RETURNING id INTO v_quiz;
   v_code:=public.qwiz_fixture_create_apply(v_quiz,p_sub,p_title,p_teams);
   SELECT r.id INTO STRICT v_room FROM public.org_next_rooms r WHERE r.code=v_code AND r.owner_id=p_sub;
   INSERT INTO public.qwiz_room_builds(room_id,build_id,timeline) VALUES(v_room,p_build,compiled.timeline);
 END IF;
 INSERT INTO public.qwiz_fixture_prepared_rooms(room_id,captain_config,noise_config,roulette_config,has_editor_intro)
 VALUES(v_room,CASE p_captain->>'mode' WHEN 'noise' THEN NULL WHEN 'roulette' THEN NULL
    WHEN 'roulette_then_tug' THEN p_captain->'tug' ELSE p_captain END,
  CASE WHEN p_captain->>'mode'='noise' THEN p_captain END,
  CASE p_captain->>'mode' WHEN 'roulette' THEN p_captain WHEN 'roulette_then_tug' THEN p_captain->'roulette' END,coalesce(compiled.timeline->0->>'type'='intro',false))
 ON CONFLICT(room_id) DO UPDATE SET captain_config=excluded.captain_config,noise_config=excluded.noise_config,roulette_config=excluded.roulette_config,has_editor_intro=excluded.has_editor_intro;
 -- A reused room is still empty and has never opened any card.
 DELETE FROM public.qwiz_fixture_geo_cards WHERE room_id=v_room;
 INSERT INTO public.qwiz_fixture_geo_cards(room_id,card_position,config)
  SELECT v_room,(c.value->>'card')::int,c.value FROM jsonb_array_elements(p_geo) c;
 INSERT INTO public.qwiz_lobby_config(room_id) VALUES(v_room) ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('code',v_code,'room_id',v_room,'total_questions',jsonb_array_length(compiled.questions),
   'issues',compiled.issues,'reused',reused);
END
$prepare_apply$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_prepare_context(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_prepare_apply(uuid,uuid,text,integer,boolean,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_prepare_context(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_prepare_apply(uuid,uuid,text,integer,boolean,jsonb,jsonb,jsonb) TO qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_room_setup(p_room uuid,p_player uuid,p_team uuid,p_count integer)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $setup$
DECLARE r public.org_next_rooms%rowtype; cfg public.qwiz_lobby_config%rowtype; configured boolean; n integer;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR r.phase<>'lobby' OR r.cinema_mode IS NOT NULL
   OR EXISTS(SELECT FROM public.qwiz_room_builds b WHERE b.room_id=p_room)
   OR EXISTS(SELECT FROM public.qwiz_room_activity a WHERE a.room_id=p_room)
 THEN RETURN 'denied'; END IF;
 SELECT * INTO cfg FROM public.qwiz_lobby_config c WHERE c.room_id=p_room;
 configured:=FOUND;
 IF configured AND cfg.confirmed_at IS NOT NULL THEN RETURN 'denied'; END IF;
 IF p_player IS NOT NULL THEN
   IF NOT EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=p_room AND p.id=p_player)
     OR EXISTS(SELECT FROM public.qwiz_lobby_captains c WHERE c.room_id=p_room AND c.player_id=p_player)
     OR (p_team IS NOT NULL AND NOT EXISTS(SELECT FROM public.org_next_teams t WHERE t.room_id=p_room AND t.id=p_team))
   THEN RETURN 'denied'; END IF;
   UPDATE public.org_next_players SET team_id=p_team WHERE id=p_player AND room_id=p_room AND team_id IS DISTINCT FROM p_team;
 ELSE
   IF NOT configured OR r.team_mode<>'random' THEN RETURN 'unsupported'; END IF;
   IF EXISTS(SELECT FROM public.qwiz_lobby_captains c WHERE c.room_id=p_room) THEN RETURN 'denied'; END IF;
   SELECT count(*) INTO n FROM public.org_next_teams t WHERE t.room_id=p_room;
   IF n NOT BETWEEN 1 AND 15 OR (p_count IS NOT NULL AND p_count<>n) THEN RETURN 'unsupported'; END IF;
   UPDATE public.qwiz_lobby_config SET election_enabled=true WHERE room_id=p_room AND NOT election_enabled;
 END IF;
 RETURN 'ok';
END
$setup$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_room_setup(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_room_setup(uuid,uuid,uuid,integer) TO qwiz_fixture_answer_runtime;

CREATE FUNCTION public.qwiz_fixture_join_context(p_code text,p_sub uuid,p_sid uuid,p_exp bigint,p_team uuid,p_inviter uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $join_context$
DECLARE r public.org_next_rooms%rowtype; at timestamptz; candidates jsonb; team uuid; n bigint; context jsonb;
        invitation_valid boolean:=false; confirmed timestamptz; configured boolean; election boolean; pending boolean;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms x WHERE x.code=p_code FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','denied'); END IF;
 at:=clock_timestamp();
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('error','session'); END IF;
 IF r.phase NOT IN ('lobby','question','result') OR r.team_mode NOT IN ('random','captain','manual') OR r.cinema_mode IS NOT NULL
   OR EXISTS(SELECT FROM public.qwiz_room_builds b WHERE b.room_id=r.id AND (
     r.phase<>'lobby' OR p_team IS NOT NULL OR NOT EXISTS(SELECT FROM public.qwiz_fixture_prepared_rooms p WHERE p.room_id=r.id)))
   OR EXISTS(SELECT FROM public.qwiz_room_activity a WHERE a.room_id=r.id)
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 SELECT c.confirmed_at,c.election_enabled INTO confirmed,election FROM public.qwiz_lobby_config c WHERE c.room_id=r.id;
 configured:=FOUND;
 pending:=r.phase='lobby' AND (r.team_mode='manual' AND NOT configured
   OR configured AND (r.team_mode='captain' OR confirmed IS NULL));
 IF (r.team_mode='manual' AND (configured OR r.phase<>'lobby' OR p_team IS NOT NULL))
    OR (coalesce(election,false) AND p_team IS NOT NULL)
    OR p_team IS NULL AND (r.team_mode='captain' AND NOT pending OR configured AND confirmed IS NULL AND NOT pending)
    OR p_team IS NOT NULL AND r.phase<>'lobby'
 THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 IF p_team IS NOT NULL THEN
   invitation_valid:=
     EXISTS(SELECT FROM public.org_next_teams t WHERE t.id=p_team AND t.room_id=r.id)
     AND (p_inviter IS NULL OR EXISTS(SELECT FROM public.org_next_players p
       WHERE p.id=p_inviter AND p.room_id=r.id AND p.team_id=p_team))
     AND public.qwiz_fixture_lobby_ready(r.id,r.team_mode)
     AND (r.team_mode='random' OR EXISTS(SELECT FROM public.qwiz_lobby_captains c
       WHERE (c.room_id,c.team_id,c.player_id)=(r.id,p_team,p_inviter)));
 END IF;
 SELECT jsonb_build_object('room',r.id,'phase',r.phase,'index',r.question_index,
   'requested_team',p_team,'invitation_valid',invitation_valid,'pending_lane',pending,
   'question',CASE WHEN r.phase<>'lobby' THEN q.questions->r.question_index END) INTO context
   FROM public.org_next_quizzes q WHERE q.id=r.quiz_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('player',x.id,'team',x.team_id)),'[]')
 INTO candidates FROM (
   SELECT p.id,p.team_id FROM public.org_next_players p WHERE p.room_id=r.id AND p.user_id=p_sub
   UNION SELECT p.id,p.team_id FROM public.qwiz_player_device_access d JOIN public.org_next_players p
     ON p.id=d.player_id AND p.room_id=d.room_id WHERE d.room_id=r.id AND d.user_id=p_sub
 ) x;
 IF jsonb_array_length(candidates)>1 THEN RETURN jsonb_build_object('error','denied'); END IF;
 IF jsonb_array_length(candidates)=1 THEN
   RETURN (candidates->0)||context;
 END IF;
 -- After confirmation regular entrants receive an existing team, but never
 -- receive a ballot: the electorate was snapshotted at confirmation.
 IF p_team IS NOT NULL THEN
   IF NOT invitation_valid THEN RETURN context; END IF;
   SELECT count(*) INTO n FROM public.org_next_players p WHERE p.room_id=r.id;
   RETURN context||jsonb_build_object('team',p_team,'count',n);
 END IF;
 IF pending THEN
   SELECT count(*) INTO n FROM public.org_next_players p WHERE p.room_id=r.id;
   RETURN context||jsonb_build_object('team',NULL,'count',n);
 END IF;
 WITH occupancy AS MATERIALIZED (
   SELECT p.team_id,count(*) AS members FROM public.org_next_players p WHERE p.room_id=r.id GROUP BY p.team_id
 )
 SELECT (SELECT coalesce(sum(members),0) FROM occupancy),
        (SELECT t.id FROM public.org_next_teams t LEFT JOIN occupancy o ON o.team_id=t.id
           WHERE t.room_id=r.id ORDER BY coalesce(o.members,0),random() LIMIT 1)
 INTO n,team;
 RETURN context||jsonb_build_object('team',team,'count',n);
END
$join_context$;
CREATE FUNCTION public.qwiz_fixture_join_save(p_room uuid,p_sub uuid,p_player uuid,p_team uuid,p_name text,p_group text,p_entry int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $join_save$
DECLARE player uuid:=p_player; team uuid:=p_team; code text; entry int;
BEGIN
 SELECT r.code,CASE WHEN r.phase='lobby' THEN 0 ELSE greatest(0,r.question_index+1) END
 INTO code,entry FROM public.org_next_rooms r WHERE r.id=p_room AND r.phase IN ('lobby','question','result') FOR UPDATE;
 IF NOT FOUND OR entry<>p_entry THEN RAISE EXCEPTION 'Fixture enrollment phase changed'; END IF;
 IF player IS NULL THEN
   IF (p_team IS NOT NULL AND NOT EXISTS(SELECT FROM public.org_next_teams t WHERE t.id=p_team AND t.room_id=p_room))
      OR (p_team IS NULL AND NOT EXISTS(SELECT FROM public.org_next_rooms r LEFT JOIN public.qwiz_lobby_config c ON c.room_id=r.id
       WHERE r.id=p_room AND r.phase='lobby' AND (
         c.room_id IS NULL AND r.team_mode='manual' OR
         c.room_id IS NOT NULL AND (r.team_mode='captain' OR c.confirmed_at IS NULL))))
      OR (SELECT count(*) FROM public.org_next_players p WHERE p.room_id=p_room)>=80
   THEN RAISE EXCEPTION 'Fixture enrollment prerequisites failed'; END IF;
   INSERT INTO public.org_next_players(room_id,user_id,name,group_name,team_id,entry_question)
     VALUES(p_room,p_sub,p_name,p_group,p_team,p_entry) RETURNING id INTO player;
 ELSE
   SELECT p.team_id INTO team FROM public.org_next_players p WHERE p.id=player AND p.room_id=p_room
     AND (p.user_id=p_sub OR EXISTS(SELECT FROM public.qwiz_player_device_access d
       WHERE d.room_id=p_room AND d.player_id=p.id AND d.user_id=p_sub));
   IF NOT FOUND THEN RAISE EXCEPTION 'Fixture member identity no longer matches'; END IF;
   IF team IS NULL AND p_team IS NOT NULL THEN
     IF NOT EXISTS(SELECT FROM public.org_next_rooms r JOIN public.org_next_teams t ON t.room_id=r.id
       WHERE r.id=p_room AND r.phase='lobby' AND t.id=p_team)
     THEN RAISE EXCEPTION 'Fixture team is no longer available'; END IF;
     UPDATE public.org_next_players SET team_id=p_team WHERE id=player AND room_id=p_room AND team_id IS NULL;
     team:=p_team;
   END IF;
 END IF;
 INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id) VALUES(p_room,player,p_sub)
 ON CONFLICT(room_id,user_id) DO NOTHING;
 RETURN jsonb_build_object('code',code,'player_id',player,'team_id',team);
END
$join_save$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_join_context(text,uuid,uuid,bigint,uuid,uuid),
 public.qwiz_fixture_join_save(uuid,uuid,uuid,uuid,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_join_context(text,uuid,uuid,bigint,uuid,uuid),
 public.qwiz_fixture_join_save(uuid,uuid,uuid,uuid,text,text,int) TO qwiz_fixture_answer_runtime;

-- Opt-in room journal for the disposable public-schema Realtime tests.
CREATE TABLE public.qwiz_fixture_event_rooms (room_id uuid PRIMARY KEY REFERENCES public.org_next_rooms(id));
CREATE TABLE public.qwiz_fixture_events (
 room_id uuid REFERENCES public.qwiz_fixture_event_rooms(room_id),
 seq bigint NOT NULL, transaction_id text NOT NULL,
 PRIMARY KEY(room_id,seq), UNIQUE(room_id,transaction_id)
);
CREATE TABLE public.qwiz_fixture_event_tickets (
 room_id uuid REFERENCES public.qwiz_fixture_event_rooms(room_id),
 digest bytea PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE FUNCTION public.qwiz_fixture_log_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $log_event$
DECLARE rid uuid; tx text; n bigint;
BEGIN
 rid:=((CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END)->>TG_ARGV[0])::uuid;
 IF NOT EXISTS(SELECT FROM public.qwiz_fixture_event_rooms e WHERE e.room_id=rid) THEN RETURN NULL;END IF;
 -- One invalidation per committed room mutation, even when confirmation
 -- updates many players. The gated room row is the canonical writer lock.
 PERFORM r.id FROM public.org_next_rooms r WHERE r.id=rid FOR UPDATE;
 tx:=pg_current_xact_id()::text;
 IF EXISTS(SELECT FROM public.qwiz_fixture_events e WHERE e.room_id=rid AND e.transaction_id=tx) THEN RETURN NULL;END IF;
 SELECT coalesce(max(e.seq),0)+1 INTO n FROM public.qwiz_fixture_events e WHERE e.room_id=rid;
 INSERT INTO public.qwiz_fixture_events VALUES(rid,n,tx);
 DELETE FROM public.qwiz_fixture_events e WHERE e.room_id=rid AND e.seq<=n-256;
 PERFORM pg_notify('qwiz_room_events_v1',rid::text);
 RETURN NULL;
END
$log_event$;
CREATE TRIGGER qwiz_fixture_event_phase AFTER UPDATE OF phase,question_index,ends_at,cinema_mode ON public.org_next_rooms
 FOR EACH ROW WHEN ((OLD.phase,OLD.question_index,OLD.ends_at,OLD.cinema_mode) IS DISTINCT FROM (NEW.phase,NEW.question_index,NEW.ends_at,NEW.cinema_mode))
 EXECUTE FUNCTION public.qwiz_fixture_log_event('id');
CREATE TRIGGER qwiz_fixture_event_team AFTER INSERT OR UPDATE OF team_id ON public.org_next_players
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_fixture_log_event('room_id');
CREATE TRIGGER qwiz_fixture_event_lobby AFTER UPDATE OF confirmed_at,election_enabled,captain_started_at ON public.qwiz_lobby_config
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_fixture_log_event('room_id');
CREATE TRIGGER qwiz_fixture_event_pause AFTER INSERT OR DELETE ON public.qwiz_room_pauses
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_fixture_log_event('room_id');

CREATE FUNCTION public.qwiz_fixture_event_ticket(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $issue_ticket$
DECLARE at timestamptz:=clock_timestamp(); expiry timestamptz; t text;
BEGIN
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
   OR NOT EXISTS(SELECT FROM public.qwiz_fixture_event_rooms e JOIN public.org_next_rooms r ON r.id=e.room_id
       JOIN public.qwiz_fixture_host_acl h ON h.user_id=r.owner_id WHERE r.id=p_room AND r.owner_id=p_sub)
 THEN RETURN NULL;END IF;
 expiry:=least(at+interval '5 minutes',to_timestamp(p_exp::double precision));
 t:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 DELETE FROM public.qwiz_fixture_event_tickets x WHERE x.room_id=p_room AND x.expires_at<=at;
 INSERT INTO public.qwiz_fixture_event_tickets VALUES(p_room,sha256(decode(t,'hex')),expiry);
 RETURN jsonb_build_object('room',p_room,'ticket',t,'expires_at',floor(extract(epoch FROM expiry))::bigint);
END
$issue_ticket$;
CREATE FUNCTION public.qwiz_fixture_event_page(p_room uuid,p_after bigint,p_sub uuid,p_sid uuid,p_exp bigint,p_ticket bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $event_page$
DECLARE at timestamptz:=clock_timestamp(); result jsonb;
BEGIN
 IF p_after<0 OR NOT EXISTS(SELECT FROM public.qwiz_fixture_event_rooms e WHERE e.room_id=p_room) THEN RETURN NULL;END IF;
 IF p_ticket IS NOT NULL THEN
  IF octet_length(p_ticket)<>32 OR NOT EXISTS(SELECT FROM public.qwiz_fixture_event_tickets t
     WHERE t.room_id=p_room AND t.digest=sha256(p_ticket) AND t.expires_at>at) THEN RETURN NULL;END IF;
 ELSIF p_sid IS NULL OR p_sub IS NULL OR p_exp IS NULL OR at>=to_timestamp(p_exp::double precision)
    OR NOT EXISTS(SELECT FROM auth.sessions s WHERE s.id=p_sid AND s.user_id=p_sub AND (s.not_after IS NULL OR s.not_after>at))
    OR NOT (EXISTS(SELECT FROM public.org_next_rooms r JOIN public.qwiz_fixture_host_acl h ON h.user_id=r.owner_id
                   WHERE r.id=p_room AND r.owner_id=p_sub)
        OR EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=p_room AND p.user_id=p_sub)
        OR EXISTS(SELECT FROM public.qwiz_player_device_access a JOIN public.org_next_players p
             ON p.room_id=a.room_id AND p.id=a.player_id WHERE a.room_id=p_room AND a.user_id=p_sub))
 THEN RETURN NULL;END IF;
 WITH b AS MATERIALIZED(SELECT coalesce(min(e.seq),1) lo,coalesce(max(e.seq),0) hi
   FROM public.qwiz_fixture_events e WHERE e.room_id=p_room),
 page AS (SELECT seq FROM public.qwiz_fixture_events e,b WHERE e.room_id=p_room
   AND p_after BETWEEN b.lo-1 AND b.hi AND e.seq>p_after ORDER BY e.seq LIMIT 32),
 data AS (SELECT coalesce(max(seq),p_after) last,
    coalesce(jsonb_agg(jsonb_build_object('seq',seq,'kind','state_changed','source','ordinary') ORDER BY seq),'[]') events FROM page)
 SELECT jsonb_build_object('room',p_room,'head',hi,
   'next',CASE WHEN p_after NOT BETWEEN lo-1 AND hi THEN hi ELSE last END,
   'more',p_after BETWEEN lo-1 AND hi AND last<hi,'reset',p_after NOT BETWEEN lo-1 AND hi,'events',data.events)
 INTO result FROM b,data;
 RETURN result;
END
$event_page$;
REVOKE EXECUTE ON FUNCTION public.qwiz_fixture_log_event(),public.qwiz_fixture_event_ticket(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_event_page(uuid,bigint,uuid,uuid,bigint,bytea) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_event_ticket(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_event_page(uuid,bigint,uuid,uuid,bigint,bytea) TO qwiz_fixture_answer_runtime;

COMMIT;

-- Keep the eligible roster and derived results with the existing run.
CREATE TABLE public.qwiz_fixture_captain_members(
 room_id uuid NOT NULL,card_position int NOT NULL,
 player_id uuid NOT NULL REFERENCES public.org_next_players(id),team_id uuid NOT NULL REFERENCES public.org_next_teams(id),
 PRIMARY KEY(room_id,card_position,player_id),
 FOREIGN KEY(room_id,card_position) REFERENCES public.qwiz_arcade_runs(room_id,card_position) ON DELETE CASCADE
);
CREATE TABLE public.qwiz_fixture_captain_outcomes(
 room_id uuid NOT NULL,card_position int NOT NULL,ranking jsonb NOT NULL,bonus_pending bool NOT NULL,
 PRIMARY KEY(room_id,card_position),
 FOREIGN KEY(room_id,card_position) REFERENCES public.qwiz_arcade_runs(room_id,card_position) ON DELETE CASCADE
);

-- The mixed fixture uses the existing room, memberships, activity and boards.
-- Opening consumes the current intro, not a second room or question position.
CREATE FUNCTION public.qwiz_fixture_captain_open(p_room uuid,p_skip boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $open$
DECLARE a public.qwiz_room_activity%rowtype; cfg jsonb; at timestamptz;
BEGIN
 PERFORM public.qwiz_fixture_lock_answer_room(p_room);
 SELECT x.* INTO a FROM public.qwiz_room_activity x JOIN public.org_next_rooms r ON r.id=x.room_id
  WHERE r.id=p_room AND r.phase='intermission' AND x.kind='card_intro'
    AND x.settings->'queued_settings'->>'arcade_mode' IN ('captain','sequence_memory','tug')
    AND x.settings->>'queued_kind' IN ('duel','bonus')
    AND (p_skip OR clock_timestamp()>=x.entered_at+interval '10 seconds')
    AND NOT public.qwiz_party_paused(r.id);
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT z.captain_config INTO cfg FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=p_room;
 IF (cfg->>'card')::int IS DISTINCT FROM a.card_position OR coalesce(cfg->>'mode','captain') IS DISTINCT FROM a.settings->'queued_settings'->>'arcade_mode'
  OR EXISTS(SELECT FROM public.qwiz_arcade_runs b WHERE b.room_id=p_room AND b.card_position=a.card_position)
  OR NOT EXISTS(SELECT FROM public.org_next_players p WHERE p.room_id=p_room AND p.team_id IS NOT NULL
       AND (cfg->>'mode'='tug' OR NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position)))
 THEN RETURN false; END IF;
 at:=clock_timestamp();
 INSERT INTO public.qwiz_arcade_runs(room_id,card_position,mode,started_at)
 VALUES(p_room,a.card_position,coalesce(cfg->>'mode','captain'),at);
 INSERT INTO public.qwiz_fixture_captain_members(room_id,card_position,player_id,team_id)
 SELECT p_room,a.card_position,p.id,p.team_id FROM public.org_next_players p
 WHERE p.room_id=p_room AND p.team_id IS NOT NULL AND p.joined_at<=at
   AND NOT public.qwiz_roulette_skipped(p_room,p.id,a.card_position);
 IF coalesce(cfg->>'mode','captain')='captain' THEN
 WITH roster AS (
  SELECT p.id,p.team_id,row_number() OVER(PARTITION BY p.team_id
    ORDER BY coalesce(p.id=k.player_id,false) DESC,p.joined_at,p.id) AS priority
  FROM public.qwiz_fixture_captain_members slot JOIN public.org_next_players p
   ON (p.room_id,p.id)=(slot.room_id,slot.player_id)
  LEFT JOIN public.qwiz_lobby_captains k ON (k.room_id,k.team_id)=(slot.room_id,slot.team_id)
  WHERE (slot.room_id,slot.card_position)=(p_room,a.card_position)
 )
 INSERT INTO public.qwiz_arcade_memory_players(room_id,card_position,team_id,player_id,deck)
 SELECT p_room,a.card_position,c.team_id,c.id,jsonb_agg(i/2 ORDER BY random())
 FROM roster c CROSS JOIN generate_series(0,11) AS g(i) WHERE c.priority=1 GROUP BY c.team_id,c.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'No eligible captain board'; END IF;
 END IF;
 UPDATE public.qwiz_room_activity SET kind=a.settings->>'queued_kind',
  settings=a.settings->'queued_settings',entered_at=at WHERE room_id=p_room;
 UPDATE public.org_next_rooms SET ends_at=at+make_interval(secs=>(cfg->>'duration_seconds')::int) WHERE id=p_room;
 RETURN true;
END
$open$;

CREATE FUNCTION public.qwiz_fixture_captain_board(p_board public.qwiz_arcade_memory_players)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO '' AS $board$
 SELECT CASE WHEN p_board.player_id IS NOT NULL THEN jsonb_build_object(
   'deck',p_board.deck,'matched',p_board.matched,'first_tile',p_board.first_tile,'second_tile',p_board.second_tile,
   'hide_us',(extract(epoch FROM p_board.hide_until)*1000000)::bigint,'moves',p_board.moves,
   'completed_us',(extract(epoch FROM p_board.completed_at)*1000000)::bigint) END
$board$;

CREATE FUNCTION public.qwiz_fixture_captain_read(p_code text,p_sub uuid,p_sid uuid,p_exp bigint,p_frame boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $read$
DECLARE at timestamptz:=clock_timestamp(); ids uuid[]; r public.org_next_rooms%rowtype;
 a public.qwiz_room_activity%rowtype; b public.qwiz_arcade_runs%rowtype; own public.qwiz_arcade_memory_players%rowtype;
 mine jsonb; progress jsonb; standings jsonb; outcome public.qwiz_fixture_captain_outcomes%rowtype;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','denied'); END IF;
 IF p_sub IS NOT NULL THEN
  IF p_exp IS NULL OR at>=to_timestamp(p_exp::double precision)
    OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
  THEN RETURN jsonb_build_object('error','session'); END IF;
  SELECT array_agg(v.id) INTO ids FROM (
    SELECT p.id FROM public.org_next_players p WHERE p.room_id=r.id AND p.user_id=p_sub
    UNION SELECT d.player_id FROM public.qwiz_player_device_access d WHERE d.room_id=r.id AND d.user_id=p_sub
  ) v;
  IF coalesce(cardinality(ids),0)>1 OR (coalesce(cardinality(ids),0)=0 AND NOT (
    r.owner_id=p_sub AND EXISTS(SELECT FROM public.qwiz_fixture_host_acl h WHERE h.user_id=p_sub)))
  THEN RETURN jsonb_build_object('error','denied'); END IF;
 END IF;
 SELECT x.* INTO a FROM public.qwiz_room_activity x JOIN public.qwiz_fixture_prepared_rooms z ON z.room_id=x.room_id
  WHERE x.room_id=r.id AND r.phase='intermission' AND x.kind IN ('duel','bonus')
    AND ((x.settings->>'arcade_mode'=coalesce(z.captain_config->>'mode','captain') AND x.card_position=(z.captain_config->>'card')::int)
     OR (x.kind='bonus' AND x.settings->>'arcade_mode'='blitz' AND x.card_position=(z.roulette_config->>'card')::int));
 IF NOT FOUND AND NOT p_frame THEN
  -- A last arcade request can race the transition into the existing results
  -- screen. It must see the final run, not an unsupported/empty response.
  SELECT x.* INTO a FROM public.qwiz_room_activity x JOIN public.qwiz_fixture_prepared_rooms z USING(room_id)
    WHERE x.room_id=r.id AND r.phase='intermission' AND x.kind='round_stats'
      AND z.captain_config->>'mode'='tug' AND (z.captain_config->>'card')::int=x.card_position;
  IF FOUND THEN SELECT bld.timeline->a.card_position->'settings' INTO a.settings FROM public.qwiz_room_builds bld WHERE bld.room_id=r.id; END IF;
 END IF;
 IF a.room_id IS NULL THEN RETURN CASE WHEN p_frame THEN '{}'::jsonb ELSE jsonb_build_object('error','unsupported') END; END IF;
 IF a.settings->>'arcade_mode'='blitz' THEN
   IF p_frame THEN RETURN '{}'::jsonb; END IF;
   RETURN public.qwiz_fixture_roulette_read(r.id,a.card_position,CASE WHEN r.owner_id IS DISTINCT FROM p_sub AND cardinality(ids)=1 THEN ids[1] END,at);
 END IF;
 SELECT run.* INTO b FROM public.qwiz_arcade_runs run WHERE (run.room_id,run.card_position)=(r.id,a.card_position) AND run.mode=a.settings->>'arcade_mode';
 IF NOT FOUND THEN RETURN CASE WHEN p_frame THEN '{}'::jsonb ELSE jsonb_build_object('error','unsupported') END; END IF;
 -- The existing symbol-only request never needs rankings, awards, the full
 -- ballot or the memory board. Check role/session above once for both shapes.
 IF p_frame THEN
  IF b.mode<>'sequence_memory' THEN RETURN jsonb_build_object('mode',b.mode); END IF;
  IF b.awarded_at IS NOT NULL AND at>=r.ends_at THEN
   SELECT o.bonus_pending INTO outcome.bonus_pending FROM public.qwiz_fixture_captain_outcomes o
     WHERE (o.room_id,o.card_position)=(r.id,b.card_position);
  END IF;
  RETURN jsonb_build_object('room_id',r.id,'mode',b.mode,
    'secret',public.qwiz_fixture_secret_detail(r.id,a.card_position,
      CASE WHEN r.owner_id IS DISTINCT FROM p_sub AND cardinality(ids)=1 THEN ids[1] END,at),
    'settlement_due',b.awarded_at IS NULL AND at>=r.ends_at AND NOT public.qwiz_party_paused(r.id),
    'vote_due',coalesce(outcome.bonus_pending,false) AND NOT public.qwiz_party_paused(r.id));
 END IF;
 -- A host or a public display receives progress only, even when the owner has a player account.
 IF r.owner_id IS DISTINCT FROM p_sub AND cardinality(ids)=1 THEN
   SELECT m.* INTO own FROM public.qwiz_arcade_memory_players m JOIN public.org_next_players p
     ON (p.room_id,p.id,p.team_id)=(m.room_id,m.player_id,m.team_id)
     WHERE (m.room_id,m.card_position,m.player_id)=(r.id,a.card_position,ids[1]);
   SELECT jsonb_build_object('player_id',p.id,'team_id',p.team_id,'captain',own.player_id IS NOT NULL)
   INTO mine FROM public.org_next_players p WHERE p.id=ids[1] AND p.room_id=r.id;
 END IF;
 IF b.mode='tug' THEN
   IF b.awarded_at IS NULL THEN standings:=public.qwiz_fixture_tug_totals(r.id,a.card_position); END IF;
   IF mine IS NOT NULL THEN mine:=public.qwiz_fixture_tug_mine(r.id,(mine->>'player_id')::uuid); END IF;
 ELSIF b.mode='sequence_memory' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'place',u.place,'active',u.active,'members',u.members,
     'points',round(u.avg_score,1),'taps',0) ORDER BY u.place),'[]') INTO standings FROM (
     SELECT t.*,row_number() OVER(ORDER BY t.avg_score DESC,t.position,t.id) AS place FROM
       public.qwiz_fixture_secret_teams(r.id,a.card_position) t
   ) u;
 ELSE
 WITH data AS (
   SELECT t.id,t.name,t.position,m.moves,jsonb_array_length(m.matched)/2 AS pairs,m.completed_at,p.name AS captain,
     round(extract(epoch FROM m.completed_at-b.started_at)*1000) AS completed_ms
   FROM public.qwiz_arcade_memory_players m JOIN public.org_next_teams t ON (t.room_id,t.id)=(m.room_id,m.team_id)
   JOIN public.org_next_players p ON (p.room_id,p.id)=(m.room_id,m.player_id)
   WHERE (m.room_id,m.card_position)=(r.id,a.card_position)
 ), ranked AS (
   SELECT data.*,row_number() OVER(ORDER BY completed_at NULLS LAST,pairs DESC,moves,position) AS place FROM data
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('team_id',id,'captain',captain,'pairs',pairs,'moves',moves,
   'completed_ms',completed_ms) ORDER BY place),'[]'),
  coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'points',pairs*10,'place',place) ORDER BY place),'[]')
 INTO progress,standings FROM ranked;
 END IF;
 SELECT o.* INTO outcome FROM public.qwiz_fixture_captain_outcomes o WHERE (o.room_id,o.card_position)=(r.id,b.card_position);
 RETURN jsonb_build_object('room_id',r.id,'mode',b.mode,'adaptive',a.settings->'adaptive_team_size'='true'::jsonb,
  'secret',CASE WHEN b.mode='sequence_memory' THEN public.qwiz_fixture_secret_detail(r.id,a.card_position,(mine->>'player_id')::uuid,at) END,'settlement_due',b.awarded_at IS NULL AND at>=r.ends_at AND NOT public.qwiz_party_paused(r.id),
  'vote_due',coalesce(outcome.bonus_pending,false) AND at>=r.ends_at AND NOT public.qwiz_party_paused(r.id),
  'ballot',CASE WHEN outcome.bonus_pending THEN public.qwiz_fixture_captain_ballot(r.id,(mine->>'player_id')::uuid,at) END,
  'now_us',(extract(epoch FROM at)*1000000)::bigint,'server_now',at,
  'start_us',(extract(epoch FROM b.started_at)*1000000)::bigint,'started_at',b.started_at,'ends_at',r.ends_at,
  'card_position',a.card_position,'awarded_at',b.awarded_at,'running',b.awarded_at IS NULL AND at<r.ends_at
   AND NOT public.qwiz_party_paused(r.id),'players',progress,'teams',coalesce(outcome.ranking,standings),'mine',mine,
  'winner_team',b.winner_team,'bonus_pending',coalesce(outcome.bonus_pending,false),'awards',coalesce((
   SELECT jsonb_agg(jsonb_build_object('team_id',x.team_id,'title',x.title,'credits',x.credits) ORDER BY x.team_id,x.code)
    FROM public.qwiz_arcade_achievements x WHERE (x.room_id,x.card_position)=(r.id,b.card_position)),'[]'),
  'board',public.qwiz_fixture_captain_board(own));
END
$read$;

CREATE FUNCTION public.qwiz_fixture_captain_lock(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $lock$
DECLARE at timestamptz; ids uuid[]; r public.org_next_rooms%rowtype;
 a public.qwiz_room_activity%rowtype; b public.qwiz_arcade_runs%rowtype; m public.qwiz_arcade_memory_players%rowtype;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN jsonb_build_object('error','denied'); END IF;
 at:=clock_timestamp();
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('error','session'); END IF;
 SELECT * INTO r FROM public.org_next_rooms x WHERE x.id=p_room;
 IF p_sub=r.owner_id THEN RETURN jsonb_build_object('error','denied'); END IF;
 SELECT x.* INTO a FROM public.qwiz_room_activity x JOIN public.qwiz_fixture_prepared_rooms z ON z.room_id=x.room_id
  WHERE x.room_id=p_room AND r.phase='intermission' AND x.kind IN ('duel','bonus')
    AND x.settings->>'arcade_mode'='captain' AND x.card_position=(z.captain_config->>'card')::int;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','closed'); END IF;
 SELECT run.* INTO b FROM public.qwiz_arcade_runs run WHERE (run.room_id,run.card_position)=(r.id,a.card_position) AND run.mode='captain';
 IF NOT FOUND OR b.awarded_at IS NOT NULL OR r.ends_at IS NULL OR at<b.started_at OR at>=r.ends_at
    OR public.qwiz_party_paused(p_room) THEN RETURN jsonb_build_object('error','closed'); END IF;
 SELECT array_agg(v.id) INTO ids FROM (
   SELECT p.id FROM public.org_next_players p WHERE p.room_id=p_room AND p.user_id=p_sub
   UNION SELECT d.player_id FROM public.qwiz_player_device_access d WHERE d.room_id=p_room AND d.user_id=p_sub
 ) v;
 IF coalesce(cardinality(ids),0)<>1 THEN RETURN jsonb_build_object('error','denied'); END IF;
 SELECT board.* INTO m FROM public.qwiz_arcade_memory_players board JOIN public.org_next_players p
  ON (p.room_id,p.id,p.team_id)=(board.room_id,board.player_id,board.team_id)
  WHERE (board.room_id,board.card_position,board.player_id)=(p_room,a.card_position,ids[1]) FOR UPDATE OF board;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','denied'); END IF;
 RETURN jsonb_build_object('now_us',(extract(epoch FROM at)*1000000)::bigint,'card_position',a.card_position,
  'player_id',m.player_id,'board',public.qwiz_fixture_captain_board(m));
END
$lock$;

CREATE FUNCTION public.qwiz_fixture_captain_save(p_room uuid,p_card int,p_player uuid,p_matched jsonb,
  p_first int,p_second int,p_hide bigint,p_moves int,p_complete bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $save$
BEGIN
 UPDATE public.qwiz_arcade_memory_players m SET matched=p_matched,first_tile=p_first,second_tile=p_second,moves=p_moves,
  hide_until=to_timestamp(p_hide::double precision/1000000),
  completed_at=to_timestamp(p_complete::double precision/1000000)
 WHERE (m.room_id,m.card_position,m.player_id)=(p_room,p_card,p_player) AND m.completed_at IS NULL;
 RETURN FOUND;
END
$save$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_captain_open(uuid,bool),
 public.qwiz_fixture_captain_board(public.qwiz_arcade_memory_players),public.qwiz_fixture_captain_read(text,uuid,uuid,bigint,boolean),
 public.qwiz_fixture_captain_lock(uuid,uuid,uuid,bigint),public.qwiz_fixture_captain_save(uuid,int,uuid,jsonb,int,int,bigint,int,bigint)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_captain_open(uuid,bool),public.qwiz_fixture_captain_read(text,uuid,uuid,bigint,boolean),
 public.qwiz_fixture_captain_lock(uuid,uuid,uuid,bigint),public.qwiz_fixture_captain_save(uuid,int,uuid,jsonb,int,int,bigint,int,bigint)
 TO qwiz_fixture_answer_runtime;

-- Rules and active duel are both intermission; notify existing subscribers
-- when the activity changes without a room-phase change. No tile payload.
CREATE TRIGGER qwiz_fixture_event_captain_activity
 AFTER INSERT OR UPDATE ON public.qwiz_room_activity FOR EACH ROW
 WHEN (NEW.settings->>'arcade_mode' IN ('captain','sequence_memory','tug')
    OR NEW.settings->'queued_settings'->>'arcade_mode' IN ('captain','sequence_memory','tug'))
 EXECUTE FUNCTION public.qwiz_fixture_log_event('room_id');

-- Both the final valid flip and an existing deadline read reach this locked
-- snapshot. The same room lock serializes the final flip and deadline.
CREATE FUNCTION public.qwiz_fixture_captain_settlement(p_room uuid,p_manual_tug boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $settle$
DECLARE r public.org_next_rooms%rowtype; a public.qwiz_room_activity%rowtype;
 b public.qwiz_arcade_runs%rowtype; cfg jsonb; teams jsonb; all_done boolean;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM public.org_next_rooms x WHERE x.id=p_room;
 IF r.phase<>'intermission' OR r.ends_at IS NULL OR public.qwiz_party_paused(p_room) THEN RETURN NULL; END IF;
 SELECT x.* INTO a FROM public.qwiz_room_activity x WHERE x.room_id=p_room
  AND x.kind IN ('duel','bonus') AND x.settings->>'arcade_mode' IN ('captain','sequence_memory','tug');
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT z.captain_config INTO cfg FROM public.qwiz_fixture_prepared_rooms z WHERE z.room_id=p_room;
 IF coalesce(cfg->>'mode','captain') IS DISTINCT FROM a.settings->>'arcade_mode' OR (cfg->>'card')::int IS DISTINCT FROM a.card_position THEN RETURN NULL; END IF;
 SELECT run.* INTO b FROM public.qwiz_arcade_runs run WHERE (run.room_id,run.card_position)=(p_room,a.card_position)
  AND run.mode=a.settings->>'arcade_mode' AND run.awarded_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF b.mode='tug' THEN
   IF NOT p_manual_tug AND clock_timestamp()<r.ends_at THEN RETURN NULL; END IF;
   teams:=public.qwiz_fixture_tug_totals(p_room,a.card_position); all_done:=p_manual_tug;
 ELSIF b.mode='sequence_memory' THEN
   SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'position',t.position,'members',t.members,
     'scoring_members',t.scoring_members,'active',t.active,'sum',t.sum) ORDER BY t.position,t.id),bool_and(t.active=t.eligible) AND sum(t.eligible)>0
   INTO teams,all_done FROM public.qwiz_fixture_secret_teams(p_room,a.card_position) t;
 ELSE
 WITH roster AS (
   SELECT m.team_id,count(*) AS members FROM public.qwiz_fixture_captain_members m
   WHERE (m.room_id,m.card_position)=(p_room,a.card_position) GROUP BY m.team_id
 )
 SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'position',t.position,'members',ro.members,
  'pairs',jsonb_array_length(m.matched)/2,'moves',m.moves,'completed_us',(extract(epoch FROM m.completed_at)*1000000)::bigint)
  ORDER BY t.position,t.id),bool_and(m.completed_at IS NOT NULL)
 INTO teams,all_done FROM public.qwiz_arcade_memory_players m
 JOIN public.org_next_teams t ON (t.room_id,t.id)=(m.room_id,m.team_id)
 JOIN roster ro ON ro.team_id=t.id WHERE (m.room_id,m.card_position)=(p_room,a.card_position);
 END IF;
 IF teams IS NULL OR (NOT all_done AND clock_timestamp()<r.ends_at) THEN RETURN NULL; END IF;
 RETURN cfg||jsonb_build_object('start_us',(extract(epoch FROM b.started_at)*1000000)::bigint,'teams',teams);
END
$settle$;

CREATE FUNCTION public.qwiz_fixture_captain_commit(p_room uuid,p_card int,p_winner uuid,p_points int,p_ranking jsonb,p_pending bool)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $commit$
DECLARE at timestamptz:=clock_timestamp(); x record; run_mode text;
BEGIN
 IF p_points NOT BETWEEN 0 AND 200 OR EXISTS(
  SELECT FROM jsonb_to_recordset(p_ranking) AS v(id uuid) WHERE NOT EXISTS(
   SELECT FROM public.org_next_teams t WHERE (t.room_id,t.id)=(p_room,v.id)))
 THEN RETURN false; END IF;
 UPDATE public.qwiz_arcade_runs b SET awarded_at=at,winner_team=p_winner
 WHERE (b.room_id,b.card_position)=(p_room,p_card) AND b.mode IN ('captain','sequence_memory','tug') AND b.awarded_at IS NULL RETURNING b.mode INTO run_mode;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO public.qwiz_fixture_captain_outcomes VALUES(p_room,p_card,p_ranking,p_pending);
 IF p_winner IS NOT NULL THEN
   UPDATE public.org_next_teams SET score=score+p_points WHERE (room_id,id)=(p_room,p_winner);
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing captain winner team'; END IF;
   PERFORM public.qwiz_arcade_award(p_room,p_card,p_winner,run_mode||'_win',CASE run_mode WHEN 'tug' THEN 'Мастера тапов' WHEN 'sequence_memory' THEN 'Хранители кода' ELSE 'Мастера памяти' END,15);
 END IF;
 FOR x IN SELECT v.id,v.active FROM jsonb_to_recordset(p_ranking) AS v(id uuid,active int) WHERE active>0 LOOP
   PERFORM public.qwiz_arcade_award(p_room,p_card,x.id,'participant','Команда в деле',5);
   IF run_mode IN ('sequence_memory','tug') AND x.active>=3 THEN PERFORM public.qwiz_arcade_award(p_room,p_card,x.id,'coordinated','Слаженная команда',8); END IF;
 END LOOP;
 -- Drives the existing room notification, with no board data in the event.
 UPDATE public.org_next_rooms r SET ends_at=at+make_interval(secs=>CASE WHEN p_pending
   THEN (z.captain_config->>'bonus_vote_seconds')::int ELSE 7 END)
 FROM public.qwiz_fixture_prepared_rooms z WHERE r.id=p_room AND z.room_id=r.id;
 IF run_mode='tug' AND NOT p_pending THEN PERFORM public.qwiz_advance_room(p_room,'next'); END IF;
 RETURN true;
END
$commit$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_captain_settlement(uuid,boolean),public.qwiz_fixture_captain_commit(uuid,int,uuid,int,jsonb,bool)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_captain_settlement(uuid,boolean),public.qwiz_fixture_captain_commit(uuid,int,uuid,int,jsonb,bool)
 TO qwiz_fixture_answer_runtime;

CREATE TABLE public.qwiz_fixture_captain_ballots(
 room_id uuid NOT NULL,card_position int NOT NULL,player_id uuid NOT NULL,
 stage text NOT NULL CHECK(stage IN ('strategy','option')),choice text NOT NULL,
 PRIMARY KEY(room_id,card_position,player_id,stage),
 FOREIGN KEY(room_id,card_position,player_id) REFERENCES public.qwiz_fixture_captain_members(room_id,card_position,player_id)
);

-- Aggregate ballots once. Only the matching authenticated voter receives
-- their own selection; public readers get counts and no player identifiers.
CREATE FUNCTION public.qwiz_fixture_captain_ballot(p_room uuid,p_player uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql SET search_path TO '' AS $ballot$
 WITH scope AS MATERIALIZED(
  SELECT b.room_id,b.card_position,b.winner_team,b.awarded_at,o.ranking,
   (z.captain_config->>'bonus_vote_seconds')::int AS seconds
  FROM public.org_next_rooms r JOIN public.qwiz_room_activity a ON a.room_id=r.id
  JOIN public.qwiz_arcade_runs b USING(room_id,card_position)
  JOIN public.qwiz_fixture_captain_outcomes o USING(room_id,card_position)
  JOIN public.qwiz_fixture_prepared_rooms z USING(room_id)
  WHERE r.id=p_room AND r.phase='intermission' AND a.kind IN ('duel','bonus') AND b.mode IN ('captain','sequence_memory','tug')
    AND o.bonus_pending AND b.winner_team IS NOT NULL AND b.awarded_at IS NOT NULL
    AND NOT public.qwiz_party_paused(r.id)
 ), electorate AS MATERIALIZED(
  SELECT m.player_id FROM scope s JOIN public.qwiz_fixture_captain_members m
   ON (m.room_id,m.card_position,m.team_id)=(s.room_id,s.card_position,s.winner_team)
 ), slots AS MATERIALIZED(
   SELECT b.player_id,b.stage,b.choice FROM scope s JOIN public.qwiz_fixture_captain_ballots b USING(room_id,card_position)
   JOIN electorate e USING(player_id)
 ), summary AS (
  SELECT coalesce(jsonb_object_agg(c.choice,c.n),'{}') AS counts FROM
  (SELECT choice,count(*) AS n FROM slots GROUP BY choice) c
 )
 SELECT jsonb_build_object('card',s.card_position,'winner',s.winner_team,'rival',rival.id,'target_name',rival.name,
  'viewer',(SELECT e.player_id FROM electorate e WHERE e.player_id=p_player),
  'members',(SELECT count(*) FROM electorate),'seconds',s.seconds,
  'elapsed',(extract(epoch FROM p_at-s.awarded_at)*1000000)::bigint,'counts',summary.counts,
  'my_strategy',(SELECT choice FROM slots WHERE player_id=p_player AND stage='strategy'),
  'my_effect',(SELECT choice FROM slots WHERE player_id=p_player AND stage='option'),
  'strategy_end',s.awarded_at+make_interval(secs=>((s.seconds::bigint*46+99)/100)::int),
  'full_end',s.awarded_at+make_interval(secs=>s.seconds))
 FROM scope s CROSS JOIN summary LEFT JOIN LATERAL (
   SELECT t.id,t.name FROM jsonb_array_elements(s.ranking) WITH ORDINALITY AS x(v,pos)
   JOIN public.org_next_teams t ON t.id=(x.v->>'id')::uuid AND t.room_id=p_room
   WHERE t.id<>s.winner_team ORDER BY x.pos LIMIT 1
 ) rival ON true
$ballot$;

CREATE FUNCTION public.qwiz_fixture_captain_vote_lock(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $lock$
DECLARE at timestamptz; ids uuid[]; v jsonb;
BEGIN
 IF NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN jsonb_build_object('error','denied'); END IF;
 at:=clock_timestamp();
 IF p_sub IS NOT NULL THEN
  IF p_exp IS NULL OR at>=to_timestamp(p_exp::double precision)
    OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
  THEN RETURN jsonb_build_object('error','session'); END IF;
  IF EXISTS(SELECT FROM public.org_next_rooms r WHERE r.id=p_room AND r.owner_id=p_sub)
  THEN RETURN jsonb_build_object('error','denied'); END IF;
  SELECT array_agg(voter.id) INTO ids FROM (
    SELECT p.id FROM public.org_next_players p WHERE p.room_id=p_room AND p.user_id=p_sub
    UNION SELECT d.player_id FROM public.qwiz_player_device_access d WHERE d.room_id=p_room AND d.user_id=p_sub
  ) voter;
  IF coalesce(cardinality(ids),0)<>1 THEN RETURN jsonb_build_object('error','denied'); END IF;
 END IF;
 v:=public.qwiz_fixture_captain_ballot(p_room,ids[1],at);
 IF p_sub IS NOT NULL AND v IS NOT NULL AND v->>'viewer' IS NULL
 THEN RETURN jsonb_build_object('error','denied'); END IF;
 RETURN jsonb_build_object('ballot',v);
END
$lock$;

CREATE FUNCTION public.qwiz_fixture_captain_vote_save(p_room uuid,p_card int,p_player uuid,p_stage text,p_choice text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $save$
BEGIN
 INSERT INTO public.qwiz_fixture_captain_ballots VALUES(p_room,p_card,p_player,p_stage,p_choice)
 ON CONFLICT(room_id,card_position,player_id,stage) DO UPDATE SET choice=excluded.choice;
 RETURN public.qwiz_fixture_captain_ballot(p_room,p_player,clock_timestamp());
END
$save$;

CREATE FUNCTION public.qwiz_fixture_captain_vote_close(p_room uuid,p_card int,p_effect text,p_target uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $close$
DECLARE target_round int;
BEGIN
 UPDATE public.qwiz_fixture_captain_outcomes o SET bonus_pending=false
 WHERE (o.room_id,o.card_position)=(p_room,p_card) AND o.bonus_pending;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_effect IS NOT NULL AND p_target IS NOT NULL THEN
   SELECT x.pos::int-1 INTO target_round FROM public.qwiz_room_builds b,
     jsonb_array_elements(b.timeline) WITH ORDINALITY x(v,pos)
     WHERE b.room_id=p_room AND x.pos>p_card+1 AND x.v->>'type'='round' ORDER BY x.pos LIMIT 1;
   IF target_round IS NULL THEN RAISE EXCEPTION 'Missing target round for captain bonus'; END IF;
   INSERT INTO public.qwiz_round_boosts(room_id,card_position,team_id,choice,round_index)
   VALUES(p_room,p_card,p_target,p_effect,target_round);
 END IF;
 UPDATE public.org_next_rooms SET ends_at=clock_timestamp()+interval '7 seconds' WHERE id=p_room;
 IF EXISTS(SELECT FROM public.qwiz_arcade_runs v WHERE (v.room_id,v.card_position)=(p_room,p_card) AND v.mode='tug') THEN
   PERFORM public.qwiz_advance_room(p_room,'next');
 END IF;
 RETURN true;
END
$close$;

CREATE FUNCTION public.qwiz_fixture_captain_next(p_room uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $next$
DECLARE r public.org_next_rooms%rowtype; follow jsonb; question jsonb; ix int;
BEGIN
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR r.phase<>'intermission' OR public.qwiz_party_paused(p_room) THEN RETURN false; END IF;
 SELECT b.timeline->(a.card_position+1) INTO follow FROM public.qwiz_room_activity a
  JOIN public.qwiz_room_builds b USING(room_id)
  JOIN public.qwiz_fixture_captain_outcomes o USING(room_id,card_position)
  WHERE a.room_id=p_room AND a.kind IN ('duel','bonus') AND a.settings->>'arcade_mode' IN ('captain','sequence_memory','tug') AND NOT o.bonus_pending;
 IF NOT FOUND OR follow->>'type' IS DISTINCT FROM 'round' THEN RETURN false; END IF;
 ix:=(follow->>'first_question')::int;
 SELECT q.questions->ix INTO question FROM public.org_next_quizzes q WHERE q.id=r.quiz_id;
 IF ix IS DISTINCT FROM r.question_index+1 OR question IS NULL THEN RETURN false; END IF;
 UPDATE public.org_next_rooms SET phase='countdown',question_index=ix,ends_at=clock_timestamp()+interval '5 seconds' WHERE id=p_room;
 DELETE FROM public.qwiz_room_activity WHERE room_id=p_room;
 RETURN true;
END
$next$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_captain_ballot(uuid,uuid,timestamptz),
 public.qwiz_fixture_captain_vote_lock(uuid,uuid,uuid,bigint),public.qwiz_fixture_captain_vote_save(uuid,int,uuid,text,text),
 public.qwiz_fixture_captain_vote_close(uuid,int,text,uuid),public.qwiz_fixture_captain_next(uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_captain_vote_lock(uuid,uuid,uuid,bigint),
 public.qwiz_fixture_captain_vote_save(uuid,int,uuid,text,text),public.qwiz_fixture_captain_vote_close(uuid,int,text,uuid),
 public.qwiz_fixture_captain_next(uuid) TO qwiz_fixture_answer_runtime;

-- Private per-player geo receipts are in this same public UUID room, not stand rooms.
CREATE TABLE public.qwiz_fixture_geo_receipts(
 room_id uuid NOT NULL REFERENCES public.org_next_rooms(id) ON DELETE CASCADE,
 player_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,
 key bytea NOT NULL CHECK(octet_length(key)=16), request jsonb NOT NULL,response jsonb NOT NULL,
 PRIMARY KEY(room_id,player_id,key));
ALTER TABLE public.qwiz_fixture_geo_receipts ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.qwiz_fixture_geo_catalog() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.qwiz_geo_regions g
$$;
CREATE FUNCTION public.qwiz_fixture_geo_context(p_room uuid,p_sub uuid,p_sid uuid,p_exp bigint,p_write bool,p_key bytea)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE r public.org_next_rooms%rowtype;a public.qwiz_room_activity%rowtype;g public.qwiz_geo_runs%rowtype;cfg jsonb;
 p uuid;ids uuid[];at timestamptz;receipt jsonb;frozen bigint;stopped timestamptz;started timestamptz;history jsonb:='[]';
BEGIN
 IF p_write AND NOT public.qwiz_fixture_lock_answer_room(p_room) THEN RETURN jsonb_build_object('error','denied'); END IF;
 at:=clock_timestamp();
 IF at>=to_timestamp(p_exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(p_sid,p_sub,at)
 THEN RETURN jsonb_build_object('error','session'); END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE id=p_room;
 SELECT array_agg(x.id) INTO ids FROM public.org_next_players x WHERE x.room_id=p_room AND x.team_id IS NOT NULL
 AND (x.user_id=p_sub OR EXISTS(SELECT FROM public.qwiz_player_device_access d WHERE (d.room_id,d.player_id,d.user_id)=(p_room,x.id,p_sub)));
 IF cardinality(ids) IS DISTINCT FROM 1 THEN RETURN jsonb_build_object('error','denied'); END IF;
 p:=ids[1];
 IF p_key IS NOT NULL THEN
  SELECT jsonb_build_object('request',v.request,'response',v.response) INTO receipt FROM public.qwiz_fixture_geo_receipts v
    WHERE (v.room_id,v.player_id,v.key)=(p_room,p,p_key);
  IF FOUND THEN RETURN jsonb_build_object('receipt',receipt); END IF;
 END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF r.phase IS DISTINCT FROM 'intermission' OR a.kind IS DISTINCT FROM 'round' OR a.settings->>'arcade_mode' IS DISTINCT FROM 'russia_map'
 THEN RETURN jsonb_build_object('active',false); END IF;
 SELECT z.config,z.started_at INTO cfg,started FROM public.qwiz_fixture_geo_cards z
   WHERE (z.room_id,z.card_position)=(p_room,a.card_position);
 IF started IS NULL THEN RETURN jsonb_build_object('error','unsupported'); END IF;
 IF NOT public.qwiz_geo_player_eligible(p_room,p,a.card_position,a.entered_at,a.settings) THEN RETURN jsonb_build_object('active',false,'eligible',false);END IF;
 SELECT * INTO g FROM public.qwiz_geo_runs x WHERE (x.room_id,x.player_id,x.card_position)=(p_room,p,a.card_position);
 -- Match the original history contract: assigned tasks count, even if the
 -- player never answered them. Do this only for first materialization.
 IF p_write AND g.room_id IS NULL THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('region',t.value->>'region','mode',t.value->>'mode')),'[]')
     INTO history FROM public.qwiz_geo_runs old
     CROSS JOIN LATERAL jsonb_array_elements(old.tasks) t
     WHERE old.room_id=p_room AND old.player_id=p AND old.card_position<a.card_position;
 END IF;
 SELECT remaining_ms,paused_at INTO frozen,stopped FROM public.qwiz_room_pauses WHERE room_id=p_room;
 at:=coalesce(stopped,at);
 RETURN jsonb_build_object('active',true,'cfg',cfg,'player',p,'tasks',g.tasks,'history',history,'index',coalesce(g.current_index,0),
 'score',coalesce(g.score,0),'correct',coalesce(g.correct_count,0),'updated_us',(extract(epoch FROM coalesce(g.updated_at,at))*1000000)::bigint,
 'now_us',(extract(epoch FROM at)*1000000)::bigint,'generation',(extract(epoch FROM started)*1000000)::bigint,'paused',frozen IS NOT NULL,
 'remaining',greatest(0,coalesce(ceil(frozen/1000.0)::int,ceil(extract(epoch FROM a.entered_at+make_interval(secs=>(cfg->>'duration')::int)-at))::int)));
END $$;
CREATE FUNCTION public.qwiz_fixture_geo_save(pr uuid,pp uuid,pc int,tasks_new jsonb,idx int,points int,hits int,updated_us bigint,delta int,check_finish boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE ts timestamptz:=timestamptz 'epoch'+(updated_us/1000000)*interval '1 second'+(updated_us%1000000)*interval '1 microsecond';
BEGIN
 IF tasks_new IS NOT NULL THEN
   INSERT INTO public.qwiz_geo_runs(room_id,player_id,card_position,tasks,current_index,score,correct_count,updated_at)
     VALUES(pr,pp,pc,tasks_new,idx,points,hits,ts);
 ELSE
   UPDATE public.qwiz_geo_runs SET current_index=idx,score=points,correct_count=hits,updated_at=ts
    WHERE (room_id,player_id,card_position)=(pr,pp,pc);
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing geography run'; END IF;
 END IF;
 IF delta>0 THEN UPDATE public.org_next_teams t SET score=t.score+delta FROM public.org_next_players p
   WHERE (p.room_id,p.id)=(pr,pp) AND (t.room_id,t.id)=(pr,p.team_id);
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing team'; END IF;
 END IF;
 IF check_finish AND public.qwiz_stage_everyone_done(pr) THEN PERFORM public.qwiz_advance_room(pr,'next'); END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.qwiz_fixture_geo_record(pr uuid, pp uuid,k bytea,req jsonb,res jsonb) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 INSERT INTO public.qwiz_fixture_geo_receipts(room_id,player_id,key,request,response) VALUES(pr,pp,k,req,res)
$$;
CREATE FUNCTION public.qwiz_fixture_geo_projection(code_in text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT coalesce((SELECT jsonb_build_object('active',true,'title',a.title,'count',z.config->'count','paused',p.room_id IS NOT NULL,
 'remaining',greatest(0,coalesce(ceil(p.remaining_ms/1000.0)::int,ceil(extract(epoch FROM a.entered_at+make_interval(secs=>(z.config->>'duration')::int)-clock_timestamp()))::int)),
 'players',counts.players,'answered',counts.answered,'correct',counts.correct)
 FROM public.org_next_rooms r JOIN public.qwiz_room_activity a ON a.room_id=r.id JOIN public.qwiz_fixture_geo_cards z ON (z.room_id,z.card_position)=(r.id,a.card_position)
 LEFT JOIN public.qwiz_room_pauses p ON p.room_id=r.id
 CROSS JOIN LATERAL(SELECT count(*) players,coalesce(sum(g.current_index),0) answered,coalesce(sum(g.correct_count),0) correct
   FROM public.qwiz_geo_runs g WHERE (g.room_id,g.card_position)=(r.id,a.card_position)) counts
 WHERE r.code=code_in AND r.phase='intermission' AND a.kind='round' AND a.settings->>'arcade_mode'='russia_map'
 AND z.started_at IS NOT NULL),jsonb_build_object('active',false))
$$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_geo_catalog(),public.qwiz_fixture_geo_context(uuid,uuid,uuid,bigint,bool,bytea),
 public.qwiz_fixture_geo_save(uuid,uuid,int,jsonb,int,int,int,bigint,int,boolean),public.qwiz_fixture_geo_record(uuid,uuid,bytea,jsonb,jsonb),
 public.qwiz_fixture_geo_projection(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_geo_catalog(),public.qwiz_fixture_geo_context(uuid,uuid,uuid,bigint,bool,bytea),
 public.qwiz_fixture_geo_save(uuid,uuid,int,jsonb,int,int,int,bigint,int,boolean),public.qwiz_fixture_geo_record(uuid,uuid,bytea,jsonb,jsonb),
 public.qwiz_fixture_geo_projection(text) TO qwiz_fixture_answer_runtime;
CREATE TRIGGER qwiz_fixture_event_geo_activity AFTER UPDATE ON public.qwiz_room_activity FOR EACH ROW
 WHEN (NEW.settings->>'arcade_mode'='russia_map' OR NEW.settings->'queued_settings'->>'arcade_mode'='russia_map'
    OR OLD.settings->>'arcade_mode'='russia_map') EXECUTE FUNCTION public.qwiz_fixture_log_event('room_id');

-- The cutoff/generation is immutable across pauses; entered_at is the adjustable stage clock.
CREATE FUNCTION public.qwiz_fixture_geo_begin() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 UPDATE public.qwiz_fixture_geo_cards SET started_at=NEW.entered_at
 WHERE (room_id,card_position)=(NEW.room_id,NEW.card_position) AND started_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid geography visit'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_geo_begin() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER qwiz_fixture_geo_begin AFTER UPDATE ON public.qwiz_room_activity FOR EACH ROW
 WHEN(OLD.kind='card_intro' AND NEW.kind='round' AND NEW.settings->>'arcade_mode'='russia_map')
 EXECUTE FUNCTION public.qwiz_fixture_geo_begin();
