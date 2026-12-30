export function attachmentFailure(reply) {
  const reason = reply?.stopReason ?? reply?.stop_reason;
  if (reason && reason !== 'unknown' && reason !== 'attachment-input') return null;
  const detail = reply?.stats?.interruptionHistory?.at?.(-1)?.detail;
  if (typeof detail === 'string' && detail.startsWith('Cannot prepare attachment input: ')) {
    return detail.replace(/ Select a compatible model or attach a supported file\.$/, '');
  }
  return reason === 'attachment-input' ? 'Continuum could not prepare attachment input.' : null;
}

const messages = {
  'plan-requirements-unverified': 'Some requested requirements are skipped, unmapped or unverified. The task is unfinished.',
  'user-cancelled': 'You stopped this run.',
  'application-restarted': 'The app closed before this run finished.',
  'chat-closed': 'The chat closed before this run finished.',
  'renderer-destroyed': 'The chat window closed before this run finished.',
  'server-crash': 'The local inference engine crashed before this run finished.',
  'unexpected-engine-stop': 'The local inference engine exited before this run finished.',
  'spawn-error': 'The local inference engine failed to start.',
  'user-unload': 'The local model was unloaded before this run finished.',
  'app-shutdown': 'The app shut down before this run finished.',
  'ipc-disposed': 'The app shut down before this run finished.',
  'reasoning-limit': 'The model used its output allowance while reasoning and stopped before answering.',
  'output-truncated': 'The model reached its output token limit before finishing.',
  'reasoning-loop': 'The run stopped after the model repeated its reasoning.',
  'context-overflow': 'The request exceeded the model’s context window.',
  'provider-error': 'The model provider returned an error before the run finished.',
  'provider-safety-stop': 'The model or provider stopped the response under its safety policy.',
  'incomplete-tool-call': 'The model stopped partway through a tool call. That call was not run.',
  'tool-batch-unresolved': 'The run stopped before the remaining tool calls could be resolved.',
  'tool-failure-limit': 'The run stopped after too many tool failures.',
  'permission-changed': 'The run stopped because its permissions changed.',
  'source-changed': 'The conversation changed while this run was active. Resume from the current conversation.',
  'approval-deferred': 'Some actions still need your decision. Independent work has finished.',
  'actions-deferred': 'Some actions could not proceed. Review the unfinished actions in this response.',
  'generation-inactivity-timeout': 'The model stopped sending data and the request timed out.',
  'STREAM_INTERRUPTED': 'The connection to the model ended before the response finished.',
  'empty-final-response': 'The model stopped without providing a final answer.',
  'non-progress-response': 'The run stopped because the model was no longer making progress.',
  'progress-with-unfinished-work': 'The model stopped with work still unfinished.',
  'cancelled': 'This run was cancelled.',
  'interrupted': 'The sub-agent was stopped by request.',
  'context_exhausted': 'The request exceeded the model’s context window.',
  'timed_out': 'The run reached its execution deadline.',
  'request_timeout': 'The model request timed out.',
  'tool_limit': 'The sub-agent reached its tool-call limit.',
  'turn_limit': 'The sub-agent reached its model-request limit.',
  'aggregate_tool_limit': 'Crew reached its shared tool-call limit.',
  'user-stop-on-tool-failure': 'Stopped as requested after a failed tool call.',
  'assignment_tool_limit':'This assignment reached its tool-call budget, including verification work.',
  'assignment_turn_limit':'This assignment reached its model-request budget.',
  'assignment_input_budget':'This assignment reached its input token budget.',
  'assignment_output_budget':'This assignment reached its output token budget.',
  'assignment_provider_budget_violation':'The provider exceeded this assignment’s reserved output allowance.',
  'provider_error': 'The model provider returned an error before the run finished.',
  'engine_unavailable': 'The saved local engine stopped or changed. Load the same model, then explicitly resume; retained work and budgets are preserved.',
  'input_budget': 'The sub-agent reached its input token budget.',
  'output_budget': 'The sub-agent reached its output token budget.',
  'malformed_response': 'The model returned an incomplete or invalid response.',
  'no_progress': 'The run stopped because the model was no longer making progress.',
};

const incompleteMarker = /\s*\[System: Task incomplete: ([\w-]+)(?:; bounded continuation stopped)?\.\]\s*$/;
const restartMarker = /\s*\*?\[Response interrupted by application restart\]\*?\s*$/;

export function knownRunStopMessage(reason) {
  return Object.hasOwn(messages, reason ?? '') ? messages[reason] : null;
}

export function childRunStopMessage(run) {
  if (!['interrupted', 'cancelled', 'partial', 'failed', 'error', 'timed_out'].includes(run?.status)) return null;
  const completionReason = run.stopReason === 'incomplete_response' ? {
    truncated: 'output-truncated',
    filtered: 'provider-safety-stop',
    interrupted: 'STREAM_INTERRUPTED',
  }[run.accounting?.completionClass] : null;
  return knownRunStopMessage(completionReason ?? run.stopReason)
    ?? (['cancelled', 'timed_out'].includes(run.status) ? knownRunStopMessage(run.status) : null)
    ?? 'The worker stopped before it finished. The reason is unavailable.';
}

// Keep the full evidence in storage. Only collapse Continuum's terminal audit.
export function hasPlanWarning(reply) {
  return (reply.stopReason ?? reply.stop_reason) === 'plan-requirements-unverified';
}
const oldCoverage = /\n\n\[Requirement coverage: \d+ verified by runtime evidence; \d+ reported by the lead\. (?:All requested requirements accounted for\.|INCOMPLETE: [^\n]*\. Skipped and unexercised tests have not passed\.)\]$/;

export function visibleReplyContent(reply) {
  const content = reply.content ?? '';
  if (typeof content !== 'string') return content;
  if (hasPlanWarning(reply)) return content.replace(oldCoverage, '').replace(/\n\n\[Plan verification pending\. Review the task plan\.\]$/, '');
  return content.endsWith('All requested requirements accounted for.]') ? content.replace(oldCoverage, '') : content;
}

export function interruptedReplyDisplay(reply) {
  const content = visibleReplyContent(reply);
  if (hasPlanWarning(reply)) return { content, message: 'The response finished with plan checks still open. See Task plan for details.' };
  const legacy = incompleteMarker.exec(content);
  const restarted = restartMarker.test(content);
  const visible = content.replace(incompleteMarker, '').replace(restartMarker, '');
  const failure = attachmentFailure(reply);
  if (failure) return { content: visible, message: failure };
  let reason = reply.stopReason ?? (restarted ? 'application-restarted' : legacy?.[1]);
  if (reason === 'output-truncated' && !visible.trim() &&
      (reply.thinking || reply.thinkingText || reply.executionSteps?.some(step => step.type === 'thought')) &&
      !reply.executionSteps?.some(step => step.type === 'tool_call')) reason = 'reasoning-limit';
  return { content: visible, message: knownRunStopMessage(reason) ?? 'The run stopped before it finished. The reason is unavailable.' };
}
