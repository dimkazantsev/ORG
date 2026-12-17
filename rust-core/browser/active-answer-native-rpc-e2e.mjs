// Real Chromium with unchanged production answer markup and submission
// functions, native loopback transport and disposable Rust/PostgreSQL.
// Host transitions and claim reconciliation are driven by the test harness;
// this is not a full-page or physical-device visual comparison.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
const f=JSON.parse(process.env.QWIZ_BROWSER_FIXTURE);
delete process.env.QWIZ_BROWSER_FIXTURE;
const upstream=new URL(f.rust);
assert.equal(upstream.hostname,'127.0.0.1');
const source=async name=>readFile(new URL('../../next/'+name,import.meta.url),'utf8');
const app=await source('app.js'),stage=await source('stage.js');
function extract(first,last){
 const a=app.indexOf(first),b=app.indexOf(last,a);
 assert.ok(a>=0&&b>a,'missing client function');
 return app.slice(a,b);
}
const code=[extract('function flagOptionHtml(','function gameRichResult('),
 extract('function questionGeneration(','function dataState('),
 extract('async function submitAnswer(','function exportResults(')].join('\n');
const native=await readFile(new URL('./native-rpc.mjs',import.meta.url),'utf8');
const methods=new Set(['qwiz_party_state_read','qwiz_party_projection_read','qwiz_submit_answer','qwiz_party_control_checked','qwiz_cinema_ready','qwiz_my_question_result']);
const seen=[],bad=[];
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/native-rpc.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(native);
  if(req.url==='/stage.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(stage);
  if(req.url==='/page')return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><main id="gameContent"></main><script src="/stage.js"></script>');
  const method=req.url?.split('/').at(-1);
  if(req.method!=='POST'||req.url!=='/rest/v1/rpc/'+method||!methods.has(method))return res.writeHead(404).end();
  let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('body limit');}
  const auth=req.headers.authorization;
  const role=auth==='Bearer '+f.host?'host':auth==='Bearer '+f.player?'player':!auth?'screen':'unknown';
  const headers={'content-type':'application/json'};if(auth)headers.authorization=auth;
  const reply=await fetch(new URL(req.url,upstream),{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(8000)});
  seen.push({method,role,status:reply.status});
  res.writeHead(reply.status,{'content-type':'application/json','cache-control':'no-store'}).end(Buffer.from(await reply.arrayBuffer()));
 }catch{bad.push(true);if(!res.headersSent)res.writeHead(502);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
let browser;
try{
 browser=await chromium.launch({headless:true,timeout:15000});
 const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
 const base='http://127.0.0.1:'+server.address().port;
 const external=[],errors=[];
 await context.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.origin===base)return r.continue();
  // Only test images, with no external network or real video playback.
  if(u.origin==='https://example.invalid'&&r.request().resourceType()==='image')return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="blue"/></svg>'});
  external.push(u.hostname);return r.abort();
 });
 const page=await context.newPage();page.on('pageerror',()=>errors.push(true));await page.goto(base+'/page');
 const result=await page.evaluate(async({f,code})=>{
  const {nativeRpc}=await import('/native-rpc.mjs');
  const check=(v,m)=>{if(!v)throw Error(m)};
  let legacy=0,accepted=0;
  const make=(role,token)=>nativeRpc({enabled:true,disposable:true,origin:location.origin,role,room:f.room,code:f.code,
    client:{rpc(){legacy++;throw Error('legacy replay')},auth:{getSession:async()=>({data:{session:{access_token:token}}})}}});
  const player=make('player',f.player),host=make('host',f.host),screen=make('projector',null);
  const call=async(api,m,args)=>{const r=await api.rpc(m,args);if(r.error)throw Error(m+' '+r.error.code);return r.data};
  const state=api=>call(api,'qwiz_party_state_read',{p_code:f.code});
  const project=()=>call(screen,'qwiz_party_projection_read',{p_code:f.code});
  const ctx={client:player,mode:'game',room:null};
  const $=id=>document.getElementById(id),qa=s=>[...document.querySelectorAll(s)];
  const root=$('gameContent');
  let submitted=null;
  const ui=new Function('ctx','$','qa','esc','QwizStage','cinemaAnswerOpen','remaining','startAnswerClaim','completeAnswerClaim','notice','updateConnectionHealth',
    code+'\nreturn {gameRichMarkup,submitAnswer,submitRichAnswer};')(
    ctx,$,qa,QwizStage.esc,QwizStage,s=>s.question?.kind==='video'&&s.cinema_mode==='waiting',s=>Math.max(0,Date.parse(s)-Date.now()),
    s=>({generation:s.question_generation,index:s.index}),
    async(claim,method,args,onAccepted)=>{
      check(method==='qwiz_submit_answer','unexpected method '+method);
      check(args.p_payload.expected_question_generation===ctx.room.question_generation,'generation guard missing');
      check(args.p_payload.expected_question_index===ctx.room.index,'index guard missing');
      submitted=args.p_payload;
      const response=await call(player,method,args);check(response.accepted===true,'answer not accepted');onAccepted();accepted++;
    },()=>{throw Error('unexpected notice')},()=>{throw Error('unexpected offline state')});
  const checks=[];
  try{
   for(let i=0;i<f.cases.length;i++){
    const test=f.cases[i];let s=await state(player),p=await project();
    check(s.index===i&&p.index===i&&s.phase==='question'&&p.phase==='question','wrong visit '+i);
    check(s.question.kind===test.kind&&p.question.kind===test.kind,'wrong kind '+i);
    check(!('solution' in s.question)&&!('correct' in s.question)&&!s.answer,'key leaked '+i);
    check(!('solution' in p.question)&&!('correct' in p.question)&&!p.answer,'public key leaked '+i);
    check(!JSON.stringify(s.question).includes('secret-only'),'private metadata leaked '+i);
    if(test.kind==='video'){
      check(s.cinema_mode==='waiting'&&s.ends_at===null&&!s.question.media_url&&p.question.media_url,'video gate mismatch');
      const h=await state(host);
      check(await call(screen,'qwiz_cinema_ready',{p_code:f.code,p_index:i,p_expected:p.cinema_wait_until,p_mode:'video',p_key:h.cinema_control_key})===true,'readiness failed');
      s=await state(player);p=await project();
    }
    ctx.room=s;ctx.pickedAnswer=null;ctx.answerAck=null;submitted=null;
    root.innerHTML=ui.gameRichMarkup({...s.question,_phase:'question'},false);
    const q=s.question,a=test.answer;
    if(test.visual){
      const box=document.createElement('div');box.innerHTML=QwizStage.illustration(p.question,null);
      check(box.querySelector('.flag-visual-frame.is-obscured')?.dataset.visual===test.visual,'visual metadata lost '+i);
      check(!!box.querySelector('canvas')===(test.visual==='pixel'),'pixel renderer mismatch '+i);
    }
    if(test.stripes){
      check(root.querySelectorAll('.flag-stripe-art').length===q.options.length,'stripes lost '+i);
      check(root.querySelector('.flag-stripe-art').children.length===3,'stripe count wrong');
    }
    if(test.images)check(root.querySelectorAll('.flag-choice-art').length===q.options.length,'image choices lost');
    if('index' in a){
      check(root.querySelector('[data-answer="'+a.index+'"]'),'choice button missing');
      await ui.submitAnswer(a.index);
    }else{
      if(q.flag_assembly){
        const slots=qa('[data-assembly-slot]');
        check(slots.length===a.items.length&&qa('.assembly-swatch').length===q.options.length,'assembly markup missing');
        slots.forEach((v,j)=>v.dataset.value=String(q.options.indexOf(a.items[j])));
      }else if('indices' in a){for(const j of a.indices)root.querySelector('[data-multi="'+j+'"]').checked=true;}
      else if('items' in a){
        const rows=qa(q.kind==='match'?'.rich-match':'.rich-order');
        const options=q.kind==='match'?q.match_choices:q.options;
        rows.forEach((v,j)=>v.value=String(options.indexOf(a.items[j])));
      }else if('x' in a){
        check($('richSpot')&&$('richMarker'),'hotspot markup missing');
        ctx.hotspotPoint={x:a.x,y:a.y};ctx.hotspotQuestion=s.code+':'+s.index;
      }else{$('richTextAnswer').value=a.text;}
      await ui.submitRichAnswer();
    }
    check(submitted!==null,'submission missing '+i);
    const {expected_question_generation,expected_question_index,...payload}=submitted;
    check(JSON.stringify(payload)===JSON.stringify(a),'payload mismatch '+i);
    const r=await project();check(r.phase==='result'&&r.index===i,'result missing '+i);
    const verdict=await call(player,'qwiz_my_question_result',{p_room:f.room,p_index:i});
    check(verdict.answered===true&&verdict.correct===test.correct,'wrong verdict '+i);
    if(test.stripes||test.images||q.flag_assembly){
      const box=document.createElement('div');box.innerHTML=QwizStage.correctFlagMarkup(r.question,r.answer);
      if(test.stripes||q.flag_assembly||test.images&&'index' in a)check(box.querySelector('.correct-flag-art'),'flag reveal lost '+i);
    }
    if(test.visual){
      const box=document.createElement('div');box.innerHTML=QwizStage.illustration(r.question,r.answer);
      check(box.querySelector('.flag-visual-frame.is-revealed')&&!box.querySelector('canvas'),'full flag not revealed '+i);
    }
    if(q.kind==='hotspot')check(r.answer.hotspot.x===50&&r.answer.hotspot.radius===5,'hotspot reveal lost');
    checks.push(test.kind);
    if(i+1<f.cases.length){
      const h=await state(host);
      await call(host,'qwiz_party_control_checked',{p_room:f.room,p_action:'next',p_revision:h.control_revision});
    }
   }
   return {accepted,legacy,checks};
  }finally{player.close();host.close();screen.close();}
 },{f,code});
 assert.equal(result.accepted,f.cases.length);assert.equal(result.legacy,0);
 assert.deepEqual(result.checks,f.cases.map(x=>x.kind));
 assert.equal(bad.length,0);assert.equal(errors.length,0);assert.equal(external.length,0);
 assert.equal(seen.filter(x=>x.method==='qwiz_submit_answer'&&x.role==='player'&&x.status===200).length,f.cases.length);
 assert.equal(seen.filter(x=>x.method==='qwiz_submit_answer').length,f.cases.length);
 console.log(JSON.stringify({nativeActiveAnswerBrowser:'passed',cases:f.cases.length,kinds:[...new Set(result.checks)],legacyReplays:0,viewport:390}));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
