import React from 'react';
import ReactMarkdown from 'react-markdown';
import { activityLabel, activityReason } from '../../lib/compactionActivity.mjs';
export default function CompactionActivity({ event, compact = false }) {
  const m = event.metadata ?? {}, usage = m.compactionUsage;
  const draft = event.status !== 'completed' ? m.summaryDraft : null;
  const complete = event.status === 'completed';
  const terminal = ['completed', 'failed', 'deferred', 'cancelled', 'continued'].includes(event.status);
  if (compact) {
    const label = complete ? 'Conversation summarized' : terminal
      ? event.status === 'deferred' ? 'Summary postponed' : event.status === 'cancelled' ? 'Summary interrupted' : 'Could not summarize conversation'
      : 'Summarizing conversation…';
    return <details className="my-2 min-w-0 text-[var(--text-muted)]" data-compact-compaction>
      <summary className="text-xs cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent)]"><span role="status" aria-live="polite">{label}</span></summary>
      <CompactionActivity event={event} />
    </details>;
  }
  const outputTokens = usage?.summaryOutputTokens ?? (m.compactionSummary ? Math.ceil(m.compactionSummary.length / 4) : null);
  const estimatedOutput = usage?.summaryOutputTokens == null || usage?.summaryOutputMethod !== 'server-template-tokenizer';
  const generatedTokens = usage?.outputTokens;
  const generatedKnown = Number.isFinite(generatedTokens) && (generatedTokens > 0 || complete || usage?.requests?.some(request => Number.isFinite(request.outputTokens)));
  const generatedEstimated = usage?.outputMethod !== 'provider-usage';
  const durationMs = m.durationMs ?? (terminal && event.updated_at ? Date.parse(event.updated_at) - Date.parse(event.started_at) : null);
  return <section className="my-4 min-w-0 border-b border-[var(--subtle-border)] py-3 text-[var(--text-secondary)]" data-compaction-id={event.id} aria-label="Conversation compaction">
    <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]"><span className="h-px flex-1 bg-[var(--subtle-border)]"/><span>Compaction started</span><span className="h-px flex-1 bg-[var(--subtle-border)]"/></div>
    <div className="my-3 min-w-0" aria-label="Compaction summary">
      {(m.compactionSummary || draft) ? <>{terminal && !complete && <p className="text-xs text-[var(--text-muted)]">Summary draft (not saved)</p>}<div className="assistant-markdown max-w-none break-words text-[var(--text-primary)] select-text" style={{ zoom: 0.95 }}><ReactMarkdown skipHtml>{m.compactionSummary || draft}</ReactMarkdown></div></>
        : <p>{complete ? 'Summary unavailable for this older compaction.' : terminal ? 'No replacement summary was saved.' : activityLabel(event)}</p>}
    </div>
    <div role="status" aria-live="polite" className="flex flex-wrap items-center text-xs gap-x-4 gap-y-1 pt-4">
      <span className={event.status === 'failed' ? 'text-[var(--error)]' : 'text-[var(--text-primary)]'}>{complete ? 'Compaction ended' : terminal ? activityLabel(event) : activityLabel(event)}</span>
      {usage && <span className="tabular-nums">Input: {usage.inputTokens.toLocaleString()} tokens{usage.inputMethod !== 'server-template-tokenizer' ? ' (estimated)' : ''} · Output: {outputTokens == null ? terminal ? 'no completed summary' : 'pending' : `${estimatedOutput ? '≈' : ''}${outputTokens.toLocaleString()} tokens`}{generatedKnown ? ` · Generated: ${generatedEstimated ? '≈' : ''}${generatedTokens.toLocaleString()} tokens (including thinking)` : terminal ? ' · Generated usage unavailable' : ''}</span>}
      {durationMs != null && Number.isFinite(durationMs) && <span className="tabular-nums">Time: {(Math.max(0, durationMs) / 1000).toFixed(1)}s</span>}
    </div>
    {event.code && <p className="mt-2 text-xs">{activityReason(event.code)}</p>}
  </section>;
}
