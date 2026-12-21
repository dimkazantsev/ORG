// Offline only. Produces a reviewable, atomic additive migration; never contacts a provider.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=async p=>(await readFile(new URL(p,import.meta.url),'utf8')).replace(/\r\n/g,'\n');
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('catalog source layout differs');return s.replace(a,()=>b);};
function source(sql,name,delim){
 const prefix='CREATE FUNCTION qwiz_release.'+name+'(';
 const from=sql.indexOf(prefix),as=sql.indexOf('AS '+delim,from),start=as+3+delim.length,end=sql.indexOf(delim+';',start);
 if(from<0||as<0||end<=start||sql.indexOf(prefix,from+1)>=0)throw Error('ambiguous release source');
 return {sig:sql.slice(from,start).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'),body:sql.slice(start,end),tail:delim+';'};
}
function upgrade(src,body,sig){
 const query="SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,E'\\r\\n',E'\\n'),'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid="+
 "pg_catalog.to_regprocedure('qwiz_release."+sig+"') AND p.prosecdef AND pg_catalog.pg_get_userbyid(p.proowner)=session_user";
 return ['DO $fnup$ DECLARE got text; BEGIN','SELECT ('+query+') INTO got;',
  "IF got='"+sha(body)+"' THEN RETURN; END IF;","IF got IS DISTINCT FROM '"+sha(src.body)+"' THEN RAISE EXCEPTION 'catalog prerequisite differs'; END IF;",
  'EXECUTE $replace$'+src.sig+body+src.tail+'$replace$;','END $fnup$;'].join('\n');
}
export async function renderClassroomCatalogV2(){
 const [policy,dynamic,noise,helper]=await Promise.all(['./classroom-policy.sql','./classroom-dynamic-launch.sql','../tests/fixtures/public_noise_storage.sql','./classroom-catalog-v2.sql'].map(read));
 const arm=source(dynamic,'native_launch_arm','$native_arm$');
 // Pin only the exact function this revision replaces. An unrelated later
 // host-only deck function can coexist; the Repeat-specific arm stays intact.
 const armDigest=sha(arm.sig.replace('CREATE OR REPLACE FUNCTION','CREATE FUNCTION')+arm.body+arm.tail);
 if(sha(policy)!=='2e6e912552da5af0bdfdc4d524e02826df42614725a70f842ff2a001313f6eea'||
 !['2672754f9a6c056d83468572f04d9316549d9b602a7b25afbbe52fda2c148e76','9fb52fd6807f8a140535d19eb4b4ee74587a5687d3b1f066efb85a0bcb06f805'].includes(armDigest)||
 sha(noise)!=='b3b183f9130975318c778af86e37da69e8dc1d275bab70babd3aefbafd64a173')throw Error('unapproved catalog source revision');
 const after=noise.indexOf('END $$;')+7;const sqlnoise=noise.slice(after,noise.lastIndexOf('COMMIT;')).trim();
 if(!sqlnoise.startsWith('CREATE TABLE public.qwiz_noise_attempt')||!sqlnoise.endsWith('TO qwiz_fixture_answer_runtime;')||
 /^(BEGIN|COMMIT);$/m.test(sqlnoise)||helper.includes('$newbody$')||sqlnoise.includes('$newbody$'))throw Error('unexpected catalog transaction');
 const bundle=[helper.trim(),sqlnoise].join('\n');const digest=sha(bundle);
 const funcs=[['classroom_accepts','uuid,uuid,text,integer,bigint'],['classroom_guest_open','uuid,uuid,text,integer,bigint,timestamptz,bytea,bigint']]
 .map(([n,params])=>{const x=source(policy,n,'$classroom$');
  let b=replace(x.body,'qwiz_release.classroom_timeline(b.timeline,f.mixed_editor)','(f.catalog_layout=2 OR qwiz_release.classroom_timeline(b.timeline,f.mixed_editor))');
  b=replace(b,'(NOT f.mixed_editor OR (p.has_editor_intro','(f.catalog_layout=2 OR NOT f.mixed_editor OR (p.has_editor_intro');
  return upgrade(x,b,n+'('+params+')');});
 let b=replace(arm.body,'SELECT r.code,qwiz_release.classroom_timeline(b.timeline,true),','SELECT r.code,NOT qwiz_release.classroom_timeline(b.timeline,false),');
 b=replace(b,"(qwiz_release.classroom_timeline(b.timeline,false)\n OR (qwiz_release.classroom_timeline(b.timeline,true) AND n.has_editor_intro AND n.roulette_config IS NOT NULL AND n.captain_config IS NOT NULL))",
 'qwiz_release.catalog_layout_v2(b.timeline,q.questions,b.build_id,r.id,n.has_editor_intro,n.captain_config,n.roulette_config,n.noise_config)');
 b=replace(b,'mixed_editor,enrolled_at,admit_until,expires_at)','mixed_editor,enrolled_at,admit_until,expires_at,catalog_layout)');
 b=replace(b,'VALUES(true,p_room,rcode,100,mixed,armed,cutoff,ends);','VALUES(true,p_room,rcode,100,mixed,armed,cutoff,ends,2);');
 funcs.push(upgrade(arm,b,'native_launch_arm(uuid,uuid,bigint,uuid,uuid,boolean)'));
 return ['BEGIN;', "SET LOCAL search_path=''; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';",
 "DO $safe$ BEGIN IF current_database()<>'qwiz_priz_render_v1' OR session_user<>'qwiz_render_setup' OR current_user<>session_user",
 "OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_catalog.pg_get_userbyid(datdba)=session_user)",
 "OR NOT pg_catalog.pg_try_advisory_xact_lock(1331710809,1) OR NOT EXISTS(SELECT FROM qwiz_release.enrollment WHERE revision=1)",
 "THEN RAISE EXCEPTION 'isolated setup required'; END IF;",
 "LOCK TABLE qwiz_release.first_group,qwiz_release.classroom_group,public.org_next_rooms IN SHARE MODE NOWAIT;",
 "IF EXISTS(SELECT FROM qwiz_release.first_group) OR EXISTS(SELECT FROM qwiz_release.classroom_group)",
 "OR EXISTS(SELECT FROM public.org_next_rooms WHERE phase IS DISTINCT FROM 'finished') THEN RAISE EXCEPTION 'idle classroom required'; END IF; END $safe$;",
 "CREATE TABLE IF NOT EXISTS qwiz_release.catalog_revision(version smallint PRIMARY KEY,digest text NOT NULL);",
 "REVOKE ALL ON qwiz_release.catalog_revision FROM PUBLIC,anon,authenticated,qwiz_preview_authenticator,qwiz_fixture_answer_runtime;",
 "DO $catalog$ BEGIN IF EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2 AND digest='"+digest+"') THEN RETURN; END IF;",
 "IF EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'different catalog revision'; END IF;",
 "EXECUTE $newbody$"+bundle+"$newbody$;",
 "INSERT INTO qwiz_release.catalog_revision VALUES(2,'"+digest+"'); END $catalog$;",...funcs,'COMMIT;',''].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...extra]=process.argv.slice(2);if(!p||extra.length||!isAbsolute(p))throw Error('absolute fresh output required');
 await writeFile(p,await renderClassroomCatalogV2(),{flag:'wx',mode:0o600});
}
