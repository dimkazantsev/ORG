/* Local synthetic container gate. Never pulls, grants public networking or
 * runs against a remote Docker context. Chromium and TLS proxy are outside
 * the constrained app/Node/PostgreSQL container. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash,randomBytes,X509Certificate} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createServer,request as tlsRequest} from 'node:https';
import {once} from 'node:events';
import {checkServerIdentity} from 'node:tls';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,posix} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {budget,cleanPair,cpuCounters,dockerCaps,eventCounts} from './container-budget.mjs';
import {acceptPilot} from '../browser/pilot-role-e2e.mjs';

const run=promisify(execFile);
const getModule=createRequire(import.meta.url);
async function humanInvite({origin,pin,invite}){
 const {chromium}=getModule(process.env.QWIZ_PLAYWRIGHT_MODULE||'playwright');
 const browser=await chromium.launch({headless:true,
  ...(process.env.QWIZ_PILOT_CHROMIUM?{executablePath:process.env.QWIZ_PILOT_CHROMIUM}:{}),
  args:['--ignore-certificate-errors-spki-list='+pin]});
 try{
  const c=await browser.newContext({serviceWorkers:'block'}),p=await c.newPage();
  assert.equal((await p.goto(origin+'/pilot/access',{waitUntil:'domcontentloaded'})).status(),200);
  const input=p.locator('input#invite[type=password]');
  await input.fill(invite);
  await Promise.all([
   p.waitForURL(origin+'/next/',{timeout:12000}),
   p.locator('form button[type=submit]').click()
  ]);
  assert.equal(new URL(p.url()).search,'');assert.equal(new URL(p.url()).hash,'');
  const cookie=(await c.cookies(origin)).find(c=>c.name==='__Host-qwiz-pilot');
  assert.equal(cookie?.secure,true);assert.equal(cookie.httpOnly,true);assert.equal(cookie.sameSite,'Strict');
 }finally{await browser.close();}
}
const docker=(args,opts={})=>run('docker',args,{timeout:15000,maxBuffer:512*1024,windowsHide:true,...opts});
const image=process.argv[2]||'qwiz-closed-pilot:qa-locked';
assert.match(image,/^(sha256:[a-f0-9]{64}|qwiz-closed-pilot:qa-locked)$/);
const local=await docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
assert.match(local.stdout.trim(),/^(?:unix:\/\/\/|npipe:\/\/\/)/,'a remote Docker context is prohibited');
assert.ok(!process.env.DOCKER_HOST||/^(?:unix:\/\/\/|npipe:\/\/\/)/.test(process.env.DOCKER_HOST),'a remote Docker endpoint is prohibited');
assert.equal((await docker(['info','--format','{{.OSType}}/{{.CgroupVersion}}'])).stdout.trim(),'linux/2');
const manifestFormat='{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}},"sizeBytes":{{json .Size}}}';
const manifest=JSON.parse((await docker(['image','inspect','-f',manifestFormat,image])).stdout);
const imageId=manifest.id;
assert.equal(manifest.os,'linux');assert.match(manifest.architecture,/^(amd64|arm64)$/);
assert.ok(Number.isSafeInteger(manifest.sizeBytes)&&manifest.sizeBytes>0);
assert.match(imageId,/^sha256:[a-f0-9]{64}$/);

const keyFile='key.pem',certFile='cert.pem';
const tmpRoot=await realpath(tmpdir());
const temp=await realpath(await mkdtemp(join(tmpRoot,'qwiz-oci-accept-')));
assert.equal(dirname(temp),tmpRoot);assert.match(basename(temp),/^qwiz-oci-accept-[A-Za-z0-9]{6}$/);
const idLabel=randomBytes(12).toString('hex'),name='qwiz-oci-'+idLabel;
const invites=Object.fromEntries(['host','player','projector'].map(role=>[role,randomBytes(32).toString('base64url')]));
const active=new Set();
let cid=null,proxy=null,upstreamPort=0,stage='tls',startAttempted=false,observeAssets=false;
const badAssets=[];
const probe=({target,cert,path='/',origin,method='GET',token,headerHost,readBody=false})=>new Promise((resolve,reject)=>{
 const headers={};if(headerHost)headers.host=headerHost;if(origin)headers.origin=origin;if(token)headers.authorization='Bearer '+token;
 const r=tlsRequest(target+path,{ca:cert,method,headers,timeout:3000,
  checkServerIdentity:(_sni,presented)=>checkServerIdentity(new URL(target).hostname,presented)},res=>{
  if(!readBody){res.resume();res.once('end',()=>resolve(res.statusCode));return;}
  let body='';res.setEncoding('utf8');
  res.on('data',part=>{body+=part;if(body.length>16384)r.destroy(Error('oversize probe body'));});
  res.once('end',()=>resolve({status:res.statusCode,body}));res.once('error',reject);
 });
 r.once('timeout',()=>r.destroy(Error('probe timeout')));r.once('error',reject);r.end();
});
// Do not use global Docker logs/inspect for diagnosis: image startup values
// include disposable credentials. Only the known nonsecret fields are read.
const inspectFormat='{"Config":{"Labels":{{json .Config.Labels}}},"HostConfig":{{json .HostConfig}},"Mounts":{{json .Mounts}},"State":{{json .State}},"Ports":{{json .NetworkSettings.Ports}}}';
const inspect=async()=>JSON.parse((await docker(['inspect','--format',inspectFormat,cid])).stdout);
const inBox=async(...cmd)=>(await docker(['exec',cid,...cmd])).stdout;
function proxyRequest(client,downstream){
 if(!upstreamPort){downstream.writeHead(503).end();return;}
 const upstream=httpRequest({hostname:'127.0.0.1',port:upstreamPort,method:client.method,path:client.url,
  headers:{...client.headers,'x-forwarded-proto':'https'},timeout:8000},res=>{
   if(observeAssets&&res.statusCode>=400&&client.url.startsWith('/next/')){
    const name=client.url.split('?')[0];if(!badAssets.includes(name))badAssets.push(name);
   }
   downstream.writeHead(res.statusCode,res.headers);res.pipe(downstream);
  });
 upstream.on('timeout',()=>upstream.destroy());
 upstream.on('error',()=>{if(!downstream.headersSent)downstream.writeHead(502);downstream.end();});
 client.on('aborted',()=>upstream.destroy());client.pipe(upstream);
}
function proxyUpgrade(req,socket,head){
 if(!upstreamPort){socket.destroy();return;}
 const call=httpRequest({hostname:'127.0.0.1',port:upstreamPort,method:'GET',path:req.url,
  headers:{...req.headers,'x-forwarded-proto':'https'},timeout:5000});
 call.on('upgrade',(reply,peer,first)=>{
  const raw=reply.rawHeaders;
  let headers='HTTP/1.1 101 Switching Protocols\r\n';
  for(let i=0;i<raw.length;i+=2)headers+=raw[i]+': '+raw[i+1]+'\r\n';
  socket.write(headers+'\r\n');
  if(first.length)socket.write(first);
  if(head.length)peer.write(head);
  socket.on('error',()=>peer.destroy());peer.on('error',()=>socket.destroy());
  socket.on('close',()=>peer.destroy());peer.on('close',()=>socket.destroy());
  socket.pipe(peer).pipe(socket);
 });
 call.on('response',resp=>{
  const status=resp.statusCode||502;resp.resume();
  socket.end('HTTP/1.1 '+status+' Pilot Denied\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
 });
 call.on('timeout',()=>call.destroy());call.on('error',()=>socket.destroy());call.end();
}
async function snapshot(){
 const [_c,s,e]=await Promise.all([
  inBox('cat','/sys/fs/cgroup/memory.max','/sys/fs/cgroup/memory.swap.max','/sys/fs/cgroup/cpu.max','/sys/fs/cgroup/memory.peak'),
  inBox('cat','/sys/fs/cgroup/cpu.stat'),
  inBox('cat','/sys/fs/cgroup/memory.events')
 ]);
 return {budget:budget({limits:_c}),cpu:cpuCounters(s),events:eventCounts(e)};
}
try{
 const keyPath=join(temp,keyFile),certPath=join(temp,certFile);
 await run(process.env.QWIZ_PILOT_OPENSSL||'openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes',
  '-days','1','-subj','/CN=QWIZ synthetic container gate','-addext','subjectAltName=IP:127.0.0.1','-keyout',keyPath,'-out',certPath],
  {timeout:12000,maxBuffer:64*1024,windowsHide:true});
 const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
 const pin=createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
 proxy=createServer({key,cert},proxyRequest);
 proxy.on('upgrade',proxyUpgrade);
 proxy.on('connection',s=>{active.add(s);s.on('close',()=>active.delete(s));});
 proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
 const origin='https://127.0.0.1:'+proxy.address().port;
 const deadline=Math.floor(Date.now()/1000)+300,config=join(temp,'local.env');
 await writeFile(config,['PORT=8080','QWIZ_PILOT_ORIGIN='+origin,'QWIZ_PILOT_EXPIRES_AT='+deadline,
  'QWIZ_PILOT_CONTAINER_ASSERTIONS=1',...Object.entries(invites).map(([role,token])=>'QWIZ_PILOT_INVITE_'+role.toUpperCase()+'='+token),''].join('\n'),{mode:0o600,flag:'wx'});
 stage='start';
 const started=performance.now();
 startAttempted=true;
 const launched=await docker(['run','-d','--pull=never','--name',name,'--label','test.qwiz.container='+idLabel,
  '--memory=256m','--memory-swap=256m','--cpus=0.25','--read-only','--tmpfs','/tmp:rw,nosuid,nodev,mode=1777,size=160m',
  '--cap-drop=ALL','--security-opt=no-new-privileges','-p','127.0.0.1::8080','--env-file',config,imageId]);
 cid=launched.stdout.trim();
 assert.match(cid,/^[a-f0-9]{64}$/);
 const box=await inspect();dockerCaps(box,idLabel);
 const ports=box.Ports['8080/tcp'];assert.equal(ports.length,1);assert.equal(ports[0].HostIp,'127.0.0.1');
 upstreamPort=Number(ports[0].HostPort);assert.ok(Number.isInteger(upstreamPort)&&upstreamPort>0);
 const startSample=await snapshot();
 stage='startup readiness';
 let ready=false;
 while(!ready&&performance.now()-started<120000){
  const progress=await inspect();
  assert.equal(progress.State.OOMKilled,false);assert.equal(progress.State.Running,true);
  try{
   const proof=await inBox('bash','-ec',"exec 3<>/dev/tcp/127.0.0.1/8080; printf 'GET /__pilot_ready HTTP/1.1\\r\\nHost: 127.0.0.1:8080\\r\\nConnection: close\\r\\n\\r\\n' >&3; IFS= read -r line <&3; case \"$line\" in 'HTTP/1.1 204 '*) printf ready;; *) exit 1;; esac");
   ready=proof==='ready';
  }catch{await delay(400);}
 }
 assert.ok(ready,'native localhost readiness did not succeed');
 const startupMs=Math.round(performance.now()-started);
 stage='combined process inventory';
 const processPaths=await inBox('bash','-ec',"for exe in /proc/[0-9]*/exe; do readlink \"$exe\" 2>/dev/null || :; done");
 const processNames=processPaths.split(/\r?\n/).map(s=>posix.basename(s.trim()));
 for(const component of ['node','closed_pilot','postgres'])assert.ok(processNames.includes(component),'missing combined cgroup component: '+component);
 stage='kernel cgroup sample after readiness';
 const readySample=await snapshot();cleanPair(startSample.events,readySample.events);

 stage='scoped TLS/private readiness';
 assert.equal(await probe({target:origin,cert,path:'/__pilot_ready'}),401);
 stage='scoped provider health';
 assert.equal(await probe({target:origin,cert,path:'/__pilot_provider_health'}),204);
 stage='human invite form served';
 const form=await probe({target:origin,cert,path:'/pilot/access',readBody:true});
 assert.equal(form.status,200);assert.match(form.body,/<input[^>]+id="invite"[^>]+type="password"/);
 assert.match(form.body,/<button[^>]+type="submit"/);
 stage='scoped HTTP Host with independently verified TLS';
 assert.equal(await probe({target:origin,cert,path:'/pilot/access',headerHost:'outside.invalid'}),403);
 stage='unauthenticated roles and copied link';
 for(const path of ['/next/','/next/?room=00000001','/next/workspace.html','/pilot/client.js','/pilot/session','/pilot/session/projector']){
  assert.ok([401,403,404].includes(await probe({target:origin,cert,path})),'uninvited page/session exposed at '+path);
 }
 stage='scoped HTTP Origin';
 assert.equal(await probe({target:origin,cert,path:'/pilot/access',origin:'https://outside.invalid',method:'POST',token:invites.host}),403);
 const readPg=async code=>{
  assert.match(code,/^[A-F0-9]{8}$/);
  return JSON.parse(await inBox('node','/app/rust-core/pilot/container-audit.mjs',code));
 };
 observeAssets=true;
 stage='human invitation form outside container';
 await humanInvite({origin,pin,invite:invites.player});
 const preGameSample=await snapshot();
 cleanPair(readySample.events,preGameSample.events);
 stage='original role flow outside container';
 await acceptPilot({origin,certPath,pin,invites},readPg);
 observeAssets=false;
 assert.deepEqual(badAssets,[],'required original assets did not load');
 const end=await snapshot();
 cleanPair(readySample.events,end.events);
 assert.ok(end.budget.peakBytes>=readySample.budget.peakBytes);
 assert.ok(end.cpu.usage_usec>=readySample.cpu.usage_usec);
 assert.equal((await inspect()).State.OOMKilled,false);

 stage='forced teardown';
 // Remove only the Docker container verified above as created and labelled
 // by this run. No host paths / named volumes are mounted.
 await docker(['kill','--signal','KILL',cid]);
 assert.equal((await inspect()).State.Running,false);
 assert.equal(await probe({target:origin,cert,path:'/next/'}),502);
 await docker(['rm','-f',cid]);
 const left=(await docker(['ps','-a','--filter','label=test.qwiz.container='+idLabel,'--format','{{.ID}}'])).stdout;
 assert.equal(left.trim(),'');cid=null;
 console.log('QWIZ_OCI_RESOURCE '+JSON.stringify({imageId,imageArchitecture:manifest.architecture,imageSizeBytes:manifest.sizeBytes,startupMs,readyPeakBytes:readySample.budget.peakBytes,
  ...end.budget,oom:end.events.oom,oomKill:end.events.oom_kill,gameCpuUsec:end.cpu.usage_usec-preGameSample.cpu.usage_usec,
  gameCpuThrottles:end.cpu.nr_throttled-preGameSample.cpu.nr_throttled,
  gameCpuThrottledUsec:end.cpu.throttled_usec-preGameSample.cpu.throttled_usec,forcedCleanup:true,externalReadinessDenied:true,humanInviteForm:true,originalAssetsOk:true}));
}catch(error){
 console.error('closed pilot container gate failed: '+stage+' ('+String(error?.name??'Error')+')');
 if(typeof error?.code==='number'||/^[A-Z_]{2,48}$/.test(error?.code??''))
  console.error('child exit='+error.code);
 if(cid)try{
  const {State:s}=await inspect();console.error(JSON.stringify({running:s.Running,exitCode:s.ExitCode,oomKilled:s.OOMKilled,health:s.Health?.Status??null}));
 }catch{}
 // Child stderr/stdout may contain disposable keys or a test access cookie.
 if(error instanceof assert.AssertionError||stage==='original role flow outside container'||stage==='human invitation form outside container'){
  let message=String(error?.message??'').split('\n')[0];
  for(const secret of Object.values(invites))message=message.replaceAll(secret,'[redacted]');
  console.error(message.slice(0,200));
 }
 process.exitCode=1;
}finally{
 if(startAttempted){
  try{
   // A timed-out docker run can have created this container without returning
   // the ID. Recover only the unique label assigned before issuing that run.
   const ownedIds=(await docker(['ps','-a','--no-trunc','--filter','label=test.qwiz.container='+idLabel,'--format','{{.ID}}'])).stdout.trim().split(/\s+/).filter(Boolean);
   assert.ok(ownedIds.length<=1);
   if(ownedIds.length){
    assert.match(ownedIds[0],/^[a-f0-9]{64}$/);cid=ownedIds[0];
    const owned=await inspect();assert.equal(owned.Config.Labels['test.qwiz.container'],idLabel);
    await docker(['rm','-f',cid]);
   }
  }catch{console.error('owned container could not be removed by the acceptance gate');process.exitCode=1;}
 }
 if(proxy)proxy.close();
 for(const socket of active)socket.destroy();
 assert.equal(await realpath(temp),temp);assert.equal(dirname(temp),tmpRoot);
 await rm(temp,{recursive:true,force:true});
}
