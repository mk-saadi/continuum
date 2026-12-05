import test from 'node:test';
import assert from 'node:assert/strict';
import { engineLogLevel, formatEngineLogs, engineLogTime } from '../src/lib/engineLogFormat.mjs';
test('uses log severity rather than stderr and supports llama.cpp markers', () => {
  assert.equal(engineLogLevel('0.04.511.916 I srv server_run_i: model loaded'), 'INFO');
  assert.equal(engineLogLevel('0.04.502.771 W srv init: warning'), 'WARN');
  assert.equal(engineLogLevel('2026-11-23 21:09:25 [DEBUG] loading tensors'), 'DEBUG');
  assert.equal(engineLogLevel('error: failed to allocate'), 'ERROR');
  assert.equal(formatEngineLogs([{ stream: 'stderr', data: 'ordinary diagnostic\n' }])[0].level, 'INFO');
});
test('reassembles partial log lines and preserves multiline timestamps', () => {
  const rows = formatEngineLogs([
    { stream: 'stderr', timestamp: 10, data: '0.04.511 I model loa' },
    { stream: 'stderr', timestamp: 20, data: 'ded\n0.04.512 W warning\n\x1b[31merror: broken\x1b[0m\n' },
  ]);
  assert.deepEqual(rows.map(row => [row.text, row.timestamp, row.level]), [
    ['0.04.511 I model loaded', 10, 'INFO'], ['0.04.512 W warning', 20, 'WARN'], ['error: broken', 20, 'ERROR'],
  ]);
  assert.equal(engineLogTime(undefined), '—');
  assert.match(engineLogTime(0), /\d{2}:\d{2}:\d{2}/);
});
test('keeps interleaved partial lines separate by model, process and stream', () => {
  const rows = formatEngineLogs([
    { modelPath: 'a', modelName: 'A', pid: 1, stream: 'stderr', timestamp: 10, data: 'loading ' },
    { modelPath: 'b', modelName: 'B', pid: 2, stream: 'stderr', timestamp: 11, data: 'ready\n' },
    { modelPath: 'a', modelName: 'A', pid: 1, stream: 'stderr', timestamp: 12, data: 'A\n' },
    { modelPath: 'a', modelName: 'A', pid: 3, stream: 'stderr', timestamp: 13, data: 'new process\n' },
  ]);
  assert.deepEqual(rows.map(row => [row.modelPath, row.pid, row.timestamp, row.text]), [['a', 1, 10, 'loading A'], ['b', 2, 11, 'ready'], ['a', 3, 13, 'new process']]);
});
