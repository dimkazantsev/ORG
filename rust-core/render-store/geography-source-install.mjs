// Produce only an idle, authorized owner's bank import. Never runs original grants or RPCs.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=async n=>(await readFile(new URL('../../next/migrations/'+n+'.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
export async function renderGeographySourceInstall(owner){
 if(typeof owner!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner))throw Error('verified enrolled teacher id required');
 const [upstream,registry]=await Promise.all([read('20261024_geo_verified_question_bank'),read('20261023_geo_russia_first_seven')]);
 const fields=registry.split('$geo_reg$');if(fields.length!==3||sha(fields[1])!=='b8b4badfeb91148bd34adc0b4c62c4e3a3f953aea59ce0c74354ff6153bd43e3'||
 sha(upstream)!=='6cc93f3d968b0389b0dc166fac6d697c5017232764cc993f545c393eb5cfe0aa')throw Error('unknown registry or geography bank');
 const rows=JSON.parse(fields[1]);if(rows.length!==89||new Set(rows.map(r=>r.id)).size!==89)throw Error('incomplete stock registry');
 const start=upstream.indexOf('WITH facts AS ('),end=upstream.indexOf('  AND NOT EXISTS (',start);
 const source=upstream.slice(start,end).trim().replace("JOIN public.qwiz_topics t ON t.name='География России'",
  "JOIN public.qwiz_topics t ON t.name='География России' AND t.owner_id=owner_ AND t.id=topic_")
 .replace('INSERT INTO public.qwiz_bank','INSERT INTO pg_temp.qwiz_geo_expected');
 if(start<0||end<=start||!source.includes('AND t.id=topic_')||!source.includes('INSERT INTO pg_temp.qwiz_geo_expected')||source.includes(';'))throw Error('unexpected original bank source');
 return [
 "BEGIN; SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';",
 "DO $geo_import$ DECLARE owner_ uuid:='"+owner+"';topic_ uuid; BEGIN",
 "IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user",
 " OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user)",
 " OR NOT pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1)",
 " OR NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'isolated V2 release required'; END IF;",
 "LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms,public.qwiz_geo_regions IN SHARE MODE NOWAIT;",
 "IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group) OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF;",
 "PERFORM 1 FROM public.qwiz_fixture_host_acl a JOIN auth.users u ON a.user_id=u.id WHERE a.user_id=owner_ FOR SHARE OF a,u; IF NOT FOUND THEN RAISE EXCEPTION 'verified enrolled teacher required'; END IF;",
 "IF (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id COLLATE \"C\") FROM public.qwiz_geo_regions g) IS DISTINCT FROM (SELECT jsonb_agg(value ORDER BY (value->>'id') COLLATE \"C\") FROM jsonb_array_elements($registry$"+fields[1]+"$registry$::jsonb)) THEN RAISE EXCEPTION 'stock registry differs'; END IF;",
 "LOCK TABLE public.qwiz_topics,public.qwiz_bank IN SHARE ROW EXCLUSIVE MODE NOWAIT;",
 "IF (SELECT count(*) FROM public.qwiz_topics WHERE owner_id=owner_ AND name='География России')>1 THEN RAISE EXCEPTION 'ambiguous geography topic'; END IF;",
 "SELECT id INTO topic_ FROM public.qwiz_topics WHERE owner_id=owner_ AND name='География России';",
 "IF NOT FOUND THEN RAISE EXCEPTION 'existing teacher geography topic required'; END IF;",
 "CREATE TEMP TABLE qwiz_geo_expected(owner_id uuid,topic_id uuid,kind text,prompt text,options jsonb,solution jsonb,explanation text,difficulty int,tags text[]) ON COMMIT DROP;",
 source+";",
 "IF (SELECT count(*) FROM pg_temp.qwiz_geo_expected)<>178 OR (SELECT count(DISTINCT (solution->>'geo_region_id',solution->>'geo_mode')) FROM pg_temp.qwiz_geo_expected)<>178 THEN RAISE EXCEPTION 'incomplete geography catalog'; END IF;",
 "INSERT INTO public.qwiz_bank(id,owner_id,topic_id,kind,prompt,options,solution,explanation,difficulty,tags)",
 " SELECT gen_random_uuid(),e.owner_id,e.topic_id,e.kind,e.prompt,e.options,e.solution,e.explanation,e.difficulty,e.tags FROM pg_temp.qwiz_geo_expected e",
 " WHERE NOT EXISTS(SELECT FROM public.qwiz_bank b WHERE b.owner_id=e.owner_id AND b.tags @> e.tags);",
 "IF (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=owner_ AND b.tags @> ARRAY['geo:verified:v1'])<>178 OR EXISTS(",
 " SELECT FROM pg_temp.qwiz_geo_expected e WHERE NOT EXISTS (SELECT FROM public.qwiz_bank b WHERE (b.owner_id,b.topic_id,b.kind,b.prompt,b.options,b.solution,b.explanation,b.difficulty,b.tags)=(e.owner_id,e.topic_id,e.kind,e.prompt,e.options,e.solution,e.explanation,e.difficulty,e.tags))) THEN RAISE EXCEPTION 'existing geography source differs'; END IF;",
 "END $geo_import$; COMMIT;",""
 ].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [id,p,...rest]=process.argv.slice(2);if(!p||!isAbsolute(p)||rest.length)throw Error('verified teacher id and new absolute output required');
 await writeFile(p,await renderGeographySourceInstall(id),{flag:'wx',mode:0o600});
}
