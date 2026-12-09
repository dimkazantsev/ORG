import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import {test} from 'node:test';

const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const correct={data:{answered:true,correct:true}};
const later=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return{promise,resolve}};
const makeSlot=()=>({isConnected:true,textContent:'',classList:{toggle(){}}});
function fixture(rpc,timing={}){
 const room={room_id:'room',index:2,phase:'result',me:{id:'p'},question:{flag_assembly:true}};
 const ctx={room,client:{rpc}}; let slot=makeSlot();
 const {showAssemblyVerdict}=runInNewContext(source.slice(source.indexOf('async function showAssemblyVerdict('),source.indexOf('async function advance('))+';({showAssemblyVerdict})',{
  ctx,AbortController,setTimeout,clearTimeout,...timing,document:{getElementById:()=>slot}
 });
 return {ctx,room,read:()=>showAssemblyVerdict(ctx.room),slot:()=>slot,replace:()=>{slot.isConnected=false;slot=makeSlot()}};
}
test('overlap and result re-renders reuse one private verdict read for this question',async()=>{
 const outstanding=later();let calls=0;
 const f=fixture(()=>{calls++;return outstanding.promise});
 const a=f.read(); f.replace(); const b=f.read();
 outstanding.resolve(correct); await Promise.all([a,b]);
 assert.equal(f.slot().textContent,'Ваш ответ правильный');
 f.replace(); await f.read();
 assert.equal(f.slot().textContent,'Ваш ответ правильный');
 assert.equal(calls,1);
});
test('new owner does not reuse cached or accept stale verdict',async()=>{
 const old=later();let calls=0;
 const f=fixture(()=>++calls===1?old.promise:Promise.resolve({data:{answered:false}}));
 const a=f.read();
 f.ctx.room={...f.room,me:{id:'other'}};
 const b=f.read();
 await b;old.resolve(correct);await a;
 assert.equal(calls,2);
 assert.equal(f.slot().textContent,'Вы не отправили ответ');
});
test('failed verdict is not cached and can recover on the next render',async()=>{
 let calls=0;
 const f=fixture(()=>++calls===1?Promise.resolve({error:{message:'offline'}}):Promise.resolve(correct));
 await f.read();
 assert.equal(f.slot().textContent,'Результат участника временно недоступен');
 await f.read();
 assert.equal(f.slot().textContent,'Ваш ответ правильный');
 assert.equal(calls,2);
});
test('a hung verdict times out, aborts transport and allows the next refresh',async()=>{
 let calls=0,signal;const timers=new Map();
 const f=fixture(()=>{
  calls++;
  if(calls===1)return {abortSignal(s){signal=s;return new Promise(()=>{})}};
  return Promise.resolve(correct);
 },{
  setTimeout(fn,ms){const id=Symbol();timers.set(id,{fn,ms});return id},
  clearTimeout(id){timers.delete(id)}
 });
 const a=f.read();
 const deadline=[...timers.values()].find(({ms})=>ms===5000);
 assert.ok(deadline);
 deadline.fn();
 await a;
 assert.equal(signal.aborted,true);
 assert.match(f.slot().textContent,/временно недоступен/);
 await f.read();
 assert.equal(f.slot().textContent,'Ваш ответ правильный');
 assert.equal(calls,2);
 assert.equal(timers.size,0);
});
