// Run after npm run build with Electron under xvfb.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'code-mode-ui-'));
  const window = new BrowserWindow({ width: 1000, height: 760, show: false, webPreferences: { sandbox: true } });
  try {
    const execution = await require('../src/main/codeMode').execute({
      code: "return (await tools.list_directory({})).items;",
      tools: [{ function: { name: 'list_directory' } }], dispatch: async () => ({ items: ['electron-worker-ok'] }),
    });
    if (!execution.success || execution.output[0] !== '["electron-worker-ok"]') throw Error(JSON.stringify(execution));
    await esbuild.build({ stdin: { contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { AgentSettingsPopover } from './src/components/AgentSettingsPopover.jsx';
      import { WorkspaceMessage } from './src/components/chat/WorkspaceTimeline.jsx';
      import { ToastProvider } from 'react-toast-master';
      window.api = {};
      function Fixture() {
        const [enabled, setEnabled] = useState(false);
        const [workspace, setWorkspace] = useState(true);
        const [busy, setBusy] = useState(false);
        window.workspace = setWorkspace; window.busy = setBusy;
        return <ToastProvider>
          <div style={{position:'absolute',bottom:30,left:320}}><AgentSettingsPopover compact modelId="model" sessionId="chat" disabled={busy} midRunQuestionsLocked={workspace} allowMidRunQuestions codeModeEnabled={enabled} onCodeModeChange={setEnabled} /></div>
          <div style={{padding:40}}><WorkspaceMessage index={0} message={{id: 'code-message', role:'assistant', content:'', executionSteps:[
            {id:'code', type:'tool_call',toolName:'execute_code',serverName:'native',status:'complete',args:{code:'return await tools.list_directory({});'},result:{success:true,output:['selected'],calls:1}},
            {id:'read',parentToolCallId:'code',type:'tool_call',toolName:'list_directory',serverName:'native',status:'complete',args:{},result:{files:['src']}}
          ]}} /></div>
        </ToastProvider>;
      }
      createRoot(document.getElementById('root')).render(<Fixture />);
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, loader: { '.png': 'dataurl', '.webp': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.join(__dirname, '../dist/assets');
    const styles = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(directory, 'index.html'), `<html data-theme="dark" data-style="skeu" data-appearance="skeu"><head>${styles.map(name => `<link rel="stylesheet" href="${pathToFileURL(path.join(assets, name)).href}">`).join('')}</head><body style="background:var(--bg-primary);color:var(--text-primary)"><div id="root"></div><script src="fixture.js"></script></body></html>`);
    const errors = [];
    window.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
    await window.loadFile(path.join(directory, 'index.html'));
    console.log(await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 80));
      const check = (ok, why) => { if (!ok) throw Error(why); };
      await wait();
      const trigger = () => document.querySelector('[aria-haspopup="dialog"]');
      trigger().click(); await wait();
      const checkbox = () => [...document.querySelectorAll('input[type=checkbox]')].find(node => node.closest('label')?.textContent.includes('Code Mode'));
      check(checkbox() && !checkbox().checked, 'Workspace shows Code Mode off by default');
      checkbox().click(); await wait(); check(checkbox().checked, 'Code Mode toggle works');
      for (const style of ['flat', 'skeu']) for (const theme of ['dark', 'light']) {
        document.documentElement.dataset.style = style; document.documentElement.dataset.theme = theme;
        const rect = document.querySelector('[aria-label="Run Settings"]').getBoundingClientRect();
        check(rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth, 'Settings remain within viewport');
      }
      trigger().click(); await wait(); trigger().click(); await wait(); check(checkbox().checked, 'Popover reopening retains value');
      window.workspace(false); await wait(); check(!checkbox(), 'Casual settings hide Code Mode');
      window.workspace(true); window.busy(true); await wait(); check(checkbox().disabled, 'Code Mode cannot change during a run');
      window.busy(false); trigger().click(); await wait();
      const stage = document.querySelector('[role="listitem"] button[aria-expanded]');
      check(stage, 'Execution stage exists'); stage.click(); await wait();
      check(document.querySelector('[data-tool="execute_code"]'), 'Code execution parent is visible');
      const nested = [...document.querySelectorAll('summary')].find(node => node.textContent.includes('1 nested read'));
      check(nested, 'Nested reads have a collapsible group'); nested.click(); await wait();
      check(document.querySelectorAll('[data-tool="list_directory"]').length === 1, 'Nested read appears exactly once');
      document.documentElement.dataset.style='skeu'; document.documentElement.dataset.theme='ayu-dark'; trigger().click(); await wait();
      return 'Code Mode settings: default, toggle, visibility, disabled state, viewport; timeline grouping passed';
    })()`));
    if (errors.length) throw Error(errors.join('\n'));
    await fs.writeFile('/tmp/continuum-code-mode-ui.png', (await window.webContents.capturePage()).toPNG());
  } catch (error) { console.error(error); await fs.writeFile('/tmp/continuum-code-mode-ui-failure.png', (await window.webContents.capturePage()).toPNG()); process.exitCode = 1; }
  finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.quit(); }
});
