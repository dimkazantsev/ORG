import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('./workspace.js',import.meta.url),'utf8');
const block=source.slice(source.indexOf('let roomsLoadRevision='),source.indexOf('// Preview the *entire* saved build'));
const flush=()=>new Promise(r=>setImmediate(r));
function directory(){
 const state={},view={innerHTML:''},requests=[];
 const load=runInNewContext(block+';loadRooms',{
  state,$:()=>view,msg(){},roomsListMarkup:(rooms,count)=>JSON.stringify([rooms,count]),
  rpc(name,args){return new Promise(resolve=>requests.push({name,args,resolve}));}
 });
 return {load,state,view,requests};
}

test('forty simultaneous directory refreshes share one list and one count',async()=>{
 const d=directory();
 const reads=Array.from({length:40},()=>d.load());
 assert.deepEqual(d.requests.map(x=>x.name),['qwiz_host_rooms','qwiz_clear_finished_rooms']);
 assert.equal(d.requests[1].args.p_confirm,false);
 d.requests[0].resolve([{code:'AABBCCDD'}]);d.requests[1].resolve({count:0});
 await Promise.all(reads);
 assert.equal(d.view.innerHTML,'[[{"code":"AABBCCDD"}],0]');
 const next=d.load();
 assert.equal(d.requests.length,4,'a later deliberate reload must still query the server');
 d.requests[2].resolve([]);d.requests[3].resolve({count:1});await next;
 assert.equal(d.view.innerHTML,'[[],1]');
});

test('a refresh after a room change ignores the older directory response',async()=>{
 const d=directory(),old=d.load(),fresh=d.load(true);
 assert.deepEqual(d.requests.map(x=>x.name),['qwiz_host_rooms','qwiz_clear_finished_rooms','qwiz_host_rooms','qwiz_clear_finished_rooms']);
 d.requests[2].resolve([{code:'ABCDEF99'}]);d.requests[3].resolve({count:2});await fresh;
 d.requests[0].resolve([{code:'AAAAAAAA'}]);d.requests[1].resolve({count:99});await old;await flush();
 assert.equal(d.state.hostRooms[0].code,'ABCDEF99');
 assert.equal(d.view.innerHTML,'[[{"code":"ABCDEF99"}],2]');
});
