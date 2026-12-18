// Explicit disposable-stand transport. Never install on a live Supabase client.
// A room binds to one authority; unsupported methods fail closed, never replay.
const readMethods=Object.freeze({
 player:new Set(['qwiz_party_state_read','qwiz_secret_code_state','qwiz_party_arcade_read','qwiz_noise_snapshot','qwiz_geo_read','qwiz_my_question_result','qwiz_student_identity']),
 host:new Set(['qwiz_host_rooms','qwiz_clear_finished_rooms','qwiz_party_state_read','qwiz_party_state','qwiz_secret_code_state','qwiz_party_arcade_read','qwiz_noise_snapshot']),
 projector:new Set(['qwiz_audience_active_room','qwiz_party_projection_read','qwiz_geo_projection','qwiz_secret_code_state','qwiz_party_arcade_read','qwiz_noise_snapshot']),
 profile:new Set(['qwiz_student_identity'])
});
const writeMethods=Object.freeze({
 player:new Set(['qwiz_submit_answer','qwiz_secret_code_submit','qwiz_consensus_vote','qwiz_arcade_play','qwiz_roulette_pick','qwiz_vote_boost','qwiz_geo_play','org_next_join','qwiz_join_team']),
 host:new Set(['qwiz_cinema_ready','qwiz_party_control_checked','qwiz_room_projector_ticket','qwiz_projector_settings','qwiz_projector_music']),
 projector:new Set(['qwiz_cinema_ready']),
 profile:new Set(['qwiz_student_identity'])
});
const attemptMethods=Object.freeze({
 player:new Set(['qwiz_noise_submit']),
 host:new Set(['qwiz_noise_claim','qwiz_noise_submit']),
 projector:new Set(),
 profile:new Set()
});
// Export immutable copies for the inventory contract; runtime sets stay private.
const copySets=sets=>Object.freeze(Object.fromEntries(Object.entries(sets).map(([role,methods])=>[role,Object.freeze([...methods])])));
export const nativeRpcCapabilities=Object.freeze({version:1,read:copySets(readMethods),write:copySets(writeMethods),attempt:copySets(attemptMethods),publicLobby:Object.freeze(['qwiz_lobby_action','org_next_assign','qwiz_team_admin','org_next_create_room','qwiz_prepare_room','qwiz_prepare_room_mode'])});
const fail=code=>({data:null,error:{code,message:code}});
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roomCode=/^[A-F0-9]{8}$/;
const owns=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exact=(args,keys)=>Object.keys(args).length===keys.length&&keys.every(k=>Object.hasOwn(args,k));
// Scope writes to the newest successful snapshot for this room and role.
// The server still owns membership, time windows and immutable receipts.
export function noiseAttemptBinding(role){
 let sequence=0,binding=null;
 return Object.freeze({
  beginRead(){return ++sequence;},
  finishRead(id,data){
   if(id!==sequence)return false;
   if(!data||typeof data.attempt!=='string'||!uuid.test(data.attempt)||typeof data.start!=='string'||!Number.isFinite(Date.parse(data.start))||data.paused!==false||data.cancelled!==false||!((role==='host'&&data.mode==='hall')||(role==='player'&&data.mode==='devices'))){binding=null;return true;}
   if(!binding||binding.attempt!==data.attempt||binding.start!==data.start||binding.mode!==data.mode)binding=Object.freeze({attempt:data.attempt,start:data.start,mode:data.mode});
   return true;
  },
  authorize(method,args){
   if(!binding||!args||args.p_attempt!==binding.attempt||typeof args.p_instance!=='string'||!uuid.test(args.p_instance))return null;
   if(method==='qwiz_noise_claim')return role==='host'&&exact(args,['p_attempt','p_instance'])?binding:null;
   if(method==='qwiz_noise_submit')return exact(args,['p_attempt','p_instance','p_slot','p_quiet','p_observed'])&&Number.isInteger(args.p_slot)&&args.p_slot>=0&&args.p_slot<=2147483647&&Number.isInteger(args.p_quiet)&&args.p_quiet>=0&&Number.isInteger(args.p_observed)&&args.p_observed>=args.p_quiet&&args.p_observed<=2147483647?binding:null;
   return null;
  },
  current(ticket){return !!ticket&&ticket===binding;},
  close(){++sequence;binding=null;}
 });
}
// The native room authority owns its geography phase context. A lost
// response discards the tag; only a new authoritative read can reopen it.
// A builder is single-start and a pending write cannot be overtaken by reads.
export function geographyContext(room,newId=()=>crypto.randomUUID().replaceAll('-','')){
 let tag=null,sequence=0,writing=null;
 const validTag=value=>{
  if(typeof value!=='string'||value.length>90||!value.startsWith('"qg:'+room+':')||!value.endsWith('"'))return false;
  const parts=value.slice(4,-1).split(':');
  return parts.length===4&&parts[0]===room&&/^[1-9][0-9]*$/.test(parts[1])&&parts.slice(2).every(p=>/^(0|[1-9][0-9]*)$/.test(p));
 };
 return Object.freeze({
  begin(write){
   if(writing)return {error:'geo_write_pending'};
   if(write&&!tag)return {error:'phase_context_required'};
   let id;
   if(write){
    try{id=newId();}catch{return {error:'invalid_request'};}
    if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))return {error:'invalid_request'};
   }
   const ticket={seq:++sequence,headers:write?{'if-match':tag,'idempotency-key':id}:{}};
   tag=null;if(write)writing=ticket;
   return ticket;
  },
  current(ticket){return ticket.seq===sequence;},
  finish(ticket,response){
   if(writing===ticket)writing=null;
   if(ticket.seq!==sequence)return false;
   tag=response&&response.replayed!==true&&validTag(response.tag)?response.tag:null;
   return true;
  },
  close(){++sequence;tag=null;writing=null;}
 });
}
export function nativeRpc({enabled=false,disposable=false,publicLobby=false,origin,role,room,code,client,fetcher=globalThis.fetch,current=()=>true,newGeoId}={}){
 if(!enabled)return client;
 const url=new URL(origin);
 const discovery=role==='projector'&&room==null&&code==null;
 const directory=role==='host'&&room==null&&code==null;
 if(!disposable||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||
    (globalThis.location&&globalThis.location.origin!==url.origin)||!owns(readMethods,role)||
    (role==='profile'?(room!=null||code!=null):(!discovery&&!directory&&(!roomCode.test(code||'')||role!=='projector'&&!uuid.test(room||'')))))throw Error('invalid_stand_configuration');
 let closed=false;
 const active=()=>!closed&&current();
 const controllers=new Set(),noise=noiseAttemptBinding(role),geo=geographyContext(room,newGeoId);
 function eligible(method,args){
  if(!args||typeof args!=='object'||Array.isArray(args))return false;
  if(discovery)return method==='qwiz_audience_active_room'&&exact(args,[]);
  if(method==='qwiz_host_rooms')return role==='host'&&exact(args,[]);
  if(method==='qwiz_clear_finished_rooms')return role==='host'&&
    (exact(args,[])||exact(args,['p_confirm'])&&(args.p_confirm===false||args.p_confirm===null));
  if(method==='org_next_create_room')return publicLobby===true&&role==='host'&&
   (exact(args,['p_quiz','p_title'])||exact(args,['p_quiz','p_title','p_teams'])&&Number.isInteger(args.p_teams)&&args.p_teams>=1&&args.p_teams<=15)&&
   typeof args.p_quiz==='string'&&uuid.test(args.p_quiz)&&(args.p_title===null||typeof args.p_title==='string');
  if(method==='qwiz_prepare_room'||method==='qwiz_prepare_room_mode'){
   if(publicLobby!==true||role!=='host'||typeof args.p_build!=='string'||!uuid.test(args.p_build))return false;
   if(method==='qwiz_prepare_room_mode'&&(!exact(args,['p_build','p_title','p_teams','p_force_new'])||
     !(args.p_force_new===null||typeof args.p_force_new==='boolean')))return false;
   if(method==='qwiz_prepare_room'&&!Object.keys(args).every(k=>['p_build','p_title','p_teams'].includes(k)))return false;
   return (!owns(args,'p_title')||args.p_title===null||typeof args.p_title==='string')&&
    (!owns(args,'p_teams')||Number.isInteger(args.p_teams)&&args.p_teams>=1&&args.p_teams<=15);
  }
  if(directory)return false;
  if(method==='qwiz_cinema_ready')return (role==='projector'||role==='host')&&exact(args,['p_code','p_index','p_expected','p_mode','p_key'])&&args.p_code===code&&Number.isInteger(args.p_index)&&args.p_index>=0&&args.p_index<=2147483647&&typeof args.p_expected==='string'&&args.p_expected.length<=48&&Number.isFinite(Date.parse(args.p_expected))&&['video','frame','skip'].includes(args.p_mode)&&(role==='host'&&args.p_key===null||typeof args.p_key==='string'&&uuid.test(args.p_key));
  if(method==='qwiz_audience_active_room')return false;
  if(method==='qwiz_projector_settings'||method==='qwiz_projector_music'){
   if(role!=='host'||args.p_room!==room)return false;
   const keys=method==='qwiz_projector_settings'?['p_room','p_enabled','p_volume']:['p_room','p_enable'];
   return Object.keys(args).every(k=>keys.includes(k))&&
     ['p_enabled','p_enable'].every(k=>!owns(args,k)||args[k]===null||typeof args[k]==='boolean')&&
     (!owns(args,'p_volume')||args.p_volume===null||Number.isInteger(args.p_volume)&&args.p_volume>=0&&args.p_volume<=100);
  }
  if(method==='qwiz_student_identity'){
   if(!exact(args,['p_action','p_data'])||!args.p_data||typeof args.p_data!=='object'||Array.isArray(args.p_data))return false;
   if(args.p_action==='me')return (role==='player'||role==='profile')&&exact(args.p_data,[]);
   if(role!=='profile')return false;
   const shapes={update:['full_name','nickname','avatar'],register:['login','password','full_name','nickname','avatar'],login:['login','password'],change_password:['old_password','new_password'],pair_create:[],pair_claim:['token']};
   return Object.hasOwn(shapes,args.p_action)&&exact(args.p_data,shapes[args.p_action])&&
    Object.values(args.p_data).every(v=>typeof v==='string');
  }
  if(method==='org_next_assign')return publicLobby===true&&role==='host'&&exact(args,['p_room','p_player','p_team'])&&args.p_room===room&&
   typeof args.p_player==='string'&&uuid.test(args.p_player)&&(args.p_team===null||typeof args.p_team==='string'&&uuid.test(args.p_team));
  if(method==='qwiz_team_admin'){
   if(publicLobby!==true||role!=='host'||!exact(args,['p_room','p_action','p_input'])||args.p_room!==room||args.p_action!=='settings')return false;
   const input=args.p_input;
   return !!input&&typeof input==='object'&&!Array.isArray(input)&&input.mode==='election'&&
    (exact(input,['mode'])||exact(input,['mode','count'])&&Number.isInteger(input.count)&&input.count>=1&&input.count<=15);
  }
  if(method==='qwiz_lobby_action'){
   if(publicLobby!==true||!exact(args,['p_room','p_action','p_input'])||args.p_room!==room)return false;
   const input=args.p_input;
   if(!input||typeof input!=='object'||Array.isArray(input))return false;
   if(role==='host')return (args.p_action==='confirm'||args.p_action==='restart_election')&&exact(input,[]);
   if(role!=='player')return false;
   if(args.p_action==='claim')return exact(input,[]);
   if(args.p_action==='rename')return exact(input,['name'])&&typeof input.name==='string'&&[...input.name].length<=120;
   return (args.p_action==='transfer'||args.p_action==='elect')&&exact(input,['player_id'])&&typeof input.player_id==='string'&&uuid.test(input.player_id);
  }
  if(method==='org_next_join'||method==='qwiz_join_team'){
   const keys=method==='org_next_join'?['p_code','p_name','p_group']:['p_code','p_name','p_group','p_team','p_inviter'];
   return role==='player'&&exact(args,keys)&&args.p_code===code&&typeof args.p_name==='string'&&
    [...args.p_name.trim()].length>=2&&[...args.p_name.trim()].length<=100&&typeof args.p_group==='string'&&
    (method==='org_next_join'||typeof args.p_team==='string'&&uuid.test(args.p_team)&&(args.p_inviter===null||typeof args.p_inviter==='string'&&uuid.test(args.p_inviter)));
  }
  if(method==='qwiz_my_question_result')return role==='player'&&args.p_room===room&&exact(args,['p_room','p_index'])&&Number.isInteger(args.p_index)&&args.p_index>=0&&args.p_index<=2147483647;
  if(method==='qwiz_geo_read')return role==='player'&&args.p_room===room&&exact(args,['p_room']);
  if(method==='qwiz_geo_play')return role==='player'&&args.p_room===room&&exact(args,['p_room','p_answer'])&&
   (args.p_answer===null||typeof args.p_answer==='string'&&args.p_answer.length>0&&new TextEncoder().encode(args.p_answer).length<=800);
  if(readMethods[role].has(method))return args.p_code===code&&Object.keys(args).length===1;
  if(!writeMethods[role].has(method)||args.p_room!==room)return false;
  if(method==='qwiz_room_projector_ticket')return exact(args,['p_room']);
  // Partial native arcade contract: flip only, never silently send a tap.
  if(method==='qwiz_arcade_play'&&args.p_action!=='flip')return false;
  // Require the existing ordinary answer generation guards on this path.
  if(method==='qwiz_submit_answer'&&(!uuid.test(args.p_payload?.expected_question_generation||'')||
     !Number.isInteger(args.p_payload?.expected_question_index)||args.p_payload.expected_question_index<0))return false;
  return true;
 }
 function rpc(method,args={}){
  let pending;
  async function run(signal){
   if(!active()||signal?.aborted)return fail('aborted');
   const isNoiseWrite=method==='qwiz_noise_claim'||method==='qwiz_noise_submit';
   const ticket=isNoiseWrite&&attemptMethods[role].has(method)?noise.authorize(method,args):null;
   if(isNoiseWrite?!ticket:!eligible(method,args))return fail('unsupported_native_rpc');
   const validAttempt=()=>!isNoiseWrite||noise.current(ticket);
   const readId=method==='qwiz_noise_snapshot'?noise.beginRead():null;
   let body;
   try{body=JSON.stringify(args);}catch{if(readId!==null)noise.finishRead(readId,null);return fail('invalid_request');}
   if(typeof body!=='string'){if(readId!==null)noise.finishRead(readId,null);return fail('invalid_request');}
   const isGeo=method==='qwiz_geo_read'||method==='qwiz_geo_play';
   const geoTicket=isGeo?geo.begin(method==='qwiz_geo_play'):null;
   if(geoTicket?.error)return fail(geoTicket.error);
   let geoResponse=null;
   const controller=new AbortController();controllers.add(controller);
   let timer,onAbort;
   try{
    const cancellation=new Promise(resolve=>{
     onAbort=()=>{controller.abort();resolve(fail('aborted'));};
     if(signal?.aborted){onAbort();return;}
     signal?.addEventListener('abort',onAbort,{once:true});
     controller.signal.addEventListener('abort',()=>resolve(fail('aborted')),{once:true});
     timer=setTimeout(()=>{resolve(fail('stand_timeout'));controller.abort();},9500);
    });
    const request=(async()=>{
     try{
      const headers={'content-type':'application/json',...geoTicket?.headers};
      if(role!=='projector'){
       const result=await client.auth.getSession();
       const token=result?.data?.session?.access_token;
       if(result?.error||typeof token!=='string'||!token||token.length>6000||/\s/.test(token))return fail('invalid_session');
       if(!active()||controller.signal.aborted)return fail('aborted');
       headers.authorization='Bearer '+token;
      }
      if(!active()||controller.signal.aborted)return fail('aborted');
      if(!validAttempt()||geoTicket&&!geo.current(geoTicket))return fail('obsolete_response');
      const out=await fetcher(new URL('/rest/v1/rpc/'+method,url).href,{
       method:'POST',headers,body,signal:controller.signal,credentials:'omit',redirect:'error',cache:'no-store'
      });
      if(!active()||controller.signal.aborted)return fail('aborted');
      const data=await out.json();
      if(!active()||controller.signal.aborted)return fail('aborted');
      if(!validAttempt()||geoTicket&&!geo.current(geoTicket))return fail('obsolete_response');
      if(geoTicket&&out.ok)geoResponse={tag:out.headers.get('etag'),replayed:out.headers.get('x-qwiz-replayed')==='true'};
      if(!out.ok)return fail(typeof data?.error==='string'&&/^[a-z_]{1,64}$/.test(data.error)?data.error:'stand_unavailable');
      return {data,error:null};
     }catch{return fail(controller.signal.aborted||!active()?'aborted':'stand_unavailable');}
    })();
    const result=await Promise.race([request,cancellation]);
    if(readId!==null&&!noise.finishRead(readId,active()&&!controller.signal.aborted&&!result.error?result.data:null))return fail('obsolete_response');
    if(geoTicket&&!geo.finish(geoTicket,active()&&!controller.signal.aborted&&!result.error?geoResponse:null))return fail('obsolete_response');
    return result;
   }finally{
    clearTimeout(timer);signal?.removeEventListener('abort',onAbort);controllers.delete(controller);
   }
  }
  const start=signal=>pending??=run(signal);
  return {then(resolve,reject){return start().then(resolve,reject)},abortSignal(signal){return start(signal)}};
 }
 return Object.freeze({rpc,close(){closed=true;noise.close();geo.close();for(const c of controllers)c.abort();}});
}
