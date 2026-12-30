'use strict';

const { readExecutionSteps } = require('./executionSteps');

// Reconstruct observations, never dispatch operations. Text offsets preserve
// commentary between calls without copying it again in the final answer.
function assistantHistory(message, { local = false } = {}) {
  const content = typeof message.content === 'string' ? message.content : '';
  const steps = readExecutionSteps(message);
  const messages = [];
  let offset = 0;
  let calls = 0;
  let thought = '', batch, lastRound;
  for (const step of steps) {
    if (local && step.type === 'thought') { thought += step.content; continue; }
    if (step.type === 'text') {
      if (Number.isSafeInteger(step.endOffset) && step.endOffset > offset &&
          step.endOffset <= content.length && step.startOffset <= offset &&
          content.slice(step.startOffset, step.endOffset) === step.content) {
        messages.push({ role: 'assistant', content: content.slice(offset, step.endOffset) });
        if (step.planReconciliation) {
          if (thought) messages.at(-1).localReasoning = thought;
          thought = '';
          messages.push({ role: 'user', content: require('../lib/systemMessages.cjs').PLAN_RECONCILIATION });
        }
        offset = step.endOffset;
      }
      continue;
    }
    // Code-mode subcalls are UI evidence, never separate model turns.
    if (step.type !== 'tool_call' || step.parentToolCallId) continue;
    const id = step.id || `history_${message.id ?? 'message'}_${calls}`;
    calls++;
    const args = step.args ?? {};
    const round = step.callRound ?? (local && step.localRound);
    if (!round || lastRound !== round || messages.at(-1)?.role !== 'tool') {
      batch = round && messages.at(-1)?.role === 'assistant' ? messages.pop() : { role: 'assistant', content: null };
      if (thought) batch.localReasoning = thought;
      thought = '';
      batch.tool_calls = [];
      messages.push(batch);
    }
    lastRound = round;
    batch.tool_calls.push({
      id, type: 'function', function: { name: step.toolName,
        arguments: typeof args === 'string' ? args : JSON.stringify(args) },
    });
    const startup = step.toolName === 'execute_command' && step.commandStartResult?.command_id &&
      step.commandStartResult.command_id === step.result?.command_id ? step.commandStartResult : null;
    const result = startup ?? step.result ?? {
      status: step.status,
      error: step.error ?? 'No result was saved. Execution outcome is unknown; verify before repeating this operation.',
    };
    messages.push({ role: 'tool', tool_call_id: id,
      content: typeof result === 'string' ? result : JSON.stringify(result) });
    if (Array.isArray(step.commandEvents)) {
      for (const content of step.commandEvents) {
        if (typeof content === 'string' && content.startsWith('[Runtime background command events; no new user instruction]\n'))
          messages.push({ role: 'user', content });
      }
    }
  }
  if (offset < content.length || !messages.length)
    messages.push({ role: 'assistant', content: content.slice(offset), ...(thought ? { localReasoning: thought } : {}) });
  return messages;
}

module.exports = { assistantHistory };
