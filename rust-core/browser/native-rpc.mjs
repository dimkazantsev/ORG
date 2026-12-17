// Explicit disposable-stand transport. Never install on a live Supabase client.
// A room binds to one authority; unsupported methods fail closed, never replay.
const readMethods=Object.freeze({
 player:new Set(['qwiz_party_state_read','qwiz_secret_code_state','qwiz_party_arcade_read','qwiz_noise_snapshot']),
 host:new Set(['qwiz_party_state_read','qwiz_party_state','qwiz_secret_code_state','qwiz_party_arcade_read','qwiz_noise_snapshot']),
 projector:new Set(['qwiz_party_projection_read','qwiz_geo_projection','qwiz_secret_code_state','qwiz_party_arcade_read','qwiz_noise_snapshot'])
});
const writeMethods=Object.freeze({
 player:new Set(['qwiz_submit_answer','qwiz_secret_code_submit','qwiz_consensus_vote','qwiz_arcade_play','qwiz_roulette_pick','qwiz_vote_boost']),
 host:new Set(['qwiz_party_control_checked','qwiz_room_projector_ticket']),
 projector:new Set()
});
const attemptMethods=Object.freeze({
 player:new Set(['qwiz_noise_submit']),
 host:new Set(['qwiz_noise_claim','qwiz_noise_submit']),
 projector:new Set()
});
// Export immutable copies for the inventory contract; runtime sets stay private.
const copySets=sets=>Object.freeze(Object.fromEntries(Object.entries(sets).map(([role,methods])=>[role,Object.freeze([...methods])])));
export const nativeRpcCapabilities=Object.freeze({version:1,read:copySets(readMethods),write:copySets(writeMethods),attempt:copySets(attemptMethods)});
const fail=code=>({data:null,error:{code,message:code}});
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roomCode=/^[A-F0-9]{8}$/;
const owns=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exact=(args,keys)=>Object.keys(args).length===keys.length&&keys.every(k=>Object.hasOwn(args,k));
// Scope writes to the newest successful snapshot for this room and role.
// The server still owns membership, time windows and immutable receipts.
export function noiseAttemptBinding(role){
 let sequence=0,binding=null;
 return Object.freeze({
  beginRead(){return ++sequence;},
  finishRead(id,data){
   if(id!==sequence)return false;
   if(!data||typeof data.attempt!=='string'||!uuid.test(data.attempt)||typeof data.start!=='string'||!Number.isFinite(Date.parse(data.start))||data.paused!==false||data.cancelled!==false||!((role==='host'&&data.mode==='hall')||(role==='player'&&data.mode==='devices'))){binding=null;return true;}
   if(!binding||binding.attempt!==data.attempt||binding.start!==data.start||binding.mode!==data.mode)binding=Object.freeze({attempt:data.attempt,start:data.start,mode:data.mode});
   return true;
  },
  authorize(method,args){
   if(!binding||!args||args.p_attempt!==binding.attempt||typeof args.p_instance!=='string'||!uuid.test(args.p_instance))return null;
   if(method==='qwiz_noise_claim')return role==='host'&&exact(args,['p_attempt','p_instance'])?binding:null;
   if(method==='qwiz_noise_submit')return exact(args,['p_attempt','p_instance','p_slot','p_quiet','p_observed'])&&Number.isInteger(args.p_slot)&&args.p_slot>=0&&args.p_slot<=2147483647&&Number.isInteger(args.p_quiet)&&args.p_quiet>=0&&Number.isInteger(args.p_observed)&&args.p_observed>=args.p_quiet&&args.p_observed<=2147483647?binding:null;
   return null;
  },
  current(ticket){return !!ticket&&ticket===binding;},
  close(){++sequence;binding=null;}
 });
}
export function nativeRpc({enabled=false,disposable=false,origin,role,room,code,client,fetcher=globalThis.fetch,current=()=>true}={}){
 if(!enabled)return client;
 const url=new URL(origin);
 if(!disposable||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||
    (globalThis.location&&globalThis.location.origin!==url.origin)||!owns(readMethods,role)||!roomCode.test(code||'')||
    (role!=='projector'&&!uuid.test(room||'')))throw Error('invalid_stand_configuration');
 let closed=false;
 const active=()=>!closed&&current();
 const controllers=new Set(),noise=noiseAttemptBinding(role);
 function eligible(method,args){
  if(!args||typeof args!=='object'||Array.isArray(args))return false;
  if(readMethods[role].has(method))return args.p_code===code&&Object.keys(args).length===1;
  if(!writeMethods[role].has(method)||args.p_room!==room)return false;
  if(method==='qwiz_room_projector_ticket')return exact(args,['p_room']);
  // Partial native arcade contract: flip only, never silently send a tap.
  if(method==='qwiz_arcade_play'&&args.p_action!=='flip')return false;
  // Require the existing ordinary answer generation guards on this path.
  if(method==='qwiz_submit_answer'&&(!uuid.test(args.p_payload?.expected_question_generation||'')||
     !Number.isInteger(args.p_payload?.expected_question_index)||args.p_payload.expected_question_index<0))return false;
  return true;
 }
 function rpc(method,args={}){
  let pending;
  async function run(signal){
   if(!active()||signal?.aborted)return fail('aborted');
   const isNoiseWrite=method==='qwiz_noise_claim'||method==='qwiz_noise_submit';
   const ticket=isNoiseWrite&&attemptMethods[role].has(method)?noise.authorize(method,args):null;
   if(isNoiseWrite?!ticket:!eligible(method,args))return fail('unsupported_native_rpc');
   const validAttempt=()=>!isNoiseWrite||noise.current(ticket);
   const readId=method==='qwiz_noise_snapshot'?noise.beginRead():null;
   let body;
   try{body=JSON.stringify(args);}catch{if(readId!==null)noise.finishRead(readId,null);return fail('invalid_request');}
   if(typeof body!=='string'){if(readId!==null)noise.finishRead(readId,null);return fail('invalid_request');}
   const controller=new AbortController();controllers.add(controller);
   let timer,onAbort;
   try{
    const cancellation=new Promise(resolve=>{
     onAbort=()=>{controller.abort();resolve(fail('aborted'));};
     if(signal?.aborted){onAbort();return;}
     signal?.addEventListener('abort',onAbort,{once:true});
     controller.signal.addEventListener('abort',()=>resolve(fail('aborted')),{once:true});
     timer=setTimeout(()=>{resolve(fail('stand_timeout'));controller.abort();},9500);
    });
    const request=(async()=>{
     try{
      const headers={'content-type':'application/json'};
      if(role!=='projector'){
       const result=await client.auth.getSession();
       const token=result?.data?.session?.access_token;
       if(result?.error||typeof token!=='string'||!token||token.length>6000||/\s/.test(token))return fail('invalid_session');
       if(!active()||controller.signal.aborted)return fail('aborted');
       headers.authorization='Bearer '+token;
      }
      if(!active()||controller.signal.aborted)return fail('aborted');
      if(!validAttempt())return fail('obsolete_response');
      const out=await fetcher(new URL('/rest/v1/rpc/'+method,url).href,{
       method:'POST',headers,body,signal:controller.signal,credentials:'omit',redirect:'error',cache:'no-store'
      });
      if(!active()||controller.signal.aborted)return fail('aborted');
      const data=await out.json();
      if(!active()||controller.signal.aborted)return fail('aborted');
      if(!validAttempt())return fail('obsolete_response');
      if(!out.ok)return fail(typeof data?.error==='string'&&/^[a-z_]{1,64}$/.test(data.error)?data.error:'stand_unavailable');
      return {data,error:null};
     }catch{return fail(controller.signal.aborted||!active()?'aborted':'stand_unavailable');}
    })();
    const result=await Promise.race([request,cancellation]);
    if(readId!==null&&!noise.finishRead(readId,active()&&!controller.signal.aborted&&!result.error?result.data:null))return fail('obsolete_response');
    return result;
   }finally{
    clearTimeout(timer);signal?.removeEventListener('abort',onAbort);controllers.delete(controller);
   }
  }
  const start=signal=>pending??=run(signal);
  return {then(resolve,reject){return start().then(resolve,reject)},abortSignal(signal){return start(signal)}};
 }
 return Object.freeze({rpc,close(){closed=true;noise.close();for(const c of controllers)c.abort();}});
}
