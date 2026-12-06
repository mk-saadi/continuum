const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const esbuild=require('esbuild');
app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'plan-refresh-'));
 const win=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
 try {
  await esbuild.build({stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client'; import {ToastProvider} from 'react-toast-master'; import Card from './src/components/chat/WorkspacePlanCard.jsx';
  const plan={objective:'Keep this visible',revision:1,steps:[{id:1,position:1,description:'Stable step',status:'pending'}]};
  let calls=0;window.memoryPalace={getPlan:()=>++calls===1?Promise.resolve(plan):new Promise((resolve,reject)=>{window.finish=resolve;window.fail=reject})};
  createRoot(document.getElementById('root')).render(<ToastProvider><Card sessionId="a"/></ToastProvider>);`,loader:'jsx',resolveDir:process.cwd()},bundle:true,outfile:path.join(dir,'app.js'),loader:{'.css':'empty'}});
  await fs.writeFile(path.join(dir,'index.html'),'<div id="root"></div><script src="app.js"></script>');await win.loadFile(path.join(dir,'index.html'));
  await win.webContents.executeJavaScript(`(async()=>{
   const tick=()=>new Promise(r=>setTimeout(r,80));const check=(v,m)=>{if(!v)throw Error(m)};await tick();
   const button=document.querySelector('[aria-label="Refresh task plan"]');
   const section=document.querySelector('[data-plan-session]');const step=document.querySelector('[data-step-id]');
   const height=section.getBoundingClientRect().height;
   check(button.classList.contains('ui-secondary-button')&&!button.classList.contains('sk-primary'),'secondary button style');
   button.click();await tick();
   check(button.disabled&&button.getAttribute('aria-busy')==='true','refresh disabled while pending');
   check(section.isConnected&&step.isConnected,'plan and step DOM stay mounted during refresh');
   check(section.getBoundingClientRect().height===height,'card height stays stable');
   window.finish({objective:'Updated plan',revision:2,steps:[{id:1,position:1,description:'Stable step',status:'completed'}]});await tick();
   check(!button.disabled&&section.textContent.includes('Updated plan'),'refresh updates in place');
   button.click();await tick();window.fail(Error('Unavailable'));await tick();
   check(section.textContent.includes('Updated plan')&&step.isConnected&&!button.disabled,'failed refresh preserves last plan');
  })()`);
  console.log('Task plan refresh: secondary button, disabled pending state, stable DOM/height, success update and error retention passed.');
 }finally{win.destroy();await fs.rm(dir,{recursive:true,force:true});}app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
