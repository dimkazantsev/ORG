import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('./migrations/20261205_cinema_starter_topic.sql',import.meta.url),'utf8');
const pg=await import('@electric-sql/pglite').catch(e=>{if(e.code!=='ERR_MODULE_NOT_FOUND')throw e;return null});
test('Cinema seed is idempotent, owner scoped and backed by local assets',{skip:!pg},async()=>{
 const db=new pg.PGlite();
 try{
  await db.exec(`
   CREATE TABLE public.qwiz_topics(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL,name text,category text);
   CREATE TABLE public.qwiz_bank(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL,topic_id uuid NOT NULL REFERENCES public.qwiz_topics,
    kind text,prompt text,options jsonb,solution jsonb,difficulty smallint,explanation text,tags text[]);
   INSERT INTO public.qwiz_topics(owner_id,name) VALUES
    ('00000000-0000-0000-0000-000000000001','Флаги мира'),
    ('00000000-0000-0000-0000-000000000001','География России'),
    ('00000000-0000-0000-0000-000000000002','Стоп-кадр: кино и мультфильмы');
  `);
  await db.exec(migration);await db.exec(migration);
  const {rows}=await db.query(`SELECT b.kind,b.options,b.solution,b.owner_id,t.name FROM public.qwiz_bank b JOIN public.qwiz_topics t ON t.id=b.topic_id`);
  assert.equal(rows.length,6);
  assert.equal(rows.filter(r=>r.kind==='video').length,2);
  assert.equal(rows.filter(r=>r.solution.illustration_url).length,2);
  for(const r of rows){
   assert.equal(r.owner_id,'00000000-0000-0000-0000-000000000001');
   assert.equal(r.name,'Стоп-кадр: кино и мультфильмы');
   assert.equal(new Set(r.options).size,4);
   assert.ok(r.options[r.solution.correct]);
   assert.match(r.solution.source_urls[0],/^https:\/\//);
   const media=r.solution.media_url||r.solution.illustration_url;
   if(media){
    const asset=readFileSync(new URL('./media/cinema/'+media.split('/').at(-1),import.meta.url));
    assert.ok(asset.length<180000);
    assert.ok(r.kind==='video'?asset.subarray(0,4).toString('hex')==='1a45dfa3':asset[0]===255&&asset[1]===216);
   }
  }
 }finally{await db.close()}
});
