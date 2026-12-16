-- Synthetic tables for replaying the geography RPC in a disposable database.
CREATE SCHEMA IF NOT EXISTS geo_sql_oracle;
CREATE TABLE IF NOT EXISTS geo_sql_oracle.org_next_rooms(id uuid PRIMARY KEY,code text UNIQUE,phase text);
CREATE TABLE IF NOT EXISTS geo_sql_oracle.qwiz_room_activity(room_id uuid PRIMARY KEY,settings jsonb,entered_at timestamptz,card_position integer,title text);
CREATE TABLE IF NOT EXISTS geo_sql_oracle.org_next_players(id uuid PRIMARY KEY,room_id uuid,team_id uuid,user_id uuid,joined_at timestamptz);
CREATE INDEX IF NOT EXISTS geo_oracle_roster ON geo_sql_oracle.org_next_players(room_id,user_id);
CREATE TABLE IF NOT EXISTS geo_sql_oracle.qwiz_player_device_access(room_id uuid,player_id uuid,user_id uuid,PRIMARY KEY(room_id,player_id,user_id));
CREATE TABLE IF NOT EXISTS geo_sql_oracle.org_next_teams(id uuid PRIMARY KEY,room_id uuid,score integer);
ALTER TABLE geo_sql_oracle.org_next_teams ADD COLUMN IF NOT EXISTS position integer;
ALTER TABLE geo_sql_oracle.qwiz_room_activity ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'round';
CREATE TABLE IF NOT EXISTS geo_sql_oracle.roulette_skips(room_id uuid,player_id uuid,card integer,PRIMARY KEY(room_id,player_id,card));
CREATE TABLE IF NOT EXISTS geo_sql_oracle.qwiz_room_pauses(room_id uuid PRIMARY KEY,remaining_ms integer);
CREATE TABLE IF NOT EXISTS geo_sql_oracle.qwiz_geo_regions(id text PRIMARY KEY,name text,capital text,fd text,kind text,flag text,neighbors text[]);
CREATE TABLE IF NOT EXISTS geo_sql_oracle.qwiz_geo_runs(room_id uuid,player_id uuid,card_position int,tasks jsonb,current_index int DEFAULT 0,score int DEFAULT 0,correct_count int DEFAULT 0,updated_at timestamptz DEFAULT clock_timestamp(),PRIMARY KEY(room_id,card_position,player_id));
CREATE TABLE IF NOT EXISTS geo_sql_oracle.ticks(code text);
CREATE OR REPLACE FUNCTION geo_sql_oracle.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$SELECT NULLIF(current_setting('geo_oracle.uid',true),'')::uuid$$;
-- These are stand shims, NOT the deployed helper bodies.
CREATE OR REPLACE FUNCTION geo_sql_oracle.qwiz_roulette_assert_active(uuid) RETURNS void LANGUAGE sql AS $$SELECT null::void$$;
CREATE OR REPLACE FUNCTION geo_sql_oracle.qwiz_party_paused(r uuid) RETURNS boolean LANGUAGE sql AS
  $$SELECT EXISTS(SELECT FROM geo_sql_oracle.qwiz_room_pauses WHERE room_id=r)$$;
CREATE OR REPLACE FUNCTION geo_sql_oracle.qwiz_roulette_skipped(r uuid,p uuid,c int) RETURNS boolean LANGUAGE sql STABLE AS
  $$SELECT EXISTS(SELECT FROM geo_sql_oracle.roulette_skips WHERE (room_id,player_id,card)=($1,$2,$3))$$;
CREATE OR REPLACE FUNCTION geo_sql_oracle.qwiz_tick(text) RETURNS void LANGUAGE sql AS
  $$INSERT INTO geo_sql_oracle.ticks VALUES($1)$$;
INSERT INTO geo_sql_oracle.qwiz_geo_regions VALUES ('p_a','Oracle catalog label','A','North','region',null,'{}') ON CONFLICT DO NOTHING;
INSERT INTO qwiz_geo_stand.catalog VALUES ('p_a','Oracle catalog label') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.projection_meta(
 code text PRIMARY KEY,room bigint NOT NULL UNIQUE,phase text NOT NULL,mode text NOT NULL,
 title text,configured_count integer
);
