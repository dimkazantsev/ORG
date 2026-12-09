import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const ctx=vm.createContext({});
vm.runInContext(readFileSync(new URL('./noise-round.js',import.meta.url),'utf8'),ctx);
const n=ctx.QwizNoiseRound;
const d={mode:'hall',seconds:20,teams:[{id:'a',name:'А'},{id:'b',name:'Б'}]};
test('Hall and device roles explain who contributes a valid measurement',()=>{
 assert.match(n.presentation('host',d,{phase:'permission'}).detail,/единственный зачётный/);
 assert.match(n.presentation('player',d,{phase:'permission'}).detail,/необязателен/);
 assert.match(n.presentation('player',{...d,mode:'devices'},{phase:'rules'}).hint,/80%/);
 assert.match(n.presentation('player',d,{phase:'measure',slot:{team:'b'}},'a').hint,/другой команды/);
 assert.match(n.presentation('player',d,{phase:'measure',slot:{team:'a'}},'a').detail,/ваша команда/);
});
test('Consent only during preparation and never on projector or devices-mode host',()=>{
 for(const phase of ['rules','permission'])assert.equal(n.canConsent('player','devices',phase),true);
 for(const phase of ['waiting','calibration','measure','change','settle','results','done'])assert.equal(n.canConsent('host','hall',phase),false);
 assert.equal(n.canConsent('screen','hall','rules'),false);
 assert.equal(n.canConsent('host','devices','rules'),false);
});
test('Rank presentation preserves ties, separates zero from absent and rejects invalid scores',()=>{
 const rows=n.rankRows([{id:'d',score:null},{id:'b',score:80},{id:'a',score:80},{id:'c',score:0},{id:'e',score:120}]);
 assert.deepEqual(JSON.parse(JSON.stringify(rows.map(x=>[x.id,x.place,x.score]))),[['b',1,80],['a',1,80],['c',3,0],['d',null,null],['e',null,null]]);
 assert.equal(n.rankRows(null).length,0);
});

test('Equalizer distinguishes local samples, preview, idle devices and blocked phases',()=>{
 const st={phase:'measure'};
 assert.equal(n.meterMode({role:'screen',micState:'off'},st,false),'idle');
 assert.equal(n.meterMode({role:'player',micState:'ready'},st,false),'local');
 assert.equal(n.meterMode({role:'host',micState:'ready',error:true},st,false),'idle');
 assert.equal(n.meterMode({preview:true},st,false),'preview');
 assert.equal(n.meterMode({micState:'ready'},{phase:'calibration'},false),'local');
 assert.equal(n.meterMode({micState:'ready'},st,true),'hidden');
 assert.equal(n.meterMode({micState:'ready'},{phase:'results'},false),'hidden');
});
