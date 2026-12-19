import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalReviewsForMessage } from '../src/lib/approvalReviewDisplay.mjs';
const messages = [
  {role:'user',created_at:'2026-12-20 01:00:00'},
  {role:'assistant',run_id:'first'},
  {role:'user',created_at:'2026-12-20 02:00:00'},
  {role:'assistant',run_id:'second'},
];
test('reviews attach only to their run, including active regeneration variants', () => {
  const reviews=[{runId:'first'},{runId:'second'}];
  assert.deepEqual(approvalReviewsForMessage(reviews,messages[1],messages),[reviews[0]]);
  const variant={role:'assistant',run_id:'first',variants:[{run_id:'first'},{run_id:'second'}],active_variant_index:1};
  assert.deepEqual(approvalReviewsForMessage(reviews,variant),[reviews[1]]);
  assert.deepEqual(approvalReviewsForMessage(reviews,messages[0],messages),[]);
});
test('legacy saved reviews use the original user-turn interval without leaking into later replies', () => {
  const reviews=[{waitingSince:'2026-12-20T01:30:00Z'},{waitingSince:'2026-12-20T02:30:00Z'},{waitingSince:'invalid'}];
  assert.deepEqual(approvalReviewsForMessage(reviews,messages[1],messages),[reviews[0]]);
  assert.deepEqual(approvalReviewsForMessage(reviews,messages[3],messages),[reviews[1]]);
  const ambiguous=[...messages]; ambiguous[1]={...messages[1],variants:[{run_id:'first'},{run_id:'retry'}]};
  assert.deepEqual(approvalReviewsForMessage(reviews,ambiguous[1],ambiguous),[]);
});
