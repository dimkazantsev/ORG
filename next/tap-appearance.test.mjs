import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const css=readFileSync(new URL('./arcade.css',import.meta.url),'utf8');
const arcade=readFileSync(new URL('./arcade.js',import.meta.url),'utf8');
const challenge=JSON.parse(readFileSync(new URL('./memory-challenges.plan.json',import.meta.url),'utf8'));

test('Official standalone memory game is Секретный код with thirty approved challenges',()=>{
 assert.equal(challenge.name,'Секретный код');
 assert.equal(challenge.displayName,'Секретный код');
 assert.equal(challenge.gameType,'standalone_arcade');
 assert.equal(challenge.levels.length,5);
 assert.equal(challenge.levels.reduce((n,level)=>n+level.items.length,0),30);
});
test('Enhanced Tap stage and tactile button use only existing CSS; game RPC and tap name stay intact',()=>{
 assert.match(css,/premium tactile Tap-battle/);
 assert.match(css,/\.arcade-player\[data-arcade-root="tug"\] \.arcade-tap-center::before\{/);
 assert.match(css,/\.arcade-player\[data-arcade-root="tug"\] \.arcade-tap-center::after\{/);
 assert.match(css,/pointer-events:none/);
 assert.match(css,/touch-action:none/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(arcade,/tug:\{title:'Тап-баттл'[^\n]*cta:'ЖМИ'/);
 assert.match(arcade,/function tap\(tr\)/);
 assert.match(arcade,/function flush\(tr\)/);
 assert.match(arcade,/qwiz_arcade_tap_once/);
});
for(const page of ['index.html','presenter.html','workspace.html','arcade-qa-fixture.html']){
 test('Tap stylesheet cache updated on '+page,()=>{
  const html=readFileSync(new URL('./'+page,import.meta.url),'utf8');
  assert.match(html,/arcade\.css\?v=tap-zhmi-20261208-v1/);
 });
}

test('Tap label matches across game, teacher laboratory, preview and instructions',()=>{
 for(const [name,pattern] of [['team-lab.js',/>ЖМИ<\/button>/],['card-sandbox.js',/>ЖМИ<\/button>/],['stage.js',/«ЖМИ»/],['arcade.js',/<strong>ЖМИ<\/strong>/]]){
  const source=readFileSync(new URL('./'+name,import.meta.url),'utf8');
  assert.match(source,pattern);
 }
 assert.match(css,/border:0;border-radius:22% \/ 44%/);
 assert.match(css,/radial-gradient\(circle at 30% 20%,#c9aeff,#8951dd 65%,#6030a6\)/);
});
