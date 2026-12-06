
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
   $,state,studio,window:{},updateSelectors(){},configureBankModes(){},renderBuilds(){},updateBankHeading(){},renderTopics(){},msg(){},fmt:String,isGeoTopic:()=>false,isFlagTopic:()=>false,isCinemaTopic:()=>false,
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

test('preview keeps its displayed filters, reuses pages, and edits the actual question',async()=>{
 const fields={bankSearch:{value:'wrong'},bankTopic:{value:'other'},bankSort:{value:'newest'},bankMode:{value:'country'}};
 const sent=[], edited=[], calls=[];
 const state={questions:[{id:'q25'}],bankOffset:24,bankPageSize:1,questionTotal:30,
  bankView:{offset:24,limit:1,geo:false,args:{search:'saved',topic_id:'original',limit:1,offset:24}}};
 const popup={closed:false,focus(){},postMessage(packet){sent.push(packet);}};
 let handler;
 const {previewQuestion}=runInNewContext(slice('let previewWindow=', 'function renderQuestions')+'\n;({previewQuestion})',{
   state,location:{origin:'https://example.org',href:'https://example.org/next/workspace.html'},URL,$:id=>fields[id],
   isGeoTopic:()=>false,isFlagTopic:()=>true,window:{open:()=>popup,addEventListener(type,fn){handler=fn}},
   studio:async(action,args)=>{calls.push(args);return{items:[{id:'q'+(args.offset+1)}]};},
   editQuestion:(id,question)=>edited.push([id,question?.id]),msg(){},
 });
 const send=(type,step)=>handler({origin:'https://example.org',source:popup,data:{type,step}});
 previewQuestion('q25');
 await send('qwiz-preview-step',1);
 await send('qwiz-preview-edit');
 await send('qwiz-preview-step',-1);
 await send('qwiz-preview-step',1);
 assert.deepEqual(calls.map(x=>[x.search,x.topic_id,x.offset]),[['saved','original',25]]);
 assert.deepEqual(sent.map(x=>x.question.id),['q26','q25','q26']);
 assert.deepEqual(edited,[['q26','q26']]);
});
