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
      document.querySelector('#settings-tab-integrations').click();
      for (let i = 0; i < 100 && !document.querySelector('#settings-panel-integrations summary'); i++) await tick();
      const dialog = document.querySelector('dialog');
      const panel = document.querySelector('#settings-panel-integrations');
      panel.querySelector('summary').click();
      for (const style of ['flat', 'skeu']) {
        document.documentElement.dataset.style = style;
        document.documentElement.dataset.appearance = style;
        const input = panel.querySelectorAll('input[type=checkbox]')[45];
        const label = input.closest('label');
        label.scrollIntoView({ block: 'center' });
        await tick();
        const scroll = panel.scrollTop;
        check(scroll > 500, style + ': use a tool deep in the scrolling list');
        for (const enabled of [false, true]) {
          label.click(); await tick();
          check(input.checked === enabled, style + ': tool permission updated');
          check(!panel.querySelector('[aria-label="Delete MCP server: terminal"]').disabled, style + ': save completed');
          check(dialog.scrollTop === 0, style + ': outer dialog must not scroll');
          check(panel.scrollTop === scroll, style + ': tool list retains scroll position');
          const frame = dialog.getBoundingClientRect();
          const close = dialog.querySelector('[aria-label="Close settings"]').getBoundingClientRect();
          check(close.top >= frame.top && close.bottom <= frame.bottom, style + ': close button remains visible');
          const config = await window.api.getMcpConfig();
          check(config.mcpServers.terminal.disabledTools.includes('tool_45') === !enabled, style + ': permission persisted');
        }
      }
      return 'PASS: MCP enable/disable preserves modal controls and list position in both appearances';
    })()`));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    window.destroy();
    await fs.rm(directory, { recursive: true, force: true });
    app.quit();
  }
});
