const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const mainRequire = createRequire(require('node:path').resolve('main.js'));
const handlers = new Map();
const appEvents = new Map(), lifecycleEvents = [], signals = [], configCalls = [];
const mockProcess = Object.assign(Object.create(process), { kill: (pid, signal) => signals.push({ pid, signal }) });
let children = [], fail = false, spawnOptions, spawnArgs, spawnCommand;
const context = {
  require(name) {
    if (name === './src/main/enginePaths') return { getEnginePaths: () => ({ 'llama.cpp': '', basalt: '' }) };
    if (name === './src/main/basaltEngine') return { ...mainRequire(name), resolveInstalledEngine: () => '/separate/install/bin/basalt', createBasaltStartup: ({ onStatus }) => ({ onOutput() {}, reportStatus: onStatus, cancel() {} }) };
    if (name === './src/main/engineDevices') return { queryEngineDevices: async () => ({ available: true, devices: [{ id: 'CUDA0' }, { id: 'CUDA1' }] }) };
    if (name === 'electron') return { app: { commandLine: { appendSwitch() {} }, whenReady: () => ({ then() {} }), on: (name, fn) => appEvents.set(name, fn), quit() {} }, BrowserWindow: {}, protocol: { registerSchemesAsPrivileged() {} }, ipcMain: { on() {}, handle: (name, fn) => handlers.set(name, fn) } };
    if (name === './src/main/engineLifecycle') return { createEngineLifecycle: options => mainRequire(name).createEngineLifecycle({ ...options, emit: record => lifecycleEvents.push(record) }) };
    if (name === './src/main/db.js') return {};
    if (name === './src/main/ipcHandlers.js') return {};
    if (name === './src/main/configManager') return {
      ...mainRequire(name),
      getAppSettings: () => ({ apiServerPort: 8080 }),
      saveLastProjector() {},
      saveLoadConfig: (modelId) => configCalls.push(['save', modelId]),
      forgetLoadConfig: (modelId) => configCalls.push(['forget', modelId]),
    };
    if (name === './src/main/engineManager') return { ...mainRequire(name), resolveEngineCommand: () => '/fixture/llama', createStartupHandler: ({ onStatus }) => ({ onOutput: () => onStatus('warming'), reportStatus: onStatus, cancel() {} }) };
    if (name === 'child_process') return { spawn(command, args, options) {
      spawnCommand = command; spawnArgs = args; spawnOptions = options ?? args;
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 42 + children.length;
      children.push(child);
      const created = child;
      queueMicrotask(() => created.emit(fail ? 'error' : 'spawn', fail ? new Error('ENOENT') : undefined));
      return child;
    } };
    if (name === 'net') return { createServer() { return { once() {}, listen(_port, cb) { cb(); }, address: () => ({ port: 12345 }), close: cb => cb() }; } };
    return mainRequire(name);
  }, process: mockProcess, console, setTimeout, clearTimeout, __dirname: require('node:path').resolve('.'),
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('main.js', 'utf8') + '\nglobalThis.launchForTest = launchProcess; globalThis.switchForTest = launchModel; globalThis.enginesForTest = engines;', context);
const events = [];
context.testWindow = { isDestroyed: () => false, webContents: { send: (...args) => events.push(args) } };
vm.runInContext('mainWindow = testWindow;', context);
(async () => {
  const getStatus = handlers.get('engine:get-status');
  const status = () => handlers.get('terminal:status')();

  // A failed spawn reports the failure and leaves no engine behind.
  fail = true;
  const failure = await context.launchForTest(null, { modelPath: '/tmp/model.gguf' }, {});
  assert.equal(failure.success, false);
  assert.match(failure.error, /ENOENT/);
  assert.equal((await status()).running, false);
  assert.equal((await handlers.get('terminal:getConfig')()).activeModelConfig, null);
  assert.equal(context.enginesForTest.size, 0);
  fail = false;

  // First engine loads with the expected argv and reported config.
  const first = await context.launchForTest(null, { modelPath: '/tmp/model with spaces.gguf' }, { contextLength: 32768 });
  assert.equal(first.success, true);
  assert.equal(context.enginesForTest.size, 1);
  const firstChild = children.at(-1);
  assert.equal(getStatus().isLoaded, false);
  assert.equal(getStatus().modelPath, '/tmp/model with spaces.gguf');
  firstChild.stderr.emit('data', 'model loaded; server is listening');
  assert.equal(getStatus().isLoaded, true);
  assert.equal(getStatus().modelName, 'model with spaces.gguf');
  assert.equal(spawnOptions.shell, false);
  assert.equal(spawnCommand, '/fixture/llama');
  assert.equal(spawnArgs[0], 'serve');
  assert.equal(spawnArgs[2], '/tmp/model with spaces.gguf');
  assert.equal(spawnArgs.includes('--api-key'), false);
  assert.equal(spawnArgs.includes('--api-key-file'), false);
  assert.equal(spawnOptions.env.LLAMA_API_KEY, undefined);
  assert.equal(spawnOptions.env.LLAMA_ARG_API_KEY_FILE, undefined);
  assert.equal((await handlers.get('terminal:getConfig')()).apiKey, undefined);
  assert.equal(spawnArgs[spawnArgs.indexOf('-c') + 1], '32768');
  assert.equal(first.activeModelConfig.contextLength, 32768);
  assert.equal((await handlers.get('terminal:getConfig')()).activeModelConfig.contextLength, 32768);
  assert.equal((await status()).activeModelConfig.contextLength, 32768);
  assert.equal(events.filter(([name]) => name === 'terminal:status').at(-1)[1].activeModelConfig.contextLength, 32768);

  // A second, different model loads beside the first without displacing it.
  const second = await context.launchForTest(null, { modelPath: '/tmp/second.gguf' }, {});
  assert.equal(second.success, true);
  assert.equal(context.enginesForTest.size, 2);
  const secondChild = children.at(-1);
  assert.notEqual(secondChild, firstChild);
  const pooled = await status();
  assert.equal(pooled.engines.length, 2);
  assert.equal(pooled.engines.map(entry => entry.modelPath).sort().join('|'), '/tmp/model with spaces.gguf|/tmp/second.gguf');
  assert.equal(pooled.running, true);

  // A model load must wait for an active turn on a pooled model, and must not
  // create an overlapping engine while it waits.
  const firstEntry = context.enginesForTest.get('/tmp/model with spaces.gguf');
  const firstLease = firstEntry.lifecycle.acquireTurnLease();
  let thirdLoadSettled = false;
  const thirdLoad = context.launchForTest(null, { modelPath: '/tmp/third.gguf' }, {}).then(result => {
    thirdLoadSettled = true;
    return result;
  });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(thirdLoadSettled, false, 'the load must wait for the active turn');
  assert.equal(context.enginesForTest.size, 2, 'no overlapping engine may be created while waiting');
  firstLease.release();
  const third = await thirdLoad;
  assert.equal(third.success, true);
  assert.equal(context.enginesForTest.size, 3, 'the load proceeds once the turn releases the model');
  const thirdChild = children.at(-1);
  assert.equal((await handlers.get('engine:unload')({}, { modelId: '/tmp/third.gguf' })).success, true);
  thirdChild.emit('exit', 0, 'SIGTERM');
  thirdChild.emit('close', 0, 'SIGTERM');
  assert.equal(context.enginesForTest.size, 2);

  // The same model cannot be loaded twice.
  const duplicate = await context.launchForTest(null, { modelPath: '/tmp/second.gguf' }, {});
  assert.equal(duplicate.success, false);
  assert.match(duplicate.error, /already loaded/);

  // Unloading one model leaves the other running.
  const unloadingEntry = context.enginesForTest.get('/tmp/model with spaces.gguf');
  unloadingEntry.startupHandler.reportStatus('warming');
  assert.equal(unloadingEntry.contextStatus, 'warming');
  assert.equal((await handlers.get('engine:unload')({}, { modelId: '/tmp/model with spaces.gguf' })).success, true);
  const unloadingStatus = (await status()).engines.find(engine => engine.modelPath === '/tmp/model with spaces.gguf');
  assert.equal(unloadingStatus.contextStatus, 'stopping', 'unload clears warming before process exit');
  assert.equal(unloadingStatus.isLoaded, false);
  assert.equal(unloadingStatus.loadProgress, 0);
  await unloadingEntry.startupHandler.reportStatus('warming');
  await unloadingEntry.startupHandler.reportStatus('ready');
  assert.equal(unloadingEntry.contextStatus, 'stopping', 'late startup callbacks cannot revive an unloading engine');
  firstChild.emit('exit', 0, 'SIGTERM');
  firstChild.emit('close', 0, 'SIGTERM');
  assert.equal(context.enginesForTest.size, 1);
  assert.equal((await status()).engines[0].modelPath, '/tmp/second.gguf');

  // Unloading the last model stops the pool.
  assert.equal((await handlers.get('engine:unload')({}, { modelId: '/tmp/second.gguf' })).success, true);
  secondChild.emit('exit', 0, 'SIGTERM');
  secondChild.emit('close', 0, 'SIGTERM');
  assert.equal(context.enginesForTest.size, 0);
  assert.equal((await status()).running, false);
  assert.equal(getStatus().modelPath, null);

  // An internal load that omits `rememberSettings` (scheduled tasks, retries)
  // must leave the saved preferences untouched: neither rewritten nor
  // forgotten.
  vm.runInContext("scannedModels.set('preserve-settings', { modelPath: __dirname + '/main.js' });", context);
  const preserved = await context.switchForTest('preserve-settings', { allowPartialOffload: true });
  assert.equal(preserved.success, true);
  assert.equal(configCalls.some(([kind]) => kind === 'save'), false, 'an internal load must not rewrite saved settings');
  assert.equal(configCalls.some(([kind]) => kind === 'forget'), false, 'an internal load must not forget saved settings');
  const preserveChild = children.at(-1);
  const preservePath = require('node:path').resolve('main.js');
  assert.equal((await handlers.get('engine:unload')({}, { modelId: preservePath })).success, true);
  preserveChild.emit('exit', 0, 'SIGTERM');
  preserveChild.emit('close', 0, 'SIGTERM');
  assert.equal(context.enginesForTest.size, 0);

  // Custom shell launch stays disabled.
  const custom = await context.launchForTest('llama-server -m "/tmp/model with spaces.gguf" --api-key=secret --api-key-file "/tmp/key file.txt" --port 9090');
  assert.equal(custom.success, false);
  assert.match(custom.error, /shell engine launch is disabled/);
  assert.equal((await handlers.get('terminal:spawn')({}, 'echo forbidden')).success, false);

  // launchModel loads a scanned model through its own path.
  vm.runInContext("scannedModels.set('replacement', { modelPath: __dirname + '/main.js' });", context);
  const replacing = await context.switchForTest('replacement', { rememberSettings: false });
  assert.equal(replacing.success, true);
  assert.deepEqual(configCalls, [['forget', 'replacement']], 'the dialog can still explicitly forget settings');
  assert.equal(context.enginesForTest.size, 1);
  const replacementChild = children.at(-1);
  assert.ok(lifecycleEvents.some(event => event.event === 'server-starting'));

  // App shutdown stops every engine in the pool.
  context.testSignals = signals;
  vm.runInContext('killProcessTree = (pid, signal) => { testSignals.push({ pid, signal }); };', context);
  const beforeShutdown = signals.length;
  appEvents.get('window-all-closed')();
  assert.equal(signals.length, beforeShutdown + 1, 'shutdown signals the one running engine');
  assert.equal(lifecycleEvents.at(-1).reason, 'app-shutdown');
  assert.equal(lifecycleEvents.at(-1).userAction, false);
  replacementChild.emit('exit', 0, 'SIGTERM');
  replacementChild.emit('close', 0, 'SIGTERM');
  assert.equal(context.enginesForTest.size, 0);
  // Explicit device choices reach each independent process, and stale choices never spawn.
  const missingGpu = await context.launchForTest(null, { modelPath: '/tmp/missing-gpu.gguf' }, { gpuDevices: ['CUDA9'] });
  assert.equal(missingGpu.success, false);
  assert.match(missingGpu.error, /Selected GPUs are unavailable/);
  const priorChildren = children.length;
  for (const [modelPath, gpuDevices, tensorSplit] of [
    ['/tmp/gpu-a.gguf', ['CUDA0'], []],
    ['/tmp/gpu-b.gguf', ['CUDA1'], []],
    ['/tmp/gpu-split.gguf', ['CUDA1', 'CUDA0'], [2, 1]],
  ]) {
    const loaded = await context.launchForTest(null, { modelPath }, { gpuDevices, tensorSplit });
    assert.equal(loaded.success, true);
    assert.equal(spawnArgs[spawnArgs.indexOf('--device') + 1], gpuDevices.join(','));
    if (tensorSplit.length) assert.equal(spawnArgs[spawnArgs.indexOf('--tensor-split') + 1], '2,1');
  }
  assert.equal(context.enginesForTest.size, 3);
  for (const child of children.slice(priorChildren)) { child.emit('exit', 0, 'SIGTERM'); child.emit('close', 0, 'SIGTERM'); }
  // Basalt and llama.cpp share the pool without sharing argv or engine settings.
  const mixedStart = children.length;
  await context.launchForTest(null, { modelPath: '/tmp/mixed.gguf' }, {});
  const basaltLoad = await context.launchForTest(null, { modelPath: '/tmp/mixed.basalt' }, { contextLength: 16384 });
  assert.equal(basaltLoad.success, true);
  assert.equal(spawnCommand, '/separate/install/bin/basalt');
  assert.equal(spawnArgs[0], 'serve');
  assert.equal(spawnArgs[spawnArgs.indexOf('--max-context') + 1], '16384');
  assert.equal(spawnArgs.includes('--jinja'), false);
  assert.equal(context.enginesForTest.size, 2);
  assert.equal(context.enginesForTest.get('/tmp/mixed.basalt').engine, 'basalt');
  assert.equal(context.enginesForTest.get('/tmp/mixed.gguf').engine, 'llama.cpp');
  assert.equal((await status()).engines.find(e => e.engine === 'basalt').isLoaded, false, 'Basalt spawn alone is not readiness');
  for (const child of children.slice(mixedStart)) { child.emit('exit', 0, 'SIGTERM'); child.emit('close', 0, 'SIGTERM'); }
  assert.equal(context.enginesForTest.size, 0);
  console.log('Launch failures, direct spawning, multi-engine pooling, duplicate protection, per-model unload, and shutdown passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
