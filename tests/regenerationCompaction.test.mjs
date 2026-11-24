import test from 'node:test';
import assert from 'node:assert/strict';
import { activityForReply } from '../src/lib/compactionActivity.mjs';

test('regeneration clears old compaction immediately and scopes new activity to its run', () => {
  const events = [
    { id: 'old', run_id: 'interrupted', message_id: 12 },
    { id: 'new', run_id: 'retry', message_id: 99 },
  ];
  const message = { id: 12, run_id: 'interrupted', active_variant_index: 1,
    variants: [{ run_id: 'interrupted' }, { run_id: null, status: 'in_progress' }] };
  assert.deepEqual(activityForReply(events, message), []);
  message.variants[1].run_id = 'retry';
  assert.deepEqual(activityForReply(events, message), [events[1]]);
  // Finalized message and switching back to the original retain run ownership.
  message.run_id = 'retry';
  assert.deepEqual(activityForReply(events, message), [events[1]]);
  message.active_variant_index = 0;
  assert.deepEqual(activityForReply(events, message), [events[0]]);
});

test('legacy replies still match activity by persisted message identity', () => {
  const events = [{ message_id: 12 }, { message_id: 13 }];
  assert.deepEqual(activityForReply(events, { id: 'draft', persistedMessageId: 12 }), [events[0]]);
});
