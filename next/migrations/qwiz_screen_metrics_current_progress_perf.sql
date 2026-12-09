-- Avoid reading historical rows when only the current team progress is visible.
-- Preserve function signature, security, all revealed and final metrics.
SET LOCAL lock_timeout='2s';
CREATE OR REPLACE FUNCTION public.qwiz_screen_metrics(p_room uuid, p_index integer, p_reveal boolean, p_final boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with records as (
 select m.player_id,m.team_id,m.question_index,r.duration,r.closed_at,a.id answer_id,a.correct,a.points,
  case when a.id is null then r.duration::numeric else
   greatest(0,least(r.duration::numeric,extract(epoch from(a.created_at-r.started_at)))) end elapsed,
  case when a.id is null then 1::numeric else
   greatest(0,least(1::numeric,extract(epoch from(a.created_at-r.started_at))/r.duration)) end normalized
 from public.qwiz_run_members m join public.qwiz_question_runs r using(room_id,question_index)
 left join public.org_next_answers a on a.room_id=m.room_id and a.player_id=m.player_id and a.question_index=m.question_index
 where m.room_id=p_room AND (p_reveal OR p_final OR m.question_index=p_index)
), current_team as (
 select team_id,count(*) members,count(answer_id) answered,count(*) filter(where correct) correct,
 avg(elapsed) mean_seconds,avg(normalized) mean_normalized
 from records where question_index=p_index group by team_id
), previous_team as (
 select distinct on(team_id) team_id,avg(normalized) mean_normalized
 from records where p_reveal and question_index<p_index and closed_at is not null
 group by team_id,question_index order by team_id,question_index desc
), all_team as (
 select team_id,avg(normalized) mean_normalized from records where p_final and closed_at is not null group by team_id
), team_rows as (
 select t.id,t.name,t.position,t.score,
 coalesce(c.members,(select count(*) from public.org_next_players op where op.team_id=t.id)) members,
 coalesce(c.answered,0) answered,c.correct,round(c.mean_seconds,2) mean_seconds,
 case when p_final then at.mean_normalized else c.mean_normalized end speed,
 case when p_reveal and pt.mean_normalized>0 and c.mean_normalized>0 then round(100*(pt.mean_normalized/c.mean_normalized-1),1) else null end speed_delta,
 row_number() over(order by
  case when p_final then t.score end desc,
  case when p_reveal then case when p_final then at.mean_normalized else c.mean_normalized end end asc nulls last,
  t.position) rank
 from public.org_next_teams t left join current_team c on c.team_id=t.id
 left join previous_team pt on pt.team_id=t.id left join all_team at on at.team_id=t.id where t.room_id=p_room
), player_rows as (
 select op.id,coalesce(nullif(max(sa.nickname),''),nullif(max(sp.nickname),''),nullif(max(op.name),''),'Игрок '||lpad(row_number() over(order by op.joined_at,op.id)::text,2,'0')) nickname,
 op.joined_at,coalesce(sum(a.points),0) score,count(a.id) answers,count(a.id) filter(where a.correct) correct,
 max(case when a.question_index=p_index then a.correct::int else 0 end) latest_correct,
 min(rec.elapsed) filter(where a.question_index=p_index and a.correct) latest_elapsed,
 avg(rec.normalized) filter(where a.correct) mean_correct_time
 from public.org_next_players op
 left join public.org_next_answers a on a.room_id=op.room_id and a.player_id=op.id
 left join records rec on rec.player_id=a.player_id and rec.question_index=a.question_index
 left join public.qwiz_student_accounts sa on sa.id=op.student_account_id
 left join public.qwiz_student_profiles sp on sp.user_id=op.user_id
 where op.room_id=p_room group by op.id
), ranked_players as (
 select *,row_number() over(order by score desc,latest_correct desc,latest_elapsed asc nulls last,mean_correct_time asc nulls last,joined_at,id) rank from player_rows
), question_rows as (
 select r.question_index,q.questions->r.question_index->>'prompt' prompt,count(rec.player_id) participants,
 count(rec.answer_id) answered,count(*) filter(where rec.correct) correct,
 round(100*count(*) filter(where rec.correct)/nullif(count(rec.player_id)::numeric,0),1) correct_rate
 from public.qwiz_question_runs r join public.org_next_rooms room on room.id=r.room_id
 join public.org_next_quizzes q on q.id=room.quiz_id
 left join records rec on rec.question_index=r.question_index
 where r.room_id=p_room and r.closed_at is not null and coalesce(q.questions->r.question_index->>'kind','single')<>'poll'
 group by r.question_index,q.questions
)
select jsonb_build_object(
 'teams',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'position',position,'rank',rank,
 'score',case when p_reveal then score else null end,'members',members,'answered',answered,
 'correct',case when p_reveal then correct else null end,'mean_seconds',case when p_reveal then mean_seconds else null end,
 'speed_delta',speed_delta) order by rank) from team_rows),'[]'::jsonb),
 'players',case when p_reveal then coalesce((select jsonb_agg(jsonb_build_object('nickname',nickname,'score',score,'answers',answers,
 'correct',correct,'latest_seconds',round(latest_elapsed,2),'position',rank) order by rank) from ranked_players),'[]'::jsonb) else '[]'::jsonb end,
 'question_stats',case when p_final then coalesce((select jsonb_agg(jsonb_build_object('index',question_index,'prompt',prompt,
 'participants',participants,'answered',answered,'correct',correct,'incorrect',answered-correct,'unanswered',participants-answered,
  'correct_rate',correct_rate,'incorrect_rate',round(100*incorrect/nullif(participants::numeric,0),1)) order by question_index) from (select *,answered-correct incorrect from question_rows)x),'[]'::jsonb) else '[]'::jsonb end
);
$function$;
