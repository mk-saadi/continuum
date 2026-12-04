const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'project-sidebar-'));
  let window;
  try {
    await esbuild.build({ stdin: { contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { ToastProvider } from 'react-toast-master';
      import Sidebar from './src/components/Sidebar.jsx';
      import { ViewActivity } from './src/context/ViewActivity.jsx';
      import { isLeftSidebarVisible } from './src/lib/sidebarControls.mjs';
      Object.defineProperty(document, 'hidden', { get: () => false });
      window.reads = { directory: 0, search: 0, git: 0 };
      window.selected = null;
      window.api = {
        getWorkspaceRepository: async () => ({ available: false }),
        getWorkspaceGitStatus: async () => { window.reads.git++; return { connected: false }; },
        listWorkspaceDirectory: async (projectId, dir) => { window.reads.directory++; return { items: dir === '.' ? [{ name: 'src', path: 'src', directory: true }] : [{ name: 'app.js', path: 'src/app.js', directory: false }] }; },
        searchWorkspaceFiles: async () => { window.reads.search++; return { items: [{ path: 'src/app.js', name: 'app.js' }] }; },
      };
      function Fixture() {
        const [view, setView] = useState('project'); const [open, setOpen] = useState(true); const [tabActive, setTabActive] = useState(true);
        window.navigate = setView; window.openSidebar = setOpen; window.activateTab = setTabActive;
        const active = isLeftSidebarVisible({ view, open, tabActive, pageVisible: true });
        return <ViewActivity active={active}><Sidebar view={view} isWorkspace projects={[{id:'project',name:'Workspace'}]} chatProjectId="project" groups={[]} explorerActive={active} isOpen={open} onSelectFile={file => window.selected = file} /></ViewActivity>;
      }
      createRoot(document.getElementById('root')).render(<ToastProvider><Fixture /></ToastProvider>);
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, loader: { '.png': 'dataurl', '.webp': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
    const errors = [];
    window.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
    await window.loadFile(path.join(directory, 'index.html'));
    const run = code => window.webContents.executeJavaScript(code);
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    await wait(100);
    await run(`document.querySelector('button[aria-label="Files"]').click()`); await wait(100);
    assert.equal(await run('reads.directory'), 1, 'project overview loads root files');
    assert.equal(await run(`document.body.textContent.includes('Loading files…')`), false);
    await run(`document.querySelector('button[aria-label="src"]').click()`); await wait(100);
    assert.equal(await run('reads.directory'), 2, 'project overview expands nested directories');
    await run(`document.querySelector('button[aria-label="src/app.js"]').click()`);
    assert.equal(await run('selected'), 'src/app.js');
    await run('navigate("chat")'); await wait(100);
    assert.ok(await run(`Boolean(document.querySelector('button[aria-label="src/app.js"]'))`), 'expanded folder survives chat navigation');
    await run('navigate("project")'); await wait(100);
    assert.ok(await run(`Boolean(document.querySelector('button[aria-label="src/app.js"]'))`), 'expanded folder survives return to project');
    for (const transition of ['openSidebar(false)', 'activateTab(false)', 'navigate("projects")', 'navigate("tasks")']) {
      await run(transition); await wait(80);
      const before = await run('reads.directory + reads.git');
      await wait(80);
      assert.equal(await run('reads.directory + reads.git'), before, 'hidden sidebar stops reads');
      await run('openSidebar(true); activateTab(true); navigate("project")'); await wait(100);
      assert.ok(await run(`Boolean(document.querySelector('button[aria-label="src/app.js"]'))`), 'tree resumes with expanded directory');
    }
    await run(`document.querySelector('button[aria-label="Toggle file search"]').click()`); await wait(80);
    await run(`(() => { const input = document.querySelector('input[aria-label="Search workspace files"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'app'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await wait(650);
    assert.equal(await run('reads.search'), 1, 'file search runs on the visible project overview');
    assert.deepEqual(errors, []);
    console.log('PASS: project-page file loading, nested expansion, selection, chat/project transitions, hidden pause and tree resume.');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { window?.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.exit(process.exitCode ?? 0); }
});
