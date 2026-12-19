export function applyApprovalEvent(state, event) {
  const pending = state.pending.filter(item => item.approvalId !== event.approvalId);
  if (!event.resolved) pending.push(event);
  let deferred = state.deferred;
  if (event.resolved && ['deferred', 'expired', 'denied_by_reviewer', 'reviewer_failed'].includes(event.outcome)) {
    const original = state.pending.find(item => item.approvalId === event.approvalId);
    deferred = [...deferred.filter(item => item.approvalId !== event.approvalId), { ...original, ...event }];
  }
  let reviews = state.reviews ?? [];
  if (event.resolved && event.review) reviews = [event, ...reviews.filter(item => item.approvalId !== event.approvalId)].slice(0, 20);
  return { ...state, pending, deferred, reviews };
}
