// Local synthetic oracle: node generate-geography-oracle.mjs <pglite dist/index.js>
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
if (!process.argv[2]) throw Error('Pass @electric-sql/pglite@0.6.3/dist/index.js');
const {PGlite}=await import(pathToFileURL(resolve(process.argv[2])).href);
const migration=await readFile(new URL('../../../next/migrations/20261208_mini_catalog_no_repeat.sql',import.meta.url),'utf8');
const original=migration.match(/CREATE OR REPLACE FUNCTION public\.qwiz_geo_play\([\s\S]*?end \$function\$;/)?.[0];
if (!original) throw Error('Cannot extract geography RPC');
const fn=original.replaceAll('clock_timestamp()','public.geo_test_now()');
const db=new PGlite();
const ids=[1,2,3,4].map(n=>'00000000-0000-0000-0000-00000000000'+n);
const [room,player,team,user]=ids;
const allModes=['locate','identify','capital','flag','silhouette','neighbour','detective','district'];
const regions=[
 ['a','CapA','North','Fa',['b','c']], ['b','CapB','North',null,['a']],
 ['c','CapC','East','Fc',['a','d']], ['d','CapD','East',null,['c','e']],
 ['e','CapE','South','Fe',[]], ['f','CapD','South','Ff',['g']],
 ['g','CapG','West',null,['f','h']], ['h','CapH','West','Fh',['g']]
];
const out=['# D history mode region correct_label sorted_choices; S now_us room_secs paused index given expected_fields'];
const bit=(v)=>v==null?'-':String(+v);
const val=(v)=>v==null?'-':String(v);
const rel='2001-01-01 00:00:00+00';
const query='select qwiz_geo_play($1,$2) o';
const seedSettings=JSON.stringify({arcade_mode:'russia_map',geo_modes:allModes,geo_count:8,answer_seconds:8});
try {
 await db.exec('create schema auth;'+
 "create table public.org_next_rooms(id uuid,code text,phase text);"+
 'create table public.qwiz_room_activity(room_id uuid,settings jsonb,entered_at timestamptz,card_position integer);'+
 'create table public.org_next_players(id uuid,room_id uuid,team_id uuid,user_id uuid,joined_at timestamptz);'+
 'create table public.qwiz_player_device_access(room_id uuid,player_id uuid,user_id uuid);'+
 'create table public.org_next_teams(id uuid,room_id uuid,score integer);'+
 'create table public.qwiz_room_pauses(room_id uuid,remaining_ms integer);'+
 'create table public.qwiz_geo_regions(id text,name text,capital text,fd text,kind text,flag text,neighbors text[]);'+
 'create table public.qwiz_geo_runs(room_id uuid,player_id uuid,card_position int,tasks jsonb,current_index int default 0,score int default 0,correct_count int default 0,updated_at timestamptz default '+ "'"+rel+"'"+');'+
 'create table public.geo_ticks(code text);'+
 "create function auth.uid() returns uuid language sql stable as $$select '"+user+"'::uuid$$;"+
 'create function public.qwiz_roulette_assert_active(uuid) returns void language sql as $$select null::void$$;'+
 'create function public.qwiz_geo_player_eligible(uuid,uuid,int,timestamptz,jsonb) returns boolean language sql as $$select true$$;'+
 'create function public.qwiz_geo_total_seconds(jsonb) returns int language sql as $$select 30$$;'+
 'create function public.qwiz_geo_question_seconds(jsonb) returns int language sql as $$select 5$$;'+
 'create function public.qwiz_party_paused(r uuid) returns boolean language sql as $$select exists(select from public.qwiz_room_pauses where room_id=r)$$;'+
 'create function public.qwiz_stage_everyone_done(uuid) returns boolean language sql as $$select true$$;'+
 'create function public.qwiz_tick(text) returns void language sql as $$insert into public.geo_ticks values($1)$$;'+
 "create function public.geo_test_now() returns timestamptz language sql as $$select '"+rel+"'::timestamptz$$;");
 await db.exec(fn);
 await db.query("insert into org_next_rooms values($1,'test','intermission')",[room]);
 await db.query("insert into org_next_players values($1,$2,$3,$4,'2000-12-01Z')",[player,room,team,user]);
 await db.query("insert into org_next_teams values($1,$2,100)",[team,room]);
 await db.query("insert into qwiz_room_activity values($1,$2::jsonb,$3::timestamptz,6)",[room,seedSettings,rel]);
 for(const [id,capital,district,flag,neighbours] of regions){
  await db.query("insert into qwiz_geo_regions values($1,$2,$3,$4,'region',$5,$6::text[])",
   [id,'Name'+id,capital,district,flag,neighbours]);
 }
 const histories=[[],[{mode:'locate',region:'a'},{mode:'flag',region:'c'},{mode:'identify',region:'a'}],
  regions.map(([id])=>({mode:'locate',region:id}))];
 for(const [suite,history] of histories.entries()){
  await db.exec('truncate qwiz_geo_runs');
  await db.query('insert into qwiz_geo_runs(room_id,player_id,card_position,tasks) values($1,$2,3,$3::jsonb)',[room,player,JSON.stringify(history)]);
  await db.query(query,[room,null]);
  const {rows:[{tasks}]}=await db.query('select tasks from qwiz_geo_runs where card_position=6');
  for(const t of tasks){
   const answer=t.options.find(o=>o.id===t.answer);
   if(!answer) throw Error('Missing answer in oracle options');
   out.push(['D',suite,t.mode,t.region,answer.text,t.options.map(o=>o.text).sort().join(',')].join('\t'));
  }
 }
 const tasks=regions.slice(0,3).map(([id])=>({mode:'locate',region:id,answer:id,name:'Name'+id,kind:'region',options:[{id,text:'Name'+id}]}));
 for(const age of [0,1,4_999_999,5_000_000,10_000_000]){
  for(const remaining of [0,12]){
   for(const paused of [false,true]){
    for(const startIndex of [0,2,3]){
     for(const given of [null,'a','c']){
      await db.exec('truncate qwiz_geo_runs,qwiz_room_pauses,geo_ticks; update org_next_teams set score=100;');
      await db.query("update qwiz_room_activity set entered_at=public.geo_test_now()+make_interval(secs=>$1)",[remaining-30]);
      if(paused) await db.query('insert into qwiz_room_pauses values($1,$2)',[room,remaining*1000]);
      await db.query("insert into qwiz_geo_runs values($1,$2,6,$3::jsonb,$4,20,2,public.geo_test_now()-($5::bigint*interval '1 microsecond'))",
       [room,player,JSON.stringify(tasks),startIndex,age]);
      const {rows:[{o}]}=await db.query(query,[room,given]);
      const {rows:[s]}=await db.query('select score,(select count(*) from geo_ticks) ticks from org_next_teams');
      const reveal=o.last_answer;
      out.push(['S',age,remaining,+paused,startIndex,val(given),o.index,o.score,o.correct,o.remaining,
       bit(o.open),bit(o.timed_out),bit(o.last_correct),s.score-100,+s.ticks,bit(o.question!=null),
       val(reveal?.correct_text),bit(reveal?.correct),val(reveal?.correct_region_id),val(reveal?.selected_region_id)].join('\t'));
     }
    }
   }
  }
 }
 await writeFile(new URL('postgres_geography.tsv',import.meta.url),out.join('\n')+'\n','utf8');
 // Read each already-stored question through the unchanged production projection.
 const historical = [...allModes,'flag'].map((mode,i) => {
  const locate = mode==='locate';
  const ids = locate ? ['a','b'] : [BigInt(i*2+1),BigInt(i*2+2)].map(v=>v.toString(16).padStart(32,'0'));
  return {mode,region:locate?'b':'a',answer:ids[1],name:'Архивное «имя»',
   capital:'Старый центр',district:'Старый округ',region_type:'область',
   flag:i===allModes.length?null:'flag-a',options:ids.map((id,k)=>({id,text:k===0?'Ответ "А"':'Ответ Б'}))};
 });
 const snapshots=[];
 for (const [i,task] of historical.entries()) {
  await db.exec('truncate qwiz_geo_runs,qwiz_room_pauses,geo_ticks; update org_next_teams set score=100;');
  await db.query("update qwiz_room_activity set entered_at=public.geo_test_now()");
  await db.query("insert into qwiz_geo_runs values($1,$2,6,$3::jsonb,$4,20,2,public.geo_test_now())",
   [room,player,JSON.stringify(historical),i]);
  const {rows:[{o}]}=await db.query(query,[room,null]);
  const {rows:[{o:grade}]}=await db.query(query,[room,task.answer]);
  snapshots.push({question:o.question,score:grade.score,correct:grade.correct,remaining:grade.remaining,
   points:grade.last_award,last_answer:grade.last_answer});
 }
 await writeFile(new URL('postgres_geography_restore.json',import.meta.url), JSON.stringify({stored:historical,snapshots},null,2)+'\n','utf8');
 console.log(snapshots.length+' restored projection/answer pairs');
 console.log('PostgreSQL '+(await db.query('show server_version')).rows[0].server_version+': '+(out.length-1)+' geography rows');
} finally {await db.close();}
