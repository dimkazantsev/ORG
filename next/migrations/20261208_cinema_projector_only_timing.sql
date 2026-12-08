BEGIN;
-- Preserve configured question duration; only the projector plays the 10-second clip.
CREATE OR REPLACE FUNCTION public.qwiz_cinema_ready(p_code text, p_index integer, p_expected timestamp with time zone, p_mode text, p_key uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.org_next_rooms%rowtype; secs integer;
BEGIN
 IF p_code IS NULL OR p_code !~ '^[A-F0-9]{8}$' OR p_mode IS NULL OR p_mode NOT IN ('video','frame','skip') OR p_expected IS NULL THEN RETURN false; END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code FOR UPDATE;
 IF NOT FOUND OR r.phase<>'question' OR r.question_index IS DISTINCT FROM p_index
   OR r.cinema_wait_until IS DISTINCT FROM p_expected OR r.cinema_mode IS NULL
   OR public.qwiz_party_paused(r.id) THEN RETURN false; END IF;

 IF NOT (r.owner_id IS NOT DISTINCT FROM (SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=r.id AND k.control_key=p_key
 )) THEN RETURN false; END IF;
 SELECT greatest(10,least(120,coalesce((z.questions->r.question_index->>'duration')::int,30))) INTO secs FROM public.org_next_quizzes z WHERE z.id=r.quiz_id;
 secs:=coalesce(secs,30);
 IF p_mode='skip' THEN
   IF r.ends_at IS NOT NULL THEN RETURN false; END IF;
   PERFORM public.qwiz_advance_room(r.id,'reveal');
 ELSIF p_mode='frame' AND r.cinema_frame_url IS NOT NULL AND (r.ends_at IS NULL OR r.cinema_mode<>'frame') THEN
   UPDATE public.org_next_rooms SET cinema_mode='frame',ends_at=coalesce(r.ends_at,clock_timestamp()+make_interval(secs=>secs)) WHERE id=r.id;
 ELSIF p_mode='video' AND r.cinema_mode='waiting' AND r.ends_at IS NULL THEN
   UPDATE public.org_next_rooms SET cinema_mode='video',ends_at=clock_timestamp()+make_interval(secs=>secs) WHERE id=r.id;
 ELSE RETURN false;
 END IF;

 IF p_mode IN ('video','frame') AND r.ends_at IS NULL THEN
  UPDATE public.qwiz_question_runs run
   SET started_at=x.ends_at-make_interval(secs=>secs),deadline=x.ends_at,duration=secs
   FROM public.org_next_rooms x
   WHERE x.id=r.id AND run.room_id=r.id AND run.question_index=r.question_index
     AND x.ends_at IS NOT NULL;
 END IF;
 BEGIN PERFORM realtime.send(jsonb_build_object('changed',true),'phase','org-next-'||r.code,false); EXCEPTION WHEN OTHERS THEN NULL; END;
 RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_party_state(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; r uuid; left_ms bigint;
begin
 s:=public.org_next_state(p_code);
 r:=(s->>'room_id')::uuid;
 s:=jsonb_set(s,'{public_stats,teams}',public.qwiz_boost_teams(s#>'{public_stats,teams}',r,coalesce((s->>'index')::int,-1)),true);
 select p.remaining_ms into left_ms from public.qwiz_room_pauses p where p.room_id=r;
 if left_ms is not null and left_ms>=0 then
   s:=jsonb_set(s,'{ends_at}',to_jsonb(clock_timestamp()+make_interval(secs=>left_ms/1000.0)),true);
   -- Guest state: never reveal memory choices before the frozen study interval ends.
   if s->>'phase'='question'
     and coalesce((s->>'host')::boolean,false)=false
     and jsonb_typeof(s->'question')='object' then
     s:=jsonb_set(s,'{question}',public.qwiz_flag_memory_view(
       s->'question','question',(s->>'ends_at')::timestamptz),true);
   end if;
 end if;
 s:=public.qwiz_cinema_snapshot(s,r);
 IF NOT coalesce((s->>'host')::boolean,false) AND s#>>'{question,kind}'='video' THEN
  s:=s#-'{question,media_url}';
 END IF;
 IF coalesce((s->>'host')::boolean,false) AND EXISTS(SELECT 1 FROM public.org_next_rooms x WHERE x.id=r AND x.owner_id=(SELECT auth.uid())) THEN
  s:=s||jsonb_build_object('cinema_control_key',(SELECT k.control_key FROM public.qwiz_cinema_projector_keys k WHERE k.room_id=r));
 END IF;

 return s||jsonb_build_object('roulette_skip',public.qwiz_roulette_skipped(r,(s->'me'->>'id')::uuid,public.qwiz_roulette_current_card(r)))||jsonb_build_object('team_effects',public.qwiz_team_effect_history(r,coalesce((s->>'host')::boolean,false)),'team_lobby',public.qwiz_lobby_view(r,false))||jsonb_build_object('control_revision',case when coalesce((s->>'host')::boolean,false) then public.qwiz_control_revision(r) else null end,'paused',left_ms is not null,
  'has_geo_round',exists(select 1 from public.qwiz_room_builds rb,
     jsonb_array_elements(rb.timeline) card
     where rb.room_id=r and card->'settings'->>'arcade_mode'='russia_map'),
  'has_arcade_round',exists(select 1 from public.qwiz_room_builds rb
     cross join lateral jsonb_array_elements(rb.timeline) card
     where rb.room_id=r
       and card->>'type' in ('round','bonus','duel')
       and card->'settings'->>'arcade_mode' in ('blitz','captain','tug','sequence_memory')));
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_record_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q jsonb; secs int; start_time timestamptz; finish_time timestamptz;
begin
 if new.phase in ('question','result') and (old.phase is distinct from new.phase or old.question_index<>new.question_index) then
  select x.questions->new.question_index into q from public.org_next_quizzes x where x.id=new.quiz_id;
  secs:=greatest(10,least(120,coalesce((q->>'duration')::int,30)));
  finish_time:=case when new.phase='question' then new.ends_at else old.ends_at end;

  IF (new.phase='question' AND new.cinema_mode IS NOT NULL)
     OR (new.phase='result' AND old.cinema_mode IS NOT NULL) THEN
   finish_time:=coalesce(finish_time,clock_timestamp()+make_interval(secs=>secs));
  END IF;
  start_time:=finish_time-make_interval(secs=>secs);
  insert into public.qwiz_question_runs(room_id,question_index,started_at,deadline,duration,answer_duration)
   values(new.id,new.question_index,start_time,finish_time,secs,greatest(5,least(30,coalesce((q->>'answer_duration')::int,10))))
   on conflict(room_id,question_index) do nothing;
  insert into public.qwiz_run_members(room_id,question_index,player_id,team_id)
   select new.id,new.question_index,p.id,p.team_id from public.org_next_players p
   where p.room_id=new.id and public.qwiz_answer_eligible(new.id,p.id,new.question_index)
   on conflict do nothing;
  if new.phase='result' then
   update public.qwiz_question_runs set closed_at=least(clock_timestamp(),deadline),answer_deadline=old.ends_at
    where room_id=new.id and question_index=new.question_index;
  end if;
 elsif new.phase='finished' and old.phase='question' then
  update public.qwiz_question_runs set closed_at=least(clock_timestamp(),deadline)
   where room_id=new.id and question_index=new.question_index;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_tick(p_code text)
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
   if a.kind='card_intro' and a.settings#>>'{queued_settings,arcade_mode}'='blitz' then return false;end if;
   if a.settings->>'arcade_mode'='blitz' then
     perform public.qwiz_roulette_ensure(r.id);
     if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position) then
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.betting_ends_at<=clock_timestamp() and x.settled_at is null) then
         perform public.qwiz_roulette_settle(r.id,a.card_position,false);
       end if;
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.result_ends_at>clock_timestamp()) then return false;end if;
       select * into r from public.org_next_rooms where id=r.id for update;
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
   select * into r from public.org_next_rooms where id=r.id for update;
   if r.phase<>'intermission' or public.qwiz_party_paused(r.id) then return false;end if;
   select * into a from public.qwiz_room_activity where room_id=r.id;
   if not found then return false;end if;
   if a.kind='card_intro' and a.settings#>>'{queued_settings,arcade_mode}'='blitz' then return false;end if;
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
  SELECT * INTO r FROM public.org_next_rooms WHERE id=r.id FOR UPDATE;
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
 select * into r from public.org_next_rooms where id=r.id for update;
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
COMMIT;
