// Offline only. Build from the guarded V2 arm (with or without the accepted Repeat opcode).
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {isAbsolute} from 'node:path';
import {renderClassroomCatalogV2} from './classroom-catalog-upgrade.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const read=async s=>(await readFile(new URL(s,import.meta.url),'utf8')).replace(/\r\n/g,'\n');
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('unexpected lesson predecessor');return s.replace(a,()=>b);};
function transform(sql,id,tag,newBody,newSig=x=>x){
 const from=sql.indexOf('FUNCTION qwiz_release.'+id+'(');if(from<0)throw Error('missing release function');
 const a=sql.indexOf('AS '+tag,from)+3+tag.length,z=sql.indexOf(tag+';',a);
 const old=sql.slice(a,z),next=newBody(old);if(next===old||z<0)throw Error('unapproved lesson source');
 return ["DO $change$ DECLARE h text; BEGIN SELECT encode(sha256(convert_to(replace(prosrc,E'\\r\\n',E'\\n'),'UTF8')),'hex') INTO STRICT h",
  " FROM pg_catalog.pg_proc WHERE pronamespace='qwiz_release'::regnamespace AND proname='"+id+"' AND prosecdef AND pg_get_userbyid(proowner)=session_user;",
  "IF h='"+hash(next)+"' THEN RETURN; END IF; IF h IS DISTINCT FROM '"+hash(old)+"' THEN RAISE EXCEPTION 'expected preceding classroom function'; END IF;",
  'EXECUTE $function_change$CREATE OR REPLACE '+newSig(sql.slice(from,a))+next+tag+'$function_change$; END $change$;'].join('\n');
}
export async function renderLessonDuration(){
 const [v2,policy,extra]=await Promise.all([renderClassroomCatalogV2(),read('./classroom-policy.sql'),read('./classroom-duration-v3.sql')]);
 const arm=transform(v2,'native_launch_arm','$native_arm$',b=>{
  b=replace(b,'cutoff timestamptz;','cutoff timestamptz; budget int;');
  b=replace(b,"ends:=pg_catalog.date_trunc('second',armed)+interval '840 seconds';",
   "budget:=qwiz_release.lesson_seconds(p_room,receipt.team_count); IF budget IS NULL THEN RAISE EXCEPTION 'compiled lesson exceeds supported duration'; END IF;\n ends:=pg_catalog.date_trunc('second',armed)+budget*interval '1 second';");
  b=replace(b,'expires_at,catalog_layout)','expires_at,catalog_layout,scheduled_lesson)');
  return replace(b,'armed,cutoff,ends,2);','armed,cutoff,ends,2,true);');
 });
 const guest=transform(policy,'classroom_guest_get','$classroom$',original=>{
  // The old lookup still performs all owner, pin, scope, cookie and roster checks.
  // Refresh only an already-live, enrolled seat and only near its deadline.
  return "\n WITH found AS MATERIALIZED ("+original.trim().replace(/;$/,'')+"), renewed AS (\n"+
   " UPDATE auth.sessions s SET not_after=least(f.expires_at,date_trunc('second',clock_timestamp())+interval '900 seconds')\n"+
   " FROM found x,qwiz_release.classroom_group f,public.org_next_rooms r WHERE (s.id,s.user_id)=(x.session_id,x.user_id)\n"+
   " AND (r.id,f.room_id)=(p_room,p_room) AND r.phase<>'finished' AND f.scheduled_lesson AND f.expires_at=to_timestamp(p_end::double precision)\n"+
   " AND s.not_after>clock_timestamp() AND s.not_after<statement_timestamp()+interval '300 seconds' AND s.not_after<f.expires_at\n"+
   " AND EXISTS(SELECT FROM public.org_next_players player WHERE (player.room_id,player.user_id)=(x.room_id,x.user_id)) RETURNING s.id,s.not_after)\n"+
   " SELECT x.user_id,x.session_id,x.room_id,x.code,coalesce(u.not_after,x.not_after) FROM found x LEFT JOIN renewed u ON u.id=x.session_id\n";
 },s=>replace(s,'LANGUAGE sql STABLE','LANGUAGE sql VOLATILE'));
 const guard=v2.slice(0,v2.indexOf('CREATE TABLE IF NOT EXISTS qwiz_release.catalog_revision'));
 return [guard,"DO $lesson$ BEGIN IF NOT EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=2) THEN RAISE EXCEPTION 'catalog V2 required'; END IF;",
  "IF EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=3 AND digest='"+hash(extra)+"') THEN RETURN; END IF;",
  "IF EXISTS(SELECT FROM qwiz_release.catalog_revision WHERE version=3) THEN RAISE EXCEPTION 'different lesson duration revision'; END IF;",
  'EXECUTE $schema$'+extra+'$schema$;', "INSERT INTO qwiz_release.catalog_revision VALUES(3,'"+hash(extra)+"'); END $lesson$;",
  arm,guest,'COMMIT;',''].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [p,...extra]=process.argv.slice(2);if(!p||extra.length||!isAbsolute(p))throw Error('fresh absolute output required');
 await writeFile(p,await renderLessonDuration(),{flag:'wx',mode:0o600});
}
