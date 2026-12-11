'use strict';

// Proves that a scheduled-style headless turn goes through the real
// `engine:chat` pipeline and acquires/releases the same turn-level model lease
// as interactive chat.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'code-mode-ipc-'));
const originalLoad = Module._load;
const handlers = new Map();
let fetchMock;
Module._load = function (name, ...args) {
  if (name === 'electron') {
    return {
      app: { isReady: () => true, getPath: () => directory },
      Notification: { isSupported: () => false },
      nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
      ipcMain: {
        handle: (channel, handler) => handlers.set(channel, handler),
        removeHandler: (channel) => handlers.delete(channel),
      },
    };
  }
  if (name === './localEngineFetch') {
    return { localEngineFetch: (...params) => fetchMock(...params) };
  }
  return originalLoad.call(this, name, ...args);
};

const { initDatabase, closeDatabase } = require('../src/main/db');
const sessions = require('../src/main/sessionManager');
const { createEngineLifecycle } = require('../src/main/engineLifecycle');
const { runAgentTurn } = require('../src/main/agentTurnRunner');

function response(content) {
  return Response.json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] });
}

let dispose;
let lifecycle;
test.before(() => {
  initDatabase(directory);
  const root = path.join(directory, 'workspace'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'read.txt'), 'hello from file\napi_key=sk-secret12345678901234567890');
  const project = require('../src/main/projectManager').createProject({ name: 'Code Mode', root_path: root });
  sessions.getOrCreateSession('scheduled-session', 'model', project.id);
  sessions.getOrCreateSession('casual', 'model');
  const mcp = require('../src/main/mcpManager');
  mcp.init = mcp.reload = mcp.load = async () => {};
  mcp.getTools = () => [];
});
test.beforeEach(() => {
  lifecycle = createEngineLifecycle({ generation: 'g1', modelPath: 'model', pid: 42, activeRequests: () => 0, emit: () => {} });
  dispose = require('../src/main/ipcHandlers').registerIpcHandlers({
    isTrustedSender: () => true,
    getEngineConfig: () => ({ port: 12345, modelPath: 'model', activeModelConfig: { contextLength: 65536 } }),
    getEngineLifecycle: () => lifecycle,
    beginEngineRequest: () => () => {},
  });
});
test.afterEach(() => { dispose?.(); dispose = null; });
test.after(() => {
  closeDatabase();
  fs.rmSync(directory, { recursive: true, force: true });
});

function request(requestId) {
  return { requestId, modelId: 'model', sessionId: 'scheduled-session', permissionMode: 'read_only', messages: [{ role: 'user', content: 'Say hello.' }] };
}

const profiles = require('../src/main/profileSettings');
const context = () => require('../src/main/promptBuilder').getToolContext([], true, 'scheduled-session', 'read_only', 'model');
test('Code Mode is off by default, workspace-only, persisted per chat and removable', () => {
  assert.equal(profiles.getSessionSettings('scheduled-session', 'model').effective.codeModeEnabled, false);
  assert.ok(!context().tools.some(t => t.function.name === 'execute_code'));
  assert.throws(() => profiles.saveSessionMemorySettings('casual', 'model', { codeModeEnabled: true }), /workspace/);
  assert.throws(() => profiles.saveSessionMemorySettings('scheduled-session', 'model', { codeModeEnabled: 'yes' }), /Invalid/);
  profiles.saveSessionMemorySettings('scheduled-session', 'model', { codeModeEnabled: true });
  assert.ok(context().tools.some(t => t.function.name === 'execute_code'));
  closeDatabase(); initDatabase(directory);
  assert.equal(profiles.getSessionSettings('scheduled-session', 'model').effective.codeModeEnabled, true);
  profiles.saveSessionMemorySettings('scheduled-session', 'model', { codeModeEnabled: null });
  assert.equal(profiles.getSessionSettings('scheduled-session', 'model').effective.codeModeEnabled, false);
});

function toolResponse(code) {
  return Response.json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'code-1', type: 'function', function: { name: 'execute_code', arguments: JSON.stringify({ code }) } }] }, finish_reason: 'tool_calls' }] });
}

