'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = fs.mkdtempSync(
  path.join(require('node:os').tmpdir(), 'continuum-calendar-'),
);
const file = require.resolve('electron');
require.cache[file] = {
  filename: file,
  loaded: true,
  exports: {
    app: { isReady: () => true, getPath: () => root },
    ipcMain: { handle() {}, removeHandler() {} },
  },
};
const database = require('../src/main/db');
test('real calendar schema, catalog gating and single-use agent approval', async (t) => {
  database.initDatabase();
  t.after(() => {
    database.closeDatabase();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const sessionId = 'fixture';
  require('../src/main/sessionManager').getOrCreateSession(sessionId, 'model');
  const catalog = require('../src/main/promptBuilder').getToolContext(
    [],
    false,
    sessionId,
    'full_access',
    null,
    { fullCatalog: true },
  );
  assert.deepEqual(
    catalog.tools
      .map((t) => t.function.name)
      .filter((n) => /^(calendar|google_calendar|gmail|google_drive)$/.test(n)),
    ['calendar'],
  );
  const { guardTool } = require('../src/main/toolPermissions');
  const { executeAgentTool } = require('../src/main/tools/agentTools');
  const args = { operation: 'create', title: 'Review', task: true };
  const call = { sessionId, name: 'calendar', permissionMode: 'full_access' };
  await assert.rejects(
    guardTool({ ...call, args, permissionMode: 'read_only' }),
  );
  const approval = await guardTool({
    ...call,
    args,
    requestApproval: async (data) => {
      assert.equal(data.args.title, 'Review');
      return true;
    },
  });
  const run = () =>
    executeAgentTool({
      ...call,
      arguments: args,
      permissionGranted: true,
      approval,
    });
  const created = await run();
  assert.equal(created.agent, true);
  assert.equal(
    require('../src/main/calendarStore').execute({ operation: 'list' })[0].id,
    created.id,
  );
  const replay = await run().catch((e) => e);
  assert.ok(replay.success === false || replay.code === 'APPROVAL_REQUIRED');

  const auth = require('../src/main/googleAuth');
  t.mock.method(auth, 'enabled', service => ['calendar', 'drive'].includes(service));
  t.mock.method(auth, 'status', () => ({ allow: [], askReads: [] }));
  const connected = require('../src/main/promptBuilder').getToolContext(
    [], false, sessionId, 'full_access', null, { fullCatalog: true },
  ).tools.map(tool => tool.function);
  for (const [name, operation] of [['google_calendar', 'respond'], ['google_drive', 'edit_doc']]) {
    const schema = connected.find(tool => tool.name === name).parameters;
    assert.ok(schema.properties.operation.enum.includes(operation));
    await assert.rejects(guardTool({ ...call, name, args: { operation }, permissionMode: 'read_only' }));
  }
  assert.ok(!connected.some(tool => tool.name === 'gmail'));
  const docs = {
    ...call, name: 'google_drive',
    args: { operation: 'edit_doc', id: 'file', revisionId: 'v1',
      requests: [{ insertText: { location: { index: 1 }, text: 'example' } }] },
  };
  const grant = await guardTool({ ...docs, requestApproval: async data => {
    assert.deepEqual(JSON.parse(data.args.requests), docs.args.requests);
    assert.deepEqual(data.reviewArgs, docs.args);
    return true;
  } });
  const mcp = t.mock.method(require('../src/main/googleMcp'), 'call', async () => ({ documentId: 'file' }));
  await executeAgentTool({ ...docs, arguments: docs.args, permissionGranted: true, approval: grant });
  assert.equal(mcp.mock.callCount(), 1);
  const [service, operation, payload] = mcp.mock.calls[0].arguments;
  assert.equal(service, 'docs');
  assert.equal(operation, 'update_doc');
  assert.deepEqual(payload.requests, docs.args.requests);
  assert.equal(payload.writeControl.requiredRevisionId, 'v1');
});
