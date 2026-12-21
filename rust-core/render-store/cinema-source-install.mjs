// Offline artifact only: does not connect to a database or discover owner identities.
import {collectCinemaSource} from './cinema-source.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';

import {createHash} from 'node:crypto';
export async function editorUpgrades(full,extend=null,lane){
 if(lane!==undefined&&!['studio_records','studio_source'].includes(lane))throw Error('unknown editor lane');
 const raw=(await readFile(new URL('../tests/fixtures/public_studio_storage.sql',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const hash=x=>createHash('sha256').update(x).digest('hex');
 const specs=[
  ['studio_records','uuid,uuid,bigint,text,jsonb','$studio$','1033d437672d3a0f7a62436b2c261b00873d2684a0bbb4482c483adb7d67e9bc',[
   ["ELSIF action='questions' THEN","ELSIF action IN ('questions','questions_cinema_v3') THEN"],
   ["AND (body->>'kind'='' OR q.kind=body->>'kind')","AND (body->>'kind'='' OR q.kind=body->>'kind')\n AND (action<>'questions_cinema_v3' OR (body->>'cinema_mode'='clips' AND q.kind='video' AND q.solution->>'cinema_media'='rutube' AND EXISTS(SELECT FROM public.qwiz_topics t WHERE t.id=q.topic_id AND t.owner_id=sub AND t.name='Кино и мультфильмы')))"]]],
  ['studio_source','uuid,uuid','$s$','2fa42c31ca0fe6fad20c32dfcdf299e4a3060e45185d19d530185c0a8d026898',[
   ["'usage',public.qwiz_build_task_usage(bid)","'usage','{}'::jsonb"]]]];
 return specs.filter(([name])=>lane===undefined||lane===name).map(([name,params,delim,old,edits])=>{
  const id='public.qwiz_fixture_'+name,from=raw.indexOf('FUNCTION '+id+'('),at=raw.indexOf('AS '+delim,from)+3+delim.length,to=raw.indexOf(delim+';',at);
  let body=raw.slice(at,to);if(from<0||hash(body)!==old)throw Error('old editor revision mismatch');
  const sig=raw.slice(from,at);for(const [a,b] of edits){if(body.split(a).length!==2)throw Error('ambiguous editor text');body=body.replace(a,()=>b);}
  const before=hash(body);
  if(full&&name==='studio_records'){
   body=body.replace("body->>'cinema_mode'='clips' AND q.kind='video' AND q.solution->>'cinema_media'='rutube'",
    ()=>"CASE body->>'cinema_mode' WHEN 'clips' THEN q.kind='video' AND q.solution->>'cinema_media'='rutube' WHEN 'frames' THEN q.kind='single' AND (q.solution->>'cinema_media' IN ('still','frame') OR q.solution->>'illustration_url' ~ '/media/cinema/frame-[0-9]{2}[.]jpg$') ELSE false END");
  }
  if(full&&name==='studio_source'){
   body=body.replace("SELECT jsonb_agg(jsonb_build_object('id',r.id,'topic_id',r.topic_id,'kind',r.kind,'prompt',r.prompt",
   "SELECT jsonb_agg(CASE WHEN z.id IS NOT NULL AND (r.kind,r.prompt,r.options,r.solution,r.explanation)=(z.kind,z.prompt,z.options,z.solution,z.explanation) THEN jsonb_build_object('id',r.id,'topic_id',r.topic_id,'kind',r.kind,'task_key',z.task_key,'cinema_ref',true) ELSE jsonb_build_object('id',r.id,'topic_id',r.topic_id,'kind',r.kind,'prompt',r.prompt");
   body=body.replace("ORDER BY r.id) INTO bank FROM rows r;","END ORDER BY r.id) INTO bank FROM rows r LEFT JOIN qwiz_release.cinema_source_refs z ON z.id=r.id;");
   if(!body.includes("z.task_key")||!body.includes("JOIN qwiz_release.cinema_source_refs"))throw Error('missing compact source helper');
  }
  const predecessor=hash(extend?.predecessor?extend.predecessor(name,body):body);if(extend)body=extend(name,body);
  return ["DO $studio_revision$ DECLARE h text; BEGIN SELECT encode(sha256(convert_to(replace(prosrc,E'\\r\\n',E'\\n'),'UTF8')),'hex') INTO h FROM pg_catalog.pg_proc",
   " WHERE oid=to_regprocedure('"+id+"("+params+")') AND prosecdef AND pg_get_userbyid(proowner)=session_user;",
   "IF h='"+hash(body)+"' THEN RETURN; END IF; IF h IS NULL OR h NOT IN ('"+(extend?predecessor:old)+"','"+(extend?predecessor:before)+"') THEN RAISE EXCEPTION 'expected enrolled editor revision'; END IF;",
   'EXECUTE $replace_studio$CREATE OR REPLACE '+sig+body+delim+'$replace_studio$; END $studio_revision$;'].join('\n');
 }).join('\n');
}
export async function renderCinemaSourceInstall(owner,{complete=false}={}){
 if(typeof owner!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner))throw Error('verified enrolled teacher id required');
 const {rows}=complete?await (await import('./cinema-complete-source.mjs')).collectFullCinemaSource():await collectCinemaSource(),corpus=JSON.stringify(rows);
 if(corpus.includes('$cinema_rows$')||corpus.includes('$cinema_install$'))throw Error('unexpected catalog delimiter');
 return [
 "BEGIN; SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';",
 "DO $cinema_install$ DECLARE owner_id_ uuid:='"+owner+"'; topic_id_ uuid; expected jsonb; got jsonb; BEGIN",
 "IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user",
 " OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_catalog.pg_get_userbyid(datdba)=session_user)",
 " OR NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1)",
 " OR NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'isolated enrolled release required'; END IF;",
 "LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms IN SHARE MODE NOWAIT;",
 "IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group) OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF;",
 "PERFORM 1 FROM public.qwiz_fixture_host_acl a JOIN auth.users u ON a.user_id=u.id WHERE a.user_id=owner_id_ FOR SHARE OF a,u;",
 "IF NOT FOUND THEN RAISE EXCEPTION 'verified enrolled teacher required'; END IF;",
 "LOCK TABLE public.qwiz_topics,public.qwiz_bank IN SHARE ROW EXCLUSIVE MODE NOWAIT;",
 "IF (SELECT count(*) FROM public.qwiz_topics WHERE owner_id=owner_id_ AND name='Кино и мультфильмы')>1 THEN RAISE EXCEPTION 'ambiguous cinema topic'; END IF;",
 "SELECT id INTO topic_id_ FROM public.qwiz_topics WHERE owner_id=owner_id_ AND name='Кино и мультфильмы';",
 "IF NOT FOUND THEN INSERT INTO public.qwiz_topics(id,owner_id,name,category) VALUES(gen_random_uuid(),owner_id_,'Кино и мультфильмы','Кино и музыка') RETURNING id INTO topic_id_; END IF;",
 ...(complete?[
 "CREATE TABLE IF NOT EXISTS qwiz_release.cinema_source_refs(id uuid PRIMARY KEY,kind text NOT NULL,prompt text NOT NULL,options jsonb NOT NULL,solution jsonb NOT NULL,explanation text NOT NULL,task_key text NOT NULL);",
 "REVOKE ALL ON qwiz_release.cinema_source_refs FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator,qwiz_fixture_answer_runtime;"
 ]:[]),
 "FOR expected IN SELECT value FROM jsonb_array_elements($cinema_rows$"+corpus+"$cinema_rows$::jsonb) LOOP",
 " IF EXISTS(SELECT FROM public.qwiz_bank k WHERE k.owner_id=owner_id_ AND k.topic_id=topic_id_ AND k.solution->>'media_url'=expected#>>'{solution,media_url}' AND k.id<>(expected->>'id')::uuid) THEN RAISE EXCEPTION 'ambiguous media identity'; END IF;",
 " INSERT INTO public.qwiz_bank(id,owner_id,topic_id,kind,prompt,options,solution,difficulty,explanation,tags)",
 " SELECT (expected->>'id')::uuid,owner_id_,topic_id_,expected->>'kind',expected->>'prompt',expected->'options',expected->'solution',(expected->>'difficulty')::int,expected->>'explanation',ARRAY(SELECT jsonb_array_elements_text(expected->'tags'))",
 " ON CONFLICT(id) DO NOTHING;",
 " SELECT jsonb_build_object('id',k.id,'kind',k.kind,'prompt',k.prompt,'options',k.options,'solution',k.solution,'difficulty',k.difficulty,'explanation',k.explanation,'tags',k.tags) INTO got",
 " FROM public.qwiz_bank k WHERE k.id=(expected->>'id')::uuid AND k.owner_id=owner_id_ AND k.topic_id=topic_id_;",
 " IF got IS DISTINCT FROM expected THEN RAISE EXCEPTION 'existing cinema source differs'; END IF;",
 ...(complete?[
 " INSERT INTO qwiz_release.cinema_source_refs SELECT k.id,k.kind,k.prompt,k.options,k.solution,k.explanation,public.qwiz_task_key(k.kind,k.prompt,k.options,k.solution) FROM public.qwiz_bank k WHERE k.id=(expected->>'id')::uuid ON CONFLICT(id) DO NOTHING;",
 " IF NOT EXISTS(SELECT FROM qwiz_release.cinema_source_refs z WHERE z.id=(expected->>'id')::uuid AND (z.kind,z.prompt,z.options,z.solution,z.explanation,z.task_key)=(expected->>'kind',expected->>'prompt',expected->'options',expected->'solution',expected->>'explanation',public.qwiz_task_key(expected->>'kind',expected->>'prompt',expected->'options',expected->'solution'))) THEN RAISE EXCEPTION 'incompatible compact source'; END IF;"
 ]:[]),
 "END LOOP; END $cinema_install$;",await editorUpgrades(complete),"COMMIT;", ""
 ].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [id,p,mode,...rest]=process.argv.slice(2);
 if(!p||!isAbsolute(p)||rest.length||mode!==undefined&&mode!=='--complete')throw Error('verified enrolled teacher id and fresh absolute output required');
 await writeFile(p,await renderCinemaSourceInstall(id,{complete:mode==='--complete'}),{flag:'wx',mode:0o600});
}
