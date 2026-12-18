// Loopback-only matched six-wave run: 80 players, one host and 19 projectors.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const f=JSON.parse(process.env.QWIZ_REALTIME_LOAD_FIXTURE);
delete process.env.QWIZ_REALTIME_LOAD_FIXTURE;
const origin=new URL(f.rust);
assert.equal(origin.protocol,'http:');
assert.equal(origin.hostname,'127.0.0.1');
assert.equal(origin.pathname,'/');
assert.equal(f.players.length,80);
const socketUrl='ws://'+origin.host+'/stand/room-events/ws';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const stamp=()=>performance.now();
const quantile=(values,q)=>{
 const a=[...values].sort((a,b)=>a-b);
 return a.length?Math.round(a[Math.min(a.length-1,Math.ceil(q*a.length)-1)]*10)/10:null;
};
const distribution=a=>({n:a.length,p50_ms:quantile(a,.5),p95_ms:quantile(a,.95),max_ms:quantile(a,1)});
async function processSample(){
 try{
  const [stat,status]=await Promise.all([readFile('/proc/'+f.pid+'/stat','utf8'),readFile('/proc/'+f.pid+'/status','utf8')]);
  const fields=stat.slice(stat.lastIndexOf(')')+2).trim().split(/\s+/);
  return {ticks:Number(fields[11])+Number(fields[12]),rssKiB:Number(status.match(/^VmRSS:\s*(\d+)/m)?.[1])};
 }catch{return null;}
}
async function waitFor(check,label,timeout=8000){
 const until=stamp()+timeout;
 while(!check()){
  if(stamp()>until)throw Error('timed out: '+label);
  await sleep(20);
 }
}
function watcher(room,auth,role,errors){
 let cursor=0,socket=null,closing=false,pages=0,connected=0;
 const receipt=new Map();
 return {
  role,receipt,cursor:()=>cursor,pages:()=>pages,connected:()=>connected,
  async open(){
   closing=false;
   const ws=new WebSocket(socketUrl);
   socket=ws;
   const pageBefore=pages;
   ws.addEventListener('open',()=>ws.send(JSON.stringify({room,after:cursor,auth})),{once:true});
   ws.addEventListener('message',e=>{
    if(socket!==ws)return;
    try{
     const p=JSON.parse(e.data);
     assert.equal(p.room,room);
     assert.equal(p.reset,false);
     assert.ok(Array.isArray(p.events)&&p.events.length<=32);
     for(const event of p.events){
      assert.deepEqual(Object.keys(event).sort(),['kind','seq','source']);
      assert.equal(event.seq,cursor+1);
      assert.equal(event.kind,'state_changed');
      assert.equal(event.source,'ordinary');
      cursor=event.seq;
      assert.ok(!receipt.has(cursor),'duplicate invalidation');
      receipt.set(cursor,stamp());
     }
     assert.equal(p.next,cursor);
     assert.equal(p.more,p.next<p.head);
     pages++;
    }catch(error){errors.push(role+': '+error.message);ws.close();}
   });
   ws.addEventListener('close',e=>{
    if(!closing&&socket===ws)errors.push(role+' close '+e.code);
   });
   await waitFor(()=>pages>pageBefore||errors.length,'first '+role+' WebSocket page');
   assert.deepEqual(errors,[]);
   connected++;
  },
  async close(){
   if(!socket)return;
   closing=true;
   const ws=socket;
   if(ws.readyState!==WebSocket.CLOSED){
    const closed=new Promise(resolve=>ws.addEventListener('close',resolve,{once:true}));
    ws.close();
    await Promise.race([closed,sleep(3000)]);
    assert.equal(ws.readyState,WebSocket.CLOSED);
   }
   socket=null;
  }
 };
}
async function run(room,withSockets){
 const counts={},timings=[],delivery=[],reconnect=[],errors=[];
 let peak=0,tracker;
 const first=await processSample();
 const rpc=async(method,token,args,expected=200)=>{
  counts[method]=(counts[method]??0)+1;
  const t=stamp(),headers={'content-type':'application/json'};
  if(token)headers.authorization='Bearer '+token;
  const r=await fetch(new URL('/rest/v1/rpc/'+method,origin),{method:'POST',headers,body:JSON.stringify(args),
    signal:AbortSignal.timeout(9000),redirect:'error'});
  assert.equal(r.status,expected,method+' HTTP '+r.status);
  const data=await r.json();
  if(method==='qwiz_submit_answer')timings.push(stamp()-t);
  return data;
 };
 const read=who=>rpc('qwiz_party_state_read',who,{p_code:room.code});
 const projected=()=>rpc('qwiz_party_projection_read',null,{p_code:room.code});
 const hostAction=async(action)=>{
  const s=await read(room.host);
  return rpc('qwiz_party_control_checked',room.host,{p_room:room.room,p_action:action,p_revision:s.control_revision});
 };
 const entrants=await Promise.all(f.players.map((token,i)=>rpc('org_next_join',token,{p_code:room.code,p_name:'Synthetic player '+i})));
 assert.equal(new Set(entrants.map(x=>x.player_id)).size,80);
 const cap=await rpc('org_next_join',room.host,{p_code:room.code,p_name:'Overflow slot'},409);
 assert.equal(cap.error,'room_full');
 const watchers=withSockets?[
  ...f.players.map(token=>watcher(room.room,{kind:'member',token},'player',errors)),
  watcher(room.room,{kind:'member',token:room.host},'host',errors),
  ...Array.from({length:19},()=>watcher(room.room,{kind:'projector',ticket:room.ticket},'projector',errors))
 ]:[];
 const common=()=> Math.max(0,...watchers.map(w=>w.cursor()));
 const waitAll=(seq,which=watchers)=>waitFor(()=>errors.length>0||which.every(w=>w.cursor()>=seq),'all cursors '+seq);
 try{
  if(withSockets){
   await Promise.all(watchers.map(w=>w.open()));
   await waitAll(80);
   assert.deepEqual(errors,[]);
   assert.equal(watchers.length,100);
   assert.ok(watchers.every(w=>w.cursor()===80));
  }
  tracker=setInterval(()=>{void processSample().then(m=>{if(m?.rssKiB>peak)peak=m.rssKiB;});},1500);
  const began=stamp();
  for(let i=0;i<6;i++){
   await sleep(Math.max(0,began+i*12000-stamp()));
   const dropped=withSockets&&i===3?watchers.slice(0,40):[];
   if(dropped.length)await Promise.all(dropped.map(w=>w.close()));
   const opening=withSockets?common()+1:0;
   const sent=stamp();
   assert.equal((await hostAction(i?'next':'start')).phase,'question');
   if(withSockets){
    const online=watchers.filter(w=>!dropped.includes(w));
    await waitAll(opening,online);
    for(const w of online)delivery.push(w.receipt.get(opening)-sent);
    if(dropped.length){
     // The new phase has already committed while these 40 transports were down.
     assert.ok(dropped.every(w=>w.cursor()===opening-1));
     const resumed=stamp();
     await Promise.all(dropped.map(w=>w.open()));
     await waitAll(opening);
     for(const w of dropped)reconnect.push(w.receipt.get(opening)-resumed);
     assert.ok(dropped.every(w=>w.connected()===2));
    }
   }
   const [snapshots,projections]=await Promise.all([
    Promise.all(f.players.map(read)),
    Promise.all(Array.from({length:19},projected))
   ]);
   assert.ok(projections.every(s=>s.phase==='question'&&s.index===i&&s.question.correct===undefined));
   const generations=new Set(snapshots.map(s=>s.question_generation));
   assert.equal(generations.size,1);
   const generation=[...generations][0];
   assert.ok(generation);
   assert.ok(snapshots.every(s=>s.phase==='question'&&s.index===i&&s.eligible));
   const reveal=withSockets?common()+1:0;
   const results=await Promise.all(f.players.map(token=>rpc('qwiz_submit_answer',token,{
      p_room:room.room,p_payload:{index:1,expected_question_index:i,expected_question_generation:generation}
   })));
   assert.ok(results.every(r=>r.accepted===true));
   if(withSockets)await waitAll(reveal);
   assert.deepEqual(errors,[]);
  }
  assert.equal((await hostAction('next')).phase,'finished');
  if(withSockets){
   await waitAll(93);
   assert.equal(common(),93);
   assert.equal(reconnect.length,40);
   assert.ok(reconnect.every(Number.isFinite));
   assert.ok(delivery.every(Number.isFinite));
   assert.ok(quantile(delivery,.95)<2000,'event p95 exceeds local rehearsal gate');
   assert.ok(quantile(reconnect,.95)<5000,'reconnect p95 exceeds local rehearsal gate');
  }
  assert.deepEqual(errors,[]);
  assert.equal(timings.length,480);
  const elapsed=Math.round(stamp()-began),end=await processSample();
  assert.ok(elapsed>=60000);
  return {elapsed_ms:elapsed,players:80,websockets:watchers.length,projectors:19,total_http:Object.values(counts).reduce((a,b)=>a+b,0),
    counts,answer:distribution(timings),event:distribution(delivery),reconnect:distribution(reconnect),
    server_process_cpu_ticks:first&&end?end.ticks-first.ticks:null,
    server_process_rss_peak_kib:Math.max(peak,first?.rssKiB||0,end?.rssKiB||0)||null};
 }finally{
  clearInterval(tracker);
  await Promise.all(watchers.map(w=>w.close()));
 }
}
const baseline=await run(f.baseline,false);
console.log('PUBLIC_ANSWER_LOAD_BASELINE '+JSON.stringify(baseline));
const native=await run(f.native,true);
assert.deepEqual(native.counts,baseline.counts);
console.log('PUBLIC_ANSWER_LOAD_REALTIME '+JSON.stringify(native));
