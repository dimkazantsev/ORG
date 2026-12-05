-- Read the explicit teacher value from the existing room snapshot.
-- Values previously accepted (18–24) and the fallback for unset cards are unchanged.
-- Strategy and effect need at least one second each. The storage bound leaves
-- headroom for duration + window in existing deadline functions.
CREATE OR REPLACE FUNCTION public.qwiz_bonus_window(p_room uuid, p_position integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  configured text;
  winner_points numeric;
BEGIN
  SELECT rb.timeline->p_position->'settings'->>'bonus_vote_seconds'
  INTO configured FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room;
  IF configured ~ '^[0-9]{1,10}$' THEN
    IF configured::bigint BETWEEN 2 AND 2147480000 THEN
      RETURN configured::integer;
    END IF;
  END IF;
  SELECT points INTO winner_points FROM public.qwiz_arcade_rank(p_room,p_position) WHERE place=1 LIMIT 1;
  RETURN 18+floor(least(150,greatest(0,coalesce(winner_points,0)))/25)::integer;
END
$function$;

REVOKE ALL ON FUNCTION public.qwiz_bonus_window(uuid,integer) FROM PUBLIC,anon,authenticated;
