// Preserve known subtotals even when other turns lack a cache breakdown.
export function tokenChartSegments(row) {
  const known = (value, coverage) => ['measured', 'partially_measured'].includes(coverage)
    && Number.isFinite(value) ? Math.max(0, value) : 0;
  let remaining = Math.max(0, row.promptTokens ?? 0);
  const take = value => { const count = Math.min(remaining, value); remaining -= count; return count; };
  const cachedInput = take(known(row.cacheReadTokens, row.cacheReadCoverage));
  const uncachedInput = take(known(row.uncachedInputTokens, row.uncachedInputCoverage));
  const cacheWrite = take(known(row.cacheCreationTokens, row.cacheCreationCoverage));
  return { cachedInput, uncachedInput, cacheWrite, unknownInput: remaining };
}
