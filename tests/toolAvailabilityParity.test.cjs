'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-parity-'));
const root = path.join(directory, 'workspace'); fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'read.txt'), 'inspection');
const originalLoad = Module._load;
Module._load = function(name, ...args) {return name === 'electron' ? {app: {isReady: () => true, getPath: () => directory}} : originalLoad.call(this, name, ...args);};
const db = require('../src/main/db'); db.initDatabase(directory);
const permissions = require('../src/main/toolPermissions');
const contexts = require('../src/main/lspExecutionContext');
const {nativePlaywrightConfig} = require('../src/main/nativePlaywright');
const manager = require('../src/main/mcpManager');
const {McpManager} = manager;
const {getToolContext} = require('../src/main/promptBuilder');
const {executeAgentTool, agentTools} = require('../src/main/tools/agentTools');
const project = require('../src/main/projectManager').createProject({name: 'Policy', root_path: root});
const sessions = require('../src/main/sessionManager');
const calls = [];
const tools = ['browser_navigate', 'browser_click', 'browser_take_screenshot', 'read_records', 'push_files'].map(name => ({name, description: name, inputSchema: {type: 'object', properties: {url: {type: 'string'}}}}));
const client = {callTool: async call => {calls.push(call.name); return {content: []};}, async close() {}};
const originalMode = manager.getMcpMode;
const originalBrowsers = manager.workspaceBrowsers;
const recovery = require('../src/main/recoveryBoundary'); const scan = recovery.shouldScanMcpCall;
manager.getMcpMode = () => 'manual';
manager.workspaceBrowsers = {connection: async () => ({client, root}), closeWhere: async () => {}};
recovery.shouldScanMcpCall = async () => false;
function server(name, definition) {return {name, definition, enabled: true, uiEnabled: true, status: 'connected', disabledTools: new Set(), tools, client};}
manager.servers.set('playwright-native', server('playwright-native', nativePlaywrightConfig(directory)));
manager.servers.set('custom', server('custom', {command: 'custom'}));
function chat(mode, workspace = true) {
  const sessionId = `${mode}-${workspace}`;
  sessions.getOrCreateSession(sessionId, 'fixture', workspace ? project.id : null);
  contexts.createContext(sessionId, mode);
  // Permission parity is tested after explicit schema selection, not catalog-wide startup exposure.
  manager.sessionTools.set(sessionId, new Map([...manager.servers.keys()].map(name => [name, new Set(tools.map(tool => tool.name))])));
  return sessionId;
}
function catalog(sessionId, mode) {return getToolContext(manager.getTools(sessionId, mode), true, sessionId, mode, null, {fullCatalog: true}).tools;}

test.after(async () => {
  manager.servers.clear(); manager.getMcpMode = originalMode; manager.workspaceBrowsers = originalBrowsers;
  recovery.shouldScanMcpCall = scan;
  db.closeDatabase(); Module._load = originalLoad; fs.rmSync(directory, {recursive: true, force: true});
});

