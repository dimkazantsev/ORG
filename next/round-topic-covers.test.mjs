import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';
const source=readFileSync(new URL('./stage.js',import.meta.url),'utf8');
const start=source.indexOf(' const topicArt='),end=source.indexOf(' const uiPaths=',start);
const ctx=vm.createContext({roundIconSvg:key=>key,esc:s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))});
vm.runInContext(source.slice(start,end)+';globalThis.cover=roundTopicCover;globalThis.presentation=roundPresentation;',ctx);
const names=['Флаги мира','География России','Гимны государств — членов ООН','Достопримечательности России','Картины русских художников','Кино и мультфильмы','Лица и портреты','Политическое устройство России','Русские композиторы и музыканты','Русские писатели и поэты'];
test('Every catalog topic has unique artwork',()=>{const keys=names.map(n=>ctx.cover(n).match(/data-topic-cover="([^"]+)"/)[1]);assert.equal(new Set(keys).size,names.length);assert.ok(!keys.includes('custom'));});
test('Future topics get deterministic escaped covers and actual title',()=>{const n='Новая тема — научные открытия';const a=ctx.presentation({activity:{title:'Раунд вопросов',topic_name:n}});assert.equal(a.title,n);assert.match(a.art,/data-topic-cover="custom"/);assert.equal(a.art,ctx.cover(n));assert.notEqual(ctx.cover('Астрономия'),ctx.cover('Биология'));assert.ok(!ctx.cover('<script>alert(1)</script>').includes('<script>'));});
test('Legacy snapshots prefer question topic, not generic round label',()=>{assert.equal(ctx.presentation({activity:{title:'Раунд вопросов'},question:{topic:'Кино и мультфильмы'}}).title,'Кино и мультфильмы');});

test('Legacy arcade keeps its canonical title and artwork',()=>{const a=ctx.presentation({activity:{title:'Блиц-консенсус',settings:{queued_settings:{arcade_mode:'blitz'}}}});assert.equal(a.title,'Русская рулетка');assert.equal(a.art,'arcade_roulette');});

test('Topic icons share a clean square grid, no nested tiles or decorative elements',()=>{for(const n of [...names,'Новая тема']){const svg=ctx.cover(n);assert.match(svg,/viewBox="0 0 48 48"/);assert.match(svg,/class="topic-glyph"/);assert.match(svg,/aria-hidden="true" focusable="false"/);assert.ok(!/<defs|<filter|<animate|<image|<foreignObject|transform=/.test(svg));}assert.match(ctx.cover('Гимны государств — членов ООН'),/data-topic-cover="anthems"/);assert.match(ctx.cover('constructor'),/data-topic-cover="custom"/);});

test('All catalog topics, including custom ones, use the new shared badge artwork',()=>{
 for(const name of [...names,'Астрономия']){
  const art=ctx.cover(name);
  assert.match(art,/data-topic-art="twist"/);
  assert.doesNotMatch(art,/#BDA3F1|#8050CF|<rect x="5" y="5"/);
 }
 assert.match(ctx.cover('Кино и мультфильмы'),/class="topic-ticket"/);
});
