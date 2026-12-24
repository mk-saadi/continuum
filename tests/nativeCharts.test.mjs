import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepareChart } from '../src/lib/charts/chartModel.mjs';
import { createChartScene } from '../src/lib/charts/chartScene.mjs';
const input = (type, extra={}) => ({ type, xAxisKey:'x', series:[{key:'a',label:'Alpha'},{key:'b',label:'Beta',color:'#ff3300'}], data:[{x:1,a:2,b:4},{x:2,a:4,b:1},{x:3,a:3,b:2}], ...extra });
const scene = (type, extra, options) => createChartScene(prepareChart(input(type,extra)),options);
function finiteGeometry(result) {
  for (const item of result.items) for (const [key,value] of Object.entries(item.props)) {
    if (typeof value==='number') assert.ok(Number.isFinite(value), `${item.key}.${key}`);
    if (Array.isArray(value)) assert.ok(value.every(Number.isFinite), `${item.key}.${key}`);
  }
}
test('all current types plus Gantt and Sankey produce bounded, finite scenes', () => {
  for(const type of ['bar','line','area','pie','scatter','radar']) for (const width of [280,640,1100]) finiteGeometry(scene(type,{}, {width}));
  finiteGeometry(scene('candlestick',{data:[{x:'2026-01-01',open:2,high:4,low:1,close:3},{x:'2026-01-02',open:3,high:5,low:2,close:4}]}));
  finiteGeometry(scene('gantt',{data:[{name:'Build',start:'2026-01-01',end:'2026-01-04',section:'Assembly'}]}));
  finiteGeometry(scene('sankey',{links:[{from:'Revenue',to:'Costs',value:60},{from:'Revenue',to:'Profit',value:40}]}));
});
test('line gaps are not connected or treated as measured zeroes', () => {
  const result=scene('line',{series:[{key:'a'}],data:[{x:'A',a:3},{x:'B',a:null},{x:'C',a:5}]});
  assert.equal(result.items.filter(i=>i.type==='edge').length,2);
  assert.equal(result.items.find(i=>i.key==='p:0:1'),undefined);
  assert.equal(result.probe.tip(1).rows[0].value,'—');
  finiteGeometry(result);
  assert.equal(scene('line',{data:[{x:'A',a:null,b:null}]}).empty,true);
});
test('stacked bars accumulate both signs and match the sum rather than grouping', () => {
  const result=scene('bar',{stacked:true,series:[{key:'a'},{key:'b'},{key:'c'},{key:'d'}],data:[{x:'A',a:6,b:4,c:-3,d:-2}]});
  const bars=result.items.filter(i=>i.type==='bar');
  assert.equal(new Set(bars.map(b=>b.props.x)).size,1);
  assert.equal(bars[1].props.base,bars[0].props.top);
  assert.equal(bars[3].props.base,bars[2].props.top);
  assert.ok(bars[0].props.top<bars[0].props.base);
  assert.ok(bars[2].props.top>bars[2].props.base);
  finiteGeometry(result);
});
test('scatter supports series and per-point colours and preserves colours after hiding', () => {
  const chart=prepareChart(input('scatter',{data:[{x:1,a:2,b:3,color:'#00ff00'},{x:2,a:4,b:8,colors:{b:'#ff00ff'}}]}));
  assert.equal(chart.series[1].color,'#ff3300');
  const result=createChartScene(chart,{hidden:new Set(['a'])});
  const dots=result.items.filter(i=>i.type==='dot');
  assert.deepEqual(dots.map(i=>i.fixed.tone),['s2','s2']);
  assert.deepEqual(dots.map(i=>i.fixed.color),['#00ff00','#ff00ff']);
});
test('pie retains every category and survives zero values or every slice hidden', () => {
  const chart=prepareChart(input('pie',{series:[{key:'a'}],data:Array.from({length:10},(_,i)=>({x:`Category ${i}`,a:i}))}));
  const result=createChartScene(chart);
  assert.equal(result.items.filter(i=>i.type==='legend').length,10);
  const hidden=createChartScene(chart,{hidden:new Set(chart.rows.map((_,i)=>String(i)))});
  finiteGeometry(hidden);
  assert.equal(hidden.items.find(i=>i.key==='c:v').fixed.lines[0],'—');
});
test('log scale is explicit; categorical monitoring samples remain evenly spaced', () => {
  const result=scene('line',{series:[{key:'a'}],data:[{x:'A',a:1},{x:'B',a:100000}]});
  assert.ok(!result.items.some(i=>i.key==='yt' && i.fixed.lines.join('').includes('log')));
  const chart={type:'area',xAxisKey:'time',rows:[{time:0,speed:2},{time:1,speed:5},{time:100000,speed:4}],series:[{key:'speed',label:'Speed',color:'#ff0000'}]};
  const compact=createChartScene(chart,{width:300,height:84,compact:true});
  assert.equal(compact.height,84);
  assert.equal(compact.probe.xs[1]-compact.probe.xs[0],compact.probe.xs[2]-compact.probe.xs[1]);
  assert.equal(compact.probe.tip(2).rowIndex,2);
});
test('rejects unsupported data, active colour content, cycles, invalid candles, and dates', () => {
  assert.throws(()=>prepareChart(input('candlestick',{data:[{x:'a',open:4,high:3,low:0,close:1},{x:'b',open:1,high:2,low:0,close:1}]})),/low ≤/);
  assert.throws(()=>prepareChart(input('sankey',{links:[{from:'a',to:'b',value:1},{from:'b',to:'a',value:1}]})),/cycles/);
  assert.throws(()=>prepareChart(input('gantt',{data:[{name:'a',start:'bad',end:'2026-01-01'}]})),/dates/);
  assert.throws(()=>prepareChart(input('line',{xAxisKey:'__proto__'})),/xAxisKey/);
  assert.throws(()=>prepareChart(input('radar',{data:[{x:'a',a:-1,b:3},{x:'b',a:1,b:3},{x:'c',a:1,b:3}]})),/non-negative/);
  assert.equal(prepareChart(input('scatter',{series:[{key:'a',color:'url(javascript:bad)'}]})).series[0].color,'var(--chart-series-1)');
});
test('app-specific tooltips keep raw row indices and currency formatters', () => {
  const result=createChartScene({type:'bar',xAxisKey:'period',stacked:true,rows:[{period:'2026-01-01',a:0.001,b:0.002}],series:[{key:'a',label:'Estimate'},{key:'b',label:'Provider'}],valueFormat:v=>`$${v}`,labelFormat:()=> 'Jan 1'});
  assert.equal(result.probe.tip(0).rowIndex,0);
  assert.deepEqual(result.probe.tip(0).rows.map(r=>r.name),['Estimate','Provider']);
  assert.ok(result.items.some(i=>i.type==='label' && i.fixed.lines[0].startsWith('$')));
});
test('port contains neither OpenGhost UI globals nor an animation runtime', () => {
  const vendor=fs.readFileSync(new URL('../src/lib/charts/vendor/openGhostLayouts.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(vendor,/window\.|requestAnimationFrame|LiquidGlass|DiagramStage|openghost/);
});
test('compact monitoring bounds path work while retaining raw-sample hover and peaks', () => {
  const chart={type:'area',xAxisKey:'time',series:[{key:'speed',label:'Speed'}],rows:Array.from({length:3600},(_,i)=>({time:i,speed:i===1234?1000:10}))};
  const result=createChartScene(chart,{width:300,height:84,compact:true});
  assert.equal(result.items.length,2);
  assert.ok(result.items[1].props.pts.length<4000);
  assert.equal(result.probe.xs.length,3600);
  assert.equal(result.probe.tip(1234).rowIndex,1234);
  assert.equal(result.probe.ys[1234],6);
  finiteGeometry(result);
});
test('rejects impossible calendar dates and ambiguous horizontal stacking', () => {
  assert.throws(()=>prepareChart(input('gantt',{data:[{name:'a',start:'2026-02-31',end:'2026-03-05'}]})),/dates/);
  assert.throws(()=>prepareChart(input('bar',{horizontal:true,stacked:true})),/Horizontal stacked/);
});
test('dense grouped bars fit inside their category band', () => {
  const config=input('bar',{series:Array.from({length:8},(_,i)=>({key:`s${i}`})),data:Array.from({length:500},(_,i)=>Object.fromEntries([['x',String(i)],...Array.from({length:8},(_,j)=>[`s${j}`,j+1])]))});
  const result=createChartScene(prepareChart(config),{width:300});
  const first=result.items.filter(i=>i.type==='bar'&&i.key.endsWith(':0'));
  const span=Math.max(...first.map(i=>i.props.x+i.props.w))-Math.min(...first.map(i=>i.props.x));
  assert.ok(span<result.probe.xs[1]-result.probe.xs[0]);
});
test('horizontal comparisons retain visible series colours and row tooltips', () => {
  const chart=prepareChart(input('bar',{horizontal:true}));
  const result=createChartScene(chart,{hidden:new Set(['a'])});
  assert.ok(result.items.filter(i=>i.key.startsWith('lb:')).every(i=>i.fixed.tone==='s2'));
  assert.equal(result.tips.get('lb:0:0').rows[0].name,'Beta');
});
test('OpenGhost attribution is retained in source and packaged distributions', () => {
  const license=fs.readFileSync(new URL('../src/lib/charts/vendor/LICENSE.OpenGhost',import.meta.url),'utf8');
  const config=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  assert.match(license,/Copyright \(c\) 2026 Andrew/);
  assert.ok(config.build.files.includes('src/lib/charts/vendor/LICENSE.OpenGhost'));
});
test('compact plots use the actual pane width, including narrow engine columns', () => {
  const chart={type:'area',xAxisKey:'time',series:[{key:'speed'}],rows:[{time:0,speed:3},{time:1,speed:6}]};
  const result=createChartScene(chart,{width:140,height:84,compact:true});
  assert.equal(result.width,140);
  assert.deepEqual(result.probe.xs,[5,135]);
});
