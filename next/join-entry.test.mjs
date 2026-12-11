import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setImmediate} from 'node:timers/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const section=(first,last)=>{
 const a=source.indexOf(first);const b=source.indexOf(last,a);
 assert.ok(a>=0&&b>a);return source.slice(a,b);
};
const formSource=section('async function joinRoom(event)', 'async function login(event)');
const evt={preventDefault(){}};
const nil=()=>{};
function setup({code='CAFE0001',name='Тестовый игрок',authError,holdAuth=false,invalidLink=false}={}){
 let authRelease;
 const held=holdAuth?new Promise(resolve=>authRelease=resolve):null;
 const count={auth:0,join:0,snapshot:0,stopRestore:0,notices:[]};
 const context={
  $:key=>({joinCode:{value:code},joinName:{value:name},joinGroup:{value:''}})[key]||{},
  busy:nil,startupGeneration:0,stopStartupRecovery:()=>{count.stopRestore++;},notice:(where,message,kind)=>count.notices.push([where,message,kind]),ctx:{},
  async ensureAuth(){count.auth++;if(held)await held;if(authError)throw authError;return {user:{id:'test'}};},
  QwizTeams:{joinRequest(){if(invalidLink)throw Error('Некорректное приглашение.');return {method:'org_next_join',args:{}};}},
  rpc:async()=>{count.join++;return {code};},rememberPlayerRoom:nil,consumePlayerInvite:nil,showScreen:nil,
  refreshRoom:async()=>{count.snapshot++;}
 };
 const prefix=source.includes('let joinRequestBusy=false;')?'let joinRequestBusy=false;\n':'';
 const form=runInNewContext(prefix+formSource+'\njoinRoom;',context);
 return {form,count,authRelease};
}
test('bad room code, short name and malformed invite never spend Auth or join quota',async()=>{
 for(const config of [{code:'123'},{name:'😀'},{invalidLink:true}]){
  const a=setup(config);await a.form(evt);
  assert.equal(a.count.auth,0);
  assert.equal(a.count.join,0);
  assert.equal(a.count.stopRestore,0);
  assert.equal(a.count.notices.at(-1)[2],'error');
 }
});
test('overlapping form submissions share one admission attempt; no extra Auth, join or snapshot',async()=>{
 const a=setup({holdAuth:true});
 const calls=Array.from({length:9},()=>a.form(evt));
 await setImmediate();a.authRelease();
 await Promise.all(calls);
 assert.deepEqual([a.count.auth,a.count.join,a.count.snapshot,a.count.stopRestore],[1,1,1,1]);
});
test('a failed admission releases local guard and never loops automatically',async()=>{
 const a=setup({authError:Error('Не удалось подключиться')});
 await a.form(evt);await a.form(evt);
 assert.deepEqual([a.count.auth,a.count.join],[2,0]);
 assert.equal(a.count.notices.at(-1)[1],'Не удалось подключиться');
});
test('rate limit gets a clear recovery message without hidden retries',async()=>{
 const a=setup({authError:Object.assign(Error('Too many requests'),{authRateLimited:true})});
 await a.form(evt);
 assert.deepEqual([a.count.auth,a.count.join],[1,0]);
 assert.match(a.count.notices.at(-1)[1],/Слишком много новых входов/);
});
