
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const src=readFileSync(new URL('./workspace.js',import.meta.url),'utf8');
const slice=(start,stop)=>src.slice(src.indexOf(start),src.indexOf(stop));
const defer=()=>{let done;const promise=new Promise(r=>{done=r});return {promise,done};};
function setup(studio){
 const fields=new Map(), rendered=[], cleared=[];
 const $=id=>{if(!fields.has(id))fields.set(id,{value:'',textContent:'',disabled:false});return fields.get(id);};
 const state={db:{},buildsReady:true,activePage:'bank',bankLoaded:false,bankOffset:0,bankPageSize:25,bankRequest:0};
 const vm=runInNewContext(slice('async function overview(', 'function updateSelectors')+slice('async function loadQuestions(', 'let previewWindow=')+'\n;({loadQuestions,overview,scheduleBankSearch:typeof scheduleBankSearch==="function"?scheduleBankSearch:null})',{
   $,state,studio,window:{},updateSelectors(){},configureBankModes(){},renderBuilds(){},updateBankHeading(){},renderTopics(){},msg(){},fmt:String,isGeoTopic:()=>false,isFlagTopic:()=>false,
   renderQuestions(){rendered.push(state.questions[0]?.id)},savePosition(){},clearTimeout:id=>cleared.push(id),setTimeout:fn=>({fn})
 });
 return {...vm,state,$,rendered,cleared};
}
test('browsing rooms or restoring filters does not fetch the default library page',async()=>{
 const calls=[];
 const f=setup(async action=>{calls.push(action);return {items:[]};});
 await f.overview({loadBank:false});assert.deepEqual(calls,['overview']);
 f.state.activePage='rooms';await f.overview();assert.deepEqual(calls,['overview','overview']);
});
test('typing invalidates an earlier response before the debounce completes',async()=>{
 const before=defer(),after=defer();let calls=0;
 const f=setup(()=>++calls===1?before.promise:after.promise);
 const old=f.loadQuestions();f.$('bankSearch').value='new';assert.ok(f.scheduleBankSearch);f.scheduleBankSearch();
 before.done({items:[{id:'old'}],total:1});await old;
 assert.deepEqual(f.rendered,[]);
 assert.equal(f.$('bankNext').disabled,true);
 const timer=f.state.bankTimer;const latest=f.loadQuestions();assert.ok(f.cleared.includes(timer));
 after.done({items:[{id:'new'}],total:1});await latest;
 assert.deepEqual(f.rendered,['new']);
 assert.equal(calls,2);
});
