import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';

export function auditStudioWire(method,data){
 if(method==='qwiz_studio')return {savedId:data.id,studioBuild:data.build?.id,studioCards:data.cards,topicIds:data.topics?.map(t=>t.id)};
 if(method==='qwiz_prepare_room')return {studioRoom:data.room_id,studioCode:data.code,preparedTotal:data.total_questions};
 if(method==='qwiz_party_state_read'||method==='qwiz_party_projection_read')
   return {studioIntro:data.activity?.type==='intro',studioIntroTitle:data.activity?.title};
 return {};
}

const cardRows=p=>p.locator('#roundCards .round-card');
async function waitTopics(seen,wait,topics,startingAt){
 await wait(()=>seen.slice(startingAt).some(r=>r.method==='qwiz_studio'&&r.args.p_action==='overview'&&r.status===200&&topics.every(t=>r.topicIds?.includes(t.id))),
  'original editor did not receive either real bank topic');
}

async function editRound(page,i,topic,title){
 await cardRows(page).nth(i).locator('[data-edit-card]').click();
 const d=page.locator('#cardDialog');await d.waitFor({state:'visible',timeout:12000});
 await d.locator('#cardTitle').fill(title);
 assert.equal(await d.locator('#cardTopic').locator('option[value="'+topic.id+'"]').textContent(),topic.label);
 await d.locator('#cardTopic').selectOption(topic.id);
 await d.locator('#cardCount').fill('1');
 await d.locator('button[type="submit"]').click();
 await d.waitFor({state:'hidden',timeout:7000});
}

export async function makeStudioBuild({openHost,seen,wait,phase,fixture}){
 const calls=(action)=>seen.filter(r=>r.method==='qwiz_studio'&&r.args.p_action===action&&r.status===200);
 const firstOpening=seen.length;const original=await openHost();await waitTopics(seen,wait,fixture.topics,firstOpening);
 await original.locator('#newBuild').click();
 await original.locator('#buildTitle').fill(fixture.studioTitle);
 const rows=cardRows(original);
 assert.equal(await rows.count(),3);
 await rows.nth(0).dblclick();
 const introForm=original.locator('#cardDialog');
 await introForm.locator('#cardTitle').fill('Вступление');
 await introForm.locator('button[type="submit"]').click();
 await introForm.waitFor({state:'hidden',timeout:7000});
 await editRound(original,1,fixture.topics[0],'Раунд А');
 await rows.nth(1).click();
 for(const mode of ['blitz','tug']){
  await original.locator('#openGamesPalette').click();
  await original.locator('#arcadePalette [data-arcade="'+mode+'"]').click();
 }
 await original.locator('#cardPalette [data-card="round"]').click();
 await editRound(original,4,fixture.topics[1],'Раунд Б');
 const cardTitles=['Вступление',fixture.topics[0].label,'Русская рулетка','Тап-баттл',fixture.topics[1].label,'Финал игры'];
 assert.deepEqual(await rows.locator('h3').allTextContents(),cardTitles);
 await original.locator('#saveBuild').click();
 await original.locator('#buildSaveToast').filter({hasText:'Сборка сохранена'}).waitFor({state:'visible',timeout:14000});
 await wait(()=>calls('build_save').length===1,'original editor save did not reach Rust');
 const save=calls('build_save')[0];const build=save.savedId;
 assert.match(build,/^[a-f0-9-]{36}$/i);
 assert.equal(save.args.p_input.title,fixture.studioTitle);
 assert.deepEqual(save.args.p_input.cards.map(c=>c.type),['intro','round','bonus','bonus','round','finale']);
 assert.deepEqual(save.args.p_input.cards.filter(c=>c.type==='round').map(c=>c.topic_id),fixture.topics.map(t=>t.id));
 assert.deepEqual(save.args.p_input.cards.filter(c=>c.type==='bonus').map(c=>c.settings.arcade_mode),['blitz','tug']);
 // A new native browser context has neither draft state nor localStorage from saving.
 await original.context().close();
 const secondOpening=seen.length;const host=await openHost();
 await waitTopics(seen,wait,fixture.topics,secondOpening);
 const savedSelector='#savedBuilds [data-load-build="'+build+'"]';
 const library=host.locator('#showBuildLibrary:visible');
 const reopened=host.locator(savedSelector).filter({hasText:fixture.studioTitle});
 // The normal entry UI may be the composer or the build library. Follow
 // the original back-to-library command when the saved row is not shown.
 await host.locator(savedSelector+':visible, #showBuildLibrary:visible').first().waitFor({state:'visible',timeout:15000});
 if(!await reopened.isVisible())await library.click();
 await reopened.click({timeout:15000});
 await wait(()=>calls('build_get').some(r=>r.studioBuild===build),'fresh editor did not read saved cards from Rust');
 const source=calls('build_get').find(r=>r.studioBuild===build);
 assert.equal(source.studioCards.length,6);
 assert.deepEqual(source.studioCards.filter(c=>c.type==='round').map(c=>c.topic_id),fixture.topics.map(t=>t.id));
 assert.deepEqual(source.studioCards.filter(c=>c.type==='bonus').map(c=>c.settings.arcade_mode),['blitz','tug']);
 assert.equal(await host.locator('#buildTitle').inputValue(),fixture.studioTitle);
 assert.deepEqual(await cardRows(host).locator('h3').allTextContents(),cardTitles);
 await host.locator('[data-section="rooms"]').click();
 await host.locator('#launchBuild').selectOption(build);
 await host.locator('#launchPlanCards').getByText('Тап-баттл',{exact:false}).first().waitFor({state:'visible',timeout:12000});
 await host.locator('#launchButton').click();
 await wait(()=>seen.some(r=>r.method==='qwiz_prepare_room'&&r.status===200&&r.args.p_build===build),'launch did not compile the saved graph');
 const launch=seen.filter(r=>r.method==='qwiz_prepare_room'&&r.status===200);
 assert.equal(launch.length,1);const {studioRoom:room,studioCode:code,preparedTotal}=launch[0];
 assert.equal(preparedTotal,2);assert.match(room,/^[a-f0-9-]{36}$/i);assert.match(code,/^[A-F0-9]{8}$/);
 // The private runner registers its ephemeral realtime evidence and obtains an
 // original projector ticket through the real HTTP adapter. No fixture RPC.
 const terminal=createInterface({input:process.stdin});let credentials;
 try{
  const lines=terminal[Symbol.asyncIterator]();
  console.log('QWIZ_TEST_STUDIO_ROOM '+JSON.stringify({room,code,build}));
  const line=await lines.next();assert.equal(line.done,false);credentials=JSON.parse(line.value);
 }finally{terminal.close();}
 assert.ok(credentials.projector);
 await phase(host,'lobby');assert.equal(await host.locator('#activeRoomCode').textContent(),code);
 return {host,room,code,projector:credentials.projector};
}

