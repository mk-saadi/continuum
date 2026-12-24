import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareFlow} from '../src/lib/charts/flowModel.mjs';
import {createChartScene,pathOf} from '../src/lib/charts/chartScene.mjs';
import {headPath} from '../src/lib/charts/vendor/openGhostFlow.mjs';
const scene=(input,options)=>createChartScene(prepareFlow(input),options);
const finite=result=>{assert.ok(result.width>0&&result.height>0);for(const item of result.items)for(const v of Object.values(item.props)){if(typeof v==='number')assert.ok(Number.isFinite(v),item.key);if(Array.isArray(v))assert.ok(v.every(Number.isFinite),item.key);}};
test('saved step/parallel flows retain their automatic split and merge semantics',()=>{
 const s=scene({steps:[{title:'Start'},{parallel:[{title:'A'},{title:'B'},{title:'C'}]},{title:'Ship'}]});
 assert.equal(s.items.filter(i=>i.type==='node').length,5);
 assert.equal(s.items.filter(i=>i.type==='edge').length,6);
 finite(s);
});
test('arbitrary explicit connections include back edges, skipped ranks, and labels',()=>{
 const s=scene({nodes:[{id:'a',title:'Start'},{id:'b',title:'Ready?',shape:'diamond'},{id:'c',title:'Retry'}],edges:[{from:'a',to:'b'},{from:'b',to:'c',label:'No'},{from:'c',to:'a',label:'Retry'}]});
 const edges=s.items.filter(i=>i.type==='edge');
 assert.equal(edges.length,3);
 assert.ok(s.items.some(i=>i.fixed.cls==='dg-edge-label'&&i.fixed.lines.includes('Retry')));
 for(const edge of edges){assert.match(pathOf(edge.props.pts),/^M.*C/);assert.doesNotMatch(headPath('arrow',edge.props.pts,false),/NaN|Infinity/);}
 finite(s);
});
test('groups, nested groups and all supported node shapes produce valid geometry',()=>{
 const shapes=['rect','round','stadium','circle','diamond','hexagon','cylinder','subroutine','lean','flag'];
 const input={direction:'LR',groups:[{id:'g',title:'Intake'},{id:'inner',title:'Nested',parent:'g'}],nodes:shapes.map((shape,i)=>({id:`n${i}`,title:`Node ${i}`,body:'A useful description',shape,group:i<3?'inner':i<6?'g':undefined})),edges:shapes.slice(1).map((_,i)=>({from:`n${i}`,to:`n${i+1}`}))};
 for(const width of [280,640,1100]){const s=scene(input,{width});assert.equal(s.items.filter(i=>i.type==='cluster').length,2);finite(s);}
});
test('empty edges remain empty; layouts do not mutate saved input data',()=>{
 const input={steps:[{id:'a',title:'A'},{id:'b',title:'B'}],edges:[]},before=JSON.stringify(input);
 const chart=prepareFlow(input),normalized=JSON.stringify(chart);
 for(const width of [300,900,400])assert.equal(createChartScene(chart,{width}).items.filter(i=>i.type==='edge').length,0);
 assert.equal(JSON.stringify(input),before);assert.equal(JSON.stringify(chart),normalized);
});
test('larger flows are not silently truncated at eight rows',()=>{
 const s=scene({steps:Array.from({length:20},(_,i)=>({title:`Step ${i}`}))});
 assert.equal(s.items.filter(i=>i.type==='node').length,20);finite(s);
});
test('invalid ids, references, group cycles, shapes and excessive data are rejected',()=>{
 assert.throws(()=>prepareFlow({nodes:[{id:'a',title:'A'},{id:'a',title:'B'}]}),/unique/);
 assert.throws(()=>prepareFlow({nodes:[{id:'a',title:'A'}],edges:[{from:'a',to:'missing'}]}),/existing/);
 assert.throws(()=>prepareFlow({nodes:[{id:'a',title:'A'}],groups:[{id:'g',parent:'h'},{id:'h',parent:'g'}]}),/hierarchy/);
 assert.throws(()=>prepareFlow({nodes:[{title:'A',shape:'html'}]}),/shape/);
 assert.throws(()=>prepareFlow({nodes:[{id:'a',title:'A'}],edges:[{from:'a',to:'a'}]}),/Self-links/);
 assert.throws(()=>prepareFlow({nodes:Array.from({length:65},()=>({title:'A'}))}),/64/);
});
