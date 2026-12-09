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
 assert.equal(n.meterMode({role:'screen',micState:'off'},st,false),'hidden');
 assert.equal(n.meterMode({role:'player',micState:'ready'},st,false),'local');
 assert.equal(n.meterMode({role:'host',micState:'ready',error:true},st,false),'local');
 assert.equal(n.meterMode({preview:true},st,false),'preview');
 assert.equal(n.meterMode({micState:'ready'},{phase:'calibration'},false),'local');
 assert.equal(n.meterMode({micState:'ready'},st,true),'hidden');
 assert.equal(n.meterMode({micState:'ready'},{phase:'results'},false),'hidden');
});

test('Raw signal remains responsive without a valid calibration or scoring bin',()=>{
 const quiet=n.signalLevel({power:1e-7}),loud=n.signalLevel({power:.01});
 assert.equal(quiet.scored,false);assert.equal(loud.scored,false);
 assert.ok(loud.height>quiet.height+.4);assert.equal(loud.db,-20);
 assert.equal(n.signalLevel({power:0}).height,.035);
 assert.equal(n.signalLevel({power:NaN}),null);
 assert.equal(n.signalLevel({power:.01},{loud:true}).loud,true);
 assert.equal(n.meterMode({role:'player',micState:'ready',error:true},{phase:'measure'},false),'local');
});

test('Noise snapshot watchdog backs off, requests results at the boundary, stops after confirmation',()=>{
 const s={results:45000,done:53000},v={schedule:s,snapshot:{rating:null},failures:0};
 assert.equal(n.pollDelay(v,1000,()=>0),4500);
 assert.equal(n.pollDelay(v,44800,()=>0),350);
 assert.equal(n.pollDelay(v,45100,()=>0),1000);
 assert.equal(n.pollDelay({...v,snapshot:{rating:[]}},45100,()=>0),null);
 assert.equal(n.pollDelay(v,54000,()=>0),null);
 assert.equal(n.pollDelay({...v,missing:true},1000,()=>0),null);
 assert.equal(n.pollDelay({...v,failures:3},1000,()=>0),6000);
 assert.equal(n.pollDelay({...v,failures:7},1000,()=>0),12000);
 assert.equal(n.pollDelay({...v,pauseHint:true},1000,()=>0),4000);
});
test('Six and forty clients: adaptive reads are fewer than the old fixed 2s/650ms polling',()=>{
 const schedule={results:45000,done:53000};
 const reads=(clients,adaptive)=>{
  let count=0;
  for(let i=0;i<clients;i++){
   let now=0;
   while(now<schedule.done){
    count++;
    const v={schedule,snapshot:{rating:now>=schedule.results?[]:null},failures:0};
    const delay=adaptive?n.pollDelay(v,now,()=>i/clients):now>=schedule.results?650:Math.min(2000,Math.max(300,schedule.results-now));
    if(delay===null)break;now+=delay;
   }
  }
  return count;
 };
 for(const clients of [6,40]){
  const old=reads(clients,false),next=reads(clients,true);
  assert.ok(next<old*.45,`clients=${clients}, before=${old}, after=${next}`);
  console.log(`Noise snapshot simulation: ${clients} clients, ${old} -> ${next}`);
 }
});
