CREATE OR REPLACE FUNCTION public.qwiz_party_projection_read(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  s jsonb;
  r public.org_next_rooms%rowtype;
  left_ms bigint;
BEGIN
  s:=qwiz_internal.qwiz_public_screen_read(p_code);
  SELECT * INTO r FROM public.org_next_rooms WHERE code=p_code;
  IF NOT FOUND THEN RETURN s; END IF;

  s:=jsonb_set(s,'{teams}',
    public.qwiz_boost_teams(s->'teams',r.id,coalesce((s->>'index')::int,-1)),true);
  SELECT p.remaining_ms INTO left_ms
  FROM public.qwiz_room_pauses p WHERE p.room_id=r.id;
  IF left_ms IS NOT NULL AND left_ms>=0 THEN
    s:=jsonb_set(s,'{ends_at}',
      to_jsonb(clock_timestamp()+make_interval(secs=>left_ms/1000.0)),true);
    -- Apply memory redaction to the frozen deadline before returning public state.
    IF s->>'phase'='question' AND jsonb_typeof(s->'question')='object' THEN
      s:=jsonb_set(s,'{question}',public.qwiz_flag_memory_view(
        s->'question','question',(s->>'ends_at')::timestamptz),true);
    END IF;
  END IF;

  IF s->>'phase' = 'result' THEN
    -- Result is controlled by the DB room phase. q.options contain any
    -- image_url records; s.answer comes from qwiz_answer_display.
    -- Never expose solution keys on either phase.
    IF jsonb_typeof(s->'question')='object' THEN
      s:=jsonb_set(s,'{question}',(s->'question') -
        'correct'::text-'solution'::text-'option_labels'::text,true);
    END IF;
  ELSE
    IF jsonb_typeof(s->'question')='object' THEN
      s:=jsonb_set(s,'{question}',(s->'question') -
        'correct'::text-'solution'::text -
        'option_labels'::text,true);
    END IF;
    s:=s-'answer';
  END IF;

  s:=public.qwiz_cinema_snapshot(s,r.id);
  RETURN s||jsonb_build_object('team_lobby',public.qwiz_lobby_view(r.id,true))||jsonb_build_object('paused',left_ms IS NOT NULL,
    'screen_settings',coalesce(
      (SELECT jsonb_build_object('sound_enabled',p.sound_enabled,'volume',p.volume,'music_enabled',p.music_enabled)
       FROM public.qwiz_projector_preferences p WHERE p.room_id=r.id),
      jsonb_build_object('sound_enabled',true,'volume',45)));
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_party_state_read(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; r uuid; left_ms bigint; penalty jsonb;
begin
 s:=qwiz_internal.org_next_state_read(p_code);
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
DROP FUNCTION qwiz_internal.transition_hint(uuid,text,int);
