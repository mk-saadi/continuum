const { test } = require('node:test');
const assert = require('node:assert/strict');
const { requestToolApproval, guardTool } = require('../src/main/toolPermissions');

function fixture() {
  const events = [];
  const controller = new AbortController();
  const sender = { isDestroyed: () => false, send: (_, event) => events.push(event) };
  const requestApproval = payload => requestToolApproval({ ...payload, controller, sender, requestId: 'run' });
  const run = () => guardTool({ name: 'generate_image', args: {}, permissionMode: 'ask_approval',
    signal: controller.signal, requestApproval });
  return { events, controller, sender, run };
}

test('unanswered approval expires distinctly, cleans up, and ignores a stale callback', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const pending = f.run();
  const finish = f.controller.toolApprovals.get(f.events[0].approvalId);
  const rejected = assert.rejects(pending, { code: 'APPROVAL_EXPIRED', approvalOutcome: 'expired', executionStarted: false });
  require('../src/main/toolApprovalQueue').markShown(f.sender, f.events[0].approvalId);
  t.mock.timers.tick(120000);
  await rejected;
  assert.equal(f.controller.toolApprovals.size, 0);
  assert.equal(f.events.at(-1).outcome, 'expired');
  const count = f.events.length;
  finish('allow');
  assert.equal(f.events.length, count);
});

test('explicit denial remains distinct from expiry', async () => {
  const f = fixture();
  const pending = f.run();
  f.controller.toolApprovals.get(f.events[0].approvalId)('deny');
  await assert.rejects(pending, { code: 'APPROVAL_DENIED', approvalOutcome: 'denied_by_user', executionStarted: false });
  assert.equal(f.events.at(-1).outcome, 'denied_by_user');
});

test('cancellation preserves the abort reason and cleans pending approvals', async () => {
  const f = fixture();
  const pending = f.run();
  const reason = new Error('Run stopped');
  f.controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  assert.equal(f.events.at(-1).outcome, 'cancelled');
  assert.equal(f.controller.toolApprovals.size, 0);
});

test('handler failures and absent handlers do not claim user denial', async () => {
  const options = { name: 'generate_image', args: {}, permissionMode: 'ask_approval' };
  await assert.rejects(guardTool({ ...options, requestApproval: async () => { throw new Error('offline'); } }),
    { code: 'APPROVAL_FAILED', approvalOutcome: 'handler_failed', executionStarted: false });
  // The guard wraps configured handlers only, so an absent router remains unavailable.
  await assert.rejects(guardTool(options), { code: 'APPROVAL_UNAVAILABLE', approvalOutcome: 'unavailable' });
});
