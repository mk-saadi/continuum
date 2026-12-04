// Run after npm run build:
// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/mcpSettings.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-settings-ui-'));
  const window = new BrowserWindow({ width: 1280, height: 900, show: false, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ entryPoints: [path.join(__dirname, 'fixtures/memorySettings.jsx')], bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.join(__dirname, '../dist/assets');
    const styles = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(directory, 'index.html'), `<html><head>${styles.map(name => `<link rel="stylesheet" href="${pathToFileURL(path.join(assets, name)).href}">`).join('')}</head><body><div id="root"></div><script>window.fixtureMcpTools = Array.from({length: 60}, (_, i) => 'tool_' + i)</script><script src="fixture.js"></script></body></html>`);
    await window.loadFile(path.join(directory, 'index.html'));
    console.log(await window.webContents.executeJavaScript(`(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 40));
      const check = (value, message) => { if (!value) throw new Error(message); };
      for (let i = 0; i < 100 && !document.querySelector('dialog[open]'); i++) await tick();
      const tab = id => document.querySelector('#settings-tab-' + id);
      const panel = id => document.querySelector('#settings-panel-' + id);
      check(tab('general').getAttribute('aria-selected') === 'true', 'General opens by default');
      check(document.querySelectorAll('[role=tablist][aria-label="Settings sections"] [role=tab]').length === 12, '12 settings tabs after personalization merge');
      const expected = {general:['Startup & background','Git identity','About Continuum','mk-saadi','https://github.com/mk-saadi'], personalization:['Assistant identity','Default response preferences','Saved personas','Model overrides'], models:['Cloud providers'], agents:['Sub-agents','Global skills'], permissions:['Stop after tool failures','Extra read-only runtime paths'], memory:['Global memory defaults','Saved memories'], storage:['Model Directory','App Data Directory','Workspace recovery storage','Offline document chat','Token history retention']};
      for (const style of ['flat','skeu']) {
        document.documentElement.dataset.style = style;
        document.documentElement.dataset.appearance = style;
        for (const theme of ['light','dark']) {
          window.setFixtureTheme(theme);
          for (const [id, labels] of Object.entries(expected)) {
            tab(id).click(); await tick(); await tick();
            for (const label of labels) check(panel(id).textContent.includes(label), id + ': ' + label);
            const close = document.querySelector('[aria-label="Close settings"]').getBoundingClientRect();
            check(close.top >= 0 && close.bottom <= innerHeight, 'Close remains visible');
          }
        }
      }
      tab('personalization').click(); await tick();
      check(panel('personalization').querySelector('#global-llm-name'), 'Personalization includes identity');
      check(!tab('branding') && !tab('generation'), 'Legacy tabs merged');
      check(!panel('models').querySelector('details'), 'Cloud providers exclude generation');
      check(!panel('agents').textContent.includes('Git identity') && !panel('agents').textContent.includes('Stop after tool failures'), 'Agents excludes moved sections');
      check(!panel('storage').textContent.includes('Extra read-only runtime paths'), 'Runtime paths moved');
      check(!panel('memory').textContent.includes('Enable memory for this chat'), 'Current-chat toggle removed from modal');
      for (const id of ['personalization','memory']) {
        tab(id).click(); await tick();
        if (id === 'personalization') { [...panel(id).querySelectorAll('summary')].find(node => node.textContent === 'Model overrides').click(); await tick(); }
        const details = panel(id).querySelectorAll('details');
        for (const detail of details) { detail.open = true; }
        await tick(); await tick();
        check(!panel(id).textContent.includes('Auto-Compress Long Chats'), 'Compression stays outside Settings');
        check(id !== 'memory' || (!panel(id).textContent.includes('Model overrides') && details.length === 1), 'Memory has global defaults only');
        const model = id === 'memory' ? details[0] : panel(id).querySelector('[data-model-profile]');
        const field = id === 'memory' ? model.querySelector('input[type=checkbox]') : model.querySelector('textarea');
        if (id === 'memory') field.closest('label').click();
        else {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
          setter.call(field, 'Moved prompt'); field.dispatchEvent(new Event('input', { bubbles:true }));
        }
        await tick();
        [...model.querySelectorAll('button')].find(button => button.textContent === 'Save defaults').click(); await tick();
        check(window.savedProfile.modelPath === (id === 'memory' ? undefined : '/models/test.gguf'), 'Save retains global or model scope');
        check(id === 'memory' ? window.savedProfile.patch.memoryEnabled === false : window.savedProfile.patch.systemPrompt === 'Moved prompt', 'Moved control saves patch');
      }
      return 'PASS: General default, all moved sections, model saves, Flat/Skeu and light/dark navigation';
    })()`));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
    await window.webContents.executeJavaScript(`document.querySelector('#settings-tab-general').click(); window.setFixtureTheme('dark');`);
    await new Promise(resolve => setTimeout(resolve, 100));
    await fs.writeFile('/tmp/settings-general-dark.png', (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript(`window.setFixtureTheme('light');`);
    await new Promise(resolve => setTimeout(resolve, 100));
    await fs.writeFile('/tmp/settings-general-light.png', (await window.webContents.capturePage()).toPNG());
  } finally {
    window.destroy();
    await fs.rm(directory, { recursive: true, force: true });
    app.quit();
  }
});
