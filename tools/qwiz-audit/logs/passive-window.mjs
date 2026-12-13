function isoUTC(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))throw new Error('UTC ISO timestamps required');
 const d=new Date(value);if(!Number.isFinite(+d)||d.toISOString().slice(0,19)!==value.slice(0,19))throw new Error('Invalid timestamp');
 return d.toISOString();
}
export function logWindow(start,end){
 start=isoUTC(start);end=isoUTC(end);
 const diff=Date.parse(end)-Date.parse(start);
 if(diff<=0||diff>864e5)throw new Error('Duration must be within 24 hours');
 return {iso_timestamp_start:start,iso_timestamp_end:end};
}
