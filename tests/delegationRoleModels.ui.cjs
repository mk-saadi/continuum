const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'role-model-ui-'));
 const win=new BrowserWindow({show:false,width:900,height:1000,webPreferences:{contextIsolation:false}});
 try {
  await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
   import React from 'react';import {createRoot} from 'react-dom/client';
   import DelegationRoleModels from './src/components/DelegationRoleModels.jsx';
   const settings={subagent:{},crew:{},crewInherit:true};window.settings=settings;
   window.api={getSubagentModel:async()=>null,getDelegationRoleModels:async()=>structuredClone(settings),getDelegationLocalModels:async()=>[{modelId:'/models/local-b',name:'Local B'}],getCloudProviders:async()=>[{id:'cloud',name:'Cloud provider',configured:true}],fetchCloudModels:async()=>({models:['cloud-model']}),saveDelegationRoleModel:async args=>{if(args.role){if(args.inherit)delete settings[args.scope][args.role];else settings[args.scope][args.role]=args.selection;}else settings.crewInherit=args.inherit;return structuredClone(settings);}};
   createRoot(document.getElementById('root')).render(<DelegationRoleModels/>);
  `},bundle:true,outfile:path.join(dir,'app.js'),loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"test"'}});
  await fs.writeFile(path.join(dir,'index.html'),'<div id="root"></div><script src="app.js"></script>');await win.loadFile(path.join(dir,'index.html'));
  const wait=async p=>{for(let i=0;i<60;i++){if(await win.webContents.executeJavaScript(p))return;await new Promise(r=>setTimeout(r,50));}throw Error(p);};
  const field=async label=>win.webContents.executeJavaScript(`document.getElementById([...document.querySelectorAll('label')].find(l=>l.textContent===${JSON.stringify(label)}).htmlFor).click()`);
  const option=async label=>{await wait(`!![...document.querySelectorAll('[role=option]')].find(b=>b.textContent===${JSON.stringify(label)})`);await win.webContents.executeJavaScript(`[...document.querySelectorAll('[role=option]')].find(b=>b.textContent===${JSON.stringify(label)}).click()`);};
  await wait('document.querySelectorAll("button[aria-haspopup]").length===3 && !document.querySelector("input[type=checkbox]").disabled');
  await field('Reviewer');await option('Local · Local B');await wait('window.settings.subagent.reviewer?.modelId==="/models/local-b"');
  await field('Research');await option('Cloud provider');await field('Research · cloud model');await option('cloud-model');await wait('window.settings.subagent.research?.model==="cloud-model"');
  await win.webContents.executeJavaScript('document.querySelector("input[type=checkbox]").click()');await wait('document.querySelectorAll("button[aria-haspopup]").length>=6');
  await field('Crew Reviewer');await option('Follow the chat model');await wait('Object.hasOwn(window.settings.crew,"reviewer")');
  assert.equal(await win.webContents.executeJavaScript('window.settings.crew.reviewer'),null);
  assert.equal(await win.webContents.executeJavaScript('window.settings.subagent.reviewer.modelId'),'/models/local-b');
  await win.webContents.executeJavaScript('document.querySelector("input[type=checkbox]").click()');await wait('window.settings.crewInherit===true && !document.body.textContent.includes("Crew Reviewer")');
  console.log('Role model UI: local/cloud selection, independent Crew settings, and inheritance passed.');
 }catch(e){console.error(e);process.exitCode=1;}finally{win.destroy();await fs.rm(dir,{recursive:true,force:true});app.exit(process.exitCode||0);}
});
