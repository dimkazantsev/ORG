export function createRound({startMs,betSeconds,randomInt}) {
 if(!Number.isSafeInteger(startMs)||!Number.isSafeInteger(betSeconds)||betSeconds<1||typeof randomInt!=="function")throw new TypeError("Invalid round settings");
 const draw=(min,max)=>{const n=randomInt(min,max);if(!Number.isInteger(n)||n<min||n>=max)throw new RangeError("Invalid random source");return n};
 const count=draw(1,8), slots=Array.from({length:8},(_,i)=>i+1);
 for(let i=slots.length-1;i>0;i--){const j=draw(0,i+1);[slots[i],slots[j]]=[slots[j],slots[i]];}
 return Object.freeze({introEndsMs:startMs+10000,betEndsMs:startMs+10000+betSeconds*1000,resultEndsMs:startMs+16000+betSeconds*1000,blockedSlots:Object.freeze(slots.slice(0,count).sort((a,b)=>a-b))});
}

export function phaseAt(round,nowMs) {
 if(nowMs<round.introEndsMs)return "intro";
 if(nowMs<round.betEndsMs)return "betting";
 if(nowMs<round.resultEndsMs)return "result";
 return "finished";
}

export function acceptPick(round,nowMs,pick) {
 if(phaseAt(round,nowMs)!=="betting")throw new Error("Betting is closed");
 if(!Number.isInteger(pick)||pick<1||pick>8)throw new RangeError("Pick must be 1–8");
 return pick;
}

export function publicSnapshot(round,nowMs) {
 const phase=phaseAt(round,nowMs);
 return {phase,blockedCount:round.blockedSlots.length,introEndsMs:round.introEndsMs,betEndsMs:round.betEndsMs,resultEndsMs:round.resultEndsMs,...(["result","finished"].includes(phase)?{blockedSlots:[...round.blockedSlots]}:{})};
}

export function settlePick(round,nowMs,pick,nextPlayableRoundId) {
 if(!["result","finished"].includes(phaseAt(round,nowMs)))throw new Error("Result is not available");
 if(pick===null||pick===undefined)return {status:"no_pick",skipRoundId:null};
 if(!Number.isInteger(pick)||pick<1||pick>8)throw new RangeError("Pick must be 1–8");
 const lost=round.blockedSlots.includes(pick);
 return {status:lost?"eliminated":"survived",skipRoundId:lost?(nextPlayableRoundId??null):null};
}

export function mustSkip(skipRoundId,currentPlayableRoundId) {
 return skipRoundId!=null&&skipRoundId===currentPlayableRoundId;
}
