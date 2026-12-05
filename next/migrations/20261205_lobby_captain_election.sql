BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';

ALTER TABLE public.qwiz_lobby_config ADD COLUMN IF NOT EXISTS election_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.qwiz_captain_ballots (
 room_id uuid NOT NULL REFERENCES public.qwiz_lobby_config(room_id) ON DELETE CASCADE,
 team_id uuid NOT NULL REFERENCES public.org_next_teams(id) ON DELETE CASCADE,
 voter_id uuid NOT NULL REFERENCES public.org_next_players(id) ON DELETE CASCADE,
 candidate_id uuid REFERENCES public.org_next_players(id) ON DELETE SET NULL,
 PRIMARY KEY (room_id,team_id,voter_id)
);
CREATE INDEX IF NOT EXISTS qwiz_captain_ballots_voter_idx ON public.qwiz_captain_ballots(voter_id);
CREATE INDEX IF NOT EXISTS qwiz_captain_ballots_candidate_idx ON public.qwiz_captain_ballots(candidate_id) WHERE candidate_id IS NOT NULL;
ALTER TABLE public.qwiz_captain_ballots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_captain_ballots FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.qwiz_election_start(p_room uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM public.org_next_teams WHERE room_id=p_room;
 IF n=0 OR (SELECT count(*) FROM public.org_next_players WHERE room_id=p_room)<n THEN
  RAISE EXCEPTION 'Для выборов в каждой команде нужен хотя бы один участник';
 END IF;
 -- Build balanced teams in one statement, ignoring old provisional assignments.
 WITH players AS (SELECT id,row_number() OVER (ORDER BY random())-1 AS ix
                   FROM public.org_next_players WHERE room_id=p_room),
      teams AS (SELECT id,row_number() OVER (ORDER BY random())-1 AS ix
                FROM public.org_next_teams WHERE room_id=p_room)
 UPDATE public.org_next_players p SET team_id=t.id
 FROM players a JOIN teams t ON t.ix=mod(a.ix,n) WHERE p.id=a.id;
 INSERT INTO public.qwiz_captain_ballots(room_id,team_id,voter_id)
 SELECT p_room,team_id,id FROM public.org_next_players WHERE room_id=p_room;
 -- The only eligible member of a one-person team needs no ballot UI.
 INSERT INTO public.qwiz_lobby_captains(room_id,team_id,player_id)
 SELECT p_room,b.team_id,(array_agg(b.voter_id))[1]
 FROM public.qwiz_captain_ballots b WHERE b.room_id=p_room GROUP BY b.team_id HAVING count(*)=1;
 UPDATE public.qwiz_lobby_config SET confirmed_at=clock_timestamp() WHERE room_id=p_room;
END $$;

-- Called only by the existing SECURITY DEFINER lobby RPC after its room lock,
-- identity and ownership checks. Captain selection and ballot updates are atomic.
CREATE OR REPLACE FUNCTION public.qwiz_election_vote(p_room uuid,p_player uuid,p_candidate uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_team uuid; members integer; votes integer;
BEGIN
 SELECT b.team_id INTO v_team
 FROM public.qwiz_captain_ballots b JOIN public.org_next_players p
 ON p.id=b.voter_id AND p.team_id=b.team_id
 WHERE b.room_id=p_room AND b.voter_id=p_player;
 IF v_team IS NULL THEN RAISE EXCEPTION 'Голосуют участники, вошедшие до распределения команд';END IF;
 IF EXISTS(SELECT 1 FROM public.qwiz_lobby_captains WHERE room_id=p_room AND team_id=v_team) THEN RETURN;END IF;
 IF NOT EXISTS(SELECT 1 FROM public.qwiz_captain_ballots b JOIN public.org_next_players p
  ON p.id=b.voter_id AND p.team_id=b.team_id WHERE b.room_id=p_room AND b.team_id=v_team AND b.voter_id=p_candidate)
 THEN RAISE EXCEPTION 'Выберите участника своей команды';END IF;
 UPDATE public.qwiz_captain_ballots SET candidate_id=p_candidate
 WHERE room_id=p_room AND team_id=v_team AND voter_id=p_player AND candidate_id IS DISTINCT FROM p_candidate;
 SELECT count(*),count(*) FILTER (WHERE candidate_id=p_candidate) INTO members,votes
 FROM public.qwiz_captain_ballots WHERE room_id=p_room AND team_id=v_team;
 IF votes>members/2 THEN
  INSERT INTO public.qwiz_lobby_captains(room_id,team_id,player_id) VALUES(p_room,v_team,p_candidate);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.qwiz_election_view(p_room uuid,p_player uuid,p_team uuid,p_ready boolean,p_n integer,p_claimed integer,p_open boolean,p_public boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO '' AS $$
DECLARE v_can_vote boolean:=false;v_vote uuid;v_candidates jsonb:='[]'::jsonb;
BEGIN
 -- Voters and candidates are scoped to the caller's team; projection gets only aggregate readiness.
 IF NOT p_public AND p_open AND p_ready AND p_player IS NOT NULL AND p_team IS NOT NULL AND
    NOT EXISTS(SELECT 1 FROM public.qwiz_lobby_captains WHERE room_id=p_room AND team_id=p_team) THEN
  SELECT b.candidate_id INTO v_vote FROM public.qwiz_captain_ballots b
   WHERE b.room_id=p_room AND b.team_id=p_team AND b.voter_id=p_player;
  v_can_vote:=FOUND;
  IF v_can_vote THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) ORDER BY p.joined_at,p.id),'[]'::jsonb)
    INTO v_candidates FROM public.qwiz_captain_ballots b JOIN public.org_next_players p
     ON p.id=b.voter_id AND p.team_id=b.team_id WHERE b.room_id=p_room AND b.team_id=p_team;
  END IF;
 END IF;
 RETURN jsonb_build_object('mode','election','captains_ready',p_n>0 AND p_n=p_claimed,
  'can_vote',v_can_vote,'my_vote',v_vote,'candidates',v_candidates);
