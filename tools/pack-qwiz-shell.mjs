import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
const [root,release]=process.argv.slice(2);
if(!root||!/^[a-f0-9]{64}$/.test(release||''))throw Error('Usage: pack-qwiz-shell <site directory> <release>');
const workerFile=path.resolve(root,'next/sw.js');
const source=readFileSync(workerFile,'utf8');
const list=source.match(/const SHELL=\[(.*?)\];/);
if(!list)throw Error('SW shell list is missing');
const entries=[...list[1].matchAll(/'([^']+)'/g)].map((m)=>m[1]);
if(entries.length!==new Set(entries).size||!entries.includes('./index.html')||entries.length<10)throw Error('Unexpected shell list');
const site=path.resolve(root)+path.sep;
const hashes={};
for(const entry of entries){
 let target=path.resolve(root,'next',entry);
 if(!target.startsWith(site))throw Error('Shell file is outside the release');
 if(statSync(target).isDirectory())target=path.join(target,'index.html');
 const bytes=readFileSync(target);
 if(!bytes.length)throw Error('Empty file: '+entry);
 hashes[entry]=createHash('sha256').update(bytes).digest('hex');
}
const marker='const PACKAGED_SHELL=null;';
if(source.split(marker).length!==2)throw Error('Exactly one shell manifest placeholder is required');
writeFileSync(workerFile,source.replace(marker,()=>('const PACKAGED_SHELL='+JSON.stringify({release,hashes})+';')));
console.log('Verified shell manifest for '+entries.length+' public resources');
