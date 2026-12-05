import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const window={};
new Function('window',readFileSync(new URL('./bonus-rules.js',import.meta.url),'utf8'))(window);
const api=window.QwizBonusSettings;
const card=(arcade_mode,opts={})=>({type:'bonus',settings:{arcade_mode,...opts}});

test('Blitz and Secret Code have smaller caps without changing legacy stored thresholds',()=>{
 const blitz=card('blitz',{bonus_min_points:1,arcade_score_points:11});
 const secret=card('sequence_memory',{bonus_min_points:11,bonus_lead:0});
 assert.deepEqual(api.issues(blitz),['Баллы в рейтинг: от 0 до 10']);
 assert.deepEqual(api.issues(secret),['Минимум игровых очков: от 1 до 10']);
 assert.equal(blitz.settings.bonus_min_points,1);
 assert.equal(api.fields(blitz).length,1);
 assert.deepEqual(api.issues(card('tug',{arcade_score_points:200,bonus_min_points:200,bonus_vote_seconds:24})),[]);
 assert.deepEqual(api.issues(card('captain',{arcade_score_points:''})),['Баллы в рейтинг: от 0 до 200']);
});
test('Shared time only touches supported cards, preserves mode-specific settings and clears to Auto',()=>{
 const tap=card('tug',{bonus_percent:90});
 const secret=card('sequence_memory',{bonus_vote_seconds:18,bonus_min_points:3});
 const other=card('russia_map',{bonus_vote_seconds:19});
 assert.equal(api.applyTime([tap,secret,other],''),false);
 assert.equal(api.timing(tap),'auto');
 assert.equal(api.timing(secret),'18');
 assert.equal(api.applyTime([tap,secret,other],'24'),true);
 assert.equal(api.timing(tap),'24');
 assert.equal(api.timing(secret),'24');
 assert.equal(tap.settings.bonus_percent,90);
 assert.equal(secret.settings.bonus_min_points,3);
 assert.equal(api.timing(other),'19');
 assert.equal(api.applyTime([tap,secret,other],'auto'),true);
 assert.equal(api.timing(tap),'auto');
 assert.equal(api.timing(secret),'auto');
 assert.ok(!Object.hasOwn(secret.settings,'bonus_vote_seconds'));
});

test('Teacher can choose a positive whole-second window outside 18–24',()=>{
 const tap=card('tug');
 for(const v of ['2','12','45','120','3600']){
  assert.equal(api.applyTime([tap],v),true);
  assert.equal(api.timing(tap),v);
  assert.deepEqual(api.issues(tap),[]);
 }
 for(const v of ['0','1','-2','2.5','2147483647','abc']){
  assert.equal(api.applyTime([tap],v),false);
  assert.equal(api.timing(tap),'3600');
 }
});
