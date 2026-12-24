import React from 'react';
import { createRoot } from 'react-dom/client';
import InteractiveChart from '../../src/components/InteractiveChart';
import NativeChart from '../../src/components/charts/NativeChart';
import TokenChart from '../../src/components/settings/TokenChart';
import SpendingTimeline from '../../src/components/settings/usage/SpendingTimeline';
import EngineDashboard from '../../src/components/EngineDashboard';

const common = { xAxisKey:'month', series:[{key:'a',label:'3D printers'},{key:'b',label:'2D printers'}], data:['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug'].map((month,i)=>({month,a:[10,18,25,34,47,63,81,98][i],b:[40,44,47,48,50,49,47,45][i]})) };
const charts = [
  {...common,type:'line',title:'Product growth',xTitle:'Month',yTitle:'Users (k)'},
  {...common,type:'bar',title:'Books read per month',yTitle:'Books'},
  {type:'pie',title:'Where the farm money goes',xAxisKey:'category',series:[{key:'amount'}],data:[['Feed',40],['Vet',20],['Repairs',15],['Seed',15],['Fun',10]].map(([category,amount])=>({category,amount}))},
  {type:'candlestick',title:'MOON / USDT · Mock data',xAxisKey:'date',data:Array.from({length:40},(_,i)=>{const open=100+Math.sin(i/4)*45+i,close=open+Math.cos(i)*12;return{date:new Date(Date.UTC(2026,10,i+1)).toISOString().slice(0,10),open,close,high:Math.max(open,close)+8,low:Math.min(open,close)-6};})},
  {type:'radar',title:'Robot comparison',xAxisKey:'skill',max:100,series:[{key:'a',label:'RustBucket'},{key:'b',label:'ChromePete'},{key:'c',label:'Tinman'}],data:['Speed','Grip','Battery','Charm','Brains','Stealth'].map((skill,i)=>({skill,a:[70,60,50,80,70,30][i],b:[90,90,70,40,60,60][i],c:[30,40,90,50,30,90][i]}))},
  {type:'scatter',title:'Toaster market · individual point colours',xAxisKey:'price',xTitle:'Price ($)',yTitle:'Satisfaction (0–100)',series:[{key:'budget',label:'Budget'},{key:'premium',label:'Premium'}],data:[{price:15,budget:42},{price:25,budget:55},{price:35,budget:48,color:'#db2777'},{price:90,premium:78},{price:120,premium:82},{price:150,premium:88}]},
  {type:'gantt',title:'Robot assembly schedule',data:[{name:'Cut metal',section:'Chassis',start:'2026-01-05',end:'2026-01-12'},{name:'Weld frame',section:'Chassis',start:'2026-01-12',end:'2026-01-17'},{name:'Wire brain',section:'Electronics',start:'2026-01-10',end:'2026-01-16'},{name:'Flash firmware',section:'Electronics',start:'2026-01-16',end:'2026-01-19'},{name:'Dance test',section:'Testing',start:'2026-01-22',end:'2026-01-26'}]},
  {type:'sankey',title:'Where the money flowed',links:[{from:'Revenue',to:'Salaries',value:60},{from:'Revenue',to:'Ads',value:15},{from:'Revenue',to:'Profit',value:25},{from:'Salaries',to:'Engineering',value:40},{from:'Salaries',to:'Marketing',value:20}]},
  {...common,type:'area',title:'Area series with a missing sample',data:common.data.map((row,i)=>({...row,a:i===3?null:row.a}))},
];
const tokenData=Array.from({length:8},(_,i)=>({period:`2026-${String(i+1).padStart(2,'0')}-01`,turns:2,promptTokens:1200+i*140,completionTokens:300+i*60,cacheReadTokens:400,uncachedInputTokens:800+i*140,cacheCreationTokens:50,cacheReadCoverage:'measured',uncachedInputCoverage:'measured',cacheCreationCoverage:'measured',costTotal:0.0121}));
const spendData=tokenData.map((r,i)=>({...r,estimatedCost:0.01+i*0.002,providerReported:0.004,totalCost:0.014+i*0.002,billableTurns:2,inputTokens:r.promptTokens,outputTokens:r.completionTokens,unknownCostTurns:i===0?1:0}));
const speedPoints=[{time:Date.UTC(2026,11,22,10),speed:12},{time:Date.UTC(2026,11,22,10,0,1),speed:23},{time:Date.UTC(2026,11,22,13),speed:18}];
window.api={getEngineTelemetry:async()=>({engines:[{modelPath:'/models/fixture.gguf',pid:123,loadedAt:Date.now()-360000,lastInputSpeed:400,lastOutputSpeed:18,inputTokens:1200,outputTokens:300,speedHistory:{input:speedPoints,output:speedPoints}}]})};
window.fixtureCharts=charts;
createRoot(document.getElementById('root')).render(<main style={{padding:24,maxWidth:1400,margin:'auto'}}>
  <h1 style={{fontSize:20,marginBottom:20}}>Continuum · native SVG chart fixture</h1>
  <div id="gallery" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,460px),1fr))',gap:20,alignItems:'start'}}>
    {charts.map(chart=><section key={chart.type} id={`fixture-${chart.type}`}><InteractiveChart data={chart}/></section>)}
  </div>
  <section id="fixture-token" style={{marginTop:24}}><TokenChart data={tokenData}/></section>
  <section id="fixture-spend" style={{marginTop:24}}><SpendingTimeline data={spendData} groupBy="month"/></section>
  <section id="fixture-engine" style={{marginTop:24}}><EngineDashboard engines={[{engine:'llama.cpp',modelPath:'/models/fixture.gguf',modelName:'Fixture model',isLoaded:true,pid:123}]}/></section>
  <section id="fixture-single" style={{width:300}}><NativeChart chart={{type:'area',xAxisKey:'time',series:[{key:'speed',color:'#2563eb'}],rows:[{time:1,speed:12}]}} compact height={84}/></section>
</main>);
