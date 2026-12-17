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


/* Optional Rust invalidation transport. Authoritative HTTP snapshots remain
 * unchanged. Explicit trusted bootstrap is required; existing deployments
 * keep their original channel, including its original broadcast semantics. */
(function(root){
 'use strict';
 const native=new WeakSet();
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 const safe=v=>Number.isSafeInteger(v)&&v>=0;
 const options=()=>({config:{broadcast:{ack:false}}});
 function endpoint(config){
  if(config?.enabled!==true||config?.nativeRpc!==true||!root.WebSocket||!root.location)return null;
  try{
   const page=new URL(root.location.href),url=new URL(config.endpoint,page);
   if(url.protocol==='https:')url.protocol='wss:';
   if(url.protocol==='http:')url.protocol='ws:';
   if(url.pathname!=='/stand/room-events/ws'||url.search||url.hash||url.username||url.password)return null;
   const local=page.protocol==='http:'&&['127.0.0.1','localhost'].includes(page.hostname)
    &&url.protocol==='ws:'&&url.hostname===page.hostname;
   const secure=page.protocol==='https:'&&url.protocol==='wss:'&&url.host===page.host;
   return local||secure?url.href:null;
  }catch{return null}
 }
 function validPage(p,room,cursor){
  if(p?.room!==room||!safe(p.head)||!safe(p.next)||p.next>p.head
     ||typeof p.reset!=='boolean'||typeof p.more!=='boolean'||!Array.isArray(p.events)||p.events.length>32)return false;
  if(p.reset)return p.next===p.head&&!p.more&&p.events.length===0;
  return p.next===cursor+p.events.length&&p.more===(p.next<p.head)
   &&p.events.every((e,i)=>e?.seq===cursor+i+1&&e.kind==='state_changed'&&['ordinary','geography'].includes(e.source));
 }
 // Offer only to the actual same-origin audience window. The popup keeps
 // opener=null; credentials are returned exclusively over a transferred port.
 function projectorHost({target,code,room,issue,current}){
  if(!endpoint(root.QwizRustRealtime)||!root.MessageChannel||!target||!uuid.test(room||''))return ()=>{};
  const origin=root.location.origin;
  let closed=false,port=null,busy=false,last=0,serial=0,timer;
  const active=()=>!closed&&!target.closed&&current();
  function release(){serial++;port?.close();port=null;busy=false;}
  function stop(){if(closed)return;closed=true;clearInterval(timer);root.removeEventListener('message',connect);release();}
  function connect(e){
   if(!active()||e.origin!==origin||e.source!==target||e.data?.type!=='qwiz-projector-connect'||e.data.code!==code||e.ports.length!==1)return;
   release();const p=port=e.ports[0],epoch=serial;
   p.onmessage=async ev=>{
    if(!active()||port!==p||epoch!==serial||ev.data?.type!=='ticket'||!safe(ev.data.id))return;
    const id=ev.data.id;
    if(busy||Date.now()-last<1000){p.postMessage({id,error:true});return;}
    busy=true;last=Date.now();
    try{
     const value=await issue(room);
     if(!active()||port!==p||epoch!==serial)return;
     if(value?.room!==room||!/^[0-9a-f]{64}$/.test(value.ticket||'')||!safe(value.expires_at)||value.expires_at<=Date.now()/1000)throw Error('invalid ticket');
     p.postMessage({id,room,ticket:value.ticket,expires_at:value.expires_at});
    }catch{if(active()&&port===p&&epoch===serial)p.postMessage({id,error:true});}
    finally{if(port===p&&epoch===serial)busy=false;}
   };
   p.start();
   p.postMessage({type:'ready'});
  }
  function offer(){
   if(!active()){stop();return;}
   try{target.postMessage({type:'qwiz-projector-offer',code},origin)}catch{stop()}
  }
  root.addEventListener('message',connect);
  timer=setInterval(offer,1500);offer();
  return stop;
 }
 function projectorReceiver(code){
  const origin=root.location.origin;
  let port=null,ready=false,closed=false,pending=null,sequence=0;
  const clear=()=>{port?.close();port=null;ready=false;};
  function fail(){
   const p=pending;pending=null;clear();
   if(p){clearTimeout(p.timer);p.reject(Error('projector ticket unavailable'))}
  }
  function send(){
   if(!ready||!pending||pending.sent)return;
   pending.sent=true;port.postMessage({type:'ticket',id:pending.id});
  }
  function offer(e){
   if(closed||port||e.origin!==origin||!e.source||e.source===root||e.data?.type!=='qwiz-projector-offer'||e.data.code!==code)return;
   const ch=new root.MessageChannel();const p=port=ch.port1;
   p.onmessage=ev=>{
    if(port!==p)return;
    if(ev.data?.type==='ready'){ready=true;send();return;}
    if(!pending||ev.data?.id!==pending.id)return;
    if(ev.data.error){fail();return;}
    const request=pending;pending=null;clearTimeout(request.timer);request.resolve(ev.data);
   };
   p.start();
   try{e.source.postMessage({type:'qwiz-projector-connect',code},origin,[ch.port2]);}catch{fail();}
  }
  root.addEventListener('message',offer);
  return {
   credential(){
    if(closed)return Promise.reject(Error('projector channel closed'));
    if(pending)return pending.promise;
    let resolve,reject;
    const promise=new Promise((a,b)=>{resolve=a;reject=b});
    pending={id:++sequence,promise,resolve,reject,sent:false,timer:setTimeout(fail,4000)};
    send();return promise;
   },
   close(){closed=true;root.removeEventListener('message',offer);fail();}
  };
 }
 function channel(client,code,roomId,role){
  const config=root.QwizRustRealtime,url=endpoint(config);
  if(!url||!['player','host','projector'].includes(role)
   ||(role!=='projector'&&!uuid.test(roomId||'')))return client.channel('org-next-'+code,options());
  const receiver=role==='projector'&&typeof config.projectorCredential!=='function'?projectorReceiver(code):null;
  const handlers=[];
  let status=()=>{},legacy=null,socket=null,closed=false,started=false,generation=0;
  let retry=null,opening=null,attempts=0,cursor=0,room=null;
  const current=g=>!closed&&generation===g;
  const clear=()=>{clearTimeout(retry);clearTimeout(opening);retry=opening=null;};
  function dropLegacy(){
   const old=legacy;legacy=null;
   if(old){try{client.removeChannel(old)?.catch?.(()=>{})}catch{}}
  }
  function dropSocket(){
   const old=socket;socket=null;
   if(old){old.onopen=old.onmessage=old.onerror=old.onclose=null;try{old.close()}catch{}}
  }
  function signal(name,data){
   for(const h of handlers)if(h.type==='broadcast'&&h.filter?.event===name)h.callback(data);
  }
  function fallback(g,reason){
   if(!current(g))return;
   clear();dropSocket();const epoch=++generation;
   status(reason);
   if(!current(epoch))return;
   // Fence old callbacks before switching transports. Only one channel can
   // dispatch hints, including while an asynchronous unsubscribe completes.
   try{
    legacy=client.channel('org-next-'+code,options());
    for(const h of handlers)legacy.on(h.type,h.filter,(...args)=>{if(current(epoch))h.callback(...args)});
    legacy.subscribe((...args)=>{if(current(epoch))status(...args)});
   }catch{legacy=null;}
   const delay=Math.min(30000,2000*2**Math.min(attempts++,4))+Math.floor(Math.random()*500);
   retry=setTimeout(()=>{if(current(epoch))start()},delay);
  }
  async function start(){
   if(closed)return;
   clear();const g=++generation;dropLegacy();dropSocket();
   let ready=false;
   opening=setTimeout(()=>fallback(g,'TIMED_OUT'),5000);
   try{
    let identity;
    if(role==='projector'){
     const p=await (receiver?receiver.credential():config.projectorCredential({code,role}));
     if(!uuid.test(p?.room||'')||!/^[0-9a-f]{64}$/.test(p?.ticket||''))throw Error('projector credential unavailable');
     identity={room:p.room,auth:{kind:'projector',ticket:p.ticket}};
    }else{
     const result=await client.auth.getSession();
     const token=result?.data?.session?.access_token;
     if(result?.error||typeof token!=='string'||!token||token.length>6000)throw Error('member credential unavailable');
     identity={room:roomId,auth:{kind:'member',token}};
    }
    if(!current(g))return;
    if(room!==identity.room){room=identity.room;cursor=0;}
    const ws=new root.WebSocket(url);socket=ws;
    let pending=false;
    ws.onopen=()=>{if(current(g))try{ws.send(JSON.stringify({room,after:cursor,auth:identity.auth}))}catch{fallback(g,'CHANNEL_ERROR')}};
    ws.onerror=()=>fallback(g,'CHANNEL_ERROR');
    ws.onclose=()=>fallback(g,'CLOSED');
    ws.onmessage=e=>{
     if(!current(g))return;
     let p;
     try{if(typeof e.data!=='string'||e.data.length>65536)throw Error();p=JSON.parse(e.data);}catch{fallback(g,'CHANNEL_ERROR');return;}
     if(!validPage(p,room,cursor)){fallback(g,'CHANNEL_ERROR');return;}
     pending=pending||p.reset||p.events.length>0;
     cursor=p.next;
     if(p.more)return;
     if(!ready){
      ready=true;clearTimeout(opening);opening=null;attempts=0;
      // Existing subscription callbacks always request a fresh snapshot,
      // even when the resumed cursor has no missing journal entries.
      status('SUBSCRIBED');pending=false;
      if(current(g))signal('phase',{payload:{changed:true}});
     }else if(pending){pending=false;signal('phase',{payload:{changed:true}});}
    };
   }catch{fallback(g,'CHANNEL_ERROR')}
  }
  const handle={
   topic:'realtime:org-next-'+code,
   on(type,filter,callback){handlers.push({type,filter,callback});return handle},
   subscribe(callback){status=typeof callback==='function'?callback:()=>{};if(!started&&!closed){started=true;Promise.resolve().then(start)}return handle},
   send(message){return legacy?legacy.send(message):Promise.resolve('ok')},
   close(){if(closed)return Promise.resolve();closed=true;++generation;clear();dropSocket();dropLegacy();receiver?.close();return Promise.resolve()}
  };
  native.add(handle);
  return handle;
 }
 function remove(client,handle){return native.has(handle)?handle.close():client?.removeChannel?.(handle)}
 root.QwizRoomEvents={channel,remove,projectorHost};
})(globalThis);
