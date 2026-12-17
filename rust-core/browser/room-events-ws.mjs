// Stand-only integration client; credentials are passed in stdin, not URLs.
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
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
  return {ws,next:()=>deadline(queue.length?Promise.resolve(queue.shift()):new Promise(resolve=>waiters.push(resolve)))};
}
const member={kind:'member',token:fixture.member};
const projector={kind:'projector',ticket:fixture.ticket};
const page=async s=>{const m=await s.next();assert(m.page,'expected page, got close '+m.close);return m.page};
const command=async name=>{console.log(JSON.stringify({command:name}));return await nextLine()};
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
  const rolled=await command('rollback');assert.equal(rolled.head,fixture.head);
  const committed=await command('commit');assert.equal(committed.head,fixture.head+1);
  for(const s of [host,player,screen]){
    const p=await page(s);assert.equal(p.next,committed.head);
    assert.deepEqual(p.events,[{seq:committed.head,source:'ordinary',kind:'state_changed'}]);
  }
  player.ws.close();
  const later=await command('commit');
  assert.equal((await page(screen)).next,later.head);
  const replay=open(member,committed.head);
  assert.equal((await page(replay)).next,later.head);
  // Concurrent connections all recover from the same retained cursor.
  const burst=Array.from({length:12},()=>open(member,later.head));
  await Promise.all(burst.map(async s=>assert.equal((await page(s)).next,later.head)));
  const fanout=await command('commit');
  await Promise.all(burst.map(async s=>assert.equal((await page(s)).next,fanout.head)));
  assert.equal((await page(screen)).next,fanout.head);
  assert.equal((await page(replay)).next,fanout.head);
  burst.forEach(s=>s.ws.close());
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
  console.log(JSON.stringify({command:'done'}));
}finally{
  for(const ws of sockets)ws.close();
  process.stdin.destroy();
}
