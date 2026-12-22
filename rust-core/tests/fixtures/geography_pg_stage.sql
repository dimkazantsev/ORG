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

-- This isolated upgrade preserves existing comparator fixtures as generation zero.
DO $stand$
BEGIN
 IF NOT EXISTS (SELECT FROM information_schema.columns
   WHERE table_schema='qwiz_geo_stand' AND table_name='rooms' AND column_name='generation') THEN
   ALTER TABLE qwiz_geo_stand.rooms ADD COLUMN generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0);
   ALTER TABLE qwiz_geo_stand.runs ADD COLUMN generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0);
   ALTER TABLE qwiz_geo_stand.receipts ADD COLUMN generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0);
   ALTER TABLE qwiz_geo_stand.finish_gate ADD COLUMN generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0);
   ALTER TABLE qwiz_geo_stand.receipts DROP CONSTRAINT receipts_room_card_player_fkey, DROP CONSTRAINT receipts_pkey;
   ALTER TABLE qwiz_geo_stand.runs DROP CONSTRAINT runs_pkey;
   ALTER TABLE qwiz_geo_stand.finish_gate DROP CONSTRAINT finish_gate_pkey;
   ALTER TABLE qwiz_geo_stand.runs ADD PRIMARY KEY(room,card,generation,player);
   ALTER TABLE qwiz_geo_stand.receipts ADD PRIMARY KEY(room,card,generation,player,request_id),
     ADD FOREIGN KEY(room,card,generation,player) REFERENCES qwiz_geo_stand.runs(room,card,generation,player);
   ALTER TABLE qwiz_geo_stand.finish_gate ADD PRIMARY KEY(room,card,generation);
 END IF;
END $stand$;

-- One-to-one public UUID for the RPC-shaped loopback stand.
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.room_alias(
 public_id uuid PRIMARY KEY, room bigint NOT NULL UNIQUE REFERENCES qwiz_geo_stand.rooms(id) ON DELETE CASCADE
);

-- Trusted, card-scoped exclusions. Never mutate global eligibility.
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.card_exclusions(
 room bigint NOT NULL,card int NOT NULL CHECK(card>=0),player bigint NOT NULL,
 source_room uuid NOT NULL,source_card int NOT NULL CHECK(source_card>=0),
 PRIMARY KEY(room,card,player),
 FOREIGN KEY(room,player) REFERENCES qwiz_geo_stand.memberships(room,player)
);
CREATE OR REPLACE FUNCTION qwiz_geo_stand.card_skipped(p_room bigint,p_card int,p_player bigint)
RETURNS bool LANGUAGE sql STABLE SECURITY INVOKER AS $stand$
 SELECT EXISTS(SELECT FROM qwiz_geo_stand.card_exclusions x WHERE (x.room,x.card,x.player)=(p_room,p_card,p_player))
$stand$;
