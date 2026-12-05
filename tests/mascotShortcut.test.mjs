import test from 'node:test';
import assert from 'node:assert/strict';
import { getMascotSettings, toggleMascotEnabled } from '../src/lib/mascotStore.mjs';

test('mascot toggle loads saved preference and serializes rapid toggles', async () => {
  const saved = [];
  globalThis.window = { api: {
    getAppSettings: async () => ({ mascot: { enabled: false } }),
    saveAppSettings: async value => { saved.push(value.mascot.enabled); },
  } };
  try {
    await toggleMascotEnabled();
    assert.equal(getMascotSettings().settings.enabled, true);
    await Promise.all([toggleMascotEnabled(), toggleMascotEnabled()]);
    assert.deepEqual(saved, [true, false, true]);
    assert.equal(getMascotSettings().settings.enabled, true);
  } finally { delete globalThis.window; }
});
