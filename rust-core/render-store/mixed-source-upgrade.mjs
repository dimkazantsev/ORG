// Final source reader: bounds attested, compact movie refs separately; never raises
// the raw/noncatalog bank limit. No new table, grants, browser IO or SQL round trip.
import {editorUpgrades} from './cinema-source-install.mjs';
import {flagsFullBody} from './flags-full-stage.mjs';
import {writeFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';import {pathToFileURL} from 'node:url';
export function mixedReaderBody(name,from){
 let body=flagsFullBody(name,from);if(name!=='studio_source')return body;
 const replace=(a,b)=>{if(body.split(a).length!==2)throw Error('unknown full source revision');body=body.replace(a,()=>b);};
 replace('flagbank jsonb; ft uuid[];','flagbank jsonb; movies jsonb; ft uuid[]; ct uuid[];');
 replace("SELECT array_agg(DISTINCT (c->>'topic_id')::uuid) INTO ft FROM jsonb_array_elements(cards) c WHERE c->>'topic_name'='Флаги мира' AND c->>'type'='round';",
 "SELECT array_agg(DISTINCT (c->>'topic_id')::uuid) FILTER(WHERE c->>'topic_name'='Флаги мира'),array_agg(DISTINCT (c->>'topic_id')::uuid) FILTER(WHERE c->>'topic_name'='Кино и мультфильмы') INTO ft,ct FROM jsonb_array_elements(cards) c WHERE c->>'type'='round';");
 const begin=body.indexOf(' WITH rows AS MATERIALIZED('),end=body.indexOf(' IF ft IS NOT NULL THEN',begin);
 if(begin<0||end<=begin)throw Error('unknown enrolled source shape');
 const eq='(k.kind,k.prompt,k.options,k.solution,k.explanation)=(z.kind,z.prompt,z.options,z.solution,z.explanation)';
 const replacement=[
 " WITH general AS MATERIALIZED(SELECT k.* FROM public.qwiz_bank k WHERE k.owner_id=sub AND (ft IS NULL OR NOT(k.topic_id=ANY(ft)))",
 " AND k.topic_id IN(SELECT c.topic_id FROM public.qwiz_build_cards c WHERE c.build_id=bid AND c.card_type='round')",
 " AND (ct IS NULL OR NOT(k.topic_id=ANY(ct)) OR NOT EXISTS(SELECT FROM qwiz_release.cinema_source_refs z WHERE z.id=k.id AND "+eq+")) LIMIT 401),",
 " approved AS MATERIALIZED(SELECT k.id,k.topic_id,k.kind,z.task_key FROM qwiz_release.cinema_source_refs z JOIN public.qwiz_bank k ON k.id=z.id AND "+eq,
 " WHERE ct IS NOT NULL AND k.owner_id=sub AND k.topic_id=ANY(ct) AND EXISTS(SELECT FROM jsonb_array_elements(cards) c WHERE c->>'type'='round' AND (c->>'topic_id')::uuid=k.topic_id",
 " AND CASE coalesce(c->'settings'->>'cinema_mode','') WHEN '' THEN true WHEN 'clips' THEN k.kind='video' AND k.solution->>'cinema_media'='rutube' WHEN 'frames' THEN k.kind='single' AND (k.solution->>'cinema_media' IN ('still','frame') OR k.solution->>'illustration_url' ~ '/media/cinema/frame-[0-9]{2}[.]jpg$') ELSE false END) LIMIT 332)",
 " SELECT (SELECT jsonb_agg(jsonb_build_object('id',r.id,'topic_id',r.topic_id,'kind',r.kind,'prompt',r.prompt,'options',r.options,'solution',r.solution,'explanation',r.explanation,'task_key',public.qwiz_task_key(r.kind,r.prompt,r.options,r.solution)) ||",
 " CASE WHEN r.kind='portrait' THEN jsonb_build_object('reviewed_portrait',r.tags @> ARRAY['portraits:historical:20261206','portraits:published']) ELSE '{}'::jsonb END ORDER BY r.id) FROM general r),",
 " (SELECT jsonb_agg(jsonb_build_object('id',r.id,'topic_id',r.topic_id,'kind',r.kind,'task_key',r.task_key,'cinema_ref',true) ORDER BY r.id) FROM approved r) INTO bank,movies;",
 " IF jsonb_array_length(bank)>400 OR pg_column_size(bank)>262144 OR jsonb_array_length(movies)>331 OR pg_column_size(movies)>131072 THEN RETURN '{\"error\":\"unsupported\"}'; END IF;",
 " bank:=coalesce(bank,'[]'::jsonb)||coalesce(movies,'[]'::jsonb);",""
 ].join('\n');
 return body.slice(0,begin)+replacement+body.slice(end);
}
mixedReaderBody.predecessor=flagsFullBody;
export async function renderMixedSourceUpgrade(owner){
 if(typeof owner!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner))throw Error('verified enrolled teacher id required');
 return ["BEGIN; SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';",
 "DO $check$ BEGIN IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user) OR NOT pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1) OR NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'isolated V2 release required'; END IF;",
 "LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms IN SHARE MODE NOWAIT;",
 "IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group) OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF;",
 "PERFORM 1 FROM public.qwiz_fixture_host_acl a JOIN auth.users u ON a.user_id=u.id WHERE a.user_id='"+owner+"'::uuid FOR SHARE OF a,u; IF NOT FOUND THEN RAISE EXCEPTION 'verified enrolled teacher required'; END IF; END $check$;",
 await editorUpgrades(true,mixedReaderBody,'studio_source'),"COMMIT;",""].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [id,p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('verified owner and new absolute file required');
 await writeFile(p,await renderMixedSourceUpgrade(id),{flag:'wx',mode:0o600});
}
