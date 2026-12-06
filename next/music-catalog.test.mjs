import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
const read=p=>readFileSync(new URL(p,import.meta.url));
const d=JSON.parse(read('./music-catalog.json'));
test('All questions have unique, metadata-free music clips and four distinct answers',()=>{
 assert.equal(d.title,'Русские композиторы и музыканты');
 assert.equal(d.duration,15);
 assert.equal(d.cards.length,Object.values(d.counts).reduce((a,b)=>a+b,0));
 assert.equal(d.cards.length,300);
 assert.equal(new Set(d.cards.map(q=>q.id)).size,d.cards.length);
 const hashes=new Set();
 for(const q of d.cards){
  assert.equal(q.options[q.correct],q.answer);
  assert.equal(new Set(q.options).size,4);
  assert.equal(q.duration,15);
  assert.match(q.media,/^https:\/\/dimkazantsev\.github\.io\/ORG\/next\/assets\/music-v1\/m[a-f0-9]{16}\.mp3$/);
  assert.match(q.source,/^https:\/\//);
  assert.match(q.license_url,/^https:\/\/(?:creativecommons\.org|data\.labs\.loc\.gov|www\.copyright\.gov)\//);
  assert.ok(q.credit&&q.license);
  const b=read('./assets/music-v1/'+q.media.split('/').pop());
  assert.equal(b.length,q.bytes);
  assert.ok(b.length>=39000&&b.length<=132000);
  assert.notEqual(b.subarray(-128,-125).toString('ascii'),'TAG');
  const size=b.toString('ascii',0,3)==='ID3'?10+((b[6]&127)<<21)+((b[7]&127)<<14)+((b[8]&127)<<7)+(b[9]&127):0;
  assert.equal(b[size],255);assert.equal(b[size+1]&224,224);
  if(size>10)assert.doesNotMatch(b.subarray(10,size).toString('latin1'),/TIT2|TPE1|TALB|COMM|WXXX/);
  hashes.add(createHash('sha256').update(b).digest('hex'));
 }
 assert.equal(hashes.size,d.cards.length);
});
test('Custom audio markup is lazy, generic, and accessible',()=>{
 const fake={window:{},document:{addEventListener(){}},location:{origin:'https://dimkazantsev.github.io'}};
 runInNewContext(read('./stage.js').toString(),fake);
 const markup=fake.window.QwizStage.audioMarkup(d.cards[0].media,'rich-media');
 assert.match(markup,/<audio[^>]*controls preload="none"/);
 assert.match(markup,/Музыкальный отрывок · 15 с/);
 assert.doesNotMatch(markup,/autoplay|track-title/);
 assert.equal(fake.window.QwizStage.audioMarkup('javascript:alert(1)','rich-media'),'');
 assert.doesNotMatch(fake.window.QwizStage.audioMarkup(d.cards[0].media,'projection-audio'),/music-clip-label/);
});
