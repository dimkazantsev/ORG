-- Synthetic ordinary-question authority. Never apply to production.
CREATE SCHEMA IF NOT EXISTS qwiz_round_stand;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.rooms(
 id uuid PRIMARY KEY, phase text NOT NULL, generation text NOT NULL, question_index int NOT NULL,
 paused bool NOT NULL DEFAULT false, deadline_us bigint, cinema_wait_us bigint, flag_unlock_us bigint,
 question jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.teams(
 room uuid NOT NULL REFERENCES qwiz_round_stand.rooms(id), id bigint NOT NULL, score int NOT NULL DEFAULT 0,
 PRIMARY KEY(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.players(
 room uuid NOT NULL, id bigint NOT NULL, team bigint NOT NULL, eligible bool NOT NULL,
 cut_seconds int NOT NULL DEFAULT 0 CHECK(cut_seconds BETWEEN 0 AND 120),
 blind_indices int[], PRIMARY KEY(room,id), FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.access(
 room uuid NOT NULL,user_id text NOT NULL,player bigint NOT NULL,
 PRIMARY KEY(room,user_id), FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.answers(
 room uuid NOT NULL, player bigint NOT NULL, question_index int NOT NULL, generation text NOT NULL,
 choice int NOT NULL, correct bool NOT NULL, points int NOT NULL, response jsonb NOT NULL,
 PRIMARY KEY(room,player,question_index),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.phase_events(
 room uuid NOT NULL,generation text NOT NULL,question_index int NOT NULL,entered_us bigint NOT NULL,
 PRIMARY KEY(room,generation,question_index)
);
CREATE COLLATION IF NOT EXISTS qwiz_round_stand.answer_text (provider=icu,locale='en-US');
CREATE OR REPLACE FUNCTION qwiz_round_stand.normalize(p_text text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $fixture$
 select regexp_replace(lower(btrim(coalesce(p_text,'')) COLLATE qwiz_round_stand.answer_text),'\s+',' ','g')
$fixture$;


-- An explicit opt-in; existing rooms without display metadata stay on legacy.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.display(
 room uuid PRIMARY KEY REFERENCES qwiz_round_stand.rooms(id),code text NOT NULL UNIQUE,
 title text NOT NULL,total int NOT NULL CHECK(total>0),owner_id text NOT NULL,show_projector bool NOT NULL DEFAULT false,
 pause_remaining_us bigint CHECK(pause_remaining_us>=0)
);
-- Monotonic host-command revision (stand only; no production migration).
ALTER TABLE qwiz_round_stand.display ADD COLUMN IF NOT EXISTS control_epoch bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.team_display(
 room uuid NOT NULL,id bigint NOT NULL,public_id uuid NOT NULL,position int NOT NULL,name text NOT NULL,
 PRIMARY KEY(room,id), UNIQUE(room,position), UNIQUE(room,public_id),
 FOREIGN KEY(room,id) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.player_display(
 room uuid NOT NULL,id bigint NOT NULL,public_id uuid NOT NULL,nickname text NOT NULL,
 PRIMARY KEY(room,id), UNIQUE(room,public_id),
 FOREIGN KEY(room,id) REFERENCES qwiz_round_stand.players(room,id)
);

-- A separate, explicit timer opt-in. Same-round successor edges are supplied
-- by the synthetic harness, never inferred at a card/round boundary.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.clock_rooms(
 room uuid PRIMARY KEY REFERENCES qwiz_round_stand.rooms(id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.clock_next(
 room uuid NOT NULL REFERENCES qwiz_round_stand.clock_rooms(room),
 generation text NOT NULL CHECK(length(generation) BETWEEN 1 AND 80),
 question_index int NOT NULL CHECK(question_index BETWEEN 0 AND 2147483646),
 next_generation text NOT NULL CHECK(length(next_generation) BETWEEN 1 AND 80 AND next_generation<>generation),
 question jsonb NOT NULL CHECK(jsonb_typeof(question)='object'),
 PRIMARY KEY(room,generation,question_index), UNIQUE(room,next_generation)
);
CREATE OR REPLACE FUNCTION qwiz_round_stand.wake_ordinary_room() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fixture$
BEGIN
 IF EXISTS(SELECT FROM qwiz_round_stand.clock_rooms WHERE room=NEW.id) THEN
  PERFORM pg_catalog.pg_notify('qwiz_ordinary_clock_v1',NEW.id::text);
 END IF;
 RETURN NULL;
END
$fixture$;
CREATE OR REPLACE FUNCTION qwiz_round_stand.wake_ordinary_edge() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fixture$
BEGIN
 PERFORM pg_catalog.pg_notify('qwiz_ordinary_clock_v1',(CASE WHEN TG_OP='DELETE' THEN OLD.room ELSE NEW.room END)::text);
 RETURN NULL;
END
$fixture$;
DROP TRIGGER IF EXISTS wake_ordinary_room ON qwiz_round_stand.rooms;
CREATE TRIGGER wake_ordinary_room AFTER UPDATE OF phase,generation,question_index,paused,deadline_us,cinema_wait_us,flag_unlock_us,question
ON qwiz_round_stand.rooms FOR EACH ROW WHEN (OLD IS DISTINCT FROM NEW)
EXECUTE FUNCTION qwiz_round_stand.wake_ordinary_room();
DROP TRIGGER IF EXISTS wake_ordinary_binding ON qwiz_round_stand.clock_rooms;
CREATE TRIGGER wake_ordinary_binding AFTER INSERT OR DELETE ON qwiz_round_stand.clock_rooms
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.wake_ordinary_edge();
DROP TRIGGER IF EXISTS wake_ordinary_next ON qwiz_round_stand.clock_next;
CREATE TRIGGER wake_ordinary_next AFTER INSERT OR UPDATE OR DELETE ON qwiz_round_stand.clock_next
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.wake_ordinary_edge();

-- Explicit complete, basic-round snapshot opt-in for rewind. No production DDL.
-- An importer must attest that external bonuses and effects are absent.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.rewind_rooms(
 room uuid PRIMARY KEY REFERENCES qwiz_round_stand.clock_rooms(room),
 external_effects_absent bool NOT NULL CHECK(external_effects_absent)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.rewind_questions(
 room uuid NOT NULL REFERENCES qwiz_round_stand.rewind_rooms(room),
 question_index int NOT NULL CHECK(question_index BETWEEN 0 AND 2147483646),
 question jsonb NOT NULL CHECK(jsonb_typeof(question)='object'),
 PRIMARY KEY(room,question_index)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.rewind_wallets(
 room uuid NOT NULL,team bigint NOT NULL,credits int NOT NULL CHECK(credits>=0),
 PRIMARY KEY(room,team),FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.rewind_achievements(
 room uuid NOT NULL,team bigint NOT NULL,code text NOT NULL,
 credits int NOT NULL CHECK(credits>=0),
 PRIMARY KEY(room,team,code),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.rewind_wallets(room,team)
);
CREATE INDEX IF NOT EXISTS rewind_answers_range ON qwiz_round_stand.answers(room,question_index);

-- Opt-in timeline for basic ordinary cards. Unported activity types cannot
-- be admitted here. Saved questions and all rows are synthetic stand data.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.ordinary_cards(
 room uuid NOT NULL REFERENCES qwiz_round_stand.rewind_rooms(room),
 card int NOT NULL CHECK(card BETWEEN 0 AND 100000),
 kind text NOT NULL CHECK(kind IN ('round','finale','break','intro','team_stats','player_stats','secret','blitz','captain','roulette','noise','geography')),
 title text NOT NULL, icon text NOT NULL DEFAULT 'round',
 first_index int, last_index int,
 stats_seconds int NOT NULL DEFAULT 7 CHECK(stats_seconds BETWEEN 5 AND 10),
 lead_seconds int NOT NULL DEFAULT 5 CHECK(lead_seconds BETWEEN 1 AND 5),
 sound text NOT NULL DEFAULT 'fanfare',
 PRIMARY KEY(room,card),
 CHECK((kind='round' AND first_index IS NOT NULL AND last_index IS NOT NULL AND first_index>=0 AND last_index>=first_index)
 OR (kind IN ('finale','break','intro','team_stats','player_stats','secret','blitz','captain','roulette','noise','geography') AND first_index IS NULL AND last_index IS NULL))
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.ordinary_round_results(
 room uuid NOT NULL,card int NOT NULL,payload jsonb NOT NULL,
 PRIMARY KEY(room,card),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.ordinary_final_results(
 room uuid PRIMARY KEY REFERENCES qwiz_round_stand.rewind_rooms(room),
 payload jsonb NOT NULL
);

ALTER TABLE qwiz_round_stand.rooms ADD COLUMN IF NOT EXISTS countdown_seconds int NOT NULL DEFAULT 5 CHECK(countdown_seconds BETWEEN 1 AND 5);

-- Frozen run membership and measured server times for opted-in timeline
-- rooms. Existing stand rooms without ordinary_cards are unaffected.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.ordinary_runs(
 room uuid NOT NULL REFERENCES qwiz_round_stand.rewind_rooms(room),
 question_index int NOT NULL, generation text NOT NULL,
 started_us bigint NOT NULL, duration_seconds int NOT NULL CHECK(duration_seconds BETWEEN 10 AND 120),
 closed_us bigint CHECK(closed_us>=started_us),
 PRIMARY KEY(room,question_index),
 FOREIGN KEY(room,question_index) REFERENCES qwiz_round_stand.rewind_questions(room,question_index)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.ordinary_run_members(
 room uuid NOT NULL,question_index int NOT NULL,player bigint NOT NULL,team bigint NOT NULL,
 PRIMARY KEY(room,question_index,player),
 FOREIGN KEY(room,question_index) REFERENCES qwiz_round_stand.ordinary_runs(room,question_index) ON DELETE CASCADE,
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
ALTER TABLE qwiz_round_stand.answers ADD COLUMN IF NOT EXISTS answered_us bigint;
ALTER TABLE qwiz_round_stand.ordinary_round_results ADD COLUMN IF NOT EXISTS public_metrics jsonb;
ALTER TABLE qwiz_round_stand.player_display ADD COLUMN IF NOT EXISTS joined_us bigint NOT NULL DEFAULT 0;

-- Stand-only subset: preconfirmed random teams, preprovisioned guest subjects.
-- No student account registration, captain election or late new admission.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.lobby_admission(
 room uuid PRIMARY KEY REFERENCES qwiz_round_stand.rooms(id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.lobby_guests(
 room uuid NOT NULL REFERENCES qwiz_round_stand.lobby_admission(room),
 user_id text NOT NULL, PRIMARY KEY(room,user_id)
);
ALTER TABLE qwiz_round_stand.player_display ADD COLUMN IF NOT EXISTS group_name text NOT NULL DEFAULT '';

-- Active non-question card cursor; card changes are included in the room
-- generation/revision. No new browser RPC is introduced.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.ordinary_activity(
 room uuid PRIMARY KEY REFERENCES qwiz_round_stand.rewind_rooms(room),
 card int NOT NULL,kind text NOT NULL CHECK(kind IN ('break','intro','team_stats','player_stats','secret','blitz','captain','roulette','noise','geography')),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);

-- Prepared Secret Code, one card per admitted room. The legacy submit RPC has
-- no card/generation field, so multiple visits cannot safely share this route.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.secret_config(
 room uuid PRIMARY KEY, card int NOT NULL, template text NOT NULL, level int NOT NULL CHECK(level BETWEEN 1 AND 10),
 code text[] NOT NULL CHECK(cardinality(code) BETWEEN 2 AND 12),
 choices text[] NOT NULL CHECK(cardinality(choices) BETWEEN 2 AND 32 AND code <@ choices),
 answer_seconds int NOT NULL CHECK(answer_seconds BETWEEN 5 AND 600),
 rating_points int NOT NULL CHECK(rating_points BETWEEN 0 AND 10),
 bonus_percent int NOT NULL DEFAULT 70 CHECK(bonus_percent BETWEEN 5 AND 100),
 bonus_lead int NOT NULL DEFAULT 15 CHECK(bonus_lead BETWEEN 0 AND 200),
 bonus_min_points int NOT NULL DEFAULT 1 CHECK(bonus_min_points BETWEEN 1 AND 200),
 UNIQUE(room,card), FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.secret_runs(
 room uuid PRIMARY KEY,card int NOT NULL,stage text NOT NULL CHECK(stage IN ('intro','playing','settled')),
 started_us bigint,awarded_us bigint,winner bigint,bonus_pending bool NOT NULL DEFAULT false,
 ranking jsonb, UNIQUE(room,card),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.secret_config(room,card),
 CHECK((stage='intro' AND started_us IS NULL AND awarded_us IS NULL)
 OR (stage='playing' AND started_us IS NOT NULL AND awarded_us IS NULL)
 OR (stage='settled' AND started_us IS NOT NULL AND awarded_us IS NOT NULL AND ranking IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.secret_members(
 room uuid NOT NULL,card int NOT NULL,player bigint NOT NULL,team bigint NOT NULL,
 PRIMARY KEY(room,card,player),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.secret_runs(room,card),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.secret_answers(
 room uuid NOT NULL,card int NOT NULL,player bigint NOT NULL,answer text[] NOT NULL,
 exact int NOT NULL CHECK(exact>=0),points int NOT NULL CHECK(points IN (0,3,6,10)),
 PRIMARY KEY(room,card,player),
 FOREIGN KEY(room,card,player) REFERENCES qwiz_round_stand.secret_members(room,card,player)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.secret_awards(
 room uuid NOT NULL,card int NOT NULL,team bigint NOT NULL,code text NOT NULL,title text NOT NULL,
 credits int NOT NULL CHECK(credits BETWEEN 1 AND 40),
 PRIMARY KEY(room,card,team,code),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.secret_runs(room,card),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);

ALTER TABLE qwiz_round_stand.secret_config ADD COLUMN IF NOT EXISTS bonus_vote_seconds int NOT NULL DEFAULT 60 CHECK(bonus_vote_seconds BETWEEN 2 AND 2147480000);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.secret_ballots(
 room uuid NOT NULL, card int NOT NULL, player bigint NOT NULL,
 phase text NOT NULL CHECK(phase IN ('strategy','option')),
 choice text NOT NULL CHECK((phase='strategy' AND choice IN ('support','sabotage')) OR
 (phase='option' AND choice IN ('headstart','teamwork','momentum','time_fog','blind_zone','resource_intercept'))),
 PRIMARY KEY(room,card,player,phase),
 FOREIGN KEY(room,card,player) REFERENCES qwiz_round_stand.secret_members(room,card,player)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.secret_boost_decisions(
 room uuid NOT NULL,card int NOT NULL,choice text,target_team bigint,target_round int,
 applied bool NOT NULL DEFAULT false,
 PRIMARY KEY(room,card), FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.secret_runs(room,card),
 FOREIGN KEY(room,target_team) REFERENCES qwiz_round_stand.teams(room,id),
 CHECK((choice IS NULL AND target_team IS NULL AND target_round IS NULL) OR
 (choice IS NOT NULL AND target_team IS NOT NULL AND target_round IS NOT NULL))
);

-- Frozen, generation-scoped native bonus projection. Legacy player-level
-- penalties are untouched; these rows disappear on rewind with the run.
ALTER TABLE qwiz_round_stand.ordinary_run_members ADD COLUMN IF NOT EXISTS cut_micros bigint CHECK(cut_micros BETWEEN 0 AND 120000000);
ALTER TABLE qwiz_round_stand.ordinary_run_members ADD COLUMN IF NOT EXISTS blind_indices int[] CHECK(cardinality(blind_indices)=2);
ALTER TABLE qwiz_round_stand.ordinary_run_members ADD COLUMN IF NOT EXISTS penalty_remaining int CHECK(penalty_remaining BETWEEN 1 AND 3);
ALTER TABLE qwiz_round_stand.secret_boost_decisions ADD COLUMN IF NOT EXISTS first_question int CHECK(first_question>=0);
ALTER TABLE qwiz_round_stand.secret_boost_decisions ADD COLUMN IF NOT EXISTS penalty_seed uuid;

-- Native fog changes only the worker's wake time, not the shared room
-- deadline seen by the host/projector. This pure read is also rechecked
-- after acquiring the room lock. Unadmitted legacy rooms keep old behavior.
-- Original implementation retained only as a disposable benchmark oracle.
CREATE OR REPLACE FUNCTION qwiz_round_stand.native_wake_reference_us(
 p_room uuid,p_index int,p_generation text,p_deadline bigint,p_phase text
) RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $fixture$
 SELECT CASE WHEN p_phase='question' AND EXISTS(
  SELECT FROM qwiz_round_stand.ordinary_runs v
  JOIN qwiz_round_stand.ordinary_run_members m USING(room,question_index)
  WHERE v.room=p_room AND v.question_index=p_index AND v.generation=p_generation
   AND v.closed_us IS NULL AND m.cut_micros>0
 ) THEN coalesce((
  SELECT max(p_deadline-coalesce(m.cut_micros,p.cut_seconds::bigint*1000000))
  FROM qwiz_round_stand.ordinary_run_members m
  JOIN qwiz_round_stand.players p ON (p.room,p.id)=(m.room,m.player)
  WHERE m.room=p_room AND m.question_index=p_index AND p.eligible
   AND NOT EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE
    (a.room,a.player,a.question_index,a.generation)=(m.room,m.player,m.question_index,p_generation))
 ),p_deadline) ELSE p_deadline END
$fixture$;


-- Cover the active visit in one indexed range, not repeated per-player
-- probes. Explicitly scope every relation to the same generation.
CREATE INDEX IF NOT EXISTS native_fog_answer_visit ON qwiz_round_stand.answers(room,question_index,generation,player);
CREATE INDEX IF NOT EXISTS native_fog_members_visit ON qwiz_round_stand.ordinary_run_members(room,question_index,player) INCLUDE(team,cut_micros);
CREATE OR REPLACE FUNCTION qwiz_round_stand.native_wake_us(
 p_room uuid,p_index int,p_generation text,p_deadline bigint,p_phase text
) RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $fixture$
 SELECT CASE WHEN p_phase='question' THEN coalesce((
  WITH roster AS MATERIALIZED (
   SELECT m.player,m.cut_micros FROM qwiz_round_stand.ordinary_runs v
   JOIN qwiz_round_stand.ordinary_run_members m USING(room,question_index)
   WHERE v.room=p_room AND v.question_index=p_index AND v.generation=p_generation AND v.closed_us IS NULL
  ), present AS MATERIALIZED (
   SELECT p.id,p.cut_seconds FROM qwiz_round_stand.players p WHERE p.room=p_room AND p.eligible
  ), answered AS MATERIALIZED (
   SELECT a.player FROM qwiz_round_stand.answers a
   WHERE a.room=p_room AND a.question_index=p_index AND a.generation=p_generation
  )
  SELECT CASE WHEN bool_or(m.cut_micros>0) THEN
   p_deadline-min(coalesce(m.cut_micros,p.cut_seconds::bigint*1000000))
    FILTER(WHERE p.id IS NOT NULL AND a.player IS NULL)
  END
  FROM roster m LEFT JOIN present p ON p.id=m.player LEFT JOIN answered a ON a.player=m.player
 ),p_deadline) ELSE p_deadline END
$fixture$;

-- After an accepted answer, a previously later unanswered deadline may
-- disappear. Wake only native fog rooms; NOTIFY is delivered on commit.
CREATE OR REPLACE FUNCTION qwiz_round_stand.wake_native_fog_answer() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fixture$
BEGIN
 IF EXISTS(
  SELECT FROM qwiz_round_stand.clock_rooms c
  JOIN qwiz_round_stand.ordinary_runs v ON v.room=c.room
  JOIN qwiz_round_stand.ordinary_run_members m ON (m.room,m.question_index)=(v.room,v.question_index)
  WHERE v.room=NEW.room AND v.question_index=NEW.question_index
   AND v.generation=NEW.generation AND v.closed_us IS NULL AND m.cut_micros>0
 ) THEN
  PERFORM pg_catalog.pg_notify('qwiz_ordinary_clock_v1',NEW.room::text);
 END IF;
 RETURN NULL;
END
$fixture$;
DROP TRIGGER IF EXISTS wake_native_fog_answer ON qwiz_round_stand.answers;
CREATE TRIGGER wake_native_fog_answer AFTER INSERT ON qwiz_round_stand.answers
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.wake_native_fog_answer();

-- Disposable stand: index only the option-based questions that advance
-- Blind Zone. Keep the predicate in lockstep with penalty::Question.
CREATE OR REPLACE FUNCTION qwiz_round_stand.blind_eligible(q jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path='' AS $fixture$
 SELECT coalesce(q->>'kind','single') IN ('single','boolean','flag','portrait','image','audio','video','map','poll','multi')
 AND CASE WHEN jsonb_typeof(q->'options')='array' THEN jsonb_array_length(q->'options')>=2 ELSE false END
$fixture$;
CREATE INDEX IF NOT EXISTS rewind_blind_recent ON qwiz_round_stand.rewind_questions(room,question_index DESC)
 WHERE qwiz_round_stand.blind_eligible(question);

-- Disposable Blitz write-authority slice. One prepared visit per room:
-- the existing consensus RPC carries no card/generation precondition.
-- Timeline entry and settlement remain deliberately unadmitted.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_runs(
 room uuid PRIMARY KEY,card int NOT NULL,generation text NOT NULL,
 started_us bigint NOT NULL,duration_seconds int NOT NULL CHECK(duration_seconds BETWEEN 5 AND 2147480000),
 prompt text NOT NULL, options text[] NOT NULL CHECK(cardinality(options)=4 AND array_position(options,NULL) IS NULL),
 option_order int[] NOT NULL CHECK(cardinality(option_order)=4 AND option_order @> ARRAY[0,1,2,3]),
 correct int NOT NULL CHECK(correct BETWEEN 0 AND 3),
 awarded_us bigint CHECK(awarded_us>=started_us),
 UNIQUE(room,card),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_members(
 room uuid NOT NULL,card int NOT NULL,player bigint NOT NULL,team bigint NOT NULL,captain bool NOT NULL,
 PRIMARY KEY(room,card,player),UNIQUE(room,card,player,team),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.blitz_runs(room,card),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS blitz_one_captain ON qwiz_round_stand.blitz_members(room,card,team) WHERE captain;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_votes(
 room uuid NOT NULL,card int NOT NULL,player bigint NOT NULL,team bigint NOT NULL,
 choice int NOT NULL CHECK(choice BETWEEN 0 AND 3),updated_us bigint NOT NULL,
 PRIMARY KEY(room,card,player),
 FOREIGN KEY(room,card,player,team) REFERENCES qwiz_round_stand.blitz_members(room,card,player,team)
);
CREATE INDEX IF NOT EXISTS blitz_votes_team ON qwiz_round_stand.blitz_votes(room,card,team);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_decisions(
 room uuid NOT NULL,card int NOT NULL,team bigint NOT NULL,captain bigint NOT NULL,
 choice int NOT NULL CHECK(choice BETWEEN 0 AND 3),submitted_us bigint NOT NULL,
 PRIMARY KEY(room,card,team),
 FOREIGN KEY(room,card,captain,team) REFERENCES qwiz_round_stand.blitz_members(room,card,player,team)
);

ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS media_url text NOT NULL DEFAULT '';
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS explanation text;

-- Prepared stand input; no live question bank/import is routed here yet.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_config(
 room uuid PRIMARY KEY,card int NOT NULL,duration_seconds int NOT NULL CHECK(duration_seconds BETWEEN 5 AND 2147480000),
 prompt text NOT NULL, options text[] NOT NULL CHECK(cardinality(options)=4 AND array_position(options,NULL) IS NULL),
 option_order int[] NOT NULL CHECK(cardinality(option_order)=4 AND option_order @> ARRAY[0,1,2,3]),
 correct int NOT NULL CHECK(correct BETWEEN 0 AND 3),media_url text NOT NULL DEFAULT '',explanation text,
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_captains(
 room uuid NOT NULL,team bigint NOT NULL,player bigint NOT NULL,PRIMARY KEY(room,team),
 FOREIGN KEY(room) REFERENCES qwiz_round_stand.blitz_config(room),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id)
);

-- Freeze scoring settings at launch and persist settlement receipts.
ALTER TABLE qwiz_round_stand.blitz_config ADD COLUMN IF NOT EXISTS rating_points int NOT NULL DEFAULT 10 CHECK(rating_points BETWEEN 0 AND 10);
ALTER TABLE qwiz_round_stand.blitz_config ADD COLUMN IF NOT EXISTS adaptive bool NOT NULL DEFAULT false;
ALTER TABLE qwiz_round_stand.blitz_config ADD COLUMN IF NOT EXISTS bonus_min_points int NOT NULL DEFAULT 1 CHECK(bonus_min_points BETWEEN 1 AND 200);
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS rating_points int NOT NULL DEFAULT 10 CHECK(rating_points BETWEEN 0 AND 10);
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS adaptive bool NOT NULL DEFAULT false;
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS bonus_min_points int NOT NULL DEFAULT 1 CHECK(bonus_min_points BETWEEN 1 AND 200);
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS ranking jsonb;
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS winner bigint;
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS bonus_pending bool NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_results(
 room uuid NOT NULL,card int NOT NULL,team bigint NOT NULL,decision int CHECK(decision BETWEEN 0 AND 3),
 correct bool NOT NULL,rating_points int NOT NULL CHECK(rating_points BETWEEN 0 AND 10),
 votes int NOT NULL CHECK(votes>=0),members int NOT NULL CHECK(members>=0),
 PRIMARY KEY(room,card,team),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.blitz_runs(room,card),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.blitz_awards(
 room uuid NOT NULL,card int NOT NULL,team bigint NOT NULL,code text NOT NULL,title text NOT NULL,credits int NOT NULL CHECK(credits BETWEEN 1 AND 40),
 PRIMARY KEY(room,card,team,code),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.blitz_runs(room,card),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);

-- Shared bonus authority for native mini-games. Keep existing receipt table
-- names so the tested ordinary-question effect application is unchanged.
-- The card and player foreign keys plus the trigger retain membership integrity.
ALTER TABLE qwiz_round_stand.blitz_config ADD COLUMN IF NOT EXISTS bonus_vote_seconds int NOT NULL DEFAULT 60 CHECK(bonus_vote_seconds BETWEEN 2 AND 2147480000);
ALTER TABLE qwiz_round_stand.blitz_runs ADD COLUMN IF NOT EXISTS bonus_vote_seconds int NOT NULL DEFAULT 60 CHECK(bonus_vote_seconds BETWEEN 2 AND 2147480000);
CREATE OR REPLACE VIEW qwiz_round_stand.bonus_runs AS
 SELECT s.room,s.card,'secret'::text kind,s.winner,s.awarded_us,s.bonus_pending,s.ranking,c.bonus_vote_seconds
 FROM qwiz_round_stand.secret_runs s JOIN qwiz_round_stand.secret_config c USING(room,card)
 WHERE s.stage='settled'
 UNION ALL
 SELECT b.room,b.card,'blitz'::text,b.winner,b.awarded_us,b.bonus_pending,b.ranking,b.bonus_vote_seconds
 FROM qwiz_round_stand.blitz_runs b WHERE b.awarded_us IS NOT NULL;
CREATE OR REPLACE VIEW qwiz_round_stand.bonus_members AS
 SELECT room,card,player,team FROM qwiz_round_stand.secret_members
 UNION ALL SELECT room,card,player,team FROM qwiz_round_stand.blitz_members;
-- Stand fixture is disposable; named constraints make repeat initialization safe.
ALTER TABLE qwiz_round_stand.secret_ballots DROP CONSTRAINT IF EXISTS secret_ballots_room_card_player_fkey;
ALTER TABLE qwiz_round_stand.secret_boost_decisions DROP CONSTRAINT IF EXISTS secret_boost_decisions_room_card_fkey;
ALTER TABLE qwiz_round_stand.secret_ballots DROP CONSTRAINT IF EXISTS bonus_ballot_card_fk;
ALTER TABLE qwiz_round_stand.secret_ballots ADD CONSTRAINT bonus_ballot_card_fk FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card);
ALTER TABLE qwiz_round_stand.secret_ballots DROP CONSTRAINT IF EXISTS bonus_ballot_player_fk;
ALTER TABLE qwiz_round_stand.secret_ballots ADD CONSTRAINT bonus_ballot_player_fk FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id);
ALTER TABLE qwiz_round_stand.secret_boost_decisions DROP CONSTRAINT IF EXISTS bonus_receipt_card_fk;
ALTER TABLE qwiz_round_stand.secret_boost_decisions ADD CONSTRAINT bonus_receipt_card_fk FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card);
CREATE OR REPLACE FUNCTION qwiz_round_stand.guard_bonus_source() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fixture$
BEGIN
 IF NOT EXISTS(SELECT FROM qwiz_round_stand.bonus_runs s WHERE (s.room,s.card)=(NEW.room,NEW.card)) THEN
  RAISE EXCEPTION 'Bonus source is not settled';
 END IF;
 IF TG_TABLE_NAME='secret_ballots' THEN
  IF NOT EXISTS(SELECT FROM qwiz_round_stand.bonus_members m JOIN qwiz_round_stand.bonus_runs s USING(room,card)
   WHERE (m.room,m.card,m.player)=(NEW.room,NEW.card,NEW.player) AND m.team=s.winner) THEN
   RAISE EXCEPTION 'Ballot outside frozen winning roster';
  END IF;
 END IF;
 RETURN NEW;
END
$fixture$;
DROP TRIGGER IF EXISTS guard_bonus_ballot ON qwiz_round_stand.secret_ballots;
CREATE TRIGGER guard_bonus_ballot BEFORE INSERT OR UPDATE ON qwiz_round_stand.secret_ballots
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.guard_bonus_source();
DROP TRIGGER IF EXISTS guard_bonus_receipt ON qwiz_round_stand.secret_boost_decisions;
CREATE TRIGGER guard_bonus_receipt BEFORE INSERT ON qwiz_round_stand.secret_boost_decisions
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.guard_bonus_source();

-- Eligibility and legacy cut changes can move the latest individual
-- deadline in either direction. Notify only an active frozen fog visit.
-- All application writers that change eligibility must hold the room lock.
CREATE OR REPLACE FUNCTION qwiz_round_stand.wake_native_fog_eligibility() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fixture$
BEGIN
 IF (NEW.eligible,NEW.cut_seconds) IS DISTINCT FROM (OLD.eligible,OLD.cut_seconds)
 AND EXISTS(
  SELECT FROM qwiz_round_stand.rooms r
  JOIN qwiz_round_stand.clock_rooms c ON c.room=r.id
  JOIN qwiz_round_stand.ordinary_runs v ON (v.room,v.question_index,v.generation)=(r.id,r.question_index,r.generation)
  JOIN qwiz_round_stand.ordinary_run_members member ON (member.room,member.question_index,member.player)=(v.room,v.question_index,NEW.id)
  WHERE r.id=NEW.room AND r.phase='question' AND NOT r.paused AND v.closed_us IS NULL
   AND EXISTS(SELECT FROM qwiz_round_stand.ordinary_run_members m WHERE (m.room,m.question_index)=(v.room,v.question_index) AND m.cut_micros>0)
 ) THEN
  PERFORM pg_catalog.pg_notify('qwiz_ordinary_clock_v1',NEW.room::text);
 END IF;
 RETURN NULL;
END
$fixture$;
DROP TRIGGER IF EXISTS wake_native_fog_eligibility ON qwiz_round_stand.players;
CREATE TRIGGER wake_native_fog_eligibility AFTER UPDATE OF eligible,cut_seconds ON qwiz_round_stand.players
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.wake_native_fog_eligibility();

-- Prepared disposable Captain Duel visit. One visit per room until the
-- browser carries a generation precondition. No automatic launch yet.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.captain_runs(
 room uuid PRIMARY KEY,card int NOT NULL,generation text NOT NULL,started_us bigint NOT NULL,
 duration_seconds int NOT NULL CHECK(duration_seconds BETWEEN 5 AND 2147480000),awarded_us bigint,
 UNIQUE(room,card),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.captain_boards(
 room uuid NOT NULL,card int NOT NULL,team bigint NOT NULL,player bigint NOT NULL,
 deck int[] NOT NULL CHECK(cardinality(deck)=12 AND array_position(deck,NULL) IS NULL),
 matched int NOT NULL DEFAULT 0 CHECK(matched BETWEEN 0 AND 4095),
 first_tile int CHECK(first_tile BETWEEN 0 AND 11),second_tile int CHECK(second_tile BETWEEN 0 AND 11),hide_until_us bigint,
 moves int NOT NULL DEFAULT 0 CHECK(moves>=0),completed_us bigint,
 PRIMARY KEY(room,card,team),UNIQUE(room,card,player),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.captain_runs(room,card),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id),
 CHECK((second_tile IS NULL)=(hide_until_us IS NULL)),
 CHECK(second_tile IS NULL OR (first_tile IS NOT NULL AND first_tile<>second_tile))
);

-- Prepared Captain Duel timeline input. Not a production schema migration.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.captain_config(
 room uuid PRIMARY KEY,card int NOT NULL,duration_seconds int NOT NULL DEFAULT 100 CHECK(duration_seconds BETWEEN 5 AND 2147480000),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.captain_selection(
 room uuid NOT NULL,team bigint NOT NULL,player bigint NOT NULL,PRIMARY KEY(room,team),
 FOREIGN KEY(room) REFERENCES qwiz_round_stand.captain_config(room),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id)
);

-- Captain settlement and the shared bonus electorate (whole winning team).
ALTER TABLE qwiz_round_stand.captain_config ADD COLUMN IF NOT EXISTS rating_points int NOT NULL DEFAULT 0 CHECK(rating_points BETWEEN 0 AND 200);
ALTER TABLE qwiz_round_stand.captain_config ADD COLUMN IF NOT EXISTS bonus_gap int NOT NULL DEFAULT 15 CHECK(bonus_gap BETWEEN 0 AND 200);
ALTER TABLE qwiz_round_stand.captain_config ADD COLUMN IF NOT EXISTS bonus_min_points int NOT NULL DEFAULT 1 CHECK(bonus_min_points BETWEEN 1 AND 200);
ALTER TABLE qwiz_round_stand.captain_config ADD COLUMN IF NOT EXISTS bonus_vote_seconds int NOT NULL DEFAULT 60 CHECK(bonus_vote_seconds BETWEEN 2 AND 2147480000);
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS rating_points int NOT NULL DEFAULT 0 CHECK(rating_points BETWEEN 0 AND 200);
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS bonus_gap int NOT NULL DEFAULT 15 CHECK(bonus_gap BETWEEN 0 AND 200);
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS bonus_min_points int NOT NULL DEFAULT 1 CHECK(bonus_min_points BETWEEN 1 AND 200);
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS bonus_vote_seconds int NOT NULL DEFAULT 60 CHECK(bonus_vote_seconds BETWEEN 2 AND 2147480000);
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS winner bigint;
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS ranking jsonb;
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS bonus_pending bool NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.captain_members(
 room uuid NOT NULL,card int NOT NULL,player bigint NOT NULL,team bigint NOT NULL,
 PRIMARY KEY(room,card,player),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.captain_runs(room,card),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.captain_awards(
 room uuid NOT NULL,card int NOT NULL,team bigint NOT NULL,code text NOT NULL,title text NOT NULL,credits int NOT NULL CHECK(credits BETWEEN 1 AND 40),
 PRIMARY KEY(room,card,team,code),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.captain_runs(room,card),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);
CREATE OR REPLACE VIEW qwiz_round_stand.bonus_runs AS
 SELECT s.room,s.card,'secret'::text kind,s.winner,s.awarded_us,s.bonus_pending,s.ranking,c.bonus_vote_seconds
 FROM qwiz_round_stand.secret_runs s JOIN qwiz_round_stand.secret_config c USING(room,card) WHERE s.stage='settled'
 UNION ALL SELECT b.room,b.card,'blitz'::text,b.winner,b.awarded_us,b.bonus_pending,b.ranking,b.bonus_vote_seconds
 FROM qwiz_round_stand.blitz_runs b WHERE b.awarded_us IS NOT NULL
 UNION ALL SELECT b.room,b.card,'captain'::text,b.winner,b.awarded_us,b.bonus_pending,b.ranking,b.bonus_vote_seconds
 FROM qwiz_round_stand.captain_runs b WHERE b.awarded_us IS NOT NULL;
CREATE OR REPLACE VIEW qwiz_round_stand.bonus_members AS
 SELECT room,card,player,team FROM qwiz_round_stand.secret_members
 UNION ALL SELECT room,card,player,team FROM qwiz_round_stand.blitz_members
 UNION ALL SELECT room,card,player,team FROM qwiz_round_stand.captain_members;

-- Persist the settled Captain statistics, not a mutable lobby projection.
ALTER TABLE qwiz_round_stand.captain_runs ADD COLUMN IF NOT EXISTS round_results jsonb;

-- Explicit roulette kind keeps historical consensus cards distinct from
-- the legacy wire alias 'blitz'. Prepared test visits only for now.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.roulette_runs(
 room uuid PRIMARY KEY,card int NOT NULL,generation text NOT NULL,
 started_us bigint NOT NULL,betting_ends_us bigint NOT NULL,result_ends_us bigint NOT NULL,
 blocked_slots int[] NOT NULL CHECK(cardinality(blocked_slots) BETWEEN 1 AND 7
 AND array_position(blocked_slots,NULL) IS NULL AND blocked_slots <@ ARRAY[1,2,3,4,5,6,7,8]),
 settled_us bigint,cancelled bool NOT NULL DEFAULT false,
 UNIQUE(room,card),FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card),
 CHECK(betting_ends_us>=started_us+10000000 AND result_ends_us>=betting_ends_us)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.roulette_members(
 room uuid NOT NULL,card int NOT NULL,player bigint NOT NULL,team bigint NOT NULL,
 slot int CHECK(slot BETWEEN 1 AND 8),picked_us bigint,
 outcome text CHECK(outcome IN ('no_pick','survived','eliminated')),skip_card int,
 PRIMARY KEY(room,card,player),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.roulette_runs(room,card),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id),
 FOREIGN KEY(room,skip_card) REFERENCES qwiz_round_stand.ordinary_cards(room,card),
 CHECK((slot IS NULL)=(picked_us IS NULL)),
 CHECK(skip_card IS NULL OR (outcome='eliminated' AND skip_card>card))
);
CREATE INDEX IF NOT EXISTS roulette_pending_members ON qwiz_round_stand.roulette_members(room,card) WHERE slot IS NULL;

-- Native roulette eligibility is scoped to a card, never a global player flag.
CREATE INDEX IF NOT EXISTS roulette_skip_lookup ON qwiz_round_stand.roulette_members(room,player,skip_card) WHERE skip_card IS NOT NULL;
CREATE OR REPLACE FUNCTION qwiz_round_stand.roulette_skipped(p_room uuid,p_player bigint,p_card int)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $fixture$
 SELECT EXISTS(SELECT FROM qwiz_round_stand.roulette_members m WHERE (m.room,m.player,m.skip_card)=(p_room,p_player,p_card))
$fixture$;
-- Prepared ordinary card limits mirror the production eligibility catalog.
-- Freeze once at question opening, using the public UUID to break join-time
-- ties just as org_next_players.id does. Rank all room participants before
-- filtering by team, entry question or roulette exclusion.
ALTER TABLE qwiz_round_stand.players ADD COLUMN IF NOT EXISTS entry_question int NOT NULL DEFAULT 0 CHECK(entry_question>=0);
ALTER TABLE qwiz_round_stand.ordinary_cards ADD COLUMN IF NOT EXISTS team_cap int CHECK(team_cap>=0);
ALTER TABLE qwiz_round_stand.ordinary_cards ADD COLUMN IF NOT EXISTS player_cap int CHECK(player_cap>=0);
CREATE OR REPLACE FUNCTION qwiz_round_stand.ordinary_roster(p_room uuid,p_index int,p_card int)
RETURNS TABLE(player bigint,team bigint) LANGUAGE sql STABLE SET search_path='' AS $fixture$
 WITH ranked AS (
   SELECT p.id,p.team,p.eligible,p.entry_question,d.public_id,
          row_number() OVER (ORDER BY d.joined_us,d.public_id) AS join_pos,
          bool_and(d.public_id IS NOT NULL) OVER () AS complete_identity
   FROM qwiz_round_stand.players p
   LEFT JOIN qwiz_round_stand.player_display d ON (d.room,d.id)=(p.room,p.id)
   WHERE p.room=p_room
 )
 SELECT p.id,p.team FROM ranked p
 LEFT JOIN qwiz_round_stand.ordinary_cards c ON (c.room,c.card)=(p_room,p_card)
 LEFT JOIN qwiz_round_stand.team_display t ON (t.room,t.id)=(p_room,p.team)
 WHERE p.eligible AND p.entry_question<=greatest(p_index,0)
 AND (c.team_cap IS NULL OR t.position<=c.team_cap)
 AND (c.player_cap IS NULL OR (p.complete_identity AND p.join_pos<=c.player_cap))
 AND NOT qwiz_round_stand.roulette_skipped(p_room,p.id,p_card)
$fixture$;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.roulette_config(
 room uuid PRIMARY KEY,card int NOT NULL,bet_seconds int NOT NULL DEFAULT 60 CHECK(bet_seconds BETWEEN 1 AND 120),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
-- UUID v4 first byte is uniformly random. Reject 252..255 before mod 7.
CREATE OR REPLACE FUNCTION qwiz_round_stand.roulette_draw()
RETURNS int[] LANGUAGE plpgsql VOLATILE SET search_path='' AS $fixture$
DECLARE b int; n int; slots int[];
BEGIN
 LOOP b:=pg_catalog.get_byte(pg_catalog.uuid_send(pg_catalog.gen_random_uuid()),0); EXIT WHEN b<252; END LOOP;
 n:=1+b%7;
 SELECT array_agg(i ORDER BY i) INTO slots FROM
  (SELECT i FROM pg_catalog.generate_series(1,8) i ORDER BY pg_catalog.gen_random_uuid() LIMIT n) selected;
 RETURN slots;
END
$fixture$;
ALTER TABLE qwiz_round_stand.roulette_runs ADD COLUMN IF NOT EXISTS round_results jsonb;

-- Prepared Noise visit: source instance and roster are server-owned.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.noise_attempts(
 id uuid PRIMARY KEY,room uuid NOT NULL UNIQUE,card int NOT NULL,generation text NOT NULL,
 mode text NOT NULL CHECK(mode IN ('hall','devices')),seconds int NOT NULL CHECK(seconds BETWEEN 5 AND 120),
 started_us bigint NOT NULL,cancelled bool NOT NULL DEFAULT false,hall_source uuid,
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.noise_teams(
 attempt uuid NOT NULL REFERENCES qwiz_round_stand.noise_attempts(id),slot int NOT NULL CHECK(slot>=0),
 team bigint NOT NULL,PRIMARY KEY(attempt,slot),UNIQUE(attempt,team)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.noise_members(
 attempt uuid NOT NULL,player bigint NOT NULL,team bigint NOT NULL,PRIMARY KEY(attempt,player),
 FOREIGN KEY(attempt,team) REFERENCES qwiz_round_stand.noise_teams(attempt,team)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.noise_results(
 attempt uuid NOT NULL,subject bigint NOT NULL,team bigint NOT NULL,
 quiet int NOT NULL CHECK(quiet BETWEEN 0 AND 600),observed int NOT NULL CHECK(observed BETWEEN quiet AND 600),
 PRIMARY KEY(attempt,subject),FOREIGN KEY(attempt,team) REFERENCES qwiz_round_stand.noise_teams(attempt,team)
);

-- Automatic native Noise timeline, isolated disposable schema.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.noise_config(
 room uuid PRIMARY KEY,card int NOT NULL,mode text NOT NULL DEFAULT 'hall' CHECK(mode IN ('hall','devices')),
 seconds int NOT NULL DEFAULT 20 CHECK(seconds BETWEEN 5 AND 120),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
ALTER TABLE qwiz_round_stand.noise_attempts ADD COLUMN IF NOT EXISTS settled_us bigint;
ALTER TABLE qwiz_round_stand.noise_attempts ADD COLUMN IF NOT EXISTS rating jsonb;
CREATE INDEX IF NOT EXISTS noise_results_team ON qwiz_round_stand.noise_results(attempt,team) INCLUDE(quiet);
CREATE INDEX IF NOT EXISTS noise_members_team ON qwiz_round_stand.noise_members(attempt,team);
-- Shared batched aggregate. No correlated rescan per team; one row per
-- frozen team in its initial order. Raw counts never leave private server.
CREATE OR REPLACE FUNCTION qwiz_round_stand.noise_totals_reference(p_attempt uuid)
RETURNS TABLE(id text,name text,slot int,members bigint,valid bigint,quiet_sum bigint)
LANGUAGE sql STABLE SET search_path='' AS $fixture$
 WITH members AS (
  SELECT m.team,count(*) n FROM qwiz_round_stand.noise_members m WHERE m.attempt=p_attempt GROUP BY m.team
 ), results AS (
  SELECT z.team,count(*) n,sum(z.quiet)::bigint quiet FROM qwiz_round_stand.noise_results z WHERE z.attempt=p_attempt GROUP BY z.team
 )
 SELECT d.public_id::text,d.name,t.slot,coalesce(m.n,0),coalesce(z.n,0),coalesce(z.quiet,0)
 FROM qwiz_round_stand.noise_attempts a JOIN qwiz_round_stand.noise_teams t ON t.attempt=a.id
 JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(a.room,t.team)
 LEFT JOIN members m ON m.team=t.team LEFT JOIN results z ON z.team=t.team
 WHERE a.id=p_attempt ORDER BY t.slot
$fixture$;

-- All relations and aggregates qualified; no per-call SET prevents SQL table-function inlining.
CREATE OR REPLACE FUNCTION qwiz_round_stand.noise_totals(p_attempt uuid)
RETURNS TABLE(id text,name text,slot int,members bigint,valid bigint,quiet_sum bigint)
LANGUAGE sql STABLE SECURITY INVOKER AS $fixture$
 WITH members AS (
  SELECT m.team,pg_catalog.count(*) n FROM qwiz_round_stand.noise_members m WHERE m.attempt=p_attempt GROUP BY m.team
 ), results AS (
  SELECT z.team,pg_catalog.count(*) n,pg_catalog.sum(z.quiet)::bigint quiet FROM qwiz_round_stand.noise_results z WHERE z.attempt=p_attempt GROUP BY z.team
 )
 SELECT d.public_id::text,d.name,t.slot,coalesce(m.n,0),coalesce(z.n,0),coalesce(z.quiet,0)
 FROM qwiz_round_stand.noise_attempts a JOIN qwiz_round_stand.noise_teams t ON t.attempt=a.id
 JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(a.room,t.team)
 LEFT JOIN members m ON m.team=t.team LEFT JOIN results z ON z.team=t.team
 WHERE a.id=p_attempt ORDER BY t.slot
$fixture$;

-- Explicit trusted binding of the two experimental runtimes. The shared
-- public room UUID and player UUIDs, not local numeric IDs, identify peers.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.roulette_geo_bridge(
 room uuid NOT NULL,card int NOT NULL,geo_room bigint NOT NULL REFERENCES qwiz_geo_stand.rooms(id),
 PRIMARY KEY(room,card),UNIQUE(geo_room,card),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card)
);
CREATE OR REPLACE FUNCTION qwiz_round_stand.copy_roulette_geo_skips(p_room uuid,p_source int)
RETURNS bool LANGUAGE plpgsql SET search_path='' AS $stand$
DECLARE target int; geo bigint; n bigint; copied bigint;
BEGIN
 SELECT min(card) INTO target FROM qwiz_round_stand.ordinary_cards
 WHERE room=p_room AND card>p_source AND kind IN ('round','secret','blitz','captain','roulette','noise','geography');
 IF NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_cards WHERE room=p_room AND card=target AND kind='geography') THEN RETURN true; END IF;
 SELECT b.geo_room INTO geo FROM qwiz_round_stand.roulette_geo_bridge b
 JOIN qwiz_geo_stand.room_alias a ON a.room=b.geo_room AND a.public_id=b.room
 WHERE (b.room,b.card)=(p_room,target) FOR SHARE OF b,a;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Ordinary authority is already locked by caller. Geography never acquires
 -- an ordinary-room lock. Only a strictly future card may receive a penalty:
 -- accepting=false alone cannot distinguish an unopened card from a finished one.
 PERFORM 1 FROM qwiz_geo_stand.rooms g WHERE g.id=geo AND g.card<target FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT count(*) INTO n FROM qwiz_round_stand.roulette_members m WHERE (m.room,m.card,m.skip_card)=(p_room,p_source,target);
 INSERT INTO qwiz_geo_stand.card_exclusions(room,card,player,source_room,source_card)
 SELECT geo,target,a.player,p_room,p_source FROM qwiz_round_stand.roulette_members m
 JOIN qwiz_round_stand.player_display d ON (d.room,d.id)=(m.room,m.player)
 JOIN qwiz_geo_stand.import_player_alias a ON a.room=geo AND a.public_id=d.public_id
 WHERE (m.room,m.card,m.skip_card)=(p_room,p_source,target);
 GET DIAGNOSTICS copied=ROW_COUNT;
 RETURN copied=n;
END
$stand$;

-- Bounded, commit-ordered per-room invalidations, shared by the two stand
-- authorities. No question, answer, player, token or private state payload.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.event_heads(
 room uuid PRIMARY KEY,head bigint NOT NULL CHECK(head BETWEEN 1 AND 9007199254740991)
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.room_events(
 room uuid NOT NULL REFERENCES qwiz_round_stand.event_heads(room) ON DELETE CASCADE,
 seq bigint NOT NULL,source text NOT NULL CHECK(source IN ('ordinary','geography')),
 PRIMARY KEY(room,seq)
);
CREATE OR REPLACE FUNCTION qwiz_round_stand.emit_room_event(p_room uuid,p_source text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $events$
DECLARE n bigint;
BEGIN
 INSERT INTO qwiz_round_stand.event_heads AS h(room,head) VALUES(p_room,1)
 ON CONFLICT(room) DO UPDATE SET head=h.head+1 RETURNING head INTO n;
 INSERT INTO qwiz_round_stand.room_events VALUES(p_room,n,p_source);
 DELETE FROM qwiz_round_stand.room_events WHERE room=p_room AND seq<=n-256;
 PERFORM pg_catalog.pg_notify('qwiz_room_events_v1',p_room::text);
END
$events$;
CREATE OR REPLACE FUNCTION qwiz_round_stand.ordinary_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (OLD.phase,OLD.generation,OLD.question_index,OLD.paused,OLD.deadline_us) IS NOT DISTINCT FROM
     (NEW.phase,NEW.generation,NEW.question_index,NEW.paused,NEW.deadline_us) THEN RETURN NULL; END IF;
 END IF;
 PERFORM qwiz_round_stand.emit_room_event(NEW.id,'ordinary');
 RETURN NULL;
END
$events$;
CREATE OR REPLACE TRIGGER ordinary_event_trigger AFTER INSERT OR UPDATE OF phase,generation,question_index,paused,deadline_us
ON qwiz_round_stand.rooms FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.ordinary_event_trigger();
CREATE OR REPLACE FUNCTION qwiz_round_stand.geography_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
DECLARE u uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (OLD.generation,OLD.phase,OLD.paused,OLD.deadline_us) IS NOT DISTINCT FROM
     (NEW.generation,NEW.phase,NEW.paused,NEW.deadline_us) THEN RETURN NULL; END IF;
 END IF;
 SELECT public_id INTO u FROM qwiz_geo_stand.room_alias WHERE room=NEW.id;
 IF u IS NOT NULL THEN PERFORM qwiz_round_stand.emit_room_event(u,'geography'); END IF;
 RETURN NULL;
END
$events$;
CREATE OR REPLACE TRIGGER geography_event_trigger AFTER INSERT OR UPDATE OF generation,phase,paused,deadline_us
ON qwiz_geo_stand.runtime_rooms FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.geography_event_trigger();


-- Explicit prepared geography cards owned by the ordinary clock. The
-- geography answer engine owns only the current visit, not the timeline.
-- Disposable stand only; no production migration or automatic import.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.geography_timeline(
 room uuid NOT NULL REFERENCES qwiz_round_stand.rewind_rooms(room),
 card int NOT NULL,
 geo_room bigint NOT NULL REFERENCES qwiz_geo_stand.rooms(id),
 duration_seconds int NOT NULL CHECK(duration_seconds BETWEEN 5 AND 7200),
 task_count int NOT NULL CHECK(task_count BETWEEN 1 AND 89),
 question_seconds int NOT NULL DEFAULT 30 CHECK(question_seconds BETWEEN 1 AND 7200),
 answer_seconds int NOT NULL DEFAULT 8 CHECK(answer_seconds BETWEEN 1 AND 30),
 modes text[] NOT NULL DEFAULT ARRAY['locate'] CHECK(cardinality(modes)>0),
 stage text NOT NULL DEFAULT 'prepared' CHECK(stage IN ('prepared','intro','playing','stats','cancelled')),
 ordinary_generation text,
 geo_generation bigint,
 paused_at_us bigint,
 CHECK(paused_at_us IS NULL OR stage='playing'),
 PRIMARY KEY(room,card), UNIQUE(geo_room,card), UNIQUE(room,ordinary_generation), UNIQUE(geo_room,geo_generation),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.ordinary_cards(room,card),
 CHECK((stage='prepared' AND ordinary_generation IS NULL AND geo_generation IS NULL)
    OR (stage IN ('intro','cancelled') AND ordinary_generation IS NOT NULL AND geo_generation IS NULL)
    OR (stage IN ('playing','stats') AND ordinary_generation IS NOT NULL AND geo_generation>0))
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.geography_timeline_members(
 room uuid NOT NULL, card int NOT NULL,
 player bigint NOT NULL, team bigint NOT NULL, geo_player bigint NOT NULL,
 PRIMARY KEY(room,card,player), UNIQUE(room,card,geo_player),
 FOREIGN KEY(room,card) REFERENCES qwiz_round_stand.geography_timeline(room,card),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id),
 FOREIGN KEY(room,team) REFERENCES qwiz_round_stand.teams(room,id)
);

-- Do not lock the ordinary room from the geography answer transaction.
-- A committed marker only wakes the existing ordinary timer. Its fresh
-- deadline check and the handoff hold the ordinary lock before geo locks.
CREATE OR REPLACE FUNCTION qwiz_round_stand.wake_linked_geography() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fixture$
DECLARE u uuid;
BEGIN
 IF NEW.advanced_us IS NULL THEN RETURN NULL; END IF;
 SELECT t.room INTO u FROM qwiz_round_stand.geography_timeline t
 WHERE (t.geo_room,t.card,t.geo_generation)=(NEW.room,NEW.card,NEW.generation)
   AND t.stage='playing';
 IF u IS NOT NULL THEN
  PERFORM pg_catalog.pg_notify('qwiz_ordinary_clock_v1',u::text);
 END IF;
 RETURN NULL;
END
$fixture$;
CREATE OR REPLACE TRIGGER wake_linked_geography AFTER INSERT OR UPDATE OF advanced_us
ON qwiz_geo_stand.finish_gate FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.wake_linked_geography();
CREATE OR REPLACE FUNCTION qwiz_round_stand.timeline_wake_us(
 p_room uuid,p_index int,p_generation text,p_deadline bigint,p_phase text
) RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $fixture$
 SELECT CASE WHEN p_phase='intermission' THEN coalesce((
  SELECT least(p_deadline,f.advanced_us) FROM qwiz_round_stand.geography_timeline t
  JOIN qwiz_geo_stand.finish_gate f ON (f.room,f.card,f.generation)=(t.geo_room,t.card,t.geo_generation)
  WHERE t.room=p_room AND t.ordinary_generation=p_generation AND t.stage='playing'
    AND f.advanced_us IS NOT NULL
 ),p_deadline) ELSE qwiz_round_stand.native_wake_us(p_room,p_index,p_generation,p_deadline,p_phase) END
$fixture$;


-- Transaction-local dirty set. Only the deferred trigger takes the journal
-- head lock, once per room/source/transaction, after gameplay locks. Rows
-- disappear before commit; a rollback cannot publish a dirty marker.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.event_dirty(
 tx bigint NOT NULL,room uuid NOT NULL,source text NOT NULL CHECK(source IN ('ordinary','geography')),
 PRIMARY KEY(tx,room,source)
);
CREATE OR REPLACE FUNCTION qwiz_round_stand.mark_room_dirty(p_room uuid,p_source text)
RETURNS void LANGUAGE sql SET search_path='' AS $events$
 INSERT INTO qwiz_round_stand.event_dirty VALUES(pg_catalog.txid_current(),p_room,p_source)
 ON CONFLICT DO NOTHING
$events$;
CREATE OR REPLACE FUNCTION qwiz_round_stand.flush_room_dirty()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
BEGIN
 DELETE FROM qwiz_round_stand.event_dirty WHERE (tx,room,source)=(NEW.tx,NEW.room,NEW.source);
 IF FOUND THEN PERFORM qwiz_round_stand.emit_room_event(NEW.room,NEW.source); END IF;
 RETURN NULL;
END
$events$;
DROP TRIGGER IF EXISTS flush_room_dirty ON qwiz_round_stand.event_dirty;
CREATE CONSTRAINT TRIGGER flush_room_dirty AFTER INSERT ON qwiz_round_stand.event_dirty
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.flush_room_dirty();

-- Existing phase invalidations share the dirty set with answers and votes.
CREATE OR REPLACE FUNCTION qwiz_round_stand.ordinary_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (OLD.phase,OLD.generation,OLD.question_index,OLD.paused,OLD.deadline_us) IS NOT DISTINCT FROM
     (NEW.phase,NEW.generation,NEW.question_index,NEW.paused,NEW.deadline_us) THEN RETURN NULL; END IF;
 END IF;
 PERFORM qwiz_round_stand.mark_room_dirty(NEW.id,'ordinary');
 RETURN NULL;
END
$events$;
CREATE OR REPLACE FUNCTION qwiz_round_stand.geography_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
DECLARE u uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (OLD.generation,OLD.phase,OLD.paused,OLD.deadline_us) IS NOT DISTINCT FROM
     (NEW.generation,NEW.phase,NEW.paused,NEW.deadline_us) THEN RETURN NULL; END IF;
 END IF;
 SELECT public_id INTO u FROM qwiz_geo_stand.room_alias WHERE room=NEW.id;
 IF u IS NOT NULL THEN PERFORM qwiz_round_stand.mark_room_dirty(u,'geography'); END IF;
 RETURN NULL;
END
$events$;

CREATE OR REPLACE FUNCTION qwiz_round_stand.gameplay_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
DECLARE u uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD IS NOT DISTINCT FROM NEW THEN RETURN NULL; END IF;
 END IF;
 IF TG_OP='DELETE' THEN u:=OLD.room; ELSE u:=NEW.room; END IF;
 PERFORM qwiz_round_stand.mark_room_dirty(u,'ordinary');
 RETURN NULL;
END
$events$;
DO $events$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['answers','secret_answers','secret_ballots','blitz_votes','blitz_decisions',
  'captain_boards','roulette_members','teams','ordinary_activity','ordinary_round_results','geography_timeline']
 LOOP
  EXECUTE pg_catalog.format('CREATE OR REPLACE TRIGGER gameplay_event AFTER INSERT OR UPDATE OR DELETE ON qwiz_round_stand.%I FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.gameplay_event_trigger()',t);
 END LOOP;
END
$events$;
CREATE OR REPLACE FUNCTION qwiz_round_stand.noise_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
DECLARE u uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD IS NOT DISTINCT FROM NEW THEN RETURN NULL; END IF;
 END IF;
 SELECT room INTO u FROM qwiz_round_stand.noise_attempts WHERE id=NEW.attempt;
 IF u IS NOT NULL THEN PERFORM qwiz_round_stand.mark_room_dirty(u,'ordinary'); END IF;
 RETURN NULL;
END
$events$;
CREATE OR REPLACE TRIGGER noise_event AFTER INSERT OR UPDATE ON qwiz_round_stand.noise_results
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.noise_event_trigger();

CREATE OR REPLACE FUNCTION qwiz_round_stand.geo_gameplay_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
DECLARE u uuid;
BEGIN
 SELECT public_id INTO u FROM qwiz_geo_stand.room_alias WHERE room=NEW.room;
 IF u IS NOT NULL THEN PERFORM qwiz_round_stand.mark_room_dirty(u,'geography'); END IF;
 RETURN NULL;
END
$events$;
CREATE OR REPLACE TRIGGER geo_gameplay_event AFTER INSERT ON qwiz_geo_stand.receipts
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.geo_gameplay_event_trigger();
CREATE OR REPLACE FUNCTION qwiz_round_stand.geo_linked_room_event_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
DECLARE u uuid;
BEGIN
 IF (OLD.card,OLD.generation,OLD.accepting,OLD.paused,OLD.deadline_us) IS NOT DISTINCT FROM
    (NEW.card,NEW.generation,NEW.accepting,NEW.paused,NEW.deadline_us) THEN RETURN NULL; END IF;
 SELECT room INTO u FROM qwiz_round_stand.geography_timeline WHERE geo_room=NEW.id LIMIT 1;
 IF u IS NOT NULL THEN PERFORM qwiz_round_stand.mark_room_dirty(u,'geography'); END IF;
 RETURN NULL;
END
$events$;
CREATE OR REPLACE TRIGGER geo_linked_room_event AFTER UPDATE OF card,generation,accepting,paused,deadline_us ON qwiz_geo_stand.rooms
FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.geo_linked_room_event_trigger();


-- One short-lived, revocable projector credential for an ordinary-owned room.
-- Store only its digest. The host's authenticated session stays on the host.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.projector_tickets(
 room uuid PRIMARY KEY REFERENCES qwiz_round_stand.display(room) ON DELETE CASCADE,
 digest bytea NOT NULL UNIQUE CHECK(octet_length(digest)=32),
 issuer text NOT NULL,session_id text NOT NULL,expires_at timestamptz NOT NULL
);
CREATE OR REPLACE FUNCTION qwiz_round_stand.revoke_hidden_projector()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $events$
BEGIN
 IF NOT NEW.show_projector OR OLD.owner_id IS DISTINCT FROM NEW.owner_id THEN
  DELETE FROM qwiz_round_stand.projector_tickets WHERE room=NEW.room;
 END IF;
 RETURN NULL;
END
$events$;
CREATE OR REPLACE TRIGGER revoke_hidden_projector AFTER UPDATE OF show_projector,owner_id
ON qwiz_round_stand.display FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.revoke_hidden_projector();


-- Disposable profile accounts, credentials and device links only.
-- No production data import. Keep pgcrypto in this isolated database.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.student_accounts(
 id uuid PRIMARY KEY, login text UNIQUE NOT NULL CHECK(login ~ '^[a-z0-9._-]{3,25}$'),
 full_name text NOT NULL CHECK(char_length(full_name) BETWEEN 2 AND 100),
 nickname text NOT NULL CHECK(char_length(nickname) BETWEEN 2 AND 50),
 avatar text NOT NULL CHECK(avatar IN ('fox','owl','cat','panda','otter','raccoon','capybara','penguin','koala','red-panda','rabbit','bear','giraffe','gorilla','hyena','kangaroo','leopard','lion','orca','polarbear','rhinoceros','toucan','turtle','wolf','zebra'))
);
CREATE TABLE IF NOT EXISTS qwiz_round_stand.student_links(
 user_id text PRIMARY KEY,account_id uuid NOT NULL REFERENCES qwiz_round_stand.student_accounts(id)
);
CREATE INDEX IF NOT EXISTS student_links_account_idx ON qwiz_round_stand.student_links(account_id,user_id);
CREATE INDEX IF NOT EXISTS student_profile_access_idx ON qwiz_round_stand.access(user_id,room,player);
ALTER TABLE qwiz_round_stand.student_accounts ADD COLUMN IF NOT EXISTS pass_hash text;
ALTER TABLE qwiz_round_stand.student_accounts ADD COLUMN IF NOT EXISTS failures int NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 4);
ALTER TABLE qwiz_round_stand.student_accounts ADD COLUMN IF NOT EXISTS locked_until timestamptz;
CREATE TABLE IF NOT EXISTS qwiz_round_stand.student_pairings(
 token_hash bytea PRIMARY KEY CHECK(octet_length(token_hash)=32),
 account_id uuid NOT NULL UNIQUE REFERENCES qwiz_round_stand.student_accounts(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);


-- One stable player per registered account and room. Only the disposable
-- Rust authority creates these mappings, under the room row lock.
CREATE TABLE IF NOT EXISTS qwiz_round_stand.student_room_membership(
 room uuid NOT NULL,account_id uuid NOT NULL REFERENCES qwiz_round_stand.student_accounts(id),
 player bigint NOT NULL,PRIMARY KEY(room,account_id),UNIQUE(room,player),
 FOREIGN KEY(room,player) REFERENCES qwiz_round_stand.players(room,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS student_room_membership_account_idx ON qwiz_round_stand.student_room_membership(account_id,room);

-- Stand-only audience discovery and teacher-owned sound preferences.
ALTER TABLE qwiz_round_stand.display ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp();
ALTER TABLE qwiz_round_stand.display ADD COLUMN IF NOT EXISTS sound_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE qwiz_round_stand.display ADD COLUMN IF NOT EXISTS volume smallint NOT NULL DEFAULT 45 CHECK(volume BETWEEN 0 AND 100);
ALTER TABLE qwiz_round_stand.display ADD COLUMN IF NOT EXISTS music_enabled boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS display_public_recent ON qwiz_round_stand.display(created_at DESC,room DESC) WHERE show_projector;

-- Imported archive visibility, not a deletion API. Retain all room data.
ALTER TABLE qwiz_round_stand.display ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS display_owner_recent ON qwiz_round_stand.display(owner_id,created_at DESC,room DESC);

-- Native cinema metadata; only disposable room snapshots opt in.
ALTER TABLE qwiz_round_stand.rooms ADD COLUMN IF NOT EXISTS cinema_mode text CHECK(cinema_mode IN ('waiting','video','frame'));
ALTER TABLE qwiz_round_stand.display ADD COLUMN IF NOT EXISTS cinema_key uuid NOT NULL DEFAULT gen_random_uuid();
CREATE OR REPLACE FUNCTION qwiz_round_stand.clear_native_cinema() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $cinema$
BEGIN
 IF NEW.phase<>'question' OR NEW.generation IS DISTINCT FROM OLD.generation OR NEW.question_index IS DISTINCT FROM OLD.question_index THEN
  NEW.cinema_mode:=NULL;NEW.cinema_wait_us:=NULL;
 END IF;
 RETURN NEW;
END $cinema$;
DROP TRIGGER IF EXISTS clear_native_cinema ON qwiz_round_stand.rooms;
CREATE TRIGGER clear_native_cinema BEFORE UPDATE OF phase,generation,question_index ON qwiz_round_stand.rooms FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.clear_native_cinema();
CREATE OR REPLACE FUNCTION qwiz_round_stand.rotate_native_cinema_key() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $cinema$
BEGIN
 IF OLD.show_projector IS DISTINCT FROM NEW.show_projector OR OLD.owner_id IS DISTINCT FROM NEW.owner_id THEN NEW.cinema_key:=gen_random_uuid(); END IF;
 RETURN NEW;
END $cinema$;
DROP TRIGGER IF EXISTS rotate_native_cinema_key ON qwiz_round_stand.display;
CREATE TRIGGER rotate_native_cinema_key BEFORE UPDATE OF show_projector,owner_id ON qwiz_round_stand.display FOR EACH ROW EXECUTE FUNCTION qwiz_round_stand.rotate_native_cinema_key();
