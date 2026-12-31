const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createEngineTimingHistory } = require('../src/main/engineTimingHistory');
const { createEngineTelemetry } = require('../src/main/engineTelemetry');
const { createBasaltTelemetry } = require('../src/main/basaltTelemetry');

test('coalesces progress per second, bounds memory, and keeps completed requests', () => {
  let time = 0;
  const history = createEngineTimingHistory({ wallNow: () => time, limit: 3 });
  for (; time < 3000; time += 10) history.record('output', time, time);
  assert.deepEqual(history.snapshot().output.map(p => p.speed), [990, 1990, 2990]);
  history.record('output', 30, time, { final: true });
  history.record('output', 40, time, { final: true });
  assert.deepEqual(history.snapshot().output.map(p => p.speed), [2990, 30, 40]);
  history.snapshot().output[0].speed = -1;
  assert.equal(history.snapshot().output[0].speed, 2990);
  assert.deepEqual(createEngineTimingHistory().snapshot(), { input: [], output: [] });
});

test('llama collects every completed request without any dashboard snapshots', () => {
  const telemetry = createEngineTelemetry();
  for (let task = 1; task <= 3; task++) {
    telemetry.append(`slot print_timing: id 0 | task ${task} | prompt eval time = 100 ms / ${task * 100} tokens\n`);
    telemetry.append(`slot print_timing: id 0 | task ${task} | eval time = 1000 ms / ${task * 10} tokens\n`);
    telemetry.append(`slot print_timing: id 0 | task ${task} | stop processing\n`);
  }
  const history = telemetry.snapshot().speedHistory;
  assert.deepEqual(history.input.map(p => p.speed), [1000, 2000, 3000]);
  assert.deepEqual(history.output.map(p => p.speed), [10, 20, 30]);
  assert.deepEqual(telemetry.snapshot().speedHistory, history, 'idle reads invent no samples');
  assert.deepEqual(createEngineTelemetry().snapshot().speedHistory, { input: [], output: [] });
});

test('Basalt collects split completion logs off-page without metrics requests', () => {
  let requests = 0;
  const telemetry = createBasaltTelemetry({ port: 1234, fetchImpl: () => { requests++; throw Error('unexpected request'); } });
  telemetry.append('[server] done pp=200/100c 0.1s 1000t/s tg=20 20t/s\n[server] do', 'stderr');
  telemetry.append('ne pp=400/200c 0.1s 2000t/s tg=30 30t/s\n', 'stderr');
  const history = telemetry.snapshot().speedHistory;
  assert.deepEqual(history.input.map(p => p.speed), [1000, 2000]);
  assert.deepEqual(history.output.map(p => p.speed), [20, 30]);
  assert.equal(telemetry.snapshot().cachedTokens, 300);
  assert.equal(telemetry.snapshot().cachePromptTokens, 600);
  assert.equal(requests, 0);
  assert.deepEqual(createBasaltTelemetry().snapshot().speedHistory, { input: [], output: [] });
});
