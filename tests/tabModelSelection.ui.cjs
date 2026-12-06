// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/tabModelSelection.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp('/tmp/tab-model-selection-');
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ entryPoints: [path.join(__dirname, 'fixtures/tabContextPersistence.jsx')], bundle: true, outfile: dir + '/fixture.js' });
    await fs.writeFile(dir + '/index.html', '<div id="root"></div><script src="fixture.js"></script>');
    await window.loadFile(dir + '/index.html');
    await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(r => setTimeout(r, 60));
      const check = (condition, message) => { if (!condition) throw Error(message); };
      const rows = { casual: { id: 'casual', model_id: 'cloud:provider:first' }, workspace: { id: 'workspace', model_id: '/workspace.gguf', project_id: 'project' } };
      window.writes = [];
      window.memoryPalace = {
        getAllSessions: async () => [{ sessions: Object.values(rows) }],
        setSessionModel: async (id, modelId) => { window.writes.push([id, modelId]); rows[id].model_id = modelId; }
      };
      localStorage.clear();
      localStorage.setItem('continuum_open_tabs', JSON.stringify({ tabs: [{ id: 't', sessionId: 'casual', modelId: rows.casual.model_id, saved: true, view: 'chat' }], activeTabId: 't' }));
      window.mountProvider({ strict: true });
      for (let i = 0; i < 50 && !window.tabsApi?.restored; i++) await wait();
      window.tabsApi.updateTab('t', { modelId: '/local.basalt' }); await wait();
      check(rows.casual.model_id === '/local.basalt', 'local selection saved to chat row');
      check(window.writes.length === 1, 'StrictMode does not duplicate the database write');
      window.tabsApi.updateTab('t', { modelId: '/temporary.gguf' });
      window.tabsApi.updateTab('t', { modelId: '/local.basalt' }); await wait();
      check(rows.casual.model_id === '/local.basalt', 'rapid selections persist the final choice');
      window.tabsApi.closeTab('t'); await wait();
      window.tabsApi.openSessionTab(rows.casual); await wait();
      check(window.tabsApi.tabs.find(t => t.sessionId === 'casual').modelId === '/local.basalt', 'reopened chat restores latest local model');
      const tab = window.tabsApi.tabs.find(t => t.sessionId === 'casual');
      window.tabsApi.updateTab(tab.id, { modelId: 'cloud:provider:last' }); await wait();
      check(rows.casual.model_id === 'cloud:provider:last', 'latest cloud selection saved');
      window.tabsApi.updateTab(tab.id, { sessionId: 'workspace', modelId: '/workspace.gguf', projectId: 'project' }); await wait();
      check(rows.casual.model_id === 'cloud:provider:last', 'navigation cannot overwrite outgoing chat');
      window.tabsApi.updateTab(tab.id, { modelId: '/workspace.basalt' }); await wait();
      check(rows.workspace.model_id === '/workspace.basalt', 'Workspace selection also persists independently');
      window.tabsApi.updateTab(tab.id, { sessionId: 'draft', saved: false }); await wait();
      const writes = window.writes.length;
      window.tabsApi.updateTab(tab.id, { modelId: '/draft.gguf' }); await wait();
      check(window.writes.length === writes, 'unsaved draft does not create a chat row');
    })()`);
    console.log('Latest local/cloud model selection persists, reopens, and stays isolated across chats and drafts.');
  } finally { window.destroy(); await fs.rm(dir, { recursive: true, force: true }); }
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
