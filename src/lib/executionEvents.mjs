// Shared execution-event model for Casual Chat and Workspace renderers.
//
// Both renderers read the same runtime data: assistant `executionSteps`
// persisted on each message variant. No orchestration is duplicated here;
// this module only classifies and summarizes recorded steps so the two
// renderers stay consistent while presenting differently.
//
// Recorded step shape (see src/main/executionSteps.js + memoryChat.mjs):
//   { id, type: 'thought'|'tool_call', toolName, serverName, status,
//     args (object|null), result (any), error (string),
//     streamingArguments, durationMs? (thoughts only) }
//
// Known gaps (NOT fabricated by this module):
// - Tool steps carry no timestamps/duration. `durationMs` is shown only when
//   present; otherwise it is omitted, never synthesized.
// - No stored diff. Edit diffs below are derived from the recorded
//   `args.old_str` / `args.new_str` and always labelled as the *requested*
//   edit, with applied/confirmed wording gated on successful completion.
// - No separate exit-status / test-summary fields. Exit codes are read from
//   the recorded `result.exitCode`; test counts are best-effort parses of the
//   recorded stdout/stderr and labelled as parsed output.
// - No distinct `cancelled` status in stored steps (normalizeExecutionSteps
//   maps it to `error`); cancellation is inferred from error text and
//   labelled as such. Permission denials are inferred from the same error
//   text (`Execution blocked…`, `approval denied`, …).

import { isIntentionalCommandStop } from './backgroundCommandLifecycle.mjs';

export const RUNNING_STATUSES = Object.freeze(['preparing', 'pending', 'running']);

const CANCELLED_RE = /(?:tool execution cancelled|execution interrupted|question cancelled|aborted|interrupt)/i;
const BLOCKED_RE = /(?:execution blocked|approval denied|permission denied|requires a project|read only mode|ask for approval|full access)/i;

export function isRunningStatus(status) {
  return RUNNING_STATUSES.includes(status);
}

export function errorText(step) {
  if (!step || typeof step !== 'object') return '';
  const direct = typeof step.error === 'string' ? step.error : '';
  const nested =
    step.result && typeof step.result === 'object' && !Array.isArray(step.result)
      ? typeof step.result.error === 'string'
        ? step.result.error
        : ''
      : '';
  return direct || nested;
}

// Displayed failures show a classified one-liner (step.error); the recorded
// result usually carries the actual error underneath. Extract it so failure
// cards can show (and copy) substance instead of only the summary. Returns ''
// when the result adds nothing beyond the banner text.
const FAILURE_DETAIL_LIMIT = 4000;

function capDetail(text) {
  const trimmed = text.trim();
  return trimmed.length > FAILURE_DETAIL_LIMIT
    ? `${trimmed.slice(0, FAILURE_DETAIL_LIMIT)}\n… [error truncated for display]`
    : trimmed;
}

export function failureDetail(step) {
  if (!step || typeof step !== 'object') return '';
  const banner = errorText(step).trim();
  const resultFacts = step.result;
  if (resultFacts?.stage) {
    const facts = [resultFacts.error || resultFacts.message || resultFacts.reason, `Stage: ${resultFacts.stage}; execution started: ${resultFacts.executionStarted === null ? 'unknown' : resultFacts.executionStarted}`,
      ...(resultFacts.causes || []).map(cause => `${cause.type || 'Cause'}: ${cause.message || ''}`), resultFacts.suggested_action, resultFacts.stderr].filter(Boolean).join('\n');
    return capDetail(facts);
  }
  const outcome = commandOutcome(step);
  if (outcome) {
    // stdout already has its own Output section with a copy button; only
    // stderr adds information here. An exit-code-only outcome carries no
    // more than the banner already says.
    const stream = typeof outcome.stderr === 'string' ? outcome.stderr : '';
    if (stream.trim() && stream.trim() !== banner) return capDetail(stream);
    return '';
  }
  const result = step.result;
  if (typeof result === 'string') {
    return result.trim() && result.trim() !== banner ? capDetail(result) : '';
  }
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    // `output` last: command stdout already has its own section, and for
    // failed git/file ops it is the substance (e.g. "fatal: ...").
    for (const key of ['error', 'message', 'details', 'output']) {
      const value = result[key];
      if (typeof value === 'string' && value.trim() && value.trim() !== banner) return capDetail(value);
    }
  }
  return '';
}

export function isCancelledStep(step) {
  if (!step || step.type !== 'tool_call') return false;
  if (step.status === 'cancelled') return true;
  if (step.result?.stage) return step.result.status === 'cancelled';
  return CANCELLED_RE.test(errorText(step));
}

export function isBlockedStep(step) {
  if (!step || step.type !== 'tool_call') return false;
  if (step.result?.stage) return step.result.status === 'permission_denied';
  if (step?.error?.code === 'APPROVAL_DENIED' || step?.error?.code === 'PERMISSION_DENIED') return true;
  // Successful tool output is data: memory/file searches can quote old
  // permission errors without the current operation being blocked. Legacy
  // string failures are relevant only when execution actually failed.
  const text = `${errorText(step)} ${step.status === 'error' && typeof step.result === 'string' ? step.result : ''}`;
  return BLOCKED_RE.test(text);
}