test('actual model-visible catalogs and dispatch agree in every mode', async () => {
  for (const mode of ['read_only', 'workspace_write', 'ask_approval', 'full_access']) {
    const sessionId = chat(mode);
    const names = catalog(sessionId, mode).map(tool => tool.function.name);
    assert.ok(names.includes('read_project_file'));
    assert.equal(names.includes('execute_command'), mode !== 'read_only');
    assert.equal(names.includes('write_project_file'), mode !== 'read_only');
    assert.ok(!names.includes('take_screenshot'));
    const browserName = manager.toolName('playwright-native', 'browser_take_screenshot');
    assert.ok(names.includes(browserName), `${mode} browser screenshot`);
    assert.equal(names.includes(manager.toolName('playwright-native', 'browser_click')), mode !== 'read_only');
    assert.equal(names.includes(manager.toolName('custom', 'read_records')), mode !== 'read_only');
    const read = await executeAgentTool({name: 'read_project_file', arguments: {relative_path: 'read.txt'}, sessionId, permissionMode: mode});
    assert.ok(read.success !== false, JSON.stringify(read));
    await manager.callTool('playwright-native', 'browser_take_screenshot', {}, {sessionId, permissionMode: mode});
    const options = {sessionId, permissionMode: mode, requestApproval: () => true};
    if (mode === 'read_only') {
      await assert.rejects(manager.callTool('playwright-native', 'browser_click', {}, options), /Read Only/);
      await assert.rejects(manager.callTool('custom', 'read_records', {}, options), /Read Only/);
      for (const permissionGranted of [false,true]) {
        const denied=await executeAgentTool({name: 'write_project_file', arguments: {relative_path: 'blocked', content: 'x'}, sessionId, permissionMode: mode, permissionGranted});
        assert.equal(denied.success, false); assert.equal(denied.code, 'PERMISSION_DENIED');
      }
      assert.equal(fs.existsSync(path.join(root,'blocked')),false);
    } else {
      let prompts = 0;
      await manager.callTool('playwright-native', 'browser_click', {}, {...options, requestApproval: () => {prompts++; return true;}});
      assert.equal(prompts, mode === 'ask_approval' ? 1 : 0);
    }
  }
});

test('workspace-less chats use their effective mode, not an MCP bypass', async () => {
  const sessionId = chat('read_only', false);
  assert.ok(!catalog(sessionId, 'read_only').some(tool => tool.function.name === manager.toolName('custom', 'read_records')));
  await assert.rejects(manager.callTool('custom', 'read_records', {}, {sessionId, permissionMode: 'read_only', permissionGranted: true}), /Read Only/);
  const casual = chat('workspace_write', false);
  assert.equal(permissions.effectiveMode('workspace_write', null), 'ask_approval');
  let prompted = 0;
  await manager.callTool('custom', 'read_records', {}, {sessionId: casual, permissionMode: 'workspace_write', requestApproval: () => {prompted++; return true;}});
  assert.equal(prompted, 1);
});

test('mixed actions, explicit denial, permission downgrade and server state invalidate availability', async () => {
  const sessionId = chat('workspace_write');
  const liveProject = permissions.sessionProject(sessionId);
  assert.ok(permissions.isToolVisible('manage_mcp_servers', {permissionMode: 'read_only', project: liveProject}));
  assert.notEqual(permissions.toolAvailability('manage_mcp_servers', {permissionMode: 'read_only', project: liveProject, args: {action: 'inspect', server_names: ['playwright-native']}}).decision, 'block');
  await permissions.guardTool({name: 'manage_mcp_servers', args: {action: 'search'}, permissionMode: 'read_only', project: liveProject});
  await assert.rejects(permissions.guardTool({name: 'manage_mcp_servers', args: {action: 'disable'}, permissionMode: 'read_only', project: liveProject}), /Read Only/);
  contexts.createContext(sessionId, 'ask_approval');
  await assert.rejects(manager.callTool('custom', 'push_files', {}, {sessionId, permissionMode: 'ask_approval', requestApproval: () => false}), {code: 'APPROVAL_DENIED'});
  assert.ok(catalog(sessionId, 'ask_approval').some(tool => tool.function.name === manager.toolName('playwright-native', 'browser_click')));
  contexts.createContext(sessionId, 'read_only');
  assert.ok(!catalog(sessionId, 'ask_approval').some(tool => tool.function.name === manager.toolName('playwright-native', 'browser_click')));
  await assert.rejects(manager.callTool('playwright-native', 'browser_click', {}, {sessionId, permissionMode: 'ask_approval', permissionGranted: true, approval: {mode: 'ask_approval', approved: true}}), /revoked/i);
  const browser = manager.servers.get('playwright-native');
  browser.disabledTools.add('browser_take_screenshot');
  assert.ok(!manager.getTools(sessionId).some(tool => tool.function.name === manager.toolName('playwright-native', 'browser_take_screenshot')));
  browser.disabledTools.clear(); browser.status = 'disconnected';
  assert.equal(manager.getTools(sessionId).length, 0);
  browser.status = 'connected';
});

