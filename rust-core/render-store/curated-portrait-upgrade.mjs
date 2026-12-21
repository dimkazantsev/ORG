// Offline, additive upgrade of the owner-bound native editor source helper.
// Do not use this to import a catalog, change routing or open a room.
import{readFile,writeFile}from'node:fs/promises';
import{createHash}from'node:crypto';
import{isAbsolute}from'node:path';
import{pathToFileURL}from'node:url';
const OLD='91332e147265f770f1a8ca652e26f9985e98559ea054790b3bfde4b79b0fb20d';
const NEW='2fa42c31ca0fe6fad20c32dfcdf299e4a3060e45185d19d530185c0a8d026898';
const NAME='public.qwiz_fixture_studio_source(uuid,uuid)';
export async function renderCuratedPortraitUpgrade(){
 const raw=(await readFile(new URL('../tests/fixtures/public_studio_storage.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const sig="CREATE OR REPLACE FUNCTION public.qwiz_fixture_studio_source(bid uuid,sub uuid) RETURNS jsonb\nLANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $s$";
 const parts=raw.split(sig);
 if(parts.length!==2)throw Error('unexpected studio source function');
 const body=parts[1].split('$s$;');
 if(body.length!==2||createHash('sha256').update(body[0]).digest('hex')!==NEW||body[0].includes('$statement$')||body[0].includes('$upgrade$'))throw Error('unexpected studio source revision');
 return [
  'BEGIN;', "SET LOCAL lock_timeout='3s';","SET LOCAL statement_timeout='15s';",
  'DO $upgrade$ DECLARE got text; f oid; BEGIN',
  " IF pg_catalog.current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user",
  " OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_catalog.pg_get_userbyid(datdba)=session_user)",
  " OR pg_catalog.to_regclass('qwiz_release.enrollment') IS NULL OR NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1)",
  " THEN RAISE EXCEPTION 'expected isolated release setup'; END IF;",
  " IF NOT EXISTS(SELECT 1 FROM qwiz_release.enrollment WHERE revision=1) THEN RAISE EXCEPTION 'release not enrolled'; END IF;",
  " LOCK TABLE public.org_next_rooms IN SHARE MODE NOWAIT;",
  " IF EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'release must be idle'; END IF;",
  " IF pg_catalog.to_regclass('qwiz_release.first_group') IS NOT NULL THEN",
  " IF EXISTS(SELECT 1 FROM qwiz_release.first_group) THEN RAISE EXCEPTION 'first group must be closed'; END IF; END IF;",
  " IF pg_catalog.to_regclass('qwiz_release.classroom_group') IS NOT NULL THEN",
  " IF EXISTS(SELECT 1 FROM qwiz_release.classroom_group) THEN RAISE EXCEPTION 'classroom must be closed'; END IF; END IF;",
  " f:=pg_catalog.to_regprocedure('"+NAME+"');",
  " SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,E'\\r\\n',E'\\n'),'UTF8')),'hex') INTO STRICT got FROM pg_catalog.pg_proc p WHERE p.oid=f AND pg_catalog.pg_get_userbyid(p.proowner)=session_user AND p.prosecdef;",
  " IF got='"+NEW+"' THEN RETURN; END IF;",
  " IF got<>'"+OLD+"' THEN RAISE EXCEPTION 'existing studio source revision differs'; END IF;",
  ' EXECUTE $statement$'+sig+body[0]+'$s$$statement$;',
  'END $upgrade$;', 'COMMIT;', ''
 ].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...extra]=process.argv.slice(2);if(!p||!isAbsolute(p)||extra.length)throw Error('absolute fresh output file required');
 await writeFile(p,await renderCuratedPortraitUpgrade(),{flag:'wx',mode:0o600});
}
