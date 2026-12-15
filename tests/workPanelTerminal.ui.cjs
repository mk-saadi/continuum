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
  fs.writeFileSync(path.join(directory, 'preload.cjs'), `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('workTerminal',{...Object.fromEntries(['list','create','read','write','resize','close','start'].map(method=>[method,input=>ipcRenderer.invoke('work-terminal:'+method,input)])),subscribe:callback=>{const handle=(_,event)=>callback(event);ipcRenderer.on('work-terminal:event',handle);return()=>ipcRenderer.removeListener('work-terminal:event',handle);}}); contextBridge.exposeInMainWorld('continuumBrowser',{...Object.fromEntries(['create','present','close','action','list','frame','shortcuts','layout','history'].map(name=>[name,input=>ipcRenderer.invoke('browser-pane:'+name,input)])),subscribe:callback=>{const change=(_,data)=>callback({type:'changed',...data}), open=(_,data)=>callback({type:'open',...data}), shortcut=(_,data)=>callback({type:'shortcut',...data});ipcRenderer.on('browser-pane:changed',change);ipcRenderer.on('browser-pane:open',open);ipcRenderer.on('browser-pane:shortcut',shortcut);return ()=>{ipcRenderer.removeListener('browser-pane:changed',change);ipcRenderer.removeListener('browser-pane:open',open);ipcRenderer.removeListener('browser-pane:shortcut',shortcut);};}});`);
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fs.readFileSync(path.join(directory, 'fixture.js'))); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(fs.readFileSync(path.join(directory, 'fixture.css'))); }
    if (req.url === '/fixture-download') { res.setHeader('Content-Disposition','attachment; filename=fixture.txt'); return res.end('fixture download'); }
    if (req.url === '/slowproject') return setTimeout(()=>res.end('<h1>Slow</h1>'),1500);
    if (req.url === '/project') { res.setHeader('Content-Type', 'text/html'); return res.end('<title>Local project</title><h1>Project</h1><input aria-label="Name">'); }
    res.setHeader('Content-Type', 'text/html'); res.end('<html><style>:root{--text-primary:#eee;--bg-primary:#19232c;--bg-secondary:#273541;--border:#586574;--accent:#d6b16b}*{box-sizing:border-box}body{margin:0;background:#19232c;color:#eee}button,input,select{color:inherit}button{cursor:pointer}</style><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const win = new BrowserWindow({ width: 1300, height: 900, webPreferences: { preload: path.join(directory, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const database = require('../src/main/db'); database.initDatabase(path.join(directory,'database')); database.db.prepare("INSERT INTO sessions(id) VALUES ('chat-a'),('chat-b')").run();
  const browser = require('../src/main/browserPane'); browser.attach(win);
  const service = browser.getService(); let presents=0, frames=0; const nativePresent=service.present, nativeFrame=service.frame; service.present=input=>{presents++;return nativePresent(input);}; service.frame=input=>{frames++;return nativeFrame(input);};
  win.webContents.on('console-message', event => { if (event.level === 'error') console.error('renderer:', event.message); });
  const js = async code => { try { return await win.webContents.executeJavaScript(code); } catch (error) { console.error('Failed UI evaluation:', code); throw error; } };
  const until = async (code, message) => { const end = Date.now() + 5000; while (Date.now() < end) { if (await js(code)) return; await new Promise(resolve => setTimeout(resolve, 40)); } throw new Error(message); };
  try {
    await win.loadURL(url);await until('!!document.querySelector("#toggle")','UI did not mount');
    await js('document.querySelector("#toggle").click()');
    await until('!!document.querySelector(".work-panel-home")','Home missing');
    await js(`[...document.querySelectorAll('.work-panel-tools button')].find(button=>button.textContent.trim()==='Terminal').click()`);
    await until('!!document.querySelector(".xterm-helper-textarea")','Terminal tab did not open');
    const terminal=await js("window.workTerminal.list({sessionId:'chat-a'}).then(items=>items[0])");
    assert.equal(terminal.cwd,'/');
    await until('document.activeElement?.classList.contains("xterm-helper-textarea")','Terminal did not focus');
    await until('document.querySelector(".xterm-screen").getBoundingClientRect().height>0','Terminal did not measure its rows');
    assert.ok(await js('(()=>{const screen=document.querySelector(".xterm-screen").getBoundingClientRect(),container=document.querySelector(".work-terminal-emulator").getBoundingClientRect();return screen.bottom<=container.bottom-parseFloat(getComputedStyle(document.querySelector(".work-terminal-emulator")).paddingBottom)+1})()'),'Terminal rows extend below split-view container');
    for(const height of [700,707,714,721]) {
      win.setSize(1100,height);await new Promise(resolve=>setTimeout(resolve,100));
      assert.ok(await js('(()=>{const screen=document.querySelector(".xterm-screen").getBoundingClientRect(),container=document.querySelector(".work-terminal-emulator").getBoundingClientRect();return screen.bottom<=container.bottom-parseFloat(getComputedStyle(document.querySelector(".work-terminal-emulator")).paddingBottom)+1})()'),'Terminal rows clip after split-view resize at '+height);
    }
    await js(`document.querySelector('[aria-label="Expand work panel"]').click()`);
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.ok(await js('document.querySelector(".xterm-screen").getBoundingClientRect().bottom<=document.querySelector(".work-terminal-emulator").getBoundingClientRect().bottom+1'),'Expanded terminal must fit');
    await js(`document.querySelector('[aria-label="Restore work panel split view"]').click()`);
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.ok(await js('document.querySelector(".xterm-screen").getBoundingClientRect().bottom<=document.querySelector(".work-terminal-emulator").getBoundingClientRect().bottom+1'),'Restoring split view must refit terminal');
    await js('document.querySelector(".xterm-helper-textarea").focus()');
    for(const background of ['#f3f4f6','#0d1117']) {
      await js(`document.documentElement.style.setProperty('--terminal',${JSON.stringify(background)});document.documentElement.style.setProperty('--terminal-text',${JSON.stringify(background==='#f3f4f6'?'#575b60':'#bfbdb6')})`);
      await new Promise(resolve=>setTimeout(resolve,60));
      assert.ok(await js('getComputedStyle(document.querySelector(".xterm-viewport")).backgroundColor===getComputedStyle(document.querySelector(".work-terminal")).backgroundColor'),'Terminal bottom viewport must match theme '+background);
    }
    await win.webContents.insertText("printf '\\nKEY''BOARD_EXECUTED\\n'");
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Return'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Return'});
    await until('document.querySelector(".xterm-rows").textContent.includes("KEYBOARD_EXECUTED")','Typing did not execute in shell');
    await js(`window.appShortcutHits=0;window.addEventListener('keydown',event=>{if(event.ctrlKey&&event.key==='w')window.appShortcutHits++});document.querySelector('.xterm-helper-textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'w',ctrlKey:true,bubbles:true,cancelable:true}));`);
    assert.equal(await js('window.appShortcutHits'),0,'Shell keys leaked into app chat tab shortcuts');
    await js(`window.workTerminal.write(${JSON.stringify({id:terminal.id,sessionId:"chat-a",data:"sleep 0.3; printf '\\nHIDDEN_OUTPUT\\n'\r"})})`);
    await js(`document.querySelector('[aria-label="Hide work panel"]').click()`);
    await new Promise(resolve=>setTimeout(resolve,400));
    await js('document.querySelector("#toggle").click()');
    await until('document.querySelector(".xterm-rows").textContent.includes("HIDDEN_OUTPUT")','Hidden terminal stopped or lost output');
    await js(`window.dispatchEvent(new CustomEvent('continuum:open-browser',{detail:{sessionId:'chat-a',url:${JSON.stringify(url+'/project')}}}))`);
    await until('document.querySelectorAll("[role=tab]").length===2','Mixed browser/terminal tab strip missing');
    await until('[...document.querySelectorAll("[role=tab]")].some(tab=>tab.textContent.includes("Local project"))','Website did not load');
    assert.equal(await js('!!document.querySelector(".work-terminal")'),false);
    await js(`[...document.querySelectorAll('[role=tab]')].find(tab=>tab.textContent.includes('Terminal')).click()`);
    await until('!!document.querySelector(".work-terminal")','Terminal did not reopen');
    await until("window.continuumBrowser.list({sessionId:'chat-a'}).then(tabs=>tabs.every(tab=>!tab.visible))",'Website must be hidden while terminal is selected');
    await js("window.dispatchEvent(new CustomEvent('fixture:chat',{detail:'chat-b'}))");
    await until('document.querySelectorAll("[role=tab]").length===0','Terminal leaked to another chat');
    await js("window.dispatchEvent(new CustomEvent('fixture:chat',{detail:'chat-a'}))");
    await until('!!document.querySelector(".work-terminal")','Chat switch lost selected terminal');
    await win.reload();
    await until('!!document.querySelector(".work-terminal")','Reload lost terminal tab selection');
    await until('document.querySelector(".xterm-rows").textContent.includes("KEYBOARD_EXECUTED")','Reload lost terminal output');
    assert.equal((await js("window.workTerminal.list({sessionId:'chat-a'})"))[0].status,'running','Renderer reload must not stop shell');
    fs.writeFileSync('/tmp/continuum-work-terminal-ui.png',(await win.webContents.capturePage()).toPNG());
    await js(`document.querySelector('[aria-label^="Close Terminal"]').click()`);
    await until('!document.querySelector(".work-terminal")','Closing terminal did not remove tab');
    assert.equal((await js("window.workTerminal.list({sessionId:'chat-a'})")).length,0);
    await js("window.dispatchEvent(new CustomEvent('fixture:chat',{detail:'brand-new-chat'}))");
    await until('document.querySelectorAll("[role=tab]").length===0','New chat should have no terminal tabs');
    await js('document.querySelector("#toggle").click()');
    await until('!!document.querySelector("aside:not([hidden]) .work-panel-home")','New chat launcher missing');
    await js(`[...document.querySelectorAll('.work-panel-tools button')].find(button=>button.textContent.trim()==='Terminal').click()`);
    await until('!!document.querySelector(".work-terminal")','Terminal must work before the first chat message or model selection');
    assert.equal(database.db.prepare('SELECT model_id FROM sessions WHERE id=?').get('brand-new-chat').model_id,null);
    assert.equal((await js("window.workTerminal.list({sessionId:'brand-new-chat'})"))[0].cwd,'/');
    console.log('Real terminal UI typing, mixed tabs, shell shortcuts, hiding, chat switching, reload and closing PASS');
  } catch(error){console.error(error);win.destroy();server.closeAllConnections();server.close();app.exit(1);return;}
  win.destroy();server.closeAllConnections();server.close();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