END $$;

REVOKE ALL ON FUNCTION public.qwiz_election_start(uuid),public.qwiz_election_vote(uuid,uuid,uuid),
 public.qwiz_election_view(uuid,uuid,uuid,boolean,integer,integer,boolean,boolean) FROM PUBLIC,anon,authenticated;

-- Patch the installed definitions in-place, preserving privileges and all unrelated code.
-- Anchor checks cause the whole migration to roll back if a deployed ABI has drifted.
DO $patch$
DECLARE f regprocedure; src text; anchor text;
BEGIN
 f:='public.qwiz_lobby_view(uuid,boolean)'::regprocedure;src:=pg_get_functiondef(f);
 IF position('public.qwiz_election_view(' IN src)=0 THEN
  anchor:=$a$FROM public.qwiz_lobby_captains c WHERE c.room_id=p_room) ELSE '[]'::jsonb END);$a$;
  IF length(src)-length(replace(src,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'Election lobby view ABI changed';END IF;
  EXECUTE replace(src,anchor,$a$FROM public.qwiz_lobby_captains c WHERE c.room_id=p_room) ELSE '[]'::jsonb END)
  || jsonb_build_object('election_supported',true)
  || CASE WHEN cfg.election_enabled THEN public.qwiz_election_view(p_room,pid,team,cfg.confirmed_at IS NOT NULL,n,claimed,r.phase='lobby',p_public)
          ELSE '{}'::jsonb END;$a$);
 END IF;
 f:='public.qwiz_lobby_action(uuid,text,jsonb)'::regprocedure;src:=pg_get_functiondef(f);
 IF position('public.qwiz_election_start(' IN src)=0 THEN
  anchor:=$a$IF p_action='claim' THEN$a$;
  IF length(src)-length(replace(src,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'Election lobby action ABI changed';END IF;
  EXECUTE replace(src,anchor,$a$IF p_action IN ('elect','restart_election') AND
   (NOT cfg.election_enabled OR cfg.confirmed_at IS NULL OR r.phase<>'lobby') THEN
    RAISE EXCEPTION 'Голосование за капитана недоступно';
 END IF;
 IF p_action='confirm' AND cfg.election_enabled THEN
  IF NOT is_host OR r.phase<>'lobby' THEN RAISE EXCEPTION 'Команды подтверждает преподаватель';END IF;
  IF cfg.confirmed_at IS NULL THEN PERFORM public.qwiz_election_start(p_room);END IF;
 ELSIF p_action='elect' THEN
  IF is_host THEN RAISE EXCEPTION 'Голосуют только участники';END IF;
  PERFORM public.qwiz_election_vote(p_room,pid,nullif(p_input->>'player_id','')::uuid);
 ELSIF p_action='restart_election' THEN
  IF NOT is_host THEN RAISE EXCEPTION 'Голосование перезапускает преподаватель';END IF;
  UPDATE public.qwiz_captain_ballots b SET candidate_id=NULL WHERE b.room_id=p_room AND b.candidate_id IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM public.qwiz_lobby_captains c WHERE c.room_id=b.room_id AND c.team_id=b.team_id);
 ELSIF p_action='claim' THEN$a$);
 END IF;
 f:='public.qwiz_team_admin(uuid,text,jsonb)'::regprocedure;src:=pg_get_functiondef(f);
 IF position('election_enabled' IN src)=0 THEN
  anchor:=$a$mode:=coalesce(p_input->>'mode',r.team_mode);$a$;
  IF length(src)-length(replace(src,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'Election settings ABI changed';END IF;
  src:=replace(src,anchor,anchor||$a$
  if p_action='settings' and mode='election' then
   if not exists(select 1 from public.qwiz_lobby_config where room_id=p_room) then
    raise exception 'Выборы капитанов доступны только в новых комнатах';
   end if;
   mode:='random';
  end if;$a$);
  anchor:=$a$update public.org_next_rooms x set team_mode=mode where x.id=p_room;$a$;
  IF length(src)-length(replace(src,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'Election save settings ABI changed';END IF;
  EXECUTE replace(src,anchor,anchor||$a$
  if p_action='settings' and p_input ? 'mode' then
   update public.qwiz_lobby_config set election_enabled=(p_input->>'mode' IS NOT DISTINCT FROM 'election')
    where room_id=p_room and election_enabled IS DISTINCT FROM (p_input->>'mode' IS NOT DISTINCT FROM 'election');
  end if;$a$);
 END IF;
 f:='public.qwiz_party_control(uuid,text)'::regprocedure;src:=pg_get_functiondef(f);
 IF position('c.election_enabled' IN src)=0 THEN
  anchor:=$a$elsif p_action in ('start','next','reveal','finish') then$a$;
  IF length(src)-length(replace(src,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'Election start ABI changed';END IF;
  EXECUTE replace(src,anchor,anchor||$a$
  if r.phase='lobby' and p_action in ('start','next') and
   exists(select 1 from public.qwiz_lobby_config c where c.room_id=p_room and c.election_enabled and
    (c.confirmed_at IS NULL OR
     (select count(*) from public.org_next_teams where room_id=p_room)>
     (select count(*) from public.qwiz_lobby_captains where room_id=p_room))) then
   raise exception 'Сначала завершите выборы капитанов во всех командах';
  end if;$a$);
 END IF;
END $patch$;
COMMIT;
