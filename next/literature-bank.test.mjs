import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read=f=>readFileSync(new URL(f,import.meta.url),'utf8');
const parts=readdirSync(new URL('./migrations/data/',import.meta.url)).filter(x=>/^literature-\d\d\.json$/.test(x)).sort();
const cards=parts.flatMap(f=>JSON.parse(read('./migrations/data/'+f)));
const expected={ru:300,world:100};
const scaffold=read('./migrations/20261206_literature_bank.sql');
const makeSql=rows=>scaffold.replace('__QWIZ_LITERATURE_DATA__',()=>JSON.stringify(rows));
test('All 400 excerpts have traceable sources and one correct author',()=>{
 assert.equal(parts.length,4);assert.equal(cards.length,400);
 assert.equal(new Set(cards.map(x=>x.id)).size,400);
 assert.equal(new Set(cards.map(x=>x.excerpt.replace(/\s+/g,' ').trim().toLocaleLowerCase('ru'))).size,400);
 for(const [scope,count] of Object.entries(expected)){
  const group=cards.filter(x=>x.scope===scope);
  assert.equal(group.length,count);
  assert.ok(new Set(group.map(x=>x.author)).size>20);
  const spread=[0,0,0,0];for(const x of group)spread[x.correct]++;
  assert.deepEqual(spread,[count/4,count/4,count/4,count/4]);
 }
 for(const c of cards){
  assert.ok(c.author&&c.title&&c.excerpt.length>=50&&c.excerpt.length<=620,c.id);
  assert.ok(/^https:\/\//.test(c.source),c.id);
  assert.equal(c.options.length,4,c.id);assert.equal(new Set(c.options).size,4,c.id);
  assert.equal(c.options[c.correct],c.author,c.id);
  assert.ok(['prose','poetry'].includes(c.format)&&[5,6].includes(c.units),c.id);
  if(c.format==='poetry')assert.equal(c.excerpt.split('\n').filter(Boolean).length,c.units,c.id);
  if(c.scope==='world')assert.ok(c.translation&&c.country,c.id);
 }
 assert.ok(!JSON.stringify(cards).includes('$catalog$'));
});
test('The renderer preserves verse line breaks without interpreting markup',()=>{
 const env={window:{},document:{addEventListener(){}},localStorage:{getItem(){return null}}};
 runInNewContext(read('./stage.js'),env);
 const stage=env.window.QwizStage;
 assert.equal(stage.promptContent('<текст>'),'&lt;текст&gt;');
 const result=stage.promptContent('Кто написал этот отрывок?\n\nА.\nБ.\n<img onerror="x">');
 assert.ok(result.includes('literature-excerpt')&&result.includes('А.\nБ.\n&lt;img'));
 assert.ok(!result.includes('<img'));
});

test('Transactional seed installs precisely one topic, is idempotent and preserves outside questions',async()=>{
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
    ('10000000-0000-0000-0000-000000000002','Русские писатели и поэты');
   INSERT INTO qwiz_bank(owner_id,topic_id,prompt,solution,tags)
    SELECT owner_id,id,'Ручной вопрос','{}',ARRAY['manual'] FROM qwiz_topics WHERE name='Русские писатели и поэты';
  `);
  await assert.rejects(db.exec(makeSql(cards.slice(0,-1))),/Invalid QWIZ literature pack/);
  await db.exec('ROLLBACK');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM qwiz_topics WHERE name='Русские писатели и поэты'")).rows[0].n,1);
  await db.exec(makeSql(cards));await db.exec(makeSql(cards));
  const result=await db.query(`
   SELECT count(*)::int AS n, count(*) filter(where b.tags @> array['literature:ru'])::int AS ru,
    count(*) filter(where b.tags @> array['literature:world'])::int AS world,
    count(*) filter(where prompt like ('Кто написал этот отрывок?'||chr(10)||chr(10)||'%') AND solution?'source_urls')::int AS sources
    FROM qwiz_bank b JOIN qwiz_topics t ON b.topic_id=t.id
    WHERE t.name='Русские писатели и поэты' AND b.tags @> array['literature:20261206'];
  `);
  assert.deepEqual(result.rows[0],{n:400,ru:300,world:100,sources:400});
  assert.equal((await db.query("SELECT count(*)::int AS n FROM qwiz_bank WHERE tags @> array['manual']")).rows[0].n,1);
 } finally{await db.close();}
});
