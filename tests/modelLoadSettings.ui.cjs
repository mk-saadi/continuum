// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/modelLoadSettings.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'model-load-ui-'));
  const window = new BrowserWindow({ show: false, width: 1100, height: 900, webPreferences: { sandbox: true, backgroundThrottling: false } });
  try {
    await esbuild.build({ stdin: { contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import ModelSettingsModal from './src/components/ModelSettingsModal';
      const root = createRoot(document.getElementById('root'));
      const baseConfig = { contextLength: 8192, threads: 4, evalBatch: 2048, physicalBatch: 512, parallel: 1, gpuOffload: 'auto', flashAttention: 'auto', cacheTypeK: 'f16', cacheTypeV: 'f16', mlock: false, chatTemplate: 'auto', reasoningFormat: 'auto' };
      window.savedConfig = {}; window.projectors = {};
      window.api = {
        getModelLoadConfig: async id => ({ ...(Object.hasOwn(window.projectors, id) ? { projectorPath: window.projectors[id] } : {}), config: { ...baseConfig, ...window.savedConfig }, remembered: Object.keys(window.savedConfig).length > 0 }),
        launchEngine: async (_id, config) => { window.launched = config; window.savedConfig = config; window.projectors[_id] = config.mmprojPath; return { success: true }; },
      };
      const moeModel = { id: 'model', name: 'Gemma4 A4B', architecture: 'gemma4', isMoe: true, expertCount: 128, mtpLayers: 1 };
      window.renderLoad = (model = moeModel) => root.render(<ModelSettingsModal model={model} onClose={() => {}} onLoaded={() => {}} />);
      window.renderEmpty = () => root.render(<React.Fragment />);
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'),
      define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.join(process.cwd(), 'dist/assets');
    const css = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(directory, 'fixture.css'), (await Promise.all(css.map(name => fs.readFile(path.join(assets, name), 'utf8')))).join('\n'));
    await fs.writeFile(path.join(directory, 'index.html'), '<link rel="stylesheet" href="fixture.css"><style>body{background:#10131c;--surface:#191e2e;--bg-secondary:#10131c;--window-shadow:#00000066;--edit-border:#65718c;--border:#343c53;--text-primary:#e6e8f0;--text-secondary:#b4bdce;--text-muted:#8290aa;--input:#141925;--accent:#eba074;--active-chat:#3c3048;--surface-hover:#252b3d;--control-border:#343c53;--on-accent:#10131c}</style><div id="root"></div><script src="fixture.js"></script>');
    await window.loadFile(path.join(directory, 'index.html'));
    await window.webContents.executeJavaScript(`(async () => {
      document.documentElement.dataset.theme = 'dark';
      document.documentElement.dataset.appearance = 'skeu';
      const tick = () => new Promise(resolve => setTimeout(resolve, 80));
      const check = (value, message) => { if (!value) throw new Error(message); };
      const change = (element, value) => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); };
      const field = label => { const node = [...document.querySelectorAll('label')].find(node => node.textContent === label); return node?.parentElement.querySelector('select'); };
      const numberField = label => { const node = [...document.querySelectorAll('label')].find(node => node.textContent.replaceAll('*', '').trim() === label); return node?.parentElement.querySelector('input[type=number]'); };
      const toggle = label => { const node = [...document.querySelectorAll('label')].find(node => node.textContent.includes(label)); return node?.querySelector('input'); };
      const setNumber = (element, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const submit = () => { document.querySelector('button[type=submit]').click(); };
      const remount = async () => { window.renderEmpty(); await tick(); window.renderLoad(); await tick(); };

      // New controls render with safe defaults.
      window.renderLoad(); await tick();
      check(!document.querySelector('#advanced-load-settings').closest('details').open, 'Advanced settings start closed');
      check(numberField('Context length').checkVisibility(), 'Everyday context control is visible');
      for (const label of ['CPU threads', 'Evaluation batch size', 'Physical batch size', 'Concurrent predictions']) {
        check(numberField(label).checkVisibility(), label + ' is visible with Advanced closed');
      }
      for (const label of ['K-Cache Precision', 'V-Cache Precision', 'KV Cache Offload']) {
        check(field(label).checkVisibility(), label + ' is visible with Advanced closed');
      }
      check(toggle('Multi-token prediction (MTP)').checkVisibility(), 'MTP is visible with Advanced closed');
      [...document.querySelectorAll('summary')].find(summary => summary.textContent.trim() === 'Advanced settings').click(); await tick();
      check(document.querySelector('#advanced-load-settings').closest('details').open, 'Advanced settings expand inside the same modal');
      check(document.querySelectorAll('dialog').length === 1, 'Only one settings dialog exists');
      const advancedToggle = document.querySelector('#advanced-load-settings').closest('details').querySelector('summary');
      advancedToggle.click(); await tick();
      check(!document.querySelector('#advanced-load-settings').checkVisibility(), 'Collapsing hides advanced controls');
      advancedToggle.click(); await tick();

      for (const label of ['Chat Template', 'Reasoning Format']) {
        const labelNode = [...document.querySelectorAll('label')].find(node => node.textContent === label);
        const trigger = labelNode.parentElement.querySelector('button[aria-haspopup]');
        trigger.scrollIntoView({block: 'end'}); await tick();
        trigger.click(); await tick();
        const menu = document.querySelector('[role=listbox]');
        const bounds = menu.getBoundingClientRect();
        const dialogBounds = document.querySelector('dialog').getBoundingClientRect();
        const triggerBounds = trigger.getBoundingClientRect();
        check(bounds.bottom <= dialogBounds.bottom && bounds.right <= dialogBounds.right, 'Dropdown stays inside dialog bounds');
        if (dialogBounds.bottom - triggerBounds.bottom - 14 < bounds.height)
          check(bounds.top < triggerBounds.top, 'Dropdown opens upwards when there is insufficient space below');
        const last = menu.querySelector('button[role=option]:last-child');
        const lastBounds = last.getBoundingClientRect();
        check(lastBounds.bottom <= bounds.bottom, 'Last option is visible');
        check(document.elementFromPoint(lastBounds.x + lastBounds.width / 2, lastBounds.y + lastBounds.height / 2)?.closest('[role=option]') === last, 'Last option is not clipped or covered');
        const scroller = trigger.closest('.model-settings-body');
        const oldScroll = scroller.scrollTop;
        scroller.scrollTop -= 20; scroller.dispatchEvent(new Event('scroll')); await tick();
        if (oldScroll !== scroller.scrollTop) {
          const movedMenu = menu.getBoundingClientRect();
          const movedTrigger = trigger.getBoundingClientRect();
          check(Math.abs(movedMenu.top - movedTrigger.bottom - 6) < 2 || Math.abs(movedTrigger.top - movedMenu.bottom - 6) < 2,
            'Dropdown stays attached when scrolling, including when it flips direction');
        }
        menu.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); await tick();
        check(!document.querySelector('[role=listbox]'), 'Escape closes dropdown');
      }

      const footerButton = text => [...document.querySelectorAll('footer button')].find(button => button.textContent.trim() === text);
      setNumber(numberField('Context length'), '4096');
      setNumber(numberField('Host prompt cache (MiB)'), '0');
      setNumber(numberField('Context checkpoints'), '0');
      await tick();
      footerButton('Reset to defaults').click(); await tick();
      check(numberField('Context length').value === '8192', 'Reset restores context default');
      check(Object.keys(window.savedConfig).length === 0, 'Reset does not persist before loading');
      const loadHeight = document.querySelector('button[type=submit]').getBoundingClientRect().height;
      for (const label of ['Cancel', 'Reset to defaults'])
        check(Math.abs(footerButton(label).getBoundingClientRect().height - loadHeight) < 1, label + ' matches load button height');

      check(field('KV Cache Offload'), 'KV cache offload control exists');
      check(field('Load Mode'), 'Load mode control exists');
      check(numberField('MoE Expert Count'), 'MoE expert count control exists');
      check(numberField('Host prompt cache (MiB)').value === '2048', 'Host snapshots default to 2048 MiB');
      check(numberField('Context checkpoints').value === '32', 'Context checkpoints default to 32');
      check(field('KV Cache Offload').value === 'gpu', 'KV offload defaults to GPU');
      check(field('Load Mode').value === 'auto', 'Load mode defaults to auto');
      check(numberField('MoE Expert Count').value === '', 'MoE expert count defaults to auto');
      check(toggle('Lock in System RAM').disabled === false, 'mlock stays editable while load mode is auto');
      check(numberField('MoE Expert Count').disabled === false, 'MoE expert count enabled when architecture is known');
      check([...document.querySelectorAll('p')].some(node => node.textContent.includes('this model reports 128')), 'Detected expert count surfaced in the hint');

      change(field('MoE expert placement'), 'cpu'); await tick();
      change(field('Lazy loading'), 'on'); await tick();
      change(field('GPU placement'), 'all'); await tick();
      toggle('Automatic memory fitting').click(); await tick();
      setNumber(numberField('GPU expert cache (MiB)'), '10240'); await tick();
      setNumber(numberField('Expert cache CPU share'), '0.25'); await tick();
      setNumber(numberField('MTP draft depth'), '2'); await tick();
      // Change the new settings and verify they reach the launch payload.
      change(field('Load Mode'), 'none'); await tick();
      check(toggle('Lock in System RAM').disabled === true, 'mlock follows the load mode selection');
      check(toggle('Lock in System RAM').checked === false, 'Load mode none implies mlock off');
      change(field('KV Cache Offload'), 'cpu'); await tick();
      change(field('K-Cache Precision'), 'q8_0'); await tick();
      setNumber(numberField('MoE Expert Count'), '120'); await tick();
      setNumber(numberField('Host prompt cache (MiB)'), '2048'); await tick();
      submit(); await tick();
      check(window.launched.gpuOffload === 'all' && window.launched.autoFit === false, 'Explicit GPU placement reaches launch');
      check(window.launched.moePlacement === 'cpu' && window.launched.moeCacheMiB === 10240 && window.launched.moeCacheCpuShare === 0.25, 'Expert caching reaches launch');
      check(window.launched.lazyMode === 'on' && window.launched.mtpDraftMax === 2, 'Lazy loading and MTP depth reach launch');
      check(window.launched.loadMode === 'none', 'Load mode none reaches the launch payload');
      check(window.launched.kvCacheOffload === 'cpu', 'KV offload reaches the launch payload');
      check(window.launched.moeExpertCount === 120, 'MoE expert count reaches the launch payload');
      check(window.launched.promptCacheMiB === 2048, 'Custom host cache budget reaches launch payload');
      check(window.launched.cacheTypeK === 'q8_0' && window.launched.cacheTypeV === 'f16', 'Explicit K/V precision is not overwritten');
      check(window.launched.mlock === false, 'mlock off for load mode none');

      // Values persist across a reload of the modal.
      await remount();
      check(field('Load Mode').value === 'none', 'Load mode persisted');
      check(numberField('GPU expert cache (MiB)').value === '10240', 'Expert cache persisted');
      check(numberField('MTP draft depth').value === '2', 'MTP depth persisted');
      check(field('MoE expert placement').value === 'cpu', 'Expert placement persisted');

      check(field('KV Cache Offload').value === 'cpu', 'KV offload persisted');
      check(numberField('MoE Expert Count').value === '120', 'MoE expert count persisted');
      check(numberField('Host prompt cache (MiB)').value === '2048', 'Custom cache budget restored');
      for (const value of ['', '-1', '0.5', '2147483648']) {
        setNumber(numberField('Host prompt cache (MiB)'), value); await tick();
        window.launched = null; submit(); await tick();
        check(!window.launched, 'Invalid host cache budget blocks launch: ' + value);
      }
      setNumber(numberField('Host prompt cache (MiB)'), '0'); await tick();
      submit(); await tick();
      check(window.launched.promptCacheMiB === 0, 'Zero explicitly disables host snapshots');
      await remount();
      check(numberField('Host prompt cache (MiB)').value === '0', 'Disabled snapshot choice restored');
      check(field('K-Cache Precision').value === 'q8_0', 'K precision persisted');
      check(field('V-Cache Precision').value === 'f16', 'V precision persisted');

      // mlock-style load modes imply and pin the mlock option.
      change(field('Load Mode'), 'mmap+mlock'); await tick();
      check(toggle('Lock in System RAM').checked === true && toggle('Lock in System RAM').disabled === true, 'mmap+mlock implies locked mlock');
      submit(); await tick();
      check(window.launched.loadMode === 'mmap+mlock' && window.launched.mlock === true, 'mmap+mlock payload keeps mlock');

      // A saved config from before these settings existed still loads unchanged.
      window.savedConfig = { contextLength: 8192, threads: 4, evalBatch: 2048, physicalBatch: 512, parallel: 1,
        gpuOffload: 'auto', mlock: true, flashAttention: 'auto', cacheTypeK: 'q4_0', cacheTypeV: 'q4_0',
        chatTemplate: 'auto', reasoningFormat: 'auto' };
      await remount();
      check(field('Load Mode').value === 'auto', 'Old config loads with load mode auto');
      check(field('KV Cache Offload').value === 'gpu', 'Old config loads with GPU KV offload');
      check(numberField('MoE Expert Count').value === '', 'Old config loads with auto expert count');
      check(toggle('Lock in System RAM').checked === true && toggle('Lock in System RAM').disabled === false, 'Old mlock config preserved and editable');
      check(field('K-Cache Precision').value === 'q4_0' && field('V-Cache Precision').value === 'q4_0', 'Old precision preserved');
      submit(); await tick();
      check(window.launched.mlock === true && window.launched.loadMode === 'auto', 'Old config launch payload unchanged');
      check(window.launched.kvCacheOffload === 'gpu' && window.launched.moeExpertCount === null, 'New defaults attach to old configs');

      // Without architecture metadata the expert count cannot be forwarded, so it is disabled.
      window.renderLoad({ id: 'dense', name: 'Dense' }); await tick();
      check(numberField('MoE Expert Count').disabled === true, 'Unknown architecture disables the expert count input');
      check(![...document.querySelectorAll('label')].some(node => node.textContent.includes('Offload vision projector')), 'Projector offload control is hidden without a projector');
    })()`);
    await window.webContents.executeJavaScript(`(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 80));
      const check = (value, text) => { if (!value) throw new Error(text); };
      const model = { id: 'vision-choice', name: 'Vision model', projectorCandidates: [{ path: '/models/vision.gguf', name: 'mmproj-vision.gguf' }] };
      const render = async value => { window.renderEmpty(); await tick(); window.renderLoad(value); await tick(); };
      await render(model); window.launched = null;
      document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await tick();
      check(!window.launched && document.querySelector('[role=alert]').textContent.includes('none is selected'), 'First load warns instead of launching');
      document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await tick();
      check(window.launched.mmprojPath === null, 'Text-only confirmation can launch');
      await render(model);
      const select = [...document.querySelectorAll('select')].find(select => [...select.options].some(option => option.value === '/models/vision.gguf'));
      check(select.value === '', 'Text-only selection restored');
      select.value = '/models/vision.gguf'; select.dispatchEvent(new Event('change', { bubbles: true })); await tick();
      window.launched = null; document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await tick();
      check(window.launched.mmprojPath === '/models/vision.gguf', 'Selected projector launches without warning');
      await render(model);
      check([...document.querySelectorAll('select')].find(select => [...select.options].some(option => option.value === '/models/vision.gguf')).value === '/models/vision.gguf', 'Last projector restored on reopen');
      const offloadToggle = () => [...document.querySelectorAll('label')].find(node => node.textContent.includes('Offload vision projector'))?.querySelector('input');
      check(offloadToggle(), 'Projector offload control exists with a projector');
      check(offloadToggle().checked === true, 'Projector offload defaults to on (GPU)');
      offloadToggle().click(); await tick();
      window.launched = null; document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await tick();
      check(window.launched.mmprojOffload === false, 'CPU projector placement reaches the launch payload');
      await render(model);
      check(offloadToggle().checked === false, 'Projector offload choice is remembered');
      check([...document.querySelectorAll('select')].find(select => [...select.options].some(option => option.value === '/models/vision.gguf')).value === '/models/vision.gguf', 'Selected projector still restored after offload change');
      await render({ ...model, projectorCandidates: [{ path: '/models/replacement.gguf', name: 'Replacement' }] });
      check(document.querySelector('[role=alert]').textContent.includes('no longer'), 'Missing saved projector explained');

      // Live memory estimate reacts to projector selection and device placement.
      window.savedConfig = {};
      const richModel = { id: 'rich', name: 'Rich', architecture: 'qwen3', layerCount: 64, attentionHeads: 32, kvHeads: 8, embeddingLength: 4096,
        fileIdentity: { size: 10 * 1024 * 1024 * 1024 },
        mmprojPath: '/models/vision.gguf',
        projectorCandidates: [{ path: '/models/vision.gguf', name: 'mmproj-vision.gguf', fileIdentity: { size: 900 * 1024 * 1024 } }] };
      const memoryValue = label => {
        const span = [...document.querySelectorAll('span')].find(node => node.textContent.includes(label) && node.querySelector('strong'));
        return span?.querySelector('strong')?.textContent ?? null;
      };
      await render(richModel);
      const vramWithProjector = memoryValue('GPU VRAM');
      check(vramWithProjector && !vramWithProjector.includes('unknown'), 'Memory estimate renders a numeric VRAM total');
      check(memoryValue('System RAM') && !memoryValue('System RAM').includes('unknown'), 'Memory estimate renders a numeric RAM total');
      check(offloadToggle().checked === true, 'A preselected projector defaults to GPU placement');
      // Removing the projector drops its ~900 MiB out of the VRAM estimate.
      await render({ ...richModel, mmprojPath: null });
      check(memoryValue('GPU VRAM') !== vramWithProjector, 'VRAM estimate reflects the projector selection');
      // Keeping the projector on the CPU moves its size into the RAM estimate.
      await render(richModel);
      const ramOnGpu = memoryValue('System RAM');
      offloadToggle().click(); await tick();
      check(memoryValue('System RAM') !== ramOnGpu, 'RAM estimate updates when the projector moves to CPU');
      // Moving the KV cache to the CPU lowers VRAM and raises RAM.
      const vramBeforeKv = memoryValue('GPU VRAM');
      const ramBeforeKv = memoryValue('System RAM');
      const kvOffloadSelect = [...document.querySelectorAll('select')].find(select => [...select.options].some(option => option.value === 'cpu') && [...select.options].some(option => option.value === 'gpu'));
      kvOffloadSelect.value = 'cpu'; kvOffloadSelect.dispatchEvent(new Event('change', { bubbles: true })); await tick();
      check(memoryValue('GPU VRAM') !== vramBeforeKv, 'VRAM estimate updates when the KV cache moves to CPU');
      check(memoryValue('System RAM') !== ramBeforeKv, 'RAM estimate updates when the KV cache moves to CPU');
    })()`);
    await window.webContents.executeJavaScript(`window.renderEmpty()`);
    await new Promise(resolve => setTimeout(resolve, 80));
    await window.webContents.executeJavaScript(`window.renderLoad({ id: 'preview', name: 'Gemma4-26B-A4B-Uncensored-Q4_K_M.gguf', generalName: 'Gemma 4 26B A4B', architecture: 'gemma4', contextLength: 262144, layerCount: 64, expertCount: 128, activeExpertCount: 8, embeddingLength: 4096, attentionHeads: 32, kvHeads: 8, declaredCapabilities: { image: true } })`);
    await new Promise(resolve => setTimeout(resolve, 600));
    await window.webContents.capturePage();
    await new Promise(resolve => setTimeout(resolve, 150));
    await fs.writeFile('/tmp/model-load-preview.png', (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript(`[...document.querySelectorAll('summary')].find(summary => summary.textContent.trim() === 'Advanced settings').click()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    await window.webContents.capturePage();
    await new Promise(resolve => setTimeout(resolve, 150));
    await fs.writeFile('/tmp/model-load-advanced-preview.png', (await window.webContents.capturePage()).toPNG());
    console.log('Advanced load settings modal: controls, launch payload, persistence, and legacy config loading passed.');
  } finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
