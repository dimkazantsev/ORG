import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const load=name=>readFileSync(new URL('./migrations/'+name,import.meta.url),'utf8');
const pg=await import('@electric-sql/pglite').catch(error=>{
 if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;
 return null;
});
test('Secret Code preserves the full reading window, server privacy and answer interval',{skip:!pg},async()=>{
 const db=new pg.PGlite();
 const v=async sql=>(await db.query(sql)).rows[0].v;
 try{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000003'::uuid $$;
   CREATE FUNCTION public.qwiz_party_paused(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
   CREATE TABLE public.org_next_rooms(id uuid PRIMARY KEY, code text, phase text);
   CREATE TABLE public.org_next_teams(id uuid PRIMARY KEY);
   CREATE TABLE public.org_next_players(id uuid PRIMARY KEY,room_id uuid,user_id uuid,team_id uuid);
   CREATE TABLE public.qwiz_player_device_access(room_id uuid,player_id uuid,user_id uuid);
   CREATE TABLE public.qwiz_room_activity(room_id uuid,card_position integer,settings jsonb);
   CREATE TABLE public.qwiz_arcade_runs(room_id uuid,card_position integer,started_at timestamptz,awarded_at timestamptz);
  `);
  const body=load('20261028_secret_code_integration.sql').split('-- qwiz_arcade_duration\n')[1].split('-- qwiz_arcade_rank')[0];
  await db.exec(body);await db.exec(load('20261028_secret_code_engine.sql'));
  await db.exec(load('20261029_secret_code_ambiguous_n.sql'));
  const migration=load('20261205_secret_code_instruction_window.sql');
  await db.exec(migration);await db.exec(migration);
  assert.equal(await v("select public.qwiz_arcade_duration('{}','sequence_memory') as v"),54);
  assert.equal(await v("select public.qwiz_arcade_duration('{ \"arcade_seconds\": 35 }','sequence_memory') as v"),44);
  assert.equal(await v("select public.qwiz_arcade_duration('{}','captain') as v"),100);
  const room='00000000-0000-0000-0000-000000000001',team='00000000-0000-0000-0000-000000000002',user='00000000-0000-0000-0000-000000000003';
  await db.exec(`
   INSERT INTO public.org_next_rooms VALUES('${room}','AABBCCDD','intermission');
   INSERT INTO public.org_next_teams VALUES('${team}');
   INSERT INTO public.org_next_players VALUES('${user}','${room}','${user}','${team}');
   INSERT INTO public.qwiz_room_activity VALUES('${room}',1,'{"arcade_mode":"sequence_memory","secret_challenge":1}');
   INSERT INTO public.qwiz_arcade_runs VALUES('${room}',1,now(),null);
   INSERT INTO public.qwiz_secret_code_sessions VALUES('${room}',1,1,'["red","blue","green","yellow"]','["red","blue","green","yellow"]');
  `);
  const at=ms=>db.exec(`UPDATE public.qwiz_arcade_runs SET started_at=clock_timestamp()-make_interval(secs=>${ms/1000});`);
  const state=()=>v("select public.qwiz_secret_code_state('AABBCCDD') as v");
  const submit=()=>v(`select public.qwiz_secret_code_submit('${room}','["red","blue","green","yellow"]') as v`);
  await at(9350);
  let s=await state();assert.equal(s.phase,'ready');assert.equal(s.ready_ms,10000);assert.equal(s.symbol,null);assert.equal(s.solution,null);
  await at(10100);
  s=await state();assert.equal(s.phase,'show');assert.equal(s.index,1);assert.equal(s.symbol,'red');assert.equal(s.solution,null);
  await assert.rejects(submit(),/Дождитесь завершения показа/);
  await at(14600);
  s=await state();assert.equal(s.phase,'answer');assert.equal(s.solution,null);
  assert.equal((await submit()).ok,true);
  await at(54600);
  s=await state();assert.equal(s.phase,'result');assert.equal(s.my_points,10);assert.equal(s.solution.length,4);
 }finally{await db.close();}
});
