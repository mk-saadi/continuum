// Real App, tab navigation and memory hook; lightweight transcript probe.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-selection-'));
  const browser = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    const stubs = require('./fixtures/renderIsolationStubs.cjs');
    const plugin = { name: 'selection-probe', setup(build) {
      stubs.setup({
        onResolve(options, callback) { build.onResolve(options, args => args.path.endsWith('MemoryPalace.jsx') ? null : callback(args)); },
        onLoad(options, callback) { build.onLoad(options, args => args.path.includes('ChatInterface') ? { resolveDir: process.cwd(), loader: 'jsx', contents: `
          import React, { useState } from 'react';
          export function ChatInterface({ palace, onNavigateChat }) {
            const [draft, setDraft] = useState('');
            window.probe = { sessionId: palace.sessionId, navigate: onNavigateChat, setSession: palace.setSessionId, setDraft, draft };
            return <div data-session={palace.sessionId}>{palace.sessionId}</div>;
          }` } : callback(args)); },
      });
    }};
    await esbuild.build({ entryPoints: [path.resolve('tests/fixtures/renderIsolation.jsx')], bundle: true,
      outfile: path.join(dir, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' }, plugins: [plugin] });
    await fs.writeFile(path.join(dir, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    await browser.loadFile(path.join(dir, 'index.html'));
    await browser.webContents.executeJavaScript(`(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 60));
      const check = (value, label) => { if (!value) throw Error(label); };
      window.mountApp();
      window.api.getAppSettings = async () => ({});
      window.api.getEffectiveSettings = async () => ({ effective: {} });
      window.memoryPalace = { getAllSessions: async () => [], getContextUsage: async () => ({}), getCoreMemories: async () => [] };
      for (let i = 0; !window.probe && i < 100; i++) await tick();
      const tabId = document.querySelector('[data-tab-id]').dataset.tabId;
      for (const project_id of [null, 'workspace-project']) {
        for (const id of ['first', 'second', 'first']) {
          window.probe.setDraft('outgoing draft'); await tick();
          window.probe.navigate({ id: id + String(project_id), title: id, project_id, model_id: '' }, undefined, { newTab: false });
          await tick();
          check(window.probe.sessionId === id + String(project_id), 'Selected session must reach the real memory hook: ' + id + '/' + project_id);
          check(window.probe.draft === '', 'Outgoing composer state must reset');
          check(document.querySelector('[data-tab-id]').dataset.tabId === tabId, 'History selection reuses the tab');
        }
      }
      window.probe.setDraft('pending project prompt'); await tick();
      window.probe.setSession('internally-created-session'); await tick();
      check(window.probe.sessionId === 'internally-created-session', 'Internal session creation still works');
      check(window.probe.draft === 'pending project prompt', 'Internal session creation preserves pending composer state');
    })()`);
    console.log('Casual/workspace history selection updates the real session; internal session creation preserves pane state.');
  } finally { browser.destroy(); await fs.rm(dir, { recursive: true, force: true }); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
