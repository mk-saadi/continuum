'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-budget-'));
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, ipcMain: { handle() {}, removeHandler() {} } };
  return originalLoad.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase();
const profiles = require('../src/main/profileSettings');
const builder = require('../src/main/promptBuilder');
const activation = require('../src/main/nativeToolActivation');
const config = require('../src/main/configManager');
const budget = require('../src/main/contextBudget');
const oldProfile = process.env.CONTINUUM_NATIVE_TOOL_PROFILE;
process.env.CONTINUUM_NATIVE_TOOL_PROFILE = 'compact';
function fixture(workspace, modelId) {
  const id = require('node:crypto').randomUUID();
  const root = path.join(directory, id); fs.mkdirSync(root);
  const project = workspace ? require('../src/main/projectManager').createProject({ name: 'Fixture', root_path: root, permissionMode: 'full_access' }) : null;
  require('../src/main/sessionManager').getOrCreateSession(id, modelId, project?.id);
  activation.begin(id, 'owner');
  return { id, modelId, root, project };
}
function payload(f) {
  const messages = builder.prepareChatMessages({ sessionId: f.id, modelId: f.modelId, userText: 'hello' });
  const tools = builder.getToolContext([], true, f.id, undefined, f.modelId).tools;
  return { messages, tools };
}
test.after(() => {
  database.closeDatabase(); Module._load = originalLoad;
  if (oldProfile === undefined) delete process.env.CONTINUUM_NATIVE_TOOL_PROFILE; else process.env.CONTINUUM_NATIVE_TOOL_PROFILE = oldProfile;
  fs.rmSync(directory, { recursive: true, force: true });
});
test('fresh local/cloud Workspace and Casual payloads have explicit startup budgets', () => {
  profiles.saveProfileSettings(null, { systemPrompt: '' });
  for (const mode of ['auto', 'manual']) {
    config.saveAppSettings({ mcpMode: mode });
    for (const modelId of ['local-fixture', 'cloud:fixture']) for (const workspace of [false, true]) {
      const f = fixture(workspace, modelId), body = payload(f);
      const estimate = budget.approximateTokens(body);
      const ceiling = workspace ? 10000 : 4000;
      assert.ok(estimate < ceiling, `${mode} ${modelId} workspace=${workspace}: ${estimate} estimate exceeds ${ceiling}`);
      assert.ok(!body.messages.some(m => m.content?.includes('#### Choose and use a child profile')), 'inactive delegation tutorial must not be injected');
      assert.ok(body.tools.some(t => t.function.name === 'mcp_tools'), 'manual chats must retain scoped capability discovery');
    }
  }
});
test('user-enabled external MCP tools are directly visible across modes and chats, preserving disabled-tool and server controls', async () => {
  config.saveAppSettings({ mcpMode: 'manual' });
  const f = fixture(true, 'local-fixture');
  const { McpManager } = require('../src/main/mcpManager');
  const toolCatalog = Array.from({ length: 30 }, (_, i) => ({ name: `lookup_${i}`, description: 'Large external schema documentation. '.repeat(100), inputSchema: { type: 'object', properties: {} } }));
  let launches = 0;
  const manager = new McpManager({ configPath: path.join(directory, 'manual.json'), lazyByDefault: true, getMcpMode: () => 'manual',
    createConnection: async () => { launches++; return { setNotificationHandler() {}, listTools: async () => ({ tools: toolCatalog }), close: async () => {} }; } });
  try {
    await manager.saveConfig({ mcpServers: { selected: { command: 'fixture', uiEnabled: true }, disabled: { command: 'fixture', uiEnabled: false } } });
    await manager.init();
    assert.equal(manager.getTools(f.id).length, 30, 'user-enabled external tools need no discovery');
    manager.beginRun(f.id, 'owner');
    assert.equal(manager.getTools(f.id).length, 30);
    const connections = launches;
    await manager.activateTools('selected', ['lookup_3'], f.id);
    assert.equal(manager.getTools(f.id).length, 30);
    assert.equal(launches, connections, 'schema selection must not launch a manual connection');
    await assert.rejects(manager.activateTools('disabled', ['lookup_0'], f.id), /Manual Mode|DISABLED/);
    await assert.rejects(manager.manageServers('enable', ['disabled'], f.id), /Manual Mode/);
    assert.equal(manager.getTools(f.id).length, 30);
    const casual = fixture(false, 'local-fixture');
    for (const mode of ['manual', 'auto']) {
      manager.getMcpMode = () => mode;
      for (const chat of [f, casual]) {
        assert.equal(manager.getTools(chat.id, 'full_access').length, 30, `${mode} workspace=${!!chat.project}`);
        assert.equal(manager.resolveTool(manager.toolName('selected', 'lookup_3'), chat.id).toolName, 'lookup_3');
      }
    }
    manager.servers.get('selected').disabledTools.add('lookup_3');
    assert.equal(manager.getTools(f.id, 'full_access').length, 29);
    assert.throws(() => manager.resolveTool(manager.toolName('selected', 'lookup_3'), f.id), /unavailable|disabled/);
    const nativeDefinition = require('../src/main/nativePlaywright').nativePlaywrightConfig(directory);
    manager.servers.set('playwright-native', { name: 'playwright-native', definition: nativeDefinition,
      enabled: true, uiEnabled: true, status: 'connected', disabledTools: new Set(),
      tools: [{ name: 'browser_snapshot', inputSchema: { type: 'object', properties: {} } }] });
    assert.equal(manager.userEnabledExternal(manager.servers.get('playwright-native')), false);
    for (const mode of ['manual', 'auto']) {
      manager.getMcpMode = () => mode;
      assert.equal(manager.getTools(f.id, 'full_access').length, 29, 'bundled Playwright must remain unexposed until selected');
    }
    manager.sessionTools.get(f.id).set('playwright-native', new Set(['browser_snapshot']));
    assert.equal(manager.getTools(f.id, 'full_access').length, 30, 'selected native Playwright remains available');
  } finally { await manager.close(); }
});
