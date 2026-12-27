'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-routing-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, ipcMain: { handle() {}, removeHandler() {} } };
  return load.call(this, name, ...args);
};
const db = require('../src/main/db'); db.initDatabase(directory);
const sessions = require('../src/main/sessionManager');
sessions.getOrCreateSession('browser-chat-a', 'fixture-model');
sessions.getOrCreateSession('browser-chat-b', 'fixture-model');
const browser = require('../src/main/browserPane');
const original = browser.getService;
const calls = [];
let validation;
browser.getService = () => ({ agent: async (args, context) => { context.validate(); validation = context.validate; calls.push({ args, sessionId: context.sessionId }); return { success: true, tabs: [] }; } });
const { executeAgentTool } = require('../src/main/tools/agentTools');
const invoke = options => executeAgentTool({ name: 'browser', arguments: { operation: 'tabs' }, permissionMode: 'ask_approval', sessionId: 'browser-chat-a', ...options });
test.after(() => { browser.getService = original; db.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });
test('built-in browser is advertised directly in Full Casual and Compact Workspace catalogs', () => {
  require('../src/main/toolProfiles').saveSelection('browser-chat-a', 'full');
  const builder = require('../src/main/promptBuilder');
  assert.ok(builder.getToolContext([], false, 'browser-chat-a', 'ask_approval', 'fixture-model').tools.some(tool => tool.function.name === 'browser'));
  const activation = require('../src/main/nativeToolActivation');
  const definitions = require('../src/main/tools/agentTools').agentTools;
  const selected = require('../src/main/compactNativeTools').select(definitions, [], activation.groups, new Set(definitions.map(tool => tool.function.name)));
  assert.equal(selected.filter(tool => tool.function.name === 'browser').length, 1);
});
test('native dispatch binds the owning chat and rejects model-supplied session overrides', async () => {
  assert.equal((await invoke({})).success, true); assert.equal(calls.at(-1).sessionId, 'browser-chat-a');
  const before = calls.length;
  assert.equal((await invoke({ arguments: { operation: 'tabs', sessionId: 'browser-chat-b' } })).success, false);
  assert.equal(calls.length, before);
});
test('permission and worker boundaries are enforced before browser dispatch', async () => {
  const before = calls.length;
  const args = { operation: 'click', tab_id: 'tab', ref: '1', snapshot_id: 'snapshot' };
  assert.equal((await invoke({ arguments: args, permissionMode: 'read_only' })).success, false);
  assert.equal((await invoke({ arguments: args })).success, false);
  assert.equal((await invoke({ executionContext: { childSessionId: 'worker' } })).success, false);
  const controller = new AbortController(); controller.abort();
  assert.equal((await invoke({ signal: controller.signal })).success, false);
  assert.equal(calls.length, before);
});
test('permission revisions invalidate an already dispatched browser operation', async () => {
  await invoke({}); const check = validation;
  require('../src/main/lspExecutionContext').createContext('browser-chat-a', 'ask_approval', 'new-run');
  assert.throws(check, /authorization changed/);
});

test('text-only screenshot requests deliver element references instead of image payloads', async () => {
  const access = require('../src/main/attachmentAccess'); const originalPolicy = access.getAttachmentPolicy;
  try {
    access.getAttachmentPolicy = async () => ({ enabled: { image: false } });
    const result = await invoke({ arguments: { operation: 'screenshot', tab_id: 'tab' }, engine: { modelId: 'text-model', port: 1234 } });
    assert.equal(result.success, true); assert.equal(result.image_available, false);
    assert.equal(result.delivered_operation, 'inspect'); assert.equal(calls.at(-1).args.operation, 'inspect');
    assert.equal(result.image, undefined);
    const unknown = await invoke({ arguments: { operation: 'screenshot', tab_id: 'tab' } });
    assert.equal(unknown.image_available, false); assert.equal(calls.at(-1).args.operation, 'inspect');
    access.getAttachmentPolicy = async () => ({ enabled: { image: true } });
    await invoke({ arguments: { operation: 'screenshot', tab_id: 'tab' }, engine: { modelId: 'vision-model', port: 1234 } });
    assert.equal(calls.at(-1).args.operation, 'screenshot');
  } finally { access.getAttachmentPolicy = originalPolicy; }
});
