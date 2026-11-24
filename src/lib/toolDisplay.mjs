export const TOOL_DISPLAY_LIMIT = 10_000;

// Both main-chat cards and child transcript cards use these source coordinates.
export function fileReadResult(step) {
  if (step?.toolName !== 'read_project_file') return null;
  let result = step.result;
  if (typeof result === 'string') {
    try { result = JSON.parse(result); } catch { return null; }
  }
  return result && typeof result === 'object' && !Array.isArray(result) ? result : null;
}

export function fileReadDisplay(step) {
  const result = fileReadResult(step);
  if (!result || typeof result !== 'object' || result.not_modified || result.success === false ||
      typeof result.content !== 'string' || !Number.isSafeInteger(result.total_lines)) return null;
  if ((result.content_truncated || result.context_excerpt || result.context_trimmed) &&
      (!Number.isSafeInteger(result.actual_start_line) || !Number.isSafeInteger(result.actual_end_line))) return null;
  const start = result.actual_start_line ?? result.start_line;
  const end = result.actual_end_line ?? result.end_line;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > result.total_lines) return null;
  const shortened = result.content_truncated === true || result.partial_line === true || result.context_excerpt === true || result.context_trimmed === true;
  return { result, shortened,
    label: `${start.toLocaleString()}–${end.toLocaleString()} of ${result.total_lines.toLocaleString()} lines`,
    continuation: result.has_more && Number.isSafeInteger(result.next_start_line)
      ? `Continue at line ${result.next_start_line.toLocaleString()}` +
        (Number.isSafeInteger(result.next_char_start) ? `, char_start ${result.next_char_start.toLocaleString()} (single-line read)` : '') : null,
  };
}

function previewFileRead(step) {
  const page = fileReadDisplay(step)?.result;
  if (!page) return preview(step.result);
  if (page.content.length <= TOOL_DISPLAY_LIMIT) return page;
  let content = page.content.slice(0, TOOL_DISPLAY_LIMIT);
  if (/[\uD800-\uDBFF]$/.test(content)) content = content.slice(0, -1);
  // UI-only shortening retains the source page range and continuation; it is
  // never sent back to the model or persisted over the original result.
  return { ...page, content, display_preview: true };
}

function preview(value) {
  if (value == null) return value;
  if (typeof value === 'string') return value.length <= TOOL_DISPLAY_LIMIT
    ? value : `${value.slice(0, TOOL_DISPLAY_LIMIT)}\n… [output truncated in chat; full result saved in session]`;
  const json = JSON.stringify(value);
  return json.length <= TOOL_DISPLAY_LIMIT ? value
    : `${json.slice(0, TOOL_DISPLAY_LIMIT)}\n… [output truncated in chat; full result saved in session]`;
}

export function compactStepsForDisplay(steps, previousSteps) {
  if (!steps) return steps;
  const settled = new Map(previousSteps?.filter(step =>
    step.type === 'tool_call' && ['complete', 'error', 'cancelled'].includes(step.status)
  ).map(step => [step.id, step]));
  return steps.map(step => {
    // Background command results can change after the startup call completes.
    // Reuse other settled previews so
    // old cards do not reformat and render for each later step snapshot.
    const prior = settled.get(step.id);
    if (prior && !step.result?.command_id && prior.status === step.status && prior.toolName === step.toolName) return prior;
    // Truncate only display-oriented text. `args` must stay structured —
    // SkillProposalCard registers it directly and normalizeExecutionSteps
    // validates it as an object; render-time caps bound its display size.
    return {
      ...step,
      result: previewFileRead(step),
      error: preview(step.error),
      streamingArguments: preview(step.streamingArguments),
    };
  });
}

export function compactMessageForDisplay(message) {
  if (!message || message.role !== 'assistant') return message;
  return {
    ...message,
    executionSteps: compactStepsForDisplay(message.executionSteps),
    tool_calls: compactStepsForDisplay(message.tool_calls),
    toolCalls: compactStepsForDisplay(message.toolCalls),
    variants: message.variants?.map(variant => ({
      ...variant,
      executionSteps: compactStepsForDisplay(variant.executionSteps),
      tool_calls: compactStepsForDisplay(variant.tool_calls),
      toolCalls: compactStepsForDisplay(variant.toolCalls),
    })),
  };
}
