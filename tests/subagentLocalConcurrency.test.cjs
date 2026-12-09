'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const selection = require('../src/main/subagents/modelSelection');
const { scheduleInference } = require('../src/main/subagents/inferenceScheduler');
const { capability } = require('../src/main/subagents/providers/localProvider');
const tick = () => new Promise(resolve => setImmediate(resolve));

for (const backend of ['llama.cpp', 'basalt']) {
  for (const route of ['inherit', 'explicit-local', 'cloud-to-local']) {
    test(`${backend}: loaded slot count gates inference through ${route}`, async () => {
      const config = {
        port: 8123, modelPath: `${backend}-${route}`, backend,
        activeModelConfig: { contextLength: 8192, parallel: 2 },
      };
      // Isolate saved selection without loading Electron or the application DB.
      const originalLoad = Module._load;
      Module._load = function(name, parent, ...args) {
        if (name === '../db' && parent?.filename.endsWith('/subagents/modelSelection.js')) {
          return { db: { prepare: () => ({ get: () => ({
            value_json: JSON.stringify(route === 'inherit' ? null : { type: 'local' }),
          }) }) } };
        }
        return originalLoad.call(this, name, parent, ...args);
      };
      selection.setEngineConfigProvider(() => config);
      const controller = new AbortController();
      const runs = [];
      const parked = [];
      let active = 0;
      let maxActive = 0;
      const fetchImpl = (_url, { signal }) => new Promise((resolve, reject) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        let settled = false;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          active -= 1;
          signal.removeEventListener('abort', abort);
          fn(value);
        };
        const abort = () => finish(reject, signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        parked.push(() => finish(resolve, Response.json({
          choices: [{ message: { role: 'assistant', content: 'Done.' }, finish_reason: 'stop' }],
        })));
      });
      async function until(count) {
        const deadline = Date.now() + 2000;
        while (parked.length < count) {
          assert.ok(Date.now() < deadline, `expected ${count} requests, got ${parked.length}`);
          await tick();
        }
      }
      try {
        const parent = route === 'cloud-to-local'
          ? { provider: 'cloud', modelId: 'cloud-lead', chatTarget: {} }
          : selection.buildChatEngine({ cloud: false, config, modelId: config.modelPath });
        for (let i = 0; i < 3; i += 1) {
          const engine = selection.resolveChildEngine(parent);
          assert.equal(engine.maxConcurrency, 2);
          assert.equal(engine.contextLength, 8192, 'concurrency must not rewrite context limits');
          runs.push(scheduleInference({ engine, payload: { model: engine.modelId, messages: [] },
            fetchImpl, signal: controller.signal }));
        }
        const completed = Promise.allSettled(runs);
        await until(2);
        await tick();
        assert.equal(parked.length, 2, 'third request waits for a slot');
        assert.equal(active, 2, 'two generations overlap');
        parked[0]();
        await until(3);
        parked[1]();
        parked[2]();
        const results = await completed;
        assert.ok(results.every(result => result.status === 'fulfilled' && result.value.ok));
        assert.equal(maxActive, 2);
      } finally {
        controller.abort();
        await Promise.allSettled(runs);
        Module._load = originalLoad;
        selection.setEngineConfigProvider(() => null);
      }
    });
  }
}

test('missing or invalid loaded slot count keeps the single-slot default', () => {
  for (const parallel of [undefined, null, 0, -1, 1.5, '4', Infinity]) {
    const engine = selection.buildChatEngine({ cloud: false, modelId: 'local',
      config: { port: 8123, activeModelConfig: { parallel } } });
    assert.equal(capability(engine).maxConcurrency, 1);
  }
});
