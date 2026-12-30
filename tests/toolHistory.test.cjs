'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assistantHistory } = require('../src/main/toolHistory');

test('preserves text order, arguments and complete results across tool types', async () => {
  const steps = [
    { type: 'text', content: 'Reading.', startOffset: 0, endOffset: 8 },
    { type: 'tool_call', id: 'read', toolName: 'read_project_file', args: { relative_path: 'a.js' }, status: 'complete', result: 'FILE_CONTENT' },
    { type: 'text', content: 'Testing.', startOffset: 8, endOffset: 16 },
    { type: 'tool_call', id: 'command', toolName: 'execute_command', args: { command: 'npm test' }, status: 'complete', result: { stdout: 'TEST_OUTPUT', exitCode: 0 } },
    { type: 'tool_call', id: 'web', toolName: 'web_search', args: { query: 'example' }, status: 'complete', result: { text: 'SEARCH_RESULT' } },
  ];
  const history = assistantHistory({ id: 5, content: 'Reading.Testing.Done.', executionSteps: steps });
  assert.deepEqual(history.map(m => m.role), ['assistant', 'assistant', 'tool', 'assistant', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
  assert.equal(history.filter(m => !m.tool_calls && m.role === 'assistant').map(m => m.content).join(''), 'Reading.Testing.Done.');
  assert.deepEqual(JSON.parse(history[1].tool_calls[0].function.arguments), { relative_path: 'a.js' });
  assert.equal(history[2].content, 'FILE_CONTENT');
  assert.match(history[5].content, /TEST_OUTPUT/);
  assert.match(history[7].content, /SEARCH_RESULT/);
  const { sanitizeChatMessages } = await import('../src/lib/memoryChat.mjs');
  assert.doesNotThrow(() => sanitizeChatMessages(history));
});

test('interrupted calls retain arguments and report missing outcomes without inventing success', async () => {
  const history = assistantHistory({ id: 7, content: 'Partial', executionSteps: [
    { type: 'tool_call', id: 'unfinished', toolName: 'execute_command', args: { command: 'publish' }, status: 'running' },
  ] });
  assert.match(history[1].content, /outcome is unknown/);
  assert.match(history[0].tool_calls[0].function.arguments, /publish/);
  const { sanitizeChatMessages } = await import('../src/lib/memoryChat.mjs');
  assert.doesNotThrow(() => sanitizeChatMessages(history));
});

test('legacy calls and long results survive reconstruction without display truncation', () => {
  const result = 'full-result-'.repeat(4000);
  const history = assistantHistory({ id: 9, content: 'Answer', toolCalls: [
    { toolName: 'read_project_file', args: { relative_path: 'old.js' }, status: 'complete', result },
  ] });
  assert.equal(history[1].content, result);
  assert.equal(history.at(-1).content, 'Answer');
});

test('command completion remains after its delivery round and preserves the original startup result', () => {
  const event = '[Runtime background command events; no new user instruction]\ncommand finished';
  const start = { command_id: 'cmd', status: 'running' };
  const executionSteps = [
    { type: 'tool_call', id: 'a', toolName: 'execute_command', status: 'complete',
      commandStartResult: start, result: { command_id: 'cmd', status: 'completed' } },
    { type: 'tool_call', id: 'b', toolName: 'read', status: 'complete', result: 'ok', commandEvents: [event] },
  ];
  const rows = assistantHistory({ content: 'Done', executionSteps });
  assert.deepEqual(rows.map(m => m.role), ['assistant', 'tool', 'assistant', 'tool', 'user', 'assistant']);
  assert.deepEqual(JSON.parse(rows[1].content), start);
  assert.equal(rows[4].content, event);
  assert.equal(executionSteps[0].result.status, 'completed');
});
