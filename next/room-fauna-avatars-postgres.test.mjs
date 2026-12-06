import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const file = path => readFile(new URL(path, import.meta.url), 'utf8');
const migration = () => file('./migrations/20261206_room_fauna_avatars.sql');
const room1 = '10000000-0000-0000-0000-000000000001';
const room2 = '10000000-0000-0000-0000-000000000002';

test('room avatars: 50 distinct, stable to rejoin, legacy preserved, safe repeat and private roster', async t => {
 const db = new PGlite();
 t.after(() => db.close());
 await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE TABLE public.org_next_rooms(id uuid PRIMARY KEY, team_mode text DEFAULT 'random', setup_issues jsonb DEFAULT '[]');
  CREATE TABLE public.org_next_players(
   id uuid PRIMARY KEY DEFAULT gen_random_uuid(), room_id uuid NOT NULL REFERENCES public.org_next_rooms,
   user_id uuid NOT NULL, team_id uuid, student_account_id uuid, name text, group_name text,
   joined_at timestamptz DEFAULT clock_timestamp(), entry_question integer DEFAULT 0,
   UNIQUE(room_id,user_id)
  );
  CREATE TABLE public.org_next_teams(id uuid PRIMARY KEY, room_id uuid, position int, name text, score int);
  CREATE TABLE public.qwiz_student_links(user_id uuid, account_id uuid);
  CREATE TABLE public.qwiz_student_accounts(id uuid PRIMARY KEY, full_name text, nickname text, avatar text);
  INSERT INTO public.org_next_rooms(id) VALUES ('${room1}'),('${room2}');
  INSERT INTO public.qwiz_student_accounts(id,full_name,nickname,avatar)
   VALUES ('20000000-0000-0000-0000-000000000001','Старая запись','Старая запись','owl');
  INSERT INTO public.org_next_players(id,room_id,user_id,student_account_id,name)
   VALUES ('30000000-0000-0000-0000-000000000001','${room1}',gen_random_uuid(),
   '20000000-0000-0000-0000-000000000001','Старая запись');
 `);
 const source = await file('./migrations/20261022103746_qwiz_team_setup_3_teacher_controls.sql');
 const contract = source.match(/create or replace function public\.qwiz_team_state\([\s\S]*?revoke all on function public\.qwiz_team_state\(uuid,boolean,uuid\) from public,anon,authenticated;/i);
 assert.ok(contract, 'test uses the actual canonical state function');
 await db.exec(contract[0]);
 const sql = await migration();
 await db.exec(`BEGIN;${sql};COMMIT`);
 await db.exec(`BEGIN;${sql};COMMIT`);
 const insert = async (room, name) => (await db.query(
  'INSERT INTO public.org_next_players(room_id,user_id,name) VALUES ($1,gen_random_uuid(),$2) RETURNING id,room_avatar_ordinal',
  [room,name])).rows[0];
 const players = await Promise.all(Array.from({length:50},(_,i) => insert(room1,'Игрок '+(i+1))));
 assert.deepEqual(players.map(row => row.room_avatar_ordinal).sort((a,b)=>a-b),Array.from({length:50},(_,i) => i+1));
 const payload = async (room,host,player) => (await db.query('SELECT public.qwiz_team_state($1,$2,$3) AS state',[room,host,player])).rows[0].state;
 const self = players.find(row=>row.room_avatar_ordinal===1);
 const teacher = await payload(room1,true,self.id);
 assert.deepEqual(teacher.players.map(row=>row.avatar).sort(),Array.from({length:50},(_,i)=>'fauna-'+String(i+1).padStart(2,'0')).concat('owl').sort());
 assert.equal(teacher.me.avatar,'fauna-01');
 assert.deepEqual((await payload(room1,false,self.id)).players,[]);
 assert.equal((await payload(room2,false,self.id)).me,null);
 await db.query("UPDATE public.org_next_players SET team_id=gen_random_uuid(),name='Переподключён' WHERE id=$1",[self.id]);
 assert.equal((await payload(room1,false,self.id)).me.avatar,'fauna-01');
 const next = await insert(room1,'Игрок 51');
 assert.equal((await payload(room1,false,next.id)).me.avatar,'fauna-01','overflow rotates without rejecting the join');
 assert.equal((await insert(room2,'Другая комната')).room_avatar_ordinal,1);
 const checks = (await db.query(`
 SELECT has_function_privilege('anon','public.qwiz_room_avatar_key(integer)','EXECUTE') AS anon_key,
        has_function_privilege('authenticated','public.qwiz_assign_room_avatar()','EXECUTE') AS auth_assign,
        has_function_privilege('authenticated','public.qwiz_team_state(uuid,boolean,uuid)','EXECUTE') AS auth_roster
 `)).rows[0];
 assert.deepEqual(checks,{anon_key:false,auth_assign:false,auth_roster:false});
});
