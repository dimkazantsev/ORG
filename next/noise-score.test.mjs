import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const scope=vm.createContext({});
const load=()=>vm.runInContext(readFileSync(new URL('./noise-score.js',import.meta.url),'utf8')+'\nQwizNoiseScore;',scope);
const plain=x=>JSON.parse(JSON.stringify(x));
test('Hall clock automatically gives each team an equal turn with a silent gap',()=>{
 const n=load(),s=n.timeline(0,'hall',['a','b'],20);
 assert.equal(n.phaseAt(s,9999).phase,'rules');
 assert.equal(n.phaseAt(s,10000).phase,'permission');
 assert.equal(n.phaseAt(s,17000).phase,'calibration');
 assert.equal(n.phaseAt(s,20000).slot.team,'a');
 assert.equal(n.phaseAt(s,40000).phase,'change');
 assert.equal(n.phaseAt(s,42000).slot.team,'b');
 assert.equal(n.phaseAt(s,62000).phase,'settle');
 assert.equal(n.phaseAt(s,64000).phase,'results');
 assert.equal(n.phaseAt(s,72000).phase,'done');
});
test('Devices once for everyone; validates finite duration',()=>{
 const n=load(),s=n.timeline(1,'devices',['a','b'],Infinity);
 assert.equal(s.slots.length,1);
 assert.equal(s.slots[0].end-s.slots[0].start,20000);
 assert.equal(n.phaseAt(s,20001).slot.team,null);
});
test('Calibration estimates a robust background and rejects a digital-zero baseline',()=>{
 const n=load();
 assert.equal(n.power([.25,-.25]),.0625);
 assert.ok(n.calibrate(Array(15).fill(.00004)).threshold>.00007);
 assert.equal(n.calibrate(Array(15).fill(0)),null);
 assert.equal(n.calibrate([...Array(8).fill(.00001),...Array(7).fill(.0002)]).base,.00001);
 assert.equal(n.calibrate(Array(9).fill(.00001)),null);
 assert.equal(n.timeline(0,'devices',['a'],20,5000).results,45000);
});
test('A short or interrupted measurement cannot pass as silence',()=>{
 const n=load();
 assert.equal(n.personal({quiet:89,observed:89},100),null);
 assert.equal(n.personal({quiet:90,observed:90},100),90);
 assert.equal(n.personal({quiet:91,observed:90},100),null);
 assert.equal(n.personal({quiet:100,observed:100},100),100);
});
test('Team scores equal-weight players and require 80% of the frozen roster',()=>{
 const n=load();
 const scores=n.standings([
  {id:'a',members:['a1','a2','a3']},
  {id:'b',members:['b1','b2','b3','b4','b5','b6']},
  {id:'c',members:['c1','c2','c3']},
 ],{a1:90,a2:80,a3:70,b1:80,b2:80,b3:80,b4:80,b5:80,b6:80,c1:100,c2:100,outsider:100});
 assert.deepEqual(plain(scores.map(x=>[x.id,x.score,x.place])),[['a',80,1],['b',80,1],['c',null,null]]);
});
