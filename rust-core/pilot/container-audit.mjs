// Optional synthetic Docker assertion hook, inaccessible over HTTP.
import {connect} from 'node:net';
import {once} from 'node:events';

const code=process.argv[2]??'';
if(!/^[A-Z0-9]{8}$/.test(code)){
  process.stderr.write('synthetic room code required\n');
  process.exitCode=2;
} else {
  const client=connect('/tmp/qwiz-pilot-readback.sock');
  client.setTimeout(4000,()=>client.destroy(Error('local pilot assertion timeout')));
  try{
    await once(client,'connect');
    client.write(code+'\n');
    const parts=[];
    for await(const part of client)parts.push(part);
    const value=JSON.parse(Buffer.concat(parts).toString('utf8'));
    if(!value||typeof value.phase!=='string'||!Number.isInteger(value.score)||!Number.isInteger(value.raw_receipts))
      throw Error('local pilot assertion failed');
    process.stdout.write(JSON.stringify(value)+'\n');
  }catch{
    process.stderr.write('local pilot assertion unavailable\n');process.exitCode=1;
  }finally{client.destroy();}
}
