-- Close previous owner rooms atomically, including hidden archived sessions.
CREATE OR REPLACE FUNCTION public.qwiz_close_owner_rooms(p_keep uuid)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE v_owner uuid := (SELECT auth.uid()); v_count integer;
BEGIN
 IF v_owner IS NULL OR NOT public.org_quiz_is_admin_check() THEN RAISE EXCEPTION 'Недостаточно прав'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qwiz-room-owner:'||(SELECT auth.uid())::text,0));
 UPDATE public.org_next_rooms SET phase='finished',ends_at=NULL
 WHERE owner_id=v_owner AND phase<>'finished' AND id IS DISTINCT FROM p_keep;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.qwiz_close_owner_rooms(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.org_next_create_room(p_quiz uuid, p_title text, p_teams integer DEFAULT 4)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_code text; v_n integer; i integer;
begin
 if (select auth.uid()) is null or not public.org_quiz_is_admin_check() then raise exception 'Недостаточно прав'; end if;
 if not exists(select 1 from public.org_next_quizzes where id=p_quiz and owner_id=(select auth.uid())) then raise exception 'Набор не найден'; end if;
 if p_teams is null or p_teams not between 1 and 15 then raise exception 'Число команд: от 1 до 15'; end if;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qwiz-room-owner:'||(SELECT auth.uid())::text,0));
 PERFORM public.qwiz_close_owner_rooms(NULL);
 for i in 1..15 loop
  v_code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  exit when not exists(select 1 from public.org_next_rooms where code=v_code);
 end loop;
 if exists(select 1 from public.org_next_rooms where code=v_code) then raise exception 'Не удалось создать код'; end if;
 insert into public.org_next_rooms(quiz_id,owner_id,code,title)
 values(p_quiz,(select auth.uid()),v_code,left(trim(coalesce(nullif(p_title,''),'Новая игра')),140)) returning id into v_id;
 for v_n in 1..p_teams loop
  insert into public.org_next_teams(room_id,position,name) values(v_id,v_n,public.qwiz_new_team_name(v_id));
 end loop;
 INSERT INTO public.qwiz_lobby_config(room_id) VALUES(v_id) ON CONFLICT(room_id) DO NOTHING;
 return v_code;
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_prepare_room_mode(p_build uuid, p_title text, p_teams integer, p_force_new boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_owner uuid;v_build public.qwiz_builds%rowtype;
 compiled jsonb;quiz_id uuid;room_id uuid;room_code text;
BEGIN
 v_owner:=(SELECT auth.uid());
 IF v_owner IS NULL OR NOT public.org_quiz_is_admin_check() THEN
   RAISE EXCEPTION 'Недостаточно прав';
 END IF;
 IF p_teams IS NULL OR p_teams NOT BETWEEN 1 AND 15 THEN
   RAISE EXCEPTION 'Количество команд: от 1 до 15';
 END IF;

 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qwiz-room-owner:'||(SELECT auth.uid())::text,0));
 -- Serializes two browser tabs/devices preparing this build.
 -- The second transaction sees the first transaction's new room.
 SELECT * INTO v_build FROM public.qwiz_builds
 WHERE id=p_build AND owner_id=v_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Сборка не найдена'; END IF;

 -- Enforce explicit selected modes exactly as before, including missing cards.
 compiled:=public.qwiz_compile_build(p_build,p_title,false);

 SELECT r.id,r.code INTO room_id,room_code
 FROM public.org_next_rooms r
 JOIN public.qwiz_room_builds rb ON rb.room_id=r.id
 JOIN public.org_next_quizzes q ON q.id=r.quiz_id
 WHERE NOT coalesce(p_force_new,false) AND rb.build_id=p_build AND r.owner_id=v_owner AND r.phase='lobby'
   -- Reuse the current unoccupied lobby regardless of build timestamp.
   -- Content will be refreshed below while nobody has joined.
   AND q.id=r.quiz_id
   AND (SELECT count(*) FROM public.org_next_teams t WHERE t.room_id=r.id)=p_teams
   AND NOT EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=r.id)
   AND NOT EXISTS(SELECT 1 FROM public.org_next_answers a WHERE a.room_id=r.id)
   AND NOT EXISTS(SELECT 1 FROM public.qwiz_archived_rooms a WHERE a.room_id=r.id)
 ORDER BY r.created_at DESC,r.id DESC LIMIT 1;

 IF room_id IS NOT NULL THEN
   PERFORM public.qwiz_close_owner_rooms(room_id);
   -- Serialized by the owner/build FOR UPDATE lock above. Refresh only an
   -- empty lobby, never an active session or any room with participants.
   UPDATE public.org_next_quizzes quiz
   SET title=compiled->>'title',questions=compiled->'questions'
   WHERE quiz.id=(SELECT live.quiz_id FROM public.org_next_rooms live WHERE live.id=room_id);
   UPDATE public.qwiz_room_builds snapshot SET timeline=compiled->'timeline' WHERE snapshot.room_id=(SELECT existing_room.id FROM public.org_next_rooms existing_room WHERE existing_room.code=room_code AND existing_room.owner_id=v_owner);
   UPDATE public.org_next_rooms live SET title=compiled->>'title',setup_issues=compiled->'issues'
   WHERE live.id=room_id;
   INSERT INTO public.qwiz_lobby_config(room_id) VALUES(room_id) ON CONFLICT ON CONSTRAINT qwiz_lobby_config_pkey DO NOTHING;
 RETURN jsonb_build_object('code',room_code,'room_id',room_id,
     'total_questions',jsonb_array_length(compiled->'questions'),
     'issues',compiled->'issues','reused',true);
 END IF;

 INSERT INTO public.org_next_quizzes(owner_id,title,questions)
 VALUES(v_owner,compiled->>'title',compiled->'questions')
 RETURNING id INTO quiz_id;

 room_code:=public.org_next_create_room(quiz_id,compiled->>'title',p_teams);
 SELECT r.id INTO room_id FROM public.org_next_rooms r
 WHERE r.code=room_code AND r.owner_id=v_owner;
 INSERT INTO public.qwiz_room_builds(room_id,build_id,timeline)
 VALUES(room_id,p_build,compiled->'timeline');
 UPDATE public.org_next_rooms r SET setup_issues=compiled->'issues'
 WHERE r.id=room_id;

 INSERT INTO public.qwiz_lobby_config(room_id) VALUES(room_id) ON CONFLICT ON CONSTRAINT qwiz_lobby_config_pkey DO NOTHING;
 RETURN jsonb_build_object('code',room_code,'room_id',room_id,
   'total_questions',jsonb_array_length(compiled->'questions'),
   'issues',compiled->'issues','reused',false);
END $function$;

CREATE OR REPLACE FUNCTION public.qwiz_prepare_room(p_build uuid, p_title text DEFAULT NULL::text, p_teams integer DEFAULT 4)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT public.qwiz_prepare_room_mode(p_build,p_title,p_teams,false);
$$;
REVOKE ALL ON FUNCTION public.qwiz_prepare_room_mode(uuid,text,integer,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.qwiz_prepare_room_mode(uuid,text,integer,boolean) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.qwiz_repeat_finished_room(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE old_room public.org_next_rooms%rowtype;
        fresh_id uuid; fresh_code text; team_count integer; question_count integer; source_build uuid; compiled jsonb; fresh_quiz uuid; previous_build text; previous_used text;
BEGIN
 IF (SELECT auth.uid()) IS NULL OR NOT public.org_quiz_is_admin_check() THEN
   RAISE EXCEPTION 'Недостаточно прав';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qwiz-room-owner:'||(SELECT auth.uid())::text,0));
 SELECT * INTO old_room
 FROM public.org_next_rooms r
 WHERE r.id=p_room AND r.owner_id=(SELECT auth.uid()) AND r.phase='finished' FOR UPDATE;
 IF NOT FOUND THEN
   RAISE EXCEPTION 'Повторный запуск доступен только для вашей завершённой игры';
 END IF;
 SELECT count(*)::integer INTO team_count FROM public.org_next_teams t WHERE t.room_id=p_room;
 IF team_count NOT BETWEEN 1 AND 15 THEN RAISE EXCEPTION 'Некорректный состав команд'; END IF;


 SELECT b.build_id INTO source_build FROM public.qwiz_room_builds b WHERE b.room_id=p_room;
 IF source_build IS NOT NULL THEN
   -- No reuse of the old quiz ID: changing a new lobby must never change
   -- the archived question order or the archived results.
   previous_build:=coalesce(current_setting('qwiz.replay_build',true),'');
   previous_used:=coalesce(current_setting('qwiz.replay_used',true),'');
   PERFORM set_config('qwiz.replay_build',source_build::text,true);
   PERFORM set_config('qwiz.replay_used','{}',true);
   compiled:=public.qwiz_compile_build(source_build,old_room.title,false);
   PERFORM set_config('qwiz.replay_build',previous_build,true);
   PERFORM set_config('qwiz.replay_used',previous_used,true);
   INSERT INTO public.org_next_quizzes(owner_id,title,questions)
     VALUES(old_room.owner_id,compiled->>'title',compiled->'questions') RETURNING id INTO fresh_quiz;
   fresh_code:=public.org_next_create_room(fresh_quiz,old_room.title,team_count);
   SELECT r.id INTO fresh_id FROM public.org_next_rooms r WHERE r.code=fresh_code AND r.owner_id=old_room.owner_id;
   IF fresh_id IS NULL THEN RAISE EXCEPTION 'Новая игровая комната не создана'; END IF;
   INSERT INTO public.qwiz_room_builds(room_id,build_id,timeline) VALUES(fresh_id,source_build,compiled->'timeline');
   UPDATE public.org_next_rooms SET setup_issues=compiled->'issues' WHERE id=fresh_id;
   UPDATE public.org_next_teams t SET name=old_team.name
     FROM public.org_next_teams old_team
     WHERE t.room_id=fresh_id AND old_team.room_id=p_room AND t.position=old_team.position;
   INSERT INTO public.qwiz_lobby_config(room_id) VALUES(fresh_id) ON CONFLICT DO NOTHING;
   RETURN jsonb_build_object('room_id',fresh_id,'code',fresh_code,'phase','lobby','source_room',old_room.code,
     'total_questions',jsonb_array_length(compiled->'questions'),'teams',team_count,'players',0,'reused',false);
 END IF;
 -- Same finished-room row lock serializes replay requests from two devices.

 -- reused_lobby_is_valid: reuse only an EMPTY unarchived lobby copied from this
 -- exact quiz and build timeline. Actual played sessions remain independent.
 SELECT candidate.id,candidate.code INTO fresh_id,fresh_code
 FROM public.org_next_rooms candidate
 LEFT JOIN public.qwiz_room_builds cb ON cb.room_id=candidate.id
 LEFT JOIN public.qwiz_room_builds sb ON sb.room_id=p_room
 WHERE candidate.owner_id=old_room.owner_id
  AND candidate.quiz_id=old_room.quiz_id
  AND candidate.title=old_room.title
  AND candidate.phase='lobby'
  AND candidate.created_at>old_room.created_at
  AND candidate.id<>p_room
  AND cb.build_id IS NOT DISTINCT FROM sb.build_id
  AND cb.timeline IS NOT DISTINCT FROM sb.timeline
  AND (SELECT count(*) FROM public.org_next_teams t WHERE t.room_id=candidate.id)=team_count
  AND NOT EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=candidate.id)
  AND NOT EXISTS(SELECT 1 FROM public.org_next_answers a WHERE a.room_id=candidate.id)
  AND NOT EXISTS(SELECT 1 FROM public.qwiz_archived_rooms a WHERE a.room_id=candidate.id)
 ORDER BY candidate.created_at DESC,candidate.id DESC LIMIT 1;
 IF fresh_id IS NOT NULL THEN
  PERFORM public.qwiz_close_owner_rooms(fresh_id);
  SELECT jsonb_array_length(q.questions) INTO question_count
  FROM public.org_next_quizzes q WHERE q.id=old_room.quiz_id;
  RETURN jsonb_build_object('room_id',fresh_id,'code',fresh_code,
    'phase','lobby','source_room',old_room.code,'total_questions',question_count,
    'teams',team_count,'players',0,'reused',true);
 END IF;

 -- Create a genuinely new session through the existing checked constructor.
 fresh_code:=public.org_next_create_room(old_room.quiz_id,old_room.title,team_count);
 SELECT r.id INTO fresh_id FROM public.org_next_rooms r
 WHERE r.code=fresh_code AND r.owner_id=(SELECT auth.uid());
 IF fresh_id IS NULL THEN RAISE EXCEPTION 'Новая игровая комната не создана'; END IF;
 UPDATE public.org_next_rooms r SET setup_issues=old_room.setup_issues WHERE r.id=fresh_id;
 INSERT INTO public.qwiz_room_builds(room_id,build_id,timeline)
 SELECT fresh_id,b.build_id,b.timeline FROM public.qwiz_room_builds b WHERE b.room_id=p_room;
 UPDATE public.org_next_teams t SET name=old_team.name
 FROM public.org_next_teams old_team
 WHERE t.room_id=fresh_id AND old_team.room_id=p_room AND t.position=old_team.position;
 SELECT jsonb_array_length(q.questions) INTO question_count
 FROM public.org_next_quizzes q WHERE q.id=old_room.quiz_id;
 RETURN jsonb_build_object('room_id',fresh_id,'code',fresh_code,
   'phase','lobby','source_room',old_room.code,'total_questions',question_count,
   'teams',team_count,'players',0,'reused',false);
END
$function$;

CREATE OR REPLACE FUNCTION public.qwiz_remove_room(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid:=(select auth.uid());v_room public.org_next_rooms%rowtype;
 v_has_data boolean;v_quiz uuid;
begin
 if v_owner is null or not public.org_quiz_is_admin_check() then raise exception 'Недостаточно прав';end if;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qwiz-room-owner:'||(SELECT auth.uid())::text,0));
 select * into v_room from public.org_next_rooms where id=p_room and owner_id=v_owner for update;
 if not found then raise exception 'Комната не найдена или нет прав';end if;
 v_has_data:=(v_room.phase<>'lobby' or exists(select 1 from public.org_next_players where room_id=p_room)
  or exists(select 1 from public.org_next_answers where room_id=p_room));
 if v_has_data then
   update public.org_next_rooms set phase='finished',ends_at=null where id=p_room and owner_id=v_owner and phase<>'finished';
   insert into public.qwiz_archived_rooms(room_id,owner_id) values(p_room,v_owner) on conflict(room_id) do nothing;
   return jsonb_build_object('removed',true,'archived',true);
 end if;
 v_quiz:=v_room.quiz_id;
 delete from public.org_next_rooms where id=p_room and owner_id=v_owner;
 -- Delete orphaned compiled quiz only when it belongs to the user and no other room uses it.
 if not exists(select 1 from public.org_next_rooms where quiz_id=v_quiz) then
   delete from public.org_next_quizzes where id=v_quiz and owner_id=v_owner;
 end if;
 return jsonb_build_object('removed',true,'archived',false);
end $function$;

CREATE OR REPLACE FUNCTION public.qwiz_host_rooms()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_user uuid;
BEGIN
 v_user:=(SELECT auth.uid());
 IF v_user IS NULL OR NOT public.org_quiz_is_admin_check()
 THEN RAISE EXCEPTION 'Недостаточно прав'; END IF;
 RETURN (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'id',r.id,'code',r.code,'title',r.title,'phase',r.phase,
   'players',(SELECT count(*) FROM public.org_next_players p WHERE p.room_id=r.id),
   'teams',(SELECT count(*) FROM public.org_next_teams t WHERE t.room_id=r.id),
   'created_at',r.created_at) ORDER BY r.created_at DESC),'[]'::jsonb)
  FROM (
   SELECT rooms.* FROM public.org_next_rooms rooms
   WHERE rooms.owner_id=v_user
     AND NOT EXISTS(SELECT 1 FROM public.qwiz_archived_rooms a WHERE a.room_id=rooms.id)
     AND NOT (
      rooms.phase='finished'
      AND NOT EXISTS(SELECT 1 FROM public.org_next_players p WHERE p.room_id=rooms.id)
      AND NOT EXISTS(SELECT 1 FROM public.org_next_answers a WHERE a.room_id=rooms.id)
     )
   ORDER BY (rooms.phase<>'finished') DESC, rooms.created_at DESC LIMIT 30
  ) r
 );
END $function$;
