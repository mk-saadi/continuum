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
  const root=createRoot(document.getElementById('root')); window.actions=[];
  window.renderMode=mode=>root.render(<ToastProvider><ChatHistory key={mode} mode={mode} groups={[{folder_name:'Example folder',sessions:[]},...(window.extraFolder ? [{folder_name:'Other folder',sessions:[]}] : [])]} onLoad={()=>{}} onNew={()=>{}} onAction={async (...args)=>window.actions.push(args)} /></ToastProvider>);
  window.renderMode('casual');`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,outfile:path.join(dir,'app.js'),loader:{'.css':'empty','.png':'dataurl'}});
  await fs.writeFile(path.join(dir,'index.html'),'<style>svg{width:14px;height:14px}button{font-size:12px}body{margin:0}</style><div id="root"></div><script src="app.js"></script>');
  await win.loadFile(path.join(dir,'index.html'));
  await win.webContents.executeJavaScript(`(async()=>{
   const tick=()=>new Promise(r=>setTimeout(r,80));
   const check=(v,m)=>{if(!v)throw Error(m)};
   for(const mode of ['casual','workspace']) {
    window.renderMode(mode);await tick();
    const trigger=()=>document.querySelector('button[aria-label^="Actions for folder Example folder"]');
    check(trigger(),mode+': folder actions exist');
    trigger().click();await tick();
    check([...document.querySelectorAll('[role=option]')].some(n=>n.textContent==='Rename'), mode+': rename menu open: '+document.body.textContent);
    [...document.querySelectorAll('[role=option]')].find(n=>n.textContent==='Rename').click();await tick();
    check(document.querySelector('dialog input').value==='Example folder',mode+': rename prefilled');
    document.querySelector('[aria-label="Close dialog"]').click();await tick();
    trigger().click();await tick();
    [...document.querySelectorAll('[role=option]')].find(n=>n.textContent==='Delete').click();await tick();
    const dialog=document.querySelector('dialog');
    check(dialog.textContent.includes('all chats within it')&&dialog.textContent.includes('cannot be undone'),mode+': permanent deletion warning');
    check(window.actions.length===(mode==='casual'?0:1),'no deletion before confirmation');
    dialog.querySelector('form').requestSubmit();await tick();
    check(window.actions.at(-1)[0]==='Delete Folder'&&window.actions.at(-1)[1]==='Example folder',mode+': confirmation targets folder');
    const heading = () => document.querySelector('.history-folder-heading > button');
    heading().click(); await tick();
    const closed = heading().getAttribute('aria-expanded') === 'false';
    check(JSON.parse(localStorage.getItem('chat-folder-collapsed')).includes('Example folder') === closed, 'folder state written to localStorage');
    window.renderMode(mode + '-remount'); await tick();
    check((heading().getAttribute('aria-expanded') === 'false') === closed, 'folder state restored on remount');

   }
   window.extraFolder = true;
   for (const mode of ['casual', 'workspace']) {
    window.renderMode(mode); await tick();
    const folder = name => document.querySelector('section[aria-label="' + name + '"]');
    const transfer = new DataTransfer();
    folder('Example folder').querySelector('.history-folder-heading').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
    const target = folder('Other folder'); const rect = target.getBoundingClientRect();
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: rect.bottom - 1 }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: rect.bottom - 1 }));
    folder('Example folder').querySelector('.history-folder-heading').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
    await tick();
    const order = () => [...document.querySelectorAll('.history-folder')].map(n => n.getAttribute('aria-label'));
    check(order().indexOf('Example folder') > order().indexOf('Other folder'), mode + ': drop reorders folders');
    check(JSON.parse(localStorage.getItem('chat-folder-order')).indexOf('Example folder') > JSON.parse(localStorage.getItem('chat-folder-order')).indexOf('Other folder'), 'order persisted');
    window.renderMode(mode + '-reorder-remount'); await tick();
    check(order().indexOf('Example folder') > order().indexOf('Other folder'), 'order restored after remount');
   }
  })()`);
  console.log('Casual and workspace folder menus, rename prefill, deletion warning, confirmation and persisted folder state and drag ordering passed.');
 } finally {win.destroy();await fs.rm(dir,{recursive:true,force:true});}
 app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
