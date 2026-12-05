const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
 const dir = await fs.mkdtemp('/tmp/utility-pages-ui-');
 const win = new BrowserWindow({ show: true, width: 1280, height: 850, webPreferences: { sandbox: true } });
 try {
  await esbuild.build({ stdin: { contents: `
    import React, { useRef, useState } from 'react';
    import { UIStateProvider } from './src/context/UIStateContext.jsx';
    import CommandSpotlight from './src/components/CommandSpotlight.jsx';
    import { terminalLogStore } from './src/lib/terminalLogStore.mjs';
    window.emitLog = entry => { terminalLogStore.append(entry); terminalLogStore.flush(); };
    import PageChrome from './src/components/main-app/PageChrome.jsx';
    import HibernatingTab from './src/components/main-app/HibernatingTab.jsx';
    import Header from './src/components/main-app/Header.jsx';
    import { SettingsModalSlot } from './src/App.jsx';
    import { createRoot } from 'react-dom/client';
    import { TabProvider, useTabs } from './src/context/TabContext.jsx';
    import TabBar from './src/components/TabBar.jsx';
    import EnginePage from './src/components/EnginePage.jsx';
    window.api = { getModelApiConfig: async () => ({port:8080}), saveModelApiConfig: async (_modelPath, port) => { window.saved = {apiServerPort:port}; return {port}; }, getConfig: async () => ({ engineIdleTimeoutMinutes: -1, workspaceNetwork: { policy: "standard_outbound" } }), getWorkspaceNetworkStatus: async () => ({ available: true }), setEngineIdleTimeout: async value => { window.savedIdle = value; return { engineIdleTimeoutMinutes: value }; }, getAppSettings: async () => ({ apiServerPort: 8080 }), saveAppSettings: async value => { window.saved = value; return value; } };
    window.terminalAPI = { status: async () => ({ running: false }), onStatus: () => () => {} };
    function Fixture() {
      const tabs = useTabs(); window.tabs = tabs; const host = useRef(null); const [engines, setEngines] = useState([]); window.setEngines = setEngines;
      return <><CommandSpotlight /><TabBar /><div id="utility-header-host" ref={host} className="shrink-0" /><HibernatingTab active={true} busy={false} delay={40}><div style={tabs.utilityPage ? { display: 'none' } : undefined}><PageChrome utilityPage={tabs.utilityPage} host={host.current}><Header contextStatus={engines[0]?.contextStatus} engineRunning={engines[0]?.isLoaded} modelName="Example model" palace={{ totalTokens: null }} pageTitle={tabs.utilityPage === 'tasks' ? 'Tasks' : 'Local engine'} sidebarsDisabled={!!tabs.utilityPage} /><SettingsModalSlot active={true} palace={{ api: {} }} avatars={{ settings: {} }} models={[]} /></PageChrome></div></HibernatingTab>{tabs.utilityPage === 'engine' ? <EnginePage engines={engines} /> : <div id="page">{tabs.utilityPage || 'chat'}</div>}</>;
    }
    createRoot(document.getElementById('root')).render(<TabProvider><UIStateProvider><Fixture /></UIStateProvider></TabProvider>);
  `, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, outfile: path.join(dir, 'app.js'), loader: { '.css': 'empty' } });
  const assets = path.resolve('dist/assets');
  const styles = (await fs.readdir(assets)).filter(name => /^(index|App)-.*\.css$/.test(name));
  await fs.writeFile(path.join(dir, 'index.html'), styles.map(name => `<link rel="stylesheet" href="file://${assets}/${name}">`).join('') + '<style>html,body{margin:0;height:100%;overflow:hidden}#root{height:100vh;display:flex;flex-direction:column}</style><div id="root"></div><script src="app.js"></script>');
  await win.loadFile(path.join(dir, 'index.html'));
  const check = await win.webContents.executeJavaScript(`(async () => {
    const wait = async fn => { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); } throw Error('Timed out: ' + fn.toString()); };
    const assert = (v, m) => { if (!v) throw Error(m); };
    await wait(() => document.querySelector('[aria-label="Engine"]'));
    const initial = window.tabs.tabs.length;
    document.querySelector('[aria-label="Tasks"]').click();
    await wait(() => window.tabs.utilityPage === 'tasks');
    assert(!document.querySelector('[aria-label="App pages"] [draggable="true"]'), 'Utility buttons must not drag');
    for (const page of ['tasks', 'engine']) {
      window.tabs.openUtility(page);
      await wait(() => window.tabs.utilityPage === page);
      const settings = document.querySelector('[aria-label="Open settings"]');
      assert(settings.getBoundingClientRect().height > 0, 'Header hidden on ' + page);
      settings.click();
      await wait(() => document.querySelector('dialog[open]'));
      document.querySelector('dialog[open] [aria-label="Close settings"]').click();
      await wait(() => !document.querySelector('dialog[open]'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', code: 'Period', ctrlKey: true, bubbles: true }));
      await wait(() => document.querySelector('dialog[open]'));
      document.querySelector('dialog[open] [aria-label="Close settings"]').click();
      await wait(() => !document.querySelector('dialog[open]'));
    }
    document.querySelector('[aria-label="Engine"]').click();
    await wait(() => document.querySelector('[aria-label="Terminal output"]'));
    assert(document.body.textContent.includes('Local API server'), 'Missing API panel');
    assert(document.body.textContent.includes('Engine idle timeout'), 'Missing idle settings');
    assert(document.body.textContent.includes('Workspace Write Networking'), 'Missing network settings');
    const controls = document.querySelector('.engine-page-controls');
    const beforeDetails = controls.getBoundingClientRect().height;
    const details = [...controls.querySelectorAll('button')].find(el => el.textContent.includes('Technical details'));
    details.focus();
    await wait(() => document.querySelector('[role="tooltip"]'));
    assert(controls.getBoundingClientRect().height === beforeDetails, 'Technical tooltip resized controls');
    assert(!controls.querySelector('details'), 'Expanding details still present');
    details.blur();
    await wait(() => !document.querySelector('[role="tooltip"]'));

    const idle = [...document.querySelectorAll('select')].find(el => [...el.options].some(option => option.textContent === 'Never unload'));
    await wait(() => !idle.disabled);
    idle.value = '15';
    idle.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => window.savedIdle === 15);
    assert(document.body.textContent.includes('Engine stopped'), 'Stopped status missing');
    window.emitLog({ stream: 'stderr', data: '0.04.511 I model loaded\\n0.04.512 W cache warning\\n0.04.513 E allocation failed\\n' });
    await wait(() => document.querySelector('.engine-log-row[data-level="error"]'));
    assert(document.querySelector('.engine-log-row[data-level="info"] time').textContent.match(/\\d{2}:\\d{2}:\\d{2}/), 'Log timestamp missing');
    assert(document.querySelector('.engine-log-row[data-level="warn"]'), 'Warning not classified');
    for (const stage of ['loading', 'warming', 'ready', 'stopped']) {
      window.setEngines([{ modelPath: '/models/example.gguf', modelName: 'Example model', contextStatus: stage, isLoaded: stage === 'ready' }]);
      const pending = stage === 'loading' || stage === 'warming';
      await wait(() => document.querySelectorAll('.chat-header .model-load-track').length === (pending ? 1 : 0));
    }

    document.querySelector('[aria-label="Engine"]').click();
    assert(window.tabs.tabs.length === initial, 'Utility creates duplicate tabs');
    const input = document.querySelector('input[type="number"]');
    await wait(() => !input.disabled);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '9090');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait(() => window.saved);
    assert(window.saved.apiServerPort === 9090, 'Port save failed');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true }));
    assert(window.tabs.tabs.length === initial, 'Close shortcut closed chat beneath utility');
    // Let an idle pane reach the suspension delay while it owns a utility header.
    await new Promise(resolve => setTimeout(resolve, 100));
    window.tabs.activateTab(window.tabs.activeTabId);
    await wait(() => !window.tabs.utilityPage);
    await wait(() => document.querySelector('#utility-header-host').children.length === 0);
    assert([...document.querySelectorAll('.chat-header')].filter(el => el.getBoundingClientRect().height > 0).length === 1, 'Returning from utility must show exactly one header');
    return 'Utility navigation, fixed buttons, API save, and close protection passed';
  })()`);
  console.log(check);
  await win.webContents.executeJavaScript("window.tabs.openUtility('engine'); window.setEngines([{ modelPath: '/models/example.gguf', modelName: 'Example model', contextStatus: 'loading' }])");
  await new Promise(resolve => setTimeout(resolve, 200));
  for (const appearance of ['flat', 'skeu']) {
  await win.webContents.executeJavaScript(`document.documentElement.dataset.appearance = '${appearance}'; document.documentElement.dataset.themeMode = 'dark'`);
  for (const [width, height] of [[1280, 850], [1920, 1080], [800, 600]]) {
    win.setSize(width, height);
    await new Promise(resolve => setTimeout(resolve, 150));
    const layout = await win.webContents.executeJavaScript(`(() => {
      const main = document.querySelector('.engine-page');
      const controls = document.querySelector('.engine-page-controls');
      const output = document.querySelector('[aria-label="Terminal output"]');
      const network = [...controls.querySelectorAll('section')].find(el => el.textContent.includes('Workspace Write Networking'));
      return { mainBottom: main.getBoundingClientRect().bottom, height: innerHeight, networkOnLeft: !!network, controlsScroll: ['auto', 'scroll'].includes(getComputedStyle(controls).overflowY), logHeight: output.clientHeight, pageScroll: getComputedStyle(main).overflowY, pageOverflow: main.scrollHeight > main.clientHeight + 1 };
    })()`);
    if ((layout.pageOverflow && !['auto','scroll'].includes(layout.pageScroll)) || layout.controlsScroll || !layout.networkOnLeft || layout.mainBottom > layout.height + 1 || layout.logHeight < 100) throw Error(JSON.stringify({width, height, ...layout}));
    if (width === 1280) await fs.writeFile(`/tmp/continuum-engine-${appearance}.png`, (await win.webContents.capturePage()).toPNG());
  }
  }
  console.log('Flat and Skeu viewport layout passed at 1280×850, 1920×1080, and 800×600');
 } catch (error) { console.error(error); process.exitCode = 1; }
 finally { win.destroy(); await fs.rm(dir, { recursive: true, force: true }); app.quit(); }
});
