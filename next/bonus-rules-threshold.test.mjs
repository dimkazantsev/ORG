import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const window={};
new Function('window',readFileSync(new URL('./bonus-rules.js',import.meta.url),'utf8'))(window);
const api=window.QwizBonusSettings;
const card=(arcade_mode,opts={})=>({type:'bonus',settings:{arcade_mode,...opts}});

test('Roulette has no legacy rating or bonus requirements; Secret Code retains its smaller cap',()=>{
 const blitz=card('blitz',{bonus_min_points:1,arcade_score_points:11});
 const secret=card('sequence_memory',{bonus_min_points:11,bonus_lead:0});
 assert.deepEqual(api.issues(blitz),[]);
 assert.deepEqual(api.issues(secret),['Минимум игровых очков: от 1 до 10']);
 assert.equal(blitz.settings.bonus_min_points,1);
 assert.equal(api.fields(blitz).length,0);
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

test('Common fields are applied only to participating game types and use intersected limits',()=>{
 const tap=card('tug',{bonus_percent:90}),blitz=card('blitz'),captain=card('captain'),secret=card('sequence_memory');
 const settings=api.groups([tap,blitz,captain,secret]);
 assert.deepEqual([settings.get('arcade_seconds').min,settings.get('arcade_seconds').max],[5,2147480000]);
 assert.equal(settings.get('bonus_percent').cards.length,2);
 assert.equal(api.applyShared([tap,blitz,captain,secret],{arcade_seconds:4,arcade_score_points:0}),false);
 assert.equal(tap.settings.arcade_score_points,undefined);
 assert.equal(api.applyShared([tap,blitz,captain,secret],{arcade_seconds:100,arcade_score_points:7,bonus_percent:80}),true);
 assert.equal(blitz.settings.arcade_seconds,100);
 assert.equal(secret.settings.arcade_seconds,100);
 assert.equal(api.duration(secret),100);
 assert.equal(tap.settings.bonus_percent,80);
 assert.equal(blitz.settings.bonus_percent,undefined);
 assert.equal(api.applyShared([tap,blitz],{bonus_percent:70}),false);
 const another=card('sequence_memory');
 api.inherit([tap,blitz,captain,secret],another);
 assert.equal(another.settings.arcade_score_points,7);
 assert.equal(api.duration(another),100);
});

test('Five seconds, one hour, and 5–100 percent are valid; no legacy 120-second cap',()=>{const cards=[card('tug'),card('sequence_memory'),card('captain'),card('blitz'),card('russia_map')];for(const seconds of [5,30,3600,86400]){assert.equal(api.applyShared(cards,{arcade_seconds:seconds,bonus_percent:5}),true);for(const c of cards)assert.equal(api.duration(c),seconds);}assert.equal(api.applyShared(cards,{bonus_percent:100}),true);for(const x of [0,4,101])assert.equal(api.applyShared(cards,{bonus_percent:x}),false);assert.equal(api.applyShared(cards,{arcade_seconds:4}),false);});

test('Saved common settings override card defaults and respect supported game fields',()=>{
 const common={arcade_seconds:37,arcade_score_points:7,bonus_percent:85,bonus_vote_seconds:null,adaptive_team_size:true};
 const tap=card('tug',{arcade_seconds:45,bonus_vote_seconds:25});
 const roulette=card('blitz',{arcade_seconds:60});
 api.applyCommon(tap,common);api.applyCommon(roulette,common);
 assert.equal(tap.settings.arcade_seconds,37);assert.equal(tap.settings.bonus_percent,85);assert.equal(tap.settings.adaptive_team_size,true);assert.equal(tap.settings.arcade_score_points,7);assert.equal(api.timing(tap),'auto');
 assert.equal(roulette.settings.arcade_seconds,37);assert.equal(roulette.settings.arcade_score_points,undefined);assert.equal(roulette.settings.bonus_percent,undefined);
 const next=card('tug');api.inherit([tap],next);assert.equal(next.settings.arcade_seconds,37);assert.equal(next.settings.bonus_percent,85);
});
