-- Disposable public-schema fixture, catalog captured 2026-12-18.
-- Only ordinary-answer paths are exercised. External foreign-key targets
-- are minimal identity stubs; production triggers/policies are not cloned.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'qwiz_geo_stand' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'fixture refused'; END IF;
END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE public.qwiz_student_accounts(id uuid PRIMARY KEY);
CREATE TABLE public.qwiz_bank(id uuid PRIMARY KEY);
CREATE TABLE public.qwiz_builds(id uuid PRIMARY KEY);
CREATE TABLE public.qwiz_roulette_rounds(room_id uuid,card_position integer,PRIMARY KEY(room_id,card_position));
CREATE TABLE public.qwiz_rust_public_answer_fixture(marker boolean PRIMARY KEY CHECK(marker));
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
COMMIT;
