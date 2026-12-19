// Deliberately local supervised ingress: no production provider or fallback.
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:https';
import {createServer as createPrivateHttp,request} from 'node:http';
import {readFile, realpath} from 'node:fs/promises';
import {extname, isAbsolute, relative, resolve, sep} from 'node:path';
import {once} from 'node:events';

const cookieName = '__Host-qwiz-pilot';
const roles = ['host','player','projector'];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const exactKey = /^[A-Za-z0-9_-]{43}$/;
const sdk = '<script defer src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>';
const localSdk = '<script defer src="/pilot/client.js"></script>';
const pages = new Set(['/next/','/next/index.html','/next/workspace.html','/next/presenter.html']);
const mime = new Map(Object.entries({
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.json':'application/json','.webmanifest':'application/manifest+json',
  '.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp',
  '.jpeg':'image/jpeg','.jpg':'image/jpeg','.ico':'image/x-icon',
  '.woff2':'font/woff2','.woff':'font/woff','.ogg':'audio/ogg',
  '.mp3':'audio/mpeg','.wav':'audio/wav',
}));
const allow = new Map(Object.entries({
  qwiz_prepare_room:['host'],
  qwiz_party_control_checked:['host'],
  qwiz_room_projector_ticket:['host'],
  qwiz_lobby_action:['host','player'],
  qwiz_party_state_read:['host','player'],
  qwiz_party_projection_read:['projector'],
  org_next_join:['player'],
  qwiz_my_question_result:['player'],
  qwiz_submit_answer:['player'],
}));
const wsPath = '/stand/room-events/ws';
const digest = value => createHash('sha256').update(value).digest();
const compare = (key, hash) => typeof key === 'string' && key.length <= 2048 &&
  timingSafeEqual(digest(key), hash);
const single = (req, name) => {
  const values = req.headersDistinct[name];
  return values === undefined ? undefined : values.length === 1 ? values[0] : null;
};
const bearer = req => {
  const header = single(req,'authorization');
  return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
};
const cookie = req => {
  const raw = single(req,'cookie');
  const found = typeof raw === 'string' ? raw.split(';').map(part => part.trim())
    .filter(part => part.startsWith(cookieName+'=')).map(part => part.slice(cookieName.length+1)) : [];
  return found.length === 1 && exactKey.test(found[0]) ? found[0] : null;
};
const hasBody = req => single(req,'transfer-encoding') !== undefined ||
  ![undefined,'0'].includes(single(req,'content-length'));

async function limitedBody(req) {
  const chunks=[];
  let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if (size>8192) throw new RangeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}

function proxyHttp(upstreamPort, path, body, session, res) {
  // Construct all upstream headers. Do not forward cookies, Host, Origin,
  // identity assertions, hop-by-hop headers, forwarding headers or referers.
  const headers={'content-type':'application/json','content-length':body.length};
  if(session.token!==null) headers.authorization='Bearer '+session.token;
  const outgoing=request({host:'127.0.0.1',port:upstreamPort,path,method:'POST',headers,timeout:8500},reply=>{
    const downstream={'content-type':'application/json'};
    for(const name of ['etag','x-qwiz-replayed']) {
      if(typeof reply.headers[name]==='string') downstream[name]=reply.headers[name];
    }
    res.writeHead(reply.statusCode,downstream);
    reply.on('error',()=>res.destroy());
    reply.pipe(res);
  });
  res.on('close',()=>outgoing.destroy());
  outgoing.on('timeout',()=>outgoing.destroy());
  outgoing.on('error',()=>{
    if(!res.headersSent)res.writeHead(502).end();
    else res.destroy();
  });
  outgoing.end(body);
}

function refuseUpgrade(socket, status) {
  socket.end('HTTP/1.1 '+status+'\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n');
}

