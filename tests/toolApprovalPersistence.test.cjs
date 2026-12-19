const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-journal-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db');
database.initDatabase(directory);
require('../src/main/sessionManager').getOrCreateSession('approval-chat', 'model');
const permissions = require('../src/main/toolPermissions');
const queue = require('../src/main/toolApprovalQueue');
test.after(() => { database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });

test('pending requests survive DB reopen as reminders in a fresh queue, with no authorization callback', async () => {
  const controller = new AbortController();
  const events = [];
  const sender = { isDestroyed: () => false, send: (_, event) => events.push(event) };
  const pending = permissions.requestToolApproval({ controller, sender, sessionId: 'approval-chat', requestId: 'run', name: 'run_tests', args: { command: 'npm test' } });
  const id = events[0].approvalId;
  assert.equal(queue.list(sender, 'approval-chat').pending.length, 1);
  database.closeDatabase(); database.initDatabase(directory);
  const file = require.resolve('../src/main/toolApprovalQueue');
  delete require.cache[file];
  const restarted = require(file);
  const snapshot = restarted.list(sender, 'approval-chat');
  assert.equal(snapshot.pending.length, 0);
  assert.equal(snapshot.deferred[0].approvalId, id);
  assert.equal(snapshot.deferred[0].recovered, true);
  restarted.markShown(sender, id);
  assert.equal(events.length, 1, 'reading or displaying journal evidence never dispatches an action');
  controller.abort(); await pending;
});

test('deferred requests persist; dismissing a reminder never grants tool permission', async () => {
  const sender = { unattendedApprovals: true, isDestroyed: () => false, send() {} };
  const controller = new AbortController();
  await assert.rejects(permissions.requestToolApproval({ controller, sender, sessionId: 'approval-chat', requestId: 'run-two', name: 'run_tests', args: {} }), { code: 'APPROVAL_DEFERRED' });
  const current = require('../src/main/toolApprovalQueue');
  const deferred = current.list(sender, 'approval-chat').deferred;
  assert.equal(deferred.length, 1);
  current.dismiss('approval-chat', deferred[0].approvalId);
  assert.equal(current.list(sender, 'approval-chat').deferred.length, 0);
  assert.equal(controller.toolApprovals.size, 0);
});
