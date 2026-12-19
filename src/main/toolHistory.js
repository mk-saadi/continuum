'use strict';

const { readExecutionSteps } = require('./executionSteps');

// Reconstruct observations, never dispatch operations. Text offsets preserve
// commentary between calls without copying it again in the final answer.
function assistantHistory(message) {
  const content = typeof message.content === 'string' ? message.content : '';
  const steps = readExecutionSteps(message);
  const messages = [];
  let offset = 0;
  let calls = 0;
  for (const step of steps) {
    if (step.type === 'text') {
      if (Number.isSafeInteger(step.endOffset) && step.endOffset > offset &&
          step.endOffset <= content.length && step.startOffset <= offset &&
          content.slice(step.startOffset, step.endOffset) === step.content) {
        messages.push({ role: 'assistant', content: content.slice(offset, step.endOffset) });
        offset = step.endOffset;
      }
      continue;
    }
    if (step.type !== 'tool_call') continue;
    const id = step.id || `history_${message.id ?? 'message'}_${calls}`;
    calls++;
    const args = step.args ?? {};
    messages.push({ role: 'assistant', content: null, tool_calls: [{
      id, type: 'function', function: { name: step.toolName,
        arguments: typeof args === 'string' ? args : JSON.stringify(args) },
    }] });
    const result = step.result ?? {
      status: step.status,
      error: step.error ?? 'No result was saved. Execution outcome is unknown; verify before repeating this operation.',
    };
    messages.push({ role: 'tool', tool_call_id: id,
      content: typeof result === 'string' ? result : JSON.stringify(result) });
  }
  if (offset < content.length || !messages.length)
    messages.push({ role: 'assistant', content: content.slice(offset) });
  return messages;
}

module.exports = { assistantHistory };