export function externalProviderWindow(env,now=Date.now()/1000){
  const port=Number(env.PORT??'8080');
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('invalid private ingress port');
  const expiresAt=Number(env.QWIZ_PILOT_EXPIRES_AT);
  if(!Number.isInteger(expiresAt)||expiresAt<=now||expiresAt>now+3600)
    throw Error('explicit pilot deadline required, at most one hour away');
  return {port,expiresAt};
}

export function externalPilotProfile(env,now=Date.now()/1000) {
  const value=env.QWIZ_PILOT_ORIGIN;
  if(typeof value!=='string'||value.length>240)throw Error('canonical pilot HTTPS origin required');
  let url;
  try{url=new URL(value);}catch{throw Error('canonical pilot HTTPS origin required');}
  if(url.origin!==value||url.protocol!=='https:'||url.username||url.password||url.hostname.endsWith('.'))
    throw Error('canonical pilot HTTPS origin required');
  const invites=Object.fromEntries(roles.map(role=>[role,env['QWIZ_PILOT_INVITE_'+role.toUpperCase()]]));
  if(!Object.values(invites).every(v=>typeof v==='string'&&exactKey.test(v))||new Set(Object.values(invites)).size!==roles.length)
    throw Error('three unique pilot invitations are required');
  return {origin:url.origin,...externalProviderWindow(env,now),invites};
}

