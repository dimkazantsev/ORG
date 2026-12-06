import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const d=JSON.parse(readFileSync(new URL('./landmarks-catalog.json',import.meta.url),'utf8'));
test('300 distinct landmarks with 200 Russian and 100 international photos',()=>{
 assert.equal(d.title,'Достопримечательности России');
 assert.equal(d.cards.length,300);
 for(const k of ['id','name','source','image']) assert.equal(new Set(d.cards.map(x=>x[k])).size,300);
 assert.equal(d.cards.filter(q=>q.scope==='ru').length,200);
 assert.equal(d.cards.filter(q=>q.scope==='world').length,100);
 assert.equal(new Set(d.cards.filter(q=>q.scope==='world').map(q=>q.region)).size,6);
 const by=new Map(d.cards.map(q=>[q.name,q]));
 for(const q of d.cards){
  assert.equal(q.options[q.correct],q.name);
  assert.equal(new Set(q.options).size,4);
  assert.ok(q.options.every(k=>by.get(k)?.scope===q.scope));
  assert.match(q.source,/^https:\/\/commons.wikimedia.org\/wiki\/File:/);
  assert.match(q.licenseUrl,/^https:\/\/creativecommons.org\//);
  assert.ok(q.author && q.license);
  const asset=readFileSync(new URL('./assets/landmarks-v1/'+q.image.split('/').pop(),import.meta.url));
  assert.equal(asset.toString('ascii',8,12),'WEBP');
  assert.equal(asset.length,q.bytes);
  assert.ok(asset.length<115000);
 }
});
