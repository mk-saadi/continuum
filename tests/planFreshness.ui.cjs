// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/planFreshness.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', event => event.preventDefault());
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plan-freshness-'));
  const window = new BrowserWindow({ show: true, webPreferences: { contextIsolation: false } });
  try {
    await esbuild.build({ stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { ToastProvider } from 'react-toast-master';
      import WorkspacePlanCard from './src/components/chat/WorkspacePlanCard';
      const plan = { objective: 'Verify plan freshness', revision: 1, updatedAt: '2026-12-05 08:30:00',
        steps: [{ id: 1, position: 1, description: 'Inspect', status: 'in_progress' }] };
      let listener;
      window.memoryPalace = { getPlan: async () => plan, onPlanUpdated: cb => { listener = cb; return () => {}; } };
      window.emitPlan = (sessionId, updatedAt) => listener({ sessionId, plan: { ...plan, updatedAt, revision: 2 } });
      createRoot(document.getElementById('root')).render(<ToastProvider><WorkspacePlanCard sessionId="a" /></ToastProvider>);
    ` }, bundle: true, outfile: path.join(directory, 'test.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'test.html'), '<div id="root"></div><script src="test.js"></script>');
    await window.loadFile(path.join(directory, 'test.html'));
    await window.webContents.executeJavaScript(`(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 30));
      const check = (value, message) => { if (!value) throw Error(message); };
      const time = () => document.querySelector('[data-plan-updated] time');
      for (let i = 0; i < 100 && !time(); i++) await tick();
      check(time()?.dateTime === '2026-12-05T08:30:00.000Z', 'SQLite time interpreted as UTC: ' + document.visibilityState + ' ' + document.body.innerHTML);
      check(document.body.textContent.includes('Plan last updated'), 'freshness label rendered');
      window.emitPlan('other', '2026-12-05 09:00:00'); await tick();
      check(time().dateTime === '2026-12-05T08:30:00.000Z', 'foreign session event ignored');
      window.emitPlan('a', '2026-12-05T09:00:00+06:00'); await tick();
      check(time().dateTime === '2026-12-05T03:00:00.000Z', 'live timestamp preserves explicit timezone');
      check(document.querySelector('[data-plan-progress]').textContent.includes('0 of 1 complete'), 'timestamp never advances progress');
      window.emitPlan('a', 'invalid'); await tick();
      check(!time(), 'invalid timestamp hidden');
      window.emitPlan('a', undefined); await tick();
      check(!time(), 'missing timestamp hidden');
    })()`);
    console.log('Plan freshness UI: UTC/local display, live updates, session isolation, invalid/missing timestamps passed.');
  } finally {
    window.destroy();
    await fs.rm(directory, { recursive: true, force: true });
  }
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
