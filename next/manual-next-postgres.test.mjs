import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=name=>readFileSync(new URL('./migrations/'+name,import.meta.url),'utf8');
const pg=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite').catch(error=>{
 if(process.env.PGLITE_MODULE||error.code!=='ERR_MODULE_NOT_FOUND')throw error;
 return null;
});
const compiled=read('20261028_secret_code_integration.sql');
const migration=read('20261206_manual_next_bypasses_bonus_wait.sql');
const definition=name=>{
 const start=compiled.indexOf('CREATE OR REPLACE FUNCTION public.'+name+'(');
 const open=compiled.indexOf('$function$',start);
 const close=compiled.indexOf('$function$',open+'$function$'.length);
 const end=compiled.indexOf(';',close);
 assert.ok(start>=0&&open>start&&close>open&&end>close,name);
 return compiled.slice(start,end+1);
};
test('manual and automatic Next advance exactly once, keep display timers, and wait only for unfinished actions',{skip:!pg&&'PGlite not installed'},async()=>{
 const db=new pg.PGlite();
 try{
  const owner='11111111-1111-4111-8111-111111111111',other='11111111-1111-4111-8111-111111111112';
  const room='22222222-2222-4222-8222-222222222222';
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('app.actor',true),'')::uuid$$;
   CREATE FUNCTION public.org_quiz_is_admin_check() RETURNS bool LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NOT NULL$$;
   CREATE TABLE public.org_next_quizzes(id uuid PRIMARY KEY,questions jsonb);
   CREATE TABLE public.org_next_rooms(id uuid PRIMARY KEY,owner_id uuid,quiz_id uuid,code text,phase text,team_mode text,question_index int,ends_at timestamptz);
   CREATE TABLE public.qwiz_room_pauses(room_id uuid PRIMARY KEY,remaining_ms bigint);
   CREATE TABLE public.qwiz_room_activity(room_id uuid PRIMARY KEY,card_position int,title text,kind text,settings jsonb,entered_at timestamptz DEFAULT now());
   CREATE TABLE public.qwiz_room_builds(room_id uuid PRIMARY KEY,timeline jsonb);
   CREATE TABLE public.qwiz_lobby_config(room_id uuid,confirmed_at timestamptz);
   CREATE TABLE public.qwiz_lobby_captains(room_id uuid);
   CREATE TABLE public.org_next_teams(room_id uuid,id uuid);
   CREATE TABLE public.org_next_players(id uuid PRIMARY KEY,room_id uuid,team_id uuid,user_id uuid,joined_at timestamptz DEFAULT now());
   CREATE TABLE public.org_next_answers(room_id uuid,question_index int,player_id uuid);
   CREATE TABLE public.qwiz_arcade_runs(room_id uuid,card_position int,winner_team uuid,mode text,started_at timestamptz,awarded_at timestamptz);
   CREATE TABLE public.qwiz_bonus_ballots(room_id uuid,card_position int,team_id uuid,player_id uuid,vote_phase text,choice text,voted_at timestamptz DEFAULT clock_timestamp(),
    PRIMARY KEY(room_id,card_position,player_id,vote_phase));
   CREATE TABLE public.qwiz_player_device_access(room_id uuid,player_id uuid,user_id uuid);
   CREATE TABLE public.qwiz_geo_runs(room_id uuid,card_position int,player_id uuid,current_index int,tasks jsonb,updated_at timestamptz);
   CREATE TABLE public.qwiz_geo_control_steps(room_id uuid PRIMARY KEY,step int);
   CREATE TABLE public.qa_tally(action text);
   CREATE FUNCTION public.qwiz_arcade_finalize(uuid,int) RETURNS void LANGUAGE sql AS $$INSERT INTO public.qa_tally VALUES('finalize')$$;
   CREATE FUNCTION public.qwiz_boost_lock(uuid) RETURNS void LANGUAGE sql AS $$INSERT INTO public.qa_tally VALUES('tally')$$;
   CREATE FUNCTION public.qwiz_bonus_eligible(uuid,int) RETURNS bool LANGUAGE sql AS $$
    SELECT EXISTS (SELECT 1 FROM public.qwiz_arcade_runs WHERE room_id=$1 AND card_position=$2 AND awarded_at IS NOT NULL AND winner_team IS NOT NULL)$$;
   CREATE FUNCTION public.qwiz_bonus_window(uuid,int) RETURNS int LANGUAGE sql AS $$SELECT 90$$;
   CREATE FUNCTION public.qwiz_geo_total_seconds(jsonb) RETURNS int LANGUAGE sql AS $$SELECT 30$$;
   CREATE FUNCTION public.qwiz_arcade_duration(jsonb,text) RETURNS int LANGUAGE sql AS $$ SELECT 110 $$;
   CREATE FUNCTION public.qwiz_party_paused(uuid) RETURNS bool LANGUAGE sql AS $$SELECT EXISTS(SELECT 1 FROM public.qwiz_room_pauses WHERE room_id=$1)$$;
   CREATE FUNCTION public.qwiz_answer_eligible(uuid,uuid,int) RETURNS bool LANGUAGE sql AS $$ SELECT true $$;
   CREATE FUNCTION public.qwiz_arcade_rank(uuid,int) RETURNS TABLE(team_id uuid,name text,place int) LANGUAGE sql AS $$SELECT NULL::uuid,NULL::text,NULL::int WHERE false$$;
   CREATE FUNCTION public.qwiz_party_state(text) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
  `);
  await db.exec(definition('qwiz_advance_room'));
  await db.exec(read('20261022_question_stage.sql').match(/CREATE OR REPLACE FUNCTION public\.org_next_advance\([\s\S]+?end \$function\$;/)[0]);
  await db.exec(definition('qwiz_party_control'));
  await db.exec(definition('qwiz_tick'));
  await db.exec(definition('qwiz_boost_view'));
  const twoStep=read('20261025_two_step_bonus_vote.sql');
  await db.exec(twoStep.slice(twoStep.indexOf('CREATE OR REPLACE FUNCTION public.qwiz_bonus_strategy'),twoStep.indexOf('CREATE OR REPLACE FUNCTION public.qwiz_boost_view')));
  await db.exec(read('20261027_team_vote_bonus_and_personal_memory.sql').match(/CREATE OR REPLACE FUNCTION public\.qwiz_vote_boost\([\s\S]+?end \$function\$\s*;/i)[0]);
  await db.exec(read('20261029_early_advance_when_all_finished.sql'));
  await db.exec(read('20261029_early_advance_eligibility_optimized.sql'));
  await db.exec(read('20261030_keep_audience_bonus_vote_screen.sql'));
  const checked=read('20261025_atomic_moderator_control_revision.sql');
  await db.exec(checked.slice(checked.indexOf('CREATE OR REPLACE FUNCTION public.qwiz_control_revision'),checked.indexOf('-- Append the revision')));
  await db.exec(checked.slice(checked.indexOf('CREATE OR REPLACE FUNCTION public.qwiz_party_control_checked')));
  await db.exec(read('20261027_geo_host_revision_not_player_progress.sql').match(/CREATE OR REPLACE FUNCTION public\.qwiz_control_revision\([\s\S]+?\$function\$[\s]*;/)[0]);
  const query=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const call=async(rev)=> (await query("SELECT public.qwiz_party_control_checked($1,'next',$2) AS v",[room,rev])).at(0).v;
  const revision=async()=> (await query("SELECT public.qwiz_control_revision($1) AS v",[room])).at(0).v;
  const phase=async()=> (await query("SELECT phase FROM public.org_next_rooms WHERE id=$1",[room])).at(0).phase;
  const kind=async()=> (await query("SELECT kind FROM public.qwiz_room_activity WHERE room_id=$1",[room])).at(0)?.kind;
  await query("SELECT set_config('app.actor',$1,false)",[owner]);
  await query("INSERT INTO public.org_next_quizzes VALUES($1,'[{\"duration\":20,\"round_index\":1}]')",[room]);
  await query("INSERT INTO public.org_next_rooms VALUES($1,$2,$1,'AABB1234','intermission','random',-1,NULL)",[room,owner]);
  await query("INSERT INTO public.qwiz_room_builds VALUES($1,'[{\"type\":\"bonus\",\"settings\":{\"arcade_mode\":\"captain\",\"stats_seconds\":7}},{\"type\":\"round\",\"first_question\":0}]')",[room]);
  await query("INSERT INTO public.qwiz_room_activity VALUES($1,0,'Captain memory','bonus','{\"arcade_mode\":\"captain\"}',now())",[room]);
  const boss='33333333-3333-4333-8333-333333333333';
  await query("INSERT INTO public.qwiz_arcade_runs VALUES($1,0,$2,'captain',now()-interval '10 seconds',now()-interval '2 seconds')",[room,boss]);
  await query("INSERT INTO public.org_next_players(id,room_id,team_id,user_id) VALUES($1,$2,$3,$1),($4,$2,$3,$4)",[owner,room,boss,other]);
  const vote=async(choice)=>(await query("SELECT public.qwiz_vote_boost($1,$2) AS v",[room,choice]))[0].v;
  const view=async()=> (await query("SELECT public.qwiz_boost_view('AABB1234') AS v"))[0].v;
  const tick=async()=> (await query("SELECT public.qwiz_tick('AABB1234') AS v"))[0].v;
  const act=actor=>query("SELECT set_config('app.actor',$1,false)",[actor]);
  assert.equal((await vote('support')).stage,'strategy');
  assert.equal((await view()).stage,'strategy');
  await act(other);
  assert.equal((await vote('support')).stage,'strategy');
  assert.equal((await view()).stage,'strategy'); // old timer gates even with both votes
  await act(owner);
  const before=await revision();
  assert.equal((await call(before)).bonus_voting,true);
  assert.equal(await revision(),before);
  assert.equal(await kind(),'bonus');
  await db.exec(migration);
  await db.exec(migration);
  await query("SELECT set_config('app.actor',$1,false)",[other]);
  await assert.rejects(call(before),/Комната не найдена/);
  await query("SELECT set_config('app.actor',$1,false)",[owner]);
  assert.equal((await view()).stage,'option');
  assert.equal(await tick(),false); // two strategic votes are not two option votes
  assert.equal((await vote('headstart')).stage,'option');
  assert.equal(await tick(),false);
  await act(other);
  assert.equal((await vote('headstart')).stage,'option');
  assert.equal(await tick(),true);
  assert.equal(await kind(),'round_stats');
  assert.equal(await tick(),false); // preserve the display timer
  await query("UPDATE public.qwiz_room_activity SET kind='bonus',title='Captain memory',settings='{\"arcade_mode\":\"captain\"}',entered_at=clock_timestamp() WHERE room_id=$1",[room]);
  await query("DELETE FROM public.qwiz_bonus_ballots WHERE room_id=$1",[room]);
  await act(owner);
  const manual=await revision();
  await db.exec('TRUNCATE public.qa_tally');
  assert.equal((await call(manual)).phase,'intermission');
  assert.equal(await kind(),'round_stats');
  assert.deepEqual((await query('SELECT action FROM public.qa_tally ORDER BY action')).map(x=>x.action),['finalize','tally']);
  await assert.rejects(call(manual),/Состояние игры изменилось/);
  assert.equal((await call(await revision())).phase,'countdown');
  await query("INSERT INTO public.qwiz_room_pauses VALUES($1,4000)",[room]);
  assert.equal((await call(await revision())).phase,'question');
  assert.deepEqual(await query('SELECT * FROM public.qwiz_room_pauses'),[]);
  assert.equal(await tick(),false); // waiting on both answers
  await query("INSERT INTO public.org_next_answers VALUES($1,0,$2)",[room,owner]);
  assert.equal(await tick(),false);
  await query("INSERT INTO public.org_next_answers VALUES($1,0,$2)",[room,other]);
  assert.equal(await tick(),true);
  assert.equal(await phase(),'result');
  assert.equal(await tick(),false); // show the answer without shortening it
  assert.equal((await call(await revision())).phase,'intermission');
  assert.equal(await kind(),'round_stats');
  await query("DELETE FROM public.qwiz_room_activity WHERE room_id=$1",[room]);
  await query("UPDATE public.org_next_rooms SET phase='intermission' WHERE id=$1",[room]);
  await query("INSERT INTO public.qwiz_room_activity VALUES($1,0,'Map','round','{\"arcade_mode\":\"russia_map\"}',now())",[room]);
  await query("INSERT INTO public.qwiz_geo_runs(room_id,card_position,current_index,tasks,updated_at) VALUES($1,0,0,'[{},{}]',now())",[room]);
  assert.equal(await tick(),false); // one map task is not the whole round
  await query("UPDATE public.qwiz_room_activity SET kind='card_intro',settings='{\"lead_seconds\":5}' WHERE room_id=$1",[room]);
  assert.equal(await tick(),false); // instructions keep their full on-screen time
  await query("UPDATE public.qwiz_room_activity SET kind='round',settings='{\"arcade_mode\":\"russia_map\"}' WHERE room_id=$1",[room]);
  const geo=await revision();
  assert.equal((await call(geo)).geo_advanced,true);
  assert.equal((await query("SELECT current_index FROM public.qwiz_geo_runs"))[0].current_index,1);
  await assert.rejects(call(geo),/Состояние игры изменилось/);
 }finally{await db.close()}
});

test('Blitz enters captain selection only after all eligible ballots, preserving reading and timeouts',{skip:!pg&&'PGlite not installed'},async()=>{
 const db=new pg.PGlite();
 try{
  const [room,team,first,second,late]=[1,2,3,4,5].map(n=>'33333333-3333-4333-8333-00000000000'+n);
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('app.actor',true),'')::uuid$$;
   CREATE TABLE public.org_next_rooms(id uuid PRIMARY KEY,phase text);
   CREATE TABLE public.org_next_teams(id uuid PRIMARY KEY,room_id uuid,name text,position int);
   CREATE TABLE public.org_next_players(id uuid PRIMARY KEY,room_id uuid,team_id uuid,user_id uuid,joined_at timestamptz);
   CREATE TABLE public.qwiz_room_activity(room_id uuid,card_position int,settings jsonb);
   CREATE TABLE public.qwiz_player_device_access(room_id uuid,player_id uuid,user_id uuid);
   CREATE TABLE public.qwiz_lobby_captains(room_id uuid,team_id uuid,player_id uuid);
   CREATE TABLE public.qwiz_arcade_runs(room_id uuid,card_position int,mode text,question_id uuid,awarded_at timestamptz,started_at timestamptz);
   CREATE FUNCTION public.qwiz_party_paused(uuid) RETURNS bool LANGUAGE sql AS $$SELECT false$$;
   CREATE FUNCTION public.qwiz_arcade_duration(jsonb,text) RETURNS int LANGUAGE sql AS $$SELECT 60$$;
   CREATE FUNCTION public.qwiz_arcade_ensure(uuid) RETURNS public.qwiz_arcade_runs LANGUAGE sql AS $$SELECT * FROM public.qwiz_arcade_runs r WHERE r.room_id=$1$$;
  `);
  await db.exec(read('20261027_blitz_consensus_core.sql'));
  await db.exec(read('20261027_fix_consensus_vote_alias_collision.sql'));
  const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const state=async()=> (await q('SELECT public.qwiz_consensus_state($1,0) AS v',[room]))[0].v;
  const act=who=>q("SELECT set_config('app.actor',$1,false)",[who]);
  const vote=async(which)=>(await q('SELECT public.qwiz_consensus_vote($1,1,$2) AS v',[room,which]))[0].v;
  await q("INSERT INTO public.org_next_rooms VALUES($1,'intermission')",[room]);
  await q("INSERT INTO public.org_next_teams VALUES($1,$2,'Team',1)",[team,room]);
  await q("INSERT INTO public.org_next_players VALUES($1,$2,$3,$1,now()-interval '10 seconds'),($4,$2,$3,$4,now()-interval '8 seconds'),($5,$2,$3,$5,now()+interval '10 seconds')",[first,room,team,second,late]);
  await q("INSERT INTO public.qwiz_room_activity VALUES($1,0,'{\"arcade_mode\":\"blitz\"}')",[room]);
  await q("INSERT INTO public.qwiz_arcade_runs VALUES($1,0,'blitz',$1,NULL,now())",[room]);
  await act(first);
  const migration=read('20261206_blitz_vote_early_cutoff.sql');
  assert.equal((await state()).stage,'reading');
  await db.exec(migration);
  await db.exec(migration);
  assert.equal((await state()).stage,'reading');
  await assert.rejects(vote('vote'),/ещё не наступило/);
  await q("UPDATE public.qwiz_arcade_runs SET started_at=clock_timestamp()-interval '5 seconds'");
  assert.equal((await state()).stage,'voting');
  assert.equal((await vote('vote')).phase,'vote');
  assert.equal((await state()).stage,'voting');
  await assert.rejects(vote('final'),/ещё не открыт/);
  await act(second);
  assert.equal((await vote('vote')).phase,'vote');
  assert.equal((await state()).stage,'captain');
  await assert.rejects(vote('final'),/выбирает капитан/);
  await act(first);
  assert.equal((await vote('final')).phase,'final');
  assert.equal((await q('SELECT count(*)::int FROM public.qwiz_consensus_decisions'))[0].count,1);
  await q("UPDATE public.qwiz_arcade_runs SET started_at=clock_timestamp()-interval '61 seconds'");
  assert.equal((await state()).stage,'completed');
 }finally{await db.close()}
});
