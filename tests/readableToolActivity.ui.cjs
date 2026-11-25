const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'readable-tool-'));
  const browser = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ stdin: { contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import ToolEventCard from './src/components/chat/ToolEventCard.jsx';
      import CasualActivity from './src/components/chat/CasualActivity.jsx';
      const root=createRoot(document.getElementById('root'));
      window.show=(mode,status='error')=>{
        const step={id:mode+status,type:'tool_call',toolName:'mcp_filesystem_list_directory',status,
          args:{path:'/restricted'},result:{content:[{type:'text',text:status==='error'?'Access denied: /restricted is outside allowed directories.':'Found 3 items.'}],isError:status==='error'}};
        root.render(mode==='casual'?<CasualActivity stateKey={mode+status} steps={[{id:'thought',type:'thought',content:'Checking',durationMs:11910},step]} renderStep={()=>null}/>:<ToolEventCard step={step} timeline={mode==='workspace'} defaultExpanded/>);
      };
      navigator.clipboard.writeText=async text=>{window.copied=text};
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, outfile: path.join(dir, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(dir, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    await browser.loadFile(path.join(dir, 'index.html'));
    await browser.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(r=>setTimeout(r,80));const check=(v,m)=>{if(!v)throw Error(m)};
      for(const mode of ['casual','workspace']){
        window.show(mode);await tick();
        if(mode==='casual'){
          const summary=document.querySelector('summary');check(summary.textContent.includes('1 failed'),'Failure count');check(!summary.textContent.includes('View details'),'No redundant disclosure label');summary.click();await tick();
          check(document.body.textContent.includes('Thought for 12s'),'Rounded compact thought duration');
          const activity=document.querySelector('[aria-label="Activity details"]');check(!activity.className.includes('overflow-y-auto')&&!activity.className.includes('max-h-'),'No nested activity scroller');
          document.querySelector('button[aria-expanded]').click();await tick();
        }
        const alert=document.querySelector('[role="alert"]');check(alert?.textContent.includes('Access denied'),'Readable error in '+mode);
        check(!alert.textContent.includes('isError'),'No JSON in alert');
        const raw=[...document.querySelectorAll('summary')].find(s=>s.textContent==='Raw result');check(raw&&!raw.parentElement.open,'Raw result collapsed');raw.click();await tick();check(raw.parentElement.textContent.includes('isError'),'Raw payload preserved');
        document.querySelector('[aria-label="Copy error"]').click();await tick();check(window.copied.includes('Access denied'),'Error remains copyable');
        check([...document.querySelectorAll('summary')].some(s=>s.textContent.includes('Arguments')&&!s.parentElement.open),'Arguments stay collapsed');
      }
      window.show('workspace','complete');await tick();check(document.body.textContent.includes('Found 3 items.'),'Readable successful MCP text');
    })()`);
    console.log('Readable MCP results, raw payload, copy, compact activity, and Workspace cards passed.');
  } finally { browser.destroy(); await fs.rm(dir, { recursive: true, force: true }); }
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
