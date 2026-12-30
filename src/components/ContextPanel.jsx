import { useViewActive, useActiveEffect } from "../context/ViewActivity.jsx";
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { contextDisplayBudget, buildContextTooltip, selectContextOccupancy } from '../lib/contextDisplay.mjs';
import { useCompressionEvents } from '../context/CompressionEventsContext.jsx';

const cardClass = 'sidebar-section ui-card material-panel sk-panel min-w-0 p-3';
const headingClass = 'text-xs font-semibold mb-2!';
const bodyClass = 'text-[11px] leading-relaxed text-[var(--text-muted)]';
const number = value => Number.isFinite(value) ? value.toLocaleString() : '—';

export default function ContextPanel({ sessionId, modelId = null, active = false, measurement = null, liveTelemetry = null, runTelemetry = null }) {
  active = useViewActive() && active;
  const api = typeof window !== 'undefined' ? window.memoryPalace : null;
  const [compactionCount, setCompactionCount] = useState(null);
  const [error, setError] = useState('');
  const [usage, setUsage] = useState(null);
  const owner = useRef({ sessionId, sequence: 0 });
  if (owner.current.sessionId !== sessionId) owner.current = { sessionId, sequence: owner.current.sequence + 1 };
  const refresh = useCallback(async () => {
    if (!api || !sessionId) return;
    const sequence = ++owner.current.sequence;
    const current = () => owner.current.sessionId === sessionId && owner.current.sequence === sequence;
    try {
      const [context, counts] = await Promise.all([api.getSessionSummary(sessionId), modelId && api.getContextUsage ? api.getContextUsage(sessionId, modelId) : Promise.resolve(null)]);
      if (!current()) return;
      setCompactionCount(Number.isSafeInteger(context?.compactionCount) ? context.compactionCount : null);
      setUsage(counts);
      setError('');
    } catch (failure) { if (current()) setError(failure.message); }
  }, [api, sessionId, modelId]);
  useActiveEffect(() => { setCompactionCount(null); setUsage(null); setError(''); if (active) void refresh(); }, [active, refresh]);
  useCompressionEvents(sessionId, result => {
    if (active && (result.compressed || result.status === 'completed')) void refresh();
  });
  const current = measurement?.sessionId === sessionId && measurement?.modelId === modelId ? measurement : null;
  const live = liveTelemetry && (!liveTelemetry.sessionId || liveTelemetry.sessionId === sessionId) &&
    (!liveTelemetry.modelId || liveTelemetry.modelId === modelId) ? liveTelemetry : null;
  const contract = contextDisplayBudget(current?.budgetContract, live?.budgetContract);
  const selection = selectContextOccupancy({ prepared: current?.tokens ?? null, live,
    preparedMethod: current?.method,
    persisted: runTelemetry ?? usage?.telemetry, sessionId, modelId,
    limit: contract?.capacityTokens ?? null });
  const input = selection.tokens;
  const estimated = !selection.measured;
  const contextLabel = selection.mode === 'Prepared measured' ? 'Prepared input:' : selection.measured ? 'Last measured input:' : 'Estimated input:';
  const nextEstimate = live?.isEstimate ? live.promptTokens : null;
  const details = buildContextTooltip({
    total: input ?? null,
    limit: contract?.capacityTokens ?? null,
    method: selection.method ?? live?.method ?? current?.method,
    confidence: estimated ? 'estimated' : 'measured',
    live,
    persisted: runTelemetry ?? usage?.telemetry,
    budgetContract: contract,
    prepared: current?.tokens,
  }).split('\n');
  if (!api) return <div className={cardClass}><p className={bodyClass}>Context inspection is available in the desktop app.</p></div>;
  return <div className="space-y-3">
    <div className={cardClass}>
      <h3 className={headingClass}>Request context budget</h3>
      <div className={bodyClass}>
        <p>{contextLabel} {number(input)} / {number(contract?.capacityTokens)} tokens{input != null && ` · ${estimated ? 'estimated' : 'measured'}`}</p>
        {nextEstimate != null && <p>In-flight request estimate: {number(nextEstimate)} tokens</p>}
        {current?.tokens != null && <p>Prepared next request {current.confidence === 'measured' ? '(measured)' : '(estimated)'}: {number(current.tokens)} tokens</p>}
        <p>The last measured input stays visible until another request reports a measured count.</p>
        <p>Input budget: {number(contract?.usableInputTokens)} · output reserve: {number(contract?.reservedOutputTokens)}</p>
        <p>Thinking limits cap generation; each request is limited to the remaining context space.</p>
        {contract ? <p>Compaction trigger: {number(contract.autoCompactionTriggerTokens)} tokens</p> : <p>Current request budget pending.</p>}
        {current?.imageCount > 0 && <p>Image allowance: {number(current.imageAllowanceTokens)} estimated tokens</p>}
        <p>Compaction starts early enough to leave room for summary generation, with extra headroom for estimated counts.</p>
        <p>Cached input still occupies context. Cumulative usage is separate from context occupancy.</p>
      </div>
    </div>
    <div className={cardClass}>
      <h3 className={headingClass}>Prompt cache</h3>
      <div className={`${bodyClass} space-y-2`}>
        <p>Last measured request</p>
        <p>Cached input: {selection.cache.cached === null ? 'Not reported' : `${number(selection.cache.cached)} tokens`}</p>
        <p>Cache hit: {selection.cache.hitPercent === null ? 'Not reported' : `${selection.cache.hitPercent.toFixed(1)}% of input`}</p>
        <p>Cache writes: {selection.cache.written === null ? 'Not reported' : `${number(selection.cache.written)} tokens`}</p>
        <p>Reused prompt tokens still occupy context. Counts appear when the provider or local engine reports usage.</p>
      </div>
    </div>
    <div className={cardClass}>
      <h3 className={headingClass}>Context details</h3>
      <div className={`${bodyClass} space-y-2`}>
        <p>Completed compactions: {number(compactionCount)}</p>
        {error && <p role="alert">Could not load chat details: {error}</p>}
        {details.map((line, index) => <p key={index}>{line}</p>)}
      </div>
    </div>
  </div>;
}
