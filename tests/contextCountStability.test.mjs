import test from 'node:test';
import assert from 'node:assert/strict';
import { updateRequestTelemetry, selectContextOccupancy } from '../src/lib/contextDisplay.mjs';

const scope = { sessionId: 'chat', modelId: 'model', limit: 1000000, prepared: 237630 };
const event = (requestSequence, promptTokens, estimate = false) => ({
  sessionId: 'chat', modelId: 'model', runId: 'run', requestSequence, promptTokens,
  ...(estimate ? { dispatched: true, isEstimate: true, method: 'approximate-full-request' } : {}),
});

test('estimates never replace measured input between tool rounds or at completion', () => {
  let live;
  const displayed = [];
  for (const e of [event(1, 124000, true), event(1, 84000), event(2, 170000, true), event(2, 156000), event(3, 236000, true)]) {
    live = updateRequestTelemetry(live, e);
    displayed.push(selectContextOccupancy({ ...scope, live }).tokens);
  }
  assert.deepEqual(displayed, [124000, 84000, 84000, 156000, 156000]);
  assert.equal(live.telemetry.peakPromptTokens, 156000);
  const persisted = { ...scope, lastMeasured: live.lastMeasured, lastPromptTokens: live.promptTokens, isEstimate: true };
  assert.equal(selectContextOccupancy({ ...scope, persisted }).tokens, 156000);
  assert.equal(selectContextOccupancy({ ...scope, live: updateRequestTelemetry(null, { ...event(1, 260000, true), runId: 'next' }), persisted }).tokens, 156000);
});

test('saved counts survive reopening and cannot leak across models or sessions', () => {
  const persisted = { sessionId: 'chat', modelId: 'model', lastPromptTokens: 163424, promptCoverage: 'complete' };
  assert.equal(selectContextOccupancy({ ...scope, persisted }).tokens, 163424);
  for (const wrong of [{ modelId: 'other' }, { sessionId: 'other' }]) {
    assert.equal(selectContextOccupancy({ ...scope, persisted: { ...persisted, ...wrong } }).tokens, 237630);
  }
});

test('missing usage and stale events do not erase the last measured count', () => {
  let live = updateRequestTelemetry(null, event(1, 84000));
  live = updateRequestTelemetry(live, event(2, 170000, true));
  live = updateRequestTelemetry(live, event(2, null));
  assert.equal(selectContextOccupancy({ ...scope, live }).tokens, 84000);
  assert.equal(updateRequestTelemetry(live, event(1, 100)), live);
  assert.equal(selectContextOccupancy({ ...scope, live: { ...live, modelId: 'other' } }).tokens, 237630);
});

test('genuine measured decreases and exact local tokenizer counts remain visible', () => {
  let live = updateRequestTelemetry(null, event(1, 156000));
  live = updateRequestTelemetry(live, event(2, 20000));
  assert.equal(selectContextOccupancy({ ...scope, live }).tokens, 20000);
  assert.equal(selectContextOccupancy({ ...scope, preparedMethod: 'server-template-tokenizer' }).mode, 'Prepared measured');
  assert.equal(selectContextOccupancy({ ...scope }).mode, 'Estimated');
});
