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
  window.renderMode=mode=>root.render(<ToastProvider><ChatHistory key={mode} mode={mode} showRecents={mode==='casual'} workspaceId={mode==='workspace'?'p':null} groups={[{folder_name:'Example folder',sessions:[{id:'pin',title:'Pinned example',is_pinned:1,project_id:mode==='workspace'?'p':null}],totalCount:1}]} onLoad={id=>window.loaded=id} onNew={()=>{}} onAction={async(kind,id)=>window.calls.push({kind,id})} /></ToastProvider>);
  window.renderMode('casual');`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,outfile:path.join(dir,'app.js'),loader:{'.css':'empty','.png':'dataurl'}});
  await fs.writeFile(path.join(dir,'index.html'),'<style>svg{width:14px;height:14px}button{font-size:12px}body{margin:0}</style><div id="root"></div><script src="app.js"></script>');
  await win.loadFile(path.join(dir,'index.html'));
  await win.webContents.executeJavaScript(`(async()=>{
   const tick=()=>new Promise(r=>setTimeout(r,80));
   const check=(v,m)=>{if(!v)throw Error(m)};
   for(const mode of ['casual','workspace']) {
    window.renderMode(mode); await tick();
    const section=document.querySelector('[aria-label="Pinned chats"]');
    check(section,mode+': pinned section visible');
    check(document.querySelector('[aria-label="Saved chats"]').firstElementChild===section,'pins above recent/folders');
    check(section.querySelectorAll('.history-chat-row').length===1,'one pinned copy');
    check(document.querySelector('[aria-label="Example folder"] .history-chat-row'),'original folder membership retained');
    const heading=section.querySelector('button'); heading.click(); await tick();
    check(!section.querySelector('.history-chat-row'),'collapse hides pins'); heading.click(); await tick();
    section.querySelector('button[aria-label="Pinned example"]').click(); await tick();
    check(window.loaded==='pin','pinned chat opens');
    section.querySelector('button[aria-haspopup="listbox"]').click(); await tick();
    const unpin=[...document.querySelectorAll('[role="option"]')].find(n=>n.textContent.includes('Unpin'));
    check(unpin,'Unpin action visible'); unpin.click(); await tick();
    check(window.calls.at(-1)?.kind==='Unpin' && window.calls.at(-1)?.id==='pin','unpin dispatched immediately');
    check(!document.querySelector('dialog'),'no confirmation dialog for unpin');
   }
  })()`);
  console.log('Casual and workspace pinned folders: placement, original membership, collapse, opening, and immediate Unpin passed.');
 } finally {win.destroy();await fs.rm(dir,{recursive:true,force:true});}
 app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
