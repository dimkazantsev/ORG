-- Disposable stand only. NOTIFY is a wakeup hint, not the source of truth.
ALTER TABLE qwiz_geo_stand.runtime_rooms ADD COLUMN IF NOT EXISTS paused_at_us bigint;

CREATE OR REPLACE FUNCTION qwiz_geo_stand.wake_phase_worker()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $stand$
BEGIN
  IF TG_TABLE_NAME='runtime_rooms' THEN
    IF TG_OP='DELETE' THEN
      IF OLD.bound THEN PERFORM pg_catalog.pg_notify('qwiz_geo_phase_v1',OLD.id::text); END IF;
      RETURN NULL;
    END IF;
    IF NEW.bound OR (TG_OP='UPDATE' AND OLD.bound) THEN
      PERFORM pg_catalog.pg_notify('qwiz_geo_phase_v1',NEW.id::text);
    END IF;
  ELSIF TG_TABLE_NAME='finish_gate' THEN
    IF NEW.generation>0 AND NEW.advanced_us IS NOT NULL
       AND (TG_OP='INSERT' OR OLD.advanced_us IS DISTINCT FROM NEW.advanced_us) THEN
      PERFORM pg_catalog.pg_notify('qwiz_geo_phase_v1',NEW.room::text);
    END IF;
  ELSIF TG_TABLE_NAME='saved_geo_decks' THEN
    PERFORM pg_catalog.pg_notify('qwiz_geo_phase_v1',NEW.room::text);
  ELSIF NEW.generation>0 THEN
    -- Prepared decks can wake a room parked because it could not start.
    PERFORM pg_catalog.pg_notify('qwiz_geo_phase_v1',NEW.room::text);
  END IF;
  RETURN NULL;
END $stand$;

CREATE OR REPLACE TRIGGER wake_runtime_phase
AFTER INSERT OR UPDATE OF generation,paused,deadline_us,bound,phase OR DELETE
ON qwiz_geo_stand.runtime_rooms
FOR EACH ROW EXECUTE FUNCTION qwiz_geo_stand.wake_phase_worker();

CREATE OR REPLACE TRIGGER wake_geo_complete
AFTER INSERT OR UPDATE OF advanced_us ON qwiz_geo_stand.finish_gate
FOR EACH ROW EXECUTE FUNCTION qwiz_geo_stand.wake_phase_worker();

CREATE OR REPLACE TRIGGER wake_geo_decks
AFTER INSERT ON qwiz_geo_stand.runs
FOR EACH ROW EXECUTE FUNCTION qwiz_geo_stand.wake_phase_worker();


CREATE OR REPLACE TRIGGER wake_archived_geo_decks
AFTER INSERT OR UPDATE OF tasks ON qwiz_geo_stand.saved_geo_decks
FOR EACH ROW EXECUTE FUNCTION qwiz_geo_stand.wake_phase_worker();
