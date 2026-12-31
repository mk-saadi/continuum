const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp('/tmp/multi-gpu-ui-');
  const win = new BrowserWindow({ width: 1400, height: 1000, show: true, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import EngineDashboard from './src/components/EngineDashboard';import ModelSettingsModal from './src/components/ModelSettingsModal';
      import defaults from './src/lib/defaultModelLoadConfig.json';import {themes,applyTheme} from './src/lib/themes.mjs';
      const root=createRoot(document.getElementById('root'));window.themes=themes;window.polls=0;window.config={...defaults};window.launched=null;
      const devices=[{id:'CUDA0',name:'Card A',totalMiB:24000,freeMiB:16000},{id:'CUDA1',name:'Card B',totalMiB:16000,freeMiB:10000},{id:'CUDA2',name:'Card C',totalMiB:16000,freeMiB:10000}];
      const engines=[{modelPath:'/models/a.gguf',modelName:'Primary model',pid:101,port:8080,isLoaded:true,contextStatus:'ready',offloadDiagnostics:{offloaded:32,total:32}}, {modelPath:'/models/b.gguf',modelName:'Secondary model',pid:102,port:8081,isLoaded:true,contextStatus:'ready'}];
      const readings=engines.map((engine,index)=>({...engine,loadedAt:Date.now()-60000,config:{...defaults,gpuDevices:[devices[index].id]},inputTokens:100*(index+1),cachedTokens:index?800:100,cachePromptTokens:index?1000:200,hostBufferMiB:256,processRamMiB:1536,mappedRamMiB:128,nonresidentMiB:512,processSwapMiB:0,outputTokens:20*(index+1),lastInputSpeed:400+index*100,lastOutputSpeed:30+index*10,lastInputAt:index,lastOutputAt:index,inputLive:false,outputLive:false,activeRequests:0}));
      window.api={getEngineDevices:async()=>({available:true,devices}),getModelLoadConfig:async()=>({config:window.config,remembered:true}),launchEngine:async(id,config)=>{window.launched={id,config};return {success:true}},getEngineTelemetry:async()=>{window.polls++;return {engines:readings,gpu:{available:true,devices:devices.map((d,index)=>({...d,index,usedMiB:d.totalMiB-d.freeMiB}))}}}};
      window.setTheme=(theme,style)=>{applyTheme(document.documentElement,theme);Object.assign(document.documentElement.dataset,{appearance:style,style});};
      window.showDashboard=(active=true)=>root.render(<div style={{padding:20}}><EngineDashboard engines={engines} active={active}/></div>);
      window.showLoad=()=>root.render(<ModelSettingsModal key={Math.random()} model={{id:'fixture',name:'Fixture',modelPath:'/models/test.gguf'}} onLoaded={()=>{}} onClose={()=>{}}/>);
      window.showDashboard();
    ` }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(dir,'fixture.js'), define: { 'process.env.NODE_ENV':'"test"' } });
    const assets=path.resolve('dist/assets'); const styles=(await fs.readdir(assets)).filter(name=>name.endsWith('.css'));
    await fs.writeFile(path.join(dir,'index.html'),`<html><head>${styles.map(s=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,s)).href}">`).join('')}<link rel="stylesheet" href="fixture.css"></head><body style="background:var(--bg);margin:0"><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await win.loadFile(path.join(dir,'index.html'));
    console.log(await win.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(r=>setTimeout(r,60)),check=(v,m)=>{if(!v)throw Error(m)};
      for(let i=0;i<100&&document.querySelectorAll('.engine-model-card').length!==2;i++)await tick();await tick();
      for(const theme of themes)for(const style of ['flat','skeu']){setTheme(theme.id,style);await tick();
        const cards=[...document.querySelectorAll('.engine-model-card')];check(cards.length===2,'both models');
        check(document.querySelector('.engine-counters').textContent.includes('75.0%'),'weighted reuse');
        check(cards[0].textContent.includes('100 tokens · 50.0%')&&cards[1].textContent.includes('800 tokens · 80.0%'),'per model cache');
        check(cards[0].textContent.includes('256 MiB')&&cards[0].textContent.includes('512 MiB'),'model placement');
        check(document.querySelector('.engine-residency').textContent.includes('3.00 GiB'),'combined RAM');
        check(cards[0].textContent.includes('CUDA0')&&cards[1].textContent.includes('CUDA1'),'per-model GPU selection');
        check(cards[0].textContent.includes('8080')&&cards[1].textContent.includes('8081'),'independent endpoints');
        check(cards[0].textContent.includes('30.0 tok/s')&&cards[1].textContent.includes('40.0 tok/s'),'independent speeds');
        check(document.querySelectorAll('.engine-memory-device').length===3,'every GPU shown');
        check(document.documentElement.scrollWidth<=innerWidth,'dashboard no horizontal overflow '+theme.id+'/'+style);
      }
      const select=document.querySelector('select');select.value='/models/b.gguf';select.dispatchEvent(new Event('change',{bubbles:true}));await tick();
      check(document.querySelector('.engine-speedometer').textContent.includes('500.0'),'selected-model performance scope');
      check(document.querySelector('.engine-counters').textContent.includes('80.0%'),'scoped cache reuse');
      check(document.querySelector('.engine-residency').textContent.includes('1.50 GiB'),'scoped RAM');
      showDashboard(false);await tick();const before=window.polls;await new Promise(r=>setTimeout(r,1200));check(window.polls===before,'hidden dashboard pauses');
      showLoad();await tick();await tick();
      const box=label=>[...document.querySelectorAll('label')].find(n=>n.textContent.includes(label))?.querySelector('input[type=checkbox]');
      check(box('Automatic device selection').checked,'automatic default');
      box('CUDA0 · Card A').click();await tick();box('CUDA1 · Card B').click();await tick();box('CUDA2 · Card C').click();await tick();
      check(box('Automatic split proportions').checked,'split defaults automatic');box('Automatic split proportions').click();await tick();
      const propLabel=[...document.querySelectorAll('label')].find(n=>n.textContent.includes('CUDA0 proportion'));const prop=document.getElementById(propLabel?.htmlFor);
      check(prop,'proportion input');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(prop,'2');prop.dispatchEvent(new Event('input',{bubbles:true}));await tick();
      for(const theme of themes)for(const style of ['flat','skeu']){setTheme(theme.id,style);await tick();const b=document.querySelector('dialog').getBoundingClientRect();check(b.left>=0&&b.right<=innerWidth,'load bounds');}
      document.querySelector('form').requestSubmit();await tick();await tick();check(window.launched,'launch called');
      check(JSON.stringify(window.launched.config.gpuDevices)==='["CUDA0","CUDA1","CUDA2"]','selected GPUs submitted');
      check(JSON.stringify(window.launched.config.tensorSplit)==='[2,1,1]','split submitted');
      window.config=window.launched.config;showLoad();await tick();await tick();check(box('CUDA1 · Card B').checked,'remembered devices restored');
      box('CUDA1 · Card B').click();await tick();check(box('Automatic split proportions').checked,'device change resets ratios');
      box('Automatic device selection').click();await tick();check(!box('CUDA0 · Card A').checked,'automatic resets devices');
      return 'PASS: two independent models, three GPUs, scoped gauges, hidden pause, GPU selection and ratios, launch payload, restored settings; all 28 themes in Flat/Skeu';
    })()`));
    for(const theme of ['light','dark'])for(const style of ['flat','skeu']){
      await win.webContents.executeJavaScript(`window.showDashboard();window.setTheme('${theme}','${style}');`);await new Promise(r=>setTimeout(r,1200));
      await fs.writeFile(`/tmp/multi-engine-${style}-${theme}.png`,(await win.webContents.capturePage()).toPNG());
    }
    await win.webContents.executeJavaScript(`window.showLoad();window.setTheme('dark','skeu');`);
    await new Promise(r=>setTimeout(r,500));
    await fs.writeFile('/tmp/model-gpu-skeu-dark.png',(await win.webContents.capturePage()).toPNG());
  } finally {win.destroy();await fs.rm(dir,{recursive:true,force:true});}
}).then(()=>app.quit()).catch(error=>{console.error(error);app.exit(1)});
