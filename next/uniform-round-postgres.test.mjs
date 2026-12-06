import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const path=process.env.QWIZ_PGLITE_IMPORT;
const read=name=>readFileSync(new URL('./migrations/'+name,import.meta.url),'utf8');
const compiler=read('20261028_secret_code_integration.sql').split('-- qwiz_compile_build')[1].split('-- qwiz_advance_room')[0];
const cinema=read('20261206_cinema_rutube.sql');
const patch=read('20261206_uniform_round_sampling.sql');
const owner='00000000-0000-0000-0000-000000000001';
const outsider='00000000-0000-0000-0000-000000000002';
const uuid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const args=(t,m='',c=5)=>[uuid(t),JSON.stringify(m?m.split(','):[]),'',c];
test('Production compiler keeps all eligible questions equally likely and preview shares that pool', {skip:!path}, async()=>{
 const {PGlite}=await import(path), db=new PGlite();
 try{
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid$$;
 create function public.org_quiz_is_admin_check() returns boolean language sql stable as $$select (select auth.uid())='${owner}'$$;
 create table public.qwiz_topics(id uuid,owner_id uuid,name text);
 create table public.qwiz_bank(id uuid primary key,owner_id uuid,topic_id uuid,kind text,prompt text,options jsonb,
   solution jsonb,explanation text,difficulty int,tags text[],created_at timestamptz default now());
 create table public.qwiz_builds(id uuid,owner_id uuid,title text);
 create table public.qwiz_build_cards(build_id uuid,topic_id uuid,position int,card_type text,title text,icon text,settings jsonb);
 create function public.qwiz_flags_question_valid(text,jsonb,jsonb) returns boolean language sql immutable as $$select coalesce($3->>'valid','true')='true'$$;
 create function public.qwiz_shuffle_question_options(jsonb,jsonb) returns jsonb language sql as $$select jsonb_build_object('options',$1,'solution',$2)$$;
 create function public.qwiz_launch_build(p_build uuid,p_title text,p_teams int) returns jsonb language plpgsql as $$
 begin return public.qwiz_compile_build(p_build,p_title,false);end $$;
 create function public.qwiz_studio(p_action text,p_input jsonb) returns int language plpgsql as $$
 declare v_user uuid;
 begin perform 1 from public.qwiz_bank q where q.owner_id=v_user;
 perform 1 from public.qwiz_bank q where q.owner_id=v_user;
 return 1;end $$;
 `);
 await db.exec(compiler);
 await db.exec(cinema.slice(cinema.indexOf('DO $release$'),cinema.indexOf('DO $seed$')));
 await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
 for(const [id,name] of [[10,'Обычная тема'],[11,'Флаги мира'],[12,'География России'],[13,'Кино и мультфильмы'],[14,'Картины русских художников'],[15,'Тема с одним вопросом']]){
  await db.query('insert into public.qwiz_topics values($1,$2,$3)',[uuid(id),owner,name]);
 }
 const insert=async(id,t,kind,prompt,solution={},tags=[],who=owner)=>db.query(
 'insert into public.qwiz_bank(id,topic_id,owner_id,kind,prompt,options,solution,explanation,difficulty,tags) values($1,$2,$3,$4,$5,\'["A","B","C","D"]\',$6,\'ANSWER EXPLANATION\',2,$7)',
 [uuid(id),uuid(t),who,kind,prompt,JSON.stringify({correct:0,...solution}),tags]);
 for(let i=0;i<6;i++) await insert(100+i,10,'single','Q'+i);
 await insert(110,10,'invalid','invalid');
 await insert(111,10,'single','another tenant',{},[],outsider);
 await insert(201,11,'flag','Published Small',{flag_mode:'country'},['fw:published']);
 for(let i=0;i<8;i++)await insert(210+i,11,'flag','Published Large '+i,{flag_mode:'picker'},['fw:published']);
 await insert(202,11,'flag','Draft',{flag_mode:'country'});
 await insert(203,11,'flag','Invalid',{flag_mode:'country',valid:false},['fw:published']);
 await insert(204,11,'flag','Different mode',{flag_mode:'colors'},['fw:published']);
 await insert(301,12,'single','Capital',{geo_mode:'capital'});
 await insert(302,12,'single','District',{geo_mode:'district'});
 await insert(401,13,'single','Still',{cinema_media:'frame'});
 await insert(402,13,'single','Legacy still',{illustration_url:'https://sample.test/media/cinema/frame-01.jpg'});
 await insert(403,13,'video','Clip',{media_url:'https://rutube.ru/play/embed/'+'a'.repeat(32)+'?t=9'});
 await insert(404,13,'video','Non-RUTUBE',{media_url:'https://youtube.com/example'});
 await insert(501,14,'image','New painting');
 await insert(601,15,'single','Only eligible');
 await db.query('insert into public.qwiz_builds values($1,$2,$3)',[uuid(90),owner,'Mixed']);
 for(const [i,t,settings] of [[0,10,{count:2,order:'sequential',offset:20}],[1,15,{count:2,order:'reverse',offset:999}],[2,15,{count:1}],[3,11,{count:10,flag_modes:['country','picker','country']}],[4,12,{count:4,geo_modes:['capital']}],[5,13,{count:4,cinema_mode:'clips'}],[6,14,{count:5}]]){
  await db.query('insert into public.qwiz_build_cards values($1,$2,$3,\'round\',$4,\'icon\',$5)',[uuid(90),uuid(t),i,'R'+i,JSON.stringify(settings)]);
 }
 const old=(await db.query('select public.qwiz_compile_build($1,null,true) result',[uuid(90)])).rows[0].result;
 assert.ok(old.issues.length>0,'Old offsets and global exclusion break existing draws');
 await db.exec(patch);await db.exec(patch);
 const draw=(await db.query('select public.qwiz_launch_build($1,null,4) result',[uuid(90)])).rows[0].result;
 const rounds=i=>draw.questions.filter(x=>x.round_index===i).map(q=>q.prompt);
 assert.equal(rounds(0).length,2);
 assert.equal(new Set(rounds(0)).size,2);
 assert.deepEqual(rounds(1),['Only eligible']);assert.deepEqual(rounds(2),['Only eligible']);
 assert.equal(rounds(3).length,9);
 assert.ok(rounds(3).every(q=>q.startsWith('Published ')));
 assert.deepEqual(rounds(4),['Capital']);assert.deepEqual(rounds(5),['Clip']);assert.deepEqual(rounds(6),['New painting']);
 const preview=async(input)=>{
  const q=(await db.query('select public.qwiz_preview_round_sample($1,$2,$3,$4) result',input)).rows[0].result.items;
  assert.ok(q.every(x=>!('owner_id' in x)&&!('ordinality' in x)));
  return q.map(x=>x.prompt).sort();
 };
 assert.deepEqual(await preview(args(11,'country,picker',15)),rounds(3).sort());
 assert.deepEqual(await preview(args(12,'district')),['District']);
 assert.deepEqual(await preview([uuid(13),'[]','frames',10]),['Legacy still','Still']);
 assert.deepEqual(await preview([uuid(13),'[]','clips',10]),['Clip']);
 await insert(190,10,'single','Added after release');
 assert.ok((await preview(args(10,'',20))).includes('Added after release'));
 await db.exec(`select set_config('request.jwt.claim.sub','${outsider}',false)`);
 await assert.rejects(preview(args(10)),/Недостаточно прав/);
 assert.equal((await db.query(`select has_function_privilege('anon','public.qwiz_preview_round_sample(uuid,jsonb,text,integer)','EXECUTE') as a, has_function_privilege('authenticated','public.qwiz_round_sample(uuid,uuid,jsonb,text,integer)','EXECUTE') as b`)).rows[0].a,false);
 assert.equal((await db.query(`select has_function_privilege('authenticated','public.qwiz_uniform_question_ids(uuid[],integer)','EXECUTE') as b`)).rows[0].b,false);

 // Test actual 2-of-6 combinations, inclusion and positional symmetry, with deterministic PRNG seed.
 await db.exec('select setseed(0.341)');
 const {rows}=await db.query(`WITH draws AS MATERIALIZED (
  SELECT public.qwiz_uniform_question_ids(array[$1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid],2) s
  FROM generate_series(1,30000))
  SELECT s[1] as first_id,s[2] as second_id,count(*)::int n FROM draws GROUP BY s[1],s[2]`,[1,2,3,4,5,6].map(uuid));
 assert.equal(rows.length,30,'All ordered 2-samples occur');
 const sets=new Map(), first=new Map(), inclusions=new Map();
 for(const r of rows){
  assert.notEqual(r.first_id,r.second_id);
  assert.ok(Math.abs(r.n-1000)<155);
  const key=[r.first_id,r.second_id].sort().join(',');
  sets.set(key,(sets.get(key)||0)+r.n);
  first.set(r.first_id,(first.get(r.first_id)||0)+r.n);
  for(const id of [r.first_id,r.second_id])inclusions.set(id,(inclusions.get(id)||0)+r.n);
 }
 assert.equal(sets.size,15);for(const n of sets.values())assert.ok(Math.abs(n-2000)<225);
 for(const n of first.values())assert.ok(Math.abs(n-5000)<270);
 for(const n of inclusions.values())assert.ok(Math.abs(n-10000)<325);
 }finally{await db.close()}
});
