/* Read first in every phase. Legacy fallback is limited to server compatibility. */
(function(root){
 'use strict';
 function create({read,legacy,leader=false,now=()=>Date.now(),random=()=>Math.random()}){
  let unavailable=false,dueKey=null,dueSince=0;
  const fallbackMs=2200+Math.floor(random()*1200);
  return async function roomRead({rpc,code,previous,current=()=>true,defer=()=>{}}){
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
   const tick=await call('qwiz_tick');
   if(tick?.error)return tick;
   // A competing writer can own the room lock. Do not queue another write;
   // the next phase broadcast / watchdog will refresh the authoritative state.
   if(tick?.data===true&&current()){
    dueKey=null;
    return call(read);
   }
   return result;
  };
 }
 root.QwizRoomRead={create};
})(globalThis);
