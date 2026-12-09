-- Automatic ticks are opportunistic; another transaction holding the room lock can finish first.
-- Manual controls and answer writes retain their existing locking semantics.
SET LOCAL lock_timeout='2s';
CREATE OR REPLACE FUNCTION public.qwiz_tick_pre_noise(p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype; q jsonb; secs int;
 a public.qwiz_room_activity%rowtype; stage_seconds int;
begin
 if p_code is null or p_code !~ '^[A-F0-9]{8}$' then return false;end if;
 -- Most of the 40 simultaneous viewers only READ; do not acquire a write lock on every poll.
 select * into r from public.org_next_rooms where code=p_code;
 if not found or r.phase in ('lobby','finished') or public.qwiz_party_paused(r.id) then return false;end if;
 if r.phase='intermission' then
   select * into a from public.qwiz_room_activity where room_id=r.id;
   if not found then return false;end if;
   if a.settings->>'arcade_mode'='blitz' then
     perform public.qwiz_roulette_ensure(r.id);
     if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position) then
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.betting_ends_at<=clock_timestamp() and x.settled_at is null) then
         perform public.qwiz_roulette_settle(r.id,a.card_position,false);
       end if;
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.result_ends_at>clock_timestamp()) then return false;end if;
       select * into r from public.org_next_rooms where id=r.id FOR UPDATE SKIP LOCKED;
 if not found then return false;end if;
       if r.phase<>'intermission' or public.qwiz_party_paused(r.id) or not exists(select 1 from public.qwiz_room_activity z where z.room_id=r.id and z.card_position=a.card_position and z.settings->>'arcade_mode'='blitz') then return false;end if;
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.result_ends_at>clock_timestamp()) then return false;end if;
       perform public.qwiz_arcade_finalize(r.id,a.card_position);
       perform public.qwiz_advance_room(r.id,'next');
       BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
       return true;
     end if;
   end if;
   if a.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory') then
     stage_seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
     -- Skip the remaining time only after every eligible action is finished.
     if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds)
       and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
     -- Already awarded rounds can wait for bonus voting without room writes.
     if exists(select 1 from public.qwiz_arcade_runs ar
       where ar.room_id=r.id and ar.card_position=a.card_position
        and ar.awarded_at IS NOT NULL)
       and public.qwiz_bonus_eligible(r.id,a.card_position)
       and clock_timestamp()<public.qwiz_arcade_vote_start(r.id,a.card_position)
         +make_interval(secs=>public.qwiz_bonus_window(r.id,a.card_position))
       AND NOT public.qwiz_bonus_vote_complete(r.id,a.card_position)
       
     then return false;end if;
   else
     stage_seconds:=case when a.settings->>'arcade_mode'='russia_map' then public.qwiz_geo_total_seconds(a.settings) else case a.kind when 'card_intro' then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10))) when 'round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7))) when 'intro' then 9 when 'break' then 12 when 'team_stats' then 9 when 'player_stats' then 9 else 10 end end;
     if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds) and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
   end if;
   select * into r from public.org_next_rooms where id=r.id FOR UPDATE SKIP LOCKED;
 if not found then return false;end if;
   if r.phase<>'intermission' or public.qwiz_party_paused(r.id) then return false;end if;
   select * into a from public.qwiz_room_activity where room_id=r.id;
   if not found then return false;end if;
   if a.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory') then
      -- Recheck after acquiring the room lock: other tick callers may race.
      stage_seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
     if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds)
       and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
     if a.settings->>'arcade_mode'='rocket' then
       update public.qwiz_arcade_runner_players rp set eliminated_at=clock_timestamp()
       from public.qwiz_arcade_runs run where rp.room_id=r.id and rp.card_position=a.card_position
         and run.room_id=rp.room_id and run.card_position=rp.card_position and rp.eliminated_at is null
         and clock_timestamp()>run.started_at+make_interval(secs=>public.qwiz_runner_obstacle_at(rp.cleared+1)+0.42);
     end if;
     perform public.qwiz_arcade_finalize(r.id,a.card_position);
     if public.qwiz_bonus_eligible(r.id,a.card_position) AND
       clock_timestamp()<public.qwiz_arcade_vote_start(r.id,a.card_position)
         +make_interval(secs=>public.qwiz_bonus_window(r.id,a.card_position))
       AND NOT public.qwiz_bonus_vote_complete(r.id,a.card_position)
       
      then return false;end if;
     perform public.qwiz_boost_lock(r.id);
   else
      stage_seconds:=case when a.settings->>'arcade_mode'='russia_map' then public.qwiz_geo_total_seconds(a.settings) else case a.kind when 'card_intro' then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10))) when 'round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7))) when 'intro' then 9 when 'break' then 12 when 'team_stats' then 9 when 'player_stats' then 9 else 10 end end;
      if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds) and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
   end if;
   perform public.qwiz_advance_room(r.id,'next');
   BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
   return true;
 end if;

 IF r.phase='question' AND r.cinema_mode IS NOT NULL AND r.ends_at IS NULL THEN
  IF r.cinema_wait_until>clock_timestamp() THEN RETURN false; END IF;
  SELECT * INTO r FROM public.org_next_rooms WHERE id=r.id FOR UPDATE SKIP LOCKED;
 if not found then return false;end if;
  IF r.phase<>'question' OR r.cinema_mode IS NULL OR r.ends_at IS NOT NULL
     OR r.cinema_wait_until>clock_timestamp() OR public.qwiz_party_paused(r.id) THEN RETURN false; END IF;
  IF r.cinema_frame_url IS NOT NULL THEN
    SELECT z.questions->r.question_index INTO q FROM public.org_next_quizzes z WHERE z.id=r.quiz_id;
    secs:=greatest(10,least(120,coalesce((q->>'duration')::int,30)));
    UPDATE public.org_next_rooms SET cinema_mode='frame',ends_at=clock_timestamp()+make_interval(secs=>secs) WHERE id=r.id;
    UPDATE public.qwiz_question_runs run SET started_at=x.ends_at-make_interval(secs=>secs),deadline=x.ends_at,duration=secs FROM public.org_next_rooms x WHERE x.id=r.id AND run.room_id=r.id AND run.question_index=r.question_index;
  ELSE
    PERFORM public.qwiz_advance_room(r.id,'reveal');
  END IF;
  BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
  RETURN true;
 END IF;
 if r.ends_at is null or (r.ends_at>clock_timestamp() and not (r.phase='question' and public.qwiz_stage_everyone_done(r.id))) then return false;end if;
 select * into r from public.org_next_rooms where id=r.id FOR UPDATE SKIP LOCKED;
 if not found then return false;end if;
 if r.ends_at is null or (r.ends_at>clock_timestamp() and not (r.phase='question' and public.qwiz_stage_everyone_done(r.id))) or r.phase not in ('countdown','question','result') or public.qwiz_party_paused(r.id) then return false;end if;
 if r.phase='countdown' then
  select x.questions->r.question_index into q from public.org_next_quizzes x where x.id=r.quiz_id;
  secs:=greatest(10,least(120,coalesce((q->>'duration')::int,30)));
  update public.org_next_rooms set phase='question',ends_at=clock_timestamp()+make_interval(secs=>secs) where id=r.id;
 elsif r.phase='question' then perform public.qwiz_advance_room(r.id,'reveal');
 elsif r.phase='result' then perform public.qwiz_advance_room(r.id,'next');
 end if;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_roulette_ensure(p_room uuid)
 RETURNS qwiz_roulette_rounds
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a public.qwiz_room_activity%rowtype; rr public.qwiz_roulette_rounds%rowtype;
 n integer; b integer; slots integer[]; seconds integer;
