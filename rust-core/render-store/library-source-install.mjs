import {collectStockLibrary} from './library-source.mjs';
import {writeFile} from 'node:fs/promises';import {isAbsolute} from 'node:path';import {pathToFileURL} from 'node:url';
export function verifiedOwner(owner){
 if(typeof owner!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner))throw Error('verified enrolled teacher id required');
 return ["BEGIN; SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='60s';",
 "DO $check$ BEGIN IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user) OR NOT pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1) OR NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'isolated V2 release required'; END IF;",
 "LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms IN SHARE MODE NOWAIT;",
 "IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group) OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF;",
 "PERFORM 1 FROM public.qwiz_fixture_host_acl a JOIN auth.users u ON a.user_id=u.id WHERE a.user_id='"+owner+"'::uuid FOR SHARE OF a,u; IF NOT FOUND THEN RAISE EXCEPTION 'verified enrolled teacher required'; END IF; END $check$;"].join('\n');
}
export async function renderLibraryData(owner,keys){
 const guard=verifiedOwner(owner);const catalogs=await collectStockLibrary();const wanted=keys??catalogs.map(c=>c.name);
 if(!Array.isArray(wanted)||!wanted.length||new Set(wanted).size!==wanted.length||!wanted.every(k=>catalogs.some(c=>c.name===k)))throw Error('unknown catalog selection');
 const chunks=[guard,"LOCK TABLE public.qwiz_topics,public.qwiz_bank IN SHARE ROW EXCLUSIVE MODE NOWAIT;",
 "CREATE TEMP TABLE library_expected(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid,topic_id uuid,kind text,prompt text,options jsonb,solution jsonb,difficulty int,explanation text,tags text[]) ON COMMIT DROP;"];
 for(const x of catalogs.filter(x=>wanted.includes(x.name))){
 if(x.pack.includes('$verified_pack$')||x.pack.includes('$copy$'))throw Error('unexpected document delimiter');
 chunks.push("DO $copy$ DECLARE teacher uuid:='"+owner+"'; topic uuid; library_owner uuid:=teacher; own uuid:=teacher; tid uuid; pack_tag constant text:='"+x.tag+"'; tag constant text:=pack_tag; pack constant jsonb:=$verified_pack$"+x.pack+"$verified_pack$::jsonb; BEGIN",
 "IF (SELECT count(*) FROM public.qwiz_topics t WHERE t.owner_id=teacher AND t.name='"+x.topic+"')<>1 THEN RAISE EXCEPTION 'one saved teacher topic required: "+x.name+"'; END IF;",
 "SELECT t.id INTO topic FROM public.qwiz_topics t WHERE t.owner_id=teacher AND t.name='"+x.topic+"';tid:=topic;",
 x.select+";",
 "IF (SELECT count(*) FROM pg_temp.library_expected WHERE topic_id=topic)<>"+x.count+" THEN RAISE EXCEPTION 'incomplete original source'; END IF;",
 "INSERT INTO public.qwiz_bank(id,owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation,tags)",
 " SELECT e.id,e.owner_id,e.topic_id,e.kind,e.prompt,e.options,e.solution,e.difficulty,e.explanation,e.tags FROM pg_temp.library_expected e WHERE e.topic_id=topic",
 " AND NOT EXISTS(SELECT FROM public.qwiz_bank b WHERE b.topic_id=topic AND b.owner_id=teacher AND (b.tags @> ARRAY[(SELECT v FROM unnest(e.tags) v WHERE starts_with(v,'"+x.idTag+"') AND v<>pack_tag)] OR b.solution->>'media_url'=e.solution->>'media_url' AND '"+x.name+"'<>'anthem'));",
 "IF (SELECT count(*) FROM public.qwiz_bank b WHERE b.owner_id=teacher AND b.topic_id=topic AND b.tags @> ARRAY[pack_tag])<>"+x.count+" OR EXISTS(SELECT FROM pg_temp.library_expected e WHERE e.topic_id=topic AND 1<>(SELECT count(*) FROM public.qwiz_bank b WHERE (b.owner_id,b.topic_id,b.kind,b.prompt,b.options,b.solution,b.difficulty,b.explanation,b.tags)=(e.owner_id,e.topic_id,e.kind,e.prompt,e.options,e.solution,e.difficulty,e.explanation,e.tags))) THEN RAISE EXCEPTION 'existing "+x.name+" source differs'; END IF; END $copy$;");
 }
 return chunks.concat("COMMIT;","").join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [id,p,...keys]=process.argv.slice(2);if(!p||!isAbsolute(p))throw Error('verified owner and new absolute file required');
 await writeFile(p,await renderLibraryData(id,keys.length?keys:undefined),{flag:'wx',mode:0o600});
}
