'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'consolidated-tools-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, ipcMain: { handle() {}, removeHandler() {} } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase();
const sessions = require('../src/main/sessionManager');
const projects = require('../src/main/projectManager');
const builder = require('../src/main/promptBuilder');
const activation = require('../src/main/nativeToolActivation');
const merged = require('../src/main/consolidatedTools');
const { agentTools, executeAgentTool } = require('../src/main/tools/agentTools');
const schema = require('../src/main/toolSchemaValidation');
const permissions = require('../src/main/toolPermissions');
const config = require('../src/main/configManager');
const oldProfile = process.env.CONTINUUM_NATIVE_TOOL_PROFILE;
process.env.CONTINUUM_NATIVE_TOOL_PROFILE = 'compact';
config.saveAppSettings({ mcpMode: 'auto', webSearchProvider: null });
function fixture(mode = 'full_access', toolProfile = 'dynamic') {
  const id = require('node:crypto').randomUUID(), root = path.join(directory, id); fs.mkdirSync(root);
  const project = projects.createProject({ name: 'Disposable', root_path: root, permissionMode: mode });
  sessions.getOrCreateSession(id, 'fixture', project.id); require('../src/main/toolProfiles').saveSelection(id, toolProfile); activation.begin(id, 'owner');
  return { id, root, mode, project };
}
const tools = (f, memoryEnabled = true, fullCatalog = false) => builder.getToolContext([], memoryEnabled, f.id, f.mode, 'fixture', { fullCatalog }).tools;
const activate = (f, names) => activation.manage({ action: 'activate', tool_names: names }, f.id, agentTools, 'owner');
const call = (f, name, args, extra = {}) => executeAgentTool({ name, arguments: args, sessionId: f.id, permissionMode: f.mode, rootPath: f.root, ...extra });
test.after(() => {
  database.closeDatabase(); Module._load = load;
  if (oldProfile === undefined) delete process.env.CONTINUUM_NATIVE_TOOL_PROFILE; else process.env.CONTINUUM_NATIVE_TOOL_PROFILE = oldProfile;
  fs.rmSync(directory, { recursive: true, force: true });
});
test('compact and full surfaces expose merged tools, never retired duplicates; all schemas compile', () => {
  const f = fixture('full_access', 'compact');
  const full = tools(f, true, true);
  for (const t of full) { assert.ok(!merged.retired.has(t.function.name), t.function.name); schema.compile(t.function.parameters); }
  for (const name of ['git_read', 'git_index', 'git_checkout', 'code_intelligence', 'read_file_checkpoints', 'read_scheduled_tasks', 'manage_scheduled_tasks', 'read_history', 'mcp_tools', 'read_web_page'])
    assert.ok(full.some(t => t.function.name === name), name);
  assert.ok(tools(f).some(t => t.function.name === 'git_read'));
  assert.ok(tools(f).some(t => t.function.name === 'update_plan'));
  assert.ok(!tools(f).some(t => t.function.name === 'mcp_tools'));
  assert.ok(!tools(f).some(t => t.function.name === 'apply_patch'));
  assert.deepEqual(full.find(t => t.function.name === 'manage_mcp_servers').function.parameters.properties.action.enum, ['enable', 'disable', 'restart']);
  assert.equal(tools(f, false, true).find(t => t.function.name === 'read_history').function.parameters.properties.operation.enum.includes('search'), false);
});
test('operation routing rejects wrong-operation fields and missing requirements before execution', async () => {
  const f = fixture();
  activate(f, ['git_read', 'git_index', 'git_checkout', 'manage_scheduled_tasks', 'manage_skill', 'read_history']);
  for (const [name, args] of [
    ['git_read', { operation: 'drop_database' }], ['git_read', { operation: 'status', paths: ['a'] }],
    ['git_index', { operation: 'stage' }], ['git_checkout', { operation: 'switch', name: 'new' }],
    ['manage_scheduled_tasks', { operation: 'update', id: 'x', expectedRevision: 1 }],
    ['read_web_page', { operation: 'read' }], ['mcp_tools', { operation: 'find' }],
    ['manage_skill', { operation: 'delete', name: 'test', new_string: 'unexpected' }],
    ['read_history', { operation: 'source' }], ['read_history', { operation: 'recent', source_step_id: 'fake' }],
  ]) assert.ok((await call(f, name, args)).error, `${name} ${JSON.stringify(args)}`);
});
test('merged Git executes real operations and scoped approval cannot authorize another operation', async () => {
  const f = fixture();
  activate(f, ['git_read', 'git_index', 'git_checkout']);
  const git = (...args) => cp.execFileSync('git', args, { cwd: f.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(f.root, 'a.txt'), 'before\n');
  git('add', 'a.txt'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Initial');
  for (const operation of ['status', 'diff', 'log', 'branches']) assert.ok(!(await call(f, 'git_read', { operation })).error, operation);
  fs.writeFileSync(path.join(f.root, 'a.txt'), 'after\n');
  const args = { operation: 'stage', paths: ['a.txt'] };
  let approval = await permissions.guardTool({ name: 'git_index', args, sessionId: f.id, project: f.project, permissionMode: f.mode });
  const staged = await call(f, 'git_index', args, { approval, permissionGranted: true });
  assert.ok(!staged.error, JSON.stringify(staged)); assert.match(git('diff', '--cached'), /after/);
  approval = await permissions.guardTool({ name: 'git_index', args, sessionId: f.id, project: f.project, permissionMode: f.mode });
  const mismatch = await call(f, 'git_index', { operation: 'unstage', paths: ['a.txt'] }, { approval, permissionGranted: true });
  assert.equal(mismatch.code, 'APPROVAL_REQUIRED'); assert.match(git('diff', '--cached'), /after/);
  assert.equal(permissions.toolAvailability('git_index', { permissionMode: 'read_only', project: f.project, args }).decision, 'block');
  // Older direct callers still reach the same implementation.
  assert.ok(!(await call(f, 'git_log', {})).error);
});
test('merged policies retain per-operation authority including mandatory skill deletion consent', async () => {
  const policy = require('../src/main/toolApprovalPolicy');
  const base = { native: true, mode: 'workspace_write', workspaceRoot: '/workspace' };
  assert.equal(policy.decideToolApproval({ ...base, tool: 'manage_skill', args: { operation: 'delete', name: 'test' } }).decision, 'ask');
  assert.equal(policy.decideToolApproval({ ...base, tool: 'mcp_tools', mode: 'read_only', args: { operation: 'search', query: 'browser' } }).decision, 'allow');
  assert.equal(policy.decideToolApproval({ ...base, tool: 'git_index', mode: 'read_only', args: { operation: 'stage', paths: ['a'] } }).decision, 'block');
  assert.equal(policy.decideToolApproval({ ...base, tool: 'git_read', args: { operation: 'invalid' } }).decision, 'block');
});
test('merged recovery reads actual checkpoints and history distinguishes source retrieval', async () => {
  const f = fixture();
  activate(f, ['read_file_checkpoints', 'read_history']);
  assert.ok((await call(f, 'write_project_file', { relative_path: 'a.txt', content: 'before' })).success);
  assert.ok((await call(f, 'write_project_file', { relative_path: 'a.txt', content: 'after' })).success);
  const listed = await call(f, 'read_file_checkpoints', { operation: 'list', relative_path: 'a.txt' });
  assert.ok(!listed.error, JSON.stringify(listed));
  const recent = await call(f, 'read_history', { operation: 'recent', limit: 1 });
  assert.ok(!recent.error, JSON.stringify(recent));
  const source = await call(f, 'read_history', { operation: 'source', source_history: true });
  assert.ok(!source.error, JSON.stringify(source));
});
test('merged schedules preserve revision checks and code intelligence uses the guarded backend', async () => {
  const f = fixture();
  activate(f, ['read_scheduled_tasks', 'manage_scheduled_tasks', 'code_intelligence']);
  const task = { id: 'task', name: 'Original', revision: 2, enabled: false, projectId: f.project.id };
  const schedules = require('../src/main/tools/scheduledTaskTools');
  const unregister = schedules.registerService({
    getTask: id => id === task.id ? task : null, listTasks: () => [task], listRuns: () => [],
    withChangeSource: (_source, fn) => fn(),
    updateTask: (_id, patch) => Object.assign(task, patch, { revision: task.revision + 1 }),
  });
  try {
    const read = await call(f, 'read_scheduled_tasks', { operation: 'get', id: task.id });
    assert.equal(read.task.revision, 2);
    const stale = await call(f, 'manage_scheduled_tasks', { operation: 'update', id: task.id, expectedRevision: 1, patch: { name: 'Wrong' } });
    assert.ok(stale.error); assert.equal(task.name, 'Original');
    const updated = await call(f, 'manage_scheduled_tasks', { operation: 'update', id: task.id, expectedRevision: 2, patch: { name: 'Updated' } });
    assert.equal(updated.task.name, 'Updated'); assert.equal(updated.task.revision, 3);
  } finally { unregister(); }
  const backend = require('../src/main/lspCodeIntelligence').codeIntelligence;
  const hover = backend.hover;
  let observed;
  backend.hover = async args => { observed = args; return { state: 'ready', contents: 'controlled type evidence' }; };
  try {
    const context = require('../src/main/lspExecutionContext').createContext(f.id, f.mode, 'owner');
    const result = await call(f, 'code_intelligence', { operation: 'hover', path: 'a.ts', line: 2, column: 3 }, { executionContext: context });
    assert.equal(result.state, 'ready'); assert.equal(observed.filePath, 'a.ts'); assert.equal(observed.line, 2);
    const invalid = await call(f, 'code_intelligence', { operation: 'hover', path: 'a.ts', line: 0, column: 3 }, { executionContext: context });
    assert.ok(invalid.error);
  } finally { backend.hover = hover; }
});
test('execute_command classifies captured TAP evidence and history search obeys chat memory settings', async () => {
  const f = fixture();
  activate(f, ['read_history']);
  // Controlled protocol output exercises the real command runner and classifier.
  const tap = failed => `TAP version 13\n${failed ? 'not ok' : 'ok'} 1 - fixture\n1..1\n# tests 1\n# pass ${failed ? 0 : 1}\n# fail ${failed ? 1 : 0}\n# cancelled 0\n# skipped 0\n# todo 0\n`;
  const passed = await call(f, 'execute_command', { command: `printf '${tap(false)}'` });
  assert.ok(!passed.error, JSON.stringify(passed));
  assert.equal(passed.verificationStatus, 'passed', JSON.stringify(passed)); assert.equal(passed.testEvidence.complete, true);
  const failed = await call(f, 'execute_command', { command: `printf '${tap(true)}'; exit 0` });
  assert.equal(failed.exitCode, 0); assert.equal(failed.verificationStatus, 'failed');
  const profiles = require('../src/main/profileSettings');
  profiles.saveSessionMemorySettings(f.id, 'fixture', { memoryEnabled: false });
  const denied = await call(f, 'read_history', { operation: 'search', query: 'anything' }, { engine: { modelId: 'fixture' } });
  assert.match(denied.error, /Memory is disabled/);
  assert.ok(!(await call(f, 'read_history', { operation: 'recent', limit: 1 })).error);
  profiles.saveSessionMemorySettings(f.id, 'fixture', { memoryEnabled: true });
  require('../src/main/memoryManager').addPermanentMemory({ category: 'preference', content: 'ConsolidationFixtureFact', scope: 'global' });
  const searched = await call(f, 'read_history', { operation: 'search', query: 'ConsolidationFixtureFact', target: 'permanent' }, { engine: { modelId: 'fixture' } });
  const result = typeof searched === 'string' ? JSON.parse(searched) : searched;
  assert.ok(!result.error, JSON.stringify(result)); assert.ok(result.results.facts.length > 0, JSON.stringify(result));
});
test('activation migrates old selections and supports narrowing whole groups and reset', () => {
  const f = fixture(); const all = tools(f, true, true);
  activation.manage({ action: 'activate', tool_names: ['git_log', 'run_tests'] }, f.id, all, 'owner');
  assert.deepEqual(activation.snapshot(f.id).activatedToolNames, ['git_read', 'execute_command']);
  activation.manage({ action: 'activate', groups: ['editing'] }, f.id, all, 'owner');
  assert.ok(!JSON.stringify(all).includes('apply_patch'));
  assert.ok(tools(f).some(t => t.function.name === 'delete_project_file'));
  activation.manage({ action: 'deactivate', tool_names: ['delete_project_file'] }, f.id, all, 'owner');
  assert.ok(!tools(f).some(t => t.function.name === 'delete_project_file'));
  assert.ok(tools(f).some(t => t.function.name === 'move_project_file'));
  activation.manage({ action: 'reset' }, f.id, all, 'owner');
  assert.deepEqual(activation.snapshot(f.id).activatedToolNames, []);
  assert.deepEqual(activation.snapshot(f.id).activatedToolGroups, []);
  assert.throws(() => activation.manage({ action: 'reset' }, f.id, all, 'stale'), /owning/);
});
test('web provider prepares exactly its selected search tool; legacy server-only settings require unambiguous selection', async () => {
  const { McpManager } = require('../src/main/mcpManager');
  const manager = new McpManager(); const seen = [];
  manager.servers.set('provider', { tools: [{ name: 'search' }, { name: 'read_page' }, { name: 'other_search' }], disabledTools: new Set() });
  manager.activateTools = async (...args) => seen.push(args);
  config.saveAppSettings({ webSearchProvider: { serverName: 'provider', toolName: 'search' } });
  await manager.prepareDefaultWebSearch('fixture');
  assert.deepEqual(seen.map(args => args[1]), [[], ['search']]);
  assert.equal(config.getAppSettings().webSearchProvider.toolName, 'search');
  config.saveAppSettings({ webSearchProvider: { serverName: 'provider' } });
  await assert.rejects(manager.prepareDefaultWebSearch('fixture'), /unavailable or disabled/);
  manager.servers.get('provider').tools.pop();
  await manager.prepareDefaultWebSearch('fixture');
  assert.deepEqual(seen.at(-1)[1], ['search']);
  config.saveAppSettings({ webSearchProvider: null });
});
