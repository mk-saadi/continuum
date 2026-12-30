'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const panel = fs.readFileSync(require.resolve('../src/components/ContextPanel.jsx'), 'utf8');
const sidebar = fs.readFileSync(require.resolve('../src/components/RightSidebar.jsx'), 'utf8');
const handlers = fs.readFileSync(require.resolve('../src/main/ipcHandlers.js'), 'utf8');
test('context details show a completed-compaction count without a duplicate summary card', () => {
  assert.match(panel, /Completed compactions:/); assert.match(panel, /Last measured input:/); assert.match(panel, /capacityTokens/);
  for (const text of ['Compaction summary','Loading summary','No compaction summary','Original task brief','Rolling summary','Archived messages','Current checkpoint']) assert.ok(!panel.includes(text));
});
test('chat details use trusted IPC without rendering summary text', () => {
  assert.match(handlers, /"session:get-summary":.*getSummaryForDisplay/);
  assert.match(panel, /api.getSessionSummary\(sessionId\)/);
  assert.ok(!panel.includes('dangerouslySetInnerHTML')); assert.ok(!panel.includes('getCheckpoint'));
});
test('workspace exposes context inspection', () => {
  const workspace = sidebar.slice(sidebar.indexOf('const WORKSPACE_SECTIONS'));
  assert.match(workspace, /id: "context"/);
  assert.equal((sidebar.match(/<ContextPanel/g) ?? []).length, 1);
});
