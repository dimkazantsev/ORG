import {test} from 'node:test';
import assert from 'node:assert/strict';
import {geographyTransport} from './geo-transport.mjs';
const room='a1111111-1111-4111-8111-111111111111';
const tag=i=>`"qg:${room}:1:6:${i}"`;
const read={p_room:room};
const play={...read,p_answer:'a'};
const frame=(index,etag=tag(index))=>new Response(JSON.stringify({active:true,index}),{headers:{etag}});
const wait=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};};
const transport=(fetcher,legacy={rpc(){throw Error('not expected')}})=>geographyTransport({room,role:'player',
 token:'test',newId:()=> '00000000000000000000000000000001',fetcher,legacy});

test('same requests, no implicit fallback, and response tags update the next play',async()=>{
 const calls=[];
 const api=transport(async(path,options)=>{
  calls.push({path,...options});
  return frame(calls.length-1);
 });
 assert.equal((await api.rpc('qwiz_geo_play',play)).error.code,'phase_context_required');
 assert.equal(calls.length,0);
 const single=api.rpc('qwiz_geo_read',read);
 await Promise.all([single,single]);
 assert.equal(calls.length,1);
 await api.rpc('qwiz_geo_play',play);
 await api.rpc('qwiz_geo_play',play);
 assert.deepEqual(calls.map(r=>r.headers['if-match']),[undefined,tag(0),tag(1)]);
 assert.deepEqual(JSON.parse(calls[2].body),play);
});

test('obsolete reads cannot replace the current phase tag',async()=>{
 const slow=wait(),fast=wait(),calls=[];
 const api=transport(async(path,options)=>{
  calls.push(options);
  return calls.length===1?slow.promise:calls.length===2?fast.promise:frame(6);
 });
 const early=api.rpc('qwiz_geo_read',read).abortSignal(new AbortController().signal);
 const late=api.rpc('qwiz_geo_read',read).abortSignal(new AbortController().signal);
 fast.resolve(frame(5));
 await late;
 slow.resolve(frame(4));
 assert.equal((await early).error.code,'obsolete_response');
 await api.rpc('qwiz_geo_play',play);
 assert.equal(calls[2].headers['if-match'],tag(5));
});

test('legacy routing preserves the builder and a lost answer response is not replayed',async()=>{
 let calls=0;
 const sentinel={};
 const api=transport(async()=>{
  if(++calls===2)throw new TypeError('disconnected');
  return frame(calls>2?1:0);
 },{rpc(name,args){assert.equal(name,'legacy');assert.deepEqual(args,{key:1});return sentinel;}});
 assert.equal(api.rpc('legacy',{key:1}),sentinel);
 await api.rpc('qwiz_geo_read',read);
 assert.equal((await api.rpc('qwiz_geo_play',play)).error.code,'stand_unavailable');
 assert.equal(calls,2);
 assert.equal((await api.rpc('qwiz_geo_play',play)).error.code,'phase_context_required');
 await api.rpc('qwiz_geo_read',read);
 assert.equal(calls,3);
});
