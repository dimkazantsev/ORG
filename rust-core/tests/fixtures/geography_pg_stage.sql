-- Only the disposable stand. Forward-only plan and immutable transition journal.
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.stage_links(
 room bigint NOT NULL, from_card integer NOT NULL, next_card integer NOT NULL,
 duration_seconds integer NOT NULL CHECK(duration_seconds BETWEEN 1 AND 7200),
 next_title text NOT NULL, next_count integer NOT NULL CHECK(next_count BETWEEN 1 AND 89),
 PRIMARY KEY(room,from_card), UNIQUE(room,next_card), CHECK(next_card>from_card)
);
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.stage_transitions(
 room bigint NOT NULL, from_card integer NOT NULL, next_card integer NOT NULL,
 opened_us bigint NOT NULL, reason text NOT NULL CHECK(reason IN ('complete','deadline')),
 PRIMARY KEY(room,from_card)
);
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.projection_meta(
 code text PRIMARY KEY,room bigint NOT NULL UNIQUE,phase text NOT NULL,mode text NOT NULL,
 title text,configured_count integer
);
