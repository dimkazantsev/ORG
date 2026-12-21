/* Same-origin SDK subset for the local Rust preview. The original pages
 * are unmodified; never use the supplied legacy transport URL/key. */
(function durablePreview(root){
 'use strict';
 const loc=new URL(root.location.href);
 const LOCAL_DURABLE_PARTY=false;
 const PINNED_RELEASE_ORIGIN=null;
 const CLASSROOM_MIXED=false;
 const CLASSROOM_REPEAT=false;
 const CLASSROOM_CATALOG=false;
 const entry=loc.pathname==='/next/'||loc.pathname==='/next/index.html';
 const workspace=loc.pathname==='/next/workspace.html';
 const presenter=LOCAL_DURABLE_PARTY&&loc.pathname==='/next/presenter.html';
 if((!entry&&!workspace&&!presenter)||(PINNED_RELEASE_ORIGIN===null?loc.hostname!=='127.0.0.1':loc.origin!==PINNED_RELEASE_ORIGIN)||
    loc.protocol!=='https:'||loc.username||loc.password||!root.isSecureContext||root.supabase)
  throw Error('local_owner_preview_unavailable');
 const ownerOnly=new Set(['org_quiz_is_admin_check','qwiz_studio','qwiz_prepare_room']);
 const ownerParty=new Set([...ownerOnly,'qwiz_prepare_room_mode','qwiz_host_rooms','qwiz_clear_finished_rooms',
  'qwiz_host_slide_deck','qwiz_party_state_read','qwiz_party_control_checked','qwiz_lobby_action',
  'qwiz_room_projector_ticket','qwiz_projector_settings']);
 if(CLASSROOM_REPEAT)ownerParty.add('qwiz_repeat_finished_room');
 const playerParty=new Set(['org_next_join','qwiz_join_team','qwiz_party_state_read','qwiz_lobby_action',
  'qwiz_submit_answer','qwiz_my_question_result','qwiz_student_identity']);
 const projectorParty=new Set(['qwiz_party_projection_read']);
 if(CLASSROOM_MIXED){
  ownerParty.add('qwiz_party_arcade_read');projectorParty.add('qwiz_party_arcade_read');
  for(const name of ['qwiz_party_arcade_read','qwiz_roulette_pick','qwiz_arcade_tap_once','qwiz_vote_boost'])playerParty.add(name);
 }
 if(CLASSROOM_CATALOG){
   for(const name of ['qwiz_secret_code_state','qwiz_noise_snapshot']){ownerParty.add(name);playerParty.add(name);projectorParty.add(name);}
   for(const name of ['qwiz_noise_claim','qwiz_noise_submit'])ownerParty.add(name);
   for(const name of ['qwiz_secret_code_submit','qwiz_arcade_play','qwiz_noise_submit','qwiz_geo_read','qwiz_geo_play'])playerParty.add(name);
   ownerParty.add('qwiz_geo_projection');projectorParty.add('qwiz_geo_projection');projectorParty.add('qwiz_cinema_ready');
   ownerParty.add('qwiz_geo_catalog');ownerParty.add('qwiz_geo_questions');
 }
 const codeRe=/^[A-F0-9]{8}$/;
 const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 const pass=/^[a-f0-9]{64}$/;
 const safe=v=>Number.isSafeInteger(v)&&v>=0;
 const fail=(status=0,code='owner_access_unavailable')=>({data:null,error:{status,code,message:'Не удалось подтвердить доступ к локальной игре.'}});
 const ok=data=>({data,error:null});
 const off=async()=>fail(404,'preview_not_migrated');
 const request=(path,body,init={})=>root.fetch(new URL(path,loc.origin),{
   ...init,method:body===undefined?'GET':'POST',
   ...(body!==undefined?{body:JSON.stringify(body),headers:{'content-type':'application/json',...init.headers}}:{}),
   credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',
   signal:init.signal??AbortSignal.timeout(6000)
 });
 const decode=(v,allowed)=>{
   const role=v?.role??'host';
   if(!allowed.includes(role)||typeof v?.user!=='string'||!id.test(v.user)||
      typeof v.token!=='string'||v.token.length>6000||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(v.token)||
      (role==='player'&&(!id.test(v.room??'')||!codeRe.test(v.code??''))))return null;
   return Object.freeze({role,room:v.room??null,code:v.code??null,
      session:Object.freeze({access_token:v.token,user:Object.freeze({id:v.user,is_anonymous:role==='player'})})});
 };
 let change=null,guestChange=null, prepared=null, hostState=null;
 const privateSlides=new Map();
 let geo=null;
 function geography(method,args,auth,headers){
   if(!CLASSROOM_CATALOG||!['qwiz_geo_play','qwiz_geo_read'].includes(method))return null;
   const room=args.p_room,user=auth.session.user.id;
   if(auth.role!=='player'||room!==auth.room)return false;
   if(!geo||geo.room!==room||geo.user!==user)geo={room,user,tag:null,operation:null};
   const state=geo;
   if(method==='qwiz_geo_play'){
     if(!state.tag||!root.crypto?.getRandomValues)return false;
     const body=JSON.stringify(args);
     if(state.operation?.body!==body||state.operation?.tag!==state.tag){
       const key=Array.from(root.crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
       state.operation={body,tag:state.tag,key};
     }
     headers['if-match']=state.operation.tag;headers['idempotency-key']=state.operation.key;
   }
   return state;
 }
 const caches=new Map();
 function stash(lane,auth){caches.set(lane,{until:Date.now()+120000,promise:Promise.resolve(ok(auth))});}
 function read(lane){
   if(change&&lane!=='player')return change.then(()=>read(lane));
   if(guestChange&&lane!=='host')return guestChange.then(()=>read(lane));
   const previous=caches.get(lane);
   if(previous&&Date.now()<previous.until)return previous.promise;
   const memo={until:Date.now()+120000,promise:null};
   memo.promise=(async()=>{
    try{
     const path=lane==='player'?'/owner/guest-session':lane==='entry'&&LOCAL_DURABLE_PARTY?'/owner/entry-session':'/owner/session';
     const r=await request(path);
     if(r.status===401)return ok(null);
     if(!r.ok){memo.until=0;return fail(r.status);}
     const auth=decode(await r.json(),lane==='entry'?['host','player']:lane==='player'?['player']:['host']);
     if(!auth){memo.until=0;return fail(401);}
     return ok(auth);
    }catch{memo.until=0;return fail();}
   })();
   caches.set(lane,memo);
   return memo.promise;
 }
 async function getSession(lane){
   const ready=await read(lane);
   return ready.error?ready:ok({session:ready.data?.session??null});
 }
 async function signInWithPassword(value){
   if(!entry||!value||typeof value.email!=='string'||typeof value.password!=='string')return fail(400);
   if(change)return fail(409);
   change=(async()=>{
     try{
       const r=await request('/owner/login',{email:value.email,password:value.password});
       if(!r.ok)return fail(r.status);
       const auth=decode(await r.json(),['host']);if(!auth)return fail(401);
       stash('host',auth);stash('entry',auth);return ok({session:auth.session,user:auth.session.user});
     }catch{return fail();}
   })().finally(()=>{change=null;});
   return change;
 }
 async function signOut(){
   if(change)return fail(409);
   stash('host',null);stash('entry',null);
   prepared=hostState=null;privateSlides.clear();
   change=(async()=>{
     try{
      const r=await request('/owner/logout',{});
      // This operation revokes the host cookie only. Guest state remains
      // independent in storage and can be found on the next entry action.
      if(LOCAL_DURABLE_PARTY)caches.delete('entry');
      if(r.status===204)return ok(null);
      caches.delete('host');caches.delete('entry');return fail(r.status);
     }catch{caches.delete('host');caches.delete('entry');return fail();}
   })().finally(()=>{change=null;});
   return change;
 }
 const codeInput=()=>root.document?.getElementById('joinCode')?.value?.trim().toUpperCase();
 const nameInput=()=>root.document?.getElementById('joinName')?.value?.trim();
 function admitGuest(lane,code=codeInput(),name=nameInput()){
   if(!LOCAL_DURABLE_PARTY||!entry||!['entry','player'].includes(lane))return off();
   if(!codeRe.test(code??'')||typeof name!=='string'||Array.from(name).length<2||Array.from(name).length>100)
     return Promise.resolve(fail(400));
   if(guestChange)return guestChange;
   guestChange=(async()=>{
    try{
     const memo=caches.get(lane);
     const existing=memo&&Date.now()<memo.until?(await memo.promise).data:null;
     if(existing?.role==='player'&&existing.code===code)return ok(existing);
     const r=await request('/owner/guest',{code,name});
     if(!r.ok)return fail(r.status,r.status===429?'over_request_rate_limit':'preview_guest_denied');
     const auth=decode(await r.json(),['player']);
     if(!auth||auth.code!==code)return fail(401);
     stash('player',auth);if(lane==='entry')stash('entry',auth);
     return ok(auth);
    }catch{return fail();}
   })().finally(()=>{guestChange=null;});
   return guestChange;
 }

 // The original workspace already offers a same-origin MessagePort to the
 // popup it opened. Use that single capability for HTTP and native WebSocket.
 // No teacher JWT is read here, nor is the ticket put in URLs or storage.
 let projection=null,port=null,ready=false,ask=null,serial=0;
 const currentCode=()=>loc.searchParams.get('room')?.toUpperCase();
 function failProjector(){
   if(port)port.close();
   port=null;ready=false;
   const failed=ask;ask=null;
   if(failed){clearTimeout(failed.timer);failed.reject(Error('preview_projector_ticket_unavailable'));}
 }
 function issue(){
   if(ready&&ask&&!ask.sent){
     ask.sent=true;
     port.postMessage({type:'ticket',id:ask.id});
   }
 }
 function offer(e){
   if(port||e.origin!==loc.origin||!e.source||e.source===root||e.data?.type!=='qwiz-projector-offer'||e.data.code!==currentCode())return;
   const ch=new root.MessageChannel();const p=port=ch.port1;
   p.onmessage=ev=>{
    if(port!==p)return;
    const value=ev.data;
    if(value?.type==='ready'){ready=true;issue();return;}
    if(!ask||value?.id!==ask.id)return;
    if(value.error||!id.test(value.room??'')||!pass.test(value.ticket??'')||!safe(value.expires_at)||value.expires_at<=Date.now()/1000){
      failProjector();return;
    }
    const accepted=ask;ask=null;clearTimeout(accepted.timer);
    projection=Object.freeze({code:currentCode(),room:value.room,ticket:value.ticket,expires_at:value.expires_at});
    accepted.resolve(projection);
   };
   p.start();
   try{e.source.postMessage({type:'qwiz-projector-connect',code:currentCode()},loc.origin,[ch.port2]);}
   catch{failProjector();}
 }
 if(presenter&&root.MessageChannel)root.addEventListener('message',offer);
 function projectorCredential({code}){
   if(!presenter||!codeRe.test(code??'')||code!==currentCode())return Promise.reject(Error('preview_projector_ticket_unavailable'));
   if(projection?.code===code&&projection.expires_at>Date.now()/1000+5)return Promise.resolve(projection);
   if(ask)return ask.promise;
   let resolve,reject;
   const promise=new Promise((a,b)=>{resolve=a;reject=b;});
   ask={id:++serial,promise,resolve,reject,sent:false,timer:setTimeout(failProjector,4000)};
   issue();return promise;
 }
 function moderatorDeck(code){
   if(!prepared?.timeline||!hostState||hostState.code!==code||hostState.host!==true)return {slides:[]};
   const timeline=prepared.timeline,questions=prepared.questions,here=Math.max(0,Number(hostState.index)||0);
   const i=hostState.phase==='finished'?timeline.length-1:hostState.phase==='lobby'?0:
      timeline.reduce((chosen,card,index)=>card.type==='round'&&card.first_question<=here?index:chosen,0);
   // Ordinary preview metadata is projected from the native owner response;
   // never synthesize/upsert content or request another read.
   return {slides:[-1,0,1].map(n=>{
     const card=timeline[i+n];
     if(!card)return {position:n,index:-1,kind:n<0?'start':'final',type:n<0?'intro':'finale',title:n<0?'Начало':'Финал',options:[]};
     const q=n===0&&['question','result','countdown'].includes(hostState.phase)?(hostState.question??questions[here]):null;
     if(q){return {position:n,index:here,card_position:i,kind:'question',type:'round',title:card.title,
        prompt:q.prompt??q.text,options:q.options,correct:questions[here]?.solution?.correct??questions[here]?.correct??null};}
     return {position:n,index:card.first_question,card_position:i+n,kind:card.type==='finale'?'final':'activity',type:card.type,title:card.title,options:[]};
   }),phase:hostState.phase,index:here,total:hostState.total,activity_card:i,cards_total:timeline.length};
 }
 function displayCuratedPortrait(method,value){
   if(method!=='qwiz_party_projection_read'&&method!=='qwiz_party_state_read')return value;
   const q=value?.question;
   if(q?.kind!=='portrait'||!Object.hasOwn(q,'portrait_asset')&&!(CLASSROOM_MIXED&&PINNED_RELEASE_ORIGIN!==null))return value;
   const p=q.portrait_asset;
   delete q.portrait_asset;
   const match=typeof p==='string'&&/^\/next\/assets\/portraits-v1\/p(\d{2,3})\.webp$/.exec(p);
   const id=match?Number(match[1]):0;
   const original='https://dimkazantsev.github.io/ORG'+p;
   if(!match||match[0]!==p||id<1||id>200||String(id).padStart(2,'0')!==match[1]
      ||q.media_url!==original||q.illustration_url!==original||loc.protocol!=='https:'){
     delete q.media_url;delete q.illustration_url;return value;
   }
   q.media_url=q.illustration_url=loc.origin+p;
   return value;
 }
 function rpc(lane,method,args={}){
   let promise;
   const start=signal=>promise??=(async()=>{
    if(!args||typeof args!=='object'||Array.isArray(args))return off();
    if(method==='org_quiz_is_admin_check'&&Object.keys(args).length>0)return fail(400);
    if(signal?.aborted)return fail();
    if(lane==='presenter'){
     if(!projectorParty.has(method)||!codeRe.test(args.p_code??''))return off();
     let ticket;
     try{ticket=await projectorCredential({code:args.p_code});}catch{return fail(401);}
     try{
      const r=await request('/rest/v1/rpc/'+method,args,{headers:{'x-qwiz-projector-ticket':ticket.ticket},signal});
      if(!r.ok)return fail(r.status);
      return ok(displayCuratedPortrait(method,await r.json()));
     }catch{return fail();}
    }
    if(!(LOCAL_DURABLE_PARTY?ownerParty.has(method)||playerParty.has(method):ownerOnly.has(method)))return off();
    let result=await read(lane);
    if(result.error)return result;
    let auth=result.data;
    if(!auth)return method==='org_quiz_is_admin_check'?ok(false):fail(401);
    if(auth.role==='player'){
     if(method==='org_quiz_is_admin_check')return ok(false);
     if(!playerParty.has(method))return off();
     if(method==='qwiz_student_identity')return args.p_action==='me'?ok(null):off();
     if(['org_next_join','qwiz_join_team'].includes(method)&&auth.code!==args.p_code){
       // A conscious original Join in another room gets one fresh scoped
       // claim; automatic restore/read never mints a different identity.
       if(codeInput()!==args.p_code||nameInput()!==args.p_name)return fail(403);
       result=await admitGuest(lane,args.p_code,args.p_name);
       if(result.error)return result;
       auth=result.data;
     }
    }else{
     if(!(LOCAL_DURABLE_PARTY?ownerParty:ownerOnly).has(method))return off();
     if(method==='qwiz_host_slide_deck'){
       const row=privateSlides.get(args.p_code);
       if(row?.user===auth.session.user.id)return ok(row.deck);
       if(typeof CLASSROOM_REPEAT!=='undefined'&&CLASSROOM_REPEAT)return ok({slides:[]});
       return ok(moderatorDeck(args.p_code));
     }
    }
    try{
     const headers={authorization:'Bearer '+auth.session.access_token};
     if(LOCAL_DURABLE_PARTY)headers['x-qwiz-preview-role']=auth.role;
     const geoState=geography(method,args,auth,headers);
     if(geoState===false)return fail(428);
     const r=await request('/rest/v1/rpc/'+method,args,{headers,signal});
     if(!r.ok){if(geoState&&[409,428].includes(r.status)){geoState.tag=geoState.operation=null;}return fail(r.status);}
     if(geoState&&geo===geoState){
       const tag=r.headers.get('etag');geoState.tag=typeof tag==='string'&&tag.startsWith('"qg:'+geoState.room+':')?tag:null;geoState.operation=null;
     }
     const v=displayCuratedPortrait(method,await r.json());
     if(auth.role==='host'&&['qwiz_prepare_room','qwiz_prepare_room_mode'].includes(method)&&v?._pilot_editor_deck){
       const deck=v._pilot_editor_deck;
       if(Array.isArray(deck.timeline)&&Array.isArray(deck.questions))prepared=deck;
       delete v._pilot_editor_deck;
     }
     if(auth.role==='host'&&method==='qwiz_party_state_read'&&v?.host===true&&v.code===args.p_code){
       const deck=v._native_teacher_slides;delete v._native_teacher_slides;
       if(Array.isArray(deck?.slides)&&deck.slides.length===3&&codeRe.test(v.code)){
         const rev=String(v.control_revision??'');const prior=privateSlides.get(v.code);
         if(!prior||prior.user!==auth.session.user.id||!/^\d+$/.test(rev)||!/^\d+$/.test(prior.rev)||BigInt(rev)>=BigInt(prior.rev)){
           privateSlides.delete(v.code);privateSlides.set(v.code,{user:auth.session.user.id,rev,deck});
           if(privateSlides.size>2)privateSlides.delete(privateSlides.keys().next().value);
         }
       }else{privateSlides.delete(v.code);}
       hostState=v;
     }
     return ok(v);
    }catch{return fail();}
   })();
   return Object.freeze({then:(resolve,reject)=>start().then(resolve,reject),abortSignal:signal=>start(signal)});
 }
 const channel=()=>{throw Error('preview_legacy_transport_disabled');};
 const noSession=async()=>ok({session:null});
 const deniedRpc=()=>off();
 const make=lane=>Object.freeze({rpc:(method,args)=>rpc(lane,method,args),
   auth:Object.freeze({
     getSession:lane==='presenter'?noSession:()=>getSession(lane),
     signInWithPassword:lane==='entry'?signInWithPassword:off,
     signOut:lane==='host'||lane==='entry'?signOut:off,
     signInAnonymously:LOCAL_DURABLE_PARTY&&entry?async()=>{
       const result=await admitGuest(lane);
       return result.error?result:ok({session:result.data.session,user:result.data.session.user});
     }:off
   }),channel,removeChannel:async()=>{}});
 const isolatedOff=Object.freeze({rpc:deniedRpc,auth:Object.freeze({getSession:noSession,
   signInAnonymously:off,signInWithPassword:off,signOut:off}),channel,removeChannel:async()=>{}});
 const isolated=entry&&LOCAL_DURABLE_PARTY?make('player'):isolatedOff;
 const primary=make(entry?'entry':presenter?'presenter':'host');
 Object.defineProperty(root,'supabase',{value:Object.freeze({
   createClient(_unusedUrl,_unusedKey,options){return options?.auth?.storageKey?isolated:primary;}
 })});
 if(LOCAL_DURABLE_PARTY)Object.defineProperty(root,'QwizRustRealtime',{value:Object.freeze({
   enabled:true,nativeRpc:true,endpoint:'/stand/room-events/ws',...(presenter?{projectorCredential}:{})
 })});
})(globalThis);
