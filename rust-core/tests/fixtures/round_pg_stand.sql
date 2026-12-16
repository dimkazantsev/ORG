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
