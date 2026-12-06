import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const read=f=>readFileSync(new URL(f,import.meta.url),'utf8');
const parts=readdirSync(new URL('./migrations/data/',import.meta.url)).filter(x=>/^politics-\d\d\.json$/.test(x)).sort();
const cards=parts.flatMap(f=>JSON.parse(read('./migrations/data/'+f)));
const scaffold=read('./migrations/20261207_politics_bank.sql');
const makeSql=rows=>scaffold.replace('__QWIZ_POLITICS_DATA__',()=>JSON.stringify(rows));
const excluded=/(?:^|[^а-яёa-z0-9])(?:сво|лнр|днр|крым[а-яё]*|севастопол[а-яё]*|украин[а-яё]*|запорож[а-яё]*|херсон[а-яё]*|мобилизац[а-яё]*|санкци[а-яё]*|боев[а-яё]*|вооруж[а-яё]*|войн[а-яё]*|военн[а-яё]*|оборон[а-яё]*|экстремиз[а-яё]*|террори[а-яё]*|фсб|нато)(?![а-яё])/iu;
test('Politics bank has exactly 300 distinctive neutral statements with cited legal provisions',()=>{
 assert.equal(parts.length,3);assert.equal(cards.length,300);
 assert.equal(new Set(cards.map(x=>x.id)).size,300);
 assert.equal(new Set(cards.map(x=>x.claim.toLocaleLowerCase('ru').replace(/[^a-zа-яё0-9]/gu,''))).size,300);
 for(const group of ['foundations','branches','elections']){
  const q=cards.filter(x=>x.group===group);
  assert.equal(q.length,100);
  assert.equal(q.filter(x=>x.truth).length,50);
 }
 for(const row of cards){
  assert.equal(typeof row.truth,'boolean');
  assert.equal(row.correct,row.truth?0:1);
  assert.match(row.source,/^https:\/\//);
  assert.match(row.reference,/ст(?:\.|атья|атьи|\s)\s*\d+/iu);
  assert.ok(row.claim.length&&row.explanation.length&&row.section.length);
  assert.doesNotMatch(row.claim+' '+row.explanation,excluded);
 }
});
test('Atomic import writes 300 Boolean cards idempotently without touching other topics',async()=>{
 const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(`
   CREATE TABLE qwiz_topics(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid,name text,category text);
   CREATE TABLE qwiz_bank(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid,topic_id uuid,
     kind text,prompt text,options jsonb,solution jsonb,difficulty smallint,explanation text,tags text[]);
   INSERT INTO qwiz_topics(owner_id,name) VALUES
    ('10000000-0000-0000-0000-000000000001','Флаги мира'),
    ('10000000-0000-0000-0000-000000000001','География России'),
    ('10000000-0000-0000-0000-000000000002','Политическое устройство России');
   INSERT INTO qwiz_bank(owner_id,topic_id,prompt,solution,tags)
    SELECT owner_id,id,'Ручной вопрос','{}',ARRAY['manual'] FROM qwiz_topics WHERE name='Политическое устройство России';
  `);
  await assert.rejects(db.exec(makeSql(cards.slice(0,-1))),/Invalid QWIZ politics pack/);
  await db.exec('ROLLBACK');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM qwiz_topics WHERE name='Политическое устройство России'")).rows[0].n,1);
  await db.exec(makeSql(cards));await db.exec(makeSql(cards));
  const result=await db.query(`
   SELECT count(*)::int AS total,
    count(*) filter(where b.tags @> array['politics:true'] AND (solution->>'correct')::int=0)::int AS yes,
    count(*) filter(where b.tags @> array['politics:false'] AND (solution->>'correct')::int=1)::int AS no,
    count(*) filter(where kind='boolean' AND options='["Верно","Неверно"]'::jsonb AND solution->>'legal_snapshot'='2025-12-31')::int AS valid
    FROM qwiz_bank b JOIN qwiz_topics t ON b.topic_id=t.id
    WHERE t.name='Политическое устройство России' AND b.tags @> array['politics:20261207'];
  `);
  assert.deepEqual(result.rows[0],{total:300,yes:150,no:150,valid:300});
  assert.equal((await db.query("SELECT count(*)::int AS n FROM qwiz_bank WHERE tags @> array['manual']")).rows[0].n,1);
 } finally{await db.close();}
});
