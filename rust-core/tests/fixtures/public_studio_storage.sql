-- Loopback editor storage for real saved builds, never a production migration.
BEGIN;
DO $$ BEGIN IF current_database()<>'qwiz_geo_stand' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR
 NOT EXISTS(SELECT FROM public.qwiz_rust_public_answer_fixture WHERE marker) THEN RAISE EXCEPTION 'fixture refused'; END IF; END $$;
ALTER TABLE public.qwiz_builds ADD COLUMN owner_id uuid REFERENCES auth.users(id), ADD COLUMN title text,
 ADD COLUMN description text NOT NULL DEFAULT '', ADD COLUMN common_settings jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.qwiz_topics ADD COLUMN owner_id uuid REFERENCES auth.users(id), ADD COLUMN category text NOT NULL DEFAULT '';
ALTER TABLE public.qwiz_bank ADD COLUMN difficulty integer NOT NULL DEFAULT 2, ADD COLUMN tags text[] NOT NULL DEFAULT '{}', ADD COLUMN prompt text, ADD COLUMN explanation text NOT NULL DEFAULT '', ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
-- Existing editor indexes; the compiler's bank input is scoped to the owner's chosen topics.
CREATE INDEX qwiz_bank_owner_topic_idx ON public.qwiz_bank(owner_id,topic_id,created_at DESC);
CREATE INDEX qwiz_builds_owner_fk_idx ON public.qwiz_builds(owner_id);
CREATE TABLE public.qwiz_build_cards(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),build_id uuid NOT NULL REFERENCES public.qwiz_builds(id) ON DELETE CASCADE,
 position integer NOT NULL,card_type text NOT NULL,title text NOT NULL,icon text NOT NULL,topic_id uuid REFERENCES public.qwiz_topics(id),
 settings jsonb NOT NULL,UNIQUE(build_id,position));
ALTER TABLE public.qwiz_build_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_build_cards FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;

