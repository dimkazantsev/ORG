
// Operator-only offline generator, after the complete flags editor revision.
// Does not connect to a provider, import bank content, or change any grants.
import {editorUpgrades} from './cinema-source-install.mjs';
import {flagsFullBody} from './flags-full-stage.mjs';
import {writeFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';

const policy = [
  ["'boolean'", "(body->'solution')-'correct'"], ["'poll'", "(body->'solution')"],
  ["'estimate'", "(body->'solution')-'answer'-'tolerance'"],
  ...["date","riddle","puzzle","blitz"].map(k=>["'"+k+"'","(body->'solution')-'answer'-'alternatives'"]),
  ...["image","portrait","audio","video","map"].map(k=>["'"+k+"'","(body->'solution')-'media_url'-'illustration_url'-'source_urls'-'correct'"]),
  ["'hotspot'","(body->'solution')-'media_url'-'x'-'y'-'radius'-'source_urls'"],
];
export function stockQuestionEditorBody(name,prior) {
 let body=flagsFullBody(name,prior);
 if(name!=='studio_records')return body;
 const replace=(a,b)=>{if(body.split(a).length!==2)throw Error('unexpected complete editor revision');body=body.replace(a,()=>b);};
 replace("action IN ('question_save','question_save_plain_v2','question_save_order_v3')",
  "action IN ('question_save','question_save_plain_v2','question_save_order_v3','question_save_stock_v4')");
 replace("   IF body->>'topic_id' IS NOT NULL AND NOT EXISTS(SELECT FROM public.qwiz_topics t", [
  "   IF action='question_save_stock_v4' THEN",
  "     IF jsonb_typeof(body->'options') IS DISTINCT FROM 'array' OR jsonb_typeof(body->'solution') IS DISTINCT FROM 'object'",
  "        OR (CASE body->>'kind' "+policy.map(([k,v])=>"WHEN "+k+" THEN ("+v+")='{}'::jsonb").join(' ')+" ELSE false END) IS DISTINCT FROM true",
  "     THEN RETURN '{\"error\":\"invalid\"}'; END IF;",
  "     IF EXISTS(SELECT FROM public.qwiz_topics t WHERE t.id=(body->>'topic_id')::uuid AND t.owner_id=sub",
  "       AND t.name IN ('Флаги мира','География России','Кино и мультфильмы','Стоп-кадр: кино и мультфильмы','Лица и портреты'))",
  "     THEN RETURN '{\"error\":\"denied\"}'; END IF;",
  "   END IF;",
  "   IF body->>'topic_id' IS NOT NULL AND NOT EXISTS(SELECT FROM public.qwiz_topics t"
 ].join('\n'));
 replace("           ELSE false END RETURNING q.id INTO target;", policy.map(([k,v])=>(
     "           WHEN "+k+" THEN ("+v.replace("(body->'solution')","q.solution")+")='{}'::jsonb")
   ).join('\n')+"\n           ELSE false END RETURNING q.id INTO target;");
 return body;
}
stockQuestionEditorBody.predecessor=flagsFullBody;

export async function renderStockQuestionEditor(){
 return [
  "BEGIN; SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s';",
  "DO $stock_writer$ BEGIN",
  "IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user",
  " OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_catalog.pg_get_userbyid(datdba)=session_user)",
  " OR NOT pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1)",
  " OR NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'isolated V2 release required'; END IF;",
  "LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms IN SHARE MODE NOWAIT;",
  "IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group)",
  " OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF;",
  "END $stock_writer$;",await editorUpgrades(true,stockQuestionEditorBody,'studio_records'),"COMMIT;",""
 ].join('\n');
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...extra]=process.argv.slice(2);
 if(!p||!isAbsolute(p)||extra.length)throw Error('new absolute output required');
 await writeFile(p,await renderStockQuestionEditor(),{flag:'wx',mode:0o600});
}
