-- Run only against the named disposable loopback database, never on a hosted target.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '4s';
DO $local$
BEGIN
 IF current_database() <> 'qwiz_audit10_review'
    OR inet_server_addr()::text IS DISTINCT FROM '127.0.0.1/32' THEN
  RAISE EXCEPTION 'Catalog export allowed only on dedicated local QA';
 END IF;
 IF to_regclass('public.org_next_rooms') IS NULL OR
    NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                WHERE n.nspname='public' AND p.proname='qwiz_submit_answer' AND p.prokind='f') THEN
  RAISE EXCEPTION 'QA reference objects are missing';
 END IF;
 IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')) <> 3 THEN
  RAISE EXCEPTION 'QA API roles are missing';
 END IF;
END $local$;
WITH api_functions AS (
 SELECT format('%I.%I(%s)', n.nspname, p.proname, oidvectortypes(p.proargtypes)) AS signature,
        jsonb_build_object(
          'sha256', encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex'),
          'owner', pg_get_userbyid(p.proowner),
          'grants', coalesce((
            SELECT jsonb_agg(jsonb_build_array(
                 CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,
                 pg_get_userbyid(a.grantor), a.privilege_type, a.is_grantable)
               ORDER BY a.grantee=0, pg_get_userbyid(a.grantee), pg_get_userbyid(a.grantor), a.privilege_type, a.is_grantable)
            FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          ), '[]'::jsonb),
          'effective_execute', (
            SELECT jsonb_object_agg(r.rolname,
                     has_schema_privilege(r.oid,n.oid,'USAGE') AND has_function_privilege(r.oid,p.oid,'EXECUTE'))
            FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
          )
        ) AS metadata
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prokind='f'
)
SELECT jsonb_build_object(
 'scope','disposable-qa-public-functions-v1',
 'pg_major',current_setting('server_version_num')::integer / 10000,
 'server_encoding',current_setting('server_encoding'),
 'functions',(SELECT jsonb_object_agg(signature,metadata) FROM api_functions)
);
ROLLBACK;
