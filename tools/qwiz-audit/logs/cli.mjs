import {readFileSync} from 'node:fs';
import {probes,summarize} from './split-probe.mjs';
function read(path){
 return path==='-'?undefined:JSON.parse(readFileSync(path,'utf8'));
}
try{
 const [mode,first,second,...extra]=process.argv.slice(2);
 if(!first||!second||extra.length||!['queries','summarize'].includes(mode))throw new Error('Usage: cli.mjs queries START END | summarize ROUTES_JSON COVERAGE_JSON (use - if unavailable)');
 const result=mode==='queries'?probes(first,second):summarize(read(first),read(second));
 console.log(JSON.stringify(result,null,2));
}catch(error){
 console.error(error.message);
 process.exitCode=2;
}
