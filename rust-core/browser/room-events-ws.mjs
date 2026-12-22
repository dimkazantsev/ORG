// Stand-only integration client; credentials are passed in stdin, not URLs.
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
import {createRequire} from 'node:module';
import {browserRoomEvents,projectorPopup} from './room-realtime-client.mjs';
const RawSocket=createRequire(import.meta.url)(process.env.QWIZ_WS_MODULE||'ws');
const lines=createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
const nextLine=async()=>JSON.parse((await lines.next()).value);
const fixture=await nextLine();
const sockets=new Set();
const deadline=(promise,ms=5000)=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('socket test deadline')),ms);
  Promise.resolve(promise).then(v=>{clearTimeout(timer);resolve(v)},e=>{clearTimeout(timer);reject(e)});
});
function open(auth,after,room=fixture.room){
  const ws=new WebSocket(fixture.ws);
  sockets.add(ws);
  const queue=[],waiters=[];
  const push=v=>waiters.length?waiters.shift()(v):queue.push(v);
  ws.addEventListener('message',e=>push({page:JSON.parse(e.data)}));
  ws.addEventListener('close',e=>{sockets.delete(ws);push({close:e.code})});
  ws.addEventListener('error',()=>{});
  ws.addEventListener('open',()=>ws.send(JSON.stringify({room,after,auth})));
  return {ws,next:(ms=8000)=>deadline(queue.length?Promise.resolve(queue.shift()):new Promise(resolve=>waiters.push(resolve)),ms)};
}
const member={kind:'member',token:fixture.member};
const projector={kind:'projector',ticket:fixture.ticket};
const page=async s=>{const m=await s.next();assert(m.page,'expected page, got close '+m.close);return m.page};
const command=async name=>{console.log(JSON.stringify({command:name}));return await nextLine()};
let browserTest,popupTest;
try{
  let invalid=open({kind:'member',token:'invalid'},0);
  assert.equal((await invalid.next()).close,1008);
  invalid=open(member,0,fixture.other);
  assert.equal((await invalid.next()).close,1008);
  const host=open({kind:'member',token:fixture.host},fixture.head);
  const player=open(member,fixture.head);
  const screen=open(projector,fixture.head);
  for(const s of [host,player,screen]){
    const p=await page(s);assert.equal(p.head,fixture.head);assert.equal(p.next,fixture.head);assert.deepEqual(p.events,[]);
  }
  // Hold the event table briefly to queue real authenticated journal reads.
  // Terminate all waiting clients while both dedicated readers are blocked.
  await command('read_lock');
  const waiting=Array.from({length:20},()=>new RawSocket(fixture.ws));
  await Promise.all(waiting.map(s=>deadline(new Promise((resolve,reject)=>{
    s.once('error',reject);
    s.once('open',()=>{
      s.send(JSON.stringify({room:fixture.room,after:fixture.head,auth:member}),err=>err?reject(err):resolve());
    });
  }))));
  await command('read_blocked');
  const closed=waiting.map(s=>new Promise(resolve=>s.once('close',resolve)));
  waiting.forEach(s=>s.terminate());
  await Promise.all(closed);
  await command('read_release');
  const readProbe=open(member,fixture.head);
  assert.equal((await page(readProbe)).next,fixture.head);
  readProbe.ws.close();await readProbe.next();
  console.log(JSON.stringify({command:'cancel_pass'}));
  await nextLine();

  browserTest=await browserRoomEvents(fixture);
  const rolled=await command('rollback');assert.equal(rolled.head,fixture.head);
  const committed=await command('commit');assert.equal(committed.head,fixture.head+1);
  for(const s of [host,player,screen]){
    const p=await page(s);assert.equal(p.next,committed.head);
    assert.deepEqual(p.events,[{seq:committed.head,source:'ordinary',kind:'state_changed'}]);
  }
  await browserTest.committed();
  const browserBurst=await command('browser_burst');
  assert.equal(browserBurst.head,committed.head+64);
  for(const s of [host,player,screen]){
    const p1=await page(s),p2=await page(s);
    assert.equal(p1.events.length,32);assert.equal(p2.events.length,32);
    assert.equal(p1.more,true);assert.equal(p2.more,false);assert.equal(p2.next,browserBurst.head);
  }
  const reads=await browserTest.burst();
  console.log(JSON.stringify({command:'browser_budget_pass',events:64,reads}));
  await nextLine();
  await browserTest.disconnect();
  player.ws.close();
  const later=await command('commit');
  await browserTest.recovered();
  await browserTest.close();browserTest=null;
  console.log(JSON.stringify({command:'browser_pass'}));
  await nextLine();
  assert.equal((await page(screen)).next,later.head);
  const replay=open(member,browserBurst.head);
  assert.equal((await page(replay)).next,later.head);
  // Concurrent connections all recover from the same retained cursor.
  const burst=Array.from({length:12},()=>open(member,later.head));
  await Promise.all(burst.map(async s=>assert.equal((await page(s)).next,later.head)));
  const fanout=await command('commit');
  await Promise.all(burst.map(async s=>assert.equal((await page(s)).next,fanout.head)));
  assert.equal((await page(screen)).next,fanout.head);
  assert.equal((await page(replay)).next,fanout.head);
  burst.forEach(s=>s.ws.close());
  // Transport saturation with 100 connections (same authorized identity).
  // Distinct-player sustained mixed workload remains a separate release gate.
  const hundred=Array.from({length:100},()=>open(member,fanout.head));
  const joinStart=performance.now();
  await Promise.all(hundred.map(async s=>assert.equal((await page(s)).next,fanout.head)));
  const joinMs=performance.now()-joinStart;
  const sendStart=performance.now();
  const samples=hundred.map(async s=>({p:await page(s),ms:performance.now()-sendStart}));
  const loaded=await command('load_commit');
  assert.equal(loaded.status,200);
  const delivered=await Promise.all(samples);
  for(const {p} of delivered){
    assert.equal(p.next,loaded.head);
    assert.deepEqual(p.events,[{seq:loaded.head,source:'ordinary',kind:'state_changed'}]);
  }
  const timings=delivered.map(x=>x.ms).sort((a,b)=>a-b);
  console.log(JSON.stringify({command:'metrics',join_ms:joinMs,p50_ms:timings[49],p95_ms:timings[94],max_ms:timings[99],http_ms:loaded.http_ms,count:100}));
  await nextLine();
  for(const s of hundred)s.ws.close();
  await Promise.all(hundred.map(async s=>assert(Number.isInteger((await s.next()).close))));
  assert.equal((await page(screen)).next,loaded.head);
  assert.equal((await page(replay)).next,loaded.head);
  const recovered=await command('listener_recover');
  assert.equal(recovered.head,loaded.head+1);
  assert.equal((await page(screen)).next,recovered.head);
  assert.equal((await page(replay)).next,recovered.head);
  const reconnectStart=performance.now();
  const reopened=Array.from({length:100},()=>open(member,loaded.head));
  await Promise.all(reopened.map(async s=>{
    const p=await page(s);assert.equal(p.next,recovered.head);assert.equal(p.events.length,1);
  }));
  console.log(JSON.stringify({command:'reconnect_metrics',count:100,ms:performance.now()-reconnectStart}));
  await nextLine();
  reopened.forEach(s=>s.ws.close());
  await Promise.all(reopened.map(async s=>assert(Number.isInteger((await s.next()).close))));
  // The host, screen and replay sockets occupy three permits. Fill the
  // remaining 125 with authorized sockets and check rejection of the 129th.
  const capacity=Array.from({length:125},()=>open(member,recovered.head));
  await Promise.all(capacity.map(async s=>assert.equal((await page(s)).next,recovered.head)));
  const rejected=await deadline(new Promise((resolve,reject)=>{
    const extra=new RawSocket(fixture.ws);
    extra.once('unexpected-response',(_req,res)=>{res.resume();resolve(res.statusCode);extra.terminate();});
    extra.once('error',reject);
    extra.once('open',()=>{extra.terminate();reject(Error('129th socket admitted'));});
  }));
  assert.equal(rejected,503);
  capacity[0].ws.close();
  assert(Number.isInteger((await capacity[0].next()).close));
  // A released permit must admit a new connection, not leak until restart.
  const replacement=open(member,recovered.head);
  assert.equal((await page(replacement)).next,recovered.head);
  replacement.ws.close();
  for(const s of capacity.slice(1))s.ws.close();
  await Promise.all([replacement,...capacity.slice(1)].map(async s=>assert(Number.isInteger((await s.next()).close))));
  console.log(JSON.stringify({command:'capacity_pass',count:128}));
  await nextLine();
  // Pause actual socket consumption, not just a JS rendering callback.
  // Healthy peers must continue to receive committed events. Recover from
  // the last consumed cursor, first with a full retained window and then
  // with a reset when the retained history has been exceeded.
  const slow=new RawSocket(fixture.ws);
  const slowReady=deadline(new Promise(resolve=>slow.once('message',raw=>resolve(JSON.parse(raw.toString())))));
  slow.once('open',()=>slow.send(JSON.stringify({room:fixture.room,after:recovered.head,auth:member})));
  slow.on('error',()=>{});
  assert.equal((await slowReady).next,recovered.head);
  slow.pause();
  const backlog=await command('retained_window');
  assert.equal(backlog.head,recovered.head+256);
  let next=recovered.head;
  for(let i=0;i<8;i++){
    const p=await page(replay);
    assert.equal(p.reset,false);assert.equal(p.events.length,32);
    assert.equal(p.events[0].seq,next+1);next+=32;assert.equal(p.next,next);
    assert.equal(p.more,i<7);
  }
  assert.equal(next,backlog.head);
  const slowClosed=new Promise(resolve=>slow.once('close',resolve));
  slow.terminate();await slowClosed;
  const caught=open(member,recovered.head);
  next=recovered.head;
  for(let i=0;i<8;i++){
    const p=await page(caught);
    assert.equal(p.reset,false);assert.equal(p.events.length,32);
    for(const event of p.events)assert.equal(event.seq,++next);
    assert.equal(p.next,next);assert.equal(p.more,i<7);
  }
  assert.equal(next,backlog.head);
  caught.ws.close();await caught.next();
  const over=await command('commit');
  assert.equal(over.head,backlog.head+1);
  const tooOld=open(member,recovered.head);
  const resync=await page(tooOld);
  assert.equal(resync.reset,true);assert.equal(resync.next,over.head);assert.deepEqual(resync.events,[]);
  tooOld.ws.close();await tooOld.next();
  for(let i=0;i<8;i++)await page(screen);
  assert.equal((await page(screen)).next,over.head);
  assert.equal((await page(replay)).next,over.head);
  console.log(JSON.stringify({command:'slow_pass'}));await nextLine();

  // A real client that deliberately never answers protocol Ping frames.
  // Run its heartbeat timeout concurrently with the idle-expiry scenario.
  const silent=new RawSocket(fixture.ws,{autoPong:false});
  const silentClosed=new Promise(resolve=>silent.once('close',(code,reason)=>resolve({code,reason:reason.toString()})));
  let pings=0;
  silent.on('ping',()=>pings++);
  silent.on('error',()=>{});
  const silentReady=deadline(new Promise(resolve=>silent.once('message',raw=>resolve(JSON.parse(raw.toString())))));
  silent.once('open',()=>silent.send(JSON.stringify({room:fixture.room,after:over.head,auth:{kind:'member',token:fixture.host}})));
  assert.equal((await silentReady).next,over.head);
  const idle=open({kind:'member',token:fixture.idle},over.head);
  await page(idle);
  const expired=await command('idle_expire');
  assert.equal(expired.head,over.head);
  assert.equal((await idle.next(22000)).close,1008);
  const revoked=await command('revoke');
  assert.equal(revoked.ok,true);
  assert.equal((await screen.next()).close,1008);
  assert.equal((await replay.next()).close,1008);
  const retained=await command('overflow');
  const stale=open({kind:'member',token:fixture.host},0);
  const reset=await page(stale);assert.equal(reset.reset,true);assert.equal(reset.next,retained.head);
  assert.deepEqual(reset.events,[]);
  const future=open({kind:'member',token:fixture.host},retained.head+1);
  assert.equal((await page(future)).reset,true);
  const readonly=open({kind:'member',token:fixture.host},retained.head);
  await page(readonly);readonly.ws.send('{"action":"finish"}');
  assert.equal((await readonly.next()).close,1008);
  await command('projector_enable');
  popupTest=await projectorPopup(fixture);
  const rotated=await command('projector_expire');
  await popupTest.renewed();
  await popupTest.close();popupTest=null;
  console.log(JSON.stringify({command:'projector_popup_pass'}));
  await nextLine();
  const silentResult=await deadline(silentClosed,48000);
  assert.equal(silentResult.code,1001);
  assert.equal(silentResult.reason,'heartbeat timeout');
  assert(pings>=2);
  console.log(JSON.stringify({command:'heartbeat_pass',pings}));
  await nextLine();
  // Keep a fresh connection open during the actual server stop.
  const final=open({kind:'member',token:fixture.host},rotated.head);
  await page(final);
  const closing=final.next();
  await command('shutdown');
  assert.equal((await closing).close,1001);
  console.log(JSON.stringify({command:'done'}));
}finally{
  await popupTest?.close();
  await browserTest?.close();
  for(const ws of sockets)ws.close();
  process.stdin.destroy();
}