-- Original settings policy from 20261211_shared_vote_window.sql.
CREATE OR REPLACE FUNCTION public.qwiz_effective_card_settings(p_type text, p_card jsonb, p_common jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE s jsonb:=coalesce(p_card,'{}'::jsonb); g jsonb:=coalesce(p_common->'general','{}'::jsonb); b jsonb:=coalesce(p_common->'bonus','{}'::jsonb); m text:=s->>'arcade_mode'; k text; val jsonb; lo integer; hi integer; playable boolean;
BEGIN
 IF jsonb_typeof(g)<>'object' OR jsonb_typeof(b)<>'object' THEN RAISE EXCEPTION 'Некорректные общие настройки'; END IF;
 playable:=p_type='round' OR m IN ('tug','blitz','captain','sequence_memory','russia_map');
 FOR k,val IN SELECT key,value FROM jsonb_each(g) LOOP
  IF k NOT IN ('count','seconds','answer_seconds','lead_seconds','stats_seconds','sound') THEN RAISE EXCEPTION 'Неизвестная общая настройка: %',k; END IF;
  IF k='sound' THEN
   IF val#>>'{}' NOT IN ('fanfare','synth','funny','victory','sparkle','arcade','mystery','cosmic','retro','triumphant','heartbeat','bells','sprint','sunrise','jazz','suspense','none') THEN RAISE EXCEPTION 'Недопустимый звук'; END IF;
  ELSE
   lo:=CASE k WHEN 'count' THEN 1 WHEN 'seconds' THEN 10 WHEN 'answer_seconds' THEN 5 WHEN 'lead_seconds' THEN 1 ELSE 5 END;
   hi:=CASE k WHEN 'count' THEN 100 WHEN 'seconds' THEN 120 WHEN 'answer_seconds' THEN 30 WHEN 'lead_seconds' THEN 5 ELSE 10 END;
   IF jsonb_typeof(val)<>'number' OR (val#>>'{}')::numeric<>trunc((val#>>'{}')::numeric) OR (val#>>'{}')::numeric NOT BETWEEN lo AND hi THEN RAISE EXCEPTION 'Недопустимая общая настройка: %',k; END IF;
  END IF;
  IF (k IN ('lead_seconds','stats_seconds','sound') AND playable) OR (p_type='round' AND k IN ('seconds','answer_seconds')) OR (p_type='round' AND coalesce(m,'')='' AND k='count') THEN s:=jsonb_set(s,ARRAY[k],val,true); END IF;
 END LOOP;
 IF m='russia_map' AND (g?'seconds' OR g?'answer_seconds') THEN s:=jsonb_set(s,'{geo_seconds}',to_jsonb(coalesce((s->>'geo_count')::int,15)*(coalesce((s->>'seconds')::int,30)+coalesce((s->>'answer_seconds')::int,10))),true); END IF;
 IF p_type IN ('round','bonus','duel') AND nullif(m,'') IS NOT NULL THEN
  FOR k,val IN SELECT key,value FROM jsonb_each(b) LOOP
   IF NOT (k='bonus_vote_seconds' OR (k='arcade_seconds' AND m IN ('tug','blitz','captain','sequence_memory','russia_map','noise','rocket')) OR (m IN ('tug','captain','sequence_memory','rocket') AND k IN ('arcade_score_points','bonus_min_points','bonus_lead','adaptive_team_size')) OR (m IN ('tug','sequence_memory','rocket') AND k='bonus_percent')) THEN CONTINUE; END IF;
   IF k='arcade_seconds' AND m IN ('noise','russia_map') AND s->>'arcade_seconds_override'='true' THEN CONTINUE; END IF;
   IF k='arcade_seconds' AND m='noise' AND jsonb_typeof(val)='number' AND (val#>>'{}')::numeric BETWEEN 121 AND 2147480000 AND (val#>>'{}')::numeric=trunc((val#>>'{}')::numeric) THEN CONTINUE; END IF;
   IF k='adaptive_team_size' THEN
    IF jsonb_typeof(val)<>'boolean' THEN RAISE EXCEPTION 'Некорректный учёт размера команд'; END IF;
   ELSIF k='bonus_vote_seconds' AND val='null'::jsonb THEN s:=s-k; CONTINUE;
   ELSE
    lo:=CASE k WHEN 'arcade_seconds' THEN 5 WHEN 'bonus_vote_seconds' THEN 2 WHEN 'bonus_percent' THEN 5 WHEN 'bonus_min_points' THEN 1 ELSE 0 END;
    hi:=CASE WHEN k='arcade_seconds' AND m='noise' THEN 120 WHEN k IN ('arcade_seconds','bonus_vote_seconds') THEN 2147480000 WHEN k='bonus_percent' THEN 100 WHEN m='sequence_memory' AND k IN ('arcade_score_points','bonus_min_points') THEN 10 ELSE 200 END;
    IF jsonb_typeof(val)<>'number' OR (val#>>'{}')::numeric<>trunc((val#>>'{}')::numeric) OR (val#>>'{}')::numeric NOT BETWEEN lo AND hi THEN RAISE EXCEPTION 'Общие бонусы: % не подходит для % (от % до %)',k,m,lo,hi; END IF;
   END IF;
   s:=jsonb_set(s,ARRAY[k],val,true);
  END LOOP;
 END IF;
 RETURN s;
END $function$
;

REVOKE ALL ON FUNCTION public.qwiz_effective_card_settings(text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;
CREATE FUNCTION public.qwiz_fixture_studio_records(sub uuid,sid uuid,exp bigint,action text,body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $studio$
DECLARE id_in uuid:=nullif(body->>'id','')::uuid; target uuid; obj jsonb; at timestamptz:=clock_timestamp();
BEGIN
 IF exp IS NULL OR at>=to_timestamp(exp::double precision) OR NOT public.qwiz_fixture_answer_session_valid(sid,sub,at) THEN RETURN '{"error":"session"}'; END IF;
 IF NOT EXISTS(SELECT FROM public.qwiz_fixture_host_acl a WHERE a.user_id=sub) THEN RETURN '{"error":"denied"}'; END IF;
 IF action='overview' THEN RETURN jsonb_build_object(
 'topics',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'category',t.category) ORDER BY category,name),'[]') FROM public.qwiz_topics t WHERE t.owner_id=sub),
 'builds',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'description',b.description,'updated_at',b.updated_at) ORDER BY updated_at DESC),'[]') FROM public.qwiz_builds b WHERE b.owner_id=sub),
 'types','["single","boolean","multi","match","order","text","number","image","audio","video","flag","portrait","map","date","estimate","sequence","hotspot","puzzle","riddle","auction","blitz","poll"]'::jsonb);
 ELSIF action='topic_save' THEN
   IF id_in IS NULL THEN
     INSERT INTO public.qwiz_topics(id,owner_id,name,category)
     VALUES(gen_random_uuid(),sub,body->>'name',body->>'category') RETURNING id INTO target;
   ELSE
     UPDATE public.qwiz_topics t SET name=body->>'name',category=body->>'category'
     WHERE t.id=id_in AND t.owner_id=sub RETURNING t.id INTO target;
   END IF;
   IF target IS NULL THEN RETURN '{"error":"denied"}'; END IF;
   RETURN jsonb_build_object('id',target);
 ELSIF action IN ('question_save','question_save_plain_v2','question_save_order_v3') THEN
   IF (action='question_save' AND coalesce(body->>'kind','single')<>'single') OR
      (action='question_save_plain_v2' AND coalesce(body->>'kind','') NOT IN ('multi','text','number')) OR
      (action='question_save_order_v3' AND coalesce(body->>'kind','') NOT IN ('order','sequence','match'))
   THEN RETURN '{"error":"invalid"}'; END IF;
   IF body->>'topic_id' IS NOT NULL AND NOT EXISTS(SELECT FROM public.qwiz_topics t
       WHERE t.id=(body->>'topic_id')::uuid AND t.owner_id=sub) THEN RETURN '{"error":"denied"}'; END IF;
   IF id_in IS NULL THEN
     INSERT INTO public.qwiz_bank(id,owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation)
     VALUES(gen_random_uuid(),sub,(body->>'topic_id')::uuid,coalesce(body->>'kind','single'),body->>'prompt',
            body->'options',body->'solution',(body->>'difficulty')::int,body->>'explanation') RETURNING id INTO target;
   ELSE
     UPDATE public.qwiz_bank q SET topic_id=(body->>'topic_id')::uuid,prompt=body->>'prompt',options=body->'options',
         solution=body->'solution',difficulty=(body->>'difficulty')::int,explanation=body->>'explanation',tags=array_remove(q.tags,'fw:published')
     WHERE q.id=id_in AND q.owner_id=sub AND q.kind=coalesce(body->>'kind','single') AND CASE q.kind
           WHEN 'single' THEN q.solution-'correct'='{}'::jsonb
           WHEN 'multi' THEN q.solution-'correct_indices'='{}'::jsonb
           WHEN 'text' THEN q.solution-'answer'-'alternatives'='{}'::jsonb
           WHEN 'number' THEN q.solution-'answer'-'tolerance'='{}'::jsonb
           WHEN 'order' THEN q.solution-'order'='{}'::jsonb
           WHEN 'sequence' THEN q.solution-'order'='{}'::jsonb
           WHEN 'match' THEN q.solution-'matches'='{}'::jsonb
           ELSE false END RETURNING q.id INTO target;
   END IF;
   IF target IS NULL THEN RETURN '{"error":"denied"}'; END IF;
   RETURN jsonb_build_object('id',target);
 ELSIF action='questions' THEN
   WITH eligible AS NOT MATERIALIZED (
     SELECT q.* FROM public.qwiz_bank q WHERE q.owner_id=sub
       AND (body->>'topic_id' IS NULL OR q.topic_id=(body->>'topic_id')::uuid)
       AND (body->>'kind'='' OR q.kind=body->>'kind')
       AND (body->>'search'='' OR q.prompt ILIKE '%'||(body->>'search')||'%')
   ), page AS (
     SELECT q.*,CASE WHEN body->>'sort'='oldest' THEN q.created_at END AS oldest,
         CASE WHEN body->>'sort'='difficulty' THEN q.difficulty END AS diff
       FROM eligible q ORDER BY oldest ASC NULLS LAST,diff DESC NULLS LAST,q.created_at DESC,q.id
       LIMIT (body->>'limit')::int OFFSET (body->>'offset')::int
   ) SELECT jsonb_build_object('total',(SELECT count(*) FROM eligible),'items',coalesce(
       (SELECT jsonb_agg(jsonb_build_object('id',p.id,'prompt',p.prompt,'topic_id',p.topic_id,'kind',p.kind,
           'difficulty',p.difficulty,'options',p.options,'explanation',p.explanation,'tags',p.tags,'solution',p.solution)
         ORDER BY p.oldest ASC NULLS LAST,p.diff DESC NULLS LAST,p.created_at DESC,p.id) FROM page p),'[]'::jsonb)) INTO obj;
   RETURN obj;

 ELSIF action='build_get' THEN
 SELECT jsonb_build_object('build',jsonb_build_object('id',b.id,'title',b.title,'description',b.description,'common_settings',b.common_settings),'cards',
 (SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'type',c.card_type,'title',c.title,'icon',c.icon,'topic_id',c.topic_id,'settings',c.settings) ORDER BY position),'[]')
 FROM public.qwiz_build_cards c WHERE c.build_id=b.id)) INTO obj FROM public.qwiz_builds b WHERE b.id=id_in AND b.owner_id=sub;
 RETURN coalesce(obj,'{"error":"denied"}');
 ELSIF action<>'build_save' THEN RETURN '{"error":"invalid"}'; END IF;
 IF jsonb_typeof(body->'cards') IS DISTINCT FROM 'array' OR jsonb_array_length(body->'cards') NOT BETWEEN 1 AND 60
 OR char_length(trim(body->>'title')) NOT BETWEEN 2 AND 140 OR body->'cards'->-1->>'type' IS DISTINCT FROM 'finale' THEN RETURN '{"error":"invalid"}'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(body->'cards') c WHERE nullif(c->>'topic_id','') IS NOT NULL AND
 NOT EXISTS(SELECT FROM public.qwiz_topics t WHERE t.id=(c->>'topic_id')::uuid AND t.owner_id=sub)) THEN RETURN '{"error":"denied"}'; END IF;
 IF id_in IS NOT NULL THEN
 UPDATE public.qwiz_builds b SET title=trim(body->>'title'),description=left(coalesce(body->>'description',''),500),
 common_settings=coalesce(body->'common_settings',b.common_settings),updated_at=at WHERE b.id=id_in AND b.owner_id=sub RETURNING b.id INTO target;
 IF NOT FOUND THEN RETURN '{"error":"denied"}'; END IF;
 DELETE FROM public.qwiz_build_cards c WHERE c.build_id=target;
 ELSE
 INSERT INTO public.qwiz_builds(id,owner_id,title,description,common_settings) VALUES(gen_random_uuid(),sub,trim(body->>'title'),
 left(coalesce(body->>'description',''),500),coalesce(body->'common_settings','{}')) RETURNING id INTO target;
 END IF;
 INSERT INTO public.qwiz_build_cards(build_id,position,card_type,title,icon,topic_id,settings)
 SELECT target,c.n-1,c.v->>'type',left(coalesce(nullif(c.v->>'title',''),'Раунд'),120),left(coalesce(c.v->>'icon','layers'),40),
 nullif(c.v->>'topic_id','')::uuid,public.qwiz_effective_card_settings(c.v->>'type',c.v->'settings',b.common_settings)
 FROM jsonb_array_elements(body->'cards') WITH ORDINALITY c(v,n) CROSS JOIN public.qwiz_builds b WHERE b.id=target;
 RETURN jsonb_build_object('id',target,'cards',jsonb_array_length(body->'cards'));
 EXCEPTION WHEN raise_exception OR invalid_text_representation OR numeric_value_out_of_range THEN RETURN '{"error":"invalid"}';