test('removed desktop capture cannot return via activation or stale selections; historical rendering remains readable', async () => {
  const activation = require('../src/main/nativeToolActivation');
  assert.ok(!Object.values(activation.groups).flat().includes('take_screenshot'));
  assert.equal(permissions.capabilityOf('take_screenshot'), null);
  assert.equal(require('../src/main/tools/agentTools').screenshot, undefined);
  for (const permissionMode of ['read_only', 'workspace_write', 'ask_approval', 'full_access']) {
    assert.equal(permissions.isToolVisible('take_screenshot', {permissionMode, project}), false);
    const result = await executeAgentTool({name: 'take_screenshot', arguments: {}, sessionId: chat(permissionMode), permissionMode});
    assert.equal(result.success, false);
  }
  const {toolDisplayName} = await import('../src/lib/executionEvents.mjs');
  assert.equal(toolDisplayName({toolName: 'take_screenshot'}), 'Take screenshot');
  assert.ok(!agentTools.some(tool => tool.function.name === 'take_screenshot'));
});

test('discovery and preparation distinguish prohibited operations; exact bundled configuration determines trust', async () => {
  const configPath = path.join(directory, 'activation.json');
  const instance = new McpManager({configPath, lazyByDefault: true, getMcpMode: () => 'auto',
    createConnection: async () => ({setNotificationHandler() {}, listTools: async () => ({tools}), callTool: client.callTool, async close() {}})});
  const sessionId = chat('read_only'); instance.beginRun(sessionId, 'activation');
  try {
    await instance.saveConfig({mcpServers: {'playwright-native': nativePlaywrightConfig(directory), custom: {command: 'custom', enabled: true}}});
    const prepared = await instance.findAndPrepare({query: 'browser_take_screenshot', server_names: ['playwright-native']}, sessionId);
    assert.equal(prepared.ready, true); assert.equal(prepared.executionAuthorized, false);
    assert.match(prepared.instructions, /no project-local Playwright installation is required/);
    assert.match(prepared.instructions, /then inspect the resulting image/);
    assert.ok(instance.getTools(sessionId).some(tool => tool.function.name === instance.toolName('playwright-native', 'browser_take_screenshot')));
    await assert.rejects(instance.activateTools('playwright-native', ['browser_click'], sessionId), {code: 'PERMISSION_DENIED'});
    await assert.rejects(instance.activateTools('custom', ['read_records'], sessionId), {code: 'PERMISSION_DENIED'});
    const discovery = instance.searchCapabilities({query: 'browser_click', server_names: ['playwright-native']}, sessionId);
    assert.equal(discovery.results.find(row => row.toolName === 'browser_click').permission, 'prohibited');
    assert.equal(discovery.results.find(row => row.toolName === 'browser_click').callable, false);
    const blocked = await instance.findAndPrepare({query: 'browser_click', server_names: ['playwright-native']}, sessionId);
    assert.equal(blocked.ready, false);
    assert.ok(!instance.getTools(sessionId).some(tool => tool.function.name.endsWith('browser_click')));
    // A replacement command cannot obtain bundled-browser privileges from its name.
    instance.servers.get('playwright-native').definition = {command: 'replacement'};
    assert.equal(instance.getTools(sessionId).length, 0);
  } finally {await instance.close();}
});

test('workspace switch during an approval invalidates the authorized call', async () => {
  const sessionId = chat('ask_approval');
  const before = calls.length;
  await assert.rejects(manager.callTool('custom', 'push_files', {}, {sessionId, permissionMode: 'ask_approval', requestApproval: async () => {
    db.db.prepare('UPDATE sessions SET project_id = NULL WHERE id = ?').run(sessionId); return true;
  }}), {code: 'PERMISSION_REVOKED'});
  assert.equal(calls.length, before);
});
