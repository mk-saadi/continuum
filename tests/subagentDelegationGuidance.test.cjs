'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'delegation-guidance-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, ipcMain: { handle() {}, removeHandler() {} } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase(directory);
const builder = require('../src/main/promptBuilder');
const activation = require('../src/main/nativeToolActivation');
const contexts = require('../src/main/lspExecutionContext');
const project = require('../src/main/projectManager').createProject({ name: 'Delegation guidance', root_path: directory });
const sessions = require('../src/main/sessionManager');
const oldProfile = process.env.CONTINUUM_NATIVE_TOOL_PROFILE;
let serial = 0;
function session(workspace = true, mode = 'workspace_write') {
  const id = `guidance-${++serial}`;
  sessions.getOrCreateSession(id, 'fixture', workspace ? project.id : undefined);
  contexts.createContext(id, mode);
  activation.begin(id, `run-${serial}`);
  return id;
}
function envelope(id) {
  const tools = builder.getToolContext([], false, id, contexts.currentMode(id), 'fixture').tools;
  return { tools, prompt: builder.buildSessionSystemPrompt({ sessionId: id, modelId: 'fixture',
    delegationAvailable: tools.some(t => t.function.name === 'spawn_sub_agent') }).content };
}
function assertWorkerGuidance(text) {
  assert.match(text, /Prefer workspace_worker/);
  assert.match(text, /Use reviewer for independent inspection/);
  assert.match(text, /reviewer is optional/);
  assert.match(text, /Keep trivial edits, quick checks/);
  assert.match(text, /Honor explicit no-delegation and analyze-only instructions/);
  assert.match(text, /child has no parent conversation/);
  assert.match(text, /non-overlapping edit areas/);
  assert.match(text, /Review each returned status, changed paths, diff/);
  assert.match(text, /before a foreground delegation returns/);
}
test.after(() => {
  if (oldProfile === undefined) delete process.env.CONTINUUM_NATIVE_TOOL_PROFILE; else process.env.CONTINUUM_NATIVE_TOOL_PROFILE = oldProfile;
  database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true });
});

test('Workspace model receives selection, delegation triggers, valid example, and result-verification guidance', () => {
  process.env.CONTINUUM_NATIVE_TOOL_PROFILE = 'full';
  const id = session();
  const { tools, prompt } = envelope(id);
  assertWorkerGuidance(prompt);
  const tool = tools.find(t => t.function.name === 'spawn_sub_agent');
  assert.deepEqual(tool.function.parameters.properties.profile.enum, ['research', 'workspace_worker', 'reviewer']);
  assert.match(tool.function.parameters.properties.investigate.description, /implement\/debug\/test\/review/);
  const example = prompt.match(/Implementation call example: spawn_sub_agent (\{[^\n]+?\})\./)[1];
  const args = JSON.parse(example);
  require('../src/main/toolSchemaValidation').validate(tool.function.parameters, args);
  assert.equal(args.profile, 'workspace_worker'); assert.equal(args.investigate, true);
});

test('compact activation returns workspace guidance and subsequent prompt retains it', async () => {
  process.env.CONTINUUM_NATIVE_TOOL_PROFILE = 'compact';
  const id = session();
  assert.ok(!envelope(id).tools.some(t => t.function.name === 'spawn_sub_agent'));
  assert.doesNotMatch(envelope(id).prompt, /Choose and use a child profile/);
  assert.match(envelope(id).prompt, /consider activating spawn_sub_agent with manage_native_tools/);
  const result = await require('../src/main/tools/agentTools').executeAgentTool({ sessionId: id,
    permissionMode: 'workspace_write', name: 'manage_native_tools', arguments: { action: 'activate', tool_names: ['spawn_sub_agent'] } });
  assert.equal(result.success, true);
  assertWorkerGuidance(result.instructions);
  const refreshed = envelope(id);
  assert.ok(refreshed.tools.some(t => t.function.name === 'spawn_sub_agent'));
  assertWorkerGuidance(refreshed.prompt);
});

test('Casual activation teaches research without directing unavailable workspace work', async () => {
  process.env.CONTINUUM_NATIVE_TOOL_PROFILE = 'compact';
  const id = session(false, 'ask_approval');
  const result = await require('../src/main/tools/agentTools').executeAgentTool({ sessionId: id,
    permissionMode: 'ask_approval', name: 'manage_native_tools', arguments: { action: 'activate', tool_names: ['spawn_sub_agent'] } });
  assert.equal(result.success, true);
  assert.match(result.instructions, /In Casual Chat use research/);
  assert.doesNotMatch(result.instructions, /Implementation call example/);
});

test('Read Only guidance cannot advertise profile choice as permission escalation', () => {
  process.env.CONTINUUM_NATIVE_TOOL_PROFILE = 'full';
  const id = session(true, 'read_only');
  assert.match(envelope(id).prompt, /Read Only blocks worker edits and commands/);
  assert.match(envelope(id).prompt, /choosing a profile cannot raise the current permission mode/);
});
