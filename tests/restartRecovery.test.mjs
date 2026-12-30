import test from 'node:test';
import assert from 'node:assert/strict';
import { restartRecoveryState } from '../src/lib/restartRecovery.mjs';
test('normal shutdown and crashes recover from structured reasons without text markers', () => {
  for (const stopReason of ['application-closed', 'application-restarted', 'renderer-destroyed', 'ipc-disposed']) {
    assert.equal(restartRecoveryState({ status: 'interrupted', stopReason, content: '', executionSteps: [
      { type: 'tool_call', status: 'complete', result: 'saved' },
    ] }).automatic, true);
  }
  assert.equal(restartRecoveryState({ status: 'interrupted', stop_reason: 'application-closed' }).automatic, true);
});
test('unknown legacy interruptions offer manual recovery while Stop stays stopped', () => {
  assert.deepEqual(restartRecoveryState({ status: 'interrupted', stopReason: 'unknown' }),
    { automatic: false, available: true, uncertain: false });
  assert.equal(restartRecoveryState({ status: 'interrupted', stopReason: 'user-cancelled' }).available, false);
  assert.equal(restartRecoveryState({ status: 'completed', stopReason: 'application-closed' }).automatic, false);
});
test('uncertain tool execution blocks automatic recovery', () => {
  for (const step of [{ type: 'tool_call', status: 'running' },
    { type: 'tool_call', status: 'error', error: 'Tool execution cancelled.' }]) {
    const state = restartRecoveryState({ status: 'interrupted', stopReason: 'application-closed', executionSteps: [step] });
    assert.equal(state.automatic, false);
    assert.equal(state.available, true);
    assert.equal(state.uncertain, true);
  }
});

test('attachment failures explain the error without suggesting a shutdown, including old unknown runs', async () => {
  const { interruptedReplyDisplay } = await import('../src/lib/runStopDisplay.mjs');
  const detail = 'Cannot prepare attachment input: Encoded media must be supplied as structured content parts.';
  for (const stopReason of ['unknown', 'attachment-input']) {
    const message = { status: 'interrupted', stopReason, stats: { interruptionHistory: [{ detail }] } };
    assert.equal(interruptedReplyDisplay(message).message, detail);
    assert.equal(restartRecoveryState(message).available, false);
    assert.equal(restartRecoveryState({ status: 'interrupted', variants: [message] }).available, false);
  }
  assert.match(interruptedReplyDisplay({ stopReason: 'attachment-input' }).message, /attachment input/);
});
