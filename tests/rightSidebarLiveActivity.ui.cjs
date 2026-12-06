const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sidebar-live-'));
  const win = new BrowserWindow({ show: true, width: 800, height: 1200, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {ToastProvider} from 'react-toast-master';
      import RightSidebar from './src/components/RightSidebar.jsx';
      import {ViewActivity} from './src/context/ViewActivity.jsx';
      import {runDesktopChat} from './src/lib/desktopChat.mjs';
      let listener, resolveRun, request;
      window.chatAPI = {onEvent: fn => {listener=fn;return()=>{listener=null}}, run: args => {request=args;return new Promise(resolve=>{resolveRun=resolve})}};
      window.api = {getEffectiveSettings:async()=>({effective:{},overrides:{}}),getSamplingParams:async()=>({params:{},overrides:{}})};
      const old = {id:'old',type:'tool_call',toolName:'git_status',status:'complete'};
      function Fixture(){
        const [messages,setMessages]=useState([]),[streaming,setStreaming]=useState(false);
        window.begin = variant => {
          setMessages([{id:1,role:'assistant',executionSteps:variant?[old]:[],...(variant?{variants:[{executionSteps:[old]},{executionSteps:[]}],active_variant_index:1}:{})}]);
          setStreaming(true);
          window.runPromise = runDesktopChat({sessionId:'chat',modelId:'model',messages:[],onExecutionSteps:steps=>setMessages(rows=>rows.map(row=>row.variants?{...row,variants:[row.variants[0],{executionSteps:steps}]}:{...row,executionSteps:steps}))}).then(()=>setStreaming(false));
        };
        window.emit = steps => listener({requestId:request.requestId,type:'step-update',executionSteps:steps});
        window.finish = async steps => {resolveRun({executionSteps:steps,text:'Done'});await window.runPromise};
        return <ViewActivity active><RightSidebar open isWorkspace sessionId="chat" modelId="model" agents={[]} runtime={{messages,streaming}} /></ViewActivity>;
      }
      createRoot(document.getElementById('root')).render(<ToastProvider><Fixture/></ToastProvider>);
    ` }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'app.js') });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="app.js"></script>');
    await win.loadFile(path.join(directory, 'index.html'));
    win.focus();
    await win.webContents.executeJavaScript(`(async()=>{
      const wait=()=>new Promise(r=>setTimeout(r,100));
      const check=(value,message)=>{if(!value)throw Error(message)};
      for(let i=0;i<30&&!document.querySelector('#controls-activity');i++)await wait();
      const panel=document.querySelector('#controls-activity');
      check(panel, 'activity panel mounted: '+document.body.textContent.slice(0,500));
      for(const variant of [false,true]){
        window.begin(variant);await wait();
        check(panel===document.querySelector('#controls-activity'),'panel stays mounted');
        check(panel.textContent.includes('No tool calls in this chat yet.'),'new run starts empty');
        for(const status of ['preparing','running','complete','error']){
          window.emit([{id:'live',type:'tool_call',toolName:'git_sync',status}]);await wait();
          check(panel.textContent.includes('Sync remote'),'live tool name updates');
          check(panel.textContent.includes(status),'live tool status updates: '+status);
        }
        await window.finish([{id:'final',type:'tool_call',toolName:'git_commit',status:'complete'}]);await wait();
        check(panel.textContent.includes('Git commit'),'final activity updates without switching chats');
        check(panel.textContent.includes('Idle'),'completed run is idle');
      }
    })()`);
    console.log('PASS: mounted sidebar follows live normal/regenerated tool steps, status transitions, and completion.');
  } finally { win.destroy(); await fs.rm(directory, {recursive:true,force:true}); }
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
