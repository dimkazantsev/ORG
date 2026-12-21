// Private authority read for the opt-in dynamic Render supervisor.
import {request} from 'node:http';
import {isReleaseSecret} from './provider.mjs';

const path='/__owner/classroom-lease';
const cap=1024, deadlineMs=4500;
const fields=['admitUntil','capacity','code','expiresAt','generation','mixedEditor','room'];
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const code=/^[A-F0-9]{8}$/;
const fail=()=>Error('private classroom lease unavailable');
export const privatePort=n=>Number.isSafeInteger(n)&&n>=1024&&n<=65535;

export function checkedLease(v,now=Date.now){
 const second=Math.floor(now()/1000);
 if(!Number.isSafeInteger(second)||!v||Object.getPrototypeOf(v)!==Object.prototype||
    Object.keys(v).sort().join(',')!==fields.join(',')||
    typeof v.generation!=='string'||!uuid.test(v.generation)||
    typeof v.room!=='string'||!uuid.test(v.room)||typeof v.code!=='string'||!code.test(v.code)||
    v.capacity!==100||typeof v.mixedEditor!=='boolean'||
    !Number.isSafeInteger(v.admitUntil)||v.admitUntil<=0||v.admitUntil>second+600||
    !Number.isSafeInteger(v.expiresAt)||v.expiresAt<=second||v.expiresAt>second+86400||(v.expiresAt>second+900&&v.expiresAt-v.admitUntil<2160)||v.admitUntil>=v.expiresAt)
   throw fail();
 return Object.freeze(Object.fromEntries(fields.map(k=>[k,v[k]])));
}
export const sameLease=(a,b)=>a!==null&&b!==null&&fields.every(k=>a[k]===b[k]);

// The caller supplies only the already-attested local worker port and the
// existing private edge token. Neither the origin nor request shape varies.
export async function readPrivateClassroomLease(authorityPort,edgeSecret,now=Date.now){
 if(!privatePort(authorityPort)||!isReleaseSecret(edgeSecret))throw fail();
 return new Promise((ok,no)=>{
   const body='{}';let timer;
   const a=request({hostname:'127.0.0.1',port:authorityPort,path,method:'POST',agent:false,
     headers:{'content-type':'application/json','content-length':2,'x-qwiz-owner-edge':edgeSecret}},async r=>{
       try{
         const status=r.statusCode;
         const type=r.headersDistinct['content-type'];
         if(r.headers['content-encoding']!==undefined||!(status===204||status===200&&type?.length===1&&type[0]==='application/json'))
           throw fail();
         const parts=[];let size=0;
         for await(const chunk of r){size+=chunk.length;if(size>cap)throw fail();parts.push(chunk);}
         if(status===204){if(size!==0)throw fail();ok(null);return;}
         const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts));
         const parsed=JSON.parse(raw);
         // Rust/Axum emits compact plain JSON. Reject alternative encodings,
         // duplicate keys or bytes left outside the single private frame.
         if(JSON.stringify(parsed)!==raw)throw fail();
         ok(checkedLease(parsed,now));
       }catch{r.destroy();no(fail());}
       finally{clearTimeout(timer);}
     });
   timer=setTimeout(()=>{a.destroy();no(fail());},deadlineMs);
   a.once('error',()=>{clearTimeout(timer);no(fail());});a.end(body);
 });
}
