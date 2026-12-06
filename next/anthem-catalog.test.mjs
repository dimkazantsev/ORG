import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const p=new URL('./anthem-catalog.json',import.meta.url);
const d=JSON.parse(fs.readFileSync(p));
test('UN theme is exhaustive as an inventory and contains only usable audio entries',()=>{
 const all=[...d.cards.map(c=>c.iso),...d.omitted.map(c=>c.iso)];
 assert.equal(d.members.length,193);
 assert.equal(new Set(d.members).size,193);
 assert.equal(d.cards.length+d.omitted.length,193);
 assert.deepEqual(all.sort(),[...d.members].sort());
 for(const code of ['va','ps','xk','tw','ck','aw'])assert.ok(!all.includes(code));
 const country=new Map(d.cards.map(c=>[c.iso,c.country]));
 assert.equal(new Set(country.values()).size,d.cards.length);
 for(const c of d.cards){
  assert.equal(c.options.length,4);
  assert.equal(new Set(c.options).size,4);
  assert.equal(c.options[c.correct],c.country);
  for(const o of c.options)assert.ok([...country.values()].includes(o),o);
  for(const key of ['licenseUrl','media','source','statusSource'])assert.equal(new URL(c[key]).protocol,'https:');
  assert.ok(c.credit&&c.title&&c.explanation&&c.license);
  assert.ok(/^(mp3|vorbis|flac|opus|pcm_s16le|pcm_s24le)$/.test(c.codec));
 }
 assert.ok(d.cards.find(x=>x.iso==='us').title.includes('Star-Spangled Banner'));
 assert.ok(d.cards.find(x=>x.iso==='ng').title.includes('We Hail Thee'));
 assert.ok(d.cards.find(x=>x.iso==='ao').title.includes('Angola'));
 assert.ok(d.cards.find(x=>x.iso==='dk').title.includes('Det')||d.cards.find(x=>x.iso==='dk').title.includes('Der'));
});
test('Shared melodies do not enter the same list of answers',()=>{
 for(const g of d.sharedMelodies){
  const names=d.cards.filter(c=>g.includes(c.iso)).map(c=>c.country);
  for(const c of d.cards.filter(c=>g.includes(c.iso)))assert.equal(c.options.filter(o=>names.includes(o)).length,1);
 }
});
