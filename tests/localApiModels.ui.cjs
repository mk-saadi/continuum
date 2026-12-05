const { app, BrowserWindow }=require('electron');
const fs=require('node:fs/promises');const path=require('node:path');const {pathToFileURL}=require('node:url');
app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const dir=await fs.mkdtemp('/tmp/local-api-models-');
  const win=new BrowserWindow({width:620,height:760,show:true,webPreferences:{sandbox:true}});
  try{
    await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
      import React,{useState} from 'react';import{createRoot}from'react-dom/client';
      import LocalApiSettings from './src/components/LocalApiSettings';import{SettingsMaterialContext}from'./src/components/settings/SettingsSection';
      import{themes,applyTheme}from'./src/lib/themes.mjs';window.themes=themes;window.saved=[];window.copied='';const prefs={};
      const initial=[{modelPath:'/a',modelName:'Model A',pid:1,port:8080},{modelPath:'/b',modelName:'Model B',pid:2,port:8081}];
      window.api={getAppSettings:async()=>({apiServerPort:8080}),saveAppSettings:async value=>value,getModelApiConfig:async path=>({port:path in prefs?prefs[path]:initial.find(e=>e.modelPath===path).port}),saveModelApiConfig:async(path,port)=>{window.saved.push({path,port});prefs[path]=port;return{port}}};
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value}}});
      window.setTheme=(theme,style)=>{applyTheme(document.documentElement,theme);Object.assign(document.documentElement.dataset,{style,appearance:style})};
      function Fixture(){const[engines,setEngines]=useState(initial);window.setEngines=setEngines;return <SettingsMaterialContext.Provider value={true}><div style={{padding:20}}><LocalApiSettings engines={engines}/></div></SettingsMaterialContext.Provider>}
      createRoot(document.getElementById('root')).render(<Fixture/>);
    `},bundle:true,outfile:path.join(dir,'fixture.js'),loader:{'.png':'dataurl'},define:{'process.env.NODE_ENV':'"test"'}});
    const assets=path.resolve('dist/assets');const css=(await fs.readdir(assets)).filter(n=>n.endsWith('.css'));
    await fs.writeFile(path.join(dir,'index.html'),`<html><head>${css.map(n=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,n)).href}">`).join('')}<link rel="stylesheet" href="fixture.css"></head><body style="background:var(--surface);margin:0"><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await win.loadFile(path.join(dir,'index.html'));
    console.log(await win.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(r=>setTimeout(r,60)),check=(v,m)=>{if(!v)throw Error(m)};
      const input=()=>document.querySelector('input[type=number]'),save=()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Save port');
      const choose=async value=>{const s=document.querySelector('select');s.value=value;s.dispatchEvent(new Event('change',{bubbles:true}));await tick();await tick()};
      const type=async value=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input(),value);input().dispatchEvent(new Event('input',{bubbles:true}));await tick()};
      for(let i=0;i<100&&(!input()||input().disabled);i++)await tick();
      check(input().value==='8080','model A port');await choose('/b');check(input().value==='8081','model B port');
      check(document.querySelector('code').textContent.includes(':8081/v1'),'B endpoint');
      await type('8080');check(save().disabled&&input().getAttribute('aria-invalid')==='true','other model port rejected');
      document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await tick();check(window.saved.length===0,'forced submit guarded');
      await type('9090');save().click();await tick();check(window.saved[0].path==='/b'&&window.saved[0].port===9090,'save targets B');
      check(document.querySelector('code').textContent.includes(':8081/v1'),'actual endpoint stays correct until reload');
      [...document.querySelectorAll('button')].find(b=>b.textContent==='Copy URL').click();await tick();check(window.copied==='http://127.0.0.1:8081/v1','copy selected endpoint');
      await choose('/a');check(input().value==='8080','A unchanged');await choose('/b');check(input().value==='9090','B saved preference restored');
      for(const theme of themes)for(const style of ['flat','skeu']){setTheme(theme.id,style);await tick();check(document.documentElement.scrollWidth<=innerWidth,'layout '+theme.id+'/'+style);}
      window.setEngines([{modelPath:'/a',modelName:'Model A',pid:1,port:8080}]);await tick();await tick();check(input().value==='8080','unload falls back to remaining model');
      window.setEngines([]);await tick();await tick();check(document.querySelector('select').value==='','default when no engines');
      return 'PASS: model selection, correct endpoints/copy, independent saved ports, collision guard including forced submit, unload fallback, all 28 themes in Flat/Skeu';
    })()`));
  }finally{win.destroy();await fs.rm(dir,{recursive:true,force:true});}
}).then(()=>app.quit()).catch(error=>{console.error(error);app.exit(1)});
