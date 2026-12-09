-- Preserve eligibility, team limits, roulette skips and late join restrictions.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='45s';
DO $verify$ DECLARE before_value jsonb;after_value jsonb; BEGIN
 IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase<>'finished') THEN RAISE EXCEPTION 'Active room: migration deferred'; END IF;
 IF md5(pg_get_functiondef('public.qwiz_answer_eligible(uuid,uuid,integer)'::regprocedure)) <> 'f47fa506f325394cd9407ea9ae5b8262' THEN RAISE EXCEPTION 'Unexpected function definition'; END IF;
 SELECT jsonb_agg(jsonb_build_array(p.id,i.question_index,public.qwiz_answer_eligible(p.room_id,p.id,i.question_index)) ORDER BY p.id,i.question_index)
 FROM public.org_next_players p JOIN public.org_next_rooms r ON r.id=p.room_id CROSS JOIN LATERAL generate_series(-1,r.question_index+1) i(question_index) INTO before_value;
 EXECUTE $ddl$CREATE OR REPLACE FUNCTION public.qwiz_answer_eligible(p_room uuid, p_player uuid, p_index integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare settings jsonb; c_teams int;c_players int;v_pos int;v_round int; v_player public.org_next_players%rowtype;
begin
 select * into v_player from public.org_next_players p where p.id=p_player and p.room_id=p_room and p.team_id is not null and p.entry_question<=greatest(p_index,0);
 if not found then return false;end if;
 if p_index<0 then return true;end if;
 select (q.questions->p_index->>'round_index')::integer,rb.timeline->coalesce((q.questions->p_index->>'round_index')::int,0)->'settings'
 into v_round,settings
 from public.org_next_rooms r join public.org_next_quizzes q on q.id=r.quiz_id
 left join public.qwiz_room_builds rb on rb.room_id=r.id where r.id=p_room;
 if public.qwiz_roulette_skipped(p_room,p_player,v_round) then return false;end if;
 if settings is null then return true;end if;
 c_teams:=nullif(settings->>'team_cap','')::int;
 c_players:=nullif(settings->>'player_cap','')::int;
 if c_teams is not null then
  select t.position into v_pos from public.org_next_teams t where t.id=v_player.team_id and t.room_id=p_room;
  if v_pos>c_teams then return false;end if;
 end if;
 if c_players is not null then
  select count(*) into v_pos from public.org_next_players a
  where a.room_id=p_room and
   (a.joined_at,a.id)<=(v_player.joined_at,v_player.id);
  if v_pos>c_players then return false;end if;
 end if;
 return true;
end $function$
$ddl$;
 SELECT jsonb_agg(jsonb_build_array(p.id,i.question_index,public.qwiz_answer_eligible(p.room_id,p.id,i.question_index)) ORDER BY p.id,i.question_index)
 FROM public.org_next_players p JOIN public.org_next_rooms r ON r.id=p.room_id CROSS JOIN LATERAL generate_series(-1,r.question_index+1) i(question_index) INTO after_value;
 IF before_value IS DISTINCT FROM after_value THEN RAISE EXCEPTION 'Eligibility regression'; END IF;
END $verify$;
