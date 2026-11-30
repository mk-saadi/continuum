export const TOOL_DISPLAY_LIMIT = 10_000;
export const SUBAGENT_DISPLAY_LIMIT = 6_000;

export function subagentSummaryPreview(value) {
  if (typeof value !== 'string') return value;
  // Previews may pass through this formatter more than once. Strip complete
  // or partially clipped display notices before applying the content limit.
  const notice = '[Summary truncated in chat]';
  function withoutNotices(text) {
    while (true) {
      const match = /(?:^|\r?\n)[ \t]*(\[Summary truncated[^\r\n]*)[ \t]*$/.exec(text);
      if (!match) return text;
      const line = match[1].trim();
      if (line !== '[Summary truncated]' && line !== notice && !notice.startsWith(line)) return text;
      text = text.slice(0, match.index).trimEnd();
    }
  }
  const source = withoutNotices(value);
  if (source === value && source.length <= SUBAGENT_DISPLAY_LIMIT) return value;
  let text = withoutNotices(source.slice(0, SUBAGENT_DISPLAY_LIMIT));
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  return `${text}\n${notice}`;
}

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
  if (['spawn_sub_agent', 'delegate_task', 'extract_web_page_data'].includes(step.toolName)) return subagentSummaryPreview(step.result);
  const page = fileReadDisplay(step)?.result;
  if (!page) {
    // Preserve structured, already-bounded source evidence. Turning these into
    // a clipped JSON string loses applied line coordinates and grouped matches.
    const result = step.result;
    // Web payloads are bounded by the tool/provider; retain structure instead
    // of slicing serialized JSON into an invalid fragment for the UI.
    if (/(web[_-]?search|search[_-]?web|get[_-]?single[_-]?web[_-]?page|fetch[_-]?(?:web[_-]?)?page)/i.test(step.toolName ?? '')) return result;
    if (result && typeof result === 'object' &&
        (Array.isArray(result.edit_previews) || Array.isArray(result.matches))) return result;
    return preview(result);
  }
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