END $studio$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_studio_records(uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.qwiz_fixture_studio_records(uuid,uuid,bigint,text,jsonb) TO qwiz_fixture_answer_runtime;

-- Original content identity/usage oracle and opened-question ledger.
CREATE OR REPLACE FUNCTION public.qwiz_task_key(p_kind text,p_prompt text,p_options jsonb,p_solution jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $fn$
 SELECT md5(jsonb_build_array(p_kind,regexp_replace(trim(p_prompt),'[[:space:]]+',' ','g'),
  CASE WHEN jsonb_typeof(p_options)='array' THEN
   (SELECT coalesce(jsonb_agg(item ORDER BY item),'[]'::jsonb) FROM (
    SELECT jsonb_build_array(o.value,p_solution->'option_labels'->((o.ordinality-1)::int),
      coalesce(p_solution->>'correct'=(o.ordinality-1)::text,false)
       OR coalesce(p_solution->'correct_indices' @> jsonb_build_array(o.ordinality-1),false)) item
    FROM jsonb_array_elements(p_options) WITH ORDINALITY o(value,ordinality)) x)
  ELSE p_options END,
  CASE WHEN p_kind IN ('order','sequence') THEN
    coalesce(p_solution,'{}'::jsonb)||jsonb_build_object('order',coalesce(p_solution->'order',p_options))
  ELSE coalesce(p_solution,'{}'::jsonb)-'correct'-'correct_indices'-'option_labels' END)::text);
$fn$;
CREATE TABLE IF NOT EXISTS public.qwiz_task_history (
 build_id uuid NOT NULL, room_id uuid NOT NULL, question_index integer NOT NULL, task_key text NOT NULL,
 PRIMARY KEY(room_id,question_index)
);
ALTER TABLE public.qwiz_task_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qwiz_task_history FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS qwiz_task_history_build_key_idx ON public.qwiz_task_history(build_id,task_key);
-- Preserve history even if a finished room is deleted. Record only questions actually opened.
CREATE OR REPLACE FUNCTION public.qwiz_record_task_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
BEGIN
 INSERT INTO public.qwiz_task_history(build_id,room_id,question_index,task_key)
 SELECT rb.build_id,NEW.room_id,NEW.question_index,
   coalesce(q.value->>'task_key',public.qwiz_task_key(q.value->>'kind',q.value->>'prompt',q.value->'options',q.value->'solution'))
 FROM public.qwiz_room_builds rb JOIN public.org_next_rooms r ON r.id=rb.room_id
 JOIN public.org_next_quizzes z ON z.id=r.quiz_id
 CROSS JOIN LATERAL (SELECT z.questions->NEW.question_index value) q
 WHERE rb.room_id=NEW.room_id AND rb.build_id IS NOT NULL AND q.value IS NOT NULL
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.qwiz_record_task_history() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS qwiz_task_history_insert ON public.qwiz_question_runs;
CREATE TRIGGER qwiz_task_history_insert AFTER INSERT ON public.qwiz_question_runs
 FOR EACH ROW EXECUTE FUNCTION public.qwiz_record_task_history();
INSERT INTO public.qwiz_task_history(build_id,room_id,question_index,task_key)
 SELECT rb.build_id,run.room_id,run.question_index,
  coalesce(q.value->>'task_key',public.qwiz_task_key(q.value->>'kind',q.value->>'prompt',q.value->'options',q.value->'solution'))
 FROM public.qwiz_question_runs run JOIN public.qwiz_room_builds rb ON rb.room_id=run.room_id
 JOIN public.org_next_rooms r ON r.id=rb.room_id JOIN public.org_next_quizzes z ON z.id=r.quiz_id
 CROSS JOIN LATERAL (SELECT z.questions->run.question_index value) q
 WHERE rb.build_id IS NOT NULL AND q.value IS NOT NULL ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION public.qwiz_build_task_usage(p_build uuid,p_exclude_room uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $fn$
 SELECT coalesce(jsonb_object_agg(task_key,uses),'{}'::jsonb) FROM (
  SELECT task_key,count(*) uses FROM (
   SELECT h.task_key FROM public.qwiz_task_history h WHERE h.build_id=p_build
   UNION ALL
   SELECT coalesce(q.value->>'task_key',public.qwiz_task_key(q.value->>'kind',q.value->>'prompt',q.value->'options',q.value->'solution'))
   FROM public.qwiz_room_builds rb JOIN public.org_next_rooms r ON r.id=rb.room_id
   JOIN public.org_next_quizzes z ON z.id=r.quiz_id
   CROSS JOIN LATERAL jsonb_array_elements(z.questions) WITH ORDINALITY q(value,ord)
   WHERE rb.build_id=p_build AND r.phase NOT IN ('lobby','finished') AND r.id IS DISTINCT FROM p_exclude_room
   AND NOT EXISTS(SELECT 1 FROM public.qwiz_task_history h WHERE h.room_id=r.id AND h.question_index=q.ord-1)
  ) all_tasks GROUP BY task_key
 ) totals;
$fn$;
REVOKE ALL ON FUNCTION public.qwiz_build_task_usage(uuid,uuid) FROM PUBLIC,anon,authenticated;


-- Return real card and bank records only. The Rust compiler chooses rows and emits
-- questions/timeline. This helper never accepts or returns a precompiled deck.
CREATE OR REPLACE FUNCTION public.qwiz_fixture_studio_source(bid uuid,sub uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $s$
DECLARE b public.qwiz_builds%rowtype; cards jsonb; bank jsonb;
BEGIN
 SELECT * INTO b FROM public.qwiz_builds WHERE id=bid AND owner_id=sub FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"error":"denied"}'; END IF;
 SELECT jsonb_agg(jsonb_build_object('type',c.card_type,'title',c.title,'icon',c.icon,'topic_id',c.topic_id,'topic_name',t.name,
 'settings',public.qwiz_effective_card_settings(c.card_type,c.settings,b.common_settings)) ORDER BY c.position)
 INTO cards FROM public.qwiz_build_cards c LEFT JOIN public.qwiz_topics t ON t.id=c.topic_id AND t.owner_id=sub WHERE c.build_id=bid;
 IF cards IS NULL OR pg_column_size(cards)>32768 THEN RETURN '{"error":"unsupported"}'; END IF;
 WITH rows AS MATERIALIZED(SELECT k.* FROM public.qwiz_bank k WHERE k.owner_id=sub
 AND k.topic_id IN(SELECT c.topic_id FROM public.qwiz_build_cards c WHERE c.build_id=bid AND c.card_type='round') LIMIT 401)
 SELECT jsonb_agg(jsonb_build_object('id',r.id,'topic_id',r.topic_id,'kind',r.kind,'prompt',r.prompt,'options',r.options,'solution',r.solution,
 'explanation',r.explanation,'task_key',public.qwiz_task_key(r.kind,r.prompt,r.options,r.solution)) ||
 CASE WHEN r.kind='portrait' THEN jsonb_build_object('reviewed_portrait',
   r.tags @> ARRAY['portraits:historical:20261206','portraits:published']) ELSE '{}'::jsonb END
 ORDER BY r.id) INTO bank FROM rows r;
 IF jsonb_array_length(bank)>400 OR pg_column_size(bank)>262144 THEN RETURN '{"error":"unsupported"}'; END IF;
 RETURN jsonb_build_object('title',b.title,'cards',cards,'bank',coalesce(bank,'[]'),'usage',public.qwiz_build_task_usage(bid));
END $s$;
REVOKE ALL ON FUNCTION public.qwiz_fixture_studio_source(uuid,uuid),public.qwiz_task_key(text,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,qwiz_fixture_answer_runtime;
COMMIT;
