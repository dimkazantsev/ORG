'use strict';
/* Pure timing and scoring for «Шум и гам». Does not access the microphone or network. */
globalThis.QwizNoiseScore=(()=>{
 const rulesMs=10000,permissionMs=7000,calibrationMs=3000,gapMs=2000,settleMs=2000,resultsMs=8000;
 const frameMs=200,quietRatio=10**(3/10);
 function timeline(start,mode,teamIds,seconds,serverSettle=settleMs){
  if(!Number.isFinite(start)||!['devices','hall'].includes(mode))throw new TypeError('Bad schedule');
  const duration=Math.max(5,Math.min(120,Number.isFinite(seconds)?Math.round(seconds):20))*1000;
  const permission=start+rulesMs,calibration=permission+permissionMs,measurement=calibration+calibrationMs;
  const teams=mode==='hall'?[...new Set(teamIds)]:[null];
  const slots=teams.map((team,index)=>{
   const start=measurement+index*(duration+gapMs);
   return {team,index,start,end:start+duration,expected:duration/frameMs};
  });
  const settle=slots.at(-1)?.end??measurement,results=settle+([2000,5000].includes(serverSettle)?serverSettle:settleMs);
  return {start,mode,permission,calibration,measurement,slots,settle,results,done:results+resultsMs};
 }
 function phaseAt(schedule,now){
  if(now<schedule.start)return {phase:'waiting',end:schedule.start};
  if(now<schedule.permission)return {phase:'rules',end:schedule.permission};
  if(now<schedule.calibration)return {phase:'permission',end:schedule.calibration};
  if(now<schedule.measurement)return {phase:'calibration',end:schedule.measurement};
  for(const slot of schedule.slots){
   if(now<slot.start)return {phase:'change',end:slot.start,slot};
   if(now<slot.end)return {phase:'measure',end:slot.end,slot};
  }
  if(now<schedule.results)return {phase:'settle',end:schedule.results};
  if(now<schedule.done)return {phase:'results',end:schedule.done};
  return {phase:'done',end:schedule.done};
 }
 function power(frame){
  if(!frame.length)return NaN;
  // Remove DC offset. This is relative digital power, not a sound-pressure reading.
  let sum=0,squares=0;
  for(const x of frame){if(!Number.isFinite(x))return NaN;sum+=x;squares+=x*x;}
  return Math.max(0,squares/frame.length-(sum/frame.length)**2);
 }
 function calibrate(frames){
  const samples=frames.filter(x=>Number.isFinite(x)&&x>1e-10&&x<.25).sort((a,b)=>a-b);
  if(samples.length<10)return null;
  const p=q=>samples[Math.round(q*(samples.length-1))];
  // A short noise burst must not invalidate an otherwise usable background.
  // Use the lower-middle background; all-zero/clipped input is still rejected.
  const base=p(.4);
  return {base,threshold:base*quietRatio};
 }
 function personal({quiet,observed},expected){
  if(![quiet,observed,expected].every(Number.isSafeInteger)||expected<=0||quiet<0||
     quiet>observed||observed>expected||observed*10<expected*9)return null;
  return quiet*100/expected;
 }
 function standings(teams,scores){
  const rows=teams.map(({id,members},order)=>{
   const roster=[...new Set(members)];
   const valid=roster.flatMap(p=>Object.hasOwn(scores,p)&&Number.isFinite(scores[p])&&scores[p]>=0&&scores[p]<=100?[scores[p]]:[]);
   return {id,order,total:roster.length,measured:valid.length,score:roster.length&&valid.length*5>=roster.length*4?
    Math.round(10*valid.reduce((a,b)=>a+b,0)/valid.length)/10:null};
  }).sort((a,b)=>(b.score??-1)-(a.score??-1)||a.order-b.order);
  let prior=null,place=null;
  return rows.map(({order,...row},index)=>{
   if(row.score!==prior)place=row.score===null?null:index+1;
   prior=row.score;
   return {...row,place};
  });
 }
 // One independent clock instance per view. Only pure public calculations
 // cross the ABI; DOM, labels and authoritative server snapshots stay intact.
 function createClock(start,mode,teamIds,seconds,serverSettle,module){
  const fallback=()=>{const schedule=timeline(start,mode,teamIds,seconds,serverSettle);return {schedule,phaseAt:now=>phaseAt(schedule,now)};};
  if(!module)return fallback();
  try{
   if(!(module instanceof WebAssembly.Module)||!['devices','hall'].includes(mode))return fallback();
   const teams=mode==='hall'?[...new Set(teamIds)]:[null];
   if(teams.length>15)return fallback();
   const w=new WebAssembly.Instance(module,{}).exports;
   if(w.qwiz_noise_clock_init(start,mode==='hall'?1:0,teams.length,Number.isFinite(seconds)?seconds:NaN,Number.isFinite(serverSettle)?serverSettle:NaN)!==1)return fallback();
   const ptr=w.qwiz_frame_ptr();
   const f=new Float64Array(w.memory.buffer,ptr,6+teams.length*3);
   const [permission,calibration,measurement,settle,results,done]=f;
   const slots=teams.map((team,index)=>({team,index,start:f[6+index*3],end:f[7+index*3],expected:f[8+index*3]}));
   const schedule={start,mode,permission,calibration,measurement,slots,settle,results,done};
   const phases=['waiting','rules','permission','calibration','change','measure','settle','results','done'];
   // Cache only a proven half-open interval. A clock correction before the
   // last sampled lower bound, NaN, or a boundary crossing must re-enter WASM.
   let active=true,lower=Infinity,end=-Infinity,phase,index=-1,frame=f;
   const result=()=>index<0?{phase,end}:{phase,end,slot:slots[index]};
   return {schedule,rustModule:module,phaseAt(now){
    if(active)try{
     if(now>=lower&&now<end)return result();
     const packed=w.qwiz_noise_clock_phase(now)>>>0;
     phase=phases[packed&15];index=(packed>>>4)-1;
     if(frame.buffer!==w.memory.buffer)frame=new Float64Array(w.memory.buffer,ptr,1);
     end=frame[0];
     if(!phase||!Number.isFinite(end)||index>=slots.length||((phase==='change'||phase==='measure')!==(index>=0)))throw Error('clock ABI');
     lower=Number.isFinite(now)?now:Infinity;
     return result();
    }catch{active=false;}
    // Clock is stateless relative to the frozen schedule, so switching back
    // cannot duplicate a measurement or change the authoritative timer.
    return phaseAt(schedule,now);
   }};
  }catch{return fallback()}
 }
 return Object.freeze({frameMs,timeline,phaseAt,power,calibrate,personal,standings,createClock});
})();
