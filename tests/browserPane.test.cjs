const test = require('node:test');
const assert = require('node:assert/strict');
const { browserUrl } = require('../src/main/browserPane');

test('browser addresses distinguish websites, localhost, and search terms', () => {
  assert.equal(browserUrl('example.com/path'), 'https://example.com/path');
  assert.equal(browserUrl('localhost:3000/test'), 'http://localhost:3000/test');
  assert.equal(browserUrl('127.0.0.1:4321'), 'http://127.0.0.1:4321/');
  assert.equal(browserUrl('responsive design'), 'https://www.google.com/search?q=responsive%20design');
  assert.equal(browserUrl('https://example.com'), 'https://example.com/');
});
test('browser rejects privileged protocols and credential-bearing URLs', () => {
  for (const input of ['', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,test', 'continuum://settings', 'https://user:pass@example.com']) {
    assert.throws(() => browserUrl(input));
  }
});

const browserTool = require('../src/main/tools/browserTool');
const decide = require('../src/main/toolApprovalPolicy').decideToolApproval;
test('browser schema requires explicit targets and fresh snapshot/screenshot references', () => {
  for (const args of [
    { operation: 'click', tab_id: 'tab', ref: '1' },
    { operation: 'click', tab_id: 'tab', x: 1, y: 1 },
    { operation: 'inspect' }, { operation: 'viewport', tab_id: 'tab', width: 390 },
    { operation: 'press', tab_id: 'tab', key: 'ExecuteScript' },
    { operation: 'open', url: 'https://example.com', sessionId: 'other-chat' },
  ]) assert.throws(() => browserTool.validate(args));
  browserTool.validate({ operation: 'click', tab_id: 'tab', ref: '1', snapshot_id: 'snapshot' });
  browserTool.validate({ operation: 'viewport', tab_id: 'tab', width: 390, height: 844 });
});
test('browser inspection remains available while interactions follow live permission mode', () => {
  for (const mode of ['read_only', 'ask_approval', 'workspace_write', 'full_access']) {
    const base = { native: true, tool: 'browser', mode, workspaceRoot: '/workspace' };
    assert.equal(decide({ ...base, args: { operation: 'inspect' } }).decision, 'allow');
    assert.equal(decide({ ...base, args: { operation: 'click' } }).decision,
      mode === 'read_only' ? 'block' : mode === 'ask_approval' ? 'ask' : 'allow');
  }
});

test('background DOM mutations do not invalidate screenshot click coordinates', () => {
  const { sameClickState } = require('../src/main/browserAutomation');
  const before = { documentId: 'doc', revision: 1, width: 1280, height: 720, scrollX: 0, scrollY: 0, layout: 'button:10,20,80,30' };
  assert.equal(sameClickState(before, { ...before, revision: 999 }), true);
  for (const change of [{ documentId: 'new-doc' }, { width: 390 }, { height: 844 }, { scrollY: 100 }, { layout: 'button:100,20,80,30' }]) {
    assert.equal(sameClickState(before, { ...before, ...change }), false);
  }
});

test('only the owning run releases retained browser control', async () => {
  const pane = require('../src/main/browserPane');
  const { McpManager } = require('../src/main/mcpManager');
  const manager = new McpManager();
  const original = pane.endRun, released = [];
  pane.endRun = sessionId => released.push(sessionId);
  manager.workspaceBrowsers.closeWhere = async () => {};
  manager.activeRuns.set('browser-chat', 'current');
  try {
    await manager.endRun('browser-chat', 'older');
    assert.deepEqual(released, []);
    await manager.endRun('browser-chat', 'current');
    await manager.endRun('browser-chat', 'current');
    assert.deepEqual(released, ['browser-chat']);
  } finally { pane.endRun = original; }
});
