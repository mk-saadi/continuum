// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/basaltSettings.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'basalt-settings-'));
  const browser = new BrowserWindow({ show: false, width: 1100, height: 900, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import Modal from './src/components/BasaltModelSettingsModal.jsx';
      window.api={getModelLoadConfig:async()=>({config:{threads:2,basaltKv:'int8'},remembered:true}),launchEngine:async(id,config)=>{window.submitted=config;return {success:true}}};
      createRoot(document.getElementById('root')).render(<Modal model={{id:'fixture.basalt',name:'Basalt settings fixture',hasDraft:true,supportedKvFormats:['fp16','int8']}} onClose={()=>{}} onLoaded={()=>{}}/>);
    ` }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(dir, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.resolve('dist/assets');
    const css = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(dir, 'index.html'), `<html data-theme="dark" data-style="skeu"><head>${css.map(name => `<link rel="stylesheet" href="${pathToFileURL(path.join(assets,name)).href}">`).join('')}<link rel="stylesheet" href="fixture.css"><style>body{background:#15191e}*{transition:none!important}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await browser.loadFile(path.join(dir, 'index.html'));
    await browser.webContents.executeJavaScript(`(async()=>{
      const check=(v,label)=>{if(!v)throw Error(label)};
      for(let i=0;i<40&&!document.querySelector('input[type=number]');i++)await new Promise(r=>setTimeout(r,50));
      const input=label=>{const el=[...document.querySelectorAll('label')].find(e=>e.textContent.trim().replace(/\\s*\\*$/,'')===label);return document.getElementById(el.htmlFor)};
      check(input('CPU workers').value==='2','saved workers');
      const details=document.querySelector('details');details.open=true;
      check(input('Resident expert budget (GiB)'),'RAM budget visible');
      check(input('Conversation disk cache (MiB)'),'disk budget visible');
      const set=(label,value)=>{const el=input(label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}))};
      set('CPU workers','');set('Prompt chunk size','auto:16384');set('Resident expert budget (GiB)','8.5');
      await new Promise(r=>setTimeout(r,50));
      document.querySelector('form').requestSubmit();
      for(let i=0;i<20&&!window.submitted;i++)await new Promise(r=>setTimeout(r,50));
      check(window.submitted?.threads===null,'automatic workers submitted');
      check(window.submitted?.basaltPrefill==='auto:16384','prefill submitted');
      check(window.submitted?.basaltResidentBudgetGiB===8.5,'fractional budget submitted');
      check(window.submitted?.rememberSettings===true,'remember preserved');
      const dialog=document.querySelector('dialog');check(dialog.scrollWidth<=dialog.clientWidth+2,'no horizontal overflow');
    })()`);
    await browser.webContents.executeJavaScript(`(()=>{const body=document.querySelector('.model-settings-body');const details=document.querySelector('details');body.scrollTop += details.getBoundingClientRect().top-body.getBoundingClientRect().top;})()`);
    await new Promise(resolve => setTimeout(resolve, 100));
    await fs.writeFile('/tmp/continuum-basalt-settings.png', (await browser.webContents.capturePage()).toPNG());
    browser.setSize(620, 760);
    await new Promise(resolve => setTimeout(resolve, 100));
    await browser.webContents.executeJavaScript(`(()=>{const d=document.querySelector('dialog');if(d.scrollWidth>d.clientWidth+2)throw Error('narrow modal overflow')})()`);
    console.log('Basalt settings rendered, edited and submitted successfully.');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { browser.destroy(); await fs.rm(dir,{recursive:true,force:true}); app.exit(process.exitCode || 0); }
});
