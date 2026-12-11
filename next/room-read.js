/* Read first in every phase. Legacy fallback is limited to server compatibility. */
(function(root){
 'use strict';
 const transitionBudgetMs=2000;
 // The separately attempted transition must not invalidate a successful room read.
 async function followTransition({rpc,read,code,result,current,signal}){
  const controller=new AbortController();
  let timer,onAbort;
  try{
   const stop=new Promise(resolve=>{
    onAbort=()=>{controller.abort();resolve(result);};
    if(signal?.aborted){onAbort();return;}
    signal?.addEventListener('abort',onAbort,{once:true});
    timer=setTimeout(onAbort,transitionBudgetMs);
   });
   if(controller.signal.aborted)return result;
   const advance=async()=>{
    try{
     const tick=await rpc('qwiz_tick',{p_code:code},controller.signal);
     if(tick?.error||tick?.data!==true||!current()||controller.signal.aborted)return result;
     const updated=await rpc(read,{p_code:code},controller.signal);
     return !updated?.error&&updated?.data?.code===code&&current()&&!controller.signal.aborted?updated:result;
    }catch{return result;}
   };
   return await Promise.race([stop,advance()]);
  }finally{
   if(timer!==undefined)clearTimeout(timer);
   signal?.removeEventListener('abort',onAbort);
  }
 }
 function create({read,legacy,leader=false,now=()=>Date.now(),random=()=>Math.random()}){
  let unavailable=false;
  const fallbackMs=2200+Math.floor(random()*1200);
  // One attempt per phase and retry window in this client. Retries reuse an
  // already scheduled read so a missing host or Realtime still recovers.
  const retryMs=leader?5500:5500+fallbackMs;
  const recent=new Map();
  return async function roomRead({rpc,code,previous,current=()=>true,defer=()=>{},signal}){
   const call=name=>rpc(name,{p_code:code});
   if(unavailable)return current()?call(legacy):{data:null,error:null};
   let result=await call(read);
   if(result?.error?.code==='PGRST202'||result?.error?.code==='42883'){
    if(!current())return result;
    unavailable=true;
    return call(legacy);
   }
   if(result?.error||!result?.data||!current()||result.data.code!==code)return result;
   if(result.data._transition?.action==='refresh'){
    result=await call(read);
    if(result?.error||!result?.data||!current()||result.data.code!==code)return result;
   }
   const snapshot=result.data,hint=snapshot._transition;
   if(!hint||hint.action==='legacy')return current()?call(legacy):result;
   if(hint.action!=='tick'||snapshot.paused||signal?.aborted)return result;
   const activity=snapshot.activity;
   const key=JSON.stringify([code,snapshot.room_id??null,snapshot.index,snapshot.phase,
    snapshot.ends_at??snapshot.cinema_wait_until??null,activity?.type??null,
    activity?.card_position??activity?.settings?.round_card??null,activity?.settings?._noise_attempt??null]);
   const stamp=now(),serverAge=Math.max(0,Number(hint.age_ms)||0);
   let attempt=recent.get(key);
   if(!attempt){
    attempt={dueSince:stamp-serverAge,inFlight:false,last:null};
    if(recent.size>=16)recent.delete(recent.keys().next().value);
    recent.set(key,attempt);
   }
   const age=Math.max(serverAge,stamp-attempt.dueSince);
   if(!leader&&age<fallbackMs){
    // An intervening room event may have consumed the caller's shared timer.
    // Re-arm the same deadline; scheduleRefresh keeps one timer per room.
    defer(Math.max(100,fallbackMs-age));
    return result;
   }
   if(!current()||attempt.inFlight)return result;
   const since=attempt.last===null?Infinity:stamp-attempt.last;
   if(since>=0&&since<retryMs)return result;
   attempt.last=stamp;attempt.inFlight=true;
   try{return await followTransition({rpc,read,code,result,current,signal});}
   finally{attempt.inFlight=false;}
  };
 }
 root.QwizRoomRead={create};
})(globalThis);
