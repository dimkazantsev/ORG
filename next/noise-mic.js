'use strict';
/* Consent and local measurement only. Nothing here records, uploads or replays audio. */
globalThis.QwizNoiseMic=(()=>{
 const defaultModule=new URL('./noise-meter-worklet.js?v=noise-live-v5',document.currentScript?.src||location.href).href;
 function create({onSample=()=>{},onState=()=>{},moduleUrl=defaultModule,rustModule=null,media=navigator.mediaDevices,
  Audio=globalThis.AudioContext||globalThis.webkitAudioContext,Node=globalThis.AudioWorkletNode,doc=document}={}){
  let generation=0,active=null,status='off';
  function report(s){status=s;onState(s);}
  function drop(p){
   if(!p)return;
   if(p.node){p.node.port.onmessage=null;p.node.disconnect();}
   p.source?.disconnect();
   for(const t of p.stream?.getTracks()||[]){t.removeEventListener?.('ended',p.end);t.stop();}
   p.audio?.close()?.catch?.(()=>{});
  }
  function stop(reason='off'){
   generation++;const previous=active;active=null;drop(previous);
   if(status!==reason)report(reason);
  }
  function visibility(){if(doc.hidden)stop('hidden');}
  function pagehide(){stop('off');}
  async function start(){
   // Must be called by the consent button, never by a snapshot or timer.
   if(['requesting','ready'].includes(status))return false;
   if(!media?.getUserMedia||!Audio||!Node){report('unavailable');return false;}
   if(doc.hidden){report('hidden');return false;}
   const id=++generation;
   let p=null;
   try{
    p={audio:new Audio(),stream:null,source:null,node:null,end:()=>{if(active===p)stop('interrupted');}};
    active=p;report('requesting');
    // Ties context resumption to the same click as the permission request.
    const resumed=Promise.resolve(p.audio.resume()).then(()=>true,()=>false);
    const stream=await media.getUserMedia({video:false,audio:{
     channelCount:{ideal:1},echoCancellation:{ideal:false},autoGainControl:{ideal:false},noiseSuppression:{ideal:false},
    }});
    if(id!==generation){for(const t of stream.getTracks())t.stop();return false;}
    p.stream=stream;
    await resumed;
    if(p.audio.state!=='running')await p.audio.resume();
    if(p.audio.state!=='running'||!p.audio.audioWorklet)throw Error('AudioWorklet unavailable');
    if(id!==generation)return false;
    for(const t of stream.getAudioTracks())t.addEventListener?.('ended',p.end,{once:true});
    await p.audio.audioWorklet.addModule(moduleUrl);
    if(id!==generation)return false;
    const nodeOptions={numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]};
    // Some browsers cannot clone a compiled WASM module into the worklet.
    // Keep the existing microphone path available in that case.
    if(rustModule){
     try{p.node=new Node(p.audio,'qwiz-quiet-power',{...nodeOptions,processorOptions:{rustModule}});}
     catch{p.node=new Node(p.audio,'qwiz-quiet-power',nodeOptions);}
    }else p.node=new Node(p.audio,'qwiz-quiet-power',nodeOptions);
    p.source=p.audio.createMediaStreamSource(stream);
    const anchor=performance.now()-p.audio.currentTime*1000;
    p.node.port.onmessage=({data})=>{
     if(id!==generation||doc.hidden||!Number.isFinite(data?.power)||!Number.isFinite(data?.end)||!Number.isFinite(data?.peak))return;
     const lagMs=Math.max(0,(p.audio.currentTime-data.end)*1000);
     // Discard delayed/batched samples instead of counting a suspended tab as quiet.
     if(lagMs>650||p.audio.state!=='running'||stream.getAudioTracks().some(t=>t.muted||t.enabled===false||t.readyState==='ended'))return;
     onSample({power:data.power,peak:data.peak,end:anchor+data.end*1000});
    };
    p.source.connect(p.node);p.node.connect(p.audio.destination);
    report('ready');return true;
   }catch(error){
    if(id===generation)stop(error?.name==='NotAllowedError'?'denied':'unavailable');
    return false;
   }
  }
  doc.addEventListener('visibilitychange',visibility);
  globalThis.addEventListener('pagehide',pagehide);
  return Object.freeze({start,stop,destroy(){stop();doc.removeEventListener('visibilitychange',visibility);globalThis.removeEventListener('pagehide',pagehide);},get state(){return status;}});
 }
 return Object.freeze({create});
})();
