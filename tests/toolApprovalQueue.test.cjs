const { test } = require('node:test');
const assert = require('node:assert/strict');
const { requestToolApproval } = require('../src/main/toolPermissions');
const queue = require('../src/main/toolApprovalQueue');
function fixture() {
  const events = [];
  const sender = { isDestroyed: () => false, send: (_, value) => events.push(value) };
  return { sender, events };
}
function request(sender, id, sessionId) {
  const controller = new AbortController();
  const promise = requestToolApproval({ sender, controller, requestId: id, sessionId, name: 'execute_command', args: { command: id } });
  return { controller, promise };
}
test('three approvals share a queue; only a visible request expires and sibling requests remain pending', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sender, events } = fixture();
  const requests = ['first', 'second', 'third'].map(id => request(sender, id));
  assert.equal(queue.list(sender).pending.length, 3);
  t.mock.timers.tick(600000);
  assert.equal(events.length, 3, 'unseen requests have no expiry timer');
  const expired = assert.rejects(requests[0].promise, { code: 'APPROVAL_EXPIRED' });
  queue.markShown(sender, events[0].approvalId);
  t.mock.timers.tick(120000);
  await expired;
  assert.equal(queue.list(sender).pending.length, 2);
  for (const item of requests.slice(1)) {
    item.controller.abort();
    assert.equal(await item.promise, false);
  }
  assert.equal(queue.list(sender).pending.length, 0);
});
test('unattended mode defers current and future approvals for this run without approving operations', async () => {
  const { sender, events } = fixture();
  queue.beginRun(sender, 'chat');
  const first = request(sender, 'one', 'chat');
  const rejected = assert.rejects(first.promise, { code: 'APPROVAL_DEFERRED', executionStarted: false });
  queue.deferRun(sender, 'chat');
  await rejected;
  const second = request(sender, 'two', 'chat');
  await assert.rejects(second.promise, { code: 'APPROVAL_DEFERRED' });
  assert.equal(events.filter(event => !event.resolved).length, 1, 'future requests do not open popovers');
  assert.equal(queue.deferredForRun(sender, 'chat').length, 2);
  assert.equal(first.controller.signal.aborted, false, 'the owning run is not cancelled');
  queue.beginRun(sender, 'chat');
  assert.equal(queue.isUnattended(sender, 'chat'), false, 'a new task does not inherit unattended choice');
});
test('headless requests defer immediately and cannot be approved by another sender', async () => {
  const { sender } = fixture();
  sender.unattendedApprovals = true;
  const item = request(sender, 'headless');
  await assert.rejects(item.promise, { code: 'APPROVAL_DEFERRED' });
  assert.equal(item.controller.toolApprovals.size, 0);
  const other = fixture();
  const live = request(other.sender, 'private');
  assert.equal(queue.list(sender).pending.length, 0);
  assert.equal(queue.list(other.sender).pending.length, 1);
  live.controller.abort(); await live.promise;
});
test('events arriving during queue hydration cannot resurrect a resolved request', async () => {
  const { applyApprovalEvent } = await import('../src/lib/approvalQueueState.mjs');
  const snapshot = { pending: [{ approvalId: 'a', name: 'run_tests' }], deferred: [] };
  const buffered = [{ approvalId: 'a', resolved: true, outcome: 'deferred' }];
  const current = buffered.reduce(applyApprovalEvent, snapshot);
  assert.equal(current.pending.length, 0);
  assert.equal(current.deferred[0].name, 'run_tests');
});

test('approval events retain the owning run for response footer history', async () => {
  const { sender, events } = fixture();
  const controller = new AbortController();
  controller.runId = 'parent-run';
  const promise = requestToolApproval({sender,controller,requestId:'transport-request',name:'execute_command',args:{command:'test'}});
  assert.equal(events[0].runId, 'parent-run');
  controller.abort();
  await promise;
  assert.equal(events.at(-1).runId, 'parent-run');
  assert.equal(events.at(-1).waitingSince, events[0].waitingSince);
});
