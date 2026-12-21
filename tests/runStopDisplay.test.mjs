import test from 'node:test';
import assert from 'node:assert/strict';
import { childRunStopMessage, interruptedReplyDisplay } from '../src/lib/runStopDisplay.mjs';

test('a legacy reasoning-only cutoff becomes a status message', () => {
  const reply = interruptedReplyDisplay({
    content: '[System: Task incomplete: output-truncated; bounded continuation stopped.]',
    executionSteps: [{ type: 'thought', content: 'Partial thought' }],
  });
  assert.equal(reply.content, '');
  assert.match(reply.message, /while reasoning/);
});

test('stop, app restart, and unknown causes preserve partial output', () => {
  const stopped = interruptedReplyDisplay({ content: 'Saved answer', stopReason: 'user-cancelled' });
  const restarted = interruptedReplyDisplay({ content: 'Saved answer\n\n*[Response interrupted by application restart]*' });
  const unknown = interruptedReplyDisplay({ content: 'Saved answer' });
  assert.deepEqual(stopped, { content: 'Saved answer', message: 'You stopped this run.' });
  assert.deepEqual(restarted, { content: 'Saved answer', message: 'The app closed before this run finished.' });
  assert.equal(unknown.content, 'Saved answer');
  assert.match(unknown.message, /reason is unavailable/);
  assert.match(interruptedReplyDisplay({stopReason:'source-changed'}).message,/conversation changed/);
});

test('worker notices distinguish truncated output, filtering, and an unknown interruption', () => {
  assert.match(childRunStopMessage({ status: 'partial', stopReason: 'incomplete_response',
    accounting: { completionClass: 'truncated' } }), /output token limit/);
  assert.match(childRunStopMessage({ status: 'failed', stopReason: 'incomplete_response',
    accounting: { completionClass: 'filtered' } }), /safety policy/);
  assert.match(childRunStopMessage({ status: 'interrupted' }), /reason is unavailable/);
  assert.equal(childRunStopMessage({ status: 'completed', stopReason: 'completed' }), null);
});
