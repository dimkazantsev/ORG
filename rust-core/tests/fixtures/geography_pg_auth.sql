-- Disposable PostgreSQL only. Never apply to Supabase or production.
-- Scope normalized to one player per room/account. Seeded here, never inferred from token metadata.
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.auth_sessions(
 id text PRIMARY KEY, user_id text NOT NULL, not_after timestamptz
);
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.player_access(
 room bigint NOT NULL, user_id text NOT NULL, player_subject bigint NOT NULL,
 kind text NOT NULL CHECK(kind IN ('owner','device')),
 PRIMARY KEY(room,user_id),
 FOREIGN KEY(room,player_subject) REFERENCES qwiz_geo_stand.memberships(room,subject)
);
