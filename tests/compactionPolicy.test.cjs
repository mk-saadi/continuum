'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { triggerTokens, outputAllowance } = require('../src/main/compactionPolicy');
const { createRuntimeBudget, withEffectiveLimit } = require('../src/main/contextBudget');
test('75K window keeps generation headroom and UI contract shares the core threshold', () => {
  const budget = createRuntimeBudget({ runtimeContextTokens: 75321, payload: { max_tokens: 1024 }, measurementMethod: 'server-template-tokenizer' });
  assert.equal(budget.autoCompactionTriggerTokens, 66752);
  assert.equal(triggerTokens(75321, budget.usableInputTokens, 'server-template-tokenizer'), budget.autoCompactionTriggerTokens);
  const lower = withEffectiveLimit({ limit: 75321, method: 'server-template-tokenizer', budgetContract: budget }, { max_tokens: 1024 }, 70000);
  assert.equal(lower.budgetContract.autoCompactionTriggerTokens, 61808);
});
test('large windows scale buffer; small windows stay usable; estimates keep extra margin', () => {
  assert.equal(triggerTokens(128000, 126848, 'server-template-tokenizer'), 114163);
  assert.equal(triggerTokens(8192, 7040, 'server-template-tokenizer'), 6336);
  assert.ok(triggerTokens(75321, 74169, 'approximate-full-request') < 66752);
  assert.equal(outputAllowance(75321), 4096);
  assert.equal(outputAllowance(75321, 3000), 3000);
  assert.ok(outputAllowance(8192) === 2048);
});
