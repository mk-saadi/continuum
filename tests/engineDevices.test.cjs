const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEngineDevices, queryEngineDevices } = require('../src/main/engineDevices');
const { normalizeLoadConfig } = require('../src/main/configManager');
const { buildLlamaServerArgs } = require('../src/main/engineManager');
const model = { modelPath: '/models/test.gguf' };
test('GPU inventory uses engine device identifiers across multiple backends', () => {
  const devices = parseEngineDevices('startup noise\nAvailable devices:\n  CUDA0: Card A (24576 MiB, 20000 MiB free)\n  CUDA1: Card B (16384 MiB, 12000 MiB free)\n  Vulkan0: Other Card (8192 MiB, 7000 MiB free)');
  assert.deepEqual(devices.map(device => device.id), ['CUDA0', 'CUDA1', 'Vulkan0']);
  assert.equal(devices[1].freeMiB, 12000);
  assert.deepEqual(parseEngineDevices('Available devices:\n  (none)'), []);
});
test('device query uses a bounded non-shell process and degrades on unavailable engine', async () => {
  const result = await queryEngineDevices({ command: '/engine', argsFor: (_command,args) => ['serve', ...args], run: async (command,args,options) => {
    assert.equal(command, '/engine');assert.deepEqual(args,['serve','--list-devices']);assert.equal(options.timeout,8000);
    return { stdout: 'CUDA0: GPU (100 MiB, 90 MiB free)', stderr: '' };
  } });
  assert.equal(result.devices.length,1);
  assert.equal((await queryEngineDevices({ run: async () => { throw Error('missing'); } })).available,false);
});
test('automatic placement preserves defaults; models can independently select different GPUs', () => {
  assert.ok(!buildLlamaServerArgs(model,{},8080).includes('--device'));
  for(const device of ['CUDA0','CUDA1']) {
    const args=buildLlamaServerArgs(model,{gpuDevices:[device]},8080);
    assert.equal(args[args.indexOf('--device')+1],device);
    assert.equal(args[args.indexOf('--split-mode')+1],'none');
    assert.equal(args[args.indexOf('--main-gpu')+1],'0');
  }
});
test('two or more GPUs split in selection order with remembered proportions', () => {
  const config=normalizeLoadConfig({gpuDevices:['CUDA1','CUDA0','CUDA2'],tensorSplit:[2,1,1]});
  assert.deepEqual(normalizeLoadConfig(JSON.parse(JSON.stringify(config))),config);
  const args=buildLlamaServerArgs(model,config,8081);
  assert.equal(args[args.indexOf('--device')+1],'CUDA1,CUDA0,CUDA2');
  assert.equal(args[args.indexOf('--split-mode')+1],'layer');
  assert.equal(args[args.indexOf('--tensor-split')+1],'2,1,1');
  for(const input of [{gpuDevices:['CUDA0','CUDA0']},{gpuDevices:['--bad']},{gpuDevices:['CUDA0'],tensorSplit:[1]}, {gpuDevices:['CUDA0','CUDA1'],tensorSplit:[1,0]}, {gpuDevices:['CUDA0','CUDA1'],tensorSplit:[Infinity,1]}])assert.throws(()=>normalizeLoadConfig(input));
});
