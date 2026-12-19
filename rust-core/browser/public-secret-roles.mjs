// Isolated test driver for the existing three role pages. Observe the same
// four visible symbols as a player; never inject or expose the stored key.
import assert from 'node:assert/strict';

export function auditSecretWire(method, data, role) {
 const s=method==='qwiz_secret_code_state'?data:data?.secret_code;
 if(!s?.phase)return data?.activity?.type==='card_intro'?{introLead:data.activity.settings?.lead_seconds}:{};
 return {secretPhase:s.phase,secretMine:s.my_points??null,prepareMs:s.ready_ms,symbolMs:s.show_ms,
  secretLeak:('code' in s||'answer' in s||
   (s.phase!=='show'&&(s.symbol!=null||s.index!=null))||
   (s.phase!=='result'&&(s.solution!=null||s.my_points!=null||s.my_exact!=null))||
   (role==='projector'&&(s.my_points!=null||s.my_exact!=null||s.submitted===true)))};
}

export async function playSecret({host,phone,screen,seen,control,submissions,phase,visible,wait,questions,subscriptions,negativeProbe}) {
 const requests=m=>seen.filter(x=>x.method===m);
 const write=()=>requests('qwiz_secret_code_submit');
 const count=action=>seen.filter(x=>x.method==='qwiz_party_control_checked'&&x.args.p_action===action);
 const submitQuestion=async i=>{
  const {prompt,choice}=questions[i];
  await screen.locator('#projectionMain').getByText(prompt,{exact:true}).first().waitFor({state:'visible',timeout:14000});
  await phone.locator('#gameContent').filter({hasText:prompt}).locator('[data-answer="'+choice+'"]').click({timeout:14000});
  await wait(()=>submissions().length===i+1,'ordinary answer on secret timeline did not persist');
  await phase(host,'result');
 };
 const next=async expected=>{
  const n=control('next');await host.locator('#liveNext').click();
  await wait(()=>control('next')===n+1,'host Next did not reach Rust');await phase(host,expected);
 };
 await submitQuestion(0);
 await next('intermission');await visible(screen,'.projection-round-results');
 for(const page of [phone,screen])await page.evaluate(()=>{
  window.__testSecretFrames={};
  const remember=()=>{
   const node=document.querySelector('[data-secret-stage][data-secret-state="show"] [data-secret-symbol]');
   if(node?.dataset.symbolFrame)window.__testSecretFrames[node.dataset.symbolFrame]=node.textContent.trim();
  };
  remember();new MutationObserver(remember).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
 });
 await next('intermission');
 await Promise.all([visible(phone,'#playerCountdown'),visible(screen,'#countdownNumber'),visible(screen,'[data-mini-rules="sequence_memory"]')]);
 await wait(()=>seen.some(x=>x.role==='host'&&x.introLead===10),'single ten-second rules not delivered');
 const controlsBeforeAuto=control('next');
 await Promise.all([phone,screen].map(page=>page.locator('[data-secret-stage][data-secret-state="show"]').first()
   .waitFor({state:'visible',timeout:32000})));
 assert.equal((await negativeProbe(['red','blue','yellow','green'])).status,409,'cannot answer during display');
 const stage=phone.locator('[data-secret-stage][data-secret-state="answer"]').first();
 await stage.waitFor({state:'visible',timeout:28000});
 await screen.locator('[data-secret-stage][data-secret-state="answer"]').first().waitFor({state:'visible',timeout:8000});
 const [playerFrames,publicFrames]=await Promise.all([phone,screen].map(page=>page.evaluate(()=>window.__testSecretFrames)));
 assert.equal(control('next'),controlsBeforeAuto,'the rules must expire without a second click');
 assert.ok(seen.some(x=>x.role==='player'&&x.secretPhase==='show'&&x.prepareMs===5000&&x.symbolMs===4000),'expected 5s prepare, 16s total symbol show');
 const glyphs={'🔴':'red','🔵':'blue','🟡':'yellow','🟢':'green'};
 assert.deepEqual(Object.keys(playerFrames),['1','2','3','4']);assert.deepEqual(playerFrames,publicFrames);
 const code=Object.values(playerFrames).map(x=>glyphs[x]);assert.ok(code.every(Boolean));
 assert.equal(await screen.locator('[data-secret-submit],[data-secret-choice]').count(),0);
 const sockets=subscriptions.filter(x=>x.role==='player').length;
 await phone.reload({waitUntil:'domcontentloaded'});
 await stage.waitFor({state:'visible',timeout:10000});
 await wait(()=>subscriptions.filter(x=>x.role==='player').length>sockets,'original phone did not reconnect');
 const choice=x=>phone.locator('#gameContent [data-secret-choice="'+x+'"]');
 const confirm=phone.locator('#gameContent [data-secret-submit]');
 assert.equal(await confirm.isDisabled(),true);
 await choice(code[0]).click();await phone.locator('[data-secret-undo]').click();
 assert.equal(await phone.locator('.arcade-secret-slot.filled').count(),0);
 for(const x of code)await choice(x).click();
 assert.equal(await confirm.isEnabled(),true);assert.equal(write().length,0);
 assert.equal((await negativeProbe([code[0]])).status,400,'incomplete code cannot be recorded');
 await confirm.click();
 await wait(()=>write().length===1&&write()[0].status===200,'secret confirmation did not succeed');
 assert.deepEqual(write()[0].args.p_answer,code);
 await wait(()=>seen.some(x=>x.role==='projector'&&x.vote==='strategy'),'projector did not see strategy stage');
 await wait(()=>seen.some(x=>x.role==='player'&&x.secretPhase==='result'&&x.secretMine===10),'private result not delivered');
 assert.equal(seen.some(x=>x.secretLeak),false);
 assert.equal(await screen.getByText('Ваш результат:',{exact:false}).count(),0);
 assert.equal((await negativeProbe(code)).status,409,'settled round cannot accept a replay');
 const strategy=phone.locator('dialog[open] [data-boost-choice="support"]');
 await strategy.click({timeout:12000});
 const beforeClose=await host.evaluate(()=>state.room.control_revision);
 await phone.locator('dialog[open] [data-boost-choice="headstart"]').click({timeout:12000});
 await wait(()=>requests('qwiz_vote_boost').length===2,'second ballot missing');
 assert.deepEqual(requests('qwiz_vote_boost').map(x=>[x.status,x.args.p_choice]),[[200,'support'],[200,'headstart']]);
 const pos=seen.lastIndexOf(requests('qwiz_vote_boost')[1]);
 await wait(async()=>{const rev=await host.evaluate(()=>state.room.control_revision);return rev!==beforeClose&&
  seen.slice(pos+1).some(x=>x.method==='qwiz_party_state_read'&&x.role==='host'&&x.revision===rev);},'host missed ballot revision');
 await next('countdown');await submitQuestion(1);
 await next('intermission');await visible(screen,'.projection-round-results');await next('finished');await visible(screen,'.projection-finale');
 assert.equal(await screen.locator('.projection-finale .finale-rank-score').first().textContent(),'42');
 assert.equal(requests('qwiz_prepare_room').length,1);assert.equal(requests('org_next_join').length,1);
 assert.equal(count('start').length,1);assert.equal(write().length,1);assert.equal(requests('qwiz_submit_answer').length,2);
 assert.deepEqual(submissions().map(x=>x.args.p_payload.expected_question_index),[0,1]);
 assert.equal(seen.some(x=>x.secretLeak),false);
 return 'PUBLIC_ANSWER_BROWSER_SECRET_CODE original_pages=3 prepared=1 joined=1 start=1 rules_seconds=10 prepare_seconds=5 show_seconds=16 observed_symbols=4 reconnect=1 secret_submits=1 votes=2 ordinary=2 final_score=42';
}
