// Controlled component fixture; does not start Continuum, a model, or an MCP server.
// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/toolProfiles.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), { pathToFileURL } = require('node:url');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'p1-tool-profiles-ui-'));
  const output = path.resolve('.continuum-local/verification/p1-tool-profiles'); await fs.mkdir(output, { recursive: true });
  const view = new BrowserWindow({ width: 1120, height: 1100, show: true, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import { createRoot } from 'react-dom/client';
      import Panel from './src/components/settings/ToolProfilesSettings.jsx';
      import { AgentSettingsPopover } from './src/components/AgentSettingsPopover.jsx';
      import Selector from './src/components/ToolProfileSelector.jsx';
      import { SettingsMaterialContext } from './src/components/settings/SettingsSection.jsx';
      const custom = [], defaults = { casual: 'dynamic', workspace: 'compact' };
      const groups = [{ id:'files',estimatedTokens:400,tools:[{name:'read_project_file',tokens:400}] },{ id:'commands',estimatedTokens:300,tools:[{name:'execute_command',tokens:300}] },{id:'mcp',estimatedTokens:120,tools:[{name:'mcp_tools',tokens:120}]}];
      window.calls=[];
      window.api={ listProjects:async()=>[{id:'project-1',name:'Example workspace'}],
        getToolProfiles:async(sessionId,type='casual',projectId=null)=>({exists:!!sessionId,settings:{defaults,custom,workspaces:{}},selected:{id:defaults[type]},active:{id:defaults[type]},
          groups,profiles:[...(type==='casual'?['none','dynamic','full']:['compact','dynamic','full']).map((id,i)=>({id,label:id[0].toUpperCase()+id.slice(1),estimatedTokens:i*300})),...custom.filter(p=>p.chatType===type)]}),
        previewToolProfile:async p=>({estimatedTokens:p.groups.reduce((sum,id)=>sum+groups.find(g=>g.id===id).estimatedTokens,0)+(p.discovery?150:0),tools:p.groups.flatMap(id=>groups.find(g=>g.id===id).tools.map(t=>t.name))}),
        saveToolProfile:async p=>{const saved={...p,id:p.id||'custom-fixture',estimatedTokens:400};custom.splice(0,custom.length,saved);window.calls.push(['save',saved]);return saved;},
        deleteToolProfile:async id=>{custom.splice(0);window.calls.push(['delete',id]);},setDefaultToolProfile:async(type,id)=>{defaults[type]=id;window.calls.push(['default',id]);},
        selectToolProfile:async()=>{},onToolProfileChanged:()=>()=>{}};
      document.documentElement.dataset.theme='dark'; document.documentElement.dataset.themeMode='dark';
      createRoot(document.getElementById('root')).render(<main className="settings-modal material-dialog sk-window mx-auto max-w-4xl p-5 text-[var(--text-primary)]"><h1 className="mb-3 text-xl">Tool Profiles</h1><SettingsMaterialContext.Provider value={true}><Panel /></SettingsMaterialContext.Provider><div className="mt-3"><AgentSettingsPopover compact disabled profileControl={<Selector sessionId="chat"/>}/></div></main>);
    ` }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.resolve('dist/assets'), styles = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(directory, 'index.html'), `<html><head>${styles.map(name=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,name)).href}">`).join('')}</head><body style="background:var(--bg-primary)"><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await view.loadFile(path.join(directory,'index.html'));
    console.log(await view.webContents.executeJavaScript(`(async()=>{
      const wait=()=>new Promise(r=>setTimeout(r,200)),check=(v,m)=>{if(!v)throw Error(m);};
      for(let i=0;i<30&&!document.querySelector('[aria-label="Custom profile name"]');i++)await wait(); await wait();
      const name=document.querySelector('[aria-label="Custom profile name"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(name,'My research tools');name.dispatchEvent(new Event('input',{bubbles:true}));
      const input=[...document.querySelectorAll('label')].find(e=>e.textContent.includes('Files')).querySelector('input');input.click();await wait();
      check(document.body.textContent.includes('~400 native tool-schema tokens'),'estimate updates when selecting a group');
      [...document.querySelectorAll('button')].find(b=>b.textContent==='Create profile').click();await wait();
      check(window.calls[0][0]==='save'&&window.calls[0][1].groups[0]==='files','create selected tool group');
      check(window.calls[0][1].discovery===false,'checkbox persists a boolean');
      [...document.querySelectorAll('button')].find(b=>b.textContent==='Delete profile').click();await wait();
      check(!window.calls.some(c=>c[0]==='delete'),'delete requires confirmation');
      [...document.querySelectorAll('button')].find(b=>b.textContent==='Cancel').click();await wait();
      const trigger=document.querySelector('button[aria-label^="Agent Run Settings"]');
      trigger.click();await wait();
      const picker=document.querySelector('button[aria-label="Tool profile"]');
      check(picker && !document.querySelector('select:not(.sr-only)'),'profile selectors use SelectField');
      picker.click();await wait();
      check([...document.querySelectorAll('[role="option"]')].some(o=>o.textContent.includes('My research tools')),'custom profile is selectable');
      document.querySelector('[role="option"]').click();await wait();
      trigger.click();await wait();
      return 'Create, live estimate, Boolean checkbox, delete confirmation and selector passed';
    })()`));
    for (const appearance of ['flat','skeu']) for (const theme of ['light','dark']) {
      await view.webContents.executeJavaScript(`document.documentElement.dataset.appearance='${appearance}';document.documentElement.dataset.style='${appearance}';document.documentElement.dataset.theme='${theme}';document.documentElement.dataset.themeMode='${theme}';`);
      await new Promise(r=>setTimeout(r,600));
      await view.webContents.executeJavaScript(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      const bounds = await view.webContents.executeJavaScript(`({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})`);
      if(bounds.scroll>bounds.width)throw Error('Horizontal overflow');
      await fs.writeFile(path.join(output,`${appearance}-${theme}.png`),(await view.webContents.capturePage()).toPNG());
    }
    console.log('Four appearance/theme captures:',output);
  } finally { view.destroy(); await fs.rm(directory,{recursive:true,force:true}); }
  app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
