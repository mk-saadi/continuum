const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'model-selector-ui-'));
  const window = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ stdin: { contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import ModelSelectorModal from './src/components/main-app/ModelSelectorModal';
      import { providerModelSelection } from './src/lib/providerModelSelection.mjs';
      const models = ['Gemma 4 26B A4B', 'Qwen 3.6 35B A3B', 'Qwen 3.8 27B', 'Spark 2.5 4B', 'Llama 3.1 8B'].map((name, index) => ({ id: '/models/' + index + '.gguf', modelPath: '/models/' + index + '.gguf', generalName: name, name, architecture: index ? 'qwen3moe' : 'gemma4', paramSize: index ? '35B' : '26B', quantization: 'Q4_K_M', fileIdentity: { size: (index + 1) * 1000000 }, sizeFormatted: '15.76 GB', hasVision: !index, hasTools: true, hasReasoning: !!index }));
      const cloudProviders = [{ id: 'deepseek', name: 'DeepSeek Flash', modelId: 'deepseek/deepseek-v4.1-flash', apiType: 'openai', configured: true }, { id: 'gemini', name: 'Gemini Flash Lite', modelId: 'google/gemini-2.5-flash-lite', configured: true }];
      window.savedOverrides = {}; window.api = { fetchCloudModels: async ({ id }) => ({ models: id === 'deepseek' ? ['deepseek/deepseek-v4.1-flash', 'deepseek/deepseek-chat'] : ['google/gemini-2.5-flash-lite'] }), getCapabilityOverrides: async () => window.savedOverrides, saveCapabilityOverrides: async (target, overrides) => { const key = target.type === 'local' ? JSON.stringify(['local',target.modelId]) : JSON.stringify(['cloud',target.provider,null,target.model]); window.savedOverrides[key] = overrides; return {...window.savedOverrides}; }, getCloudModelMetadata: async () => [{providerId:'deepseek', modelId:'deepseek/deepseek-v4.1-flash', providerName:'OpenRouter', contextLength:128000, maxOutputTokens:16000, pricing:{input:0.000001,output:0.000002}, capabilities:{reasoning:true,tools:true,image:false}}], launchEngine: async (id, options) => { window.launchCalls = [...(window.launchCalls || []), {id, options}]; return window.launchResult || {success:true,modelId:id}; }, getModelLoadConfig: async () => ({ config: {contextLength:8192, gpuLayers:12}, remembered: true }) };
      window.terminalAPI = { kill: async () => ({ success: true }) };
      const root = createRoot(document.getElementById('root'));
      localStorage.removeItem("cloud-model-favorites"); localStorage.removeItem("cloud-model-last-used");
      window.pickerVersion = 0;
      window.renderPicker = () => root.render(<ModelSelectorModal key={window.pickerVersion} models={models} cloudProviders={cloudProviders} engines={[{modelPath: models[0].id, modelName: models[0].generalName, isLoaded: true, capabilities: { image: true, audio: false }}]} activeChatProvider={{type: 'local'}} selectedModel={models[0].id} engineRunning onSelectProvider={value => { window.selectedProvider = value; }} onSelectModel={value => { window.selectedModel = value; }} onClose={() => { window.pickerClosed = true; }} onScan={() => { window.scanned = true; }} onLoaded={result => { window.loadedResult = result; }} onUnloadModel={modelPath => { window.unloaded = modelPath; }} />);
      function TwoLoadedPicker() {
        const [selected, setSelected] = React.useState(models[1].id);
        window.switchingSelected = selected;
        const engines = models.slice(0,2).map((model,index)=>({modelPath:model.id,modelName:model.generalName,isLoaded:true,port:8080+index}));
        window.switchingPort = engines.find(engine=>engine.modelPath===selected)?.port;
        return <ModelSelectorModal models={models} cloudProviders={cloudProviders} engines={engines} activeChatProvider={{type:'local'}} selectedModel={selected} engineRunning
          onSelectModel={setSelected} onSelectProvider={provider=>setSelected(providerModelSelection(provider,models[1].id))}
          onClose={()=>{}} onScan={()=>{}} onLoaded={()=>{}} onUnloadModel={()=>{}} />;
      }
      window.renderTwoLoaded = () => root.render(<TwoLoadedPicker />);
      window.renderPicker();
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.join(__dirname, '../dist/assets');
    const css = (await fs.readdir(assets)).filter(name => name.endsWith('.css'));
    await fs.writeFile(path.join(directory, 'fixture.css'), (await Promise.all(css.map(name => fs.readFile(path.join(assets, name), 'utf8')))).join('\n'));
    await fs.writeFile(path.join(directory, 'index.html'), `<link rel="stylesheet" href="fixture.css"><style>body{background:#10131c;--surface:#191e2e;--bg-secondary:#10131c;--control-border:#47516c;--edit-border:#65718c;--window-shadow:#00000066;--border:#343c53;--text-primary:#e6e8f0;--text-secondary:#b4bdce;--text-muted:#8290aa;--input:#141925;--accent:#eba074;--active-chat:#3c3048;--surface-hover:#252b3d}</style><div id="root"></div><script src="fixture.js"></script>`);
    await window.loadFile(path.join(directory, 'index.html'));
    await new Promise(resolve => setTimeout(resolve, 200));
    await fs.writeFile('/tmp/model-selector-preview.png', (await window.webContents.capturePage()).toPNG());
    const result = await window.webContents.executeJavaScript(`(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 50));
      const check = (value, message) => { if (!value) throw new Error(message); };
      const pickerBounds = document.querySelector('dialog').getBoundingClientRect();
      const list = () => [...document.querySelectorAll('section[data-model-source] > ul > li')];
      check(list().length === 7, 'Both groups visible together');
      check(list()[0].getBoundingClientRect().height <= 64, 'Compact card height with 12px padding');
      const sortSelect = document.querySelector('[aria-label="Sort models"]');
      sortSelect.value = 'size'; sortSelect.dispatchEvent(new Event('change', {bubbles:true})); await tick();
      check(document.querySelector('[data-model-source="local"] > ul > li').textContent.includes('Llama'), 'Size sort stays within local group');
      check(document.querySelector('[data-model-source="cloud"] > ul > li').textContent.includes('DeepSeek'), 'Cloud group retains alphabetical order');
      sortSelect.value = 'name'; sortSelect.dispatchEvent(new Event('change', {bubbles:true})); await tick();
      check(document.querySelector('[aria-label="Image input: verified by loaded engine"]'), 'Runtime verification shown');
      check(document.querySelector('[aria-label="Audio input: unsupported"]'), 'Unsupported media distinguished');
      check(document.querySelectorAll('[aria-label^="Edit capabilities for "]').length === 5, 'Only individual models have editors');
      document.querySelector('[aria-label="Edit capabilities for Gemma 4 26B A4B"]').click(); await tick();
      check(!window.selectedModel && !window.selectedProvider, 'Editing does not select a model');
      check(!document.querySelector('[aria-label="Context window tokens"]'), 'Local editor excludes context override');
      let audio = document.querySelector('[aria-label="Audio capability"]');
      audio.value = 'on'; audio.dispatchEvent(new Event('change',{bubbles:true})); await tick();
      document.querySelector('form').requestSubmit(); await tick();
      check(document.querySelector('[aria-label="Audio input: enabled by you"]'), 'Saved override updates capability icon');
      document.querySelector('[aria-label="Edit capabilities for Gemma 4 26B A4B"]').click(); await tick();
      check(document.querySelector('[aria-label="Audio capability"]').value === 'on', 'Override restored on reopen');
      [...document.querySelectorAll('button')].find(button => button.textContent === 'Reset to automatic').click(); await tick();
      document.querySelector('form').requestSubmit(); await tick();
      check(document.querySelector('[aria-label="Audio input: unsupported"]'), 'Reset restores runtime detection');
      const search = document.querySelector('[aria-label="Search models"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(search, 'no matching model'); search.dispatchEvent(new Event('input', {bubbles:true})); await tick();
      check(!list().length && document.body.textContent.includes('No models match your search.'), 'Empty search state');
      setter.call(search, 'deepseek'); search.dispatchEvent(new Event('input', {bubbles:true})); await tick();
      check(list().length === 1 && list()[0].textContent.includes('DeepSeek'), 'Search includes cloud models');
      list()[0].querySelector('button').click(); await tick();
      check(list()[0].textContent.includes('Choose a model'), 'Provider row expands to a model picker');
      list()[0].querySelector('button[aria-haspopup="listbox"]').click(); await tick();
      [...document.querySelectorAll('[role="option"]')].find(option => /flash/i.test(option.textContent)).click(); await tick();
      check(window.selectedProvider.provider === 'deepseek' && window.selectedProvider.model === 'deepseek/deepseek-v4.1-flash' && window.pickerClosed, 'Cloud model selection preserved');
      const cloudEditor = () => document.querySelector('[data-model-source="cloud-model"] [aria-label^="Edit capabilities for "]');
      check(!document.querySelector('[data-model-source="cloud"] [aria-label^="Edit capabilities for "]'), 'Provider rows have no capability editor');
      cloudEditor().click(); await tick();
      const context = document.querySelector('[aria-label="Context window tokens"]');
      setter.call(context, '256000'); context.dispatchEvent(new Event('input',{bubbles:true})); await tick();
      for (const [label, value] of [['Input', '2'], ['Output', '8']]) {
        const field = document.querySelector('[aria-label="' + label + ' price per million tokens"]');
        setter.call(field,value); field.dispatchEvent(new Event('input',{bubbles:true})); await tick();
      }

      document.querySelector('form').requestSubmit(); await tick();
      cloudEditor().click(); await tick();
      check(document.querySelector('[aria-label="Context window tokens"]').value === '256000', 'Specific cloud model context saved and restored');
      check(document.querySelector('[aria-label="Input price per million tokens"]').value === '2' && document.querySelector('[aria-label="Output price per million tokens"]').value === '8', 'Per-model prices saved and restored');
      document.querySelector('[aria-label="Close capability editor"]').click(); await tick();

      document.querySelector('[aria-label="Clear model search"]').click(); await tick();
      check(!document.querySelector('[aria-label="Model source"]'), 'Source filter tabs removed');
      check(document.querySelectorAll('[data-model-source="local"] > ul > li').length === 5, 'Local models grouped');
      check(document.querySelectorAll('[data-model-source="cloud"] > ul > li').length === 2, 'Cloud models grouped');


      check(list().some(row => row.textContent.includes('OpenRouter') && row.textContent.includes('256k') && row.textContent.includes('16k') && row.textContent.includes('$1 / $2')), 'Provider metadata displayed');
      check(document.querySelector('[aria-label="Tool use: reported by provider"]'), 'Cloud tool capability displayed');
      [...list()].find(row => row.textContent.includes('Gemma')).querySelector('button').click(); await tick();
      check(window.selectedModel === '/models/0.gguf' && window.selectedProvider.type === 'local', 'Loaded model reuse');
      document.querySelector('footer [aria-label^="Unload"]').click(); await tick(); check(window.unloaded === '/models/0.gguf', 'Unload preserved');
      [...list()].find(row => row.textContent.includes('Qwen')).querySelector('button').click(); await tick();
      check(window.launchCalls?.length === 1 && !document.querySelector('#load-settings-title'), 'Unloaded model loads directly');
      check(window.launchCalls[0].options.contextLength === 8192 && window.launchCalls[0].options.gpuLayers === 12, 'Saved load settings retained');
      check(window.launchCalls[0].options.allowPartialOffload === false, 'Memory validation never bypassed');
      document.querySelector('[aria-label="Load settings for Qwen 3.6 35B A3B"]').click(); await tick();
      check(document.querySelector('#load-settings-title'), 'Load settings remain accessible');
      const settingsBounds = document.querySelector('dialog').getBoundingClientRect();
      check(Math.abs(settingsBounds.width - pickerBounds.width) < 1 && Math.abs(settingsBounds.height - pickerBounds.height) < 1, 'Picker and settings use equal dimensions');
      document.querySelector('[aria-label="Close settings"]').click(); await tick();
      localStorage.setItem('cloud-model-favorites', JSON.stringify({deepseek:['deepseek/deepseek-chat']}));
      localStorage.setItem('cloud-model-last-used', JSON.stringify({gemini:'google/gemini-2.5-flash-lite'}));
      window.pickerVersion++; window.renderPicker(); await tick(); await tick();
      const quickCloud = document.querySelector('[data-model-source="cloud-model"]');
      check(quickCloud?.querySelectorAll('li').length === 2, 'Favorite and last-used cloud models appear directly');
      const directRow = [...quickCloud.querySelectorAll('li')].find(row => row.textContent.includes('deepseek-chat'));
      directRow.querySelector('button').click(); await tick();
      check(window.selectedProvider.provider === 'deepseek' && window.selectedProvider.model === 'deepseek/deepseek-chat', 'One-click cloud choice uses exact provider and model');
      check(!document.querySelector('[data-model-source="cloud"] .material-inset'), 'One-click cloud choice needs no provider expansion');
      window.pickerClosed = false; window.launchResult = {success:false,error:'Engine could not start'};
      document.querySelector('[aria-label="Load Qwen 3.6 35B A3B"]').click(); await tick(); await tick();
      check(!window.pickerClosed && document.querySelector('[role="alert"]').textContent.includes('Engine could not start'), 'Quick load failures keep picker open');
      window.launchResult = {requiresConfirmation:true};
      document.querySelector('[aria-label="Load Qwen 3.6 35B A3B"]').click(); await tick(); await tick();
      check(document.querySelector('#load-settings-title') && !window.pickerClosed, 'Memory advisory falls back to load settings');

      const launchesBeforeSwitch = window.launchCalls.length;
      window.renderTwoLoaded(); await tick(); await tick();
      for (const [name, id, port] of [['Gemma 4 26B A4B','/models/0.gguf',8080],['Qwen 3.6 35B A3B','/models/1.gguf',8081],['Gemma 4 26B A4B','/models/0.gguf',8080]]) {
        document.querySelector('[aria-label="Use loaded '+name+'"]').click(); await tick(); await tick();
        check(window.switchingSelected===id && window.switchingPort===port,'Loaded selection and endpoint follow '+name);
        check(document.querySelector('[aria-label="Selected '+name+'"]').getAttribute('aria-current')==='true','Picker active row follows selection');
      }
      check(window.launchCalls.length===launchesBeforeSwitch,'Switching loaded engines never reloads them');
      return true;
    })().catch(error => { throw new Error(error.stack); })`);
    assert.equal(result, true);
    console.log('Compact model list, capabilities, cloud search, grouped sources, one-click local/cloud selection, saved configuration, failure handling and memory advisory passed.');
  } finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
