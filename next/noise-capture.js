'use strict';
/* Maps device-local 200 ms readings to a fixed round clock. Raw samples stay on-device. */
globalThis.QwizNoiseCapture=(()=>{
 // Only an explicitly supplied, already compiled module is accepted. No
 // request/compile is made on the measurement or permission path.
 function rustCapture(schedule,module){
  try{
   if(!(module instanceof WebAssembly.Module)||schedule.slots.length>15)return null;
   const w=new WebAssembly.Instance(module,{}).exports;
   if(!['qwiz_frame_ptr','qwiz_capture_init','qwiz_capture_add','qwiz_capture_base','qwiz_capture_snapshot','qwiz_capture_diagnostic','qwiz_capture_invalidate'].every(k=>typeof w[k]==='function'))return null;
   const slots=schedule.slots;
   if(!slots.every((s,i)=>s.index===i&&Number.isSafeInteger(s.start)&&Number.isSafeInteger(s.end)&&Number.isSafeInteger(s.expected)))return null;
   const buffer=new Float64Array(w.memory.buffer,w.qwiz_frame_ptr(),slots.length*3);
   slots.forEach((s,i)=>buffer.set([s.start,s.end,s.expected],i*3));
   if(w.qwiz_capture_init(schedule.calibration,schedule.measurement,slots.length)!==1)return null;
   let failed=false,base=NaN;
   const valid=index=>Number.isInteger(index)&&index>=0&&index<slots.length;
   return Object.freeze({
    rustModule:module,
    add(data,now){
     if(failed)return;
     const {power,peak}=data||{};
     if(!Number.isFinite(power)||!Number.isFinite(peak)||!Number.isFinite(now)||power<0||peak<0)return;
     try{
      const kind=w.qwiz_capture_add(power,peak,now);
      if(!kind)return;
      if(kind!==1&&kind!==2)throw Error('invalid capture');
      // Calibration is frozen before the first accepted frame. Reuse its
      // validated base, avoiding an additional WASM call for every bin.
      if(!Number.isFinite(base)){
       base=w.qwiz_capture_base();
       if(!Number.isFinite(base)||base<=0)throw Error('invalid capture');
      }
      return {relativeDb:10*Math.log10(Math.max(1e-10,power)/base),loud:kind===2};
     }catch{failed=true;}
    },
    snapshot(index){
     if(failed||!valid(index))return null;
     try{
      const packed=w.qwiz_capture_snapshot(index)>>>0;
      if(packed===0xffffffff)return null;
      const quiet=packed&1023,observed=packed>>>10;
      if(quiet>observed||observed>slots[index].expected)throw Error('invalid capture');
      return {quiet,observed};
     }catch{failed=true;return null}
    },
    diagnostic(index){
     if(failed||!valid(index))return 'Замер прерван';
     try{
      const packed=w.qwiz_capture_diagnostic(index)>>>0;
      return ['Замер прерван','Не удалось определить тихий фон','Недостаточно измерений: '+(packed>>>2)+' из '+slots[index].expected,'Замер готов к отправке'][packed&3];
     }catch{failed=true;return 'Замер прерван'}
    },
    invalidate(now){try{if(!failed){w.qwiz_capture_invalidate(now);if(now<schedule.measurement)base=NaN;}}catch{failed=true}}
   });
  }catch{return null}
 }
 function create(schedule,score=globalThis.QwizNoiseScore,module=null){
  // Custom scoring test adapters keep their original behavior.
  if(module&&score===globalThis.QwizNoiseScore){
   const capture=rustCapture(schedule,module);if(capture)return capture;
  }
  const calibration=new Map(),totals=schedule.slots.map(()=>({bins:new Set(),quiet:0,invalid:false}));
  let baseline=null,freeze=false;
  function add(data,now){
   const {power,peak}=data||{};
   if(![power,peak,now].every(Number.isFinite)||power<0||peak<0)return;
   // Each power value summarizes 200 ms ending at now; classify by midpoint.
   const mid=now-score.frameMs/2;
   if(mid>=schedule.calibration&&mid<schedule.measurement&&!freeze){
    if(peak>0&&peak<.97&&power>1e-10)calibration.set(Math.floor((mid-schedule.calibration)/score.frameMs),power);
    return;
   }
   if(mid<schedule.measurement)return;
   if(!freeze){baseline=score.calibrate([...calibration.values()]);calibration.clear();freeze=true;}
   const slot=schedule.slots.find(s=>mid>=s.start&&mid<s.end);
   if(!slot||!baseline)return;
   const result=totals[slot.index],bin=Math.floor((mid-slot.start)/score.frameMs);
   if(result.bins.has(bin)||result.invalid)return;
   result.bins.add(bin);
   if(peak<.97&&power<=baseline.threshold)result.quiet++;
   return {relativeDb:10*Math.log10(Math.max(1e-10,power)/baseline.base),loud:peak>=.97||power>baseline.threshold};
  }
  function snapshot(index){
   const s=schedule.slots[index],r=totals[index];
   if(!r||r.invalid)return null;
   const counts={quiet:r.quiet,observed:r.bins.size};
   return score.personal(counts,s.expected)===null?null:counts;
  }
  function diagnostic(index){const r=totals[index];return !r||r.invalid?'Замер прерван':!baseline?'Не удалось определить тихий фон':r.bins.size*10<schedule.slots[index].expected*9?'Недостаточно измерений: '+r.bins.size+' из '+schedule.slots[index].expected:'Замер готов к отправке';}
  return Object.freeze({add,snapshot,diagnostic,invalidate(now){
   if(now<schedule.measurement){calibration.clear();baseline=null;freeze=true;}
   for(const s of schedule.slots)if(now<s.end)totals[s.index].invalid=true;
  }});
 }
 return Object.freeze({create});
})();
