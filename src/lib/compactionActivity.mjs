import { activeReplyVariant } from './messageIdentity.mjs';

export function activityForReply(events, message) {
  const variant = activeReplyVariant(message);
  // An explicit null identifies a fresh draft awaiting its own run ID.
  const runId = Object.hasOwn(variant, 'run_id') ? variant.run_id : message.run_id;
  if (runId) return events.filter(event => event.run_id === runId);
  if (Object.hasOwn(variant, 'run_id')) return [];
  return events.filter(event => event.message_id === (message.persistedMessageId ?? message.id));
}

// Renderer projection only: ordered revisions from the trusted main process.
export function mergeActivity(previous, incoming, sessionId) {
  const map = new Map(previous.filter(e => e.session_id === sessionId).map(e => [e.id, e]));
  for (const event of incoming ?? []) {
    if (event?.session_id !== sessionId) continue;
    if (!map.has(event.id) || map.get(event.id).revision < event.revision ||
        (map.get(event.id).revision === event.revision && !map.get(event.id).metadata?.rejectionDiagnostics && event.metadata?.rejectionDiagnostics)) map.set(event.id, event);
  }
  return [...map.values()].sort((a, b) => a.sequence - b.sequence);
}
export function activitySegments(steps, events) {
  const groups = []; let start = 0;
  for (const event of events) {
    const index = event.anchor_step_id == null ? -1 : steps.findIndex(step => step.id === event.anchor_step_id);
    const end = Math.max(start, index + 1);
    if (end > start) groups.push({ steps: steps.slice(start, end) });
    groups.push({ activity: event }); start = end;
  }
  if (start < steps.length) groups.push({ steps: steps.slice(start) });
  return groups;
}
export function activityLabel(event) {
  if (event.status === 'compacting' && event.metadata?.phase === 'preparing') return 'Preparing summary input…';
  if (event.status === 'generating') {
    const phase = ({ processing: 'Model processing summary input…', thinking: 'Model thinking about the summary…', writing: 'Writing compaction summary…' })[event.metadata?.phase];
    if (phase) return phase;
  }
  return ({ compacting: 'Compacting conversation…', started: 'Context compaction started', generating: 'Summarizing earlier conversation…', validating: 'Checking summary fit…',
    'checking-fit': 'Checking resumed request…', committing: 'Saving compact context…', completed: 'Context compacted',
    continued: 'Compaction failed; request safely continued', deferred: 'Context compaction postponed', failed: 'Context compaction failed', cancelled: 'Context compaction interrupted' })[event.status] || 'Context compaction';
}
export function measurementLabel(method) {
  return /approx|estimat|bytes/i.test(method ?? '') ? 'Estimated' : /tokeniz|exact/i.test(method ?? '') ? 'Tokenizer measured' : 'Runtime measured';
}
export function activityReason(code) {
  if (code === 'output-truncated') return 'Summary generation reached the output limit. Original history was preserved.';
  if (code === 'summary-tool-call') return 'The model requested a tool during summarization. No tool was run.';
  if (code === 'empty-response') return 'The model returned an empty summary. Original history was preserved.';
  if (code === 'provider-error') return 'The engine or provider failed during summary generation. Original history was preserved.';
  if (code === 'incomplete-summary') return 'The model returned an empty, truncated or incomplete summary. No replacement was saved; original history was preserved.';
  if (code === 'protected-context-too-large') return 'The current system instructions, tool schemas and protected input exceed the available request budget. Original history was preserved.';
  if (code === 'source-changed') return 'Conversation or request configuration changed during compaction. The outdated replacement was not saved.';
  if (code === 'recent-unit-exceeds-conversation-budget') return 'The newest complete message/tool round is too large for the adaptive conversation budget. Original history was preserved.';
  if (code === 'replacement-exceeds-conversation-budget') return 'The summary and recent conversation still exceed the adaptive conversation budget. No replacement was saved.';
  const abortReasons = {
    'user-cancelled': 'Compaction stopped at your request.',
    'deleted-conversation': 'Compaction stopped because the conversation is being deleted.',
    'renderer-destroyed': 'Compaction stopped because its application window closed.',
    'ipc-disposed': 'Compaction stopped because the application request handlers shut down.',
    'generation-inactivity-timeout': 'The model produced no generation progress for 10 minutes. Retry when the local model is ready.',
    'unexpected-abort': 'Compaction received an unexpected cancellation. Retry the run; the cancellation origin was not identified.',
  };
  if (code === 'continuation-measurement-unavailable') return 'The complete continuation request could not be authoritatively measured. History was preserved.';
  if (code === 'compaction-summary-budget-exceeded') return 'Working summary exceeds the conversation budget after bounded correction. Original history was preserved.';
  if (code === 'compaction-summary-tokenizer-unavailable') return 'Working summary token-budget verification is unavailable. Original history was preserved.';
  if (abortReasons[code]) return abortReasons[code];
  if (['pending-child-operation', 'pending-background-operation', 'pending-tool-operation'].includes(code)) return 'Compaction postponed while an operation is still completing.';
  if (['no-reducible-history', 'irreducible-context-overflow', 'prospective-context-overflow', 'no-meaningful-reduction'].includes(code)) return 'Required instructions and active tool state cannot be reduced safely.';
  if (['model-unavailable', 'provider-error'].includes(code)) return 'The selected model could not complete compaction.';
  if (['schema-invalid', 'invalid-json', 'invalid-reference', 'missing-required-data', 'output-truncated'].includes(code)) return 'Compact task state could not be validated. Original history was preserved.';
  if (code === 'interrupted-commit-unverified') return 'Compaction was interrupted after activation. Completion could not be verified.';
  if (code?.startsWith('interrupted-')) return 'Compaction was interrupted before a verified completion.';
  return 'Compaction did not complete. See the diagnostic code for this attempt.';
}
