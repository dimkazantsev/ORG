import {test} from 'node:test';
import assert from 'node:assert/strict';
import {logWindow} from './passive-window.mjs';
test('normalizes UTC and accepts an exact day',()=>{
 assert.deepEqual(logWindow('2026-12-12T00:00:00Z','2026-12-13T00:00:00Z'),
 {iso_timestamp_start:'2026-12-12T00:00:00.000Z',iso_timestamp_end:'2026-12-13T00:00:00.000Z'});
});
test('refuses invalid dates, local time, and non-positive or overlong ranges',()=>{
 const start='2026-12-12T00:00:00Z';
 for(const x of ['2026-02-31T00:00:00Z','2026-12-12T00:00:00+05:00','2026-12-13T00:00:00.001Z',start,'2026-12-11T00:00:00Z']){
  assert.throws(()=>logWindow(start,x));
 }
});
