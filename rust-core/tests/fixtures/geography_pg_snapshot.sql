-- Existing disposable geography stand only, never apply to production.
ALTER TABLE qwiz_geo_stand.rooms ADD COLUMN IF NOT EXISTS pause_remaining_ms bigint;
