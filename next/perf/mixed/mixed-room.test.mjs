import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runMixedRoom} from './mixed-room.mjs';

for(const players of [6,100])for(const guarded of [false,true])test(`isolated ${players}+2 (${guarded?'generation':'legacy'}) preserves answers and bounds duplicate/lost network requests`,{timeout:45000},async()=>{
 const report=await runMixedRoom(players,{guarded});
 assert.equal(report.answers,players);
 assert.equal(report.score,players*10);
 assert.equal(report.duplicates,0);
 assert.equal(report.observersDuringSubmissions,2);
 assert.equal(report.distinctAnswerIdentities,players);
 assert.equal(report.rpc[guarded?'player:qwiz_submit_answer':'player:org_next_answer'].count,players);
 assert.equal(report.rpc['player:qwiz_party_state_read'].count,6*players);
 assert.equal(report.rpc['teacher:qwiz_party_state_read'].count,6);
 assert.equal(report.rpc['projector:qwiz_party_projection_read'].count,6);
});

test('join fan-out model makes the free limit risk visible without accessing Realtime',async()=>{
 const {joinFanout}=await import('./join-fanout.mjs');
 assert.deepEqual(joinFanout(6,{joinPerWindow:6}),{
  first_join_before_subscribe:{published:6,delivered:27},
  coalesced_after_batch_subscribe:{published:1,delivered:8}
 });
 assert.deepEqual(joinFanout(100,{joinPerWindow:10}),{
  first_join_before_subscribe:{published:100,delivered:5150},
  coalesced_after_batch_subscribe:{published:10,delivered:570}
 });
});
