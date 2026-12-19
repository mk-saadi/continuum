'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-reviewer-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory } };
  return load.call(this, name, ...args);
};
const storage = require('../src/main/db'); storage.initDatabase(directory);
const config = require('../src/main/configManager');
const reviewer = require('../src/main/approvalReviewer');
const permissions = require('../src/main/toolPermissions');
const queue = require('../src/main/toolApprovalQueue');
const scheduler = require('../src/main/subagents/inferenceScheduler');
const originalSchedule = scheduler.scheduleInference;
const project = require('../src/main/projectManager').createProject({ name: 'Review fixture', root_path: directory });
const controllers = [];
let sequence = 0, closeContext = () => {};
function response(decision = 'approve', reason = 'Explicitly authorized by the user task.') {
  return { ok: true, result: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ decision, reason }) } }],
    usage: { prompt_tokens: 80, completion_tokens: 20 } } };
}
function fixture() {
  const sessionId = `review-${++sequence}`;
  require('../src/main/sessionManager').getOrCreateSession(sessionId, 'review-model', project.id);
  closeContext = reviewer.openContext(sessionId, { getEngine: () => ({ provider: 'local', modelId: 'review-model', port: 9 }),
    userMessages: [{ role: 'user', content: 'Run the project tests. Do not publish or contact other users.' }] });
  const sender = { unattendedApprovals: true, events: [], isDestroyed: () => false,
    send(_channel, value) { this.events.push(value); } };
  const controller = new AbortController(); controllers.push(controller);
  return { sessionId, sender, controller };
}
function request(f, extra = {}) {
  return permissions.requestToolApproval({ ...f, requestId: 'run', name: 'execute_command', args: { command: 'npm test' },
    policy: { reviewSandboxVerified: true }, reviewArgs: { command: 'npm test', execution_scope: 'Verified workspace sandbox.' },
    reviewContext: reviewer.facts({ arguments: { command: 'npm test' }, native: true, permissionMode: 'ask_approval', workspaceRoot: directory }), ...extra });
}
test.beforeEach(() => {
  config.saveAppSettings({ automaticToolReview: true, allowAgentGitPush: true });
  require('../src/main/subagents/modelSelection').saveApprovalReviewerModel(null);
  scheduler.scheduleInference = async () => response();
});
test.afterEach(() => { for (const controller of controllers.splice(0)) controller.abort(); closeContext(); scheduler.scheduleInference = originalSchedule; });
test.after(() => { storage.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });

test('automatic approval is tool-free, audited, and accounts for its separate model usage', async () => {
  const f = fixture();
  scheduler.scheduleInference = async options => {
    assert.equal(options.allowTools, false);
    assert.equal(options.payload.tools, undefined);
    const input = JSON.parse(options.payload.messages[1].content);
    assert.equal(input.operation.arguments.command, 'npm test');
    assert.equal(input.user_instructions[0].content.includes('Do not publish'), true);
    return response();
  };
  assert.equal(await request(f), true);
  const event = f.sender.events.at(-1);
  assert.equal(event.outcome, 'approved_by_reviewer');
  assert.equal(queue.list(f.sender, f.sessionId).reviews[0].review.model, 'review-model');
  const usage = storage.db.prepare('SELECT prompt_tokens,completion_tokens FROM token_usage WHERE turn_id=?').get(`approval-review:${event.approvalId}`);
  assert.equal(usage.prompt_tokens, 80); assert.equal(usage.completion_tokens, 20);
});

test('nested exact arguments reach the reviewer through the real guard, without display sanitization', async () => {
  const f = fixture();
  const args = { payload: { operation: 'send', recipients: ['person@example.test'], body: { text: 'Task output' } } };
  scheduler.scheduleInference = async options => {
    assert.deepEqual(JSON.parse(options.payload.messages[1].content).operation.arguments, args);
    return response('needs_user', 'Sending this message was not authorized.');
  };
  await assert.rejects(permissions.guardTool({ name: 'send_message', args, native: false, serverName: 'external',
    sessionId: f.sessionId, project, permissionMode: 'workspace_write', signal: f.controller.signal,
    requestApproval: payload => permissions.requestToolApproval({ ...f, ...payload, requestId: 'nested' }) }), { code: 'APPROVAL_DEFERRED' });
});

test('malformed and tool-calling reviewer responses never approve an action', async () => {
  for (const message of [{ content: 'approved' }, { content: '{"decision":"approve","reason":"ok"}', tool_calls: [{ id: 'forbidden' }] }]) {
    const f = fixture();
    scheduler.scheduleInference = async () => ({ ok: true, result: { choices: [{ finish_reason: 'stop', message }] } });
    await assert.rejects(request(f), { code: 'APPROVAL_REVIEW_FAILED', approvalOutcome: 'reviewer_failed', executionStarted: false });
    assert.equal(f.sender.events.at(-1).review.failureCode, 'REVIEW_RESPONSE_INVALID');
    closeContext();
  }
});

