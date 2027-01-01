// Real BrowserPane React UI + Electron bridge, with a minimal chat context fixture.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-browser-ui-'));
app.setPath('userData', path.join(directory, 'profile'));
setTimeout(() => { console.error('UI fixture deadline exceeded'); app.exit(1); }, 30000).unref();
app.whenReady().then(async () => {
  const root = path.resolve(__dirname, '..');
  await require('esbuild').build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import BrowserPane, {BrowserDock,BrowserHeader} from './src/components/browser/BrowserPane.jsx'; import BrowserLiveCard from './src/components/browser/BrowserLiveCard.jsx'; createRoot(document.getElementById('root')).render(<BrowserPane docked><div style={{display:"flex",flexDirection:"column",height:"100dvh"}}><header id="fixture-chrome" style={{height:50,flexShrink:0}}><button id="toggle" onClick={()=>window.dispatchEvent(new Event('continuum:toggle-browser'))}>Browser</button><p>App tabs</p></header><BrowserHeader><header id="fixture-chat-header" style={{height:50,flexShrink:0}}>Chat header</header></BrowserHeader><BrowserDock active={true}><BrowserLiveCard sessionId="chat-a" running={true} active={true}/><dialog id="modal">Activity</dialog></BrowserDock></div></BrowserPane>);`, resolveDir: root, loader: 'jsx' }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'),
    plugins: [{ name: 'fixture-chat-context', setup(build) {
      build.onResolve({ filter: /TabContext\.jsx$/ }, () => ({ path: 'chat-context', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `import {useState,useEffect} from 'react'; export function useTabs(){ const [id,setId]=useState('chat-a'); useEffect(()=>{const change=e=>setId(e.detail); window.addEventListener('fixture:chat',change); return ()=>window.removeEventListener('fixture:chat',change);},[]);return {activeTab:{view:'chat',sessionId:id}};}`, resolveDir: root }));
    } }], logLevel: 'silent' });
  fs.writeFileSync(path.join(directory, 'preload.cjs'), `const {contextBridge,ipcRenderer}=require('electron'); contextBridge.exposeInMainWorld('api',{
    listChatAttachments:sessionId=>ipcRenderer.invoke('fixture:list',sessionId),
    previewChatDocument:input=>ipcRenderer.invoke('fixture:document',input),
    previewAttachment:input=>ipcRenderer.invoke('fixture:media',input)
  });contextBridge.exposeInMainWorld('continuumBrowser',{...Object.fromEntries(['create','present','close','action','list','frame','shortcuts','layout','history'].map(name=>[name,input=>ipcRenderer.invoke('browser-pane:'+name,input)])),subscribe:callback=>{const change=(_,data)=>callback({type:'changed',...data}), open=(_,data)=>callback({type:'open',...data}), shortcut=(_,data)=>callback({type:'shortcut',...data});ipcRenderer.on('browser-pane:changed',change);ipcRenderer.on('browser-pane:open',open);ipcRenderer.on('browser-pane:shortcut',shortcut);return ()=>{ipcRenderer.removeListener('browser-pane:changed',change);ipcRenderer.removeListener('browser-pane:open',open);ipcRenderer.removeListener('browser-pane:shortcut',shortcut);};}});`);
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fs.readFileSync(path.join(directory, 'fixture.js'))); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(fs.readFileSync(path.join(directory, 'fixture.css'))); }
    if (req.url === '/fixture-download') { res.setHeader('Content-Disposition','attachment; filename=fixture.txt'); return res.end('fixture download'); }
    if (req.url === '/slowproject') return setTimeout(()=>res.end('<h1>Slow</h1>'),1500);
    if (req.url === '/project') { res.setHeader('Content-Type', 'text/html'); return res.end('<title>Local project</title><h1>Project</h1><input aria-label="Name">'); }
    res.setHeader('Content-Type', 'text/html'); res.end('<html><style>:root{--text-primary:#eee;--bg-primary:#19232c;--bg-secondary:#273541;--border:#586574;--accent:#d6b16b}body{margin:0;background:#19232c;color:#eee}button,input,select{color:inherit}button{cursor:pointer}</style><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const win = new BrowserWindow({ width: 1300, height: 900, webPreferences: { preload: path.join(directory, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const database = require('../src/main/db'); database.initDatabase(path.join(directory,'database')); database.db.prepare("INSERT INTO sessions(id) VALUES ('chat-a'),('chat-b')").run();
  const files = require('../src/main/workPanelFiles');
  const store = require('../src/main/attachmentStore');
  const sessions = require('../src/main/sessionManager');
  const {ipcMain} = require('electron');
  ipcMain.handle('fixture:list', (_,id) => files.list(id));
  ipcMain.handle('fixture:document', (_,input) => files.preview(input));
  ipcMain.handle('fixture:media', (_,input) => store.preview(input.attachment,input.sessionId,input.thumbnail));
  const browser = require('../src/main/browserPane'); browser.attach(win);
  const service = browser.getService(); let presents=0, frames=0; const nativePresent=service.present, nativeFrame=service.frame; service.present=input=>{presents++;return nativePresent(input);}; service.frame=input=>{frames++;return nativeFrame(input);};
  win.webContents.on('console-message', event => { if (event.level === 'error') console.error('renderer:', event.message); });
  const js = async code => { try { return await win.webContents.executeJavaScript(code); } catch (error) { console.error('Failed UI evaluation:', code); throw error; } };
  const until = async (code, message) => { const end = Date.now() + 5000; while (Date.now() < end) { if (await js(code)) return; await new Promise(resolve => setTimeout(resolve, 40)); } throw new Error(message); };
  try {
    await win.loadURL(url); await until('!!document.querySelector("#toggle")','React did not mount');
    await js('document.querySelector("#toggle").click()');
    await until('!!document.querySelector(".work-panel-home")','Work panel home missing');
    assert.equal(await js('[...document.querySelectorAll(".work-panel-tools button:disabled")].length'),0);
    const sessionId = 'chat-a';
    const clip = await js(`(async () => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.fillStyle = "teal";
      context.fillRect(0,0,300,150);
      const stream = canvas.captureStream(10);
      const recorder = new MediaRecorder(stream, {mimeType:'video/webm'});
      const result = new Promise(resolve => recorder.ondataavailable = async event =>
        resolve([...new Uint8Array(await event.data.arrayBuffer())]));
      recorder.start();
      context.fillStyle = 'steelblue';
      context.fillRect(0,0,300,150);
      await new Promise(resolve => setTimeout(resolve, 300));
      recorder.stop();
      stream.getTracks().forEach(track => track.stop());
      return result;
    })()`);
    const data = {
      'note.txt': '<b>Plain text</b>',
      'page.pdf': await win.webContents.printToPDF({}),
      'photo.png': (await win.webContents.capturePage()).toPNG(),
      'movie.webm': Buffer.from(clip),
    };
    const drafts = await store.stage(Object.entries(data).map(([name,bytes])=>{
      const nativePath=path.join(directory,name);
      fs.writeFileSync(nativePath,bytes);
      return {nativePath};
    }),{sessionId});
    sessions.saveMessage(sessionId,'user','Files',drafts);
    const rows = files.list(sessionId);
    assert.equal(rows.length,4);
    assert.equal(files.list('chat-b').length,0);
    await assert.rejects(files.preview({sessionId:'chat-b',id:rows[0].id}),/owned/);
    await js("window.dispatchEvent(new Event('chat-files-changed'))");
    await until('document.querySelectorAll(".work-panel-home li").length===4','Missing files');
    await until('document.querySelectorAll(".work-file-card img").length===2','Image and video thumbnails');
    for (const name of ['photo.png','movie.webm']) {
      await js(`document.querySelector('.work-panel-home button[aria-label$="${name}"]').click()`);
      await until('!!document.querySelector("dialog[open]")','Media viewer missing');
      await js(`document.querySelector('[aria-label="Close media viewer"]').click()`);
    }
    for (const name of ['note.txt','page.pdf']) {
      await js(`document.querySelector('.work-panel-home button[aria-label$="${name}"]').click()`);
      await until(name==='note.txt' ? 'document.querySelector(".work-file pre")?.textContent==="<b>Plain text</b>"' : 'document.querySelector(".work-file img")?.naturalWidth>0','Document preview missing: '+name);
      await js(`document.querySelector('[aria-label="Close ${name}"]').click()`);
      await until('document.querySelectorAll(".work-panel-home li").length===4','Return from file');
    }
    const submitAddress = async value => {
      await js(`{
        const field=document.querySelector('[aria-label="Address or search"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(value)});
        field.dispatchEvent(new Event('input',{bubbles:true}));
      }`);
      await js(`document.querySelector('#browser-navigation').requestSubmit()`);
    };
    assert.equal(await js(`!!document.querySelector('[aria-label="New work panel tab"]')`), false);
    fs.copyFileSync(path.join(directory,'photo.png'), path.join(directory,'Screenshot with spaces.png'));
    fs.writeFileSync(path.join(directory,'local.html'),'<h1>Local HTML</h1>');
    for (const name of ['Screenshot with spaces.png','local.html','note.txt']) {
      const file = path.join(directory,name);
      await submitAddress(file);
      await until(`document.querySelector('[role=tab]')?.textContent.includes('${name}')`, 'Local tab missing: '+name);
      const deadline = Date.now()+4000;
      while (service.list({sessionId})[0]?.loading && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,30));
      const tab = service.list({sessionId})[0];
      assert.equal(tab.url,require('node:url').pathToFileURL(file).href);
      assert.equal(tab.loading,false);
      assert.equal(tab.error,'');
      await js(`document.querySelector('[aria-label="New work panel tab"]').click()`);
      await until('!!document.querySelector(".work-panel-home")','Plus must return to Home');
      await js(`document.querySelector('[aria-label="Close ${name}"]').click()`);
      await until('!document.querySelector("[role=tab]")','Close local tab');
    }
    await submitAddress(url+'/project');
    await until('document.querySelector("[role=tab]")?.textContent.includes("Local project")','Website did not load');
    await js(`document.querySelector('[aria-label="Work panel home"]').click()`);
    await until('document.querySelectorAll(".work-panel-sites button").length===1','Recent site missing');
    await until('document.querySelector(".work-panel-home") && !window.continuumBrowser.shown','Home missing');
    assert.equal(service.list({sessionId:'chat-a'}).length,1);
    await js(`document.querySelector('[aria-label="Hide work panel"]').click()`);
    await js('document.querySelector("#toggle").click()');
    await until('document.querySelector("aside:not([hidden]) .work-panel-home")','Reopening lost home');
    await win.reload();
    await until('document.querySelector("aside:not([hidden]) .work-panel-home")','Reload lost panel state');
    assert.equal(service.list({sessionId:'chat-a'}).length,1);
    await js("window.dispatchEvent(new CustomEvent('fixture:chat',{detail:'chat-b'}))");
    await until('document.querySelector("aside[hidden]")','Another chat inherited panel visibility');
    await js("window.dispatchEvent(new CustomEvent('fixture:chat',{detail:'chat-a'}))");
    await until('document.querySelector("aside:not([hidden]) .work-panel-home")','Returning lost home');
    console.log('Work panel launcher and reload UI PASS');
  } catch(error) {console.error(error);win.destroy();server.close();app.exit(1);return;}
  win.destroy();server.close();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
