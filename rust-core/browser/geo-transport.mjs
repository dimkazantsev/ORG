// Opt-in browser transport for the disposable stand, not a release asset.
const error = code => ({data:null,error:{code,message:code}});
const playerMethods = new Set(['qwiz_geo_read','qwiz_geo_play']);

export function geographyTransport({room,code,role,token,legacy,fetcher=fetch,
 newId=()=>crypto.randomUUID().replaceAll('-','')}){
 let tag=null, order=0, pending=null;
 const eligible=(method,args)=>role==='player' && playerMethods.has(method) && args.p_room===room
   || role==='host' && (method==='qwiz_party_state' && args.p_code===code
     || method==='qwiz_party_control_checked' && args.p_room===room && args.p_action==='next')
   || role==='projector' && method==='qwiz_geo_projection' && args.p_code===code;

 async function run(method,args,signal){
  if(signal?.aborted) return error('aborted');
  const isPlayer=playerMethods.has(method), isWrite=method==='qwiz_geo_play';
  const headers={'content-type':'application/json'};
  if(token) headers.authorization='Bearer '+token;
  if(isWrite){
   if(!tag) return error('phase_context_required');
   const answer=args.p_answer??null;
   if(pending?.tag!==tag || pending.answer!==answer) pending={tag,answer,id:newId()};
   headers['if-match']=tag;
   headers['idempotency-key']=pending.id;
  }
  const seq=isPlayer?++order:null;
  try{
   const out=await fetcher('/rest/v1/rpc/'+method,{method:'POST',headers,body:JSON.stringify(args),signal});
   const data=await out.json();
   if(isPlayer && seq!==order) return error('obsolete_response');
   if(signal?.aborted) return error('aborted');
   if(isPlayer){
    const next=out.ok && out.headers.get('x-qwiz-replayed')!=='true'?out.headers.get('etag'):null;
    tag=next?.startsWith('"qg:'+room+':')?next:null;
    if(pending?.tag!==tag && out.ok) pending=null;
   }
   if(!out.ok) return error(data.error??'stand_unavailable');
   return {data,error:null};
  }catch{
   if(isPlayer && seq===order) tag=null;
   return error(signal?.aborted?'aborted':'stand_unavailable');
  }
 }

 return Object.freeze({
  rpc(method,args={}){
   if(!eligible(method,args)) return legacy.rpc(method,args);
   // Supabase's caller can await the builder or supply its existing abort signal.
   let request;
   const start=signal=>request??=run(method,args,signal);
   return {
    then(resolve,reject){return start().then(resolve,reject);},
    abortSignal(signal){return start(signal);}
   };
  }
 });
}
