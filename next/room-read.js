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
  let unavailable=false,dueKey=null,dueSince=0;
  const fallbackMs=2200+Math.floor(random()*1200);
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
   if(!hint||hint.action==='legacy'){
    dueKey=null;
    return current()?call(legacy):result;
   }
   if(hint.action!=='tick'||snapshot.paused){
    dueKey=null;return result;
   }
   const key=[code,snapshot.index,snapshot.phase,snapshot.ends_at||'',snapshot.activity?.type||''].join(':');
   const stamp=now(),serverAge=Math.max(0,Number(hint.age_ms)||0);
   if(dueKey!==key){dueKey=key;dueSince=stamp-serverAge;}
   const age=Math.max(serverAge,stamp-dueSince);
   if(!leader&&age<fallbackMs){
    defer(Math.max(100,fallbackMs-age));
    return result;
   }
   if(!current())return result;
   const advanced=await followTransition({rpc,read,code,result,current,signal});
   if(advanced!==result)dueKey=null;
   return advanced;
  };
 }
 root.QwizRoomRead={create};
})(globalThis);
