// Real BrowserPane React UI + Electron bridge, with a minimal chat context fixture.
const { app, BrowserWindow, nativeImage } = require('electron');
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
  await require('esbuild').build({ stdin: { contents: `import React from 'react'; import {setAppearance} from './src/lib/appearance.mjs'; window.fixtureAppearance=setAppearance; import {createRoot} from 'react-dom/client'; import BrowserPane, {BrowserDock,BrowserHeader} from './src/components/browser/BrowserPane.jsx'; import BrowserLiveCard from './src/components/browser/BrowserLiveCard.jsx'; createRoot(document.getElementById('root')).render(<BrowserPane docked><div style={{display:"flex",flexDirection:"column",height:"100dvh"}}><header id="fixture-chrome" style={{height:50,flexShrink:0}}><button id="toggle" onClick={()=>window.dispatchEvent(new Event('continuum:toggle-browser'))}>Browser</button><p>App tabs</p></header><BrowserHeader><header id="fixture-chat-header" style={{height:50,flexShrink:0}}>Chat header</header></BrowserHeader><BrowserDock active={true}><BrowserLiveCard sessionId="chat-a" running={true} active={true}/><dialog id="modal">Activity</dialog></BrowserDock></div></BrowserPane>);`, resolveDir: root, loader: 'jsx' }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'),
    plugins: [{ name: 'fixture-chat-context', setup(build) {
      build.onResolve({ filter: /TabContext\.jsx$/ }, () => ({ path: 'chat-context', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `import {useState,useEffect} from 'react'; export function useTabs(){ const [id,setId]=useState('chat-a'); useEffect(()=>{const change=e=>setId(e.detail); window.addEventListener('fixture:chat',change); return ()=>window.removeEventListener('fixture:chat',change);},[]);return {activeTab:{view:'chat',sessionId:id}};}`, resolveDir: root }));
    } }], logLevel: 'silent' });
  fs.writeFileSync(path.join(directory, 'preload.cjs'), `const {contextBridge,ipcRenderer}=require('electron'); contextBridge.exposeInMainWorld('continuumBrowser',{...Object.fromEntries(['create','present','close','action','list','frame','shortcuts','layout','history'].map(name=>[name,input=>ipcRenderer.invoke('browser-pane:'+name,input)])),subscribe:callback=>{const change=(_,data)=>callback({type:'changed',...data}), open=(_,data)=>callback({type:'open',...data}), shortcut=(_,data)=>callback({type:'shortcut',...data});ipcRenderer.on('browser-pane:changed',change);ipcRenderer.on('browser-pane:open',open);ipcRenderer.on('browser-pane:shortcut',shortcut);return ()=>{ipcRenderer.removeListener('browser-pane:changed',change);ipcRenderer.removeListener('browser-pane:open',open);ipcRenderer.removeListener('browser-pane:shortcut',shortcut);};}});`);
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fs.readFileSync(path.join(directory, 'fixture.js'))); }
    if (req.url === '/app.css') { res.setHeader('Content-Type','text/css'); return res.end(fs.readdirSync(path.join(root,'dist/assets')).filter(name=>name.endsWith('.css')).map(name=>fs.readFileSync(path.join(root,'dist/assets',name),'utf8')).join('\n')); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(fs.readFileSync(path.join(directory, 'fixture.css'))); }
    if (req.url === '/fixture-download') { res.setHeader('Content-Disposition','attachment; filename=fixture.txt'); return res.end('fixture download'); }
    if (req.url === '/slowproject') return setTimeout(()=>res.end('<h1>Slow</h1>'),1500);
    if (req.url === '/test-icon.svg') { res.setHeader('Content-Type','image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>'); }
    if (req.url === '/project') { res.setHeader('Content-Type', 'text/html'); return res.end('<title>Local project</title><link rel="icon" href="/test-icon.svg"><h1>Project</h1><input aria-label="Name">'); }
    res.setHeader('Content-Type', 'text/html'); res.end('<html data-theme="dark" data-appearance="flat"><link rel="stylesheet" href="/app.css"><style>:root{--text-primary:#eee;--bg-primary:#19232c;--bg-secondary:#273541;--border:#586574;--accent:#d6b16b}body{margin:0;background:#19232c;color:#eee}button,input,select{color:inherit}button{cursor:pointer}</style><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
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
    await win.loadURL(url); await until('!!document.querySelector("#toggle")', 'React did not mount');
    await js('document.querySelector("#toggle").click()'); await until('!!document.querySelector("aside:not([hidden])")', 'Pane did not open');
    assert.ok(await js('Math.abs(document.querySelector("aside").getBoundingClientRect().width-innerWidth*0.4)<2'), 'Default browser pane must occupy 40% of the app');
    assert.ok(await js('document.querySelector("aside").getBoundingClientRect().top>=document.querySelector("#fixture-chrome").getBoundingClientRect().bottom'), 'Browser must start below app chrome');
    assert.ok(await js('document.querySelector("#fixture-chrome").getBoundingClientRect().width===innerWidth'), 'App header must retain full width');
    service.create = ((native) => input => native({...input,url:input.url==='https://www.google.com'?url+'/project':input.url}))(service.create);
    await js('document.querySelector(".work-panel-tools button").click()');
    await until('!document.querySelector(".work-panel-home")','Browser launcher did not open');
    await js(`const field=document.querySelector('[aria-label="Address or search"]'); const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; setter.call(field,${JSON.stringify(url + '/project')});field.dispatchEvent(new Event('input',{bubbles:true}));`);
    await new Promise(resolve => setTimeout(resolve, 50));
    await js('document.querySelector("form").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))');
    await until('document.querySelector("[role=tab]")?.textContent.includes("Local project")', 'Manual browsing did not load');
    await until('document.querySelector(".browser-pane-tab-label > img:first-child")?.naturalWidth === 32', 'Website favicon missing before title');
    const shield = `document.querySelector('[aria-label="Block ads and trackers"]')`;
    for (const expected of ['false','true']) {
      await js(shield + '.click()');
      await until(shield + '.getAttribute("aria-pressed") === "' + expected + '"', 'Shield toggle did not update');
    }
    assert.equal(await js('getComputedStyle(document.querySelector("#browser-controls")).display'), 'none', 'Browser controls must start hidden');
    assert.equal(await js('document.querySelectorAll(".browser-pane button[title]").length'),0,'Work panel buttons have no native titles');
    assert.equal(await js(`document.querySelector('[aria-label="Address or search"]').closest('.text-field-frame').classList.contains('material-well')`),true,'URL uses shared TextField material');
    await js(`document.querySelector('[aria-label="Address or search"]').focus()`);
    assert.equal(await js(`getComputedStyle(document.querySelector('[aria-label="Address or search"]')).outlineStyle`),'none','URL has no added focus outline');
    await js(`document.querySelector('button[aria-label^="Work panel menu"]').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))`);
    await new Promise(resolve=>setTimeout(resolve,400));
    assert.equal(await js('document.querySelectorAll("[role=tooltip]").length'),0,'Work panel hover tooltips suppressed');
    // A fixed marker detects double-scaling of the native emulated viewport.
    const markedView = win.contentView.children.find(view=>view.webContents?.getURL()===url+'/project');
    await markedView.webContents.executeJavaScript("window.open('/project','fixtureLogin'); true",true);
    await until('document.querySelectorAll(".browser-pane-tab")[1]?.dataset.active==="true"','Native popup did not become active');
    await js('document.querySelectorAll(".browser-pane-tab-close")[1].click()');
    await until('document.querySelectorAll(".browser-pane-tab").length===1 && document.querySelector(".browser-pane-tab").dataset.active==="true"','Opener did not regain selection');
    await markedView.webContents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<div id="capture-marker" style="position:fixed;left:200px;top:100px;width:80px;height:60px;background:rgb(255,0,0);z-index:99999"></div>')`);
    await new Promise(resolve=>setTimeout(resolve,120));
    const capture = await service.frame({id:service.list({sessionId:'chat-a'})[0].id,sessionId:'chat-a',overlayPreview:true});
    const captured = nativeImage.createFromDataURL(capture.url);
    const captureSize = captured.getSize(), nativeSize = markedView.getBounds();
    const layoutWidth = await markedView.webContents.executeJavaScript('innerWidth');
    assert.equal(captureSize.width,nativeSize.width,'Backdrop must capture visible width, not logical emulated width');
    assert.equal(captureSize.height,nativeSize.height,'Backdrop must capture visible height');
    const pixels = captured.toBitmap(); let minRedX=Infinity,maxRedX=-1;
    for(let y=0;y<captureSize.height;y++) for(let x=0;x<captureSize.width;x++) {
      const i=(y*captureSize.width+x)*4;
      if(pixels[i+2]>240 && pixels[i+1]<15 && pixels[i]<15){minRedX=Math.min(minRedX,x);maxRedX=Math.max(maxRedX,x);}
    }
    const displayScale=nativeSize.width/layoutWidth;
    assert.ok(Math.abs(minRedX-200*displayScale)<3, 'Backdrop preserves marker position: '+minRedX+' expected '+200*displayScale);
    assert.ok(Math.abs(maxRedX-minRedX+1-80*displayScale)<3, 'Backdrop preserves marker size');
    await markedView.webContents.executeJavaScript(`window.dropdownEvents={resize:0,visibility:0};addEventListener('resize',()=>dropdownEvents.resize++);document.addEventListener('visibilitychange',()=>dropdownEvents.visibility++);`);
    const surfaceBefore = await js('document.querySelector(".browser-pane-surface").getBoundingClientRect().top');
    await js(`document.querySelector('[aria-label="Toggle browser controls"]').click()`);
    assert.ok(await js('document.querySelector(".browser-pane-tabs").getBoundingClientRect().height<=40'), 'Compact tab row');
    assert.equal(await js('document.querySelector(".browser-pane-surface").getBoundingClientRect().top'),surfaceBefore,'Floating controls must not move website');
    await until('!!document.querySelector(".browser-overlay-preview")','Native website preview missing behind floating controls');
    await until('!!document.querySelector(".browser-overlay-preview")?.complete','Backdrop is decoded');
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(markedView.getVisible(),true,'Dropdown must not hide/wake the native compositor');
    assert.equal(markedView.getBounds().width,nativeSize.width,'Dropdown keeps native viewport width');
    assert.equal(markedView.getBounds().height,nativeSize.height,'Dropdown keeps native viewport height');
    for (const appearance of ['flat','skeu']) {
      await js(`fixtureAppearance(${JSON.stringify(appearance)})`);
      assert.equal(await js('document.querySelector(".browser-pane-surface").getBoundingClientRect().top'),surfaceBefore,appearance+' popup keeps website geometry');
      fs.writeFileSync('/tmp/continuum-work-panel-'+appearance+'.png',(await win.webContents.capturePage()).toPNG());
    }
    await js(`fixtureAppearance('flat')`);
    assert.equal(await js('document.querySelectorAll(".browser-tab-dot").length'),0,'Browser tab dots removed');
    await js(`document.querySelector('[aria-label="Toggle browser controls"]').click()`);
    await until('!document.querySelector(".browser-overlay-preview")','Backdrop did not clear after native restoration');
    await js(`document.querySelector('button[aria-label^="Work panel menu"]').click()`);
    await until('!!document.querySelector(".select-field-menu") && !!document.querySelector(".browser-overlay-preview")?.complete','Menu backdrop did not mount');
    await js(`document.querySelector('button[aria-label^="Work panel menu"]').click()`);
    await until('!document.querySelector(".browser-overlay-preview")','Menu backdrop did not clear');
    const dropdownEvents=await markedView.webContents.executeJavaScript('dropdownEvents');
    assert.equal(dropdownEvents.visibility,0,'Opening/closing controls must not change page visibility');
    assert.equal(dropdownEvents.resize,0,'Opening/closing controls must not resize the website');
    // Dock remount/reload may briefly have no layout rectangle. Both bridge
    // sides must hide the native website, then recover when measurement returns.
    await js(`window.fixtureNoSurface=true; const nativeRect=HTMLElement.prototype.getBoundingClientRect; HTMLElement.prototype.getBoundingClientRect=function(){return window.fixtureNoSurface&&this.classList.contains('browser-pane-surface')?undefined:nativeRect.call(this)};window.dispatchEvent(new Event('resize'));`);
    await new Promise(resolve=>setTimeout(resolve,60));
    assert.equal(await js('!!document.querySelector(".browser-pane-notice")'),false,'Unmounted surface must not show bounds errors');
    assert.doesNotThrow(()=>service.present({id:service.list({sessionId:'chat-a'})[0].id,sessionId:'chat-a',bounds:null}));
    await js(`window.fixtureNoSurface=false;window.dispatchEvent(new Event('resize'));`);
    await new Promise(resolve=>setTimeout(resolve,60));
    assert.equal(service.list({ sessionId: 'chat-a' }).length, 1);
    const id = service.list({ sessionId: 'chat-a' })[0].id;
    await js(`window.dispatchEvent(new CustomEvent('continuum:open-browser',{detail:{sessionId:'chat-a',html:'<title>Built-in HTML fixture</title><button onclick="document.body.dataset.clicked=1">Test HTML</button><script>window.htmlWorked=42</script>'}}))`);
    await until('document.querySelectorAll("[role=tab]").length===2 && [...document.querySelectorAll("[role=tab]")].some(t=>t.textContent.includes("Built-in HTML fixture"))','Run HTML did not load in built-in browser');
    const htmlId=service.list({sessionId:'chat-a'}).find(t=>t.id!==id).id;
    const htmlView=win.contentView.children.find(v=>v.webContents?.getURL().startsWith('data:text/html;charset=utf-8,'));
    assert.ok(htmlView,'HTML must use isolated data document');
    assert.equal(await htmlView.webContents.executeJavaScript('window.htmlWorked'),42);
    await htmlView.webContents.executeJavaScript('document.querySelector("button").click()');
    assert.equal(await htmlView.webContents.executeJavaScript('document.body.dataset.clicked'),'1');
    assert.equal(await htmlView.webContents.executeJavaScript('typeof require'),'undefined');
    assert.equal(await htmlView.webContents.executeJavaScript(`fetch(${JSON.stringify(url+'/project')}).then(()=>false,()=>true)`),true,'HTML preview network must remain blocked');
    await js(`window.continuumBrowser.close({id:${JSON.stringify(htmlId)},sessionId:'chat-a'})`);
    await until('document.querySelectorAll("[role=tab]").length===1','HTML fixture did not close');

    const nativeCreate=service.create; service.create=input=>nativeCreate({...input,url:input.url==='https://www.google.com'?url+'/project':input.url});
    await js('window.appTabKeyEvents=0;window.addEventListener("keydown",e=>{if(e.ctrlKey&&["t","w","PageDown","PageUp"].includes(e.key))window.appTabKeyEvents++})');
    await js(`document.querySelector('[aria-label="Address or search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'t',ctrlKey:true,bubbles:true,cancelable:true}))`);
    await until('!!document.querySelector(".work-panel-home")','Ctrl T must open launcher');
    await js('document.querySelector(".work-panel-tools button").click()');
    await until('document.querySelectorAll("[role=tab]").length===2','Browser launcher failed');
    assert.equal(await js('window.appTabKeyEvents'),0,'Browser key must not reach app tabbar');
    const secondId=service.list({sessionId:'chat-a'}).find(t=>t.id!==id).id;
    await new Promise(r=>setTimeout(r,200));
    const secondPage=win.contentView.children.find(v=>v.webContents?.getURL()===url+'/project' && v.getVisible());
    secondPage.webContents.focus();
    secondPage.webContents.sendInputEvent({type:'keyDown',keyCode:'PageUp',modifiers:['control']});
    await until(`document.querySelector('[role=tab][aria-selected=true]')===document.querySelectorAll('[role=tab]')[0]`,'Website Ctrl PageUp failed');
    await js(`document.querySelector('aside').dispatchEvent(new KeyboardEvent('keydown',{key:'PageDown',ctrlKey:true,bubbles:true,cancelable:true}))`);
    await until(`document.querySelector('[role=tab][aria-selected=true]')===document.querySelectorAll('[role=tab]')[1]`,'Browser Ctrl PageDown failed');
    await js(`document.querySelector('aside').dispatchEvent(new KeyboardEvent('keydown',{key:'w',ctrlKey:true,bubbles:true,cancelable:true}))`);
    await until('document.querySelectorAll("[role=tab]").length===1','Browser Ctrl W failed');
    assert.equal(service.list({sessionId:'chat-a'})[0].id,id);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'b',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))`);
    await until('document.querySelector("aside").hidden','Browser toggle binding did not hide');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'b',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))`);
    await until('!document.querySelector("aside").hidden','Browser toggle binding did not show');

    await js(`window.continuumBrowser.create({id:'selection-second',sessionId:'chat-a',url:${JSON.stringify(url+'/project')}})`);
    await until('document.querySelectorAll("[role=tab]").length===2','Second browser tab missing');
    await js('document.querySelectorAll("[role=tab]")[1].click()');
    await new Promise(r=>setTimeout(r,100));
    let selected = await service.agent({operation:'tabs'},{sessionId:'chat-a'});
    assert.equal(selected.active_tab_id,'selection-second');
    assert.equal(selected.tabs.find(t=>t.active).id,'selection-second');
    assert.equal(selected.tabs[0].active,false,'First tab must not imply active');
    await js('document.querySelectorAll("[role=tab]")[0].click()');
    await new Promise(r=>setTimeout(r,100));
    selected = await service.agent({operation:'tabs'},{sessionId:'chat-a'}); assert.equal(selected.active_tab_id,id);
    await js(`window.continuumBrowser.close({id:'selection-second',sessionId:'chat-a'})`);

    await js('window.dispatchEvent(new CustomEvent("fixture:chat",{detail:"chat-b"}))');
    await until('document.querySelectorAll("[role=tab]").length===0', 'Chat A tabs leaked into Chat B');
    await until('document.querySelector("aside").hidden','Chat B must start with its browser closed');
    await service.agent({ operation: 'open', url: url + '/project' }, { sessionId: 'chat-b' });
    await until('document.querySelectorAll("[role=tab]").length===1', 'Agent tab did not appear in owning chat');
    await js('window.dispatchEvent(new CustomEvent("fixture:chat",{detail:"chat-a"}))');
    await until(`document.querySelector('[role=tab][aria-selected=true]')?.textContent.includes('Local project')`, 'Chat A selection did not restore');
    await until('!document.querySelector("aside").hidden','Chat A browser visibility did not restore');
    await js('window.retainedPane=document.querySelector("aside")');
    await js(`document.querySelector('[aria-label="Hide work panel"]').click()`);
    await service.agent({ operation: 'inspect', tab_id: id }, { sessionId: 'chat-a' });
    assert.equal(await js('!!document.querySelector("aside:not([hidden])")'), false);
    assert.equal((await service.agent({operation:'tabs'},{sessionId:'chat-a'})).active_tab_id,id,'Hiding pane must preserve selected tab');
    assert.equal(await js('window.retainedPane===document.querySelector("aside")'), true);
    await until('!!document.querySelector(".browser-live-card img")', 'Live preview did not receive a compositor frame');
    fs.writeFileSync('/tmp/continuum-browser-live-card.png', (await win.webContents.capturePage()).toPNG());
    const cardFrames = frames;
    await new Promise(resolve=>setTimeout(resolve,650)); assert.ok(frames>cardFrames, 'Preview did not update live');
    await assert.rejects(service.frame({id,sessionId:'chat-b'}), /another chat/);
    await new Promise(resolve=>setTimeout(resolve,100)); const beforePresents=presents;
    for(let i=0;i<12;i++) { await js('document.querySelector("#toggle").append(document.createTextNode("."))'); await new Promise(resolve=>setTimeout(resolve,30)); }
    assert.equal(presents-beforePresents,0, 'Unrelated chat mutations still send presentation IPC');
    console.log('PERFORMANCE: 12 unrelated DOM updates -> 0 native presentation calls (previously 12)');

    await js('document.querySelector(".browser-live-card").click()');
    await until('!!document.querySelector("aside:not([hidden])")', 'Preview click did not reopen its browser tab');
    await until('!document.querySelector(".browser-live-card")', 'Preview did not disappear when its browser tab was shown');
    const stoppedFrames=frames; await new Promise(resolve=>setTimeout(resolve,650)); assert.equal(frames,stoppedFrames);
    const guests = win.contentView.children.filter(v=>v.webContents && v.webContents!==win.webContents);
    const page = guests.find(v=>v.getVisible() && v.webContents.getURL()===url+'/project');
    assert.ok(!guests.some(v=>v.getVisible() && v.webContents.getURL().startsWith('data:')), 'Idle tab must not show takeover shield');
    assert.equal(await js(`!!document.querySelector('[aria-label="Take control"]')`),false,'Idle toolbar must hide takeover');
    win.setSize(1920,1080);
    fs.writeFileSync('/tmp/continuum-work-panel-compact.png',(await win.webContents.capturePage()).toPNG());
    await js(`document.querySelector('[aria-label="Expand work panel"]').click()`);
    await until('document.querySelector(".browser-pane-surface").getBoundingClientRect().width>1800','Expanded browser did not resize');
    assert.ok(await js('document.querySelector("aside").getBoundingClientRect().top===document.querySelector("#fixture-chrome").getBoundingClientRect().bottom && document.querySelector("#fixture-chrome").getBoundingClientRect().width===innerWidth'), 'Expanded browser must preserve app chrome and reclaim chat header height');
    assert.ok(await js('document.querySelector(".browser-chat-header").hidden'), 'Expanded browser must hide chat header');
    assert.ok(await js('Math.abs(document.querySelector(".browser-pane-actions").getBoundingClientRect().right-document.querySelector("aside").getBoundingClientRect().right)<12'), 'Expanded controls must align to right edge');
    assert.ok(await js('Math.abs(document.querySelector("#browser-navigation").getBoundingClientRect().top-document.querySelector(".browser-pane-tabs").getBoundingClientRect().top)<2'), 'Expanded URL and tabs share one row');
    await new Promise(r=>setTimeout(r,150));
    await service.agent({operation:'inspect',tab_id:id},{sessionId:'chat-a'});
    const expanded = await page.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})');
    assert.equal(expanded.width,page.getBounds().width,'Expanded native surface must not retain 1440 width');
    assert.equal(expanded.height,page.getBounds().height,'Expanded page must fill native height');
    // Rapid successive native presentations must apply the newest bounds.
    service.present({id,bounds:{x:0,y:150,width:1500,height:600}});
    service.present({id,bounds:{x:0,y:150,width:1800,height:800}});
    await service.agent({operation:'inspect',tab_id:id},{sessionId:'chat-a'});
    assert.deepEqual(await page.webContents.executeJavaScript('[innerWidth,innerHeight]'),[1800,800]);
    await js(`document.querySelector('[aria-label="Restore work panel split view"]').click()`);
    await until('!document.querySelector(".browser-chat-header").hidden','Chat header must return after restoring split view');
    await new Promise(r=>setTimeout(r,200));
    const state = await page.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})');
    assert.ok(Math.abs(state.height * page.getBounds().width/state.width-page.getBounds().height)<3, 'Desktop page must fill native height');
    const slow = service.agent({operation:'navigate',tab_id:id,url:url+'/slowproject'},{sessionId:'chat-a'});
    const stopped = assert.rejects(slow,/cancelled|interrupted|ERR_ABORTED/i);
    await new Promise(r=>setTimeout(r,80));
    const overlay = win.contentView.children.find(v=>v.webContents && v.getVisible() && v.webContents.getURL().startsWith('data:'));
    assert.ok(overlay, 'Only active tab must have a native input shield');
    service.guestInput(page.webContents,'takeover'); assert.equal(service.list({sessionId:'chat-a'})[0].paused,false,'Website cannot claim overlay takeover');
    await overlay.webContents.executeJavaScript('document.querySelector("button").click()');
    await until(`!!document.querySelector('[aria-label="Allow agent control"]')`,'Overlay takeover failed');
    await stopped;
    assert.equal(overlay.getVisible(),false);
    page.webContents.focus();
    page.webContents.sendInputEvent({type:'keyDown',keyCode:'+',modifiers:['control']});
    page.webContents.sendInputEvent({type:'keyUp',keyCode:'+',modifiers:['control']});
    await until('document.querySelector(".browser-zoom-reset")?.textContent==="110%"','Ctrl plus zoom failed');
    page.webContents.sendInputEvent({type:'mouseWheel',x:100,y:100,deltaY:120,modifiers:['control'],canScroll:true});
    await until('document.querySelector(".browser-zoom-reset")?.textContent==="120%"','Ctrl wheel zoom failed');
    const downloadOptions = new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Download handler did not run')),4000);
      page.webContents.session.once('will-download',(event,item)=>{clearTimeout(timer);const options=item.getSaveDialogOptions();event.preventDefault();resolve(options);});
    });
    page.webContents.downloadURL(url+'/fixture-download');
    const chooser=await downloadOptions;
    assert.equal(chooser.title,'Save downloaded file');
    assert.equal(path.basename(chooser.defaultPath),'fixture.txt','Actual Electron download must ask for destination with the filename');
    const noOverflow=await page.webContents.executeJavaScript('document.documentElement.scrollWidth<=innerWidth+2');assert.ok(noOverflow);
    page.webContents.sendInputEvent({type:'keyDown',keyCode:'-',modifiers:['control']});
    page.webContents.sendInputEvent({type:'keyUp',keyCode:'-',modifiers:['control']});
    await until('document.querySelector(".browser-zoom-reset")?.textContent==="110%"','Ctrl minus zoom failed');
    assert.equal(await js('(()=>{const e=document.querySelector(".browser-pane-controls");return getComputedStyle(e).flexWrap})()'),'nowrap');
    await js(`if(document.querySelector('[aria-label="Toggle browser controls"]').getAttribute('aria-expanded')!=='true')document.querySelector('[aria-label="Toggle browser controls"]').click()`);
    await js(`document.querySelector('[aria-label="Toggle browser controls"]').click()`);
    await until('getComputedStyle(document.querySelector("#browser-controls")).display==="none"','Control row toggle did not hide controls');
    await js(`document.querySelector('[aria-label="Toggle browser controls"]').click()`);
    await until('getComputedStyle(document.querySelector("#browser-controls")).display!=="none"','Control row toggle did not restore controls');
    await js(`document.querySelector('button[aria-label="Website viewport"]').click()`);
    await until(`!![...document.querySelectorAll('[role="option"]')].find(button=>button.textContent.includes('Mobile'))`,'Viewport select did not open');
    await js(`[...document.querySelectorAll('[role="option"]')].find(button=>button.textContent.includes('Mobile')).click()`);
    await until(`document.querySelector('[aria-label="Viewport width"]').value==='390'`,'Mobile preset did not apply');
    await page.webContents.executeJavaScript("document.documentElement.style.background='#234567'");
    const toggleControls = () => js(`document.querySelector('[aria-label="Toggle browser controls"]').click()`);
    const toggleMenu = () => js(`document.querySelector('button[aria-label^="Work panel menu"]').click()`);
    await toggleControls();
    await until('getComputedStyle(document.querySelector(".browser-pane-surface")).backgroundColor==="rgb(35, 69, 103)"','Page color missing from margins');
    const mobile = page.getBounds();
    const area = await js('document.querySelector(".browser-pane-surface").getBoundingClientRect().toJSON()');
    assert.ok(mobile.width<=390 && Math.abs(mobile.x+mobile.width/2-area.x-area.width/2)<=1,'Mobile viewport centered');
    for (const toggle of [toggleMenu,toggleControls]) {
      await toggle();
      await until('!!document.querySelector(".browser-overlay-preview")?.complete','Missing mobile preview');
      const preview = await js('document.querySelector(".browser-overlay-preview").getBoundingClientRect().toJSON()');
      for(const dim of ['x','y','width','height']) assert.ok(Math.abs(preview[dim]-mobile[dim])<=1,'Mobile preview matches '+dim);
      if(toggle===toggleMenu) {
        await toggle();
        await until('!document.querySelector(".browser-overlay-preview")','Menu did not close');
      }
    }
    await js(`document.querySelector('.browser-view-heading button').click()`);
    assert.equal(await js('!!document.querySelector(".browser-view-badge")'),false,'No viewport reset beside URL');
    await js(`document.querySelector('button[aria-label^="Work panel menu"]').click()`);
    await js(`[...document.querySelectorAll('[role="option"]')].find(button=>/address bar/.test(button.textContent)).click()`);
    assert.equal(await js('document.querySelector("#browser-navigation").hidden'),true);
    await js(`document.querySelector('button[aria-label^="Work panel menu"]').click()`);
    await js(`[...document.querySelectorAll('[role="option"]')].find(button=>/address bar/.test(button.textContent)).click()`);
    assert.equal(await js('document.querySelector("#browser-navigation").hidden'),false);
    await js(`const permission=document.createElement('div');permission.id='fixture-permission';permission.setAttribute('role','alertdialog');permission.textContent='Allow browser?';document.body.append(permission);`);
    await new Promise(r=>setTimeout(r,100));
    assert.ok(win.contentView.children.filter(v=>v.webContents && v.webContents!==win.webContents).every(v=>!v.getVisible()),'Permission alertdialog must not be covered by website');
    await js('document.querySelector("#fixture-permission").remove()');
    await new Promise(r=>setTimeout(r,100));
    assert.ok(page.getVisible(),'Website must return after permission closes');
    await js('document.querySelector("#modal").showModal()');
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.ok(win.contentView.children.filter(view => view.webContents && view.webContents !== win.webContents).every(view => !view.getVisible()));
    await js('document.querySelector("#modal").close()');
    await new Promise(resolve => setTimeout(resolve, 80));
    const screenshot = await win.webContents.capturePage();
    fs.writeFileSync('/tmp/continuum-browser-phase2-ui.png', screenshot.toPNG());
    service.storageMaintenance(true);
    assert.throws(()=>service.action({id,action:'reload'}),/cleanup/);
    await assert.rejects(service.agent({operation:'tabs'},{sessionId:'chat-a'}),/cleanup/);
    service.storageMaintenance(false);
    const storageReport = await service.storageInspect();
    assert.ok(storageReport.sites.some(site=>site.origin===url),'Website storage must include browser origins');
    assert.ok(storageReport.profileBytes>0,'Browser profile size must be measured');
    const tabsBeforeReload = service.list({sessionId:'chat-a'}).map(tab=>tab.id);
    await win.reload();
    await until('!!document.querySelector("#toggle") && !!document.querySelector("[role=tab]")','Browser tabs did not restore after app reload');
    assert.deepEqual(service.list({sessionId:'chat-a'}).map(tab=>tab.id),tabsBeforeReload);
    assert.equal((await service.agent({operation:'tabs'},{sessionId:'chat-a'})).active_tab_id,id);
    assert.equal(service.list({sessionId:'chat-b'}).length,1,'Other chat tabs must survive reload');
    const savedTabs=require('../src/main/workPanelStore').createWorkPanelStore(database.db).readBrowser();
    assert.ok(savedTabs.tabs.some(tab=>tab.id===id));
    assert.ok(!savedTabs.tabs.some(tab=>tab.id==='selection-second'),'Closed tabs must not reappear');
    await js('if(document.querySelector("aside").hidden)document.querySelector("#toggle").click()');
    await until('!!document.querySelector("aside:not([hidden])")','Browser did not reopen for close-all');
    await js(`localStorage.setItem('continuum.keyboardShortcuts',JSON.stringify({browser:'Ctrl+Shift+y'}));window.dispatchEvent(new Event('continuum:shortcuts-changed'));`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'y',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))`);
    await until('document.querySelector("aside").hidden','Custom browser toggle binding failed');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'y',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))`);
    await until('!document.querySelector("aside").hidden','Custom browser toggle binding did not restore pane');
    await js(`document.querySelector('aside').dispatchEvent(new KeyboardEvent('keydown',{key:'w',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))`);
    await until('document.querySelectorAll("[role=tab]").length===0','Browser close-all failed');
    assert.equal(service.list({sessionId:'chat-b'}).length,1,'Browser close-all must preserve other chat tabs');
    const workingCreate=service.create;
    service.create=()=>{throw new Error('Could not open this website.');};
    await js(`window.dispatchEvent(new CustomEvent('continuum:open-browser',{detail:{sessionId:'chat-a',url:'https://example.com'}}))`);
    await until(`document.querySelector('.browser-pane-notice')?.textContent==='Could not open this website.'`,'Creation error must be readable without IPC details');
    assert.equal(await js('document.querySelectorAll("[role=tab]").length'),0,'Failed creation must remove its placeholder');
    await js('window.dispatchEvent(new CustomEvent("fixture:chat",{detail:"chat-b"}))');
    await until('document.querySelectorAll("[role=tab]").length===1','Chat B did not restore');
    assert.equal(await js('!!document.querySelector(".browser-pane-notice")'),false,'Chat A errors must not appear in Chat B');
    service.create=workingCreate;
    console.log('PASS: real React browser pane, manual browsing, chat-specific tabs/selection, background agent updates, hidden operation and modal layering');
  } finally { service.dispose(); win.destroy(); server.closeAllConnections(); server.close(); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
