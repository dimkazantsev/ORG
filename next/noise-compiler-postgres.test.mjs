import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const load=name=>readFile(new URL('./migrations/'+name,import.meta.url),'utf8');
test('Real build compiler accepts saved «Шум и гам» cards in both modes without accepting unknown modes',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`
 CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000001'::uuid $$;
 CREATE FUNCTION public.org_quiz_is_admin_check() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE FUNCTION public.qwiz_build_task_usage(uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
 CREATE FUNCTION public.qwiz_effective_card_settings(text,jsonb,jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT $2 $$;
 CREATE TABLE public.qwiz_builds(id uuid,owner_id uuid,common_settings jsonb,title text);
 CREATE TABLE public.qwiz_build_cards(build_id uuid,card_type text,position int,settings jsonb,title text,icon text,topic_id uuid);
 CREATE TABLE public.qwiz_bank(id uuid,kind text,prompt text,options jsonb,solution jsonb,explanation text);
 CREATE TABLE public.qwiz_topics(id uuid,name text);
 INSERT INTO public.qwiz_builds VALUES ('00000000-0000-0000-0000-000000000002',auth.uid(),'{}','Проверка');
 INSERT INTO public.qwiz_build_cards VALUES ('00000000-0000-0000-0000-000000000002','bonus',1,
  '{"arcade_mode":"noise","noise_mode":"hall"}','Шум и гам','arcade_noise',NULL);
 `);
 const compiler=(await load('20261209_round_topic_covers.sql')).split('CREATE OR REPLACE FUNCTION public.qwiz_card_intro_title')[0];
 // The preceding release already allowed a questionless noise build.
 await db.exec(compiler.replace("IN ('blitz','captain','tug','sequence_memory','russia_map')",
  "IN ('blitz','captain','tug','sequence_memory','russia_map','noise')"));
 const compile=async()=>(await db.query("SELECT public.qwiz_compile_build('00000000-0000-0000-0000-000000000002') v")).rows[0].v;
 await assert.rejects(compile(),/Укажите механику мини-игры/);
 const fix=await load('20261210_noise_compiler_acceptance.sql');
 await db.exec(fix);
 for(const mode of ['hall','devices']){
  await db.query("UPDATE public.qwiz_build_cards SET settings=jsonb_build_object('arcade_mode','noise','noise_mode',$1::text)",[mode]);
  const b=await compile();
  assert.deepEqual(b.issues,[]);
  assert.equal(b.questions.length,0);
  assert.equal(b.timeline[0].settings.noise_mode,mode);
 }
 await db.exec(fix);
 await db.exec("UPDATE public.qwiz_build_cards SET settings=jsonb_build_object('arcade_mode','unknown')");
 await assert.rejects(compile(),/Укажите механику мини-игры/);
});
