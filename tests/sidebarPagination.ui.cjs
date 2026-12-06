const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on("window-all-closed",()=>{});
app.whenReady().then(async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'folder-actions-ui-'));
 const win=new BrowserWindow({show:false,width:1200,height:2400,webPreferences:{sandbox:true}});
 try {
  await esbuild.build({stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client'; import ChatHistory from './src/components/ChatHistory.jsx'; import {ToastProvider} from 'react-toast-master';
  localStorage.removeItem('chat-folder-collapsed');
  const root=createRoot(document.getElementById('root'));
  window.calls=[]; const rows=Array.from({length:51},(_,i)=>({id:'chat-'+String(100-i).padStart(3,'0'),title:'Chat '+i,last_active_at:'2026-12-06T00:00:00Z'}));
  window.api={}; window.memoryPalace={getFolderPage:async options=>{window.calls.push(options);await new Promise(resolve=>{window.releasePage=resolve});return {sessions:[rows[50]],hasMore:false}}};
  window.renderMode=mode=>root.render(<ToastProvider><ChatHistory key={mode} mode={mode} workspaceId={mode==='workspace'?'p':null} groups={[{folder_name:'Example folder',sessions:rows.slice(0,50),totalCount:51}]} onLoad={()=>{}} onNew={()=>{}} onAction={async()=>{}} /></ToastProvider>);
  window.renderMode('casual');`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,outfile:path.join(dir,'app.js'),loader:{'.css':'empty','.png':'dataurl'}});
  await fs.writeFile(path.join(dir,'index.html'),'<style>svg{width:14px;height:14px}button{font-size:12px}body{margin:0}</style><div id="root"></div><script src="app.js"></script>');
  await win.loadFile(path.join(dir,'index.html'));
  await win.webContents.executeJavaScript(`(async()=>{
   const tick=()=>new Promise(r=>setTimeout(r,80));
   const check=(v,m)=>{if(!v)throw Error(m)};
   for(const mode of ['casual','workspace']) {
    window.renderMode(mode); await tick();
    const before=window.calls.length;
    check(document.querySelectorAll('.history-chat-row').length===50,mode+': first 50 chats only, got '+document.querySelectorAll('.history-chat-row').length+' '+document.body.textContent.slice(0,500));
    const button=[...document.querySelectorAll('button')].find(n=>n.textContent==='Load more');
    check(button, mode+': load more present');
    check(window.calls.length===before,'no prefetch');
    button.click(); await tick();
    check(button.disabled && button.getAttribute('aria-busy')==='true', 'loading disables button and exposes busy state');
    check(button.querySelector('.animate-spin') && button.textContent.includes('Loading'), 'spinner appears while backend is pending');
    window.releasePage(); await tick();
    check(window.calls.length===before+1,'click fetches backend page');
    check(window.calls.at(-1).cursor.id==='chat-051','cursor is the last loaded row');
    check(window.calls.at(-1).projectId===(mode==='workspace'?'p':null),'correct backend scope');
    check(document.querySelectorAll('.history-chat-row').length===51,'remaining chat appended');
    check(![...document.querySelectorAll('button')].some(n=>n.textContent==='Load more'),'button removed after last page');
    window.renderMode(mode); await tick();
    check(document.querySelectorAll('.history-chat-row').length===51,'parent rerender retains fetched rows');
   }
  })()`);
  console.log('Casual and workspace folder pagination: first 50, on-demand backend fetch, cursor/scope, append, final button removal and rerender retention passed.');
 } finally {win.destroy();await fs.rm(dir,{recursive:true,force:true});}
 app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
