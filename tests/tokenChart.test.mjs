import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenChartSegments } from '../src/lib/tokenChart.mjs';
test('keeps cached input visible when uncached coverage is partial', () => {
  const result = tokenChartSegments({ promptTokens: 4284623, cacheReadTokens: 2095615,
    cacheReadCoverage: 'measured', uncachedInputTokens: 2177143, uncachedInputCoverage: 'partially_measured' });
  assert.deepEqual(result, { cachedInput: 2095615, uncachedInput: 2177143, cacheWrite: 0, unknownInput: 11865 });
  assert.equal(Object.values(result).reduce((a, b) => a + b, 0), 4284623);
});
test('legacy input remains unknown rather than becoming measured uncached input', () => {
  assert.deepEqual(tokenChartSegments({ promptTokens: 100 }), { cachedInput: 0, uncachedInput: 0, cacheWrite: 0, unknownInput: 100 });
});
test('fully measured input and cache writes are not double counted', () => {
  assert.deepEqual(tokenChartSegments({ promptTokens: 7000, cacheReadTokens: 2500, cacheReadCoverage: 'measured',
    uncachedInputTokens: 4000, uncachedInputCoverage: 'measured', cacheCreationTokens: 500, cacheCreationCoverage: 'measured' }),
    { cachedInput: 2500, uncachedInput: 4000, cacheWrite: 500, unknownInput: 0 });
});
test('partial cached subtotals remain visible and segments cannot exceed gross input', () => {
  const result = tokenChartSegments({ promptTokens: 100, cacheReadTokens: 40, cacheReadCoverage: 'partially_measured',
    uncachedInputTokens: 80, uncachedInputCoverage: 'partially_measured' });
  assert.deepEqual(result, { cachedInput: 40, uncachedInput: 60, cacheWrite: 0, unknownInput: 0 });
});
