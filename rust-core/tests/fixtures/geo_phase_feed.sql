-- Local test relay only. The public client continues to consume phase hints.
CREATE OR REPLACE FUNCTION qwiz_geo_stand.wake_committed_phase()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $committed$
BEGIN
  PERFORM pg_catalog.pg_notify('qwiz_geo_commit_v1',NEW.room::text);
  RETURN NULL;
END
$committed$;
CREATE OR REPLACE TRIGGER wake_committed_phase AFTER INSERT
ON qwiz_geo_stand.runtime_phase_events
FOR EACH ROW EXECUTE FUNCTION qwiz_geo_stand.wake_committed_phase();