export function isFailedStep(step) {
  if (!step || step.type !== 'tool_call') return false;
  if (isIntentionalCommandStop(step.result)) return false;
  if (isCancelledStep(step) || isBlockedStep(step)) return true;
  if (step.status === 'error') return true;
  const result = step.result;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    if (result.isError === true || result.success === false) return true;
    if (typeof result.error === 'string' && result.error.trim()) return true;
  }
  return false;
}

// Canonical presentation status. Never invents timing or outcome data.
export function classifyStep(step) {
  if (!step || typeof step !== 'object') return { key: 'unknown', label: 'Unknown', tone: 'muted' };
  if (step.type === 'thought') return { key: 'thought', label: 'Thought', tone: 'muted' };
  if (step.status === 'deferred') return { key: 'deferred', label: 'Deferred · not executed', tone: 'muted' };
  if (step.status === 'rejected') return { key: 'rejected', label: 'Rejected · not executed', tone: 'muted' };
  if (isIntentionalCommandStop(step.result))
    return { key: 'cancelled', label: 'Stopped', tone: 'cancelled' };
  if (isRunningStatus(step.status)) {
    return {
      key: 'running',
      label: step.status === 'preparing' ? 'Preparing' : 'Running',
      tone: 'running',
    };
  }
  if (['PERMISSION_REVOKED', 'NETWORK_AUTHORIZATION_REVOKED', 'NETWORK_POLICY_REVOKED'].includes(step.result?.code)) return { key: 'blocked', label: 'Authority revoked', tone: 'blocked' };
  if (step.status === 'cancelled' || isCancelledStep(step))
    return { key: 'cancelled', label: 'Cancelled', tone: 'cancelled' };
  if (isBlockedStep(step)) return { key: 'blocked', label: 'Needs approval', tone: 'blocked' };
  if (step.result?.executionStatus === 'completed' && step.result?.verificationState === 'failed') return { key: 'failed', label: 'Tests failed', tone: 'failed' };
  if (step.result?.executionStatus === 'completed' && step.result?.verificationState === 'inconclusive') return { key: 'inconclusive', label: 'Verification inconclusive', tone: 'muted' };
  if (isFailedStep(step)) return { key: 'failed', label: 'Failed', tone: 'failed' };
  return { key: 'success', label: 'Done', tone: 'success' };
}

function truncate(text, limit = 160) {
  if (typeof text !== 'string') return '';
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > limit ? `${single.slice(0, limit)}…` : single;
}

function argPaths(args) {
  if (!args || typeof args !== 'object') return [];
  const candidates = [
    args.relative_path,
    args.path,
    args.file_path,
    args.filePath,
    args.cwd,
    args.source_path,
    args.destination_path,
  ];
  const files = Array.isArray(args.target_files)
    ? args.target_files.filter((file) => typeof file === 'string')
    : [];
  const editFiles = Array.isArray(args.edits)
    ? args.edits.map((edit) => edit?.relative_path).filter((file) => typeof file === 'string' && file)
    : [];
  return [...candidates.filter((value) => typeof value === 'string' && value), ...files, ...editFiles].slice(0, 4);
}

// Display labels never replace the recorded identifiers used for dispatch.
// Each native tool gets a distinct human-readable UI label so names like
// search_project_content and web_search are never rendered identically.
export const NATIVE_TOOL_LABELS = Object.freeze({
  // Files & workspace
  execute_code: 'Code execution',
  read_project_file: 'Read file',
  write_project_file: 'Write file',
  str_replace_editor: 'Replace text',
  edit_project_files: 'Edit files',
  apply_patch: 'Apply patch',
  move_project_file: 'Move file',
  delete_project_file: 'Delete file',
  list_directory: 'List directory',
  list_directory_with_size: 'List directory sizes',
  // Search & history
  search_project_content: 'Search project',
  web_search: 'Web search',
  search_memory: 'Search memory',
  get_recent_chat_history: 'Chat history',
  // Commands
  execute_command: 'Shell',
  run_tests: 'Run test',
  git_read: 'Inspect Git',
  git_index: 'Update staging',
  git_checkout: 'Change branch',
  code_intelligence: 'Inspect code',
  read_file_checkpoints: 'Read recovery history',
  read_scheduled_tasks: 'Read schedules',
  manage_scheduled_tasks: 'Manage schedule',
  manage_skill: 'Manage skill',
  read_history: 'Read history',
  mcp_tools: 'Find external tools',
  read_web_page: 'Read web page',
  get_command_status: 'Command status',
  stop_background_command: 'Stop command',
  // LSP
  lsp_definition: 'Find definition',
  lsp_references: 'Find references',
  lsp_document_symbols: 'Document symbols',
  lsp_workspace_symbols: 'Find symbols',
  lsp_hover: 'Type info',
  lsp_diagnostics: 'Check diagnostics',
  // Planning, memory, interaction
  update_plan: 'Update plan',
  get_project_plans: 'Read plans',
  save_memory: 'Save memory',
  ask_user: 'Ask user',
  // Git
  git_status: 'Git status',
  git_diff: 'Git diff',
  git_log: 'Git log',
  git_show: 'Show commit',
  git_branch: 'Git branches',
  git_blame: 'Git blame',
  git_stage: 'Stage files',
  git_unstage: 'Unstage files',
  git_commit: 'Git commit',
  git_stash: 'Git stash',
  git_sync: 'Sync remote',
  git_create_branch: 'Create branch',
  git_switch: 'Switch branch',
  // Web & sub-agents
  get_single_web_page_content: 'Fetch web page',
  spawn_sub_agent: 'Spawn sub-agent',
  delegate_task: 'Delegate task',
  extract_web_page_data: 'Extract page data',
  // Media, skills, MCP
  generate_image: 'Generate image',
  generate_video: 'Generate video',
  take_screenshot: 'Take screenshot',
  propose_skill: 'Propose skill',
  use_skill: 'Use skill',
  edit_skill: 'Edit skill',
  delete_skill: 'Delete skill',
  manage_mcp_servers: 'Manage MCP',
  approve_mcp_mutation: 'Approve mutation',
  manage_native_tools: 'Manage tools',
});