// Provider's transport-only probe is deliberately constant: no authorization,
// readiness state, role data, cookies, origin, or dependency detail.
export function providerHealth(req,res){
  if(req.method!=='GET'||req.url!=='/__pilot_provider_health')return false;
  res.writeHead(204,{'cache-control':'no-store'}).end();
  return true;
}
export async function launchProviderProbe({port,host='0.0.0.0'}){
  const edge=createPrivateHttp({headersTimeout:5000,requestTimeout:5000},(req,res)=>{
    if(!providerHealth(req,res))res.writeHead(503,{'cache-control':'no-store'}).end();
  });
  edge.maxConnections=16;
  edge.on('upgrade',(_req,socket)=>{
    socket.on('error',()=>socket.destroy());
    refuseUpgrade(socket,'503 Service Unavailable');
  });
  edge.listen({host,port});
  await once(edge,'listening');
  return edge;
}
export async function launchIngress({key,cert,repo,upstreamPort,sessions,expiresAt,external=null}) {
  if(!Number.isInteger(upstreamPort)||upstreamPort<1024||upstreamPort>65535||
     !Number.isInteger(expiresAt)||expiresAt<=Date.now()/1000||expiresAt>Date.now()/1000+600||
     !Array.isArray(sessions)||sessions.length!==3||!roles.every(role=>sessions.filter(s=>s.role===role).length===1)) {
    throw Error('invalid closed pilot setup');
  }
  const access = new Map(), cookies=new Map();
  for(const session of sessions) {
    if(session.role==='projector'
        ? session.user!==null||session.token!==null||session.catalog!==null
        : !uuid.test(session.user)||typeof session.token!=='string'||
          !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(session.token)||
          (session.role==='host'&&(!uuid.test(session.catalog?.build)||!Array.isArray(session.catalog?.timeline)))) {
      throw Error('invalid synthetic pilot session');
    }
    const invite=external===null?randomBytes(32).toString('base64url'):external.invites[session.role];
    access.set(session.role,{invite,hash:digest(invite),session});
  }
  const root=await realpath(resolve(repo,'next'));
  const accessForm=external===null?null:await readFile(resolve(repo,'rust-core/pilot/access.html'));
  let client=await readFile(resolve(repo,'rust-core/browser/pilot-client.js'));
  if(external!==null){
    const marker='const PINNED_PILOT_ORIGIN=null;', source=client.toString('utf8');
    if(source.split(marker).length!==2)throw Error('pilot SDK origin pin missing');
    client=Buffer.from(source.replace(marker,'const PINNED_PILOT_ORIGIN='+JSON.stringify(external.origin)+';'));
  }
  const active = () => expiresAt>Date.now()/1000;
  const member = req => {
    const credential=cookie(req);
    return credential ? cookies.get(digest(credential).toString('hex')) : undefined;
  };
  let origin=external?.origin, authority=origin?new URL(origin).host:null;
  const handle=async(req,res)=>{
    if(external!==null&&providerHealth(req,res))return;
    // Internal container health. It is not a public profile or room endpoint.
    if(external!==null&&req.method==='GET'&&req.url==='/__pilot_ready'&&
       req.socket.remoteAddress==='127.0.0.1'&&single(req,'host')==='127.0.0.1:'+external.port)
      return res.writeHead(active()?204:503,{'cache-control':'no-store'}).end();
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',[
      "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "font-src 'self' data:", "media-src 'self' blob:",
      "connect-src 'self' "+origin.replace(/^https:/,'wss:'),
      "manifest-src 'self'", "worker-src 'none'", "frame-ancestors 'none'",
      "frame-src 'none'", "form-action 'self'", "base-uri 'none'"
    ].join('; '));
    if(!active()||single(req,'host')!==authority) return res.writeHead(403).end();
    if(external!==null)res.setHeader('Strict-Transport-Security','max-age=600');
    const seenOrigin=single(req,'origin');
    if(seenOrigin!==undefined&&seenOrigin!==origin) return res.writeHead(403).end();
    if(req.url==='/pilot/access'&&req.method==='GET'&&accessForm!==null)
      return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(accessForm);
    if(req.url==='/pilot/access'&&req.method==='POST') {
      if(seenOrigin!==origin)return res.writeHead(403).end();
      if(hasBody(req))return res.writeHead(400).end();
      const offered=bearer(req);
      const grant=[...access.values()].find(record=>compare(offered,record.hash));
      if(!grant||cookies.size>=64)return res.writeHead(401).end();
      const pass=randomBytes(32).toString('base64url');
      cookies.set(digest(pass).toString('hex'),grant.session);
      const seconds=Math.max(0,Math.floor(expiresAt-Date.now()/1000));
      return res.writeHead(204,{'x-qwiz-pilot-role':grant.session.role,'set-cookie':cookieName+'='+pass+'; Path=/; Max-Age='+seconds+'; Secure; HttpOnly; SameSite=Strict'}).end();
    }
    const session=member(req);
    if(!session) return res.writeHead(401).end();
    try {
      if(req.method==='GET'&&req.url==='/pilot/session') {
        return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(session));
      }
      if(req.method==='GET'&&req.url==='/pilot/session/projector') {
        if(!['host','projector'].includes(session.role))return res.writeHead(403).end();
        const guest=access.get('projector').session;
        return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(guest));
      }
      const m=req.method==='POST'&&/^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(req.url);
      if(m) {
        if(seenOrigin!==origin)return res.writeHead(403).end();
        const authorization=single(req,'authorization');
        // Original host popup can lower its privileges to projector. The
        // read-only native endpoint receives no bearer under either cookie.
        const projection=m[1]==='qwiz_party_projection_read'&&
          ['host','projector'].includes(session.role)&&authorization===undefined;
        if(!projection&&(!allow.get(m[1])?.includes(session.role)||session.token===null||
                         !compare(bearer(req),digest(session.token))))return res.writeHead(403).end();
        if(single(req,'content-type')!=='application/json')return res.writeHead(415).end();
        const body=await limitedBody(req);
        if(m[1]==='qwiz_prepare_room'&&JSON.parse(body).p_build!==session.catalog.build)
          return res.writeHead(403).end();
        return proxyHttp(upstreamPort,req.url,body,projection?access.get('projector').session:session,res);
      }
      if(req.method!=='GET'||hasBody(req))return res.writeHead(404).end();
      if(req.url==='/pilot/client.js') {
        return res.writeHead(200,{'content-type':mime.get('.js')}).end(client);
      }
      const path=(req.url||'').split('?')[0]; // existing cache-busting URLs
      if(!path.startsWith('/next/')||/[%\\:\u0000-\u001f]/.test(path)||path.includes('//')||
         /(?:^|\/)\.{1,2}(?:\/|$)/.test(path)||path==='/next/sw.js')return res.writeHead(404).end();
      const target=resolve(root,path.slice(6)||'index.html');
      const ext=extname(target);
      if(!mime.has(ext)||(ext==='.html'&&!pages.has(path)))return res.writeHead(404).end();
      const real=await realpath(target);
      const inside=relative(root,real);
      if(!inside||inside==='..'||inside.startsWith('..'+sep)||isAbsolute(inside))return res.writeHead(404).end();
      const original=await readFile(real);
      if(!pages.has(path))return res.writeHead(200,{'content-type':mime.get(ext)}).end(original);
      const html=original.toString('utf8');
      if(html.split(sdk).length!==2)return res.writeHead(503).end();
      return res.writeHead(200,{'content-type':mime.get(ext)}).end(html.replace(sdk,localSdk));
    } catch (error) {
      if(!res.headersSent)res.writeHead(error instanceof RangeError ? 413 : error instanceof SyntaxError ? 400 : 404);
      res.end();
    }
  };
  const limits={requestTimeout:12000,headersTimeout:8000,maxHeaderSize:8192};
  const edge=external===null?createServer({cert,key,minVersion:'TLSv1.2',...limits},handle):
    createPrivateHttp(limits,handle);
  edge.maxConnections=external===null?112:40;
  edge.on('upgrade',(req,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    if(!active()||single(req,'host')!==authority||single(req,'origin')!==origin)
      return refuseUpgrade(socket,'403 Forbidden');
    if(!member(req))return refuseUpgrade(socket,'401 Unauthorized');
    if(req.url!==wsPath||req.method!=='GET'||hasBody(req)||
       single(req,'upgrade')?.toLowerCase()!=='websocket'||
       single(req,'sec-websocket-version')!=='13'||
       !/^[A-Za-z0-9+/]{22}==$/.test(single(req,'sec-websocket-key')||'')) {
      return refuseUpgrade(socket,'400 Bad Request');
    }
    const upstream=request({host:'127.0.0.1',port:upstreamPort,path:wsPath,method:'GET',timeout:4500,
      headers:{connection:'Upgrade',upgrade:'websocket',origin:external===null?origin:'http://127.0.0.1:'+upstreamPort,
        'sec-websocket-version':'13','sec-websocket-key':single(req,'sec-websocket-key')}});
    socket.on('close',()=>upstream.destroy());
    upstream.on('timeout',()=>upstream.destroy());
    upstream.on('error',()=>socket.destroy());
    upstream.on('response',response=>{response.resume();refuseUpgrade(socket,'502 Bad Gateway');});
    upstream.on('upgrade',(reply,backend,first)=>{
      if(reply.statusCode!==101||typeof reply.headers['sec-websocket-accept']!=='string') {
        backend.destroy();return socket.destroy();
      }
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+reply.headers['sec-websocket-accept']+'\r\n\r\n');
      if(first.length)socket.write(first);
      if(head.length)backend.write(head);
      const end=setTimeout(()=>{socket.destroy();backend.destroy();},Math.max(1,expiresAt*1000-Date.now()));
      socket.once('close',()=>{clearTimeout(end);backend.destroy();});
      backend.on('error',()=>socket.destroy());
      backend.once('close',()=>socket.destroy());
      socket.pipe(backend);backend.pipe(socket);
    });
    upstream.end();
  });
  edge.listen(external===null?{host:'127.0.0.1',port:0}:{host:'0.0.0.0',port:external.port});
  await once(edge,'listening');
  if(external===null){authority='127.0.0.1:'+edge.address().port;origin='https://'+authority;}
  return {edge,origin,invites:Object.fromEntries([...access].map(([role,grant])=>[role,grant.invite]))};
}
