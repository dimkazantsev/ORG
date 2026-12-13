import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('./profile.html',import.meta.url),'utf8');
const js=readFileSync(new URL('./profile.js',import.meta.url),'utf8');
const early=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const token='a'.repeat(48);
const base='https://example.test/next/profile.html';
function load(suffix,{cached=false,failHistory=false}={}){
 const location={href:base+suffix};
 const state={a:1};
 const db={rpc:async()=>({data:{registered:false}})};
 const items=new Map();
 const env={URL,URLSearchParams,location,
 history:{state,replaceState(current,_,href){assert.equal(current,state);if(failHistory)throw Error('disabled');location.href=href;}},
 window:{addEventListener(){}},
 document:{getElementById(id){if(!items.has(id))items.set(id,{textContent:'',classList:{toggle(){}},replaceChildren(){}});return items.get(id);}},
 QRCode:function(_,options){env.qr=options.text;},setInterval:()=>1,clearInterval(){}};
 env.QRCode.CorrectLevel={M:0};
 if(!cached)runInNewContext(early,env);
 const api=runInNewContext(js+'\n({s,claimPair,makePair});',env);
 api.s.db=db;
 return {api,env,db,location};
}
test('new fragment is erased before third-party resources and unrelated URL parts stay',()=>{
 assert.ok(html.indexOf('name="referrer"')<html.indexOf('<link'));
 assert.ok(html.indexOf(early)<html.indexOf('cdn.jsdelivr'));
 const x=load('?view=stats#pair='+token+'&anchor=one');
 assert.equal(x.api.s.pairToken,token);assert.equal(x.location.href,base+'?view=stats#anchor=one');
});
test('existing QR and a mixed-version cached shell stay compatible',()=>{
 for(const cached of [false,true])for(const q of ['?pair=','#pair=']){
  const x=load(q+token,{cached});assert.equal(x.api.s.pairToken,token);assert.equal(x.location.href,base);
 }
 const anchor=load('#results');assert.equal(anchor.location.href,base+'#results');
});
test('invalid or ambiguous tokens are removed without a claim',async()=>{
 for(const suffix of ['?pair=bad','#pair='+token+'&pair='+token,'?pair='+token+'#pair='+token]){
  const x=load(suffix);x.db.rpc=()=>{throw Error('must not call')};assert.equal(x.location.href,base);
  assert.equal(x.api.s.pairToken,null);await x.api.claimPair();
 }
 assert.equal(load('#pair='+token,{failHistory:true}).api.s.pairToken,null);
});
test('generated QR has no token in the HTTP query',async()=>{
 const x=load('');x.db.rpc=async name=>{assert.equal(name,'qwiz_student_identity');return {data:{ok:true,token}}};
 await x.api.makePair();
 const u=new URL(x.env.qr);assert.equal(u.search,'');assert.equal(u.hash,'#pair='+token);
});
test('claim still uses original RPC once and does not send duplicate clicks',async()=>{
 const x=load('#pair='+token);let finish,count=0;
 x.db.rpc=async(name,{p_action,p_data})=>{
  assert.equal(name,'qwiz_student_identity');
  if(p_action==='me')return {data:{registered:false}};
  assert.equal(p_action,'pair_claim');assert.equal(p_data.token,token);
  assert.equal(x.location.href,base);count++;
  return new Promise(r=>{finish=r});
 };
 const pending=x.api.claimPair();await x.api.claimPair();
 finish({data:{ok:true}});await pending;
 await x.api.claimPair();assert.equal(count,1);assert.equal(x.api.s.pairToken,null);
});
