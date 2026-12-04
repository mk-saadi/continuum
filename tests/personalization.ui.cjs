// Controlled renderer test; does not send model requests or use the user's data.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'personalization-ui-'));
  const window = new BrowserWindow({ width: 1280, height: 900, show: false, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ entryPoints: [path.join(__dirname, 'fixtures/memorySettings.jsx')], bundle: true, loader: { '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.join(__dirname, '../dist/assets');
    const styles = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(directory, 'index.html'), `<html><head>${styles.map(name => `<link rel="stylesheet" href="${pathToFileURL(path.join(assets, name)).href}">`).join('')}</head><body><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await window.loadFile(path.join(directory, 'index.html'));
    console.log(await window.webContents.executeJavaScript(`(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 50));
      const check = (value, message) => { if (!value) throw new Error(message); };
      const button = (root, text) => [...root.querySelectorAll('button')].find(b => b.textContent === text);
      const input = (root, label) => { const node = [...root.querySelectorAll('label')].find(node => node.textContent.startsWith(label)); return document.getElementById(node.htmlFor); };
      const type = (field, value) => { const prototype = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); };
      const choose = async (root, label, choice) => { const trigger = root.querySelector('button[aria-label="' + label + '"]'); check(trigger, 'Missing characteristic ' + label); trigger.scrollIntoView({ block: 'center' }); await tick(); trigger.click(); await tick(); const option = [...document.querySelectorAll('button[role=option]')].find(node => node.textContent.trim() === choice); check(option, 'Missing option ' + label + ': ' + choice + ' from ' + [...document.querySelectorAll('button[role=option]')].map(node => node.textContent)); option.click(); await tick(); };
      for (let i = 0; i < 100 && !document.querySelector('dialog[open]'); i++) await tick();
      check(!document.querySelector('#settings-tab-branding') && !document.querySelector('#settings-tab-generation'), 'Old tabs replaced');
      document.querySelector('#settings-tab-personalization').click(); await tick(); await tick();
      const panel = document.querySelector('#settings-panel-personalization');
      check(panel.querySelector('#global-llm-name'), 'Global identity preserved');
      check(panel.querySelectorAll('button[aria-label="Base style and tone"]').length === 1, 'Default characteristics shown');
      await choose(panel, 'Warmth', 'More');
      button(panel, 'Save defaults').click(); await tick();
      check(window.savedProfile.modelPath === undefined && window.savedProfile.patch.characteristics.warmth === 'more', 'Global characteristics save');
      button(panel, 'Create persona').click(); await tick();
      let form = panel.querySelector('form');
      type(input(form, 'Persona name'), 'Rio'); type(input(form, 'Custom instructions'), 'Calm, formal, and precise.'); await tick();
      await choose(form, 'Base style and tone', 'Professional');
      button(form, 'Save persona').click(); await tick(); await tick();
      check(window.savedPersona.name === 'Rio' && window.savedPersona.characteristics.tone === 'professional', 'Persona saves structured characteristics and prompt');
      panel.querySelector('[aria-label="Edit Rio"]').click(); await tick();
      form = panel.querySelector('form'); check(input(form, 'Custom instructions').value === 'Calm, formal, and precise.', 'Persona editor restores instructions');
      type(input(form, 'Description'), 'A precise assistant'); await tick();
      document.querySelector('#settings-tab-general').click(); await tick(); document.querySelector('#settings-tab-personalization').click(); await tick();
      check(input(panel.querySelector('form'), 'Description').value === 'A precise assistant', 'Draft survives tab switches');
      button(panel.querySelector('form'), 'Cancel').click(); await tick();
      check(panel.textContent.includes('Discard unsaved'), 'Unsaved edits protected');
      button(panel, 'Discard changes').click(); await tick();
      panel.querySelector('[aria-label="Duplicate Rio"]').click(); await tick(); await tick();
      check(panel.querySelector('[aria-label="Edit Rio (copy)"]'), 'Duplicate appears');
      panel.querySelector('[aria-label="Delete Rio (copy)"]').click(); await tick();
      check(panel.querySelector('[aria-label="Edit Rio (copy)"]'), 'Delete requires confirmation');
      panel.querySelector('[aria-label="Delete Rio (copy)"]').click(); await tick(); await tick();
      check(!panel.querySelector('[aria-label="Edit Rio (copy)"]'), 'Confirmed delete removes persona');
      const overrides = [...panel.querySelectorAll('summary')].find(node => node.textContent === 'Model overrides');
      check(!overrides.parentElement.open, 'Model overrides collapsed initially'); overrides.click(); await tick();
      const model = panel.querySelector('[data-model-profile]');
      model.querySelector('summary').click(); await tick(); await tick();
      await choose(model, 'Base style and tone', 'Friendly');
      button(model, 'Save defaults').click(); await tick();
      check(window.savedProfile.modelPath === '/models/test.gguf' && window.savedProfile.patch.characteristics.tone === 'friendly', 'Model characteristics save at model scope');
      await choose(model, 'Base style and tone', 'Use global setting');
      button(model, 'Save defaults').click(); await tick();
      check(!Object.hasOwn(window.savedProfile.patch.characteristics, 'tone'), 'Model characteristic can inherit global again');
      for (const style of ['flat', 'skeu']) for (const theme of ['light', 'dark']) {
        document.documentElement.dataset.style = style; document.documentElement.dataset.appearance = style; window.setFixtureTheme(theme); await tick();
        const close = document.querySelector('[aria-label="Close settings"]').getBoundingClientRect();
        check(close.top >= 0 && close.bottom <= innerHeight, 'Close stays visible');
        check(panel.scrollWidth <= panel.clientWidth + 1, 'No horizontal overflow');
      }
      overrides.click(); panel.scrollTop = 0; document.documentElement.dataset.style = 'skeu'; document.documentElement.dataset.appearance = 'skeu'; window.setFixtureTheme('dark'); await tick();
      return 'PASS: merged page, characteristics save/inherit, persona CRUD, draft preservation, and Flat/Skeu light/dark layout';
    })()`));
    await window.loadFile(path.join(directory, 'index.html'));
    await window.webContents.executeJavaScript(`(async () => {
      await new Promise(resolve => setTimeout(resolve, 150));
      document.documentElement.dataset.style = 'skeu'; document.documentElement.dataset.appearance = 'skeu'; window.setFixtureTheme('dark');
      document.querySelector('#settings-tab-personalization').click();
      await new Promise(resolve => setTimeout(resolve, 350));
    })()`);
    await fs.writeFile('/tmp/continuum-personalization-dark.png', (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript(`(async () => {
      await window.api.createAgent({ name: 'Rio', description: 'Calm, formal, and precise.', system_prompt: 'Respond in character.', characteristics: { tone: 'professional' } });
      document.querySelector('#settings-tab-general').click();
      document.querySelector('#settings-tab-personalization').click();
      const panel = document.querySelector('#settings-panel-personalization');
      const library = [...panel.querySelectorAll('h3')].find(node => node.textContent === 'Saved personas').closest('.settings-card');
      panel.scrollTop += library.getBoundingClientRect().top - panel.getBoundingClientRect().top - 16;
      await new Promise(resolve => setTimeout(resolve, 350));
    })()`);
    await fs.writeFile('/tmp/continuum-personalization-personas.png', (await window.webContents.capturePage()).toPNG());
  } catch (error) {
    console.error(error); process.exitCode = 1;
    await fs.writeFile('/tmp/continuum-personalization-failure.png', (await window.webContents.capturePage()).toPNG());
  } finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.exit(process.exitCode || 0); }
});