export async function playStudio({host,phone,screen,seen,phase,visible,wait,control,submissions,fixture}){
 const intro=p=>p.locator('.shared-game-start[data-start-stage="intro"] h1').filter({hasText:'Вступление'}).waitFor({state:'visible',timeout:10000});
 await Promise.all([intro(phone),intro(screen),host.locator('#livePhase').filter({hasText:'Вступление'}).waitFor({state:'visible',timeout:10000})]);
 assert.equal(await phone.locator('#gameContent [data-answer]:visible').count(),0);
 await Promise.all([phase(host,'countdown'),visible(phone,'#playerCountdown'),visible(screen,'#countdownNumber')]);
 const bank=fixture.topics[0];
 await screen.locator('#projectionMain').getByText(bank.prompt,{exact:true}).first().waitFor({state:'visible',timeout:17500});
 await phone.locator('#gameContent').filter({hasText:bank.prompt}).locator('[data-answer]').filter({hasText:bank.correct}).click({timeout:16000});
 await wait(()=>submissions().length===1,'original participant did not answer the compiler-produced question');
 await phase(host,'result');
 assert.ok(seen.some(r=>r.role==='player'&&r.studioIntro&&r.studioIntroTitle==='Вступление'));
 assert.ok(seen.some(r=>r.role==='projector'&&r.studioIntro));
 assert.equal(control('next'),0,'shared intro should not require host Next');
 await host.locator('#liveNext').click();await visible(screen,'.projection-round-results');
 await host.locator('#liveNext').click();
 await Promise.all([screen.locator('.roulette-game[data-roulette-stage="intro"]').waitFor({state:'visible',timeout:18000}),
   phone.locator('.roulette-game[data-roulette-stage="intro"]').waitFor({state:'visible',timeout:18000}),
   host.locator('#livePhase').filter({hasText:'Русская рулетка'}).waitFor({state:'visible',timeout:18000})]);
 assert.equal(seen.filter(r=>r.method==='qwiz_studio'&&r.args.p_action==='build_save').length,1);
 assert.ok(seen.some(r=>r.method==='qwiz_studio'&&r.args.p_action==='build_get'&&r.status===200));
 return 'PUBLIC_ANSWER_BROWSER_STUDIO save=1 isolated_reopen=1 compiled_room=1 original_roles=3 intro=1 source_question=1 adjacent_cards=2 next_roulette=1';
}
