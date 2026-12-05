const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp('/tmp/engine-page-models-');
  const win = new BrowserWindow({ show: true, width: 1440, height: 1080, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React, {useState} from 'react'; import {createRoot} from 'react-dom/client';
      import EnginePage from './src/components/EnginePage';
      import {UIStateProvider,useModalState,useModalActions} from './src/context/UIStateContext';
      import {engineSpeedHistoryStore} from './src/lib/engineSpeedHistory.mjs';
      import {terminalLogStore} from './src/lib/terminalLogStore.mjs';
      import {themes,applyTheme} from './src/lib/themes.mjs';
      window.themes=themes;window.unloaded=[];window.samples=0;
      const engines=[{modelPath:'/a',modelName:'Spark-X2.5-4B-Q8_0.gguf',pid:1,port:8080,isLoaded:true,contextStatus:'ready'},{modelPath:'/b',modelName:'MiniCPM5-2B-Q8_0.gguf',pid:2,port:9090,isLoaded:true,contextStatus:'ready'}];
      window.api={getConfig:async()=>({engineIdleTimeoutMinutes:-1,workspaceNetwork:{policy:'standard_outbound'}}),getWorkspaceNetworkStatus:async()=>({available:true}),getModelApiConfig:async path=>({port:path==='/a'?8080:9090}),getEngineTelemetry:async()=>{const n=window.freezeSamples?window.samples:++window.samples;return {engines:engines.map((e,i)=>({...e,loadedAt:Date.now()-60000,config:{gpuDevices:['CUDA'+i],gpuOffload:99},lastInputAt:n,lastInputSpeed:400+i*300+n,lastOutputAt:n,lastOutputSpeed:25+i*15+n,inputTokens:100,outputTokens:20,activeRequests:0})),gpu:{available:true,devices:[{index:0,name:'Fixture GPU',usedMiB:8000,totalMiB:16000}]}}},unloadEngine:async path=>{window.unloaded.push(path);return window.defer?{success:true,deferred:true}:{success:true}}};
      window.seedIrregularHistory=()=>{
        window.freezeSamples=true;engineSpeedHistoryStore.retain([]);
        [1000,2000,182000].forEach((time,index)=>{const n=window.samples-2+index;engineSpeedHistoryStore.record(engines.map((e,i)=>({...e,lastInputAt:n,lastInputSpeed:400+i*300+n,lastOutputAt:n,lastOutputSpeed:25+i*15+n})),time)});
      };
      function Fixture(){const [visible,setVisible]=useState(true);window.showEngine=setVisible;const modals=useModalState();window.closeSelector=useModalActions().closeModelSelector;return <>{visible&&<EnginePage engines={engines}/>}{modals.modelSelectorOpen&&<div role="dialog">Model selector opened</div>}</>}
      window.emit=entry=>{terminalLogStore.append(entry);terminalLogStore.flush()};
      window.setTheme=(theme,style)=>{applyTheme(document.documentElement,theme);Object.assign(document.documentElement.dataset,{appearance:style,style})};
      createRoot(document.getElementById('root')).render(<UIStateProvider><Fixture/></UIStateProvider>);
    ` }, bundle: true, loader: { '.png':'dataurl' }, outfile: path.join(dir,'fixture.js') });
    const assets=path.resolve('dist/assets');
    const styles=(await fs.readdir(assets)).filter(name=>name.endsWith('.css'));
    await fs.writeFile(path.join(dir,'index.html'), `<html><head>${styles.map(name=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,name)).href}">`).join('')}<link rel="stylesheet" href="fixture.css"><style>body{margin:0;background:var(--bg)}#root{height:100vh;display:flex;flex-direction:column}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await win.loadFile(path.join(dir,'index.html'));
    console.log(await win.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(r=>setTimeout(r,60)),check=(v,m)=>{if(!v)throw Error(m)},button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent===text);
      for(let i=0;i<100&&!document.querySelector('.engine-model-card');i++)await tick();await tick();
      check(!document.querySelector('.engine-models').textContent.includes('Context'),'no context usage');
      button('Load model').click();await tick();check(document.querySelector('[role=dialog]'),'load opens existing modal state');closeSelector();await tick();
      document.querySelector('[aria-label="Unload Spark-X2.5-4B-Q8_0.gguf"]').click();await tick();check(JSON.stringify(unloaded)==='["/a"]','targeted unload');
      window.defer=true;button('Unload all models').click();await tick();check(JSON.stringify(unloaded)==='["/a","/a","/b"]','unload all');check(document.body.textContent.includes('will unload when those replies finish'),'deferred unload explained');
      emit({modelPath:'/a',modelName:'Spark-X2.5-4B-Q8_0.gguf',pid:1,stream:'stderr',timestamp:1000,data:'Spark partial '});
      emit({modelPath:'/b',modelName:'MiniCPM5-2B-Q8_0.gguf',pid:2,stream:'stderr',timestamp:1100,data:'Mini line\\n'});
      emit({modelPath:'/a',modelName:'Spark-X2.5-4B-Q8_0.gguf',pid:1,stream:'stderr',timestamp:1200,data:'finished\\n'});await tick();
      check(document.querySelectorAll('.engine-log-row').length===2,'combined output');check(document.querySelectorAll('.engine-log-time').length===2,'each row timestamp');
      const filters=document.querySelector('.engine-log-filters');[...filters.querySelectorAll('button')].find(b=>b.textContent==='MiniCPM 5 2B').click();await tick();
      check(document.querySelectorAll('.engine-log-row').length===1&&document.querySelector('.engine-log-message').textContent==='Mini line','model filter');
      [...filters.querySelectorAll('button')].find(b=>b.textContent==='All logs').click();await tick();check(document.querySelectorAll('.engine-log-row').length===2,'all logs restored');
      for(const theme of themes)for(const style of ['flat','skeu']){setTheme(theme.id,style);await tick();check(document.documentElement.scrollWidth<=innerWidth,'no horizontal overflow '+theme.id+'/'+style);check(document.querySelectorAll('.engine-needle').length===4,'two model needles per dial');
        for(const dial of document.querySelectorAll('.engine-speedometer')){
          check(dial.querySelector('.engine-speed-legend').getBoundingClientRect().top>dial.querySelector('svg').getBoundingClientRect().bottom,'dial labels below full SVG');
          check(!dial.textContent.includes('.gguf')&&!dial.textContent.includes('Q8_0'),'compact dial names');
          const values=[...dial.querySelectorAll('.engine-speed-legend strong')].map(el=>getComputedStyle(el).color);check(values[0]!==values[1],'distinct model speed colors');
        }
        check(!document.querySelector('.engine-page-actions.ui-tab-strip')&&document.querySelector('.engine-page-actions .ui-secondary-button'),'secondary action buttons');
        check(document.querySelector('.engine-log-filters.ui-tab-strip'),'shared log strip');
        const strip=document.querySelector('.engine-log-filters');check(strip.getBoundingClientRect().width>=strip.parentElement.getBoundingClientRect().width-30,'full width log strip');
        check(!document.querySelector('.engine-model-path'),'no model file paths');
        check([...document.querySelectorAll('.engine-model-card')].every(card=>card.getBoundingClientRect().height<420),'compact model card height');
        check(document.querySelector('.engine-model-actions .ui-secondary-button'),'secondary unload');
        check([...document.querySelectorAll('.ui-secondary-button')].some(b=>b.textContent.trim()==='Clear logs'),'secondary clear logs');
        check([...document.querySelectorAll('.engine-tab-button')].every(button=>getComputedStyle(button).whiteSpace==='nowrap'),'short labels stay on one line');
        check(!document.querySelector('.engine-log-source').textContent.includes('.gguf'),'compact log label');
        const logLabels=[...document.querySelectorAll('.engine-log-source')];
        const cardDots=[...document.querySelectorAll('.engine-model-dot')];
        check(logLabels.every((label,index)=>getComputedStyle(label).color===getComputedStyle(cardDots[index]).backgroundColor),'log model colors match cards');
        check(logLabels[0].textContent==='Spark'&&logLabels[1].textContent==='MiniCPM','family-only log labels');
        check(document.querySelector('.engine-model-heading').textContent.includes('Spark X 2.5 4B'),'compact model card name');}
      check(document.querySelectorAll('.recharts-area').length>=2,'real timing histories render');
      window.freezeSamples=true;await new Promise(r=>setTimeout(r,1100));
      const chart=document.querySelector('.engine-speed-history');const retained=chart.getAttribute('aria-label');
      check(chart.getBoundingClientRect().height>=84,'taller area chart');
      check([...chart.querySelectorAll('linearGradient stop')].some(stop=>stop.getAttribute('stop-opacity')==='0'),'area fades to transparent');
      showEngine(false);await tick();const before=samples;await new Promise(r=>setTimeout(r,1100));check(samples===before,'no chart polling off page');
      showEngine(true);await tick();await tick();check(document.querySelector('.engine-speed-history').getAttribute('aria-label')===retained,'history survives page unmount and return');
      check(document.querySelectorAll('.recharts-area').length>=2,'area visible immediately on return');
      return 'PASS: load modal state, per-model/all unload, deferred unload notice, timestamped mixed logs and model filters, real Recharts histories, all themes Flat/Skeu';
    })()`));
    await win.webContents.executeJavaScript(`seedIrregularHistory();showEngine(false);`);await new Promise(r=>setTimeout(r,80));await win.webContents.executeJavaScript(`showEngine(true);`);await new Promise(r=>setTimeout(r,150));
    const hover=await win.webContents.executeJavaScript(`(()=>{const el=document.querySelector('.engine-speed-history');el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+35)};})()`);
    win.webContents.sendInputEvent({type:'mouseMove',...hover});await new Promise(r=>setTimeout(r,200));
    console.log(await win.webContents.executeJavaScript(`(()=>{if(!document.querySelector('.recharts-active-dot'))throw Error('missing hover dot');if(document.querySelector('.recharts-tooltip-cursor'))throw Error('unexpected vertical cursor');if([...document.querySelectorAll('.recharts-tooltip-wrapper')].some(el=>el.textContent.trim()))throw Error('unexpected tooltip text');const readout=document.querySelector('.engine-model-speeds strong');if(readout.textContent.includes('last')||!readout.textContent.includes('tok/s'))throw Error('hover readout missing');if(!readout.textContent.startsWith((400+samples-1).toFixed(1))||!readout.textContent.includes(new Date(2000).toLocaleTimeString()))throw Error('idle gap distorted sample spacing or timestamp');document.querySelector('.engine-speed-history .recharts-surface').focus();if(getComputedStyle(document.activeElement).outlineStyle!=='none')throw Error('chart focus outline');return 'PASS hover dot and inline historical speed without tooltip, cursor or focus outline';})()`));
    await fs.writeFile('/tmp/engine-area-hover.png',(await win.webContents.capturePage()).toPNG());
    win.webContents.sendInputEvent({type:'mouseMove',x:5,y:5});await new Promise(r=>setTimeout(r,100));
    console.log(await win.webContents.executeJavaScript(`(()=>{if(!document.querySelector('.engine-model-speeds strong').textContent.includes('last'))throw Error('last speed not restored');return 'PASS live/last readout restored on mouse leave';})()`));
    for (const mode of ['light','dark']) for (const style of ['flat','skeu']) {
      await win.webContents.executeJavaScript(`setTheme('${mode}','${style}');document.querySelector('.engine-page').scrollTop=0;`);
      await new Promise(r=>setTimeout(r,100));
      await fs.writeFile(`/tmp/engine-page-${style}-${mode}.png`,(await win.webContents.capturePage()).toPNG());
    }
    await win.webContents.executeJavaScript(`document.querySelector('.engine-page').scrollTop=100000;`);await new Promise(r=>setTimeout(r,100));await fs.writeFile('/tmp/engine-page-logs.png',(await win.webContents.capturePage()).toPNG());
    for(const width of [800,390]) { win.setSize(width,850);await new Promise(r=>setTimeout(r,150));console.log(await win.webContents.executeJavaScript(`(()=>{if(document.documentElement.scrollWidth>innerWidth)throw Error('overflow ${width}');return 'PASS responsive ${width}';})()`)); }
  } finally { win.destroy();await fs.rm(dir,{recursive:true,force:true}); }
}).then(()=>app.quit()).catch(error=>{console.error(error);app.exit(1)});