// Display labels never replace the recorded identifiers used for dispatch.
export function toolDisplayName(step) {
  const name = step?.toolName || 'Tool';
  if (name === 'manage_mcp_servers') {
    return ({ search: 'Search MCP tools', inspect: 'Inspect MCP server',
      activate: 'Activate MCP tools', enable: 'Enable MCP server',
      disable: 'Disable MCP server', restart: 'Restart MCP server' })[step?.args?.action] || 'Manage MCP servers';
  }
  if (NATIVE_TOOL_LABELS[name]) return NATIVE_TOOL_LABELS[name];
  if (step?.serverName && !['native', 'memory'].includes(step.serverName)) {
    const readable = name.replace(/_/g, ' ');
    const label = readable.charAt(0).toUpperCase() + readable.slice(1);
    return readable.toLowerCase() === step.serverName.toLowerCase() ? label : `${label} (${step.serverName})`;
  }
  return name;
}

// Short human summary derived ONLY from recorded args/result.
export function summarizeStep(step) {
  if (!step || step.type === 'thought') {
    return { title: 'Thought', summary: truncate(step?.content ?? '', 140), paths: [] };
  }
  const toolName = step.toolName || 'Tool';
  const args = step.args && typeof step.args === 'object' ? step.args : null;
  const paths = argPaths(args);
  let summary = '';
  if (args) {
    if (typeof args.command === 'string') summary = truncate(args.command, 120);
    else if (typeof args.query === 'string') summary = truncate(`"${args.query}"`, 120);
    else if (typeof args.question === 'string') summary = truncate(args.question, 140);
    else if (typeof args.task_description === 'string') summary = truncate(args.task_description, 140);
    else if (typeof args.prompt === 'string') summary = truncate(args.prompt, 120);
    else if (typeof args.name === 'string' && toolName === 'propose_skill')
      summary = truncate(args.name, 80);
    else if (typeof args.name === 'string' && toolName === 'use_skill') summary = truncate(args.name, 80);
    else if (typeof args.url === 'string') summary = truncate(args.url, 120);
    else if (paths.length) summary = truncate(paths.join(', '), 120);
    else if (toolName.startsWith('git_') && typeof args.message === 'string' && args.message.trim())
      summary = truncate(`"${args.message.trim()}"`, 120);
    else if (toolName === 'git_sync')
      summary = truncate(
        [args.action, args.remote, args.branch].filter((value) => typeof value === 'string' && value).join(' ') || JSON.stringify(args),
        120,
      );
    else if (toolName === 'git_log' && typeof args.limit === 'number') summary = `last ${args.limit}`;
    else if (toolName.startsWith('git_')) summary = Object.keys(args).length ? truncate(JSON.stringify(args), 120) : '';
    else if (toolName === 'update_plan') {
      const action = typeof args.action === 'string' ? args.action : 'update';
      const count = Array.isArray(args.steps) ? args.steps.length : 0;
      summary = truncate(count ? `${action} · ${count} step${count === 1 ? '' : 's'}` : action, 120);
    }
    else if (toolName === 'get_project_plans') {
      const action = typeof args.action === 'string' ? args.action : 'list';
      const target = typeof args.plan_id === 'string' ? args.plan_id
        : typeof args.session_id === 'string' ? args.session_id : '';
      summary = truncate(target ? `${action} · ${target}` : action, 120);
    }
    else summary = truncate(JSON.stringify(args), 120);
  } else if (typeof step.streamingArguments === 'string' && step.streamingArguments) {
    summary = truncate(step.streamingArguments, 120);
  }
  if (!summary) {
    const err = errorText(step);
    if (err) summary = truncate(err, 140);
    else if (typeof step.result === 'string') summary = truncate(step.result, 140);
  }
  return { title: toolName, summary, paths };
}

