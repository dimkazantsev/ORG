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
