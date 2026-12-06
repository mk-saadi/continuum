// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/casualSuggestions.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'casual-suggestions-'));
  const browser = new BrowserWindow({ show: false, width: 1000, height: 760, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {ToastProvider} from 'react-toast-master';
      import CasualSuggestions from './src/components/main-app/CasualSuggestions.jsx';
      import TasksView from './src/components/scheduled-tasks/TasksView.jsx';
      import {rememberViewedChat,rememberWorkedWorkspace} from './src/lib/casualSuggestions.mjs';
      import './src/components/main-app/casualEmptyState.css';
      const root=createRoot(document.getElementById('root'));
      window.subscriptions=0; window.calls=0;
      window.run={id:'run-1', taskId:'task-1', status:'failed', sessionId:null, scheduledFor:Date.now(),finishedAt:Date.now(),error:'Connection failed'};
      window.api={scheduledTasks:{list:async()=>[{id:'task-1',name:'Daily summary',enabled:true,schedule:{type:'once',at:Date.now()}}],history:async()=>{window.calls++;return {runs:[window.run],total:1}},onEvent:()=>{window.subscriptions++;return()=>window.subscriptions--}},getCloudProviders:async()=>[{id:'image',name:'Image provider',modelId:'image-model',category:'media',mediaType:'image',apiType:'openai-images',configured:true}],getCloudProviderDefaults:async()=>window.mediaDefaults??{},saveCloudProviderDefaults:async patch=>{window.mediaDefaults=patch}};
      localStorage.clear();sessionStorage.clear();rememberViewedChat('previous');
      window.render=(active=true,sessionId='empty')=>root.render(<div><textarea defaultValue=""/><CasualSuggestions active={active} sessionId={sessionId} projects={[{id:"invoice",name:"invoice-website"}]} onWorkspace={id=>window.workspace=id} groups={[{sessions:[{id:'previous',title:'Previous conversation'}]}]} onContinue={id=>window.continued=id} onTask={run=>window.selectedRun=run} onStage={text=>window.staged=text}/></div>);
      window.tasks=()=>root.render(<ToastProvider><TasksView initialRun={window.run}/></ToastProvider>);
    ` }, bundle: true, loader: { '.png':'dataurl' }, outfile: path.join(dir, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.resolve('dist/assets');
    const css = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(dir, 'index.html'), `<html data-theme="dark"><head>${css.map(name => `<link rel="stylesheet" href="${pathToFileURL(path.join(assets, name)).href}">`).join('')}<link rel="stylesheet" href="fixture.css"><style>html,body,#root{height:100%;margin:0}*{transition:none!important}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await browser.loadFile(path.join(dir, 'index.html'));
    await browser.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(resolve=>setTimeout(resolve,100));
      const until=async(fn,label)=>{for(let i=0;i<40;i++){if(fn())return;await tick()}throw Error(label)};
      const check=(value,label)=>{if(!value)throw Error(label)};
      window.render();await until(()=>document.querySelectorAll('.casual-empty-suggestions button').length===3,'Rows unavailable');
      const buttons=[...document.querySelectorAll('.casual-empty-suggestions button')];
      check(buttons[0].textContent.includes('Previous conversation'),'Actual recent chat title');buttons[0].click();check(window.continued==='previous','Chat navigation');
      check(buttons[1].textContent.includes('Continue working on invoice-website'),'Workspace label');buttons[1].click();check(window.workspace==='invoice','Workspace page navigation');check(window.continued==='previous','Workspace does not open a chat');
      check(buttons[2].textContent.includes('Failed'),'Failed status visible');buttons[2].click();check(window.selectedRun.id==='run-1','Task navigation without saved chat');
      for (const status of ['completed','failed','interrupted']) {
        window.selectedRun=null;window.run={...window.run,status,sessionId:'task-chat'};
        window.dispatchEvent(new Event('focus'));await tick();await tick();
        [...document.querySelectorAll('.casual-empty-suggestions button')].find(button=>button.textContent.includes('Daily summary')).click();
        check(window.continued==='task-chat','Task opens saved chat for '+status);
        check(window.selectedRun===null,'Saved task chat bypasses tasks page for '+status);
        window.continued=null;
      }

      window.render(true,'next-empty');await tick();
      const rotated=[...document.querySelectorAll('.casual-empty-suggestions button')];check(rotated.length===3,'At most three rows');check(rotated[0].textContent.includes('Continue working on invoice-website'),'New chat rotates');rotated.find(button=>button.textContent.includes('Generate an image')).click();await tick();check(window.staged==='Generate an image of ','Image prompt staged only');check(window.mediaDefaults.default_image_provider_id==='image','Configured provider selected when no default exists');
      const input=document.querySelector('textarea');input.value='My draft';input.dispatchEvent(new Event('input',{bubbles:true}));await tick();check(document.querySelector('.casual-empty-suggestions button').checkVisibility(),'Suggestions remain while typing');
      input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));await tick();check(document.querySelector('.casual-empty-suggestions button').checkVisibility(),'Suggestions remain when cleared');
      window.render(false);await tick();check(window.subscriptions===0,'Inactive pane unsubscribes');const calls=window.calls;window.dispatchEvent(new Event('focus'));await tick();check(window.calls===calls,'Inactive pane does not refresh');
      window.tasks();await until(()=>document.querySelector('[data-run-id="run-1"]'),'Task results open');
      check(document.querySelector('[aria-label="Results task"]').value==='task-1','Task filter selected');check(document.querySelector('[data-run-id="run-1"]').dataset.highlighted==='true','Requested run highlighted');check(document.querySelector('[data-run-id="run-1"]').textContent.includes('No saved chat'),'Run details without chat');
    })()`);
    console.log('Context rows, navigation, draft visibility, inactive cleanup, and task-result targeting passed.');
  } finally { browser.destroy(); await fs.rm(dir, { recursive: true, force: true }); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