export function commandOutcome(step) {
  const result = step?.result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const out = {};
  if (typeof result.exitCode === 'number') out.exitCode = result.exitCode;
  if (typeof result.stdout === 'string') out.stdout = result.stdout;
  if (typeof result.stderr === 'string') out.stderr = result.stderr;
  if (result.modelOutputRedacted === true) out.modelOutputRedacted = true;
  return Object.keys(out).length ? out : null;
}

// Best-effort test summary parsed from recorded command output. Returns null
// when nothing recognizable is present; callers must label it as parsed.
export function parseTestSummary(text) {
  if (typeof text !== 'string' || !text) return null;
  const passed = /(\d+)\s+passed\b/i.exec(text);
  const failed = /(\d+)\s+failed\b/i.exec(text);
  const tests = /(\d+)\s+tests?\b/i.exec(text);
  if (!passed && !failed && !tests) {
    if (/^(ok|pass)\b/im.test(text) && /fail/i.test(text)) return { note: 'Mixed pass/fail output', passed: null, failed: null };
    return null;
  }
  return {
    passed: passed ? Number(passed[1]) : null,
    failed: failed ? Number(failed[1]) : null,
    total: tests ? Number(tests[1]) : null,
  };
}

// Requested-edit diff derived from recorded str_replace args. The caller
// decides the applied/confirmed wording from the step status.
export function requestedEditDiff(args, maxLines = 60) {
  if (!args || typeof args !== 'object') return null;
  const { old_str: oldStr, new_str: newStr } = args;
  if (typeof oldStr !== 'string' || typeof newStr !== 'string') return null;
  const oldLines = oldStr.split('\n').slice(0, maxLines);
  const newLines = newStr.split('\n').slice(0, maxLines);
  return {
    path: typeof args.relative_path === 'string' ? args.relative_path : null,
    oldLines,
    newLines,
    truncated: oldStr.split('\n').length > maxLines || newStr.split('\n').length > maxLines,
  };
}

export function fileEditStats(step) {
  const args = step?.args;
  if (!args || typeof args !== 'object') return null;
  if (typeof args.content === 'string') {
    const lines = args.content.split('\n').length;
    return { kind: 'write', lines, chars: args.content.length };
  }
  const diff = requestedEditDiff(args, 100000);
  if (diff) return { kind: 'edit', removed: diff.oldLines.length, added: diff.newLines.length };
  return null;
}

export function activeStepsOf(message) {
  if (!message || message.role !== 'assistant') return [];
  const index = message.active_variant_index ?? 0;
  const variant = Array.isArray(message.variants) ? message.variants[index] : null;
  const source = variant && typeof variant === 'object' ? variant : message;
  const steps = source.executionSteps;
  return Array.isArray(steps) ? steps : [];
}

// Flatten persisted messages into one chronological event list. Ordering and
// identifiers are preserved; nothing is synthesized.
export function buildExecutionTimeline(messages) {
  const events = [];
  for (const message of messages ?? []) {
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'user') {
      events.push({ key: `user:${message.id}`, kind: 'user', messageId: message.id, message });
      continue;
    }
    if (message.role !== 'assistant') continue;
    const steps = activeStepsOf(message);
    for (const step of steps) {
      if (!step || typeof step !== 'object') continue;
      if (step.type === 'thought') {
        events.push({ key: `thought:${message.id}:${step.id}`, kind: 'thought', messageId: message.id, step });
        continue;
      }
      if (step.type !== 'tool_call') continue;
      let kind = 'tool';
      if (step.toolName === 'ask_user') kind = 'question';
      else if (step.toolName === 'propose_skill') kind = 'skill';
      else if (['delegate_task', 'spawn_sub_agent', 'extract_web_page_data'].includes(step.toolName))
        kind = 'subagent';
      events.push({ key: `tool:${message.id}:${step.id}`, kind, messageId: message.id, stepId: step.id, step });
    }
    events.push({ key: `assistant:${message.id}`, kind: 'assistant', messageId: message.id, message });
  }
  return events;
}

export function pendingSkillProposals(messages, isResolved = () => false) {
  const pending = [];
  for (const message of messages ?? []) {
    for (const step of activeStepsOf(message)) {
      if (step?.type === 'tool_call' && step.toolName === 'propose_skill' && step.status === 'complete') {
        if (!isResolved(step.id)) pending.push({ messageId: message.id, step });
      }
    }
  }
  return pending;
}

function shortenOutcome(text, limit) {
  const single = String(text ?? '').replace(/\s+/g, ' ').trim();
  return single.length > limit ? `${single.slice(0, limit)}…` : single;
}