test('human-only confirmations and unverified command sandboxes are never auto-reviewed', async () => {
  const f = fixture();
  let calls = 0; scheduler.scheduleInference = async () => { calls++; return response(); };
  for (const extra of [{ name: 'delete_skill' }, { name: 'approve_mcp_mutation' }, { policy: { reviewSandboxVerified: false } }])
    await assert.rejects(request(f, extra), { code: 'APPROVAL_DEFERRED' });
  assert.equal(calls, 0);
});

test('review timeout includes queued inference and leaves the operation unexecuted', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  config.saveAppSettings({ approvalReviewTimeoutSeconds: 5 });
  const f = fixture(); scheduler.scheduleInference = () => new Promise(() => {});
  const rejected = assert.rejects(request(f), { code: 'APPROVAL_REVIEW_FAILED', executionStarted: false });
  t.mock.timers.tick(5000);
  await rejected;
  assert.equal(f.sender.events.at(-1).review.failureCode, 'REVIEW_TIMEOUT');
});

test('a late reviewer approval cannot resurrect a cancelled request', async () => {
  const f = fixture(); let resolve;
  scheduler.scheduleInference = () => new Promise(done => { resolve = done; });
  const pending = request(f);
  f.controller.abort();
  assert.equal(await pending, false);
  resolve(response());
  await new Promise(done => setImmediate(done));
  assert.equal(f.controller.toolApprovals.size, 0);
  assert.equal(f.sender.events.some(event => event.outcome === 'approved_by_reviewer'), false);
});

test('three reviewer refusals stop further model reviews for that run', async () => {
  const f = fixture(); let calls = 0;
  scheduler.scheduleInference = async () => { calls++; return response('deny', 'This operation is outside the task.'); };
  for (let index = 0; index < 3; index++) await assert.rejects(request(f), { code: 'APPROVAL_REVIEW_DENIED', approvalOutcome: 'denied_by_reviewer' });
  await assert.rejects(request(f), { code: 'APPROVAL_REVIEW_FAILED' });
  assert.equal(calls, 3);
  assert.equal(f.sender.events.at(-1).review.failureCode, 'REVIEW_LIMIT_REACHED');
});

test('disabled native Git pushes never reach automatic review', async () => {
  const f = fixture(); let calls = 0;
  config.saveAppSettings({ allowAgentGitPush: false });
  scheduler.scheduleInference = async () => { calls++; return response(); };
  await assert.rejects(permissions.guardTool({ name: 'git_sync', args: { action: 'push' }, sessionId: f.sessionId, project,
    permissionMode: 'workspace_write', requestApproval: payload => permissions.requestToolApproval({ ...f, ...payload }) }), { code: 'GIT_PUSH_DISABLED' });
  assert.equal(calls, 0);
});

test('changing review settings invalidates an in-flight approval', async () => {
  const f = fixture(); let resolve;
  scheduler.scheduleInference = () => new Promise(done => { resolve = done; });
  const pending = request(f);
  config.saveAppSettings({ automaticToolReview: false });
  resolve(response());
  await assert.rejects(pending, { code: 'APPROVAL_REVIEW_FAILED' });
  assert.equal(f.sender.events.at(-1).review.failureCode, 'REVIEW_POLICY_CHANGED');
  assert.equal(f.sender.events.some(event => event.outcome === 'approved_by_reviewer'), false);
});

test('failed required recovery cannot be overridden by an approving reviewer', async () => {
  const f = fixture(); let calls = 0;
  fs.writeFileSync(path.join(directory, 'keep.txt'), 'protected content');
  const recovery = require('../src/main/recoveryStore');
  const original = recovery.captureOperation;
  recovery.captureOperation = async () => { throw Error('disk unavailable'); };
  scheduler.scheduleInference = async () => { calls++; return response(); };
  try {
    await assert.rejects(permissions.guardTool({ name: 'delete_project_file', args: { path: 'keep.txt' },
      sessionId: f.sessionId, project, permissionMode: 'workspace_write',
      requestApproval: payload => permissions.requestToolApproval({ ...f, ...payload }) }), { code: 'RECOVERY_CAPTURE_FAILED' });
    assert.equal(calls, 0);
    assert.equal(fs.readFileSync(path.join(directory, 'keep.txt'), 'utf8'), 'protected content');
  } finally { recovery.captureOperation = original; }
});
