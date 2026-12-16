const test = require('node:test');
const assert = require('node:assert/strict');
const { expire } = require('../src/main/browserScreenshotRetention');
const capture = retention => ({ type: 'tool_call', toolName: 'browser', args: { operation: 'screenshot' },
  toolImages: ['data:image/png;base64,analysis'], result: { success: true, screenshot_id: 'shot', screenshot_retention: retention, image: '[Image attached]' } });

test('working screenshots expire from both step and duplicate tool history, including variants', () => {
  const step = capture('app_session');
  const stored = { executionSteps: [step], tool_calls: JSON.stringify([step]), variants: [{ executionSteps: [step] }] };
  const expired = expire(stored);
  for (const item of [expired.executionSteps[0], JSON.parse(expired.tool_calls)[0], expired.variants[0].executionSteps[0]]) {
    assert.equal(item.toolImages, undefined);
    assert.equal(item.result.image, undefined);
    assert.equal(item.result.screenshot_expired, true);
    assert.equal(item.result.screenshot_id, 'shot');
    assert.equal(item.result.success, true);
  }
  assert.deepEqual(expire(expired), expired);
  assert.ok(step.toolImages, 'cleanup must not mutate the live run snapshot');
});
test('user-facing evidence, legacy captures, other tools and user text survive unchanged', () => {
  const saved = capture('persistent');
  const legacy = capture(); delete legacy.result.screenshot_retention;
  const unrelated = { ...capture('app_session'), toolName: 'other' };
  const values = [saved, legacy, unrelated, { content: 'screenshot_retention is metadata', image: 'user upload' }];
  assert.deepEqual(expire(values), values);
});
test('browser schema distinguishes purpose and rejects it on other operations', () => {
  const { validate } = require('../src/main/tools/browserTool');
  for (const purpose of [undefined, 'analysis', 'user']) validate({ operation: 'screenshot', tab_id: 'tab', ...(purpose ? {purpose} : {}) });
  assert.throws(() => validate({ operation: 'screenshot', tab_id: 'tab', purpose: 'forever' }));
  assert.throws(() => validate({ operation: 'inspect', tab_id: 'tab', purpose: 'user' }));
});
