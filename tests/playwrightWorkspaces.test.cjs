'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { PlaywrightWorkspaces, containedPath } = require('../src/main/playwrightWorkspaces');
const { nativePlaywrightConfig } = require('../src/main/nativePlaywright');
const { McpManager } = require('../src/main/mcpManager');

test('browser clients isolate chats/workspaces, share concurrent startup, and close on replacement', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-workspaces-'));
  const a = path.join(directory, 'a'), b = path.join(directory, 'b');
  await fs.mkdir(a); await fs.mkdir(b);
  const launches = [];
  const pool = new PlaywrightWorkspaces(async definition => {
    const client = { closed: false, async close() { this.closed = true; this.onclose?.(); } };
    launches.push({ definition, client });
    return client;
  });
  const server = { name: 'playwright-native', definition: nativePlaywrightConfig(directory) };
  try {
    const [one, same, other] = await Promise.all([
      pool.connection(server, 'chat-a', a), pool.connection(server, 'chat-a', a), pool.connection(server, 'chat-b', b),
    ]);
    assert.equal(one.client, same.client);
    assert.notEqual(one.client, other.client);
    assert.equal(launches.length, 2);
    for (const { definition } of launches) {
      assert.ok([a, b].includes(definition.cwd));
      assert.ok(definition.args.includes('--isolated'));
      assert.equal(definition.args[definition.args.indexOf('--file-paths') + 1], 'absolute');
      assert.ok(definition.args[definition.args.indexOf('--output-dir') + 1].startsWith(definition.cwd + path.sep));
    }
    const neighbor = await pool.connection(server, 'chat-neighbor', a);
    assert.notEqual(neighbor.client, one.client, 'same-project chats also have independent tabs');
    assert.notEqual(launches[0].definition.args.at(-3), launches.at(-1).definition.args.at(-3));
    await pool.connection(server, 'chat-a', b);
    assert.equal(one.client.closed, true);
    assert.equal(other.client.closed, false);
    await pool.closeWhere(entry => entry.server === server);
    assert.ok(launches.every(row => row.client.closed));
  } finally { await pool.closeWhere(() => true); await fs.rm(directory, { recursive: true, force: true }); }
});

