// Regenerate with: node rust-core/tests/fixtures/generate-effects-oracle.mjs <pglite dist/index.js>
// Only an in-memory DB with synthetic teams is used. The original SQL trigger is replayed.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const modulePath = process.argv[2];
if (!modulePath) throw new Error('Pass the local @electric-sql/pglite@0.6.3 dist/index.js path');
const { PGlite } = await import(pathToFileURL(resolve(modulePath)).href);
const source = await readFile(new URL('../../../next/migrations/20261209_distinct_sabotage_effects.sql', import.meta.url), 'utf8');
const trigger = source.match(/CREATE OR REPLACE FUNCTION public\.qwiz_apply_round_boost\(\)[\s\S]*?END \$function\$\s*;/)?.[0];
if (!trigger) throw new Error('Migration trigger not found');
const db = new PGlite();
const schema =
'create table public.org_next_quizzes(id integer primary key,questions jsonb);' +
'create table public.org_next_rooms(id uuid primary key,quiz_id integer,phase text,question_index integer);' +
'create table public.org_next_players(team_id uuid);' +
'create table public.org_next_teams(id uuid primary key,room_id uuid,score integer not null,writes integer not null default 0);' +
'create table public.qwiz_round_boosts(room_id uuid,card_position integer,team_id uuid,choice text,round_index integer,applied_at timestamptz,first_question integer,points_awarded integer);' +
'create table public.qwiz_arcade_runs(room_id uuid,card_position integer,winner_team uuid);' +
'create function public.note_write() returns trigger language plpgsql as $$begin new.writes := old.writes + 1; return new; end$$;' +
'create trigger note_write before update on public.org_next_teams for each row execute function public.note_write();';
const room = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
const target = '00000000-0000-0000-0000-000000000003';
const winner = '00000000-0000-0000-0000-000000000004';
const effects = ['headstart','teamwork','momentum','fog','storm','drain','time_fog','blind_zone','resource_intercept'];
const cases = [];
for (const effect of effects) {
 for (const score of [0, 3, 9, 10, 29, 30, 49, 50, 51, 99, 100, 101, 196, 197, 200, 250, 500]) {
  cases.push([effect, score, 4, 'valid','entry']);
 }
 for (const members of [0,1,2,7,8,9,100]) cases.push([effect,73,members,'valid','advance']);
 for (const gate of ['same','closed','round_mismatch','applied']) cases.push([effect,73,8,'valid',gate]);
}
for (const where of ['absent','same','foreign']) {
 for (const n of [0, 99, 100]) cases.push(['resource_intercept',n,5,where,'entry']);
}
const rows = ['# Synthetic PostgreSQL trigger parity: effect prior members winner gate marked points target_update winner_update start_question'];
const P = (v) => v == null ? '-' : String(v);
try {
 await db.exec(schema+trigger+' create trigger apply after update on public.org_next_rooms for each row execute function public.qwiz_apply_round_boost();');
 for (const [effect,prior,members,where,gate] of cases) {
  const before = gate==='same' || gate==='advance' ? 'question' : 'intermission';
  const previous = gate==='advance' ? 0 : 1;
  const after = gate==='closed' ? 'results' : 'question';
  const round = gate==='round_mismatch' ? 2 : 3;
  const applied = gate==='applied' ? 'now()' : 'NULL';
  const w = where==='absent' ? 'NULL' : ("'"+(where==='same'?target:winner)+"'");
  const winnerRoom = where==='foreign' ? other : room;
  await db.exec("truncate org_next_quizzes,org_next_rooms,org_next_players,org_next_teams,qwiz_round_boosts,qwiz_arcade_runs;"+
   "insert into org_next_quizzes values(1,'[{},{\"round_index\":"+round+"}]');"+
   "insert into org_next_rooms values('"+room+"',1,'"+before+"',"+previous+");"+
   "insert into org_next_players select '"+target+"'::uuid from generate_series(1,"+members+");"+
   "insert into org_next_teams(id,room_id,score) values('"+target+"','"+room+"',"+prior+"),('"+winner+"','"+winnerRoom+"',40);"+
   "insert into qwiz_round_boosts values('"+room+"',17,'"+target+"','"+effect+"',3,"+applied+",null,null);"+
   "insert into qwiz_arcade_runs values('"+room+"',17,"+w+");"+
   "update org_next_rooms set phase='"+after+"',question_index=1 where id='"+room+"';");
  const {rows:[o]} = await db.query("select b.applied_at is not null as marked, b.points_awarded points,b.first_question start,"+
   "case when t.writes>0 then t.score end as target,case when w.writes>0 then w.score end as winner "+
   "from qwiz_round_boosts b join org_next_teams t on t.id = $1 join org_next_teams w on w.id = $2",[target,winner]);
  const mark = o.marked && gate!=='applied';
  rows.push([effect,prior,members,where,gate,Number(mark),P(o.points),P(o.target),P(o.winner),P(o.start)].join('\t'));
 }
 const {rows:[v]} = await db.query('show server_version');
 console.log('PostgreSQL '+v.server_version+': '+cases.length+' trigger cases');
 await writeFile(fileURLToPath(new URL('postgres_effects.tsv',import.meta.url)), rows.join('\n')+'\n','utf8');
} finally {
 await db.close();
}
