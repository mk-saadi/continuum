import React, { useState } from 'react';
import { ApprovalCard } from './ToolApprovalToast.jsx';

export default function ToolApprovalQueue({ approvals, deferred = [], reviews = [], sessionId, onDismiss }) {
  const [expanded, setExpanded] = useState(true);
  const [error, setError] = useState('');
  const continueUnattended = async () => {
    try { await window.chatAPI.deferToolApprovals(sessionId); }
    catch (failure) { setError(failure.message); }
  };
  const dismiss = async id => {
    try { await window.chatAPI.dismissDeferredApproval(sessionId, id); onDismiss?.(id); }
    catch (failure) { setError(failure.message); }
  };
  if (!approvals.length && !deferred.length && !reviews.length) return null;
  return <section aria-label="Tool approval queue" className="app-approval-queue ui-radius-surface">
    <div className="flex items-center justify-between gap-3">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} className="text-sm font-semibold">
        {approvals.length ? `${approvals.length} approval${approvals.length === 1 ? '' : 's'} waiting` : deferred.length ? 'Needs your decision' : 'Automatic review history'}
        {deferred.length > 0 && ` · ${deferred.length} unresolved`}
      </button>
      {approvals.length > 0 && <button type="button" onClick={continueUnattended} className="text-xs underline">Continue unattended</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {expanded && <div className="app-approval-queue-items mt-2 space-y-3">
      {approvals.map(approval => <ApprovalCard key={approval.approvalId} approval={approval} allowDefer onResolved={() => {}} />)}
      {deferred.length > 0 && <div className="text-xs text-[var(--text-secondary)]">
        <p>These actions were not started. Review them before asking the agent to continue.</p>
        <ul className="mt-2 space-y-1">{deferred.map(item => <li key={item.approvalId}>{item.worker?.name ?? 'Main agent'}: {item.name}{item.outcome === 'expired' ? ' · expired without a decision' : item.outcome === 'reviewer_failed' ? ' · automatic review unavailable' : item.outcome === 'denied_by_reviewer' ? ' · declined by automatic review' : ''}{item.recovered ? ' · recovered after restart' : ''} <button type="button" className="underline" onClick={() => dismiss(item.approvalId)}>Dismiss reminder</button></li>)}</ul>
      </div>}
      {reviews.length > 0 && <details className="mt-2 text-xs"><summary>Recent automatic reviews ({reviews.length})</summary>
        <ul className="mt-2 space-y-2">{reviews.map(item => <li key={item.approvalId}>
          <strong>{item.name}</strong> · {item.outcome === 'approved_by_reviewer' ? 'Approved automatically' : item.outcome === 'denied_by_reviewer' ? 'Declined automatically' : item.outcome === 'reviewer_failed' ? 'Review unavailable' : 'Reviewed, then decided manually'}
          {item.review?.model && <span> · {item.review.model}</span>}
          <p>{item.review?.reason}</p>
        </li>)}</ul>
      </details>}
    </div>}
  </section>;
}
