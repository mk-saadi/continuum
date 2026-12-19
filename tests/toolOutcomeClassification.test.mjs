import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runMemoryChat } from '../src/lib/memoryChat.mjs';
import { classifyStep } from '../src/lib/executionEvents.mjs';

const require = createRequire(import.meta.url);
const { failedToolReason, createToolFailureCircuitBreaker } = require('../src/main/engineManager');
const { classifyStepOutcome, collectEvidence, workspaceCompactSection } = require('../src/main/taskCheckpoints');

test('successful tool envelopes treat quoted errors as data while real failures retain precedence', () => {
  for (const flags of [{ isError: false }, { success: true }]) {
    for (const text of ['Error: example diagnostic', 'FILE_NOT_FOUND reference', 'permission denied example',
      '{"success":false,"error":"quoted source data"}']) {
      const result = { ...flags, content: [{ type: 'text', text }] };
      assert.equal(failedToolReason(result, 'example_reader'), null);
      assert.equal(failedToolReason(JSON.stringify(result), 'example_reader'), null);
      assert.equal(failedToolReason({ ...flags, text }, 'example_reader'), null);
    }
  }
  for (const result of [
    { isError: true, content: [{ type: 'text', text: 'Actual failure' }] },
    { isError: false, success: false },
    { success: true, isError: true },
    { success: true, exitCode: 1 },
    { isError: false, error: 'Actual error' },
  ]) assert.ok(failedToolReason(result, 'example_reader'));
  // Keep legacy unstructured error reporting compatible.
  assert.ok(failedToolReason({ content: [{ type: 'text', text: 'Error: actual failure' }] }));
});

test('successful MCP content does not fail the run or trip the failure circuit breaker', async () => {
  const breaker = createToolFailureCircuitBreaker({ maxConsecutiveToolFailures: 1 });
  let steps = [], requests = 0;
  await runMemoryChat({
    baseUrl: 'http://local', modelId: 'fixture', messages: [{ role: 'system', content: 'Read documentation.' }],
    chatTools: [{ type: 'function', function: { name: 'example_reader' } }],
    failedToolReason, toolFailureCircuitBreaker: breaker,
    onExecutionSteps: current => { steps = [...current]; },
    executeTool: async () => ({ isError: false, content: [{ type: 'text', text: 'Error: FILE_NOT_FOUND example' }] }),
    fetchImpl: async () => Response.json({ choices: [{ message: ++requests === 1
      ? { content: '', tool_calls: [{ id: 'read-doc', type: 'function', function: { name: 'example_reader', arguments: '{}' } }] }
      : { content: 'Read complete.' }, finish_reason: requests === 1 ? 'tool_calls' : 'stop' }] }),
  });
  const step = steps.find(step => step.toolName === 'example_reader');
  assert.equal(step.status, 'complete');
  assert.equal(step.error, undefined);
  assert.equal(classifyStep(step).key, 'success');
  assert.equal(breaker.abortReason, null);
  assert.equal(requests, 2);
});

const probe = (toolName = 'run_tests', overrides = {}) => ({
  id: 'probe', type: 'tool_call', toolName, status: 'complete', args: { command: 'npm test' },
  result: { success: true, exitCode: 0, status: 'inconclusive', executionStatus: 'completed',
    verificationState: 'inconclusive', verificationStatus: 'inconclusive', stdout: 'Probe complete.', ...overrides },
});

test('inconclusive verification remains inconclusive in checkpoint evidence and retained summaries', () => {
  for (const tool of ['run_tests', 'execute_command']) {
    const step = probe(tool);
    assert.equal(classifyStep(step).key, 'inconclusive');
    assert.equal(classifyStepOutcome(step), 'inconclusive');
    const evidence = collectEvidence([{ id: 1, role: 'assistant', execution_steps: JSON.stringify([step]) }]);
    assert.equal(evidence[0].outcome, 'inconclusive');
    const section = workspaceCompactSection({ evidence: [...evidence,
      ...Array.from({ length: 9 }, (_, i) => ({ messageId: i + 2, stepId: 'later', outcome: 'success' }))] });
    assert.match(section.content, /"outcome":"inconclusive"/);
  }
});

test('real execution and test failures remain failures; completed non-test commands remain successful', () => {
  for (const tool of ['run_tests', 'execute_command']) {
    assert.equal(classifyStepOutcome(probe(tool, { exitCode: 1 })), 'failed');
    assert.equal(classifyStepOutcome(probe(tool, { success: false })), 'failed');
    assert.equal(classifyStepOutcome(probe(tool, { isError: true })), 'failed');
    assert.equal(classifyStepOutcome(probe(tool, { status: 'failed', verificationState: 'failed' })), 'failed');
    assert.equal(classifyStepOutcome(probe(tool, { status: 'completed', verificationState: undefined,
      testEvidence: { detected: true, complete: false, failures: 1 } })), 'failed');
    assert.equal(classifyStepOutcome({ ...probe(tool), status: 'error' }), 'failed');
    assert.equal(classifyStepOutcome({ ...probe(tool), status: 'running' }), 'running');
  }
  const ordinary = probe('execute_command', { status: 'completed', verificationState: undefined, verificationStatus: undefined });
  ordinary.args.command = 'pwd';
  assert.equal(classifyStepOutcome(ordinary), 'success');
});
