import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
import {editorUpgrades} from './cinema-source-install.mjs';
import {mixedReaderBody} from './mixed-source-upgrade.mjs';
import {librarySpecs} from './library-source.mjs';import {verifiedOwner} from './library-source-install.mjs';
export const slotDigest=k=>"encode(sha256(convert_to(jsonb_build_array("+['kind','prompt','options','solution','explanation','difficulty','tags'].map(x=>k+'.'+x).join(',')+")::text,'UTF8')),'hex')";
export async function renderLibraryReader(owner){
 const guard=verifiedOwner(owner);
 const raw=(await readFile(new URL('../src/geo_http_stand/catalog-media-source.json',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 if(createHash('sha256').update(raw).digest('hex')!=='0f518f08cf8e754547b3cab151d664bfc3177810973e1f0d0b749651f886a913')throw Error('unknown original catalog');
 const refs=Object.entries(JSON.parse(raw));const map={};for(const [key,r] of refs)map[r[6]]=[r[0],key,r[7]];
 if(refs.length!==1290||Object.keys(map).length!==1290)throw Error('incomplete stock dictionary');
 function extend(name,from){let b=mixedReaderBody(name,from);if(name!=='studio_source')return b;
 const swap=(x,y)=>{if(b.split(x).length!==2)throw Error('unknown mixed-source reader');b=b.replace(x,()=>y);};
 swap('movies jsonb; ft uuid[];', 'movies jsonb; library jsonb; stockn int; unique_refs int; ft uuid[];');
 const targets=librarySpecs.map(s=>"'"+s[1]+"'").join(',');
 // The bounded pool limits even a crowded/custom teacher-owned topic before aggregation.
 // Use the canonical lookup only if such a topic appears in this saved build.
 swap(' WITH general AS MATERIALIZED(SELECT k.* FROM public.qwiz_bank k WHERE k.owner_id=sub',
 [
 " WITH targets AS MATERIALIZED(SELECT DISTINCT (c->>'topic_id')::uuid id,c->>'topic_name' title FROM jsonb_array_elements(cards) c WHERE c->>'type'='round' AND c->>'topic_name' IN ("+targets+")),",
 " stock AS MATERIALIZED(SELECT k AS item,t.title,"+slotDigest('k')+" dig FROM targets t JOIN public.qwiz_bank k ON k.topic_id=t.id AND k.owner_id=sub LIMIT 1691),",
 " marked AS MATERIALIZED(SELECT s.*,m.ref,s.title=m.ref->>0 AS verified FROM stock s CROSS JOIN LATERAL(SELECT $stock_refs$"+JSON.stringify(map)+"$stock_refs$::jsonb->s.dig AS ref)m),",
 " general AS MATERIALIZED(SELECT k.* FROM public.qwiz_bank k WHERE NOT EXISTS(SELECT FROM targets tx WHERE tx.id=k.topic_id) AND k.owner_id=sub"
 ].join('\n'));
 swap(')) LIMIT 401),', ')) UNION ALL SELECT (s.item).* FROM marked s WHERE s.verified IS NOT TRUE LIMIT 401),');
 swap('FROM approved r) INTO bank,movies;',[
 "FROM approved r),",
 " (SELECT jsonb_agg(jsonb_build_object('id',(m.item).id,'topic_id',(m.item).topic_id,'kind',(m.item).kind,'catalog_media_ref',m.ref->>1,'catalog_digest',m.dig,'task_key',m.ref->>2) ORDER BY (m.item).id) FROM marked m WHERE m.verified),",
 " (SELECT count(*) FROM stock),(SELECT count(DISTINCT m.dig) FROM marked m WHERE m.verified) INTO bank,movies,library,stockn,unique_refs;"
 ].join('\n'));
 swap(" bank:=coalesce(bank,'[]'::jsonb)||coalesce(movies,'[]'::jsonb);",
 " IF stockn>1690 OR jsonb_array_length(library)>1290 OR jsonb_array_length(library)<>unique_refs OR pg_column_size(library)>524288 THEN RETURN '{\"error\":\"unsupported\"}'; END IF;\n bank:=coalesce(bank,'[]'::jsonb)||coalesce(movies,'[]'::jsonb)||coalesce(library,'[]'::jsonb);");
 return b;}
 extend.predecessor=mixedReaderBody;
 return [guard,await editorUpgrades(true,extend,'studio_source'),'COMMIT;',''].join('\n');
}
