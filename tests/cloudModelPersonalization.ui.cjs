const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-personalization-'));
  const window = new BrowserWindow({ width: 1100, height: 900, show: false, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ entryPoints: [path.join(__dirname, 'fixtures/cloudModelPersonalization.jsx')], bundle: true, loader: { ".png": "dataurl" }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script>');
    await window.loadFile(path.join(directory, 'index.html'));
    console.log(await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 100));
      const check = (condition, message) => { if (!condition) throw new Error(message); };
      await wait(); await wait();
      const saved = () => JSON.parse(localStorage.getItem('cloud-model-favorites'));
      const profiles = () => [...document.querySelectorAll('[data-model-profile]')];
      check(window.calls.join() === 'basalt', 'only configured text providers refresh');
      check(saved().basalt.join() === 'current-model', 'deprecated favorite pruned on refresh');
      check(saved().other.join() === 'keep-me', 'other provider favorites preserved');
      check(profiles().length === 1 && profiles()[0].dataset.modelProfile === 'cloud:basalt:current-model', 'cloud profile uses routing identity');
      const input = document.querySelector('input[aria-label^="Display name"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'My cloud assistant');
      input.dispatchEvent(new Event('input', { bubbles: true })); await wait();
      check(window.avatarSettings.perModelNames['cloud:basalt:current-model'] === 'My cloud assistant', 'cloud display name persists under exact model identity');
      document.querySelector('[data-model-profile] summary').click(); await wait();
      const prompt = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(prompt, 'My cloud instructions');
      prompt.dispatchEvent(new Event('input', { bubbles: true })); await wait();
      [...document.querySelectorAll('button')].find(button => button.textContent === 'Save defaults').click(); await wait();
      check(window.savedProfile.modelPath === 'cloud:basalt:current-model' && window.savedProfile.patch.systemPrompt === 'My cloud instructions', 'response preferences save for the correct cloud model');
      const refresh = () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Refresh models');
      window.failRefresh = true; refresh().click(); await wait();
      check(saved().basalt.includes('current-model'), 'failed refresh preserves favorites');
      check(!profiles().length && document.body.textContent.includes('Provider offline'), 'failed refresh hides unverified stale models and shows error');
      window.failRefresh = false; refresh().click(); await wait();
      const trigger = document.querySelector('button[aria-haspopup="listbox"]');
      trigger.click(); await wait();
      const star = document.querySelector('[aria-label="Add Another Model to favorites"]');
      check(star, 'provider models can be favorited'); star.click(); await wait();
      check(saved().basalt.includes('another-model'), 'new favorite shares model picker storage');
      check(profiles().length === 2, 'new favorite exposes customization');
      document.querySelector('[aria-label="Remove Another Model · Basalt from favorites"]').click(); await wait();
      check(!saved().basalt.includes('another-model'), 'unfavorite removes cloud model');
      window.catalog = []; refresh().click(); await wait();
      check(saved().basalt.length === 0 && !profiles().length, 'successful empty list removes all unavailable favorites');
      check(window.changed > 0, 'model picker receives favorite updates');
      return 'Cloud personalization UI checks passed';
    })()`));
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.quit(); }
});
