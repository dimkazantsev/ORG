import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('./secret-code.js',import.meta.url),'utf8');

test('Secret Code writes no text for identical ready snapshots, still advances the countdown and real symbols',()=>{
 let now=1000;
 const window={};
 function node(){
  let value='';
  return {writes:0,dataset:{},querySelector:()=>null,
   get textContent(){return value},
   set textContent(text){value=text;this.writes++;}};
 }
 const phase=node(),symbol=node(),progress=node();
 const panels={'[data-secret-phase]':phase,'[data-secret-symbol]':symbol,'[data-secret-progress]':progress};
 const scene={dataset:{},closest:()=>null,querySelector:key=>panels[key]};
 const panel={childNodes:[],innerHTML:''};
 const nodes={'[data-secret-stage]':scene,'[data-secret-panel]':panel,...panels};
 const tr={mode:'sequence_memory',kind:'presenter',root:{querySelector:key=>nodes[key]},offset:0};
 runInNewContext(source,{window,Date:class extends Date{static now(){return now}}});
 const ui=window.QwizSecretCode;
 const ready={phase:'ready',started_at:new Date(1000).toISOString(),ready_ms:3000};
 function meter(){return [phase.writes,symbol.writes,progress.writes]}
 ui.render(tr,ready);
 assert.equal(symbol.textContent,'3 с');
 const first=meter();
 now=1050;ui.render(tr,ready);
 assert.deepEqual(meter(),first);
 now=2000;ui.tick(tr);
 assert.equal(symbol.textContent,'2 с');assert.equal(symbol.writes,first[1]+1);
 ui.render(tr,{...ready,phase:'show',index:1,length:3,symbol:'red'});
 assert.equal(symbol.textContent,'🔴');
 assert.equal(progress.textContent,'1 / 3');
 const second=meter();
 ui.render(tr,{...ready,phase:'show',index:1,length:3,symbol:'red'});
 assert.deepEqual(meter(),second);
});
