'use strict';
/* Maps device-local 200 ms readings to a fixed round clock. Raw samples stay on-device. */
globalThis.QwizNoiseCapture=(()=>{
 function create(schedule,score=globalThis.QwizNoiseScore){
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
