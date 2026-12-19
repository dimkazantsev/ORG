// API-level TLS and WSS acceptance, independent of Playwright/client stubs.
import assert from 'node:assert/strict';
import {request} from 'node:https';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {connect,checkServerIdentity,getCACertificates,setDefaultCACertificates} from 'node:tls';
import {once} from 'node:events';

export async function acceptPilot({origin,certPath,invites},readPg) {
  const ca=await readFile(certPath);
  const base=new URL(origin);
  const api=(path,{method='GET',headers={},body=null,trusted=true}={})=>new Promise((resolve,reject)=>{
    const req=request(new URL(path,base),{method,headers,ca:trusted?ca:undefined,checkServerIdentity:(_host,cert)=>checkServerIdentity(base.hostname,cert),timeout:5000},res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('error',reject);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('timeout',()=>req.destroy(new Error('pilot request timeout')));req.on('error',reject);
    req.end(body);
  });
  const denied=await api('/next/');
  assert.equal(denied.status,401);
  assert.equal((await api('/pilot/client.js')).status,401);
  assert.equal((await api('/pilot/session')).status,401);
  await assert.rejects(api('/next/',{trusted:false}),e=>e.code==='DEPTH_ZERO_SELF_SIGNED_CERT');
  assert.equal((await api('/pilot/access',{method:'POST',headers:{authorization:'Bearer '+invites.host,origin:'https://foreign.invalid'}})).status,403);
  assert.equal((await api('/pilot/access',{method:'POST',headers:{authorization:'Bearer '+invites.host}})).status,403);
  const roles={};
  for(const [role,invite] of Object.entries(invites)) {
    const access=await api('/pilot/access',{method:'POST',headers:{authorization:'Bearer '+invite,origin}});
    assert.equal(access.status,204);
    const setCookie=access.headers['set-cookie'][0];
    assert.match(setCookie,/^__Host-qwiz-pilot=.*; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/);
    const cookie=setCookie.split(';')[0];
    const session=await api('/pilot/session',{headers:{cookie}});
    assert.equal(session.status,200);
    assert.equal(session.headers['cache-control'],'no-store');
    const data=JSON.parse(session.body);
    assert.equal(data.role,role);
    assert.equal(data.catalog!==null,role==='host');
    assert.equal(data.token!==null,role!=='projector');
    roles[role]={cookie,...data};
  }
  const {host,player,projector}=roles;
  const html=await api('/next/workspace.html',{headers:{cookie:host.cookie}});
  assert.equal(html.status,200);
  assert.ok(html.body.includes('<script defer src="/pilot/client.js"></script>'));
  assert.ok(!html.body.includes('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'));
  assert.match(html.headers['content-security-policy'],/worker-src 'none'/);
  assert.equal((await api('/next/sw.js',{headers:{cookie:host.cookie}})).status,404);
  assert.equal((await api('/.git/config',{headers:{cookie:host.cookie}})).status,404);
  assert.equal((await api('/next/',{headers:{cookie:host.cookie,host:'foreign.invalid'}})).status,403);
  assert.equal((await api('/pilot/session/projector',{headers:{cookie:player.cookie}})).status,403);
  assert.deepEqual(JSON.parse((await api('/pilot/session/projector',{headers:{cookie:host.cookie}})).body),
    {role:'projector',user:null,token:null,catalog:null});

  const rpc=(method,session,args,options={})=>api('/rest/v1/rpc/'+method,{method:'POST',
    headers:{origin,cookie:session.cookie,'content-type':'application/json',
      ...(session.token!==null?{authorization:'Bearer '+session.token}:{}),...options},body:JSON.stringify(args)});
  const prepare={p_build:host.catalog.build,p_teams:1,p_title:null};
  assert.equal((await rpc('qwiz_prepare_room',player,prepare,{authorization:'Bearer '+host.token})).status,403);
  assert.equal((await rpc('qwiz_prepare_room',host,prepare,{origin:'https://foreign.invalid'})).status,403);
  assert.equal((await rpc('qwiz_prepare_room',host,{...prepare,p_build:'ffffffff-ffff-4fff-8fff-ffffffffffff'})).status,403);
  assert.equal((await rpc('qwiz_party_state',host,{p_code:'00000000'})).status,403);
  const prepared=await rpc('qwiz_prepare_room',host,prepare);
  assert.equal(prepared.status,200,'Rust closed pilot prepared room');
  const {room_id:room,code}=JSON.parse(prepared.body);
  const guest=await rpc('qwiz_party_projection_read',projector,{p_code:code});
  assert.equal(guest.status,200);
  assert.ok(!('question' in JSON.parse(guest.body)) || JSON.parse(guest.body).question===null);
  const ticket=await rpc('qwiz_room_projector_ticket',host,{p_room:room});
  assert.equal(ticket.status,200,'host can issue the native projector signal ticket');
  const guestAuth={kind:'projector',ticket:JSON.parse(ticket.body).ticket};
  const socketUrl=origin.replace(/^https:/,'wss:')+'/stand/room-events/ws';
  async function upgrade(headers,path='/stand/room-events/ws') {
    const sock=connect({host:base.hostname,port:Number(base.port),ca});
    await once(sock,'secureConnect');
    const wsKey=randomBytes(16).toString('base64');
    sock.write('GET '+path+' HTTP/1.1\r\nHost: '+base.host+'\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: '+wsKey+'\r\n'
      +Object.entries(headers).map(([k,v])=>k+': '+v+'\r\n').join('')+'\r\n');
    const [data]=await once(sock,'data');
    sock.destroy();
    return Number(data.toString('utf8').match(/^HTTP\/1\.1 (\d+)/)?.[1]);
  }
  assert.equal(await upgrade({Origin:origin}),401);
  assert.equal(await upgrade({Origin:'https://foreign.invalid',Cookie:projector.cookie}),403);
  assert.equal(await upgrade({Origin:origin,Cookie:projector.cookie},'/stand/room-events/ws?credentials=no'),400);
  const previousCas=getCACertificates('default');
  setDefaultCACertificates([ca.toString('utf8')]);
  const ws = new WebSocket(socketUrl,{headers:{origin,cookie:projector.cookie}});
  // TLS trust for the WebSocket is explicit; never set a global "insecure" flag.
  const messages=[];
  let changed;
  const signal=new Promise(resolve=>{changed=resolve;});
  let ready;
  const subscribe=new Promise((resolve,reject)=>{
    ready=resolve;
    ws.onopen=()=>ws.send(JSON.stringify({room,after:0,auth:guestAuth}));
    ws.onerror=()=>reject(Error('verified pilot WSS connection failed'));
    ws.onmessage=e=>{
      messages.push(JSON.parse(e.data));
      if(messages.length===1)ready(messages[0]);
      else changed(messages[1]);
    };
  });
  async function bounded(promise) {
    let timer;
    try{return await Promise.race([promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('pilot WSS frame timeout')),7000);
    })]);}finally{clearTimeout(timer);}
  }
  try {
    assert.equal((await bounded(subscribe)).room,room);
    const joined=await rpc('org_next_join',player,{p_code:code,p_name:'Участник теста'});
    assert.equal(joined.status,200);
    const event=await bounded(signal);
    assert.ok(event.events.some(event=>event.kind==='state_changed'));
    assert.ok(event.events.every(event=>Object.keys(event).sort().join(',')==='kind,seq,source'));
    assert.deepEqual(await readPg(code),{phase:'lobby',score:0,raw_receipts:0});
  }finally{ws.close();setDefaultCACertificates(previousCas);}
  console.log('CLOSED_PILOT_TLS_API verified_tls=1 unauth_denied=1 wrong_role_denied=1 foreign_origin_denied=1 no_legacy_route=1 real_postgres=1 projector_wss=1 signals_only=1');
}
