// Synthetic deterministic topology, never a claim about actual geographic borders.
export function publicGeoFixture(){
 const arcs=Array.from({length:89},(_,i)=>[[(i%15)*150,Math.floor(i/15)*150],[100,0],[0,100],[-100,0]]);
 const geometries=Array.from({length:89},(_,i)=>({type:'Polygon',arcs:[[i]],properties:{id:'region-'+i,name_full:'Region '+i,clon:50+i*.3,clat:60}}));
 // Deliberately cross the 2047-pair boundary twice; negative arc IDs,
 // shared joints, holes and a multipolygon exercise the unchanged SVG logic.
 arcs.push([[0,0],...Array.from({length:5000},(_,i)=>[i%7-3,i%5-2])]);
 arcs.push([[0,0],[3,5],[7,-5],[-10,0]]);
 geometries[0].arcs=[[0,~89],[90]];
 geometries[1].type='MultiPolygon';geometries[1].arcs=[[[~1]],[[89,~90]]];
 return {type:'Topology',transform:{scale:[.02,.02],translate:[45,50]},objects:{ru89:{type:'GeometryCollection',geometries}},arcs};
}
