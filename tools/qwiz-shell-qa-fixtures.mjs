import {cpSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
const target=process.argv[2];
if(!target)throw Error('Pass a scratch directory for test packages');
for(const role of ['legacy','candidate']){
 const site=path.join(target,role),next=path.join(site,'next');
 mkdirSync(next,{recursive:true});
 for(const file of readdirSync('next')){
  if(/\.(?:html|css|js|svg|json|webmanifest)$/.test(file))cpSync(path.join('next',file),path.join(next,file));
 }
 cpSync('favicon.svg',path.join(site,'favicon.svg'));
 for(const staticDir of ['assets','vendor'])cpSync(path.join('next',staticDir),path.join(next,staticDir),{recursive:true});
 if(role==='legacy')continue;
 const release=createHash('sha256').update('qwiz-qa-package').digest('hex');
 for(const name of ['index','workspace','presenter','profile']){
  const file=path.join(next,name+'.html');
  const before=readFileSync(file,'utf8');
  if(!before.includes('<!-- qwiz-release -->'))throw Error('Missing release placeholder: '+name);
  writeFileSync(file,before.replace('<!-- qwiz-release -->','<meta name="qwiz-release" content="'+release+'">'));
 }
 writeFileSync(path.join(next,'release.json'),JSON.stringify({version:release})+'\n');
 const worker=spawnSync(process.execPath,['tools/pack-qwiz-shell.mjs',site,release],{stdio:'inherit'});
 if(worker.status!==0)throw Error('Could not build shell fixture');
}
