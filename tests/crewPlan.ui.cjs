// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/crewPlan.ui.cjs
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'crew-plan-ui-'));
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
  try {
    await require('esbuild').build({stdin:{loader:'jsx',resolveDir:process.cwd(),contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {ToastProvider} from 'react-toast-master';
      import Card from './src/components/chat/WorkspacePlanCard.jsx';
      const plan={revision:1,objective:'Deliver parser',steps:[{id:11,position:1,status:'in_progress',description:'Implement parser',crew:{total:3,completed:1,awaiting_review:1,blocked:1}}]};
      window.memoryPalace={getPlan:async()=>plan,onPlanUpdated:callback=>{window.push=callback;return()=>{}}};
      createRoot(document.getElementById('root')).render(<ToastProvider><Card sessionId="main"/></ToastProvider>);
    `},bundle:true,outfile:path.join(dir,'app.js'),loader:{'.css':'empty'}});
    await fs.writeFile(path.join(dir,'index.html'),'<div id="root"></div><script src="app.js"></script>');
    await win.loadFile(path.join(dir,'index.html'));
    await win.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(r=>setTimeout(r,50));const check=(value,message)=>{if(!value)throw Error(message)};
      for(let i=0;i<60&&!document.querySelector('[data-step-crew]');i++)await tick();
      const text=()=>document.body.textContent;
      check(text().includes('1/3 assignments verified'),'linked assignments summarized');
      check(text().includes('1 awaiting lead verification')&&text().includes('1 blocked'),'reported completion and blockers distinguished');
      check(text().includes('0 of 1 complete'),'assignment counts never complete main step');
      window.push({sessionId:'foreign',plan:null});await tick();
      check(document.querySelector('[data-step-crew]'),'foreign events ignored');
      window.push({sessionId:'main',plan:{revision:1,objective:'Deliver parser',steps:[{id:11,position:1,status:'in_progress',description:'Implement parser',crew:{total:3,completed:3,awaiting_review:0,blocked:0}}]}});await tick();
      check(text().includes('3/3 assignments verified'),'assignment-only push updates at unchanged plan revision');
      check(text().includes('0 of 1 complete'),'lead retains overall progress');
      check(!text().includes('awaiting lead verification'),'stale member summary removed');
      window.push({sessionId:'main',plan:{revision:2,objective:'Full test',steps:[{id:11,position:1,status:'pending',description:'Exercise resume'}],coverage:{total:2,verified:0,reported:1,complete:false,unmet:[{id:'r2',status:'skipped'}]},requirements:[{id:'r1',text:'Inspect parser',status:'reported'},{id:'r2',text:'Resume after private write',status:'skipped',note:'Not exercised'}]}});await tick();
      check(text().includes('0 verified')&&text().includes('1 reported')&&text().includes('1 unfinished'),'coverage distinguishes evidence from reported work');
      check(document.querySelector('[data-requirement-status="skipped"]')?.textContent.includes('Not exercised'),'skipped requirement and reason visible');
      check(text().includes('0 of 1 complete'),'skipped test does not show complete');
    })()`);
    console.log('Crew-linked plan UI passed: summaries, blockers, session isolation, unchanged-revision updates, lead-owned progress.');
  } finally {win.destroy();await fs.rm(dir,{recursive:true,force:true});}
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