// Structured per-turn interactions: the agent's questions and skill proposals,
// each with the recorded detail the compact label omits. Derived ONLY from
// recorded steps plus already-stored resolutions, in chronological step order.
// A live/pending request, an undecided proposal, or a dead non-terminal step
// produces no entry: a resolved interaction must exist before it is reported.
export function getTurnInteractions(steps, { pendingQuestions = {}, getSkillDecision = () => '' } = {}) {
  const interactions = [];
  for (const step of steps ?? []) {
    if (!step || step.type !== 'tool_call') continue;
    if (step.toolName === 'ask_user') {
      if (pendingQuestions?.[step.id]) continue;
      const question = typeof step.args?.question === 'string' && step.args.question.trim()
        ? step.args.question.trim() : 'Agent asked a question';
      if (step.status === 'complete') {
        const result = typeof step.result === 'string' ? step.result.trim() : '';
        const options = Array.isArray(step.args?.options) ? step.args.options : [];
        const detail = result && options.includes(result) ? result : 'Custom response';
        interactions.push({
          key: `question:${step.id}`,
          kind: 'question',
          status: 'answered',
          question,
          answer: result || 'Custom response',
          options,
          label: `Question answered · ${shortenOutcome(detail, 80)}`,
        });
      } else if (step.status === 'error') {
        interactions.push({
          key: `question:${step.id}`,
          kind: 'question',
          status: 'cancelled',
          question,
          answer: '',
          options: Array.isArray(step.args?.options) ? step.args.options : [],
          label: 'Question cancelled',
        });
      }
      continue;
    }
    // MCP setup is recorded as management actions, not an inferred user
    // approval. Discovery, tool activation and ordinary MCP calls stay out.
    if (step.toolName === 'manage_mcp_servers' && ['enable', 'disable', 'restart'].includes(step.args?.action)) {
      if (step.status !== 'complete' && step.status !== 'error') continue;
      const names = Array.isArray(step.args?.server_names) ? step.args.server_names.join(', ') : 'MCP server';
      let result = step.result;
      if (typeof result === 'string') {
        try { result = JSON.parse(result); } catch { result = null; }
      }
      const success = step.status === 'complete' && result?.success !== false && !result?.error && !result?.servers?.some(item => item.success === false);
      const action = {enable:'Enabled',disable:'Disabled',restart:'Restarted'}[step.args.action];
      interactions.push({key:`mcp:${step.id}`,kind:'mcp',status:success ? 'approved' : 'failed',name:names,
        label: `${success ? action : 'Setup failed'} · ${names}`, description: ''});
      continue;
    }
    if (step.toolName === 'propose_skill') {
      let decision = '';
      try {
        decision = getSkillDecision(step.id) || '';
      } catch {
        decision = '';
      }
      const rawName = step.args && typeof step.args === 'object' && typeof step.args.name === 'string'
        ? step.args.name.trim()
        : '';
      const name = shortenOutcome(rawName || 'Unnamed', 60);
      const description = step.args && typeof step.args === 'object' && typeof step.args.description === 'string'
        ? step.args.description.trim() : '';
      if (decision === 'registered') {
        interactions.push({
          key: `skill:${step.id}`,
          kind: 'skill',
          status: 'approved',
          name,
          description,
          label: `Skill registration approved · ${name}`,
        });
      } else if (decision === 'declined') {
        interactions.push({
          key: `skill:${step.id}`,
          kind: 'skill',
          status: 'declined',
          name,
          description,
          label: `Skill registration declined · ${name}`,
        });
      }
      continue;
    }
  }
  return interactions;
}

// Compact per-turn outcome labels for resolved agent interactions. Kept as the
// label projection of getTurnInteractions so both views always agree.
export function getTurnOutcomes(steps, options = {}) {
  return getTurnInteractions(steps, options).map(({ key, kind, status, label }) => ({
    key, kind, status, label,
  }));
}

// ---------------------------------------------------------------------------
// Workspace stage grouping + tool-specific presentation helpers.
//
// All helpers below derive ONLY from recorded steps. They never invent
// timestamps, durations, counts, or outcomes: every number comes from the
// steps themselves (args, result, status, durationMs) and every label names
// the recorded tool or its arguments.
// ---------------------------------------------------------------------------

const COMMAND_TOOLS = new Set(['execute_command', 'run_tests']);
const READ_TOOLS = new Set(['read_project_file', 'read_web_page', 'code_intelligence', 'read_file_checkpoints', 'read_scheduled_tasks', 'get_single_web_page_content']);
const GIT_TOOLS = new Set(['git_read', 'git_status', 'git_diff', 'git_log', 'git_show', 'git_branch', 'git_blame']);
const GIT_WRITE_TOOLS = new Set(['git_index', 'git_checkout', 'git_stage', 'git_unstage', 'git_stash', 'git_sync', 'git_commit', 'git_create_branch', 'git_switch']);
const SEARCH_TOOLS = new Set(['read_history', 'search_project_content', 'get_recent_chat_history', 'search_memory', 'web_search']);
const EDIT_TOOLS = new Set(['str_replace_editor', 'edit_project_files', 'apply_patch']);
const MOVE_TOOLS = new Set(['move_project_file']);
const DELETE_TOOLS = new Set(['delete_project_file']);
const SAVE_TOOLS = new Set(['save_memory']);
const MCP_TOOLS = new Set(['mcp_tools', 'manage_mcp_servers', 'approve_mcp_mutation']);
const WRITE_TOOLS = new Set(['write_project_file']);
const LIST_TOOLS = new Set(['list_directory', 'list_directory_with_size']);
const SUBAGENT_TOOLS = new Set(['delegate_task', 'spawn_sub_agent', 'extract_web_page_data']);
const MEDIA_TOOLS = new Set(['generate_image', 'generate_video', 'take_screenshot']);
const SKILL_TOOLS = new Set(['manage_skill', 'propose_skill', 'use_skill', 'edit_skill', 'delete_skill']);
const PLAN_TOOLS = new Set(['update_plan', 'get_project_plans']);

