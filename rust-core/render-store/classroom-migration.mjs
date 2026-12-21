// Offline packaging: one transaction under classroom-policy.sql's isolated idle database guard.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
const pinned=[
 ['roulette','fb9826d4b61e5048b0adaf0410b782267175bb935036c92718100a1a459da7e1'],
 ['tug','15580b23f39277b7d5db94ec524ffd45a50b7296796eba05a9ffc29e88bfc8d8'],
];
export async function renderClassroomMigration(){
 const text=async path=>(await readFile(new URL(path,import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const policy=await text('./classroom-policy.sql');
 const boundary='CREATE TABLE qwiz_release.classroom_group (';
 if(policy.split(boundary).length!==2)throw Error('unexpected release policy');
 const bodies=[];
 for(const [name,digest] of pinned){
  const src=await text('../tests/fixtures/public_'+name+'_storage.sql');
  if(createHash('sha256').update(src).digest('hex')!==digest)throw Error('unapproved fixture revision');
  const begin=src.indexOf('DO $$ BEGIN'),end=src.indexOf('END $$;',begin);
  if(begin<0||end<0||!src.trimEnd().endsWith('COMMIT;'))throw Error('unexpected transaction boundaries');
  const body=src.slice(end+'END $$;'.length,src.lastIndexOf('COMMIT;')).trim();
  if(/^(?:BEGIN|COMMIT);$/m.test(body))throw Error('unexpected nested transaction');
  bodies.push(body);
 }
 return policy.replace(boundary,()=>bodies.join('\n')+'\n'+boundary);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [out,...extra]=process.argv.slice(2);
 if(extra.length||!out||!isAbsolute(out))throw Error('one absolute fresh output path required');
 await writeFile(out,await renderClassroomMigration(),{flag:'wx',mode:0o600});
}

