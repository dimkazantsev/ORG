CREATE OR REPLACE FUNCTION public.qwiz_answer_eligible(p_room uuid, p_player uuid, p_index integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare settings jsonb; c_teams int;c_players int;v_pos int;v_joined timestamptz;
begin
 if not exists(select 1 from public.org_next_players p where p.id=p_player and p.room_id=p_room and p.team_id is not null and p.entry_question<=greatest(p_index,0)) then return false;end if;
 if p_index<0 then return true;end if;
 if public.qwiz_roulette_skipped(p_room,p_player,(select (q.questions->p_index->>'round_index')::integer from public.org_next_rooms r join public.org_next_quizzes q on q.id=r.quiz_id where r.id=p_room)) then return false;end if;
 select rb.timeline->coalesce((q.questions->p_index->>'round_index')::int,0)->'settings'
 into settings
 from public.org_next_rooms r join public.org_next_quizzes q on q.id=r.quiz_id
 left join public.qwiz_room_builds rb on rb.room_id=r.id where r.id=p_room;
 if settings is null then return true;end if;
 c_teams:=nullif(settings->>'team_cap','')::int;
 c_players:=nullif(settings->>'player_cap','')::int;
 if c_teams is not null then
  select t.position into v_pos from public.org_next_players p join public.org_next_teams t on t.id=p.team_id
   where p.id=p_player and p.room_id=p_room;
  if v_pos>c_teams then return false;end if;
 end if;
 if c_players is not null then
  select count(*) into v_pos from public.org_next_players a
  where a.room_id=p_room and
   (a.joined_at,a.id)<=(select p.joined_at,p.id from public.org_next_players p where p.id=p_player and p.room_id=p_room);
  if v_pos>c_players then return false;end if;
 end if;
 return true;
end $function$;