// Presentation category derived from the recorded tool name only.
export function toolKind(step) {
  const name = step?.toolName;
  if (typeof name !== 'string') return 'other';
  if (name === 'ask_user') return 'question';
  if (SKILL_TOOLS.has(name)) return 'skill';
  if (PLAN_TOOLS.has(name)) return 'plan';
  if (COMMAND_TOOLS.has(name)) return 'command';
  if (READ_TOOLS.has(name)) return 'read';
  if (GIT_TOOLS.has(name) || GIT_WRITE_TOOLS.has(name)) return 'git';
  if (SEARCH_TOOLS.has(name)) return 'search';
  if (EDIT_TOOLS.has(name)) return 'edit';
  if (MOVE_TOOLS.has(name)) return 'move';
  if (DELETE_TOOLS.has(name)) return 'delete';
  if (SAVE_TOOLS.has(name)) return 'save';
  if (MCP_TOOLS.has(name)) return 'mcp';
  if (WRITE_TOOLS.has(name)) return 'write';
  if (LIST_TOOLS.has(name)) return 'list';
  if (SUBAGENT_TOOLS.has(name)) return 'subagent';
  if (MEDIA_TOOLS.has(name)) return 'media';
  return 'other';
}

// Short human verb for the row. Native tools use their distinct label from
// NATIVE_TOOL_LABELS (via toolDisplayName) so rows like Read/Edit/Run/Search
// never collide across different tools; the exact recorded tool name stays
// available via the `title` tooltip and `data-tool` attribute on the card.
export function toolVerb(step) {
  const verbName = step?.toolName;
  if (typeof verbName === 'string' && NATIVE_TOOL_LABELS[verbName]) return NATIVE_TOOL_LABELS[verbName];
  switch (toolKind(step)) {
    case 'command': return 'Run';
    case 'read': return 'Read';
    case 'git': {
      const operation = typeof step?.toolName === 'string'
        ? step.toolName.replace(/^git_/, '').replace(/_/g, ' ')
        : '';
      return operation ? `Git ${operation}` : 'Git';
    }
    case 'search': return 'Search';
    case 'edit': return 'Edit';
    case 'move': return 'Move';
    case 'delete': return 'Delete';
    case 'save': return 'Save';
    case 'mcp': return toolDisplayName(step);
    case 'write': return 'Write';
    case 'list': return 'List';
    case 'subagent': return 'Subagent';
    case 'media': return step?.toolName === 'take_screenshot' ? 'Screenshot' : 'Image';
    case 'question': return 'Question';
    case 'skill': return 'Skill';
    case 'plan': return 'Plan';
    default: return toolDisplayName(step);
  }
}

// Split one message's chronological steps into stages at thought boundaries.
// A thought step opens a new stage; following tool steps belong to it until
// the next thought. Leading tools before any thought form a stage with
// thought: null. Order is preserved; nothing is reordered or merged across
// messages.
export function splitStages(steps) {
  const stages = [];
  let current = null;
  const ensure = () => {
    if (!current) {
      current = { key: `stage:${stages.length}`, thought: null, events: [] };
      stages.push(current);
    }
    return current;
  };
  for (const step of steps ?? []) {
    if (!step || typeof step !== 'object') continue;
    if (step.type === 'thought') {
      current = { key: `stage:${stages.length}:${step.id ?? stages.length}`, thought: step, events: [] };
      stages.push(current);
      continue;
    }
    if (step.type === 'model_switch') {
      stages.push({ key: step.id, modelSwitch: step, thought: null, events: [] });
      current = null;
      continue;
    }
    if (step.type === 'text') {
      stages.push({ key: `text:${step.id ?? stages.length}`, text: step, thought: null, events: [] });
      current = null;
      continue;
    }
    if (step.type !== 'tool_call') continue;
    ensure().events.push(step);
  }
  return stages.filter((stage) => stage.modelSwitch || stage.text || stage.thought || stage.events.length > 0);
}

function distinctStagePaths(events) {
  const seen = [];
  for (const step of events) {
    for (const path of summarizeStep(step).paths) {
      if (!seen.includes(path)) seen.push(path);
    }
  }
  return seen;
}

