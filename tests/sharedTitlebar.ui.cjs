// xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/sharedTitlebar.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const directory = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'shared-titlebar-'));
app.setPath('userData', path.join(directory, 'profile'));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ stdin: { contents: `
      import React from 'react';
      import { ToastProvider } from 'react-toast-master';
      import { createRoot } from 'react-dom/client';
      import { UIStateProvider, ChatSidebarProvider, useLeftSidebar, useRightSidebar, useModalState } from './src/context/UIStateContext.jsx';
      import { TabProvider, useTabs } from './src/context/TabContext.jsx';
      import { Titlebar } from './src/components/main-app/Titlebar.jsx';
      import TabBar from './src/components/TabBar.jsx';
      import Header from './src/components/main-app/Header.jsx';
      import Sidebar from './src/components/Sidebar.jsx';
      import ChatInputBar from './src/components/ChatInputBar.jsx';
      import ContextUsage from './src/components/ContextUsage.jsx';
      localStorage.clear();
      localStorage.setItem('continuum_open_tabs', JSON.stringify({tabs:Array.from({length:12},(_,i)=>({id:'t'+i,sessionId:'s'+i,title:i?'Session '+(i+1):'Improve Work panel',modelId:'qwen',view:'chat',status:'idle'})),activeTabId:'t0'}));
      window.api={}; window.windowAPI={onFullscreenChanged:callback=>{window.fixtureFullscreen=callback;}}; window.workToggles=0;
      window.addEventListener('continuum:toggle-browser',()=>window.workToggles++);
      function Pane({active}) {
        const left=useLeftSidebar(), right=useRightSidebar();
        return <><Header active={active}/>{active && <main className="flex min-h-0 flex-1">
          {left.open && <div id="chat-sidebar" style={{width:250}}><Sidebar groups={[]} isOpen projects={[]} /></div>}
          <section className="flex flex-1 flex-col justify-between p-5 min-w-0"><p>Conversation</p><div id="composer"><ChatInputBar modernComposer sessionId="fixture" canSubmit beforeSend={<ContextUsage palace={{contextTokens:4200,limit:10000}}/>} onSubmit={()=>{}} /></div></section>
          {right.open && <aside id="right-sidebar" style={{width:250}}>Chat controls</aside>}
        </main>}</>;
      }
      function Fixture() {
        const {tabs,activeTabId,activateTab,utilityPage,openUtility}=useTabs();
        window.fixtureSettingsOpen=useModalState().settingsOpen;
        window.switchTab=activateTab; window.openUtility=openUtility;
        return <div className="flex h-screen flex-col"><Titlebar><TabBar/></Titlebar>{tabs.map(tab=><ChatSidebarProvider key={tab.id} tabId={tab.id} sessionId={tab.sessionId}><Pane active={activeTabId===tab.id}/></ChatSidebarProvider>)}</div>;
      }
      createRoot(document.getElementById('root')).render(<ToastProvider><UIStateProvider><TabProvider><Fixture/></TabProvider></UIStateProvider></ToastProvider>);
    `, loader:'jsx', resolveDir:process.cwd() }, bundle:true, jsx:'automatic', outfile:path.join(directory,'fixture.js'), loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl'}, define:{'process.env.NODE_ENV':'"test"'} });
    const css = (await fs.readdir('dist/assets')).filter(name=>name.endsWith('.css'));
    await fs.writeFile(path.join(directory,'index.html'),`<html data-theme="dark" data-appearance="flat"><head>${css.map(name=>`<link rel="stylesheet" href="file://${path.resolve('dist/assets',name)}">`).join('')}</head><body><div id="root"></div><script src="fixture.js"></script></body></html>`);
    const errors=[];
    win.webContents.on('console-message', event=>{if(event.level==='error') errors.push(event.message);});
    await win.loadFile(path.join(directory,'index.html'));
    const run=code=>win.webContents.executeJavaScript(code);
    const tick=()=>new Promise(resolve=>setTimeout(resolve,100));
    await tick();
    assert.equal(await run(`document.querySelectorAll('[aria-label="Toggle chat history"]').length`),1);
    assert.equal(await run(`document.querySelectorAll('.app-page-tab').length`),12);
    const click=async label=>{await run(`document.querySelector('[aria-label="${label}"]').click()`);await tick();};
    await click('Toggle chat history');
    assert.equal(errors.length,0,errors.join('\n'));
    assert.equal(await run(`!!document.getElementById('chat-sidebar')`),true);
    assert.equal(await run(`document.querySelectorAll('.sidebar-settings-button').length`),1);
    await click('Toggle chat controls');
    assert.equal(await run(`!!document.getElementById('right-sidebar')`),true);
    await click('Toggle work panel');
    assert.equal(await run('workToggles'),1);
    await run(`switchTab('t1')`); await tick();
    assert.equal(await run(`document.querySelector('[aria-label="Toggle chat controls"]').getAttribute('aria-expanded')`),'false');
    await run(`switchTab('t0')`); await tick();
    assert.equal(await run(`document.querySelector('[aria-label="Toggle chat controls"]').getAttribute('aria-expanded')`),'true');
    const geometry=await run(`(()=>{const rect=s=>document.querySelector(s).getBoundingClientRect();return {left:rect('#titlebar-left-controls').x,pages:rect('.app-tabbar-utilities').x,controls:rect('#titlebar-right-controls').right,windows:rect('.app-window-controls').x,drag:rect('.app-titlebar-drag-space').width,ring:rect('#composer [aria-label="Context usage"]').right,send:rect('#composer [aria-label="Send"]').left,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
    assert.ok(geometry.left<geometry.pages);
    assert.ok(geometry.controls<=geometry.windows);
    assert.ok(geometry.drag>=24);
    assert.ok(await run(`document.querySelector('.app-window-controls button').getBoundingClientRect().width<=28`));
    assert.ok(geometry.ring<=geometry.send);
    assert.equal(geometry.overflow,false);
    await fs.writeFile('/tmp/continuum-shared-titlebar.png',(await win.webContents.capturePage()).toPNG());
    await click('Open settings');
    assert.equal(await run('fixtureSettingsOpen'),true);
    await run('fixtureFullscreen(true)'); await tick();
    assert.equal(await run(`getComputedStyle(document.querySelector('.app-window-controls')).display`),'none');
    assert.equal(await run(`document.querySelectorAll('[aria-label="Toggle chat history"]').length`),1);
    await run('fixtureFullscreen(false)'); await tick();
    await click('App pages');
    assert.ok(await run(`['Tasks','Engine','Models'].every(label=>document.body.textContent.includes(label))`));
    assert.equal(errors.length,0,errors.join('\n'));
    console.log('PASS: 12 tabs, fixed controls, page dropdown, scoped sidebar restoration, Work toggle, composer context placement. Screenshot: /tmp/continuum-shared-titlebar.png');
  } finally { win.destroy(); await fs.rm(directory,{recursive:true,force:true}); }
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
