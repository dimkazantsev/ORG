/* Test-only SDK subset for the guarded pilot launcher, never served by Pages.
 * The edge installs it instead of the remote SDK on the three original pages.
 * It has no reference to a Supabase transport and cannot fall back to one. */
(function pilotClient(root){
 'use strict';
 const url=new URL(root.location.href);
 const PINNED_PILOT_ORIGIN=null;
 const roles={'/next/':'player','/next/index.html':'player','/next/workspace.html':'host','/next/presenter.html':'projector'};
 const role=roles[url.pathname];
 if(!role||url.protocol!=='https:'||(PINNED_PILOT_ORIGIN===null?url.hostname!=='127.0.0.1':url.origin!==PINNED_PILOT_ORIGIN)||url.username||url.password||!root.isSecureContext)
  throw new Error('invalid_guarded_pilot_origin');
 if(root.supabase||root.QwizRustRealtime)throw new Error('pilot_authority_already_selected');

 const permissions={
  host:new Set(['qwiz_prepare_room','qwiz_party_state_read','qwiz_lobby_action','qwiz_party_control_checked','qwiz_room_projector_ticket']),
  player:new Set(['org_next_join','qwiz_party_state_read','qwiz_submit_answer','qwiz_my_question_result']),
  projector:new Set(['qwiz_party_projection_read'])
 };
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
 const failure=(code='pilot_unavailable',status=0)=>({data:null,error:{code,status,message:'Закрытый тестовый режим: действие недоступно.'}});
 const success=data=>({data,error:null});
 const argsObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
 const secureFetch=(path,init)=>root.fetch(new URL(path,url.origin),{
  ...init,credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin'
 });
 let authority,hostState=null;
 function getAuthority(){
  // One initial session read per original page. A failed gate stays closed;
  // the existing socket reconnect schedule never polls or re-mints a token.
  authority??=(async()=>{
   try{
    const reply=await secureFetch(role==='projector'?'/pilot/session/projector':'/pilot/session',{
     method:'GET',signal:AbortSignal.timeout(3500)
    });
    if(!reply.ok)return null;
    const value=await reply.json();
    if(value?.role!==role)return null;
    if(role==='projector')return value.user===null&&value.token===null?{session:null,catalog:null}:null;
    if(!uuid.test(value.user??'')||typeof value.token!=='string'||value.token.length>6000||!jwt.test(value.token))return null;
    if(role==='host'&&(!uuid.test(value.catalog?.build??'')||!Array.isArray(value.catalog.topics)||!Array.isArray(value.catalog.timeline)))return null;
    return {session:Object.freeze({access_token:value.token,user:Object.freeze({id:value.user,is_anonymous:role==='player'})}),
     catalog:role==='host'?value.catalog:null};
   }catch{return null;}
  })();
  return authority;
 }
 const cloned=value=>JSON.parse(JSON.stringify(value));
 const buildMetadata=catalog=>({id:catalog.build,title:typeof catalog.title==='string'?catalog.title:'Тестовая игра',
  description:'Закрытый тестовый режим. Изменения не сохраняются.',common_settings:{general:{},bonus:{}}});
 function moderatorDeck(code,catalog){
  // Read only the last authoritative owner response plus immutable synthetic
  // host catalog. This compatibility projection makes no additional HTTP call.
  const s=hostState;
  if(!s||s.code!==code||s.host!==true)return failure('pilot_host_snapshot_required',403);
  const cards=catalog.timeline,all=Array.isArray(catalog.questions)?catalog.questions:[];
  const index=Math.max(0,Number(s.index)||0);
  const recent=s.question??null;
  const roundOf=(i,q)=>Number.isInteger(q?.round_index)?q.round_index:
   cards.reduce((chosen,card,j)=>card.type==='round'&&card.first_question<=i?j:chosen,0);
  const cardIndex=s.phase==='finished'?cards.length-1:s.phase==='lobby'?0:roundOf(index,all[index]);
  const question=(i,slot)=>{
   const q=slot===0?(recent??all[i]):all[i];
   const prompt=q?.prompt??q?.text;
   if(typeof prompt!=='string')return null;
   const candidate=all[i]?.correct??all[i]?.solution?.correct??(slot===0?s.answer?.indices?.[0]:null);
   return {position:slot,index:i,card_position:cardIndex,kind:'question',type:'round',
    title:cards[cardIndex]?.title??'Вопрос '+(i+1),prompt,options:Array.isArray(q.options)?q.options:[],
    correct:Number.isInteger(candidate)?candidate:null,media_url:null,mode:null};
  };
  const slide=(n,slot)=>{
   const item=cards[n];
   if(!item)return {position:slot,index:-1,kind:slot<0?'start':'final',type:slot<0?'intro':'finale',
    title:slot<0?'Начало игры':'Финал игры',options:[],mode:null};
   const finale=item.type==='finale';
   return {position:slot,index:item.first_question,card_position:n,kind:finale?'final':'activity',
    type:item.type,title:item.title,options:[],mode:null};
  };
  const slides=[-1,0,1].map(slot=>{
   if(slot===0&&s.activity?.type==='round_stats')
    return {...slide(cardIndex,slot),type:'round_stats',title:'Итоги раунда',prompt:'Результаты команд и участников'};
   if(['question','result','countdown'].includes(s.phase)){
    if(slot===0)return question(index,slot)??slide(cardIndex,slot);
    const adjacent=all[index+slot];
    if(adjacent&&roundOf(index+slot,adjacent)===cardIndex)return question(index+slot,slot)??slide(cardIndex+slot,slot);
   }
   return slide(cardIndex+slot,slot);
  });
  return success({slides,phase:s.phase,index,total:s.total,activity_card:cardIndex,cards_total:cards.length});
 }
 function directoryOnly(method,args,auth){
  // Synthetic immutable catalog for this bounded flow, not a migrated editor.
  switch(method){
   case 'org_quiz_is_admin_check':return success(role==='host');
   case 'qwiz_student_identity':return role==='player'&&args.p_action==='me'?success(null):undefined;
   case 'qwiz_projector_settings':return role==='host'&&Object.keys(args).every(k=>k==='p_room')?success({sound_enabled:false,music_enabled:false,volume:0}):undefined;
   case 'qwiz_host_slide_deck':return role==='host'?moderatorDeck(args.p_code,auth.catalog):undefined;
   case 'qwiz_host_rooms':return role==='host'?success([]):undefined;
   case 'qwiz_clear_finished_rooms':return role==='host'&&args.p_confirm===false?success({count:0}):undefined;
   case 'qwiz_studio':
    if(role!=='host')return;
    if(args.p_action==='overview'&&Object.keys(args.p_input??{}).length===0)
     return success({topics:cloned(auth.catalog.topics),builds:[buildMetadata(auth.catalog)]});
    if(args.p_action==='build_get'&&args.p_input?.id===auth.catalog.build)
     return success({build:buildMetadata(auth.catalog),cards:cloned(auth.catalog.timeline)});
  }
 }
 function rpc(method,args={}){
  let pending;
  async function invoke(signal){
   if(signal?.aborted)return failure('pilot_aborted');
   if(typeof method!=='string'||!argsObject(args))return failure('pilot_invalid_request');
   const auth=await getAuthority();
   if(signal?.aborted)return failure('pilot_aborted');
   if(!auth)return failure('pilot_session_required',401);
   const boot=directoryOnly(method,args,auth);
   if(boot)return boot;
   if(!permissions[role].has(method))return failure('pilot_unsupported',404);
   try{
    const headers={'content-type':'application/json'};
    if(auth.session)headers.authorization='Bearer '+auth.session.access_token;
    const reply=await secureFetch('/rest/v1/rpc/'+method,{method:'POST',headers,body:JSON.stringify(args),signal});
    if(!reply.ok){
     // Do not surface PGRST202/42883: unchanged room-read.js interprets
     // those as instructions to try a legacy RPC.
     return failure('pilot_rpc_rejected',reply.status);
    }
    const value=await reply.json();
    if((method==='qwiz_party_state_read'||method==='qwiz_party_projection_read')&&value?._transition?.action!=='none')
     return failure('pilot_unexpected_authority');
    if(role==='host'&&method==='qwiz_party_state_read'&&value.host===true&&value.code===args.p_code)hostState=value;
    return success(value);
   }catch{return failure(signal?.aborted?'pilot_aborted':'pilot_unavailable');}
  }
  const start=signal=>pending??=invoke(signal);
  return Object.freeze({then:(resolve,reject)=>start().then(resolve,reject),abortSignal:signal=>start(signal)});
 }
 const forbidden=async()=>failure('pilot_unsupported',404);
 const client=Object.freeze({
  rpc,
  auth:Object.freeze({
   async getSession(){
    const auth=await getAuthority();
    return {data:{session:auth?.session??null},error:auth?null:failure('pilot_session_required',401).error};
   },
   signInAnonymously:forbidden,signInWithPassword:forbidden,signOut:forbidden
  }),
  // The original room event helper may invoke its compatibility hook on
  // socket error. A throwing hook cannot create any older channel or traffic.
  channel(){throw Error('legacy_channel_disabled_for_pilot');},
  removeChannel(){return Promise.resolve();}
 });
 Object.defineProperty(root,'supabase',{value:Object.freeze({createClient:()=>client})});
 Object.defineProperty(root,'QwizRustRealtime',{value:Object.freeze({
  enabled:true,nativeRpc:true,endpoint:'/stand/room-events/ws'
 })});
})(globalThis);