// Compact stage summary grounded in the stage's own events. Counts record
// what happened; elapsed time is shown only from the thought's recorded
// durationMs (tool steps carry no durations).
export function summarizeStage(stage) {
  const events = stage?.events ?? [];
  const byKind = { command: 0, read: 0, search: 0, edit: 0, move: 0, delete: 0, save: 0, mcp: 0, write: 0, list: 0, subagent: 0, media: 0, git: 0, plan: 0, other: 0 };
  let done = 0;
  let failed = 0;
  let blocked = 0;
  let running = 0;
  let cancelled = 0, deferred = 0, rejected = 0;
  for (const step of events) {
    const kind = toolKind(step);
    if (Object.hasOwn(byKind, kind)) byKind[kind] += 1;
    else byKind.other += 1;
    const key = classifyStep(step).key;
    if (key === 'success') done += 1;
    else if (key === 'failed') failed += 1;
    else if (key === 'blocked') blocked += 1;
    else if (key === 'running') running += 1;
    else if (key === 'cancelled') cancelled += 1;
    else if (key === 'deferred') deferred += 1;
    else if (key === 'rejected') rejected += 1;
    else done += 1;
  }
  const files = distinctStagePaths(events);
  const searches = byKind.search;
  const reads = byKind.read + byKind.list;
  const ops = events.length;
  const onlyReads = ops > 0 && byKind.git === 0 && byKind.command === 0 && byKind.edit === 0 && byKind.move === 0 && byKind.delete === 0 && byKind.save === 0 && byKind.mcp === 0 && byKind.write === 0 && byKind.other === 0 && byKind.subagent === 0 && byKind.media === 0 && byKind.plan === 0;
  let title;
  if (ops === 0) {
    title = 'Thought';
  } else if (byKind.git === ops) {
    title = ops === 1 ? toolVerb(events[0]) : `${ops} git operations`;
  } else if (byKind.plan === ops) {
    const updates = events.filter((event) => event.toolName === 'update_plan').length;
    if (updates === 0) title = ops === 1 ? 'Read plan' : `Read ${ops} project plans`;
    else if (updates === ops) title = ops === 1 ? 'Updated plan' : `Updated plan ${ops} times`;
    else title = `${ops} plan operations`;
  } else if (onlyReads) {
    const parts = [];
    if (files.length) parts.push(`${files.length} file${files.length === 1 ? '' : 's'}`);
    if (searches) parts.push(`${searches} search${searches === 1 ? '' : 'es'}`);
    title = parts.length ? `Explored ${parts.join(', ')}` : `Looked up ${ops} operation${ops === 1 ? '' : 's'}`;
  } else if (byKind.command === ops) {
    title = `Ran ${ops} command${ops === 1 ? '' : 's'}`;
  } else if (byKind.edit > 0 && byKind.command === 0 && byKind.write === 0) {
    title = `Edited ${files.length || byKind.edit} file${(files.length || byKind.edit) === 1 ? '' : 's'}`;
  } else if (byKind.move > 0 && byKind.command === 0 && byKind.edit === 0 && byKind.write === 0) {
    title = `Moved ${files.length || byKind.move} file${(files.length || byKind.move) === 1 ? '' : 's'}`;
  } else if (byKind.delete > 0 && byKind.command === 0 && byKind.edit === 0 && byKind.write === 0 && byKind.move === 0) {
    title = `Deleted ${files.length || byKind.delete} file${(files.length || byKind.delete) === 1 ? '' : 's'}`;
  } else if (byKind.write > 0 && byKind.command === 0 && byKind.edit === 0) {
    title = `Wrote ${byKind.write} file${byKind.write === 1 ? '' : 's'}`;
  } else {
    title = `${ops} operation${ops === 1 ? '' : 's'}`;
  }
  if (deferred || rejected) title = `${ops} requested operations`;
  const status = [];
  const readBatches = new Map();
  for (const step of events) if (step.readBatch) {
    const { id, index } = step.readBatch;
    const key = `${id}:${index}`;
    const batch = readBatches.get(key) ?? { index, done: 0 };
    if (classifyStep(step).key === 'success') batch.done++;
    readBatches.set(key, batch);
  }
  for (const batch of readBatches.values()) status.push(`${batch.done} completed in batch ${batch.index}`);
  if (deferred) status.push(`${deferred} deferred`);
  if (rejected) status.push(`${rejected} rejected`);
  if (running) status.push(`${running} running`);
  if (failed) status.push(`${failed} failed`);
  if (blocked) status.push('needs approval');
  if (cancelled) status.push(`${cancelled} cancelled`);
  const elapsedMs = typeof stage?.thought?.durationMs === 'number' ? stage.thought.durationMs : null;
  return {
    title,
    ops,
    done,
    failed,
    blocked,
    running,
    cancelled,
    files,
    status,
    elapsedMs,
    counts: byKind,
  };
}

// Line count of a recorded string result (labelled as lines, never matches).
export function resultLineCount(result) {
  if (typeof result === 'string') return result ? result.split('\n').length : 0;
  if (Array.isArray(result)) return result.length;
  return null;
}

