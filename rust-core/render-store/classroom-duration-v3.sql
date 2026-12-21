-- Only the reviewed, idle V2->V3 installer includes this file.
-- The old CHECK name is not assumed: compare its parsed expression with the
-- exact predecessor, then widen only newly issued native (catalog_layout=2) rows.
CREATE TEMP TABLE qwiz_lesson_reference(admit_until timestamptz,expires_at timestamptz,enrolled_at timestamptz,
 CHECK((admit_until IS NULL AND expires_at<=enrolled_at+interval '600 seconds') OR
       (admit_until IS NOT NULL AND enrolled_at<admit_until AND admit_until<expires_at
        AND admit_until<=enrolled_at+interval '600 seconds' AND expires_at<=enrolled_at+interval '900 seconds'))) ON COMMIT DROP;
DO $range$ DECLARE old_name name; BEGIN
 SELECT conname INTO STRICT old_name FROM pg_constraint WHERE conrelid='qwiz_release.classroom_group'::regclass
 AND pg_get_constraintdef(oid)=(SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='pg_temp.qwiz_lesson_reference'::regclass);
 EXECUTE format('ALTER TABLE qwiz_release.classroom_group DROP CONSTRAINT %I',old_name);
END $range$;
ALTER TABLE qwiz_release.classroom_group ADD COLUMN scheduled_lesson boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT classroom_window_v3 CHECK(
 (NOT scheduled_lesson AND ((admit_until IS NULL AND expires_at<=enrolled_at+interval '600 seconds') OR
 (admit_until IS NOT NULL AND enrolled_at<admit_until AND admit_until<expires_at AND admit_until<=enrolled_at+interval '600 seconds' AND expires_at<=enrolled_at+interval '900 seconds')))
 OR (scheduled_lesson AND catalog_layout=2 AND admit_until IS NOT NULL AND enrolled_at<admit_until
 AND admit_until<=enrolled_at+interval '540 seconds' AND expires_at>=admit_until+interval '2160 seconds'
 AND expires_at<=enrolled_at+interval '24 hours'));
-- From the prepared server deck and native per-mode configs; never caller input.
CREATE FUNCTION qwiz_release.lesson_seconds(p_room uuid,teams integer) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path='' AS $length$
DECLARE amount bigint; card jsonb; team_slots int; special record; BEGIN
 IF teams NOT BETWEEN 1 AND 15 THEN RETURN NULL; END IF;
 SELECT 540+900+coalesce(sum((q->>'duration')::bigint+(q->>'answer_duration')::bigint+
 coalesce((b.timeline->((q->>'round_index')::int)#>>'{settings,lead_seconds}')::int,5)+
 coalesce((b.timeline->((q->>'round_index')::int)#>>'{settings,stats_seconds}')::int,7)+
 CASE WHEN q->>'kind'='video' THEN 35 ELSE 0 END),0)+10*jsonb_array_length(b.timeline)
 INTO amount FROM public.org_next_rooms r JOIN public.org_next_quizzes quiz ON quiz.id=r.quiz_id
 JOIN public.qwiz_room_builds b ON b.room_id=r.id CROSS JOIN LATERAL jsonb_array_elements(quiz.questions) q
 WHERE r.id=p_room GROUP BY b.timeline;
 IF amount IS NULL THEN RETURN NULL; END IF;
 SELECT captain_config cc,noise_config nc,roulette_config rc INTO STRICT special FROM public.qwiz_fixture_prepared_rooms WHERE room_id=p_room;
 IF special.cc IS NOT NULL THEN amount:=amount+(special.cc->>'duration_seconds')::bigint+coalesce((special.cc->>'bonus_vote_seconds')::bigint,60); END IF;
 IF special.rc IS NOT NULL THEN amount:=amount+10+(special.rc->>'seconds')::bigint; END IF;
 IF special.nc IS NOT NULL THEN
  team_slots:=CASE WHEN special.nc->>'noise_mode'='hall' THEN teams ELSE 1 END;
  amount:=amount+33+team_slots*(special.nc->>'duration_seconds')::bigint+2*(team_slots-1);
 END IF;
 SELECT amount+coalesce(sum(greatest((config->>'duration')::bigint,(config->>'count')::bigint*((config->>'seconds')::bigint+(config->>'answer')::bigint))),0)
 INTO amount FROM public.qwiz_fixture_geo_cards WHERE room_id=p_room;
 -- Fail before publishing anything rather than silently truncating overnight decks.
 IF amount IS NULL OR amount>86400 THEN RETURN NULL; END IF;
 RETURN greatest(2700,amount)::int;
END $length$;
REVOKE ALL ON FUNCTION qwiz_release.lesson_seconds(uuid,int) FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator,qwiz_fixture_answer_runtime;
