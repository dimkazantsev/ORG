// Operator-only offline generator. Replay pinned original seed DML into pg_temp,
// never historic migrations/grants against public tables. Keep original IDs on retry.
import {flagScripts} from './flags-base-source.mjs';
import {editorUpgrades} from './cinema-source-install.mjs';
import {flagsEditorBody} from './flags-base-editor.mjs';
import {writeFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
export async function renderFlagsBaseInstall(owner,{complete=false}={}){
 if(typeof owner!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner))throw Error('verified enrolled teacher id required');
 const {scripts,valid}=await flagScripts();const stage=s=>s.replaceAll('public.qwiz_topics','pg_temp.qwiz_flag_topics').replaceAll('public.qwiz_bank','pg_temp.qwiz_flag_expected').replaceAll('public.qwiz_flags_question_valid','pg_temp.qwiz_flags_question_valid');
 const original=scripts.map(s=>{const b=s.match(/^do \$(seed|local_assets|set_local)\$[\s\S]*?^end \$\1\$;/im)?.[0];if(!b)throw Error('unexpected original flag stage');const exact=stage(b);
 if(exact.includes('public.'))throw Error('source reaches outside isolated temporary rows');return exact;});
 const extra=complete?await import('./flags-full-stage.mjs'):null;
 return [
 "BEGIN; SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';",
 "DO $flag_guard$ DECLARE teacher uuid:='"+owner+"'; BEGIN",
 "IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user",
 " OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user)",
 " OR NOT pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1)",
 " OR NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'isolated V2 release required'; END IF;",
 "LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms IN SHARE MODE NOWAIT;",
 "IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group) OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF;",
 "PERFORM 1 FROM public.qwiz_fixture_host_acl a JOIN auth.users u ON a.user_id=u.id WHERE a.user_id=teacher FOR SHARE OF a,u; IF NOT FOUND THEN RAISE EXCEPTION 'verified enrolled teacher required'; END IF;",
 "LOCK TABLE public.qwiz_topics,public.qwiz_bank IN SHARE ROW EXCLUSIVE MODE NOWAIT;",
 "IF (SELECT count(*) FROM public.qwiz_topics WHERE owner_id=teacher AND name='Флаги мира')<>1 THEN RAISE EXCEPTION 'one verified teacher flags topic required'; END IF;",
 "CREATE TEMP TABLE qwiz_flag_topics ON COMMIT DROP AS SELECT id,owner_id,name,now() AS created_at FROM public.qwiz_topics WHERE owner_id=teacher AND name='Флаги мира';",
 "CREATE TEMP TABLE qwiz_flag_expected(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid,topic_id uuid,kind text,prompt text,options jsonb,solution jsonb,explanation text,difficulty int,tags text[]) ON COMMIT DROP;",
 "END $flag_guard$;",stage(valid),...original,...(extra?await extra.fullFlagStages(stage):[]),
 "DO $flag_merge$ BEGIN",
 "INSERT INTO public.qwiz_bank(id,owner_id,topic_id,kind,prompt,options,solution,explanation,difficulty,tags)",
 " SELECT e.id,e.owner_id,e.topic_id,e.kind,e.prompt,e.options,e.solution,e.explanation,e.difficulty,e.tags FROM pg_temp.qwiz_flag_expected e",
 " WHERE NOT EXISTS(SELECT FROM public.qwiz_bank b WHERE b.owner_id=e.owner_id AND b.topic_id=e.topic_id AND b.solution->>'flag_mode'=e.solution->>'flag_mode' AND b.tags @> ARRAY[(SELECT x FROM unnest(e.tags) x WHERE x LIKE 'iso:%' OR x LIKE 'fw:six:%')]);",
 "IF (SELECT count(*) FROM pg_temp.qwiz_flag_expected)<>"+(complete?'538':'390')+" OR EXISTS(SELECT FROM pg_temp.qwiz_flag_expected e WHERE 1<>(SELECT count(*) FROM public.qwiz_bank b WHERE (b.owner_id,b.topic_id,b.kind,b.prompt,b.options,b.solution,b.explanation,b.difficulty,b.tags)=(e.owner_id,e.topic_id,e.kind,e.prompt,e.options,e.solution,e.explanation,e.difficulty,e.tags)))",
 " OR (SELECT count(*) FROM public.qwiz_bank b JOIN pg_temp.qwiz_flag_topics t ON t.id=b.topic_id WHERE b.owner_id=t.owner_id AND b.solution->>'flag_mode' IN ('country','picker'))<>390 THEN RAISE EXCEPTION 'existing flag bank differs'; END IF;",
 ...(complete?["IF (SELECT count(*) FROM public.qwiz_bank b JOIN pg_temp.qwiz_flag_topics t ON t.id=b.topic_id WHERE b.owner_id=t.owner_id AND b.solution ? 'flag_mode')<>538 THEN RAISE EXCEPTION 'incompatible complete flag topic'; END IF;"]:[]),
 "END $flag_merge$; DROP FUNCTION pg_temp.qwiz_flags_question_valid(text,jsonb,jsonb);",await editorUpgrades(true,extra?.flagsFullBody??flagsEditorBody),"COMMIT;",""
 ].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [id,p,mode,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length||mode!==undefined&&mode!=='--complete')throw Error('verified teacher id and new absolute output required');
 await writeFile(p,await renderFlagsBaseInstall(id,{complete:mode==='--complete'}),{flag:'wx',mode:0o600});
}
