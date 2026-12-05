const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const path = require('node:path');
const mainRequire = createRequire(path.resolve('main.js'));
let port = null, spawnedArgs, spawnCount = 0, child;
const handlers = new Map();
const context = {
  require(name) {
    if (name === 'electron') return { app: { whenReady: () => ({ then() {} }), on() {} }, BrowserWindow: {}, protocol: { registerSchemesAsPrivileged() {} }, ipcMain: { on() {}, handle: (name, callback) => handlers.set(name, callback) } };
    if (name === './src/main/db.js' || name === './src/main/ipcHandlers.js') return {};
    if (name === './src/main/configManager') return { ...mainRequire(name), getAppSettings: () => ({ apiServerPort: port }) };
    if (name === 'child_process') return { spawn(_command, args) {
      spawnedArgs = args; spawnCount++;
      child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 42;
      queueMicrotask(() => child.emit('spawn'));
      return child;
    } };
    return mainRequire(name);
  }, process, console, setTimeout, clearTimeout, __dirname: path.resolve('.'),
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('main.js', 'utf8') + '\nglobalThis.launch = launchProcess; globalThis.selectPort = getFreePort;globalThis.portPrefs = modelApiPorts;', context);
(async () => {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  port = server.address().port;
  try {
    const result = await context.launch(null, { modelPath: '/tmp/model.gguf' }, {});
    assert.equal(result.success, false);
    assert.equal(result.error, `Port ${port} is already in use. Please select another port or stop the conflicting service.`);
    assert.equal(spawnCount, 0);
  } finally { await new Promise(resolve => server.close(resolve)); }
  const result = await context.launch(null, { modelPath: '/tmp/model.gguf' }, {});
  assert.equal(result.success, true);
  assert.equal(result.port, port);
  assert.equal(spawnedArgs[spawnedArgs.indexOf('--port') + 1], String(port));
  child.emit('close', 0, null);
  port = null;
  const automatic = await context.launch(null, { modelPath: '/tmp/model.gguf' }, {});
  assert.equal(automatic.success, true);
  assert.ok(automatic.port > 0);
  child.emit('close', 0, null);
  // The API editor targets a specific engine rather than the active-model fallback.
  let savedJson;
  const settingsDB = { prepare: () => ({ get: () => savedJson ? {value_json:savedJson}:undefined, run: (_key,value) => {savedJson=value;} }) };
  context.portPrefs.load(settingsDB);
  const a=await context.launch(null,{modelPath:'/tmp/a.gguf'},{});const aChild=child;
  savedJson=JSON.stringify({'/tmp/b.gguf':a.port});context.portPrefs.load(settingsDB);
  const b=await context.launch(null,{modelPath:'/tmp/b.gguf'},{});const bChild=child;
  assert.equal(a.success,true);assert.equal(b.success,true);assert.notEqual(a.port,b.port);
  assert.equal(handlers.get('engine:api-config')({}, {modelPath:'/tmp/a.gguf'}).port,a.port);
  assert.equal(handlers.get('engine:api-config')({}, {modelPath:'/tmp/b.gguf'}).port,b.port);
  await assert.rejects(handlers.get('engine:save-api-config')({}, {modelPath:'/tmp/a.gguf',port:b.port}),/another model/);
  const preferred=await context.selectPort(null);
  await handlers.get('engine:save-api-config')({}, {modelPath:'/tmp/a.gguf',port:preferred});
  assert.equal(context.portPrefs.get('/tmp/a.gguf'),preferred);
  assert.equal(context.portPrefs.get('/tmp/b.gguf'),b.port,'saved collision updated to the actual newly allocated port');
  aChild.emit('close',0,null);
  const reloaded=await context.launch(null,{modelPath:'/tmp/a.gguf'},{});const reloadedChild=child;
  assert.equal(reloaded.port,preferred,'reloading honors the selected model preference');
  const occupied=net.createServer();await new Promise(resolve=>occupied.listen(0,'127.0.0.1',resolve));
  try {await assert.rejects(handlers.get('engine:save-api-config')({}, {modelPath:'/tmp/a.gguf',port:occupied.address().port}),/already in use/);}
  finally {await new Promise(resolve=>occupied.close(resolve));}
  await assert.rejects(handlers.get('engine:save-api-config')({}, {modelPath:'/tmp/absent.gguf',port:null}),/no longer running/);
  await assert.rejects(handlers.get('engine:save-api-config')({}, {modelPath:'/tmp/a.gguf',port:'http://localhost:8081/v1'}),/API port/);
  reloadedChild.emit('close',0,null);bChild.emit('close',0,null);
  console.log('Occupied port errors, static launch arguments, retry after conflict, and automatic selection passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