BEGIN
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.settings->>'arcade_mode' IS DISTINCT FROM 'blitz' OR a.kind='card_intro' THEN RETURN NULL; END IF;
 SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=a.card_position;
 IF FOUND THEN RETURN rr; END IF;
 -- An existing legacy arcade run cannot be converted into roulette.
 IF EXISTS(SELECT 1 FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position) THEN RETURN NULL; END IF;
 -- No legacy round is changed. Lock only initial creation.
 PERFORM 1 FROM public.org_next_rooms WHERE id=p_room AND phase='intermission' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM public.qwiz_room_activity WHERE room_id=p_room;
 IF NOT FOUND OR a.settings->>'arcade_mode' IS DISTINCT FROM 'blitz' OR a.kind='card_intro' THEN RETURN NULL; END IF;
 SELECT * INTO rr FROM public.qwiz_roulette_rounds WHERE room_id=p_room AND card_position=a.card_position;
 IF FOUND THEN RETURN rr; END IF;
 IF EXISTS(SELECT 1 FROM public.qwiz_arcade_runs WHERE room_id=p_room AND card_position=a.card_position) THEN RETURN NULL; END IF;
 LOOP
  b:=get_byte(extensions.gen_random_bytes(1),0); EXIT WHEN b<252;
 END LOOP;
 n:=1+b%7;
 SELECT array_agg(x ORDER BY x) INTO slots FROM
   (SELECT i AS x FROM generate_series(1,8) i ORDER BY extensions.gen_random_bytes(16) LIMIT n) draw;
 seconds:=public.qwiz_roulette_bet_seconds(a.settings);
 INSERT INTO public.qwiz_arcade_runs(room_id,card_position,mode,started_at)
 VALUES(p_room,a.card_position,'blitz',a.entered_at);
 INSERT INTO public.qwiz_roulette_rounds(room_id,card_position,started_at,betting_ends_at,result_ends_at,blocked_slots)
 VALUES(p_room,a.card_position,a.entered_at,a.entered_at+make_interval(secs=>10+seconds),
 a.entered_at+make_interval(secs=>16+seconds),slots) RETURNING * INTO rr;
 RETURN rr;
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_tick(p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a record; n int;
BEGIN
 SELECT q.mode,q.seconds,q.roster,x.entered_at,r.id,q.id AS attempt INTO a
 FROM public.org_next_rooms r JOIN public.qwiz_room_activity x ON x.room_id=r.id AND x.settings->>'arcade_mode'='noise'
 JOIN public.qwiz_noise_attempt q ON q.id::text=x.settings->>'_noise_attempt' AND q.room_id=r.id
 WHERE r.code=p_code AND r.phase='intermission';
 IF NOT FOUND THEN RETURN public.qwiz_tick_pre_noise(p_code);END IF;
 n:=CASE WHEN a.mode='hall' THEN jsonb_array_length(a.roster) ELSE 1 END;
 IF clock_timestamp()<a.entered_at+make_interval(secs=>33+n*a.seconds+greatest(0,n-1)*2)
 OR public.qwiz_party_paused(a.id) THEN RETURN false;END IF;
 PERFORM 1 FROM public.org_next_rooms r WHERE r.id=a.id FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM public.qwiz_room_activity x WHERE x.room_id=a.id AND x.settings->>'_noise_attempt'=a.attempt::text)
 OR public.qwiz_party_paused(a.id) THEN RETURN false;END IF;
 PERFORM public.qwiz_advance_room(a.id,'next');
 BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||p_code,false);
 EXCEPTION WHEN OTHERS THEN NULL;END;
 RETURN true;
END $function$;
