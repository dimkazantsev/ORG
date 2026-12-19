import assert from 'node:assert/strict';

export function auditTugWire(method,data,role){
 if(method==='qwiz_arcade_tap_once')return {tapOk:data.ok===true,tapReplay:data.duplicate===true,tapCount:data.count,batchId:data.batch_id};
 if(method==='qwiz_party_projection_read'&&data.round_results?.mode==='tug'){
  const r=data.round_results;
  return {tugStats:r.teams?.map(t=>[t.score,t.metric]),tugPrivateRows:r.players?.length??0};
 }
 if(method!=='qwiz_party_arcade_read'||data.mode!=='tug')return {};
 return {tugRunning:data.running===true,tugRank:Array.isArray(data.teams)?data.teams.map(t=>t.taps):null,
  exposedOwn:role==='projector'&&data.mine!=null};
}

export async function playTug({host,phone,other,screen,seen,control,submissions,phase,visible,wait,questions,subscriptions,frames}){
 const writes=()=>seen.filter(r=>r.method==='qwiz_arcade_tap_once');
 const tugReads=()=>seen.filter(x=>x.tugRunning!==undefined);
 const waitPhase=(name,timeout=17000)=>host.locator('#liveConsole[data-host-phase="'+name+'"]').waitFor({state:'visible',timeout});
 const next=async expected=>{
  const before=control('next');await host.locator('#liveNext').click();
  await wait(()=>control('next')===before+1,'host Next did not reach Rust');
  await phase(host,expected);
 };
 const answer=async (i,count)=>{
  const {prompt,choice}=questions[i];
  await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:18000});
  for(const p of [phone,other])await p.locator('#gameContent').filter({hasText:prompt}).locator('[data-answer="'+choice+'"]').click({timeout:15000});
  await wait(()=>submissions().length===count,'unexpected ordinary answer count');
  await phase(host,'result');
 };
 const ordinaryEnd=async()=>{await next('intermission');await visible(screen,'.projection-round-results');};
 await answer(0,2);assert.equal(writes().length,0);
 await ordinaryEnd();await next('intermission');
 await host.locator('#livePhase').filter({hasText:'Тап-баттл'}).waitFor({state:'visible',timeout:12000});
 const begin=control('next');
 const tap=p=>p.locator('[data-arcade-root="tug"] [data-arcade-tap]:enabled');
 await Promise.all([tap(phone).waitFor({state:'visible',timeout:24000}),tap(other).waitFor({state:'visible',timeout:24000})]);
 await visible(screen,'[data-arcade-root="tug"] .arcade-projection-tap-button');
 assert.equal(await host.locator('[data-arcade-tap]:enabled').count(),0);
 assert.equal(await screen.locator('[data-arcade-tap]').count(),0);
 assert.equal(await screen.locator('[data-arcade-ranks]:visible').count(),0);
 const packet=async (p,count)=>tap(p).evaluate((b,n)=>{for(let i=0;i<n;i++)b.click();},count);
 await packet(phone,3);
 await wait(()=>writes().some(r=>r.role==='player'&&r.lostTestAck),'test-only ACK outage never happened');
 const prev=frames.filter(x=>x.role==='player').length,socket= subscriptions.filter(x=>x.role==='player').length;
 await phone.evaluate(()=>window.__rustDropSocket());
 await packet(other,2);
 await wait(()=>frames.filter(x=>x.role==='player').length>prev&&subscriptions.filter(x=>x.role==='player').length>socket,'original client did not resume events');
 await wait(()=>writes().length===3&&writes().some(r=>r.role==='player'&&r.tapReplay),'client did not retry the same committed batch');
 assert.equal(writes().filter(r=>r.lostTestAck).length,1);
 const mine=writes().filter(r=>r.role==='player'),peer=writes().filter(r=>r.role==='player2');
 assert.deepEqual(mine.map(r=>r.tapCount),[3,3]);assert.equal(peer.length,1);assert.equal(peer[0].tapCount,2);
 assert.deepEqual(mine[0].args,mine[1].args);assert.equal(mine[0].tapReplay,false);assert.equal(mine[1].tapReplay,true);
 assert.notEqual(mine[0].batchId,peer[0].batchId);
 assert.ok(writes().every(r=>r.tapOk&&r.status===200&&Object.keys(r.args).sort().join(',')==='p_batch,p_count,p_room'&&r.batchId===r.args.p_batch));
 assert.ok(tugReads().every(r=>!r.exposedOwn));
 const stats=screen.locator('.projection-round-results').filter({hasText:'Тап-баттл · нажатия команды'});
 await stats.locator('.team-matrix-score').first().waitFor({state:'visible',timeout:42000});
 assert.equal((await stats.locator('.team-matrix-score').first().textContent()).trim(),'5');
 const shown=seen.find(r=>r.role==='projector'&&r.tugStats);
 assert.deepEqual(shown?.tugStats,[[5,5]]);assert.equal(shown?.tugPrivateRows,0);
 await waitPhase('countdown',24000);assert.equal(control('next'),begin,'Tug should return automatically');
 await answer(1,4);await ordinaryEnd();await next('finished');await visible(screen,'.projection-finale');
 assert.equal(await screen.locator('.projection-finale .finale-rank-score').first().textContent(),'45');
 assert.equal(writes().length,3);assert.equal(seen.filter(x=>x.method==='qwiz_prepare_room').length,1);
 return 'PUBLIC_ANSWER_BROWSER_TUG original_roles=3 players=2 retry_same_id=1 recorded_batches=2 taps=5 ordinary_answers=4 final_team_score=45';
}
