// Actual role pages and audio worklet. Only getUserMedia's input is a
// generated stream; the application owns consent, timer, capture and writes.
import assert from 'node:assert/strict';

export const noiseMethods=['qwiz_noise_snapshot','qwiz_noise_claim','qwiz_noise_submit'];

export function attachSyntheticMic(){
 const trace={calls:0,tracks:[]};
 window.__rustNoiseMic=trace;
 Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async config=>{
  if(config.video!==false||!config.audio)throw Error('unauthorized capture options');
  trace.calls++;
  const sourceCtx=new AudioContext(),oscillator=sourceCtx.createOscillator(),gain=sourceCtx.createGain();
  const output=sourceCtx.createMediaStreamDestination();
  oscillator.frequency.value=400;
  // Controlled, non-clipping low/high cycles exercise the real worklet and
  // UI meter without opening any physical microphone or network connection.
  const t0=sourceCtx.currentTime;
  for(let i=0;i<60;i++)gain.gain.setValueAtTime(i%2?.070:.007,t0+i*.6);
  oscillator.connect(gain);gain.connect(output);oscillator.start();await sourceCtx.resume();
  const track=output.stream.getAudioTracks()[0];trace.tracks.push(track);
  window.addEventListener('pagehide',()=>{oscillator.stop();void sourceCtx.close();},{once:true});
  return output.stream;
 }});
}
const keys=['attempt','cancelled','mode','now','paused','rating','seconds','settle_ms','start','teams'];
export function auditNoiseWire(method,data){
 if(method!=='qwiz_noise_snapshot'||!data?.attempt)return {};
 return {noiseMode:data.mode,noiseAttempt:data.attempt,
  noiseLeak:Object.keys(data).sort().join(',')!==keys.join(',')||
    !data.teams?.every(t=>Object.keys(t).sort().join(',')==='id,name')||
    (Array.isArray(data.rating)&&!data.rating.every(t=>Object.keys(t).sort().join(',')==='id,name,score,total,valid')),
  noiseRating:data.rating,seconds:data.seconds,settle:data.settle_ms,
  elapsed:Date.parse(data.now)-Date.parse(data.start)};
}
export async function playNoise({mode,host,phone,other,screen,seen,control,submissions,phase,visible,wait,questions,subscriptions,frames}){
 const requests=method=>seen.filter(x=>x.method===method);
 const noiseWrites=()=>requests('qwiz_noise_submit');
 const reads=()=>requests('qwiz_noise_snapshot');
 const micCount=p=>p.evaluate(()=>window.__rustNoiseMic.calls);
 const snapshotCount=()=>Object.fromEntries(['host','player','player2','projector'].map(role=>[role,reads().filter(r=>r.role===role).length]));
 // Original editor Launch creates one team, with two participants in this lane.
 const hosts=[host,screen,phone,other],receiptCount=mode==='hall'?1:2;
 const answer=async i=>{
  const {prompt,choice}=questions[i];
  await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:18000});
  for(const p of [phone,other]){
   await p.locator('#gameContent').filter({hasText:prompt}).locator('[data-answer="'+choice+'"]').click({timeout:17000});
  }
  await wait(()=>submissions().length===(i+1)*2,'ordinary answers not both accepted');
  await phase(host,'result');
 };
 const next=async expected=>{
  const old=control('next');await host.locator('#liveNext').click();
  await wait(()=>control('next')===old+1,'host Next did not reach Rust');await phase(host,expected);
 };
 await answer(0);
 assert.equal(reads().length,0);
 assert.deepEqual(await Promise.all(hosts.map(micCount)),[0,0,0,0]);
 await next('intermission');await visible(screen,'.projection-round-results');
 await next('intermission');
 await Promise.all(hosts.map(p=>visible(p,'.noise-round')));
 // Read/poll redaction and displayed initial rules must precede capture.
 await wait(()=>reads().some(r=>r.role==='projector'&&r.noiseMode===mode),'missing active projector Noise snapshot');
 assert.deepEqual(await Promise.all(hosts.map(micCount)),[0,0,0,0]);
 const capturePages=mode==='hall'?[host]:[phone,other];
 await Promise.all(capturePages.map(p=>p.locator('.noise-round [data-noise-allow]').first().click({timeout:16000})));
 // All twelve displayed bars must be real DOM bars. Ignore their initial
 // placeholder heights; two nonzero ranges must be simultaneously visible.
 await Promise.all(capturePages.map(p=>p.waitForFunction(()=>{
  const visual=document.querySelector('.noise-round [data-noise-visual]');
  if(!visual||!visual.getBoundingClientRect().height)return false;
  const levels=Array.from(visual.querySelectorAll('.noise-meter i'),i=>parseFloat(i.style.getPropertyValue('--level')));
  return levels.length===12&&levels.every(h=>Number.isFinite(h)&&h>.08)&&Math.max(...levels)-Math.min(...levels)>.12;
 },undefined,{timeout:15000})));
 if(mode==='hall')await wait(()=>requests('qwiz_noise_claim').some(r=>r.role==='host'&&r.accepted),'hall microphone did not acquire the original claim');
 assert.equal(await screen.locator('.noise-round [data-noise-allow]:visible').count(),0);
 if(mode==='devices')assert.equal(await host.locator('.noise-round [data-noise-allow]:visible').count(),0);
 if(mode==='hall'){
  await screen.locator('.noise-round').getByText('Тишина в аудитории',{exact:true}).first().waitFor({state:'visible',timeout:24000});
 }else await screen.locator('.noise-round').getByText('Сохраняйте тишину',{exact:true}).first().waitFor({state:'visible',timeout:24500});
 // Both one-team lanes finish measurement at 25s, then settle for 5s. Do not
 // time-warp the browser or database. Expect counts-only writes, no retries.
 await screen.locator('.noise-round.projection-round-results [data-noise-ranks]').waitFor({state:'visible',timeout:30000});
 await wait(()=>reads().some(r=>r.role==='projector'&&r.noiseRating?.length===1),'no settled ranking from Rust');
 assert.equal(noiseWrites().length,receiptCount);
 assert.ok(noiseWrites().every(r=>r.status===200&&r.accepted&&Object.keys(r.args).sort().join(',')==='p_attempt,p_instance,p_observed,p_quiet,p_slot'));
 assert.ok(noiseWrites().every(r=>Number.isInteger(r.args.p_quiet)&&Number.isInteger(r.args.p_observed)&&
  r.args.p_quiet>=0&&r.args.p_quiet<=r.args.p_observed&&r.args.p_observed>=23&&r.args.p_observed<=25));
 assert.deepEqual(noiseWrites().map(x=>x.role).sort(),mode==='hall'?['host']:['player','player2']);
 assert.deepEqual(noiseWrites().map(x=>x.args.p_slot).sort(),mode==='hall'?[0]:[0,0]);
 assert.equal(requests('qwiz_noise_claim').length,mode==='hall'?1:0);
 const snapshot=reads().find(r=>r.role==='projector'&&r.noiseRating?.length===1);
 assert.ok(snapshot.noiseRating.every(r=>r.valid===receiptCount&&r.total===receiptCount&&Number.isFinite(r.score)&&r.score>=0&&r.score<=100));
 const winner=snapshot.noiseRating[0];
 const printed=Number(winner.score).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
 await Promise.all(hosts.map(async p=>{
  const row=p.locator('.noise-round [data-noise-ranks] .noise-rank').filter({hasText:winner.name});
  await row.locator('b').filter({hasText:printed}).waitFor({state:'visible',timeout:5500});
  assert.equal((await row.locator('b').textContent()).trim(),printed);
 }));
 assert.equal(snapshot.seconds,5);assert.equal(snapshot.settle,5000);
 const resultsAt=30000;
 assert.ok(reads().filter(r=>r.noiseMode&&r.elapsed<resultsAt-1).every(r=>r.noiseRating===null),'rating exposed before all settling windows');
 assert.ok(reads().filter(r=>r.noiseMode).every(r=>!r.noiseLeak));
 assert.equal(new Set(reads().map(r=>r.noiseAttempt).filter(Boolean)).size,1);
 assert.deepEqual(await Promise.all(hosts.map(micCount)),mode==='hall'?[1,0,0,0]:[0,0,1,1]);
 assert.ok(await phone.evaluate(()=>window.__rustNoiseMic.tracks.every(t=>t.readyState==='ended')));
 assert.ok(await host.evaluate(()=>window.__rustNoiseMic.tracks.every(t=>t.readyState==='ended')));
 assert.ok(await other.evaluate(()=>window.__rustNoiseMic.tracks.every(t=>t.readyState==='ended')));
 const countBefore=control('next'),sockets=subscriptions.filter(s=>s.role==='player').length,
  received=frames.filter(f=>f.role==='player').length;
 await phone.evaluate(()=>window.__rustDropSocket());
 await wait(()=>subscriptions.filter(s=>s.role==='player').length>sockets&&frames.filter(f=>f.role==='player').length>received,
  'original participant did not receive a resumed event page');
 await phase(host,'countdown');
 assert.equal(control('next'),countBefore,'Noise must return to the next normal card automatically');
 await screen.locator('#projectionMain').getByText(questions[1].prompt,{exact:true}).first().waitFor({state:'visible',timeout:18000});
 for(const p of [phone,other])await p.locator('#gameContent').filter({hasText:questions[1].prompt}).locator('[data-answer="'+questions[1].choice+'"]').waitFor({state:'visible',timeout:15000});
 const settledReadCounts=snapshotCount();
 await answer(1);
 assert.deepEqual(snapshotCount(),settledReadCounts,'Noise must stop polling in the ordinary card');
 await next('intermission');await visible(screen,'.projection-round-results');
 await next('finished');await visible(screen,'.projection-finale');
 const score=await screen.locator('.projection-finale .finale-rank-score').first().textContent();
 assert.equal(score,'40');assert.equal(noiseWrites().length,receiptCount);
 assert.deepEqual(submissions().map(x=>x.args.p_payload.expected_question_index).sort(),[0,0,1,1]);
 assert.equal(requests('org_next_join').length,2);assert.equal(requests('qwiz_prepare_room').length,1);assert.equal(control('start'),1);
 return 'PUBLIC_ANSWER_BROWSER_NOISE '+mode+' original_roles=3 players=2 synthetic_mic=1 live_bars=12 distinct_levels=1 rating_rows=4 ordinary_writes=4 noise_writes='+receiptCount+' reconnect=1 auto_next=1 final_team_score=40 snapshots='+JSON.stringify(settledReadCounts);
}