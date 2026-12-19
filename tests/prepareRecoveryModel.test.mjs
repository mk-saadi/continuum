import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRecoveryModel } from '../src/lib/prepareRecoveryModel.mjs';
function fixture(initial) {
  let status = { engines: initial ? [initial] : [] }, listener;
  return { api: { status: async () => status, onStatus: fn => { listener = fn; return () => { listener = null; }; } },
    update(engine) { status = { engines: engine ? [engine] : [] }; listener?.(status); } };
}
const engine = contextStatus => ({ modelPath: 'local', isLoaded: contextStatus === 'ready' || contextStatus === 'warming', contextStatus });
test('waits through loading and warming before switching', async () => {
  const f = fixture(); let settled = false, loads = 0;
  const promise = prepareRecoveryModel('local', { api: f.api, load: async () => { loads++; f.update(engine('loading')); } }).then(() => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(settled, false);
  f.update(engine('warming')); await Promise.resolve(); assert.equal(settled, false);
  f.update(engine('ready')); await promise; assert.equal(loads, 1);
});
test('already ready and already loading engines are reused', async () => {
  for (const state of ['ready', 'loading', 'warming']) {
    const f = fixture(engine(state)); let loads = 0;
    const promise = prepareRecoveryModel('local', { api: f.api, load: async () => { loads++; } });
    await new Promise(resolve => setTimeout(resolve, 0));
    f.update(engine('ready')); await promise; assert.equal(loads, 0);
  }
});
test('reports launch and warmup failure and supports cancellation', async () => {
  const f = fixture();
  await assert.rejects(prepareRecoveryModel('local', { api: f.api, load: async () => { throw new Error('GPU load failed'); } }), /GPU load failed/);
  const g = fixture(engine('warming'));
  const p = prepareRecoveryModel('local', { api: g.api });
  await Promise.resolve(); g.update({ ...engine('warmup-failed'), warmupError: 'warmup failed' });
  await assert.rejects(p, /warmup failed/);
  const h = fixture(engine('loading')), controller = new AbortController();
  const q = prepareRecoveryModel('local', { api: h.api, signal: controller.signal });
  controller.abort(new Error('Stopped')); await assert.rejects(q, /Stopped/);
});
