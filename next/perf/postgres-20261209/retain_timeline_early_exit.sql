-- Keep the early-exit EXISTS queries: measured full-array aggregation was slower.
SET LOCAL lock_timeout='3s';
DO $guard$ BEGIN
 IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase<>'finished') THEN RAISE EXCEPTION 'Active room: migration deferred'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_party_state(text)'::regprocedure)) <> 'b410b15171cffca146a83d4c673c215a' THEN RAISE EXCEPTION 'Unexpected function definition'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.qwiz_party_state(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; r uuid; left_ms bigint; penalty jsonb;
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

 IF s->>'phase'='question' AND NOT coalesce((s->>'host')::boolean,false) THEN
  penalty:=public.qwiz_penalty_for_question(r,(s#>>'{me,team_id}')::uuid,(s->>'index')::int);
  IF penalty IS NOT NULL THEN
   s:=s||jsonb_build_object('penalty',penalty);
   IF penalty->>'kind'='time_fog' THEN
    IF s->>'ends_at' IS NOT NULL THEN
     s:=jsonb_set(s,'{ends_at}',to_jsonb((s->>'ends_at')::timestamptz-make_interval(secs=>(penalty->>'cut_seconds')::double precision)),true);
    END IF;
    s:=jsonb_set(s,'{duration}',to_jsonb(greatest(1,coalesce((s->>'duration')::numeric,30)-(penalty->>'cut_seconds')::numeric)),true);
   END IF;
  END IF;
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
