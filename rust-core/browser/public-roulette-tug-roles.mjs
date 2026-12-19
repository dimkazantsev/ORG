import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';

export function auditMixedWire(method,data){
 if(method==='qwiz_party_arcade_read'&&data.mode==='tug'){
  return {mixTug:data.teams?.map(t=>[t.taps,t.points,t.members,t.active]),voteMembers:data.vote?.team_members};
 }
 return {};
}

export async function playRouletteTug({host,phone,other,third,screen,seen,control,submissions,phase,visible,wait,questions,subscriptions,frames}){
 const actors=[phone,other,third],roles=['player','player2','player3'];
 const count=method=>seen.filter(x=>x.method===method);
 const hostTitle=name=>host.locator('#livePhase').filter({hasText:name}).waitFor({state:'visible',timeout:36000});
 const next=async expected=>{
  const before=control('next');await host.locator('#liveNext').click();
  await wait(()=>control('next')===before+1,'host Next did not reach mixed Rust');await phase(host,expected);
 };
 const answer=async i=>{
  const {prompt,choice}=questions[i];
  await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:22000});
  for(const p of actors)await p.locator('#gameContent').filter({hasText:prompt}).locator('[data-answer="'+choice+'"]').click({timeout:17000});
  await wait(()=>submissions().length===(i+1)*3,'original clients did not answer the ordinary question');await phase(host,'result');
 };
 const terminal=createInterface({input:process.stdin});const lines=terminal[Symbol.asyncIterator]();
 const barrier=async name=>{console.log(name);const line=await lines.next();assert.equal(line.done,false);return JSON.parse(line.value);};
 try{
  await answer(0);await next('intermission');await visible(screen,'.projection-round-results');await next('intermission');
  const before=control('next');
  await Promise.all([hostTitle('Русская рулетка'),...[...actors,screen].map(p=>p.locator('[data-roulette-stage="intro"]').first().waitFor({state:'visible',timeout:24000}))]);
  assert.equal(await screen.locator('.roulette-cell.is-red,[data-roulette-pick]').count(),0);
  await Promise.all([...actors,screen].map(p=>p.locator('[data-roulette-stage="betting"]').first().waitFor({state:'visible',timeout:23000})));
  const slots=await barrier('QWIZ_TEST_MIXED_ROULETTE');assert.equal(slots.length,3);
  for(const [i,p] of actors.entries())await p.locator('[data-roulette-pick="'+slots[i]+'"]').click();
  await Promise.all([...actors,screen].map(p=>p.locator('[data-roulette-stage="result"]').first().waitFor({state:'visible',timeout:20000})));
  assert.match(await phone.locator('.roulette-verdict').innerText(),/УБИТ/);
  for(const p of [other,third])assert.match(await p.locator('.roulette-verdict').innerText(),/ВЫЖИЛ/);
  assert.deepEqual(count('qwiz_roulette_pick').map(x=>x.role),roles);
  assert.ok(seen.every(r=>!r.rouletteLeak));
  const tap=p=>p.locator('[data-arcade-root="tug"] [data-arcade-tap]:enabled');
  const projectedTug=screen.locator('[data-arcade-root="tug"]');
  await Promise.all([hostTitle('Тап-баттл'),projectedTug.locator('.arcade-projection-tap-button').waitFor({state:'visible',timeout:36000}),
   ...[other,third].map(p=>tap(p).waitFor({state:'visible',timeout:36000}))]);
  assert.equal(await projectedTug.locator('[data-arcade-ranks]:visible,[data-arcade-tap]').count(),0);
  await visible(phone,'#gameContent .roulette-skip');assert.equal(await phone.locator('[data-arcade-tap]:enabled').count(),0);
  const framesBefore=frames.filter(x=>x.role==='player').length,socketBefore=subscriptions.filter(x=>x.role==='player').length;
  await phone.evaluate(()=>window.__rustDropSocket());
  await wait(()=>frames.filter(x=>x.role==='player').length>framesBefore&&subscriptions.filter(x=>x.role==='player').length>socketBefore,'skipped client did not resume room events');
  await visible(phone,'#gameContent .roulette-skip');assert.equal(await phone.locator('[data-arcade-tap]:enabled').count(),0);
  assert.equal(await barrier('QWIZ_TEST_MIXED_SKIPPED_TAP'),true);
  for(const [p,n] of [[other,5],[third,3]])await tap(p).evaluate((b,times)=>{for(let i=0;i<times;i++)b.click();},n);
  await wait(()=>count('qwiz_arcade_tap_once').length===2,'two eligible tap batches not accepted');
  assert.deepEqual(count('qwiz_arcade_tap_once').map(r=>[r.role,r.tapCount,r.tapOk]),[['player2',5,true],['player3',3,true]]);
  const vote=(p,choice)=>p.locator('dialog[open] [data-boost-choice="'+choice+'"]');
  await Promise.all([other,third].map(p=>vote(p,'support').waitFor({state:'visible',timeout:43000})));
  await wait(()=>seen.some(r=>r.role==='player2'&&r.vote==='strategy'&&r.voteMembers===2),'ballot roster must exclude skipped member');
  assert.equal(await phone.locator('dialog[open] [data-boost-choice]').count(),0);
  assert.equal(await barrier('QWIZ_TEST_MIXED_SKIPPED_VOTE'),true);
  assert.ok(seen.some(r=>r.mixTug?.some(t=>t[0]===8&&t[1]===2.7&&t[2]===3&&t[3]===2)),'adaptive rank must keep skipped member at zero in the denominator');
  for(const p of [other,third])await vote(p,'support').click({timeout:12000});
  await wait(()=>count('qwiz_vote_boost').filter(r=>r.status===200&&r.args.p_choice==='support').length===2,'second strategy vote has not committed');
  assert.equal(await barrier('QWIZ_TEST_MIXED_OPTIONS'),true);
  // The unchanged arcade poll can hold the pre-ballot 6200 ms cadence in
  // its closure, then stretch it up to 6.5x for the 60-second ballot.
  const optionStart=Date.now();
  const visibility=await Promise.all([other,third].map(p=>p.evaluate(()=>document.visibilityState)));
  assert.deepEqual(visibility,['visible','visible']);
  try{
   await Promise.all([other,third].map(p=>p.locator('dialog[open] [data-boost-choice="headstart"]:enabled').waitFor({state:'visible',timeout:46000})));
  }catch(error){
   console.error(JSON.stringify({optionWait:Date.now()-optionStart,visibility,wire:seen.filter(r=>['player2','player3'].includes(r.role)&&r.vote).slice(-20).map(r=>[r.role,r.vote,r.voteMembers])}));
   throw error;
  }
  const optionWait=Date.now()-optionStart;
  for(const p of [other,third])await vote(p,'headstart').click({timeout:6000});
  await wait(()=>count('qwiz_vote_boost').length===4&&count('qwiz_vote_boost').every(r=>r.status===200),'four legal ballot votes were not accepted');
  assert.equal(await phone.locator('dialog[open] [data-boost-choice]').count(),0);
  assert.deepEqual(count('qwiz_vote_boost').map(x=>x.role),['player2','player3','player2','player3']);
  const tugStats=screen.locator('.projection-round-results').filter({hasText:'Тап-баттл · нажатия команды'});
  await tugStats.locator('.team-matrix-score').first().waitFor({state:'visible',timeout:22000});
  assert.equal((await tugStats.locator('.team-matrix-score').first().textContent()).trim(),'5');
  assert.match(await tugStats.getByRole('region',{name:'Личные результаты'}).innerText(),/Личные результаты смотрите в игре на своём устройстве/);
  const projectorData=seen.find(r=>r.role==='projector'&&r.tugStats);
  assert.deepEqual(projectorData?.tugStats,[[5,2.7]]);
  assert.ok(seen.every(r=>!r.exposedOwn&&!(r.role==='projector'&&r.tugPrivateRows>0)));
  await host.locator('#liveConsole[data-host-phase="countdown"]').waitFor({state:'visible',timeout:26000});
  assert.equal(control('next'),before,'bonus chain should not require host control to move across');
  await answer(1);
  assert.equal(await phone.locator('#gameContent .roulette-skip:visible').count(),0);
  await next('intermission');await visible(screen,'.projection-round-results');await next('finished');await visible(screen,'.projection-finale');
  assert.equal((await screen.locator('.projection-finale .finale-rank-score').first().textContent()).trim(),'77');
  assert.equal(count('org_next_join').length,3);assert.equal(count('qwiz_prepare_room').length,1);
  assert.equal(count('qwiz_arcade_tap_once').length,2);assert.equal(count('qwiz_roulette_pick').length,3);
  return 'PUBLIC_ANSWER_BROWSER_ROULETTE_TUG original_roles=3 players=3 restored=1 skip_tug=1 projector_tug_private=1 skip_after_reconnect=1 adaptive_rank=2.7 taps=8 baseline_members=3 ballot_voters=2 headstart=12 final_team_score=77 vote_visible=2 option_wait_ms='+optionWait;
 }finally{terminal.close();}
}
