// Build only the single-function upgrade for an already-enrolled, idle, isolated classroom.
// Offline: no database/catalog access, infrastructure config, or credentials.
import{readFile,writeFile}from'node:fs/promises';
import{createHash}from'node:crypto';
import{isAbsolute}from'node:path';
import{pathToFileURL}from'node:url';
// These are the only two predecessor bodies shipped for this editor function.
const FROM=['451a7431416c41c3df5df42f5a4c0a49b2ea1d51f54a928b3807656e67d3e55f',
 'a1535fece4839616e0e3db197a92534e12efcdb5b1b3de83d4261f056432d0ed'],
 TO='1033d437672d3a0f7a62436b2c261b00873d2684a0bbb4482c483adb7d67e9bc',
 SIG='public.qwiz_fixture_studio_records(uuid,uuid,bigint,text,jsonb)';
export async function renderBankFormsUpgrade(){
 const raw=(await readFile(new URL('../tests/fixtures/public_studio_storage.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const sig='CREATE FUNCTION public.qwiz_fixture_studio_records(sub uuid,sid uuid,exp bigint,action text,body jsonb)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=\'\' AS $studio$';
 const pair=raw.split(sig);if(pair.length!==2)throw Error('unexpected editor definition');const sliced=pair[1].split('$studio$;');
 if(sliced.length!==2||createHash('sha256').update(sliced[0]).digest('hex')!==TO||sliced[0].includes('$statement$')||sliced[0].includes('$upgrade$'))throw Error('unexpected editor revision');
 const ddl=sig.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION')+sliced[0]+'$studio$';
 return [
  'BEGIN;', "SET LOCAL lock_timeout='3s';", "SET LOCAL statement_timeout='15s';",
  'DO $upgrade$ DECLARE got text; f oid; BEGIN',
  " IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user",
  " OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_catalog.pg_get_userbyid(datdba)=session_user)",
  " OR to_regclass('qwiz_release.enrollment') IS NULL OR NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1)",
  " THEN RAISE EXCEPTION 'expected isolated release setup'; END IF;",
  " IF NOT EXISTS(SELECT 1 FROM qwiz_release.enrollment WHERE revision=1) THEN RAISE EXCEPTION 'release not enrolled'; END IF;",
  " LOCK TABLE public.org_next_rooms IN SHARE MODE NOWAIT;",
  " IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished')",
  " OR EXISTS(SELECT 1 FROM qwiz_release.first_group) THEN RAISE EXCEPTION 'release must be idle'; END IF;",
  " IF to_regclass('qwiz_release.classroom_group') IS NOT NULL THEN",
  " IF EXISTS(SELECT 1 FROM qwiz_release.classroom_group) THEN RAISE EXCEPTION 'classroom must be closed'; END IF; END IF;",
  " f:=pg_catalog.to_regprocedure('"+SIG+"');",
  " SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,E'\\r\\n',E'\\n'),'UTF8')),'hex') INTO STRICT got FROM pg_catalog.pg_proc p WHERE p.oid=f AND pg_catalog.pg_get_userbyid(p.proowner)=session_user AND p.prosecdef;",
  " IF got='"+TO+"' THEN RETURN; END IF;",
  " IF got NOT IN ('"+FROM.join("','")+"') THEN RAISE EXCEPTION 'existing editor revision differs'; END IF;",
  " EXECUTE $statement$"+ddl+"$statement$;",
  'END $upgrade$;', 'COMMIT;', ''
 ].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...extra]=process.argv.slice(2);if(!p||!isAbsolute(p)||extra.length)throw Error('absolute fresh output file required');
 await writeFile(p,await renderBankFormsUpgrade(),{flag:'wx',mode:0o600});
}
