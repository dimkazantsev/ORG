-- Only the isolated, synthetic pilot adds this opt-in to the existing journal.
CREATE FUNCTION public.qwiz_pilot_enroll_event_room() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.qwiz_fixture_host_acl h WHERE h.user_id=NEW.owner_id) THEN
   INSERT INTO public.qwiz_fixture_event_rooms(room_id) VALUES(NEW.id);
 END IF;
 RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.qwiz_pilot_enroll_event_room() FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;
CREATE TRIGGER qwiz_pilot_enroll_event_room AFTER INSERT ON public.org_next_rooms
FOR EACH ROW EXECUTE FUNCTION public.qwiz_pilot_enroll_event_room();
