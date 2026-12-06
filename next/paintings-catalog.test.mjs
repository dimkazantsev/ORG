import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(new URL(p,import.meta.url));
const d=JSON.parse(read('./paintings-catalog.json'));
test('300 different paintings: 200 Russian and 100 international, with verified image files',()=>{
 assert.equal(d.title,'Картины русских художников');
 assert.equal(d.cards.length,300);
 const assets=new Set();
 for(const k of ['id','source','image'])assert.equal(new Set(d.cards.map(x=>x[k])).size,300);
 for(const [scope,total] of [['ru',200],['world',100]]){
  const subset=d.cards.filter(q=>q.scope===scope);
  assert.equal(subset.length,total);
  assert.ok(new Set(subset.map(q=>q.artist)).size>=20);
  const types=new Set(subset.map(q=>q.prompt));
  assert.equal(types.size,2);
  for(const q of subset){
   assert.equal(q.options[q.correct],q.prompt.startsWith('Кто')?q.artist:q.name);
   assert.equal(new Set(q.options).size,4);
   assert.ok(q.options.every(o=>subset.some(p=>o===(q.prompt.startsWith('Кто')?p.artist:p.name))));
  }
 }
 for(const q of d.cards){
  assert.match(q.source,/^https:\/\//);
  assert.match(q.licenseUrl,/^https:\/\//);
  assert.ok(q.author&&q.license);
  const asset=read('./assets/paintings-v1/'+q.image.split('/').pop());
  assert.equal(asset.toString('ascii',8,12),'WEBP');
  assert.equal(asset.length,q.bytes);
  assert.ok(asset.length<=115000);
  const h=createHash('sha256').update(asset).digest('hex');
  assets.add(h);
 }
 assert.equal(assets.size,300);
});
