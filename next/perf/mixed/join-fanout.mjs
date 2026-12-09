// Estimate delivered copies; do not contact any hosted service.
export function joinFanout(players,{observers=2,joinPerWindow=1}={}){
 if(!Number.isInteger(players)||players<1||players>100||
    !Number.isInteger(observers)||observers<0||observers>10||
    !Number.isInteger(joinPerWindow)||joinPerWindow<1||joinPerWindow>players)
  throw RangeError('Invalid join-wave model');
 const fanout=(each)=>each?Array.from({length:players},(_,joined)=>observers+joined)
  :Array.from({length:Math.ceil(players/joinPerWindow)},(_,i)=>observers+Math.min(players,(i+1)*joinPerWindow));
 const baseline=fanout(true),batched=fanout(false);
 return {
  first_join_before_subscribe:{published:baseline.length,delivered:baseline.reduce((a,b)=>a+b,0)},
  coalesced_after_batch_subscribe:{published:batched.length,delivered:batched.reduce((a,b)=>a+b,0)}
 };
}
