-- Disposable PostgreSQL-only fixture. Never apply to Supabase or production.
CREATE SCHEMA qwiz_geo_stand;
CREATE TABLE qwiz_geo_stand.marker(version text PRIMARY KEY CHECK(version='geo-stand-v1'));
INSERT INTO qwiz_geo_stand.marker VALUES ('geo-stand-v1');
CREATE TABLE qwiz_geo_stand.sessions(
 digest bytea PRIMARY KEY CHECK(octet_length(digest)=32), subject bigint NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE qwiz_geo_stand.rooms(
 id bigint PRIMARY KEY, card integer NOT NULL, accepting boolean NOT NULL DEFAULT true,
 paused boolean NOT NULL DEFAULT false, deadline_us bigint NOT NULL,
 question_seconds integer NOT NULL CHECK(question_seconds>0),
 answer_seconds integer NOT NULL CHECK(answer_seconds BETWEEN 1 AND 30),
 modes text[] NOT NULL CHECK(cardinality(modes)>0)
);
CREATE TABLE qwiz_geo_stand.teams(
 room bigint NOT NULL REFERENCES qwiz_geo_stand.rooms(id), id bigint NOT NULL,
 score integer NOT NULL DEFAULT 0, PRIMARY KEY(room,id)
);
CREATE TABLE qwiz_geo_stand.memberships(
 room bigint NOT NULL, subject bigint NOT NULL, player bigint NOT NULL, team bigint NOT NULL,
 eligible boolean NOT NULL DEFAULT true,
 PRIMARY KEY(room,subject), UNIQUE(room,player), FOREIGN KEY(room,team) REFERENCES qwiz_geo_stand.teams(room,id)
);
CREATE TABLE qwiz_geo_stand.runs(
 room bigint NOT NULL, card integer NOT NULL, player bigint NOT NULL, deck jsonb NOT NULL,
 current_index integer NOT NULL DEFAULT 0 CHECK(current_index>=0),
 score integer NOT NULL DEFAULT 0, correct integer NOT NULL DEFAULT 0 CHECK(correct>=0), updated_us bigint NOT NULL,
 PRIMARY KEY(room,card,player), FOREIGN KEY(room,player) REFERENCES qwiz_geo_stand.memberships(room,player)
);
CREATE TABLE qwiz_geo_stand.receipts(
 room bigint NOT NULL, card integer NOT NULL, player bigint NOT NULL,
 request_id bytea NOT NULL CHECK(octet_length(request_id)=16),
 expected_index integer NOT NULL, answer_digest bytea NOT NULL CHECK(octet_length(answer_digest)=32),
 payload jsonb NOT NULL, PRIMARY KEY(room,card,player,request_id),
 FOREIGN KEY(room,card,player) REFERENCES qwiz_geo_stand.runs(room,card,player)
);
CREATE TABLE qwiz_geo_stand.catalog(id text PRIMARY KEY,name text NOT NULL);
