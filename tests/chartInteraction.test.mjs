import test from 'node:test';
import assert from 'node:assert/strict';
import {chartTooltipPosition,radarAxisAt} from '../src/lib/charts/chartInteraction.mjs';
import {prepareChart} from '../src/lib/charts/chartModel.mjs';
import {createChartScene} from '../src/lib/charts/chartScene.mjs';
const bounds={left:20,top:20,right:1020,bottom:820};
test('small tooltips keep following past the old reserved 300px boundary',()=>{
 const first=chartTooltipPosition({x:750,y:400},{width:100,height:60},bounds);
 const next=chartTooltipPosition({x:850,y:450},{width:100,height:60},bounds);
 assert.equal(next.left-first.left,100);
 assert.equal(next.top-first.top,50);
});
test('measured tooltips flip at right and bottom edges and still follow the cursor',()=>{
 const first=chartTooltipPosition({x:980,y:790},{width:160,height:100},bounds);
 const next=chartTooltipPosition({x:995,y:800},{width:160,height:100},bounds);
 assert.deepEqual(first,{left:808,top:678});
 assert.deepEqual(next,{left:823,top:688});
});
test('tooltips remain within a narrow visible chart',()=>{
 const result=chartTooltipPosition({x:250,y:180},{width:200,height:130},{left:60,top:80,right:280,bottom:260});
 assert.ok(result.left>=60&&result.left+200<=280);
 assert.ok(result.top>=80&&result.top+130<=260);
});
test('radar inspection selects the axis without needing to hit a small dot',()=>{
 const radar={cx:200,cy:200,radius:150,count:6};
 assert.equal(radarAxisAt(radar,200,95),0);
 assert.equal(radarAxisAt(radar,290,245),2);
 assert.equal(radarAxisAt(radar,205,305),3);
 assert.equal(radarAxisAt(radar,500,500),null);
});
test('radar supplies visible-axis values and larger markers',()=>{
 const result=createChartScene(prepareChart({type:'radar',xAxisKey:'axis',series:[{key:'a'},{key:'b'}],data:[{axis:'Speed',a:80,b:30},{axis:'Range',a:20,b:60},{axis:'Weight',a:50,b:40}]}),{hidden:new Set(['a'])});
 assert.ok(result.items.filter(i=>i.type==='dot').every(i=>i.props.r>=4));
 assert.equal(result.radar.tip(0).title,'Speed');
 assert.equal(result.radar.tip(0).rows.length,1);
 assert.equal(result.radar.tip(0).rows[0].value,'30');
});
test('wide pie charts lay out at the available width rather than scaling up their text',()=>{
 const chart=prepareChart({type:'pie',xAxisKey:'name',series:[{key:'value'}],data:[{name:'System prompt',value:38},{name:'History',value:27},{name:'Tools',value:18},{name:'Completion',value:17}]});
 for(const width of [300,640,960])assert.equal(createChartScene(chart,{width}).width,width);
});
