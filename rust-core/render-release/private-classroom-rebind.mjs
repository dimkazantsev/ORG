// Private supervisor coordination used only in the opt-in dynamic profile.
import {checkedLease,privatePort,sameLease} from './private-classroom-lease.mjs';
const fail=()=>Error('private classroom rebind unavailable');

export function preparePrivateClassroomRebind({ownerPair,readLease,bootScoped,restoreOwner,enableGuest,closeGuest,
    publicPort,now=Date.now,monotonic=()=>performance.now(),setTimer=setTimeout,clearTimer=clearTimeout}){
 if(!ownerPair||typeof ownerPair.stop!=='function'||typeof ownerPair.alive!=='function'||
    !privatePort(ownerPair.auth?.port)||ownerPair.auth.port===publicPort)throw fail();
 let pair=ownerPair,scope=null,closing=false,pending=null,signal=0,alarm,retiredGeneration;
 const bothReady=(p,lease)=>p!==null&&p!==undefined&&typeof p.alive==='function'&&p.alive()&&
   typeof p.stop==='function'&&p.auth?.ready===true&&p.runtime?.ready===true&&
   p.auth.generation===lease.generation&&p.runtime.generation===lease.generation&&
   privatePort(p.auth.port)&&privatePort(p.runtime.port)&&p.auth.port!==p.runtime.port&&
   ![p.auth.port,p.runtime.port].includes(publicPort);
 const deny=()=>{
   clearTimer(alarm);
   if(!scope)return;
   const old=scope;scope=null;retiredGeneration=old.lease.generation;
   // This callback must synchronously close guest entry and the previous
   // generation's tunnels. It must not kill owner entry or change SQL.
   closeGuest(old.lease.generation);
 };
 const current=()=>{
   if(scope&&(now()>=scope.lease.expiresAt*1000||monotonic()>=scope.ends||!pair?.alive()))deny();
   return scope?.lease??null;
 };
 const stopPair=async p=>{if(p)await p.stop();};
 const assertCurrent=n=>{if(closing||n!==signal)throw fail();};
 const observe=async (n,expected)=>{
   let fresh;
   try{
     if(!pair?.alive())throw fail();
     const descriptor=await readLease(pair.auth.port);assertCurrent(n);
     if(descriptor===null){deny();return false;}
     const lease=checkedLease(descriptor,now);
     if(expected&&(expected.room!==lease.room||expected.code!==lease.code))throw fail();
     const prior=current();
     if(prior&&sameLease(prior,lease)&&bothReady(pair,lease))return true;
     if(prior?.generation===lease.generation||retiredGeneration===lease.generation)throw fail();
     deny();
     // The old authority and Rust game worker are both stopped before the
     // new pair may start; no four-worker/overlapping-lane fallback.
     const old=pair;await stopPair(old);pair=null;assertCurrent(n);
     fresh=await bootScoped(lease);
     assertCurrent(n);
     if(!bothReady(fresh,lease))throw fail();
     const verified=await readLease(fresh.auth.port);assertCurrent(n);
     if(verified===null||!sameLease(lease,checkedLease(verified,now))||!bothReady(fresh,lease))throw fail();
     const window=lease.expiresAt*1000-now();if(!(window>0))throw fail();
     scope={lease,ends:monotonic()+window};
     // Expiry only closes the edge capability. A durable, authorized native
     // close/recovery is separate and never inferred from this clock.
     alarm=setTimer(deny,Math.max(1,window));
     enableGuest(lease,Object.freeze({authPort:fresh.auth.port,upstreamPort:fresh.runtime.port}));
     pair=fresh;fresh=null;
     return true;
   }catch{
     deny();
     // An incomplete/stale replacement can never survive as a guest pair.
     if(fresh){try{await stopPair(fresh);}catch{return false;}}
     if(!closing&&!pair&&restoreOwner){try{pair=await restoreOwner();}catch{}}
     return false;
   }
 };
 const refresh=expected=>{
   if(closing)return Promise.resolve(false);
   const n=++signal;
   // The caller schedules only on recovery or a committed, existing owner
   // preparation. Do not autonomously poll and do not accept per-user pins.
   const previous=pending;
   const turn=(previous??Promise.resolve()).then(()=>n===signal&&!closing?observe(n,expected):false);
   pending=turn;
   turn.finally(()=>{if(pending===turn)pending=null;});
   return turn;
 };
 const close=async()=>{if(closing)return;closing=true;signal++;deny();await pending;await stopPair(pair);pair=null;};
 return Object.freeze({recover:refresh,committedOwnerPrepare:refresh,current,close});
}
