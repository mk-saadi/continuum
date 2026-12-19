const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'git-push-settings-ui-'));
  const win = new BrowserWindow({ show: true, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import ToolPermissionsSettings from './src/components/settings/ToolPermissionsSettings.jsx';
      window.saved = []; window.prefs = { allowAgentGitPush:true, maxConsecutiveToolFailures:5, maxTotalToolFailures:10 };
      window.api = {
        getAppSettings: async () => ({...window.prefs}),
        saveAppSettings: async patch => {
          if(window.failSave) throw Error('Could not save Git preference');
          window.saved.push(patch); Object.assign(window.prefs,patch); return {...window.prefs};
        },
      };
      createRoot(document.getElementById('root')).render(<React.StrictMode><ToolPermissionsSettings /></React.StrictMode>);
    ` }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'app.js') });
    await fs.writeFile(path.join(directory, 'index.html'), '<link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    await win.loadFile(path.join(directory, 'index.html'));
    await win.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve,70));
      const check = (condition,text) => {if(!condition) throw Error(text)};
      const findToggle = () => [...document.querySelectorAll('input[role="switch"]')].find(input => input.labels[0]?.textContent.includes('Allow agent Git pushes'));
      for(let i=0;i<40 && (!findToggle() || findToggle().disabled);i++) await wait();
      await wait();
      const toggle = findToggle();
      check(toggle && toggle.checked && !toggle.disabled, 'push setting defaults on after loading');
      check(toggle.labels[0].textContent.includes('Allow agent Git pushes'), 'setting has an accessible label');
      toggle.click(); await wait();
      check(window.saved[0].allowAgentGitPush === false && !toggle.checked, 'turning off saves only the push setting');
      check(Object.keys(window.saved[0]).length === 1, 'unrelated preferences are not overwritten');
      window.failSave = true;
      toggle.click(); await wait();
      check(!toggle.checked, 'failed save retains the previous value');
      check(document.body.textContent.includes('Could not save Git preference'), 'save failure is visible');
      window.failSave = false;
      toggle.click(); await wait();
      check(toggle.checked && window.saved.at(-1).allowAgentGitPush === true, 'setting can be re-enabled');
    })()`);
    console.log('PASS: Git push setting load, accessible label, scoped save, failure retention, and re-enable.');
  } finally { win.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
