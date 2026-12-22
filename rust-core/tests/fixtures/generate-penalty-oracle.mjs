// node rust-core/tests/fixtures/generate-penalty-oracle.mjs <pglite dist/index.js>
// Replays the repository migration in an isolated in-memory PostgreSQL.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const arg = process.argv[2];
if (!arg) throw Error('Pass the local @electric-sql/pglite@0.6.3 dist/index.js path');
const { PGlite } = await import(pathToFileURL(resolve(arg)).href);
const path = '../../../next/migrations/20261209_sabotage_multi_choice.sql';
const source = await readFile(new URL(path, import.meta.url), 'utf8');
const sql = source.match(/CREATE OR REPLACE FUNCTION public\.qwiz_penalty_for_question\([\s\S]*?END \$function\$\s*;/)?.[0];
if (!sql) throw Error('Penalty function not found');
const room = '00000000-0000-0000-0000-000000000001';
const team = '00000000-0000-0000-0000-000000000002';
const foreign = '00000000-0000-0000-0000-000000000003';
const s = '10203040506040708090a0b0c0d0e0f0';
const t = '00112233445566778899aabbccddeeff';
const u = 'ffffffffffffffffffffffffffffffff';
const uuid = (h) => h.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
const questions = [
 ['-',5,'-','-'], ['numeric',5,19_000_003,6_000_001],
 ['multi',12,10_000_001,10_000_000], ['single',1,30_000_000,'-'],
 ['map',2,'-','-'], ['poll',4,'-','-'], ['ordered',8,'-','-'],
 ['flag',6,200_000,300_000], ['video','obj','-','-'], ['boolean',2,'-','-'],
 ['image',3,'-','-'], ['portrait',10,'-','-'], ['audio',14,'-','-'],
 ['single',31,'-','-']
];
const timelines = [
 [], [[5,0,'f',s]], [[4,0,'b',s]], [[7,2,'b',t]], [[1,1,'b',u]],
 [[6,6,'b',s]], [[8,8,'b',t]], [[1,0,'f',u],[9,0,'b',s]],
 [[20,8,'f',u],[3,6,'b',t]], [[13,10,'b',s],[2,6,'b',t],[15,12,'f',u]],
 [[30,11,'b',t],[29,10,'f',s]], [[3,12,'b',s],[2,12,'f',u]]
];
const out = ['# Q kind array_length duration_micros flag_memory_micros; A timeline; C index outcome'];
const db = new PGlite();
try {
 await db.exec('create table public.org_next_rooms(id uuid,quiz_id int);'+
  'create table public.org_next_quizzes(id int,questions jsonb);'+
  'create table public.qwiz_round_boosts(room_id uuid,team_id uuid,choice text,applied_at timestamptz,first_question int,card_position int,penalty_seed uuid);'+sql);
 const qs = questions.map(([k,n,d,m]) => {
  const q = {};
  if (k!=='-') q.kind=k;
  if (n==='obj') q.options={invalid:true};
  else if (n!=='-') q.options=Array.from({length:n},(_,i)=>String(i));
  if (d!=='-') q.duration=d/1_000_000;
  if (m!=='-') q.flag_memory={seconds:m/1_000_000};
  return q;
 });
 await db.query('insert into org_next_quizzes values(1,$1::jsonb)',[JSON.stringify(qs)]);
 await db.query('insert into org_next_rooms values($1,1)',[room]);
 for (const q of questions) out.push(['Q',...q].join('\t'));
 for (const a of timelines) {
  out.push(['A',a.map(fields=>fields.join(',')).join(';') || '-'].join('\t'));
  await db.exec('truncate public.qwiz_round_boosts');
  await db.query("insert into qwiz_round_boosts values($1,$2,'time_fog',now(),0,100,$3),($1,$4,'time_fog',NULL,0,200,$3)",[room,foreign,uuid(s),team]);
  for (const [card,first,k,seed] of a) {
   await db.query('insert into qwiz_round_boosts values($1,$2,$3,now(),$4,$5,$6)',[room,team,k==='b'?'blind_zone':'time_fog',first,card,uuid(seed)]);
  }
  for (let i=0;i<=questions.length;i++) {
   const {rows:[r]} = await db.query("select x->>'kind' as k, x->>'remaining' as n, x->'allowed_indices' as pair, ((x->>'cut_seconds')::numeric*4000000)::bigint::text as cut from (select public.qwiz_penalty_for_question($1,$2,$3) x) z",[room,team,i]);
   out.push(['C',i,r.k??'-',r.n??'-',r.pair?.join(',')??r.cut??'-'].join('\t'));
  }
 }
 const queryCount = timelines.length*(questions.length+1);
 await writeFile(new URL('postgres_penalties.tsv',import.meta.url),out.join('\n')+'\n','utf8');
 console.log('PostgreSQL '+(await db.query('show server_version')).rows[0].server_version+': '+queryCount+' penalty queries');
} finally { await db.close(); }
