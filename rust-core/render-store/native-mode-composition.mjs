// Opt-in replacement of the existing enrolled prepare function only. No roles,
// schema grants, extra HTTP/SQL calls or changes to the old profile arguments.
import {readFile,writeFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';import {pathToFileURL} from 'node:url';
const sha=s=>createHash('sha256').update(s).digest('hex');
export async function renderNativeModeComposition(){
 const s=(await readFile(new URL('../tests/fixtures/public_answer_schema.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const name='public.qwiz_fixture_prepare_apply';
 const start=s.indexOf('CREATE FUNCTION '+name+'('),delim='$prepare_apply$';
 const bodyAt=s.indexOf('AS '+delim,start)+3+delim.length,end=s.indexOf(delim+';',bodyAt);
 const body=s.slice(bodyAt,end),before=sha(body);
 if(start<0||before!=='98ac241f9dc6dce007764610ffb898de4dcf92a4237f4f9ccf520256953e6cac')throw Error('unknown existing Prepare definition');
 const sig=s.slice(start,bodyAt).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
 const insert=' INSERT INTO public.qwiz_fixture_prepared_rooms(room_id,captain_config,noise_config,roulette_config,has_editor_intro)';
 const close='excluded.roulette_config,has_editor_intro=excluded.has_editor_intro;';
 const a=body.indexOf(insert),z=body.indexOf(close,a)+close.length;
 if(a<0||z<a)throw Error('unknown special persistence');
 const newBody=body.slice(0,a)+[
 " IF p_captain->>'mode'='native_composed_v1' THEN",
 "  IF p_native IS NULL OR NOT EXISTS(SELECT FROM qwiz_release.native_classroom_launch g WHERE g.pending_xid=pg_current_xact_id() AND g.owner_id=p_sub AND g.build_id=p_build) THEN RAISE EXCEPTION 'native launch claim required'; END IF;",
 "  IF (p_captain-'mode'-'captain'-'noise'-'roulette')<>'{}'::jsonb",
 "  OR (p_captain ? 'captain' AND (jsonb_typeof(p_captain->'captain')<>'object' OR coalesce(p_captain#>>'{captain,mode}','captain') NOT IN ('captain','sequence_memory','tug')))",
 "  OR (p_captain ? 'noise' AND (jsonb_typeof(p_captain->'noise')<>'object' OR p_captain#>>'{noise,mode}' IS DISTINCT FROM 'noise'))",
 "  OR (p_captain ? 'roulette' AND (jsonb_typeof(p_captain->'roulette')<>'object' OR p_captain#>>'{roulette,mode}' IS DISTINCT FROM 'roulette'))",
 "  THEN RAISE EXCEPTION 'invalid composed slot'; END IF;",
 insert,
 " VALUES(v_room,p_captain->'captain',p_captain->'noise',p_captain->'roulette',coalesce(compiled.timeline->0->>'type'='intro',false))",
 " ON CONFLICT(room_id) DO UPDATE SET captain_config=excluded.captain_config,noise_config=excluded.noise_config,roulette_config=excluded.roulette_config,has_editor_intro=excluded.has_editor_intro;",
 " ELSE",body.slice(a,z)," END IF;"
 ].join('\n')+body.slice(z);
 return ["BEGIN; SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';",
 "DO $mode_guard$ DECLARE got text; BEGIN",
 " IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user) OR NOT pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1) OR NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'isolated V2 release required'; END IF;",
 " LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms IN SHARE MODE NOWAIT;",
 " IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group) OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF;",
 " SELECT encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') INTO got FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('"+name+"(uuid,uuid,text,integer,boolean,jsonb,jsonb,jsonb)') AND prosecdef AND pg_get_userbyid(proowner)=session_user;",
 " IF got='"+sha(newBody)+"' THEN RETURN; END IF; IF got IS DISTINCT FROM '"+before+"' THEN RAISE EXCEPTION 'unrecognized Prepare revision'; END IF;",
 " EXECUTE $composition_fn$"+sig+newBody+delim+";$composition_fn$; END $mode_guard$;","COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('new absolute file required');
 await writeFile(p,await renderNativeModeComposition(),{flag:'wx',mode:0o600});
}
