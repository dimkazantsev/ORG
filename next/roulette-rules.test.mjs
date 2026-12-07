import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as api from './roulette-rules.mjs';
function regressionTests(api,assert){
 const {createRound,phaseAt,acceptPick,publicSnapshot,settlePick,mustSkip}=api;
 let checks=0;
 const run=(name,fn)=>{fn();checks++;return name};
 const make=n=>createRound({startMs:100000,betSeconds:30,randomInt:(min,max)=>min===1?n:min});
 run("all seven counts, no duplicate/out-of-range positions",()=>{for(let n=1;n<=7;n++){const r=make(n);assert(r.blockedSlots.length===n);assert(new Set(r.blockedSlots).size===n);assert(r.blockedSlots.every(x=>x>=1&&x<=8));}});
 run("server-relative phase boundaries and configured duration",()=>{const r=make(3);assert(phaseAt(r,109999)==="intro");assert(phaseAt(r,110000)==="betting");assert(phaseAt(r,139999)==="betting");assert(phaseAt(r,140000)==="result");assert(phaseAt(r,146000)==="finished");});
 run("results hidden until deadline",()=>{const r=make(4);assert(!("blockedSlots" in publicSnapshot(r,100000)));assert(!("blockedSlots" in publicSnapshot(r,139999)));assert(publicSnapshot(r,140000).blockedSlots.length===4);});
 run("input validation and exact deadline",()=>{const r=make(1);assert(acceptPick(r,110000,8)===8);for(const [t,p] of [[109999,1],[140000,1],[120000,0],[120000,9],[120000,1.2]]){let thrown=false;try{acceptPick(r,t,p)}catch{thrown=true}assert(thrown);}});
 run("40 players and exactly one skipped playable round",()=>{const r=make(3);let losses=0;for(let i=0;i<40;i++){const pick=acceptPick(r,120000,(i%8)+1);const result=settlePick(r,140000,pick,"round-B");if(result.status==="eliminated"){losses++;assert(mustSkip(result.skipRoundId,"round-B"));assert(!mustSkip(result.skipRoundId,"round-C"));}else assert(result.skipRoundId===null);}assert(losses===15);});
 run("missing selection does not invent a result or penalty",()=>{const r=make(2);assert(settlePick(r,140000,null,"round-B").status==="no_pick");assert(settlePick(r,140000,null,"round-B").skipRoundId===null);});
 run("invalid RNG rejected",()=>{let thrown=false;try{createRound({startMs:100000,betSeconds:30,randomInt:(_min,max)=>max})}catch{thrown=true}assert(thrown);});
 return checks;
}
 test('Roulette core phase, eligibility, privacy and 40-player invariants',()=>assert.equal(regressionTests(api,assert.ok),7));
