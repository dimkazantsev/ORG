-- A room-scoped avatar belongs to the player's persisted join row, not a device or profile.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.org_next_players
 ADD COLUMN IF NOT EXISTS room_avatar_ordinal integer
 CHECK (room_avatar_ordinal IS NULL OR room_avatar_ordinal > 0);

-- Existing rows have NULL and are neither rewritten nor included in the index.
CREATE UNIQUE INDEX IF NOT EXISTS qwiz_room_avatar_ordinal_uniq
 ON public.org_next_players (room_id, room_avatar_ordinal)
 WHERE room_avatar_ordinal IS NOT NULL;

CREATE OR REPLACE FUNCTION public.qwiz_assign_room_avatar()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO ''
AS $assign$
BEGIN
 -- The join RPC already takes this lock. Also take it for other insert paths so
 -- competing inserts in the same room read the previous allocation after commit.
 PERFORM r.id FROM public.org_next_rooms r WHERE r.id=NEW.room_id FOR NO KEY UPDATE;
 SELECT coalesce(max(p.room_avatar_ordinal),0)+1
 INTO NEW.room_avatar_ordinal FROM public.org_next_players p
 WHERE p.room_id=NEW.room_id AND p.room_avatar_ordinal IS NOT NULL;
 RETURN NEW;
END
$assign$;

CREATE OR REPLACE TRIGGER qwiz_assign_room_avatar_before_insert
 BEFORE INSERT ON public.org_next_players
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_assign_room_avatar();

CREATE OR REPLACE FUNCTION public.qwiz_room_avatar_key(p_ordinal integer)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path TO ''
AS $key$
 SELECT 'fauna-'||lpad((((p_ordinal-1)%50)+1)::text,2,'0')
$key$;

REVOKE ALL ON FUNCTION public.qwiz_assign_room_avatar(), public.qwiz_room_avatar_key(integer) FROM PUBLIC, anon, authenticated;

DO $state$
DECLARE
 def text := pg_get_functiondef('public.qwiz_team_state(uuid,boolean,uuid)'::regprocedure);
 old_host text := $host$'avatar',coalesce(a.avatar,'fox')$host$;
 new_host text := $host$'avatar',coalesce(public.qwiz_room_avatar_key(p.room_avatar_ordinal),a.avatar,'fox')$host$;
 old_self text := $self$'entry_question',p.entry_question) from public.org_next_players p where p.id=p_player and p.room_id=r.id)$self$;
 new_self text := $self$'entry_question',p.entry_question,'avatar',public.qwiz_room_avatar_key(p.room_avatar_ordinal)) from public.org_next_players p where p.id=p_player and p.room_id=r.id)$self$;
BEGIN
 IF strpos(def,new_host)>0 AND strpos(def,new_self)>0 THEN RETURN; END IF;
 IF strpos(def,old_host)=0 OR strpos(def,old_self)=0 THEN
  RAISE EXCEPTION 'QWIZ team state signature changed; refusing partial avatar wiring';
 END IF;
 EXECUTE replace(replace(def,old_host,new_host),old_self,new_self);
END
$state$;
