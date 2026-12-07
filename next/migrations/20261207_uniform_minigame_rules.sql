-- Ten seconds of instructions for new mini-game rounds. Roulette and Secret Code own their existing 10-second phase.
CREATE OR REPLACE FUNCTION public.org_next_state(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room public.org_next_rooms%rowtype; v_host boolean; v_player public.org_next_players%rowtype;
 v_q jsonb; v_quiz public.org_next_quizzes%rowtype;
 v_teams jsonb; v_players jsonb; v_answers int;
begin
 if (select auth.uid()) is null then raise exception 'Необходим вход'; end if;
 select * into v_room from public.org_next_rooms where code=upper(trim(p_code));
 if not found then raise exception 'Комната не найдена'; end if;
 v_host:=v_room.owner_id=(select auth.uid()) and public.org_quiz_is_admin_check();
 select * into v_player from public.org_next_players p
 where p.room_id=v_room.id and (p.user_id=(select auth.uid())
 or exists(select 1 from public.qwiz_player_device_access d
    where d.room_id=v_room.id and d.player_id=p.id and d.user_id=(select auth.uid()))) limit 1;
 if not v_host and v_player.id is null then raise exception 'Нет доступа к комнате'; end if;
 perform public.qwiz_tick(v_room.code);
 select * into v_room from public.org_next_rooms where id=v_room.id;
 select * into v_quiz from public.org_next_quizzes where id=v_room.quiz_id;
 if v_room.question_index>=0 then
  v_q:=v_quiz.questions->v_room.question_index;
  if v_room.phase in ('lobby','countdown','intermission') then v_q:=null;
  elsif not v_host and v_room.phase not in ('result','finished') then v_q:=v_q-'correct'-'solution'-'explanation';end if;
 else v_q:=null; end if;
 if not v_host then v_q:=public.qwiz_flag_memory_view(v_q,v_room.phase,v_room.ends_at);end if;

 -- PERF-STATE-ROSTER-READS-20261025: values below are overwritten by
 -- qwiz_team_state; skip duplicate teams and host player queries.
 select count(*) into v_answers from public.org_next_answers where room_id=v_room.id and question_index=v_room.question_index;
 return jsonb_build_object(
 'room_id',v_room.id,'code',v_room.code,'title',v_room.title,'phase',v_room.phase,
 'index',v_room.question_index,'total',jsonb_array_length(v_quiz.questions),
 'server_now',clock_timestamp(),'duration',case when v_room.phase='result' then greatest(5,least(30,coalesce((v_q->>'answer_duration')::int,10))) else coalesce((v_q->>'duration')::int,30) end,
 'public_stats',public.qwiz_screen_metrics(v_room.id,v_room.question_index,
  v_room.phase in ('result','finished') or exists(select 1 from public.qwiz_room_activity x where x.room_id=v_room.id and x.kind='round_stats'),v_room.phase='finished'),
 'round_results',case when v_room.phase='intermission' and exists(select 1 from public.qwiz_room_activity x where x.room_id=v_room.id and x.kind='round_stats')
  then public.qwiz_round_results(v_room.id,(select x.card_position from public.qwiz_room_activity x where x.room_id=v_room.id)) else null end,
 'answer',case when v_room.phase='result' then public.qwiz_answer_display(v_quiz.questions->v_room.question_index) else null end,
 'ends_at',case when v_room.phase='intermission' then
 (select a.entered_at+make_interval(secs=>case when a.kind='card_intro'
 then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10)))
 when a.kind='intro' then 9 when a.kind='round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7)))
 else 5 end)
  from public.qwiz_room_activity a where a.room_id=v_room.id and a.kind in ('card_intro','round_stats','intro'))
 else v_room.ends_at end,'question',v_q,'teams',v_teams,'players',v_players,
 'me',case when v_player.id is null then null else jsonb_build_object('id',v_player.id,'team_id',v_player.team_id) end,
 'host',v_host,'eligible',case when v_player.id is null then true else public.qwiz_answer_eligible(v_room.id,v_player.id,v_room.question_index) end,'activity',case when v_room.phase='countdown' then
 (select jsonb_build_object('type','round_intro','title',public.qwiz_card_intro_title(v_room.id,coalesce((v_quiz.questions->v_room.question_index->>'round_index')::int,0)),
  'icon',rb.timeline->coalesce((v_quiz.questions->v_room.question_index->>'round_index')::int,0)->>'icon')
 from public.qwiz_room_builds rb where rb.room_id=v_room.id)
 when v_room.phase='finished' then
 (select jsonb_build_object('type','finale','title',rb.timeline->(jsonb_array_length(rb.timeline)-1)->>'title','sound',coalesce(rb.timeline->(jsonb_array_length(rb.timeline)-1)->'settings'->>'sound','fanfare')) from public.qwiz_room_builds rb where rb.room_id=v_room.id)
 else (select jsonb_build_object('type',a.kind,'title',case when a.kind='card_intro' then public.qwiz_card_intro_title(v_room.id,a.card_position) else a.title end,'icon',case when a.kind='card_intro' then a.settings->>'queued_icon' else null end,'settings',a.settings) from public.qwiz_room_activity a where a.room_id=v_room.id) end,
 'answers_count',v_answers,
 'has_answer',case when v_player.id is null then false else exists(select 1 from public.org_next_answers where room_id=v_room.id and player_id=v_player.id and question_index=v_room.question_index) end)||public.qwiz_team_state(v_room.id,v_host,v_player.id);
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_advance_room(p_room uuid, p_action text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype; q jsonb; v_active public.qwiz_room_activity%rowtype; v_questions jsonb; timeline jsonb;
 v_duration integer;v_next integer;v_prev_card integer;v_next_card jsonb;v_kind text;
 v_card_pos integer; v_stats_seconds integer; v_card jsonb;
begin
 select * into r from public.org_next_rooms where id=p_room for update;
 if not found then raise exception 'Комната не найдена';end if;
 if p_action='next' and r.phase='question' then p_action:='reveal';end if;
 select quiz.questions into v_questions from public.org_next_quizzes quiz where quiz.id=r.quiz_id;
 select rb.timeline into timeline from public.qwiz_room_builds rb where rb.room_id=p_room;
 if p_action='finish' then
  update public.org_next_rooms set phase='finished',ends_at=null where id=p_room;
  delete from public.qwiz_room_activity where room_id=p_room;
 elsif p_action='start' and r.phase='lobby' then
  IF public.qwiz_room_snapshot_issue(p_room) IS NOT NULL THEN
    RAISE EXCEPTION 'Невозможно начать старую комнату: %. Откройте исправленную сборку и создайте новую комнату.',
      public.qwiz_room_snapshot_issue(p_room);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.org_next_players participant WHERE participant.room_id=p_room) THEN
    RAISE EXCEPTION 'Для начала игры нужен хотя бы один подключённый участник. Пригласите игроков по QR-коду.';
  END IF;
  if timeline is not null and jsonb_array_length(timeline)>0 and (timeline->0->>'type'<>'round' or timeline->0->'settings'->>'arcade_mode'='russia_map') then
   v_next_card:=timeline->0;
   if v_next_card->'settings'->>'arcade_mode' in ('rocket','tug','captain','russia_map') then
    insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
    values(p_room,0,v_next_card->>'title','card_intro',
       jsonb_build_object('queued_kind',v_next_card->>'type','queued_settings',v_next_card->'settings',
        'queued_icon',v_next_card->>'icon','lead_seconds',10))
    on conflict(room_id) do update set card_position=0,title=excluded.title,kind=excluded.kind,
       settings=excluded.settings,entered_at=clock_timestamp();
   else
   insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
    values(p_room,0,v_next_card->>'title',v_next_card->>'type',v_next_card->'settings')
    on conflict(room_id) do update set card_position=0,title=excluded.title,kind=excluded.kind,settings=excluded.settings,entered_at=now();
   end if;
   update public.org_next_rooms set phase='intermission',ends_at=null where id=p_room;
  else
   q:=v_questions->0;
   if timeline is not null then
    update public.org_next_rooms set phase='countdown',question_index=0,ends_at=now()+make_interval(secs=>greatest(1,least(5,coalesce((timeline->0->'settings'->>'lead_seconds')::int,5)))) where id=p_room;
   else
    v_duration:=greatest(10,least(120,coalesce((q->>'duration')::integer,30)));
    update public.org_next_rooms set phase='question',question_index=0,ends_at=now()+make_interval(secs=>v_duration) where id=p_room;
   end if;
  end if;
 elsif p_action='reveal' and r.phase='question' then
  q:=v_questions->r.question_index;
  update public.org_next_rooms set phase='result',
    ends_at=clock_timestamp()+make_interval(secs=>greatest(5,least(30,coalesce((q->>'answer_duration')::int,8))))
    where id=p_room;
 elsif p_action='next' and r.phase='intermission' then
  select a.* into v_active from public.qwiz_room_activity a where a.room_id=p_room for update;
  v_card_pos:=v_active.card_position;
  if v_card_pos is null or timeline is null then raise exception 'Переход не найден';end if;
  -- Moderator Next is an explicit override, including active arcade and ballots.
  if v_active.kind='card_intro' then
    update public.qwiz_room_activity
      set kind=v_active.settings->>'queued_kind',settings=v_active.settings->'queued_settings',
          entered_at=clock_timestamp()
      where room_id=p_room;
    return 'intermission';
  end if;
  v_card:=timeline->v_card_pos;
  if exists(select 1 from public.qwiz_room_activity x where x.room_id=p_room and x.kind<>'round_stats'
   and x.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory','russia_map')) then
     v_stats_seconds:=greatest(5,least(10,coalesce((v_card->'settings'->>'stats_seconds')::int,7)));
     update public.qwiz_room_activity set kind='round_stats',title='Итоги раунда',
       settings=jsonb_build_object('stats_seconds',v_stats_seconds,'round_card',v_card_pos),
       entered_at=clock_timestamp() where room_id=p_room;
     return 'intermission';
  end if;
  v_next_card:=timeline->(v_card_pos+1);
  if v_next_card is null or v_next_card->>'type'='finale' then
    update public.org_next_rooms set phase='finished',ends_at=null where id=p_room;
    delete from public.qwiz_room_activity where room_id=p_room;
  elsif (v_next_card->>'type'='round' and coalesce(v_next_card->'settings'->>'arcade_mode','')<>'russia_map') then
    v_next:=coalesce((v_next_card->>'first_question')::int,r.question_index+1);
    update public.org_next_rooms set phase='countdown',question_index=v_next,ends_at=now()+make_interval(secs=>greatest(1,least(5,coalesce((v_next_card->'settings'->>'lead_seconds')::int,5)))) where id=p_room;
    delete from public.qwiz_room_activity where room_id=p_room;
  else
    if v_next_card->'settings'->>'arcade_mode' in ('rocket','tug','captain','russia_map') then
     insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
      values(p_room,v_card_pos+1,v_next_card->>'title','card_intro',
        jsonb_build_object('queued_kind',v_next_card->>'type','queued_settings',v_next_card->'settings',
          'queued_icon',v_next_card->>'icon','lead_seconds',10))
      on conflict(room_id) do update set card_position=excluded.card_position,title=excluded.title,kind=excluded.kind,
        settings=excluded.settings,entered_at=clock_timestamp();
    else
     insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
      values(p_room,v_card_pos+1,v_next_card->>'title',v_next_card->>'type',v_next_card->'settings')
      on conflict(room_id) do update set card_position=excluded.card_position,title=excluded.title,kind=excluded.kind,settings=excluded.settings,entered_at=now();
    end if;
    update public.org_next_rooms set phase='intermission',ends_at=null where id=p_room;
  end if;
 elsif p_action='next' and r.phase='result' then
  v_next:=r.question_index+1;
  if timeline is null then
    if v_next>=jsonb_array_length(v_questions) then
      update public.org_next_rooms set phase='finished',ends_at=null where id=p_room;
    else
      q:=v_questions->v_next;
      v_duration:=greatest(10,least(120,coalesce((q->>'duration')::integer,30)));
      update public.org_next_rooms set phase='question',question_index=v_next,ends_at=now()+make_interval(secs=>v_duration) where id=p_room;
    end if;
  else
    v_prev_card:=coalesce((v_questions->r.question_index->>'round_index')::int,0);
    if v_next<jsonb_array_length(v_questions) and
     coalesce((v_questions->v_next->>'round_index')::int,0)=v_prev_card then
      q:=v_questions->v_next;
      v_duration:=greatest(10,least(120,coalesce((q->>'duration')::integer,30)));
      update public.org_next_rooms set phase='question',question_index=v_next,ends_at=now()+make_interval(secs=>v_duration) where id=p_room;
    else
      v_card:=timeline->v_prev_card;
      v_stats_seconds:=greatest(5,least(10,coalesce((v_card->'settings'->>'stats_seconds')::int,7)));
      insert into public.qwiz_room_activity(room_id,card_position,title,kind,settings)
       values(p_room,v_prev_card,'Итоги раунда','round_stats',
         jsonb_build_object('round_card',v_prev_card,'stats_seconds',v_stats_seconds))
      on conflict(room_id) do update set card_position=excluded.card_position,title=excluded.title,
       kind=excluded.kind,settings=excluded.settings,entered_at=clock_timestamp();
      update public.org_next_rooms set phase='intermission',ends_at=null where id=p_room;
      return 'intermission';
    end if;
  end if;
 else raise exception 'Недопустимое действие для текущего этапа';end if;
 return (select phase from public.org_next_rooms where id=p_room);
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_arcade_duration(p_settings jsonb, p_mode text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 SELECT CASE WHEN p_mode='sequence_memory' THEN greatest(35,least(120,coalesce(nullif(p_settings->>'arcade_seconds','')::int,45)))+10 /* secret-code-reading-window-v2 */
 WHEN p_mode='captain' THEN greatest(90,least(120,coalesce(nullif(p_settings->>'arcade_seconds','')::int,100)))
 ELSE greatest(30,least(120,coalesce(nullif(p_settings->>'arcade_seconds','')::int,
   CASE p_mode WHEN 'rocket' THEN 45 WHEN 'blitz' THEN 60 WHEN 'tug' THEN 45 ELSE 45 END))) END;
$function$;

CREATE OR REPLACE FUNCTION public.qwiz_card_intro_title(p_room uuid, p_card integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c jsonb; modes jsonb; single_mode text; topic_name text; game text;
BEGIN
 SELECT rb.timeline->p_card INTO c FROM public.qwiz_room_builds rb WHERE rb.room_id=p_room;
 IF c IS NULL THEN RETURN 'Следующий раунд';END IF;
 game:=coalesce(c->'settings'->>'arcade_mode','');
 IF game='blitz' THEN RETURN 'Русская рулетка';END IF;
 IF game='captain' THEN RETURN 'Дуэль капитанов';END IF;
 IF game='tug' THEN RETURN 'Тап-баттл';END IF;
 IF game NOT IN ('','russia_map') THEN RETURN coalesce(c->>'title','Командная игра');END IF;
 IF game='russia_map' THEN modes:=coalesce(c->'settings'->'geo_modes','[]'::jsonb);
 ELSE modes:=coalesce(c->'settings'->'flag_modes','[]'::jsonb);END IF;
 IF jsonb_typeof(modes)='array' AND jsonb_array_length(modes)=1 THEN
  single_mode:=modes->>0;
  RETURN CASE single_mode
   WHEN 'country' THEN 'Угадай страну по флагу'
   WHEN 'picker' THEN 'Выбери флаг по названию'
   WHEN 'colors' THEN 'Цвета и полосы флагов'
   WHEN 'symbols' THEN 'Символы и гербы'
   WHEN 'fragments' THEN 'Скрытые фрагменты'
   WHEN 'errors' THEN 'Найди ошибку на флаге'
   WHEN 'similar' THEN 'Похожие флаги'
   WHEN 'assemble' THEN 'Собери флаг'
   WHEN 'multiple' THEN 'Несколько правильных ответов'
   WHEN 'memory' THEN 'Запомни флаг'
   WHEN 'geo' THEN 'География и карты'
   WHEN 'history' THEN 'История флагов'
   WHEN 'locate' THEN 'Найди субъект России'
   WHEN 'identify' THEN 'Узнай регион на карте'
   WHEN 'capital' THEN 'Назови административный центр'
   WHEN 'flag' THEN 'Узнай регион по флагу'
   WHEN 'silhouette' THEN 'Узнай регион по контуру'
   WHEN 'neighbour' THEN 'Соседи регионов России'
   WHEN 'detective' THEN 'Географический детектив'
   WHEN 'district' THEN 'Определи федеральный округ'
   ELSE coalesce(c->>'title','Новый раунд') END;
 END IF;
 IF nullif(c->>'topic_id','') IS NOT NULL THEN
  SELECT t.name INTO topic_name FROM public.qwiz_topics t WHERE t.id=(c->>'topic_id')::uuid;
 END IF;
 RETURN coalesce(topic_name,c->>'title','Новый раунд');
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_host_slide_deck(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 r public.org_next_rooms%rowtype;
 activity public.qwiz_room_activity%rowtype;
 questions jsonb := '[]'::jsonb;
 cards jsonb := '[]'::jsonb;
 slides jsonb := '[]'::jsonb;
 q jsonb; card jsonb; current_q jsonb;
 n int; qn int; total int; card_count int; current_card int; card_position int; slot int;
 use_question boolean; question_index int; visible_card jsonb; kind text; current_kind text;
BEGIN
 IF (SELECT auth.uid()) IS NULL OR NOT public.org_quiz_is_admin_check() THEN
   RAISE EXCEPTION 'Недостаточно прав';
 END IF;
 SELECT * INTO r FROM public.org_next_rooms WHERE code=upper(trim(p_code));
 IF NOT FOUND OR r.owner_id<>(SELECT auth.uid()) THEN
   RAISE EXCEPTION 'Комната недоступна';
 END IF;
 SELECT COALESCE(x.questions,'[]'::jsonb) INTO questions
 FROM public.org_next_quizzes x WHERE x.id=r.quiz_id;
 SELECT COALESCE(rb.timeline,'[]'::jsonb) INTO cards
 FROM public.qwiz_room_builds rb WHERE rb.room_id=r.id;
 SELECT * INTO activity FROM public.qwiz_room_activity a WHERE a.room_id=r.id;
 total:=jsonb_array_length(questions);
 card_count:=coalesce(jsonb_array_length(cards),0);
 qn:=greatest(0,least(greatest(total-1,0),r.question_index));
 current_q:=questions->qn;
 current_card:=CASE
   WHEN r.phase='intermission' AND activity.room_id IS NOT NULL THEN activity.card_position
   WHEN r.phase='finished' THEN card_count-1
   WHEN r.phase='lobby' THEN 0
   ELSE coalesce((current_q->>'round_index')::int,0)
 END;
 current_card:=greatest(0,least(greatest(0,card_count-1),current_card));
 FOR slot IN -1..1 LOOP
   use_question:=FALSE;
   question_index:=NULL;
   card_position:=NULL;
   IF card_count=0 THEN
     question_index:=qn+slot;
     use_question:=question_index BETWEEN 0 AND total-1;
   ELSIF r.phase IN ('question','result','countdown') AND total>0 THEN
     IF slot=0 THEN
       question_index:=qn;use_question:=TRUE;
     ELSIF slot=-1 THEN
       IF qn>0 AND coalesce((questions->(qn-1)->>'round_index')::int,0)=current_card THEN
         question_index:=qn-1;use_question:=TRUE;
       ELSE card_position:=current_card-1;
       END IF;
     ELSE
       IF qn+1<total AND coalesce((questions->(qn+1)->>'round_index')::int,0)=current_card THEN
         question_index:=qn+1;use_question:=TRUE;
       ELSE card_position:=current_card+1;
       END IF;
     END IF;
   ELSE
     card_position:=current_card+slot;
   END IF;
   IF use_question THEN
     q:=questions->question_index;
     visible_card:=jsonb_build_object(
       'position',slot,'index',question_index,'kind','question','type','round',
       'title',coalesce(q->>'round_title','Вопрос '||(question_index+1)),
       'prompt',coalesce(q->>'prompt','Вопрос'),
       'media_url',coalesce(nullif(q->>'media_url',''),nullif(q->>'illustration_url','')),
       'options',coalesce(q->'options','[]'::jsonb),'correct',q->>'correct',
       'mode',null,'card_position',current_card
     );
   ELSIF card_position BETWEEN 0 AND card_count-1 THEN
     card:=cards->card_position;kind:=coalesce(card->>'type','break');
     visible_card:=jsonb_build_object(
       'position',slot,'index',coalesce((card->>'first_question')::int,-1),
       'kind',CASE WHEN kind='finale' THEN 'final' ELSE 'activity' END,
       'type',kind,'title',case card->'settings'->>'arcade_mode' when 'captain' then 'Дуэль капитанов' when 'blitz' then 'Русская рулетка' else coalesce(card->>'title',kind) end,
       'prompt',CASE
         WHEN card->'settings'->>'arcade_mode'='russia_map' THEN 'Индивидуальная карта 89 субъектов России · задания и прогресс игроков'
         WHEN card->'settings'->>'arcade_mode' IS NOT NULL THEN 'Командная мини-игра · ход и результаты в реальном времени'
         WHEN kind='team_stats' THEN 'Рейтинг команд по набранным очкам'
         WHEN kind='player_stats' THEN 'Личный рейтинг участников'
         WHEN kind='finale' THEN 'Финальный рейтинг игроков и команд'
         ELSE coalesce(card->>'title','Следующий этап') END,
       'media_url',null,'options','[]'::jsonb,'correct',null,
       'mode',card->'settings'->>'arcade_mode','card_position',card_position
     );
   ELSE
     visible_card:=jsonb_build_object('position',slot,'index',-1,
       'kind',CASE WHEN slot<0 THEN 'start' ELSE 'final' END,
       'type',CASE WHEN slot<0 THEN 'intro' ELSE 'finale' END,
       'title',CASE WHEN slot<0 THEN 'Начало игры' ELSE 'Финал игры' END,
       'prompt',CASE WHEN slot<0 THEN 'Присоединение игроков' ELSE 'Итоги и награды' END,
       'options','[]'::jsonb,'mode',null);
   END IF;
   slides:=slides||jsonb_build_array(visible_card);
 END LOOP;
 RETURN jsonb_build_object('index',qn,'total',total,'phase',r.phase,
    'activity_card',current_card,'cards_total',card_count,'slides',slides);
END
$function$;

CREATE OR REPLACE FUNCTION public.qwiz_party_control(p_room uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype; v public.qwiz_room_pauses%rowtype;
 a public.qwiz_room_activity%rowtype;v_stage_seconds integer;
begin
 if (select auth.uid()) is null or not public.org_quiz_is_admin_check() then raise exception 'Недостаточно прав';end if;
 select * into r from public.org_next_rooms where id=p_room for update;
 if not found or r.owner_id<>(select auth.uid()) then raise exception 'Комната не найдена';end if;
 if p_action='pause' then
  if r.phase not in ('countdown','question','result','intermission') then raise exception 'Пауза доступна во время игры';end if;
  if r.phase='intermission' then
   select * into a from public.qwiz_room_activity where room_id=p_room;
   if not found or a.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory') then
    raise exception 'Соревновательные мини-игры автоматически завершаются без паузы';end if;
   v_stage_seconds:=case when a.settings->>'arcade_mode'='russia_map'
     then public.qwiz_geo_total_seconds(a.settings)
     else case a.kind when 'card_intro' then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10))) when 'round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7))) when 'intro' then 9 when 'break' then 12 when 'team_stats' then 9 when 'player_stats' then 9 else 10 end end;
  end if;
  if exists(select 1 from public.qwiz_room_pauses where room_id=p_room) then return jsonb_build_object('phase',r.phase,'paused',true);end if;
  insert into public.qwiz_room_pauses(room_id,remaining_ms)
   values(p_room,case when r.phase='intermission' then greatest(0,floor(extract(epoch from(a.entered_at+make_interval(secs=>v_stage_seconds)-clock_timestamp()))*1000)::bigint)
      when r.ends_at is null then -1 else greatest(0,floor(extract(epoch from(r.ends_at-clock_timestamp()))*1000)::bigint) end);
  update public.org_next_rooms set ends_at=null where id=p_room;
  return jsonb_build_object('phase',r.phase,'paused',true);
 elsif p_action='resume' then
  delete from public.qwiz_room_pauses where room_id=p_room returning * into v;
  if not found then return jsonb_build_object('phase',r.phase,'paused',false);end if;
  if r.phase='intermission' and v.remaining_ms>=0 then
    select * into a from public.qwiz_room_activity where room_id=p_room;
    if found then
     v_stage_seconds:=case when a.settings->>'arcade_mode'='russia_map'
       then public.qwiz_geo_total_seconds(a.settings)
       else case a.kind when 'card_intro' then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10))) when 'round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7))) when 'intro' then 9 when 'break' then 12 when 'team_stats' then 9 when 'player_stats' then 9 else 10 end end;
     update public.qwiz_room_activity set entered_at=clock_timestamp()-make_interval(secs=>greatest(0.001,v_stage_seconds-v.remaining_ms/1000.0)) where room_id=p_room;
    end if;
  end if;
  if r.phase not in ('finished','lobby','intermission') and v.remaining_ms>=0 then
   update public.org_next_rooms set ends_at=clock_timestamp()+make_interval(secs=>greatest(0.001,v.remaining_ms/1000.0)) where id=p_room;
  end if;
  return jsonb_build_object('phase',r.phase,'paused',false);
 elsif p_action in ('start','next','reveal','finish') then
  if r.phase='lobby' and p_action in ('start','next') and
   exists(select 1 from public.qwiz_lobby_config c where c.room_id=p_room and c.election_enabled and
    (c.confirmed_at IS NULL OR
     (select count(*) from public.org_next_teams where room_id=p_room)>
     (select count(*) from public.qwiz_lobby_captains where room_id=p_room))) then
   raise exception 'Сначала завершите выборы капитанов во всех командах';
  end if;
 if p_action='start' and r.phase='lobby' and EXISTS(select 1 from public.qwiz_lobby_config where room_id=p_room) and (r.team_mode='random' AND NOT EXISTS(select 1 from public.qwiz_lobby_config where room_id=p_room and confirmed_at is not null) OR r.team_mode='captain' AND ((SELECT count(*) from public.qwiz_lobby_captains where room_id=p_room)<>(SELECT count(*) from public.org_next_teams where room_id=p_room)) OR r.team_mode='captain' AND EXISTS(select 1 from public.org_next_players WHERE room_id=p_room and team_id is null) OR r.team_mode='manual' OR NOT EXISTS(select 1 from public.org_next_players WHERE room_id=p_room)) then raise exception 'Сначала завершите формирование команд';end if;
  -- Prevent finishing a lobby that has never started.
  if p_action='finish' and r.phase='lobby' then
   raise exception 'Игра ещё не началась. Ненужную комнату можно удалить из списка.';
  end if;
  if p_action='finish' or p_action='next' then
    delete from public.qwiz_room_pauses where room_id=p_room;
  elsif exists(select 1 from public.qwiz_room_pauses where room_id=p_room) then
    raise exception 'Сначала продолжите игру';
  end if;
  if p_action='next' and r.phase='countdown' then
    update public.org_next_rooms set ends_at=clock_timestamp()-interval '1 second'
      where id=p_room;
    perform public.qwiz_tick(r.code);
    return jsonb_build_object('phase',(select phase from public.org_next_rooms where id=p_room),'paused',false);
  end if;

  -- In Geography of Russia, Next advances one internal question across all
  -- participating devices, not the entire round. No advancement without host permission.
  if p_action='next' and r.phase='intermission' then
    select * into a from public.qwiz_room_activity where room_id=p_room;
    if found and a.settings->>'arcade_mode'='russia_map' and a.kind<>'card_intro' then
      if exists(select 1 from public.qwiz_geo_runs g where g.room_id=p_room
        and g.card_position=a.card_position and g.current_index<jsonb_array_length(g.tasks))
      then
        update public.qwiz_geo_runs g set
          current_index=least(jsonb_array_length(g.tasks),g.current_index+1),
          updated_at=clock_timestamp()
        where g.room_id=p_room and g.card_position=a.card_position
          and g.current_index<jsonb_array_length(g.tasks);
        insert into public.qwiz_geo_control_steps(room_id,step) values(p_room,1)
          on conflict(room_id) do update set step=public.qwiz_geo_control_steps.step+1;
        return jsonb_build_object('phase','intermission','geo_advanced',true);
      end if;
    end if;
    if found and a.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory') then
      perform public.qwiz_arcade_finalize(p_room,a.card_position);
      perform public.qwiz_boost_lock(p_room);
    end if;
  end if;
  return jsonb_build_object('phase',public.org_next_advance(p_room,p_action),'paused',false);
 end if;
 raise exception 'Неизвестное действие';
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_public_screen(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.org_next_rooms%rowtype;q jsonb;total int;activity jsonb;metrics jsonb;reveal boolean;final_card jsonb;
begin
 if p_code is null or p_code !~ '^[A-F0-9]{8}$' then raise exception 'Неверный код';end if;
 perform public.qwiz_tick(p_code);
 select * into r from public.org_next_rooms where code=p_code;
 if not found then raise exception 'Комната не найдена';end if;
 select jsonb_array_length(x.questions),case when r.question_index>=0 then x.questions->r.question_index else null end into total,q from public.org_next_quizzes x where x.id=r.quiz_id;
 if r.phase='intermission' then
  select jsonb_build_object('type',a.kind,'title',case when a.kind='card_intro' then public.qwiz_card_intro_title(r.id,a.card_position) else a.title end,'icon',case when a.kind='card_intro' then coalesce(a.settings->>'queued_icon','flag') else '◉' end,'sound',coalesce(a.settings->>'sound','none'),'settings',jsonb_build_object('arcade_mode',coalesce(a.settings->>'arcade_mode',a.settings->'queued_settings'->>'arcade_mode'),'arcade_seconds',coalesce(a.settings->>'arcade_seconds',a.settings->'queued_settings'->>'arcade_seconds'))) into activity from public.qwiz_room_activity a where a.room_id=r.id;
 elsif r.phase='countdown' then
  select rb.timeline->coalesce((q->>'round_index')::int,0) into final_card from public.qwiz_room_builds rb where rb.room_id=r.id;
  if final_card is not null then
   activity:=jsonb_build_object('type','round_intro','title',public.qwiz_card_intro_title(r.id,coalesce((q->>'round_index')::int,0)),
    'icon',coalesce(final_card->>'icon','round'),'settings',final_card->'settings');
  end if;
 elsif r.phase='finished' then
  select rb.timeline->(jsonb_array_length(rb.timeline)-1) into final_card from public.qwiz_room_builds rb where rb.room_id=r.id;
  activity:=jsonb_build_object('type','finale','title',coalesce(final_card->>'title','Финал игры'),'sound',coalesce(final_card->'settings'->>'sound','fanfare'));
 end if;
 reveal:=r.phase in ('result','finished') or exists(select 1 from public.qwiz_room_activity x where x.room_id=r.id and r.phase='intermission' and x.kind='round_stats') or coalesce(activity->>'type','') in ('team_stats','player_stats');
 metrics:=public.qwiz_screen_metrics(r.id,r.question_index,reveal,r.phase='finished');
 return jsonb_build_object('code',r.code,'title',r.title,'phase',r.phase,'index',r.question_index,'total',total,
 'server_now',clock_timestamp(),'ends_at',case when r.phase='intermission' then
 (select a.entered_at+make_interval(secs=>case when a.kind='card_intro'
 then greatest(1,least(10,coalesce((a.settings->>'lead_seconds')::int,10)))
 when a.kind='intro' then 9 when a.kind='round_stats' then greatest(5,least(10,coalesce((a.settings->>'stats_seconds')::int,7)))
 else 5 end)
 from public.qwiz_room_activity a where a.room_id=r.id and a.kind in ('card_intro','round_stats','intro'))
 else r.ends_at end,'duration',case when r.phase='result' then greatest(5,least(30,coalesce((q->>'answer_duration')::int,10))) else coalesce((q->>'duration')::int,30) end,
 'question',case when r.phase in ('question','result') then public.qwiz_flag_memory_view(q-'correct'-'solution'-'explanation',r.phase,r.ends_at) else null end,
 'answer',case when r.phase='result' then public.qwiz_answer_display(q) else null end,
 'activity',activity,'round_results',case when r.phase='intermission' and exists(select 1 from public.qwiz_room_activity x where x.room_id=r.id and x.kind='round_stats')
  then public.qwiz_round_results(r.id,(select x.card_position from public.qwiz_room_activity x where x.room_id=r.id)) else null end,
 'round_sound',q->>'round_sound',
 'lobby_teams',case when r.phase='lobby' then (select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'position',t.position,'name',t.name,'members',(select count(*) from public.org_next_players p where p.team_id=t.id)) order by t.position),'[]'::jsonb) from public.org_next_teams t where t.room_id=r.id) else '[]'::jsonb end)||metrics;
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
   if a.settings->>'arcade_mode'='blitz' then
     perform public.qwiz_roulette_ensure(r.id);
     if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position) then
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.betting_ends_at<=clock_timestamp() and x.settled_at is null) then
         perform public.qwiz_roulette_settle(r.id,a.card_position,false);
       end if;
       if exists(select 1 from public.qwiz_roulette_rounds x where x.room_id=r.id and x.card_position=a.card_position and x.result_ends_at>clock_timestamp()) then return false;end if;
       select * into r from public.org_next_rooms where id=r.id for update;
       if r.phase<>'intermission' or not exists(select 1 from public.qwiz_room_activity z where z.room_id=r.id and z.card_position=a.card_position and z.settings->>'arcade_mode'='blitz') then return false;end if;
       perform public.qwiz_arcade_finalize(r.id,a.card_position);
       perform public.qwiz_advance_room(r.id,'next');return true;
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
   if a.settings->>'arcade_mode' in ('rocket','blitz','tug','captain','sequence_memory') then
      -- Recheck after acquiring the room lock: other tick callers may race.
      stage_seconds:=public.qwiz_arcade_duration(a.settings,a.settings->>'arcade_mode');
     if clock_timestamp()<a.entered_at+make_interval(secs=>stage_seconds)
       and not public.qwiz_stage_everyone_done(r.id) then return false;end if;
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
   return true;
 end if;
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

UPDATE public.qwiz_build_cards SET title='Дуэль капитанов' WHERE settings->>'arcade_mode'='captain' AND title IN ('Мэмори капитанов','Мемори капитанов','Дуэль капитанов · Memory');
