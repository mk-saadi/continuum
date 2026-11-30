import test from 'node:test';
import assert from 'node:assert/strict';
import { compactMessageForDisplay, compactStepsForDisplay, TOOL_DISPLAY_LIMIT } from '../src/lib/toolDisplay.mjs';

test('large tool results stay in persistence input while chat state receives a capped preview', () => {
  const raw = 'x'.repeat(100_000);
  const saved = { role: 'assistant', executionSteps: [{ type: 'tool_call', result: raw }] };
  const display = compactMessageForDisplay(saved);
  assert.equal(saved.executionSteps[0].result, raw);
  assert.ok(display.executionSteps[0].result.length < TOOL_DISPLAY_LIMIT + 100);
  assert.match(display.executionSteps[0].result, /truncated in chat/);
});

test('completed tool previews retain identity while a later tool streams', () => {
  const first = compactStepsForDisplay([
    { id: 'done', type: 'tool_call', toolName: 'read_file', status: 'complete', result: 'saved' },
    { id: 'live', type: 'tool_call', toolName: 'search', status: 'preparing', streamingArguments: 'a' },
  ]);
  const next = compactStepsForDisplay([
    { id: 'done', type: 'tool_call', toolName: 'read_file', status: 'complete', result: 'saved' },
    { id: 'live', type: 'tool_call', toolName: 'search', status: 'preparing', streamingArguments: 'ab' },
  ], first);
  assert.equal(next[0], first[0]);
  assert.notEqual(next[1], first[1]);
  assert.equal(next[1].streamingArguments, 'ab');
});

test('sub-agent linkage survives display compaction', () => {
  const [compacted] = compactStepsForDisplay([
    { id: 'c1', type: 'tool_call', toolName: 'spawn_sub_agent', status: 'running', childSessionId: 'parent_child_1', args: {} },
  ]);
  assert.equal(compacted.childSessionId, 'parent_child_1');
});

test('file page labels and UI previews preserve structured source metadata without changing originals', async () => {
  const { fileReadDisplay } = await import('../src/lib/toolDisplay.mjs');
  const result = { success: true, content: 'line\n'.repeat(6000), actual_start_line: 201, actual_end_line: 800,
    total_lines: 1792, has_more: true, next_start_line: 801, content_truncated: true };
  for (const value of [result, JSON.stringify(result)]) {
    const step = { toolName: 'read_project_file', result: value };
    const [display] = compactStepsForDisplay([step]);
    assert.equal(fileReadDisplay(display).label, '201–800 of 1,792 lines');
    assert.equal(fileReadDisplay(display).shortened, true);
    assert.equal(fileReadDisplay(display).continuation, 'Continue at line 801');
    assert.equal(display.result.display_preview, true);
    assert.ok(display.result.content.length <= TOOL_DISPLAY_LIMIT);
    assert.equal(step.result, value);
  }
  assert.equal(result.content.length, 30000);
  assert.equal(fileReadDisplay({ toolName: 'execute_command', result }), null);
  assert.equal(fileReadDisplay({ toolName: 'get_single_web_page_content', result }), null);
  assert.equal(fileReadDisplay({ toolName: 'read_project_file', result: 'legacy output' }), null);
  assert.equal(fileReadDisplay({ toolName: 'read_project_file', result: { ...result, not_modified: true } }), null);
});

test('live and persisted child previews preserve source labels through the shared display path', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const { mapContextTurns } = require('../src/main/subagents/persistence');
  const { subagentMessages } = await import('../src/lib/subagentTranscript.mjs');
  const { fileReadDisplay } = await import('../src/lib/toolDisplay.mjs');
  const raw = JSON.stringify({ success: true, content: 'x'.repeat(60000), actual_start_line: 1, actual_end_line: 1,
    total_lines: 2, content_truncated: true, has_more: true, next_start_line: 1, next_char_start: 60000 });
  const turns = mapContextTurns([
    { role: 'assistant', tool_calls: [{ id: 'one', function: { name: 'read_project_file', arguments: '{"relative_path":"large.txt"}' } }] },
    { role: 'tool', tool_call_id: 'one', content: raw },
  ]);
  assert.ok(turns[1].text.text.length <= 3000);
  assert.equal(JSON.parse(turns[1].text.text).display_preview, true);
  const step = subagentMessages({ status: 'completed', turns }, 'Inspect', 'child')[1].executionSteps[0];
  assert.equal(fileReadDisplay(step).label, '1–1 of 2 lines');
  assert.match(fileReadDisplay(step).continuation, /char_start 60,000/);
  assert.equal(fileReadDisplay(step).shortened, true);
});

 test('subagent summary shortening is display-only and preserves the complete source', async () => {
  const { subagentSummaryPreview, SUBAGENT_DISPLAY_LIMIT } = await import('../src/lib/toolDisplay.mjs');
  const answer = 'Finding. '.repeat(5000) + 'FINAL_FINDING';
  for (const toolName of ['spawn_sub_agent', 'delegate_task', 'extract_web_page_data']) {
    const step = { id: 'child', type: 'tool_call', toolName, status: 'complete', result: answer };
    const [display] = compactStepsForDisplay([step]);
    assert.equal(step.result, answer);
    assert.equal(display.result, answer.slice(0, SUBAGENT_DISPLAY_LIMIT) + '\n[Summary truncated in chat]');
    assert.equal(subagentSummaryPreview(display.result), display.result, 'previewing twice does not duplicate the notice');
  }
  assert.equal(subagentSummaryPreview('Short answer'), 'Short answer');
 });


test('summary previews normalize repeated and clipped truncation notices', async () => {
  const { subagentSummaryPreview, SUBAGENT_DISPLAY_LIMIT } = await import('../src/lib/toolDisplay.mjs');
  const notice = '[Summary truncated in chat]';
  for (const suffix of [
    '[Summary truncated]',
    '[Summary truncated in chat]',
    '[Summary truncated i]'.slice(0, -1),
    '[Summary truncated]\n[Summary truncated in chat]',
    '[Summary truncated i\n[Summary truncated in chat]',
  ]) {
    const result = subagentSummaryPreview(`Answer\n${suffix}`);
    assert.equal(result, `Answer\n${notice}`);
    assert.equal(subagentSummaryPreview(result), result);
  }
  const nearLimit = 'x'.repeat(SUBAGENT_DISPLAY_LIMIT - 10) + '\n' + notice;
  assert.equal(subagentSummaryPreview(nearLimit), nearLimit);
  assert.equal(subagentSummaryPreview('Discuss [Summary truncated] within a sentence.'), 'Discuss [Summary truncated] within a sentence.');
});
