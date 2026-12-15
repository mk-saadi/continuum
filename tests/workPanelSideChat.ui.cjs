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
  await require('esbuild').build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import BrowserPane, {BrowserDock,BrowserHeader} from './src/components/browser/BrowserPane.jsx'; import ChatInputBar from './src/components/ChatInputBar.jsx'; createRoot(document.getElementById('root')).render(<BrowserPane docked><div style={{display:"flex",flexDirection:"column",height:"100dvh"}}><header id="fixture-chrome" style={{height:50,flexShrink:0}}><button id="toggle" onClick={()=>window.dispatchEvent(new Event('continuum:toggle-browser'))}>Browser</button><p>App tabs</p></header><BrowserHeader><header id="fixture-chat-header" style={{height:50,flexShrink:0}}>Chat header</header></BrowserHeader><BrowserDock active={true} modelControls={{models:[{id:"fixture-model",name:"Fixture model"},{id:"other-model",name:"Other model"}],engines:[{modelPath:"fixture-model",isLoaded:true},{modelPath:"other-model",isLoaded:true}],cloudProviders:[]}}><div id="main-composer"><ChatInputBar sessionId="chat-a" onSubmit={()=>{window.mainSubmitted=true}} canSubmit={true}/></div><dialog id="modal">Activity</dialog></BrowserDock></div></BrowserPane>);`, resolveDir: root, loader: 'jsx' }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'),
    plugins: [{ name: 'fixture-chat-context', setup(build) {
      build.onResolve({ filter: /TabContext\.jsx$/ }, () => ({ path: 'chat-context', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `import {useState,useEffect} from 'react'; export function useTabs(){ const [id,setId]=useState('chat-a'); useEffect(()=>{const change=e=>setId(e.detail); window.addEventListener('fixture:chat',change); return ()=>window.removeEventListener('fixture:chat',change);},[]);return {activeTab:{view:'chat',sessionId:id,modelId:'fixture-model'}};}`, resolveDir: root }));
    } }], logLevel: 'silent' });
  fs.writeFileSync(path.join(directory, 'preload.cjs'), `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('workSideChat',Object.fromEntries(['list','create','read','send','cancel','close','draft','settings','capabilities','attach','removeAttachment','approve','answer'].map(method=>[method,input=>ipcRenderer.invoke('work-side-chat:'+method,input)])));contextBridge.exposeInMainWorld('workTerminal',{...Object.fromEntries(['list','create','read','write','resize','close','start'].map(method=>[method,input=>ipcRenderer.invoke('work-terminal:'+method,input)])),subscribe:callback=>{const handle=(_,event)=>callback(event);ipcRenderer.on('work-terminal:event',handle);return()=>ipcRenderer.removeListener('work-terminal:event',handle);}}); contextBridge.exposeInMainWorld('continuumBrowser',{...Object.fromEntries(['create','present','close','action','list','frame','shortcuts','layout','history'].map(name=>[name,input=>ipcRenderer.invoke('browser-pane:'+name,input)])),subscribe:callback=>{const change=(_,data)=>callback({type:'changed',...data}), open=(_,data)=>callback({type:'open',...data}), shortcut=(_,data)=>callback({type:'shortcut',...data});ipcRenderer.on('browser-pane:changed',change);ipcRenderer.on('browser-pane:open',open);ipcRenderer.on('browser-pane:shortcut',shortcut);return ()=>{ipcRenderer.removeListener('browser-pane:changed',change);ipcRenderer.removeListener('browser-pane:open',open);ipcRenderer.removeListener('browser-pane:shortcut',shortcut);};}});`);
  const assetDir=path.join(root,'dist/assets'),assetNames=fs.readdirSync(assetDir);
  const appStyles=assetNames.filter(name=>name.endsWith('.css')).map(name=>`<link rel="stylesheet" href="/assets/${name}">`).join('');
  let completionRequest=null;
  const richAnswer='Fixture side answer\n\n```js\nconst sameRenderer = true;\n```\n\n```json:timeline\n'+JSON.stringify({title:'Side milestones',events:[{date:'Now',title:'Shared renderer',status:'current'}]})+'\n```\n\njson:choices: '+JSON.stringify({question:'Which option?',options:[{label:'Side option'}]});
  const server = http.createServer((req, res) => {
    if(req.url==='/v1/chat/completions'){let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{completionRequest=JSON.parse(body);res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({choices:[{message:{role:'assistant',content:richAnswer}}],usage:{prompt_tokens:20,completion_tokens:4,total_tokens:24}}));});return;}
    if(req.url.startsWith('/assets/')&&assetNames.includes(req.url.slice(8))){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'font/woff2');return res.end(fs.readFileSync(path.join(assetDir,req.url.slice(8))));}
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fs.readFileSync(path.join(directory, 'fixture.js'))); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(fs.readFileSync(path.join(directory, 'fixture.css'))); }
    if (req.url === '/fixture-download') { res.setHeader('Content-Disposition','attachment; filename=fixture.txt'); return res.end('fixture download'); }
    if (req.url === '/slowproject') return setTimeout(()=>res.end('<h1>Slow</h1>'),1500);
    if (req.url === '/project') { res.setHeader('Content-Type', 'text/html'); return res.end('<title>Local project</title><h1>Project</h1><input aria-label="Name">'); }
    res.setHeader('Content-Type', 'text/html'); res.end('<html data-theme="dark" data-style="skeu" data-appearance="skeu">'+appStyles+'<style>:root{--text-primary:#eee;--bg-primary:#19232c;--bg-secondary:#273541;--border:#586574;--accent:#d6b16b}*{box-sizing:border-box}body{margin:0;background:#19232c;color:#eee}button,input,select{color:inherit}button{cursor:pointer}</style><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const win = new BrowserWindow({ width: 1300, height: 900, webPreferences: { preload: path.join(directory, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const database = require('../src/main/db'); database.initDatabase(path.join(directory,'database')); database.db.prepare("INSERT INTO sessions(id) VALUES ('chat-a'),('chat-b')").run();
  require('../src/main/sessionManager').saveMessage('chat-a','user','Original main question');
  const disposeIpc=require('../src/main/ipcHandlers').registerIpcHandlers({isTrustedSender:event=>event.sender===win.webContents,getEngineConfig:()=>({port:server.address().port,modelPath:'fixture-model',modelMetadata:{},capabilities:{contextLength:32768}})});
  const browser = require('../src/main/browserPane'); browser.attach(win);
  const service = browser.getService(); let presents=0, frames=0; const nativePresent=service.present, nativeFrame=service.frame; service.present=input=>{presents++;return nativePresent(input);}; service.frame=input=>{frames++;return nativeFrame(input);};
  win.webContents.on('console-message', event => { if (event.level === 'error') console.error('renderer:', event.message); });
  const js = async code => { try { return await win.webContents.executeJavaScript(code); } catch (error) { console.error('Failed UI evaluation:', code); throw error; } };
  const until = async (code, message) => { const end = Date.now() + 5000; while (Date.now() < end) { if (await js(code)) return; await new Promise(resolve => setTimeout(resolve, 40)); } throw new Error(message); };
  try {
    await win.loadURL(url);await until('!!document.querySelector("#toggle")','UI missing');
    await js('document.querySelector("#toggle").click()');
    await until('!!document.querySelector(".work-panel-home")','Home missing');
    await js(`[...document.querySelectorAll('.work-panel-tools button')].find(button=>button.textContent.trim()==='Side chat').click()`);
    await until('!!document.querySelector("[data-work-side-chat]")','Side chat missing');
    const owner=await js("window.workSideChat.list({sessionId:'chat-a'}).then(items=>({id:items[0].id,sessionId:'chat-a'}))");
    assert.equal((await js(`window.workSideChat.read(${JSON.stringify(owner)})`)).permissionMode,'ask_approval');
    await js(`window.workSideChat.draft({...${JSON.stringify(owner)},text:'Explain this choice'})`);
    await until(`document.querySelector('[aria-label="Side chat message"]').value==='Explain this choice'`,'Draft missing');
    await js(`document.querySelector('.work-side-chat [aria-label="Send"]').click()`);
    await until('document.querySelector(".work-side-messages").textContent.includes("Fixture side answer")','Inference answer missing');
    await until(`!!document.querySelector('.work-side-chat .rich-timeline')`,'Shared rich renderer missing');
    assert.ok(await js(`document.querySelector('.work-side-chat').textContent.includes('sameRenderer')`),'Shared code block missing');
    assert.equal(await js(`getComputedStyle(document.querySelector('.work-side-message.is-assistant .assistant-markdown')).userSelect`),'text','Assistant reply must allow text selection');
    await js(`document.querySelector('.work-side-chat .rich-choice input').click()`);
    await until(`document.querySelector('.work-side-chat [aria-label="Side chat composer"]').textContent.includes('Selected answers')`,'Rich choice not staged in side composer');
    assert.ok(await js(`!document.querySelector('#main-composer').textContent.includes('Selected answers')`),'Side choices leaked into main composer');
    await js(`document.querySelector('.work-side-chat button[aria-label="Select model"]').click()`);
    await until(`[...document.querySelectorAll('[role="option"]')].some(option=>option.textContent.includes('Other model'))`,'Model choices missing');
    await js(`[...document.querySelectorAll('[role="option"]')].find(option=>option.textContent.includes('Other model')).click()`);
    await until(`window.workSideChat.read(${JSON.stringify(owner)}).then(value=>value.modelId==='other-model')`,'Side model did not change');
    await js(`document.querySelector('.work-side-chat button[aria-label^="Tool permission mode:"]').click()`);
    await until(`[...document.querySelectorAll('[role="option"]')].some(option=>option.textContent.includes('Read Only'))`,'Permission choices missing');
    await js(`[...document.querySelectorAll('[role="option"]')].find(option=>option.textContent.includes('Read Only')).click()`);
    await until(`window.workSideChat.read(${JSON.stringify(owner)}).then(value=>value.permissionMode==='read_only')`,'Side permission mode did not change');
    assert.equal(database.db.prepare('SELECT model_id FROM sessions WHERE id=?').get('chat-a').model_id,null,'Side model changed main chat');
    assert.equal(await js('!!window.mainSubmitted'),false);
    assert.ok(completionRequest.messages[0].content.includes('Original main question'),'Main snapshot missing in inference request');
    assert.equal(completionRequest.tool_choice,'auto');
    assert.ok(completionRequest.tools.some(tool=>tool.function.name==='web_search'));
    assert.ok(!completionRequest.tools.some(tool=>tool.function.name==='spawn_sub_agent'));
    assert.equal((await js(`window.workSideChat.read(${JSON.stringify(owner)})`)).permissionMode,'read_only');
    assert.ok(await js(`!!document.querySelector('.work-side-chat .composer-model-select')`),'Shared model selector missing');
    assert.ok(await js(`document.querySelector('.work-side-chat [aria-label="Side chat message"]').closest('.modern-composer')`),'Shared composer missing');
    await js(`[...document.querySelectorAll('.work-side-message button')].find(button=>button.textContent==='Prepare handoff').click()`);
    await until(`!!document.querySelector('[aria-label="Handoff text"]')`,'Review missing');
    await js(`window.dispatchEvent(new CustomEvent('continuum:side-chat-handoff',{detail:{sessionId:'different-chat',text:'WRONG_PARENT'}}));window.dispatchEvent(new CustomEvent('continuum:side-chat-handoff',{detail:{sessionId:'chat-a',text:'Existing main draft'}}))`);
    await js(`[...document.querySelectorAll('.work-side-handoff button')].find(button=>button.textContent==='Add to main draft').click()`);
    await until('document.querySelector("#main-composer textarea").value.includes("Fixture side answer")','Main draft handoff missing');
    assert.equal(await js('!!window.mainSubmitted'),false,'Handoff must never submit main chat');
    assert.ok(await js('document.querySelector("#main-composer textarea").value.startsWith("Existing main draft\\n\\n")'),'Handoff overwrote existing main draft');
    assert.ok(await js('!document.querySelector("#main-composer textarea").value.includes("WRONG_PARENT")'),'Handoff crossed parent chat');
    assert.equal(database.db.prepare('SELECT count(*) AS n FROM messages').get().n,1,'Side chat wrote main transcript');
    // Exercise follow, reader hold, and explicit return as transcript height changes.
    await js(`const scroll=document.querySelector('.work-side-messages');scroll.scrollTop=scroll.scrollHeight;scroll.dispatchEvent(new Event('scroll'))`);
    await new Promise(resolve=>setTimeout(resolve,80));
    await js(`const spacer=document.createElement('div');spacer.id='scroll-fixture';spacer.style.height='1400px';document.querySelector('.work-side-transcript').append(spacer)`);
    await until(`(()=>{const n=document.querySelector('.work-side-messages');return n.scrollHeight-n.scrollTop-n.clientHeight<2})()`,'Transcript growth did not follow bottom');
    await js(`document.querySelector('.work-side-messages').scrollTop=0`);
    await until(`!!document.querySelector('.work-side-chat [aria-label="Scroll to bottom"]')`,'Return-to-bottom action missing');
    await js(`document.querySelector('#scroll-fixture').style.height='1700px'`);
    await new Promise(resolve=>setTimeout(resolve,150));
    assert.equal(await js(`document.querySelector('.work-side-messages').scrollTop`),0,'Growth pulled the reader away from older content');
    await js(`document.querySelector('.work-side-chat [aria-label="Scroll to bottom"]').click()`);
    await until(`(()=>{const n=document.querySelector('.work-side-messages');return n.scrollHeight-n.scrollTop-n.clientHeight<2})()`,'Return-to-bottom did not resume following');
    await js(`document.querySelector('#scroll-fixture').remove()`);
    await js("window.dispatchEvent(new CustomEvent('fixture:chat',{detail:'chat-b'}))");
    await until('document.querySelector("aside[hidden]")','Other chat inherited panel');
    await js("window.dispatchEvent(new CustomEvent('fixture:chat',{detail:'chat-a'}))");
    await until('document.querySelector(".work-side-messages")?.textContent.includes("Fixture side answer")','Switch lost side chat');
    await win.reload();
    await until('document.querySelector(".work-side-messages")?.textContent.includes("Fixture side answer")','Reload lost side chat');
    const draftKeys=await js('Object.keys(localStorage).filter(key=>key.startsWith("chat_draft_"))');
    assert.ok(!draftKeys.includes('chat_draft_'+owner.id),'Side draft was persisted');
    fs.writeFileSync('/tmp/continuum-side-chat-shared-ui.png',(await win.webContents.capturePage()).toPNG());
    await js(`document.querySelector('.browser-pane-tab .material-tab-close').click()`);
    await until(`window.workSideChat.list({sessionId:'chat-a'}).then(items=>items.length===0)`,'Close kept side chat');
    console.log('Side-chat real IPC inference, mixed tabs, handoff draft, context isolation, chat switch, reload and close PASS');
  } catch(error) {console.error(error);console.error(await js(`JSON.stringify({models:document.querySelector('.work-side-chat .composer-model-select')?.outerHTML,options:[...document.querySelectorAll('[role=option]')].map(item=>item.textContent),alerts:[...document.querySelectorAll('[role=alert]')].map(item=>item.textContent)})`));disposeIpc();win.destroy();server.close();app.exit(1);return;}
  disposeIpc();win.destroy();server.close();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