test('real pipeline dispatches nested reads, redacts data before code, persists evidence and sends only selected output', async () => {
  profiles.saveSessionMemorySettings('scheduled-session', 'model', { codeModeEnabled: true });
  const requests = [];
  let round = 0;
  fetchMock = async (url, options) => {
    if (String(url).includes('/tokenize')) return Response.json({tokens: Array(100).fill(1)});
    if (!String(url).endsWith('/v1/chat/completions')) return Response.json({prompt:'fixture'});
    const body = JSON.parse(options.body);
    if (!body.tools?.some(t => t.function.name === 'execute_code')) return response('title');
    requests.push(body);
    return ++round === 1 ? toolResponse(`const r = await tools.read_project_file({relative_path:'read.txt'}); text({safe: !JSON.stringify(r).includes('sk-secret12345678901234567890'), hash: r.content_hash});`) : response('finished');
  };
  const result = await runAgentTurn(request('code-mode-read'));
  const nested = result.executionSteps.find(step => step.parentToolCallId === 'code-1');
  assert.ok(nested, JSON.stringify(result)); assert.equal(nested.toolName, 'read_project_file'); assert.equal(nested.status, 'complete');
  const parent = result.executionSteps.find(step => step.id === 'code-1');
  assert.equal(parent.result.success, true, JSON.stringify(parent.result));
  const selected = typeof parent.result.output[0] === 'string' ? JSON.parse(parent.result.output[0]) : parent.result.output[0];
  assert.equal(selected.safe, true); assert.match(selected.hash, /^sha256:/);
  const followup = requests.at(-1).messages;
  const results = followup.filter(message => message.role === 'tool');
  assert.equal(results.length, 1, 'nested results are evidence, not extra model history');
  assert.ok(!JSON.stringify(results).includes('hello from file'));
  const loaded = sessions.loadSession('scheduled-session');
  assert.ok(JSON.stringify(loaded).includes('parentToolCallId'), 'nested evidence survives persistence');
});

test('scheduled tool limits count nested operations and report the refusal', async () => {
  let round = 0;
  fetchMock = async (url, options) => !String(url).endsWith('/v1/chat/completions') ? Response.json({tokens: Array(100).fill(1), prompt:'fixture'}) : !JSON.parse(options.body).tools?.some(t => t.function.name === 'execute_code') ? response('title') : ++round === 1 ? toolResponse('return await tools.list_directory({});') : response('limit observed');
  const result = await runAgentTurn({ ...request('code-mode-budget'), scheduledBudget: { maxToolCalls: 1 } });
  const parent = result.executionSteps.find(step => step.id === 'code-1');
  assert.equal(parent.result.success, false);
  assert.match(parent.result.error, /tool-call limit/);
  assert.equal(result.executionSteps.some(step => step.parentToolCallId), false);
});

test('permission revision changes prevent later nested reads', async () => {
  const contexts = require('../src/main/lspExecutionContext');
  let round = 0;
  fetchMock = async (url, options) => !String(url).endsWith('/v1/chat/completions') ? Response.json({tokens: Array(100).fill(1), prompt:'fixture'}) : !JSON.parse(options.body).tools?.some(t => t.function.name === 'execute_code') ? response('title') : ++round === 1 ? toolResponse(`await tools.list_directory({}); return await tools.read_project_file({relative_path:'read.txt'});`) : response('stopped');
  let changed = false;
  const result = await runAgentTurn(request('code-mode-revoke'), { onEvent: event => {
    if (!changed && event.channel === 'notify' && event.payload.type === 'step-update' && event.payload.executionSteps?.some(step => step.parentToolCallId && step.status === 'complete')) {
      changed = true; contexts.invalidateRules(['scheduled-session']);
    }
  } });
  assert.equal(changed, true);
  assert.ok(!result.executionSteps.some(step => step.parentToolCallId && step.toolName === 'read_project_file' && step.status === 'complete'));
});


test('real chat pipeline advertises and dispatches merged Git reads with operation evidence', async () => {
  const root = require('../src/main/toolPermissions').sessionProject('scheduled-session').root_path;
  require('node:child_process').execFileSync('git', ['init', '-q'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  require('../src/main/nativeToolActivation').begin('scheduled-session', 'fixture');
  require('../src/main/nativeToolActivation').manage({action:'activate',tool_names:['git_read']}, 'scheduled-session', require('../src/main/promptBuilder').getToolContext([], true, 'scheduled-session', 'full_access', 'model', {fullCatalog:true}).tools, 'fixture');
  let round = 0;
  fetchMock = async (url, options) => {
    if (!String(url).endsWith('/v1/chat/completions')) return Response.json({ tokens: Array(100).fill(1), prompt: 'fixture' });
    const body = JSON.parse(options.body);
    if (!body.tools?.some(t => t.function.name === 'git_read')) return response('title');
    assert.ok(!body.tools.some(t => ['git_status', 'git_diff', 'run_tests'].includes(t.function.name)));
    if (++round > 1) return response('Inspected Git.');
    return Response.json({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'merged-git', type: 'function', function: { name: 'git_read', arguments: JSON.stringify({ operation: 'status' }) } }] }, finish_reason: 'tool_calls' }] });
  };
  await require('../src/main/lspExecutionContext').setMode('scheduled-session', 'full_access');
  const result = await runAgentTurn({ ...request('merged-git-read'), permissionMode: 'full_access' });
  const step = result.executionSteps.find(step => step.id === 'merged-git');
  assert.ok(step, JSON.stringify(result)); assert.equal(step.status, 'complete', JSON.stringify(step));
  assert.equal(step.args.operation, 'status'); assert.ok(!step.result.error, JSON.stringify(step.result));
});
