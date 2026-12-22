CREATE TABLE IF NOT EXISTS qwiz_geo_stand.runtime_rooms(
 id bigint PRIMARY KEY,
 generation bigint NOT NULL CHECK(generation>=0),
 phase jsonb NOT NULL,
 timeline jsonb NOT NULL CHECK(jsonb_typeof(timeline)='array'),
 question_index integer NOT NULL,
 entered_us bigint NOT NULL,
 deadline_us bigint,
 paused boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.runtime_phase_events(
 room bigint NOT NULL REFERENCES qwiz_geo_stand.runtime_rooms(id) ON DELETE CASCADE,
 generation bigint NOT NULL,
 phase jsonb NOT NULL,
 entered_us bigint NOT NULL,
 deadline_us bigint,
 reason text NOT NULL CHECK(reason IN ('complete','deadline')),
 PRIMARY KEY(room,generation)
);

ALTER TABLE qwiz_geo_stand.runtime_rooms ADD COLUMN IF NOT EXISTS bound boolean NOT NULL DEFAULT false;

-- Trusted snapshot/import tables on the disposable stand. Never served over HTTP.
ALTER TABLE qwiz_geo_stand.runtime_rooms ADD COLUMN IF NOT EXISTS host_steps bigint NOT NULL DEFAULT 0;
ALTER TABLE qwiz_geo_stand.runtime_rooms ADD COLUMN IF NOT EXISTS paused_at_us bigint;
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.saved_geo_decks(
 room bigint NOT NULL, card integer NOT NULL CHECK(card>=0), player bigint NOT NULL,
 tasks jsonb NOT NULL CHECK(jsonb_typeof(tasks)='array'),
 PRIMARY KEY(room,card,player),
 FOREIGN KEY (room,player) REFERENCES qwiz_geo_stand.memberships(room,player)
);
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.room_build_snapshot(
 room bigint PRIMARY KEY REFERENCES qwiz_geo_stand.rooms(id) ON DELETE CASCADE,
 build_id uuid NOT NULL, timeline jsonb NOT NULL CHECK(jsonb_typeof(timeline)='array')
);
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.host_owners(
 room bigint PRIMARY KEY REFERENCES qwiz_geo_stand.rooms(id) ON DELETE CASCADE, owner_id text NOT NULL
);
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.host_admins(user_id text PRIMARY KEY);

ALTER TABLE qwiz_geo_stand.runtime_phase_events DROP CONSTRAINT IF EXISTS runtime_phase_events_reason_check;
ALTER TABLE qwiz_geo_stand.runtime_phase_events ADD CONSTRAINT runtime_phase_events_reason_check
    CHECK(reason IN ('complete','deadline','host'));


-- Never reuse the IDs reserved by older synthetic fixture rooms.
CREATE SEQUENCE IF NOT EXISTS qwiz_geo_stand.import_room_seq AS bigint START WITH 800000000000000000;
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.import_player_alias(
 room bigint NOT NULL, player bigint NOT NULL, public_id uuid NOT NULL,
 PRIMARY KEY(room,player), UNIQUE(room,public_id),
 FOREIGN KEY(room,player) REFERENCES qwiz_geo_stand.memberships(room,player)
);


-- Stage-only admission circuit breaker. It never switches an existing room.
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.import_admission(
 singleton boolean PRIMARY KEY CHECK(singleton),
 accepting boolean NOT NULL, revision bigint NOT NULL CHECK(revision>=0)
);
INSERT INTO qwiz_geo_stand.import_admission VALUES(true,true,0) ON CONFLICT DO NOTHING;
