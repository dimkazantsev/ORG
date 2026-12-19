// Supervises a fresh synthetic PostgreSQL cluster, Rust and protected TLS.
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {createHash,randomBytes,X509Certificate} from 'node:crypto';
import {once} from 'node:events';
import {chmod,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {externalPilotProfile,externalProviderWindow,launchIngress,launchProviderProbe} from './ingress.mjs';

const exec=promisify(execFile);
const repo=fileURLToPath(new URL('../..',import.meta.url));
const suffix=process.platform==='win32'?'.exe':'';
const pgUser='qwiz_pilot_setup';
const db='qwiz_geo_stand';
const baseEnv=Object.fromEntries(Object.entries(process.env)
  .filter(([name])=>!/^PG/i.test(name)&&!/^QWIZ_PILOT_/i.test(name)));
async function execute(stage,binary,args) {
  try{return await exec(binary,args,{env:baseEnv,windowsHide:true,timeout:30000});}
  catch{throw Error('closed pilot failed at '+stage);}
}
const absolute=(name)=>{
  const path=process.env[name];
  assert.ok(path&&isAbsolute(path),'required absolute local program path: '+name);
  return path;
};

async function port() {
  const listener=createServer();
  listener.listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port=listener.address().port;
  await new Promise((done,fail)=>listener.close(error=>error?fail(error):done()));
  return port;
}

async function setup(body,external=null,auditEnabled=false) {
  const pg=absolute('QWIZ_PILOT_PG_BIN');
  const rust=absolute('QWIZ_PILOT_RUST');
  const {Client}=createRequire(import.meta.url)(absolute('QWIZ_PILOT_PG_DRIVER'));
  const openssl=external===null?absolute('QWIZ_PILOT_OPENSSL'):null;
  const pgTool=name=>join(pg,name+suffix);
  const parent=await realpath(tmpdir());
  const base=await realpath(await mkdtemp(join(parent,'qwiz-closed-pilot-')));
  assert.equal(dirname(base),parent);
  assert.match(basename(base),/^qwiz-closed-pilot-[A-Za-z0-9]{6}$/);
  const data=join(base,'pgdata'),passFile=join(base,'pgpass'),keyPath=join(base,'tls-key.pem'),certPath=join(base,'tls-cert.pem');
  const pgPassword=randomBytes(32).toString('base64url');
  const proof=randomBytes(32).toString('base64url');
  let pgStarted=false, edge, child, childFailure, deadline, audit;
  let stop;
  const stopped=new Promise(resolve=>{stop=resolve;});
  const stopRequested=()=>stop();
  process.once('SIGINT',stopRequested);
  process.once('SIGTERM',stopRequested);
  const sockets=new Set();
  try {
    await writeFile(passFile,pgPassword+'\n',{mode:0o600,flag:'wx'});
    await execute('fresh database initialization',pgTool('initdb'),['-D',data,'-U',pgUser,'--pwfile='+passFile,'--auth-host=scram-sha-256',
       '--auth-local=scram-sha-256','--encoding=UTF8','--locale=C','--no-instructions',...(external===null?[]:['--set=shared_buffers=8MB','--set=wal_buffers=512kB','--set=max_connections=12','--wal-segsize=4'])]);
    await rm(passFile);
    const pgPort=await port();
    // The test database never accepts external connections or Unix sockets.
    // pg_ctl quotes -o as a single string; it contains only a numeric port.
    const starting=spawn(pgTool('pg_ctl'),['start','-D',data,'-l',join(base,'postgres.log'),'-w','-t','15','-o',
      '-h 127.0.0.1 -p '+pgPort+' -c unix_socket_directories='+
        (external===null?'':' -c max_connections=12 -c shared_buffers=8MB -c work_mem=1MB -c maintenance_work_mem=8MB -c max_wal_size=48MB -c wal_buffers=512kB -c max_parallel_workers=0 -c jit=off')],{env:baseEnv,stdio:'ignore',windowsHide:true});
    const [started]=await once(starting,'exit');
    if(started!==0)throw Error('fresh loopback PostgreSQL refused startup');
    pgStarted=true;
    const q=async (database, action)=>{
      const client=new Client({host:'127.0.0.1',port:pgPort,user:pgUser,password:pgPassword,
        database,connectionTimeoutMillis:3000,query_timeout:6000,statement_timeout:5000,ssl:false});
      try{
        await client.connect();
        return await action(client);
      }catch{throw Error('fresh loopback PostgreSQL query failed');}
      finally{await client.end();}
    };
    await q('postgres',client=>client.query('CREATE DATABASE '+db));
    await q(db,async client=>{
      await client.query('CREATE TABLE public.qwiz_pilot_fresh_cluster (marker text NOT NULL)');
      await client.query('REVOKE ALL ON public.qwiz_pilot_fresh_cluster FROM PUBLIC');
      await client.query('INSERT INTO public.qwiz_pilot_fresh_cluster VALUES ($1)',[proof]);
    });
    let key,cert,pin;
    if(openssl!==null){
      await execute('local certificate generation',openssl,['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
        '-subj','/CN=QWIZ closed local pilot','-addext','subjectAltName=IP:127.0.0.1',
        '-keyout',keyPath,'-out',certPath]);
      [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
      pin=createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
    }
    const setupDsn='host=127.0.0.1 port='+pgPort+' user='+pgUser+' dbname='+db+' password='+pgPassword+' connect_timeout=3';
    child=spawn(rust,[],{env:{...baseEnv,QWIZ_PILOT_PG_SETUP:setupDsn,QWIZ_PILOT_DB_PROOF:proof},
      stdio:['pipe','pipe','pipe'],windowsHide:true});
    child.stdin.on('error',()=>{});
    let failureLine='';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',data=>{if(failureLine.length<256)failureLine+=data;});
    childFailure=new Promise((_,reject)=>{
      child.once('error',()=>reject(Error('cannot start guarded Rust pilot process')));
      child.once('exit',()=>reject(Error(failureLine.trim()||'guarded Rust pilot process exited')));
    });
    const output=createInterface({input:child.stdout});
    const [line]=await Promise.race([once(output,'line'),childFailure,
      delay(15000,null,{ref:false}).then(()=>{throw Error('guarded Rust pilot startup timed out');})]);
    output.close();
    const settings=JSON.parse(line);
    const expiresAt=Math.min(settings.expiresAt,external?.expiresAt??settings.expiresAt);
    const result=await launchIngress({key,cert,repo,upstreamPort:settings.upstreamPort,
      sessions:settings.roles,expiresAt,external});
    edge=result.edge;
    edge.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
    const expiry=new Promise((resolve,reject)=>{
      deadline=setTimeout(()=>external===null?reject(Error('closed pilot time window expired')):resolve(),Math.max(1,expiresAt*1000-Date.now()));
      deadline.unref();
    });
    const context={origin:result.origin,certPath,pin,invites:result.invites};
    const readPg=async code=>{
      assert.match(code,/^[A-Z0-9]{8}$/,'pilot room code');
      return await q(db,async client=>{
        await client.query('BEGIN READ ONLY');
        try{
          const {rows}=await client.query(
            "SELECT jsonb_build_object('phase',r.phase,'score',t.score,'raw_receipts',"
            +"(SELECT count(*) FROM public.org_next_answers WHERE room_id=r.id)) AS outcome "
            +"FROM public.org_next_rooms r JOIN public.org_next_teams t ON t.room_id=r.id WHERE r.code=$1",[code]);
          assert.equal(rows.length,1);
          return rows[0].outcome;
        }finally{await client.query('ROLLBACK');}
      });
    };
    if(auditEnabled){
      // A runner with docker exec may verify aggregate durable results. The
      // socket is absent in deployment mode and no DB identity leaves this process.
      audit=createServer({allowHalfOpen:true},socket=>{
        let input='';
        socket.setTimeout(3000,()=>socket.destroy());
        socket.on('error',()=>socket.destroy());
        socket.on('data',async chunk=>{
          input+=chunk.toString('utf8');
          if(input.length>9){socket.destroy();return;}
          if(!input.endsWith('\n'))return;
          socket.pause();
          const code=input.slice(0,-1);
          try{socket.end(JSON.stringify(await readPg(code)));}
          catch{socket.end('null');}
        });
      });
      audit.listen('/tmp/qwiz-pilot-readback.sock');
      await once(audit,'listening');
      await chmod('/tmp/qwiz-pilot-readback.sock',0o600);
    }
    await Promise.race([body(context,readPg),childFailure,expiry,stopped]);
  } finally {
    clearTimeout(deadline);
    process.off('SIGINT',stopRequested);process.off('SIGTERM',stopRequested);
    audit?.close();
    edge?.close();
    for(const socket of sockets)socket.destroy();
    if(child&&child.exitCode===null&&child.signalCode===null) {
      child.stdin.end();
      await Promise.race([once(child,'exit').catch(()=>{}),delay(3000)]);
      if(child.exitCode===null&&child.signalCode===null)child.kill();
    }
    if(pgStarted)await execute('database shutdown',pgTool('pg_ctl'),['stop','-D',data,'-m','fast','-w','-t','12']);
    // Re-check the exact scratch path before deleting any generated fixture.
    if(await realpath(base)===base&&dirname(base)===parent&&/^qwiz-closed-pilot-[A-Za-z0-9]{6}$/.test(basename(base)))
      await rm(base,{recursive:true,maxRetries:5,retryDelay:200});
  }
}

if(import.meta.url===pathToFileURL(resolve(process.argv[1]||'.')).href) {
  const runner=process.argv[2];
  try {
    if(runner==='--external'){
      if(process.env.QWIZ_PILOT_PROVIDER_PROBE==='1'){
        // Manual first-stage choice. No origin is learned at runtime, no
        // sessions, database, invitations or activation endpoint are started.
        const config=externalProviderWindow(process.env);
        const edge=await launchProviderProbe(config);
        let timer, stop;
        await new Promise(resolve=>{
          stop=resolve;
          timer=setTimeout(resolve,Math.max(1,config.expiresAt*1000-Date.now()));
          process.once('SIGINT',stop);
          process.once('SIGTERM',stop);
        });
        clearTimeout(timer);
        process.off('SIGINT',stop);process.off('SIGTERM',stop);
        edge.close();
      }else{
        const configuration=externalPilotProfile(process.env);
        const audit=process.env.QWIZ_PILOT_CONTAINER_ASSERTIONS==='1';
        for(const role of ['HOST','PLAYER','PROJECTOR'])delete process.env['QWIZ_PILOT_INVITE_'+role];
        await setup(()=>new Promise(()=>{console.log('Closed QWIZ ingress ready');}),configuration,audit);
      }
    }else{
      if(!runner)throw Error('usage: node rust-core/pilot/supervise.mjs <local acceptance module> | --external');
    const {acceptPilot}=await import(pathToFileURL(resolve(runner)).href);
    if(typeof acceptPilot!=='function')throw Error('acceptance module must export acceptPilot(context, readPg)');
      await setup(acceptPilot);
    }
  } catch(error) {
    // execFile errors can include the full shell arguments or environment.
    // Never print or propagate untrusted subprocess output or credentials.
    console.error(typeof error?.code==='number'||error?.cmd?'closed pilot subprocess failed':String(error?.message||'closed pilot failed').split('\n')[0]);
    process.exitCode=1;
  }
}
