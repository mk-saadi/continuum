// Controlled component fixture; does not start Continuum, a model, or an MCP server.
// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/customPermissions.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), { pathToFileURL } = require('node:url');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'p2-permission-modes-ui-'));
  const output = path.resolve('.continuum-local/verification/p2-permission-modes'); await fs.mkdir(output, { recursive: true });
  const view = new BrowserWindow({ width: 1120, height: 1100, show: true, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import { createRoot } from 'react-dom/client';
      import Panel from './src/components/settings/PermissionModesSettings.jsx';
      import { availablePermissionModes, PERMISSION_MODE_LABELS } from './src/lib/permissionModes.mjs';
      import { SettingsMaterialContext } from './src/components/settings/SettingsSection.jsx';
      let modes=[];
      window.api={
        getPermissionModes:async()=>({modes,tools:['delete_project_file','execute_command','git_index'],external:[{key:'external',label:'example / lookup'}]}),
        savePermissionMode:async value=>{const entry={...value,id:'permission-fixture'};modes=[entry];return entry;},
        deletePermissionMode:async()=>{modes=[];}
      };
      window.catalog=()=>availablePermissionModes(null).map(id=>PERMISSION_MODE_LABELS[id]);
      document.documentElement.dataset.theme='dark'; document.documentElement.dataset.themeMode='dark';
      createRoot(document.getElementById('root')).render(<main className="settings-modal material-dialog sk-window mx-auto max-w-4xl p-5 text-[var(--text-primary)]"><h1 className="mb-3 text-xl">Permission Modes</h1><SettingsMaterialContext.Provider value={true}><Panel /></SettingsMaterialContext.Provider></main>);
    ` }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.resolve('dist/assets'), styles = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(directory, 'index.html'), `<html><head>${styles.map(name=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,name)).href}">`).join('')}</head><body style="background:var(--bg-primary)"><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await view.loadFile(path.join(directory,'index.html'));
    console.log(await view.webContents.executeJavaScript(`(async()=>{
      const wait=()=>new Promise(r=>setTimeout(r,200)),check=(v,m)=>{if(!v)throw Error(m);};
      const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
      const choose=async (key,label)=>{
        document.querySelector('button[aria-label="'+key+'"]').click();await wait();
        [...document.querySelectorAll('[role="option"]')].find(b=>b.textContent.includes(label)).click();await wait();
      };
      await wait();await wait();
      const name=document.getElementById('mode-name');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(name,'Review changes');name.dispatchEvent(new Event('input',{bubbles:true}));
      await choose('Base preset','Workspace Write');
      await choose('delete_project_file','Ask every time');
      await choose('external default','Deny');
      button('Create mode').click();await wait();
      check(window.catalog().includes('Review changes'),'saved mode missing from chat choices');
      check(document.querySelector('button[aria-label="delete_project_file"]').textContent.includes('Ask every time'),'missing override');
      return 'Mode creation, defaults, individual overrides and live chat catalog passed';
    })()`));
    for (const appearance of ['flat','skeu']) for (const theme of ['light','dark']) {
      await view.webContents.executeJavaScript(`document.documentElement.dataset.appearance='${appearance}';document.documentElement.dataset.style='${appearance}';document.documentElement.dataset.theme='${theme}';document.documentElement.dataset.themeMode='${theme}';`);
      await new Promise(r=>setTimeout(r,600));
      await view.webContents.executeJavaScript(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      const bounds = await view.webContents.executeJavaScript(`({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})`);
      if(bounds.scroll>bounds.width)throw Error('Horizontal overflow');
      await fs.writeFile(path.join(output,`${appearance}-${theme}.png`),(await view.webContents.capturePage()).toPNG());
    }
    await view.webContents.executeJavaScript(`(async()=>{
      const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
      button('Delete mode').click();await new Promise(r=>setTimeout(r,100));
      button('Confirm deletion').click();await new Promise(r=>setTimeout(r,100));
      if(window.catalog().includes('Review changes'))throw Error('mode still available');
    })()`);
    console.log('Four appearance/theme captures:',output);
  } finally { view.destroy(); await fs.rm(directory,{recursive:true,force:true}); }
  app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
