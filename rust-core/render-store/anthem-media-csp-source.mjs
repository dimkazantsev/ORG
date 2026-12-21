
// Offline, byte-pinned policy input. Does not read credentials or fetch media.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const digest='760dd0d2b1aeaab46048c21f3dced1664fd1e2666fab99ad4a90bf46171d8d81';
const rawAlbum='https://raw.githubusercontent.com/open-assets-hub/national-anthems/eac7550d2cac432ee875aa442dc68895eaa2b4ee/anthems/';
const exactHosts=new Set(['upload.wikimedia.org','www.primeminister.am','www.parlament.ba','web.archive.org','www.culture.gov.sk']);

export async function anthemMediaPolicy(){
 const original=(await readFile(new URL('../../next/anthem-catalog.json',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 if(createHash('sha256').update(original).digest('hex')!==digest)throw Error('unknown original anthem policy corpus');
 const {cards}=JSON.parse(original),urls=new Set(),tokens=new Set();
 const counts={album:0,perRecording:0,exact:0};
 for(const card of cards){
   const media=card.media,u=new URL(media);
   if(u.protocol!=='https:'||u.href!==media||u.search||u.hash||u.port||u.username||u.password||/[\u0000-\u0020\u007f;,?#]/.test(media)||urls.has(media))
     throw Error('unapproved anthem URL');
   urls.add(media);
   if(media.startsWith(rawAlbum)){
     if(!/^[a-z]{2}\/anthem\.mp3$/.test(media.slice(rawAlbum.length)))throw Error('unknown recording path in immutable album');
     tokens.add(rawAlbum);counts.album++;continue;
   }
   if(!exactHosts.has(u.hostname))throw Error('unknown original recording source');
   // The prefix names one Wikimedia recording's transcoding directory, never
   // the entire repository or even a hash bucket. Only its original file is
   // emitted by the Rust catalog; the prefix avoids repeating the same name.
   const m=/^(\/wikipedia\/commons\/transcoded\/[0-9a-f]\/[0-9a-f]{2}\/([^/]+)\/)([^/]+)$/.exec(u.pathname);
   if(u.hostname==='upload.wikimedia.org'&&m&&m[3]===m[2]+'.mp3'){
     tokens.add(u.origin+m[1]);counts.perRecording++;
   }else{tokens.add(media);counts.exact++;}
 }
 const list=[...tokens].sort();
 if(urls.size!==190||list.length!==77||counts.album!==114||counts.perRecording!==61||counts.exact!==15||Buffer.byteLength(list.join(' '))!==8320)
   throw Error('unexpected anthem policy size');
 return {urls:[...urls].sort(),tokens:list,counts};
}
