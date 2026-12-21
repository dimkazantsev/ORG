// Opt-in hosted entrypoint. No database or credential can be provisioned here.
import {spawn} from 'node:child_process';
import {open,mkdtemp,writeFile,rename,unlink,rmdir} from 'node:fs/promises';
import {createPublicKey} from 'node:crypto';
import {tmpdir} from 'node:os';
import {createConnection} from 'node:net';
import {resolve,join,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {launchDurableOwnerPreview} from '../pilot/durable-owner-edge.mjs';
import {createRenderRelease,isReleaseSecret,readRenderReleaseEnv} from './provider.mjs';
import {checkedLease,readPrivateClassroomLease} from './private-classroom-lease.mjs';
import {preparePrivateClassroomRebind} from './private-classroom-rebind.mjs';

const root=fileURLToPath(new URL('../..',import.meta.url));
const file=Object.freeze({
 access:'/run/qwiz-local/operator-capability',
 owner:'/run/qwiz-local/owner-config.json',
 trustedJwks:'/run/qwiz-local/owner-keys.json',
 ca:'/run/qwiz-local/database-ca.pem',
 proof:'/run/qwiz-local/storage-attestation',
 runtimePassword:'/run/qwiz-local/runtime-db-password',
 authPassword:'/run/qwiz-local/auth-db-password'
});
const textKeys=[
 'RENDER','RENDER_SERVICE_TYPE','IS_PULL_REQUEST','RENDER_SERVICE_ID','RENDER_EXTERNAL_HOSTNAME','RENDER_EXTERNAL_URL',
 'QWIZ_RENDER_EXPECT_SERVICE_ID','QWIZ_RENDER_EXPECT_ORIGIN','QWIZ_RENDER_DB_PROFILE','QWIZ_RENDER_DB_HOST',
 'QWIZ_RENDER_STORAGE_ID','QWIZ_RENDER_RELEASE_PROFILE','QWIZ_RENDER_RELEASE_EXPIRES_AT'
];
const reject=()=>Error('Render protected prerequisites unavailable');
const port=n=>Number.isSafeInteger(n)&&n>=1024&&n<=65535;
const keys=env=>Object.fromEntries(textKeys.flatMap(k=>typeof env[k]==='string'?[[k,env[k]]]:[]));

export function makeWorkerEnv(env,lane,snapshotPath){
 const config=readRenderReleaseEnv(env);
 if(!['runtime','auth'].includes(lane)||config.mode==='probe'||config.dormant||typeof snapshotPath!=='string'||!isAbsolute(snapshotPath))throw reject();
 if(env.QWIZ_RENDER_RELEASE_ACCESS_FILE!==file.access||
    env.QWIZ_RENDER_DB_PROOF_FILE!==file.proof||env.QWIZ_RENDER_DB_ROOT_PEM_FILE!==file.ca||
    env.QWIZ_RENDER_RUNTIME_PASSWORD_FILE!==file.runtimePassword||env.QWIZ_RENDER_AUTH_PASSWORD_FILE!==file.authPassword||
    env.QWIZ_PREVIEW_JWKS_SNAPSHOT_FILE!==undefined||env.QWIZ_RENDER_TRUSTED_OWNER_JWKS_FILE!==file.trustedJwks||
    env.QWIZ_PREVIEW_OWNER_PROVISION_FILE!==file.owner||
    typeof env.QWIZ_RENDER_DB_HOST!=='string'||env.QWIZ_RENDER_DB_HOST.length>253||
    typeof env.QWIZ_RENDER_STORAGE_ID!=='string')throw reject();
 // Pass references, not credentials. The backend validates host/UUID, its
 // independently enrolled DB profile and TLS before emitting readiness.
 const group=config.groupRoom===undefined?{}:{
   QWIZ_RENDER_GROUP_ROOM_ID:config.groupRoom,QWIZ_RENDER_GROUP_ROOM_CODE:config.groupCode,
   QWIZ_RENDER_GROUP_MAX_PLAYERS:String(config.seats),QWIZ_RENDER_GROUP_EXPIRES_AT:String(config.expiresAt),
   ...(config.admitUntil===undefined?{}:{QWIZ_RENDER_CLASSROOM_ADMIT_UNTIL:String(config.admitUntil)})
 };
 return {
    ...keys(env),LANG:'C.UTF-8',QWIZ_PREVIEW_ENABLE_PLAY:'1',QWIZ_PREVIEW_JWKS_SNAPSHOT_FILE:snapshotPath,
    QWIZ_RENDER_DB_PROOF_FILE:file.proof,QWIZ_RENDER_DB_ROOT_PEM_FILE:file.ca,
    ...(lane==='runtime'?{QWIZ_RENDER_RUNTIME_PASSWORD_FILE:file.runtimePassword,...(config.classroom?group:{})}:
      {QWIZ_RENDER_AUTH_PASSWORD_FILE:file.authPassword,QWIZ_PREVIEW_OWNER_PROVISION_FILE:file.owner,...group,
       ...(config.websiteTeacher?{QWIZ_RENDER_WEBSITE_TEACHER:'1'}:{})})
 };
}
async function boundedSecret(path,cap){
 // Never enumerate the secret directory or expose file contents in errors.
 let handle;
 try{
   handle=await open(path,'r');
   const {size}=await handle.stat();
   if(size<1||size>cap)throw reject();
   const bytes=Buffer.alloc(cap+1);
   const {bytesRead}=await handle.read(bytes,0,bytes.length,0);
   if(bytesRead!==size||bytesRead<1||bytesRead>cap)throw reject();
   const value=bytes.subarray(0,bytesRead).toString('utf8');
   bytes.fill(0);
   return value;
 }catch{throw reject();}
 finally{try{await handle?.close();}catch{}}
}
// Trust is a statically approved single public signer mounted explicitly by
// the operator, not a stale runtime snapshot or a fetched network JWKS. Stamp
// only this pinned key into a fresh volatile snapshot for this boot/window.
export function freshOwnerSnapshot(source, now=Date.now){
 let v;try{v=JSON.parse(source);}catch{throw reject();}
 if(!v||Object.keys(v).sort().join(',')!=='issuer,jwks'||v.issuer!=='https://qwiz-persistent-preview.invalid/auth/v1'||
    !v.jwks||Object.keys(v.jwks).join(',')!=='keys'||!Array.isArray(v.jwks.keys)||v.jwks.keys.length!==1)throw reject();
 const key=v.jwks.keys[0];
 if(!key||Object.keys(key).sort().join(',')!=='alg,crv,kid,kty,use,x,y'||key.alg!=='ES256'||key.crv!=='P-256'||
    key.kid!=='preview-owner'||key.kty!=='EC'||key.use!=='sig'||!isReleaseSecret(key.x)||!isReleaseSecret(key.y))throw reject();
 try{createPublicKey({key,format:'jwk'});}catch{throw reject();}
 return {issuer:v.issuer,fetched_at:Math.floor(now()/1000),jwks:{keys:[key]}};
}
export async function volatileSnapshot({readTrusted=()=>boundedSecret(file.trustedJwks,66560),now=Date.now}={}){
 const trusted=freshOwnerSnapshot(await readTrusted(),now);
 const keyId=s=>JSON.stringify([s.issuer,s.jwks.keys[0].x,s.jwks.keys[0].y]);
 const expected=keyId(trusted);let stamped=trusted.fetched_at;
 const dir=await mkdtemp(join(tmpdir(),'qwiz-render-trust-'));
 const path=join(dir,'owner-jwks.json'),draft=join(dir,'owner-jwks.next');
 const erase=async()=>{for(const p of [draft,path]){try{await unlink(p);}catch{}}try{await rmdir(dir);}catch{}};
 const renew=async()=>{
   const fresh=freshOwnerSnapshot(await readTrusted(),now);
   // A persistent process never accepts a different signer by refreshing it.
   // Revoke/change the trusted public mount only by an authorized new boot.
   if(keyId(fresh)!==expected||fresh.fetched_at<=stamped)throw reject();
   try{
     await writeFile(draft,JSON.stringify(fresh),{flag:'wx',mode:0o600});
     await rename(draft,path);stamped=fresh.fetched_at;
   }catch{throw reject();}
 };
 try{await writeFile(path,JSON.stringify(trusted),{flag:'wx',mode:0o600});return {path,erase,renew};}
 catch{await erase();throw reject();}
}
export const parseWorkerFrame=(line,name,generation)=>{
 if(typeof line!=='string'||line.length>128||!['authPort','upstreamPort'].includes(name))throw reject();
 let v;try{v=JSON.parse(line);}catch{throw reject();}
 if(!v||typeof v!=='object'||Array.isArray(v)||!port(v[name]))throw reject();
 if(generation===undefined){if(Object.keys(v).join(',')!==name)throw reject();}
 else if(Object.keys(v).length!==2||v.generation!==generation||JSON.stringify(v)!==line)throw reject();
 return v[name];
};
export function privateWorkerInput(env,lease,now=Date.now){
 const flag='QWIZ_RENDER_PRIVATE_LEASE_PIPE';
 if(env[flag]!==undefined)throw reject();
 if(lease===undefined)return {env,input:undefined,generation:undefined};
 if(env.QWIZ_RENDER_RELEASE_PROFILE!=='classroom-dynamic-v1'||env.QWIZ_RENDER_DB_PROFILE!=='isolated-neon-v1'||
    ['QWIZ_RENDER_GROUP_ROOM_ID','QWIZ_RENDER_GROUP_ROOM_CODE','QWIZ_RENDER_GROUP_MAX_PLAYERS',
     'QWIZ_RENDER_GROUP_EXPIRES_AT','QWIZ_RENDER_CLASSROOM_ADMIT_UNTIL'].some(k=>env[k]!==undefined))throw reject();
 const values=checkedLease(lease,now);
 // The private parent sends the descriptor on the already inherited stdin
 // channel. Only a fixed presence flag is in env; there is no temp file.
 const input=JSON.stringify({version:1,...values})+'\n';
 if(Buffer.byteLength(input)>1024)throw reject();
 return {env:{...env,[flag]:'1'},input,generation:values.generation};
}
function launchWorker(binary,env,name,exit,lease){
 const boot=privateWorkerInput(env,lease);
 const p=spawn(resolve(root,'bin',binary),[],{env:boot.env,stdio:['pipe','pipe','ignore'],windowsHide:true});
 p.stdin.on('error',()=>{});
 let completed=false,done;
 const closed=new Promise(resolve=>{
   p.once('close',()=>{
    completed=true;resolve();
    done?.reject(reject());
    exit();
   });
 });
 const ready=new Promise((resolve,rejectFrame)=>{
   done={resolve,reject:rejectFrame};
   let prefix='';
   function onData(chunk){
      const string=prefix+chunk.toString('utf8');
      if(string.length>128){p.stdout.removeListener('data',onData);p.stdout.resume();rejectFrame(reject());return;}
      const newline=string.indexOf('\n');
      if(newline<0){prefix=string;return;}
      p.stdout.removeListener('data',onData);p.stdout.resume();
      if(string.slice(newline+1).length>0){rejectFrame(reject());return;}
      try{resolve(parseWorkerFrame(string.slice(0,newline).trimEnd(),name,boot.generation));}catch{rejectFrame(reject());}
   }
   p.stdout.on('data',onData);
   p.once('error',()=>rejectFrame(reject()));
   if(boot.input!==undefined)p.stdin.write(boot.input,error=>{if(error)rejectFrame(reject());});
 });
 ready.catch(()=>{});
 return {ready,closed,alive:()=>!completed&&p.exitCode===null&&p.signalCode===null,
   async stop(){
    if(!completed){
     p.stdin.end();
     if(!await Promise.race([closed.then(()=>true),delay(1200,false,{ref:false})]))p.kill('SIGTERM');
     if(!await Promise.race([closed.then(()=>true),delay(1300,false,{ref:false})]))p.kill('SIGKILL');
    }
    await closed;
   }
 };
}
function loopback(port){
 return new Promise((ok,no)=>{
   const s=createConnection({host:'127.0.0.1',port});
   s.setTimeout(1500);
   s.once('connect',()=>{s.destroy();ok();});
   s.once('timeout',()=>s.destroy(reject()));
   s.once('error',()=>no(reject()));
 });
}
export async function retireClassroom(release,edge,workers,erase){
 if(!release.config.keepIdle)throw reject();
 release.retireRoom();
 edge.closeRoomConnections();
 try{
   const stopped=await Promise.allSettled(workers.map(w=>w.stop()));
   if(stopped.some(s=>s.status==='rejected'))throw reject();
 }finally{await erase();}
}
// A dynamic launch has one pair at a time. No code/ID comes from env or
// from the public listener. When inactive the guest plane stays closed.
export async function launchClassroomDriver({release,edge,authEnv,runtimeEnv,edgeSecret,onCrash,
     start=launchWorker,checkPort=loopback,readLease=p=>readPrivateClassroomLease(p,edgeSecret)}){
 const publicPort=release.config.port;
 let closing=false,state=null,currentPair=null;
 const boot=async lease=>{
   if(closing)throw reject();
   let intended=false,initializing=true,children=[],timer;
   const closed=()=>{if(!closing&&!intended&&!initializing)onCrash();};
   const shutdown=async()=>{intended=true;await Promise.all(children.map(w=>w.stop()));};
   try{
     children.push(start('durable_owner_auth',authEnv,'authPort',closed,lease));
     children.push(start('persistent_preview',runtimeEnv,'upstreamPort',closed,lease));
     const [a,b]=await Promise.race([Promise.all(children.map(w=>w.ready)),
       new Promise((_,no)=>{timer=setTimeout(()=>no(reject()),20000);})]);
     if(!port(a)||!port(b)||a===b||[a,b].includes(publicPort))throw reject();
     await Promise.all([checkPort(a),checkPort(b)]);
     const alive=()=>!intended&&children.every(w=>w.alive());
     if(!alive()||closing)throw reject();
     const pair={auth:{port:a,ready:true,generation:lease?.generation},
       runtime:{port:b,ready:true,generation:lease?.generation},alive,async stop(){
         if(currentPair===pair){release.detachBackends();edge.closeGuestConnections();currentPair=null;}
         await shutdown();
       }};
     if(!lease)release.setBackends({authPort:a,upstreamPort:b});
     currentPair=pair;initializing=false;return pair;
   }catch{await shutdown();throw reject();}finally{clearTimeout(timer);}
 };
 const owner=await boot();
 try{
   state=preparePrivateClassroomRebind({ownerPair:owner,publicPort,readLease,bootScoped:boot,restoreOwner:()=>boot(),
    enableGuest(l,p){release.setBackends(p);release.openScope(l,p);},
    closeGuest(){release.withdrawScope();edge.closeGuestConnections();}});
   await state.recover();
   if(!currentPair?.alive())throw reject();
 }catch{closing=true;await (state?.close()??owner.stop());throw reject();}
 return {async committedPrepare(expected){
   if(closing)return false;
   // A concurrent prepare may supersede this one before it gets a receipt.
   const ok=await state.committedOwnerPrepare(expected);
   const scoped=state.current();
   if(!closing&&!currentPair?.alive())onCrash();
   return ok&&scoped?.room===expected.room&&scoped?.code===expected.code;
 },async close(){closing=true;await state.close();}};
}
async function initialize(env){
 const config=readRenderReleaseEnv(env);
 if(config.mode==='probe'||config.dormant){
   const release=createRenderRelease(env);
   const edge=await launchDurableOwnerPreview({repo:root,renderGate:release});
   for(const name of ['SIGINT','SIGTERM'])process.once(name,()=>void edge.close());
   return;
 }
 if(env.QWIZ_RENDER_TRUSTED_OWNER_JWKS_FILE!==file.trustedJwks)throw reject();
 const access=(await boundedSecret(file.access,128)).trim();
 let owner;
 try{owner=JSON.parse(await boundedSecret(file.owner,8192));}catch{throw reject();}
 if(!isReleaseSecret(access)||!isReleaseSecret(owner?.edge_secret_b64))throw reject();
 const release=createRenderRelease(env,{accessKey:access});
 const snapshot=await volatileSnapshot();
 let edge,runtimeEnv,authEnv,driver;const edgeSecret=owner.edge_secret_b64;
 try{
   runtimeEnv=makeWorkerEnv(env,'runtime',snapshot.path);authEnv=makeWorkerEnv(env,'auth',snapshot.path);
   edge=await launchDurableOwnerPreview({repo:root,renderGate:release,enablePlay:true,edgeSecret,...(config.dynamic?{committedPrepare:expected=>driver?.committedPrepare(expected)??false}:{})});
 }catch{await snapshot.erase();throw reject();}
 owner=null;
 let closing=null,retirement=null,renewal=null,wakeTimer,trustTimer,workers=[];
 const stop=failed=>{
   if(closing)return closing;
   release.invalidate();
   clearTimeout(wakeTimer);clearInterval(trustTimer);
   if(failed)process.exitCode=1;
   closing=Promise.allSettled([edge.close(),...(driver?[driver.close()]:retirement?[retirement]:workers.map(w=>w.stop())),...(renewal?[renewal]:[])]).then(async results=>{
      await snapshot.erase();
      if(results.some(s=>s.status==='rejected'))process.exitCode=1;
   });
   return closing;
 };
 for(const name of ['SIGINT','SIGTERM'])process.once(name,()=>void stop(false));
 if(config.ownerContinuity){
   // The workers already watch this approved volatile file. Renew well before
   // their 900s hard limit, or stop both lanes and fail closed on any drift.
   trustTimer=setInterval(()=>{
     if(closing||renewal)return;
     const next=snapshot.renew();renewal=next;
     next.then(()=>{if(renewal===next)renewal=null;},()=>void stop(true));
   },300000);
 }else wakeTimer=setTimeout(()=>{
   if(!config.keepIdle){void stop(false);return;}
   retirement=retireClassroom(release,edge,workers,snapshot.erase);
   retirement.catch(()=>void stop(true));
 },Math.max(1,config.expiresAt*1000-Date.now()));
 if(config.dynamic){
   try{
     driver=await launchClassroomDriver({release,edge,runtimeEnv,authEnv,edgeSecret,onCrash:()=>void stop(true)});
     if(closing)await driver.close();
   }catch{await stop(true);throw reject();}
   return;
 }
 const workerClosed=()=>{if(!retirement)void stop(true);};
 workers=[
   launchWorker('durable_owner_auth',authEnv,'authPort',workerClosed),
   launchWorker('persistent_preview',runtimeEnv,'upstreamPort',workerClosed)
 ];
 let startupTimer;
 try{
   const [authPort,upstreamPort]=await Promise.race([
      Promise.all(workers.map(w=>w.ready)),
      new Promise((_,no)=>{startupTimer=setTimeout(()=>no(reject()),20000);})
   ]);
   if(!workers.every(w=>w.alive()))throw reject();
   await Promise.all([loopback(authPort),loopback(upstreamPort)]);
   if(!workers.every(w=>w.alive()))throw reject();
   release.setBackends({authPort,upstreamPort});
 }catch{
   if(retirement){await retirement;return;}
   await stop(true);throw reject();
 }
 finally{clearTimeout(startupTimer);}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{await initialize(process.env);}catch{
  // Never emit env, child stdout/stderr, paths or DB/provider diagnostics.
  console.error('Render release startup refused.');
  process.exitCode=1;
 }
}
