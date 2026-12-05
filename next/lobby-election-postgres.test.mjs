// Run against an isolated PostgreSQL WASM database:
// PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node --test next/lobby-election-postgres.test.mjs
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
const load=(name)=>readFileSync(new URL('./migrations/'+name,import.meta.url),'utf8');
const dbPackage=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite').catch(error=>{
 if (process.env.PGLITE_MODULE || error.code!=='ERR_MODULE_NOT_FOUND') throw error;
 return null;
});

test('captain election migration against existing lobby/team RPC bodies',{skip:!dbPackage&&'Install optional @electric-sql/pglite'},async()=>{
 const db=new dbPackage.PGlite();
 try {
  const run=(sql,params=[])=>db.query(sql,params);
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.actor',true),'')::uuid $$;
   CREATE FUNCTION public.org_quiz_is_admin_check() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='11111111-1111-1111-1111-111111111111' $$;
   CREATE TABLE public.org_next_rooms (id uuid PRIMARY KEY,owner_id uuid,phase text,team_mode text,setup_issues jsonb);
   CREATE TABLE public.org_next_teams (id uuid DEFAULT gen_random_uuid() PRIMARY KEY,room_id uuid,position integer,name text);
   CREATE TABLE public.org_next_players (id uuid PRIMARY KEY,room_id uuid,team_id uuid,user_id uuid,name text,joined_at timestamptz DEFAULT now());
   CREATE TABLE public.qwiz_player_device_access (room_id uuid,player_id uuid,user_id uuid);
   CREATE TABLE public.org_next_answers (player_id uuid);
   CREATE TABLE public.qwiz_round_boosts (room_id uuid,team_id uuid,choice text,points_awarded numeric,applied_at timestamptz,round_index integer,card_position integer);
   CREATE FUNCTION public.qwiz_new_team_name(uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'Team' $$;
   CREATE FUNCTION public.qwiz_party_control(p_room uuid,p_action text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
   declare r public.org_next_rooms%rowtype;
   begin
    select * into r from public.org_next_rooms where id=p_room for update;
    if r.owner_id is distinct from auth.uid() then raise exception 'Denied';end if;
    if p_action='pause' then return '{}'::jsonb;
    elsif p_action in ('start','next','reveal','finish') then return '{"ok":true}'::jsonb;
    end if; return null;
   end $$;
  `);
  const lobby=load('20261026_unified_lobby_and_captains.sql');
  await db.exec(lobby.slice(0,lobby.indexOf('-- Unified teacher-only history')));
  const admin=load('20261022103746_qwiz_team_setup_3_teacher_controls.sql');
  await db.exec(admin.slice(0,admin.indexOf('create or replace function public.org_next_assign')));
  const start=lobby.indexOf("p.proname='qwiz_team_admin'");
  const patch=lobby.slice(lobby.indexOf(' IF position(',start),lobby.indexOf(' EXECUTE changed;',start)+' EXECUTE changed;'.length);
  assert.ok(patch.length>100);
  await db.exec(`DO $p$ DECLARE src text;changed text; BEGIN
  src:=pg_get_functiondef('public.qwiz_team_admin(uuid,text,jsonb)'::regprocedure);
  ${patch}
  END $p$;`);
  await db.exec(lobby.split('\n').filter(x=>x.startsWith('REVOKE ALL ON FUNCTION public.qwiz_lobby_action') || x.startsWith('GRANT EXECUTE ON FUNCTION public.qwiz_lobby_action')).join('\n'));
  const migration=load('20261205_lobby_captain_election.sql');
  await db.exec(migration);
  await db.exec(migration); // safe retry
  const id=(n)=>`22222222-2222-2222-2222-${String(n).padStart(12,'0')}`;
  const host='11111111-1111-1111-1111-111111111111',room=id(100),legacy=id(101);
  const who=(uid)=>run("select set_config('app.actor',$1,false)",[uid]);
  const action=async(a,input={},r=room)=>(await run('select public.qwiz_lobby_action($1,$2,$3) as v',[r,a,JSON.stringify(input)])).rows[0].v;
  const view=async(p=false,r=room)=>(await run('select public.qwiz_lobby_view($1,$2) as v',[r,p])).rows[0].v;
  const settings=(mode,r=room)=>run("select public.qwiz_team_admin($1,'settings',jsonb_build_object('mode',$2::text,'count',2))",[r,mode]);
  await run("insert into public.org_next_rooms values ($1,$3,'lobby','random',null),($2,$3,'lobby','random',null)",[room,legacy,host]);
  await run('insert into public.qwiz_lobby_config(room_id) values($1)',[room]);
  await who(host);
  assert.equal((await view()).election_supported,true);
  await assert.rejects(settings('election',legacy),/только в новых/);
  await settings('election');
  assert.equal((await view()).mode,'election');
  await assert.rejects(action('confirm'),/хотя бы один участник/);
  const control=()=>run("select public.qwiz_party_control($1,'start')",[room]);
  await assert.rejects(control(),/выборы капитанов/);
  await run(`insert into public.org_next_players(id,room_id,user_id,name)
   select a.id,$1,a.id,a.id::text from unnest($2::uuid[]) as a(id)`,[room,[id(1),id(2),id(3),id(4),id(5)]]);
  assert.equal((await action('confirm')).confirmed,true);
  const teams=(await run('select team_id,array_agg(id ORDER BY id) as members from public.org_next_players where room_id=$1 group by team_id ORDER BY count(*)',[room])).rows;
  assert.deepEqual(teams.map(t=>t.members.length),[2,3]);
  await action('confirm');
  for(const t of teams) {
   await who(t.members[0]);
   const own=await view();
   assert.equal(own.can_vote,true);
   assert.deepEqual(own.candidates.map(x=>x.id).sort(),t.members);
   assert.equal((await view(true)).can_vote,false);
   assert.deepEqual((await view(true)).candidates,[]);
   const other=teams.find(x=>x!==t).members[0];
   await assert.rejects(action('elect',{player_id:other}),/своей команды/);
   await action('elect',{player_id:t.members[0]});
   assert.equal((await view()).my_vote,t.members[0]);
  }
  await who(id(6));assert.equal(await view(),null);
  await assert.rejects(action('elect',{player_id:id(1)}),/не участник/);
  await who(host);
  assert.equal((await view()).captain_count,0);
  await assert.rejects(control(),/выборы капитанов/);
  await action('restart_election');
  await db.exec('SET ROLE authenticated');
  await assert.rejects(run('select * from public.qwiz_captain_ballots'),/permission denied/);
  await assert.rejects(run('select public.qwiz_election_start($1)',[room]),/permission denied/);
  await db.exec('RESET ROLE');
  for(const t of teams) {
   await who(t.members[0]);assert.equal((await view()).my_vote,null);
   await action('elect',{player_id:t.members[0]});
   await who(t.members[1]);
   await action('elect',{player_id:t.members[1]}); // split
   assert.equal((await view()).can_vote,true);
   await action('elect',{player_id:t.members[0]}); // strict majority
   assert.equal((await view()).can_vote,false);
  }
  await who(host);
  assert.equal((await view()).captains_ready,true);
  assert.equal((await view()).captain_count,2);
  await control();
  await action('restart_election');assert.equal((await view()).captain_count,2);

  const solo=id(102);
  await run("insert into public.org_next_rooms values($1,$2,'lobby','random',null)",[solo,host]);
  await run('insert into public.qwiz_lobby_config(room_id) values($1)',[solo]);
  await settings('election',solo);
  await settings('random',solo);
  assert.equal((await view(false,solo)).mode,'random');
  await settings('election',solo);
  await run(`insert into public.org_next_players(id,room_id,user_id,name)
   select a.id,$1,a.id,a.id::text from unnest($2::uuid[]) as a(id)`,[solo,[id(10),id(11)]]);
  const soloView=await action('confirm',{},solo);
  assert.equal(soloView.captains_ready,true);
  assert.equal(soloView.captain_count,2);
 } finally {await db.close();}
});
