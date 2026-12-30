'use strict';

// Shared system-message merge used by both the inference wire path and the
// standalone prompt measurer. Strict Jinja templates accept only one leading
// system turn, so every prompt sent to /apply-template (or the model) must go
// through this first. Kept in CommonJS so both src/main/*.js and
// src/lib/*.mjs can consume it without duplicating the logic.
//
// Only the leading contiguous system turn is merged and kept at the front.
// Runtime system notices that appear later (tool guidance, plan milestones,
// transient session notes) stay in chronological order and are delivered as
// user-role context notes. Hoisting them into message 0 used to rewrite the
// very first token block on every turn and destroyed provider/local prefix
// cache reuse.
const DYNAMIC_TAIL = Symbol.for('continuum.dynamicTail');

function markDynamicTail(message, value = true) {
  if (!message || typeof message !== 'object' || !value) return message;
  Object.defineProperty(message, DYNAMIC_TAIL, {
    value: true,
    enumerable: false,
    configurable: true,
  });
  return message;
}

function isDynamicTailMessage(message) {
  return Boolean(
    message?.[DYNAMIC_TAIL] ||
    message?.sessionNotes ||
    message?.temporalContext ||
    message?.workspacePlan ||
    message?.workspacePlanState ||
    message?.workspaceExecutionEnvironment ||
    message?.transientGuidance
  );
}

function mergeSystemMessages(messages) {
  if (!Array.isArray(messages)) return messages;
  let index = 0;
  const leading = [];
  while (index < messages.length && messages[index]?.role === 'system' && !isDynamicTailMessage(messages[index])) {
    leading.push(messages[index]);
    index++;
  }
  const merged = [];
  if (leading.length) {
    const content = leading.some(message => Array.isArray(message.content))
      ? leading.flatMap((message, index) => [...(index ? [{ type: 'text', text: '\n\n' }] : []),
          ...(Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content ?? '' }])])
      : leading.map(message => message.content ?? '').join('\n\n');
    merged.push({ role: 'system', content });
  }
  for (; index < messages.length; index++) {
    const message = messages[index];
    if (message?.role === 'system') {
      const note = markDynamicTail({ role: 'user', content: message.content ?? '' }, isDynamicTailMessage(message));
      merged.push(note);
    } else {
      merged.push(message);
    }
  }
  return merged;
}

// Just-in-time guardrail reminders for Casual Chat. The static session prompt
// carries only the safety core; these details are pushed as a system notice
// on the first relevant tool call of a turn (see runMemoryChat), so chats
// that never touch those tools never pay for them. Each string is
// self-contained: it is read without its original section around it.
const CASUAL_FILE_OPS_REMINDER = [
  'Terminal and file guardrails: use edit_project_files with an edits array for small replacements anchored on unique source context and write_project_file for new files.',
  'Restrict test-data deletions to this run\u2019s document ids; preview and confirm any other bulk delete first.',
  'Contained commands run sandboxed; system-affecting or outside-workspace actions need approval.',
].join(' ');

const CASUAL_SUBAGENT_PATTERN_REMINDER = 'Sub-agent call shape: {"tool": "spawn_sub_agent", "arguments": {"task": "<single purpose>", "investigate": true, "expected_output": "<short summary format>"}} — exactly one of url, target_file, or investigate:true.';

// Tool names whose first use in a turn triggers the file-ops reminder.
const FILE_OPS_TOOL_NAMES = new Set(['execute_command', 'run_tests', 'edit_project_files', 'str_replace_editor', 'write_project_file', 'write_file', 'edit_file', 'delete_file']);

// A chat's clock belongs to its first retained user turn, never to a tool result.
function localTimeIndex(messages) {
  const first = messages.findIndex(message => message.role === 'user');
  return first < 0 ? messages.length : first + 1;
}

// Muse also renders its own calendar date ahead of the tool schemas. Use
// the trusted anchor, never a date parsed from arbitrary user messages.
function applyLocalTemplateDate(payload, model, temporal) {
  if (model?.architecture !== 'museglimmer' && !/\bcurrent_date\b/.test(model?.chatTemplate ?? '')) return;
  const date = temporal?.content?.match?.(/^\[TEMPORAL CONTEXT\]\nToday's Date: [^\n]*\((\d{4}-\d{2}-\d{2})\)/)?.[1];
  if (date) payload.chat_template_kwargs = { ...payload.chat_template_kwargs, current_date: date };
}

const PLAN_RECONCILIATION = '[Plan reconciliation] Before your final answer, reconcile this task’s plan with the results already obtained. Use update_plan to batch supported status changes; retain genuinely unfinished steps or record blockers honestly. Do not execute or repeat task work, add scope, or mark unsupported completion. Only plan tools are available for this single checkpoint (at most two tool rounds, including a get if needed). Then give the final answer even if steps remain unfinished.';

module.exports = {
  PLAN_RECONCILIATION,
  applyLocalTemplateDate,
  localTimeIndex,
  mergeSystemMessages,
  DYNAMIC_TAIL,
  markDynamicTail,
  isDynamicTailMessage,
  CASUAL_FILE_OPS_REMINDER,
  CASUAL_SUBAGENT_PATTERN_REMINDER,
  FILE_OPS_TOOL_NAMES,
};