test('artifact containment rejects traversal, absolute outside paths and symlink escapes', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-paths-'));
  const workspace = path.join(directory, 'workspace');
  await fs.mkdir(workspace);
  try {
    assert.equal(await containedPath(workspace, 'agent-scratch/new.png'), path.join(workspace, 'agent-scratch/new.png'));
    assert.equal(await containedPath(workspace, path.join(workspace, 'page.yml')), path.join(workspace, 'page.yml'));
    await fs.symlink(directory, path.join(workspace, 'outside'));
    await fs.symlink(path.join(directory, 'missing'), path.join(workspace, 'dangling'));
    for (const filename of ['../page.png', path.join(directory, 'page.yml'), 'outside/new/page.png', 'dangling/page.png'])
      await assert.rejects(containedPath(workspace, filename), /inside the current workspace|ENOENT/);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('manager routes browser artifacts inside each workspace in all four modes and closes on disable', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-routing-'));
  const root = path.join(directory, 'workspace'); await fs.mkdir(root);
  const permissions = require('../src/main/toolPermissions');
  const previousProject = permissions.sessionProject;
  const recovery = require('../src/main/recoveryBoundary');
  const previousScan = recovery.shouldScanMcpCall;
  // This fixture tests routing; recovery has its own database-backed suite.
  recovery.shouldScanMcpCall = async () => false;
  permissions.sessionProject = sessionId => sessionId ? { id: 1, root_path: root } : null;
  const tools = ['browser_snapshot', 'browser_take_screenshot', 'browser_navigate'].map(name => ({ name,
    inputSchema: { type: 'object', properties: { filename: { type: 'string' }, url: { type: 'string' } } } }));
  const launches = [], calls = [];
  const manager = new McpManager({ configPath: path.join(directory, 'mcp.json'), getMcpMode: () => 'manual',
    createConnection: async definition => {
      const client = { setNotificationHandler() {}, listTools: async () => ({ tools }),
        callTool: async call => { calls.push({ definition, call }); return { content: [{ type: 'text', text: call.arguments.filename ?? definition.cwd }] }; },
        async close() { this.closed = true; this.onclose?.(); } };
      launches.push({ definition, client }); return client;
    } });
  try {
    await manager.saveConfig({ mcpServers: { 'playwright-native': nativePlaywrightConfig(directory) } });
    for (const mode of ['read_only', 'ask_approval', 'workspace_write', 'full_access']) {
      for (const toolName of ['browser_snapshot', 'browser_take_screenshot']) {
        const result = JSON.parse(await manager.callTool('playwright-native', toolName, { filename: `agent-scratch/${mode}.png` },
          { sessionId: mode, permissionMode: mode, permissionGranted: true }));
        assert.equal(result.content[0].text, path.join(root, `agent-scratch/${mode}.png`));
      }
      await manager.callTool('playwright-native', 'browser_navigate', { url: 'http://localhost/' },
        { sessionId: mode, permissionMode: mode, permissionGranted: true });
      await assert.rejects(manager.callTool('playwright-native', 'browser_take_screenshot', { filename: '../escape.png' },
        { sessionId: mode, permissionMode: mode, permissionGranted: true }), /inside the current workspace/);
    }
    assert.equal(launches.length, 5, 'one catalog connection and four chat connections');
    assert.ok(calls.every(row => row.definition.cwd === root));
    await manager.setServerEnabled('playwright-native', false);
    assert.ok(launches.every(row => row.client.closed));
  } finally { permissions.sessionProject = previousProject; recovery.shouldScanMcpCall = previousScan; await manager.close(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('trusted bundled navigation resolves with chat identity and hands credentials only to its browser', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-preview-dispatch-'));
  const permissions = require('../src/main/toolPermissions');
  const previews = require('../src/main/previewIpc');
  const recovery = require('../src/main/recoveryBoundary');
  const previous = [permissions.sessionProject, previews.createHandlers, recovery.shouldScanMcpCall];
  const calls = [], routes = [], authentications = [];
  let fail = false, cleaned = 0, browserResult = {content: []}, browserError;
  permissions.sessionProject = () => ({root_path: directory});
  recovery.shouldScanMcpCall = async () => false;
  previews.createHandlers = () => ({
    resolveTarget: async (url, sessionId) => {
      routes.push([url, sessionId]);
      return {url: 'http://127.2.3.4:34567/deep?q=yes#part', commandId: 'owned', cleanupFailedHandoff() {cleaned++;}};
    },
    authenticateBrowser: async (sessionId, id, install) => {
      assert.equal(sessionId, 'chat'); assert.equal(id, 'owned');
      if (fail) throw Error('Authentication unavailable');
      await install({name: 'private', value: 'not-a-model-result'});
    },
  });
  const tools = [{name: 'browser_navigate', inputSchema: {type: 'object', properties: {url: {type: 'string'}}}}];
  const manager = new McpManager({configPath: path.join(directory, 'mcp.json'), getMcpMode: () => 'manual',
    createConnection: async () => ({setNotificationHandler() {}, listTools: async () => ({tools}),
      authenticatePreview: async cookie => authentications.push(cookie),
      callTool: async (call, _schema, requestOptions) => {
        calls.push(call);
        if (call.arguments.url?.startsWith('http://127.2.3.4:')) assert.equal(requestOptions.timeout, 90000);
        if (browserError) throw browserError;
        return browserResult;
      }, async close() {}})});
  try {
    await manager.saveConfig({mcpServers: {'playwright-native': nativePlaywrightConfig(directory), custom: {command: 'custom', args: [], enabled: true}}});
    const options = {sessionId: 'chat', permissionMode: 'workspace_write', permissionGranted: true};
    const logical = 'http://[::1]:5174/deep?q=yes#part';
    const result = await manager.callTool('playwright-native', 'browser_navigate', {url: logical}, options);
    assert.deepEqual(routes, [[logical, 'chat']]);
    assert.equal(calls.at(-1).arguments.url, 'http://127.2.3.4:34567/deep?q=yes#part');
    assert.ok(result.includes(logical)); assert.ok(!result.includes('not-a-model-result'));
    assert.equal(authentications.length, 1);
    await manager.callTool('playwright-native', 'browser_navigate', {url: 'https://example.com'}, options);
    await manager.callTool('custom', 'browser_navigate', {url: logical}, options);
    assert.equal(routes.length, 1);
    browserResult = {isError: true, content: [{type: 'text', text: 'TimeoutError: browserBackend.callTool: Timeout 60000ms exceeded.'}]};
    const timeoutResult = JSON.parse(await manager.callTool('playwright-native', 'browser_navigate', {url: logical}, options));
    assert.equal(timeoutResult.isError, true);
    assert.equal(cleaned, 0, 'returned navigation timeout must preserve preview');
    browserError = Error('MCP error -32001: Request timed out');
    await assert.rejects(manager.callTool('playwright-native', 'browser_navigate', {url: logical}, options), /timed out/);
    assert.equal(cleaned, 0, 'thrown navigation timeout must preserve preview');
    browserError = undefined;
    browserResult = {isError: true, content: [{type: 'text', text: 'net::ERR_CONNECTION_REFUSED'}]};
    await manager.callTool('playwright-native', 'browser_navigate', {url: logical}, options);
    assert.equal(cleaned, 1, 'other navigation failures still clean up');
    fail = true;
    const count = calls.length;
    await assert.rejects(manager.callTool('playwright-native', 'browser_navigate', {url: logical}, options), /Authentication unavailable/);
    assert.equal(calls.length, count); assert.equal(cleaned, 2);
  } finally {
    [permissions.sessionProject, previews.createHandlers, recovery.shouldScanMcpCall] = previous;
    await manager.close(); await fs.rm(directory, {recursive: true, force: true});
  }
});


test('ending a run awaits browser cleanup, ignores stale endings, and preserves other chats', async () => {
  const manager = new McpManager({ configPath: '/tmp/unused-browser-lifecycle.json' });
  const closed = [];
  manager.workspaceBrowsers = new PlaywrightWorkspaces(async () => ({ async close() {
    await new Promise(resolve => setTimeout(resolve, 10)); closed.push(this);
  } }));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-run-end-'));
  const server = {name: 'playwright-native', definition: nativePlaywrightConfig(root)};
  try {
    manager.beginRun('a', 'new'); manager.beginRun('b', 'other');
    const a = await manager.workspaceBrowsers.connection(server, 'a', root);
    const b = await manager.workspaceBrowsers.connection(server, 'b', root);
    await manager.endRun('a', 'old');
    assert.equal(closed.length, 0);
    await manager.endRun('a', 'new');
    assert.deepEqual(closed, [a.client]);
    assert.equal(manager.activeRuns.has('b'), true);
    const fresh = await manager.workspaceBrowsers.connection(server, 'a', root);
    assert.notEqual(fresh.client, a.client);
    assert.equal((await manager.workspaceBrowsers.connection(server, 'b', root)).client, b.client);
  } finally { await manager.workspaceBrowsers.closeWhere(() => true); await fs.rm(root, {recursive: true, force: true}); }
});
