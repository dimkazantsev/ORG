// Exercise the fictional mini-game on the original role pages. The fixture
// runner selects two test inputs; answer outcomes come from the Rust server.
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';

export function auditRouletteWire(method,data,role){
 if(method==='qwiz_roulette_pick')return {pickOk:data.ok===true};
 if(method==='qwiz_party_state_read'||method==='qwiz_party_projection_read')
  return {rouletteLead:data.activity?.settings?.queued_settings?.arcade_mode==='blitz',rouletteSkip:data.roulette_skip};
 if(method!=='qwiz_party_arcade_read'||!data.roulette)return {};
 const r=data.roulette,own=['player','player2'].includes(role);
 return {rouletteStage:r.stage,rouletteCount:r.accepted,rouletteSlot:r.my_pick,
  rouletteNow:Date.parse(data.server_now),rouletteEnds:Date.parse(data.ends_at),
  rouletteLeak:data.mode!=='blitz'||!['intro','betting','result'].includes(r.stage)||
   (r.stage!=='result'&&(r.blocked_slots!=null||r.my_result!=null||r.survived!=null||r.eliminated!=null))||
   (!own&&(r.my_pick!=null||r.my_result!=null||r.can_pick===true))};
}

export async function playRoulette({host,phone,other,screen,seen,control,submissions,phase,visible,wait,questions,subscriptions,frames}){
 const by=method=>seen.filter(r=>r.method===method);
 const reads=()=>by('qwiz_party_arcade_read').filter(r=>r.rouletteStage);
 const picks=()=>by('qwiz_roulette_pick');
 const stage=(page,name,timeout=17000)=>page.locator('.roulette-game[data-roulette-stage="'+name+'"]').first().waitFor({state:'visible',timeout});
 const next=async expected=>{
  const before=control('next');await host.locator('#liveNext').click();
  await wait(()=>control('next')===before+1,'host Next did not reach Rust');
  await phase(host,expected);
 };
 const answer=async (i,players,count)=>{
  const {prompt,choice}=questions[i];
  await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:18000});
  for(const p of players)await p.locator('#gameContent').filter({hasText:prompt}).locator('[data-answer="'+choice+'"]').click({timeout:15000});
  await wait(()=>submissions().length===count,'unexpected ordinary answer count');
  await phase(host,'result');
 };
 const ordinaryEnd=async()=>{await next('intermission');await visible(screen,'.projection-round-results');};
 await answer(0,[phone,other],2);
 assert.equal(reads().length,0);
 await ordinaryEnd();await next('intermission');
 await host.locator('#livePhase').filter({hasText:'Русская рулетка'}).waitFor({state:'visible',timeout:8000});
 await Promise.all([stage(phone,'intro',26000),stage(other,'intro',26000),stage(screen,'intro',26000)]);
 const voluntaryNext=control('next');
 assert.equal(await phone.locator('[data-roulette-pick]:visible').count(),0);
 assert.equal(await screen.locator('[data-roulette-pick]:visible,.roulette-cell.is-red:visible').count(),0);
 await Promise.all([stage(phone,'betting'),stage(other,'betting'),stage(screen,'betting')]);
 for(const page of [phone,other])assert.equal(await page.locator('[data-roulette-pick]:visible').count(),8);
 assert.equal(await screen.locator('[data-roulette-pick]:visible,.roulette-cell.is-red:visible').count(),0);
 assert.equal(await host.locator('[data-roulette-pick]:visible').count(),0);
 const originalDeadline=reads().find(r=>r.role==='projector'&&r.rouletteStage==='betting')?.rouletteEnds;
 assert.ok(Number.isFinite(originalDeadline));
 const terminal=createInterface({input:process.stdin});
 const lines=terminal[Symbol.asyncIterator]();
 const testBarrier=async label=>{
  console.log(label);
  const line=await lines.next();assert.equal(line.done,false);
  return JSON.parse(line.value);
 };
 try {
  const slots=await testBarrier('QWIZ_TEST_ROULETTE_INPUTS');
  assert.equal(slots.length,2);assert.notEqual(slots[0],slots[1]);
  const chosen=(page,i)=>page.locator('[data-roulette-pick="'+slots[i]+'"]');
  await chosen(phone,0).click();
  await wait(()=>picks().length===1&&picks()[0].pickOk,'first player pick not persisted');
  await wait(()=>reads().some(r=>r.role==='player'&&r.rouletteSlot===slots[0]),'persistent first choice not visible to owner');
  const socketBefore=subscriptions.filter(r=>r.role==='player').length,frameBefore=frames.filter(r=>r.role==='player').length;
  await phone.evaluate(()=>window.__rustDropSocket());
  await wait(()=>subscriptions.filter(r=>r.role==='player').length>socketBefore&&frames.filter(r=>r.role==='player').length>frameBefore,'participant did not resume live updates');
  assert.equal(await chosen(phone,0).getAttribute('aria-pressed'),'true');
  assert.equal(await other.locator('[data-roulette-pick][aria-pressed=true]:visible').count(),0);
  assert.equal(picks().length,1);
  await chosen(other,1).click();
  await wait(()=>picks().length===2&&picks()[1].pickOk,'second player pick not persisted');
  await Promise.all([stage(phone,'result'),stage(other,'result'),stage(screen,'result')]);
  assert.equal(control('next'),voluntaryNext,'settlement should not require another host action');
  assert.match(await phone.locator('.roulette-verdict').innerText(),/УБИТ/);
  assert.match(await other.locator('.roulette-verdict').innerText(),/ВЫЖИЛ/);
  assert.equal(await screen.locator('.roulette-totals b').allTextContents().then(x=>x.join(',')),'1,1');
  assert.equal(await screen.locator('.roulette-verdict,[data-roulette-pick]:visible').count(),0);
  assert.ok(reads().every(r=>!r.rouletteLeak));
  const publicResult=reads().find(r=>r.role==='projector'&&r.rouletteStage==='result');
  assert.ok(publicResult?.rouletteNow<originalDeadline,'all picks must settle before the original deadline');
  assert.ok(!reads().some(r=>r.role==='player2'&&r.rouletteSlot===slots[0]));
  assert.deepEqual(picks().map(x=>x.role),['player','player2']);
  assert.ok(picks().every(r=>r.status===200&&Object.keys(r.args).sort().join(',')==='p_card,p_room,p_slot'));
  // The transient bonus statistics require no host command in this fixture.
  // Wait for the authoritative edge rather than racing that transient screen.
  await host.locator('#liveConsole[data-host-phase="countdown"]').waitFor({state:'visible',timeout:22000});
  assert.equal(control('next'),voluntaryNext);
  await screen.locator('#projectionMain').getByText(questions[1].prompt,{exact:true}).first().waitFor({state:'visible',timeout:18000});
  await visible(phone,'#gameContent .roulette-skip');
  assert.equal(await phone.locator('#gameContent [data-answer]:visible').count(),0);
  assert.equal(await testBarrier('QWIZ_TEST_ROULETTE_SKIPPED'),true);
  await answer(1,[other],3);await ordinaryEnd();
  await wait(()=>seen.some(r=>r.role==='player'&&r.phase==='intermission'&&r.activity==='round_stats'&&r.rouletteSkip===true),'skip must persist through the skipped round statistics');
  await visible(phone,'#gameContent .roulette-skip');
  await next('countdown');
  await answer(2,[phone,other],5);
  assert.equal(await phone.locator('#gameContent .roulette-skip:visible').count(),0);
  await ordinaryEnd();await next('finished');await visible(screen,'.projection-finale');
  assert.equal(await screen.locator('.projection-finale .finale-rank-score').first().textContent(),'50');
  assert.deepEqual(submissions().map(x=>x.args.p_payload.expected_question_index).sort(),[0,0,1,2,2]);
  assert.equal(by('org_next_join').length,2);assert.equal(picks().length,2);
  assert.equal(by('qwiz_prepare_room').length,1);assert.equal(control('start'),1);
  return 'PUBLIC_ANSWER_BROWSER_ROULETTE original_roles=3 players=2 private_picks=2 reconnect=1 early_finish=1 eliminated=1 skip_cards=1 skip_stats=1 server_skip_guard=1 rejected_nonplayers=3 restored=1 ordinary_writes=5 final_team_score=50';
 } finally {terminal.close();}
}