// Formatted argument fields for display. Full fidelity stays available via
// the raw JSON <details>; these fields only pick the salient scalars.
export function formatArgFields(step) {
  const args = step?.args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return [];
  const str = (value, limit = 120) => {
    if (typeof value !== 'string') return null;
    const single = value.replace(/\s+/g, ' ').trim();
    return single.length > limit ? `${single.slice(0, limit)}…` : single;
  };
  const fields = [];
  const push = (label, value) => {
    if (value) fields.push({ label, value });
  };
  switch (toolKind(step)) {
    case 'command':
      push('Command', str(args.command));
      push('Directory', str(args.cwd, 80));
      break;
    case 'read':
      push('Path', str(args.relative_path ?? args.path, 160));
      if (Number.isSafeInteger(args.start_line) || Number.isSafeInteger(args.end_line)) {
        const start = Number.isSafeInteger(args.start_line) ? args.start_line : 1;
        const end = Number.isSafeInteger(args.end_line) ? args.end_line : null;
        push('Lines', end === null ? `${start}+` : `${start}–${end}`);
      }
      break;
    case 'search':
      push('Query', str(args.query));
      if (args.relative_path) push('Scope', str(args.relative_path, 120));
      break;
    case 'edit': {
      push('Path', str(args.relative_path, 160));
      if (Array.isArray(args.edits)) {
        const paths = new Set(args.edits.map((edit) => edit?.relative_path).filter(Boolean));
        push('Edits', `${args.edits.length} replacement${args.edits.length === 1 ? '' : 's'} across ${paths.size} file${paths.size === 1 ? '' : 's'}`);
      } else if (typeof args.patch === 'string') {
        push('Patch', `${args.patch.split('\n').length} lines`);
      } else if (typeof args.old_str === 'string' && typeof args.new_str === 'string') {
        push('Change', `${args.old_str.split('\n').length} lines → ${args.new_str.split('\n').length} lines`);
      }
      break;
    }
    case 'move': {
      push('From', str(args.source_path, 160));
      push('To', str(args.destination_path, 160));
      break;
    }
    case 'delete': {
      push('Path', str(args.path, 160));
      break;
    }
    case 'save': {
      push('Memory', str(args.content, 160));
      break;
    }
    case 'write': {
      push('Path', str(args.relative_path, 160));
      if (typeof args.content === 'string') {
        push('Content', `${args.content.split('\n').length} lines, ${args.content.length.toLocaleString()} chars`);
      }
      break;
    }
    case 'list':
      push('Path', str(args.relative_path ?? args.path ?? '.', 160));
      break;
    case 'subagent': {
      push('Task', str(args.task_description));
      if (Array.isArray(args.target_files)) push('Files', `${args.target_files.length} files`);
      push('URL', str(args.url, 120));
      push('Query', str(args.query));
      break;
    }
    case 'media':
      push('Prompt', str(args.prompt));
      push('Display', str(args.display_id, 40));
      break;
    case 'plan': {
      push('Action', str(args.action, 40));
      push('Objective', str(args.objective, 160));
      push('Plan', str(args.plan_id ?? args.session_id, 80));
      if (Array.isArray(args.steps)) {
        push('Steps', `${args.steps.length} step${args.steps.length === 1 ? '' : 's'}`);
      }
      break;
    }
    default: {
      for (const [key, value] of Object.entries(args).slice(0, 4)) {
        if (typeof value === 'string') push(key, str(value));
        else if (typeof value === 'number' || typeof value === 'boolean') push(key, String(value));
      }
      break;
    }
  }
  return fields;
}

const TEST_COMMAND_RE = /(vitest|jest|pytest|npm test|npx jest|go test|cargo test|phpunit|rspec|deno test|bun test)/i;

// True only for recorded execute_command steps whose command names a known
// test runner. Callers must still label counts as parsed output.
export function isTestCommand(step) {
  if (step?.toolName !== 'execute_command') return false;
  const command = step?.args?.command;
  return typeof command === 'string' && TEST_COMMAND_RE.test(command);
}

const EXTENSION_LANGUAGES = {
  js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', mjs: 'javascript', cjs: 'javascript',
  py: 'python', rb: 'ruby', php: 'php', go: 'go', rs: 'rust', java: 'java', c: 'c',
  h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', swift: 'swift', kt: 'kotlin',
  sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql', html: 'html', css: 'css',
  json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', xml: 'xml', md: 'markdown',
};

// Best-effort language label from a file path for diff headers. Returns ''
// when unknown; callers render plain monospace in that case.
export function languageOfPath(filePath) {
  if (typeof filePath !== 'string') return '';
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_LANGUAGES[ext] ?? '';
}

// Full content remains canonical; only recorded progress prefixes move inline.
export function progressTextOffset(steps) {
  return (steps ?? []).reduce((offset, step) => step?.type === 'text' && Number.isSafeInteger(step.endOffset)
    ? Math.max(offset, step.endOffset) : offset, 0);
}
