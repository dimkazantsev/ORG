-- End Blitz's team ballot only when every eligible player has voted.
-- The reading interval, captain decision, overall timeout and scoring stay intact.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
CREATE OR REPLACE FUNCTION public.qwiz_consensus_vote_cutoff(
 p_room uuid,p_card integer,p_started timestamptz,p_deadline timestamptz)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $cutoff$
 SELECT CASE WHEN count(*)>0 AND count(v.player_id)=count(*) THEN
   least(p_deadline,greatest(p_started+interval '3 seconds',max(v.updated_at)))
 ELSE p_deadline END
 FROM public.org_next_players eligible
 LEFT JOIN public.qwiz_consensus_votes v ON v.room_id=p_room AND v.card_position=p_card
  AND v.player_id=eligible.id AND v.team_id=eligible.team_id
 WHERE eligible.room_id=p_room AND eligible.team_id IS NOT NULL AND eligible.joined_at<=p_started
$cutoff$;
REVOKE ALL ON FUNCTION public.qwiz_consensus_vote_cutoff(uuid,integer,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;

DO $blitz$
DECLARE src text; f regprocedure; needle text; patched text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.qwiz_consensus_state(uuid,integer)'::regprocedure,
  'public.qwiz_consensus_vote(uuid,integer,text)'::regprocedure] LOOP
  src:=pg_get_functiondef(f);
  IF strpos(src,'public.qwiz_consensus_vote_cutoff(')>0 THEN CONTINUE;END IF;
  IF f='public.qwiz_consensus_state(uuid,integer)'::regprocedure THEN
    needle:='cutoff:=v.started_at+make_interval(secs=>cutoff_secs);';
    patched:='cutoff:=public.qwiz_consensus_vote_cutoff(p_room,p_card,v.started_at,v.started_at+make_interval(secs=>cutoff_secs));';
  ELSE
    needle:='cutoff:=v.started_at+make_interval(secs=>greatest(7,ceil(secs*0.65)::int));';
    patched:='cutoff:=public.qwiz_consensus_vote_cutoff(p_room,v.card_position,v.started_at,v.started_at+make_interval(secs=>greatest(7,ceil(secs*0.65)::int)));';
  END IF;
  IF length(src)-length(replace(src,needle,''))<>length(needle) THEN
   RAISE EXCEPTION 'Unexpected Blitz vote cutoff; no functions changed';
  END IF;
  EXECUTE replace(src,needle,patched);
 END LOOP;
END $blitz$;
COMMIT;
