'use strict';

// Exposure is run-scoped. Authorization remains in toolPermissions and the
// existing dispatcher. No tool operations are performed by activation.
const runs = new Map();
const groups = Object.freeze({
  files: ['list_directory', 'search_project_content', 'read_project_file'],
  recovery: ['list_file_checkpoints', 'inspect_file_checkpoint', 'restore_file_checkpoint'],
  editing: ['edit_project_files', 'write_project_file', 'apply_patch', 'move_project_file', 'delete_project_file'],
  lsp: ['lsp_definition', 'lsp_references', 'lsp_document_symbols', 'lsp_workspace_symbols', 'lsp_hover', 'lsp_diagnostics'],
  commands: ['execute_command', 'run_tests', 'get_command_status', 'stop_background_command'],
  git_read: ['git_status', 'git_diff', 'git_log', 'git_show', 'git_branch', 'git_blame'],
  git_write: ['git_stage', 'git_unstage', 'git_commit', 'git_create_branch', 'git_switch', 'git_sync', 'git_stash'],
  scheduled_tasks: require('./tools/scheduledTaskTools').names,
  tasks: ['update_plan', 'get_project_plans'],
  subagents: ['spawn_sub_agent'],
  web: ['web_search', 'get_single_web_page_content', 'extract_web_page_data'],
  memory: ['search_memory', 'save_memory', 'get_recent_chat_history'],
  media: ['generate_image', 'generate_video'],
  skills: ['use_skill', 'edit_skill', 'delete_skill', 'propose_skill'],
  mcp: ['manage_mcp_servers', 'approve_mcp_mutation', 'find_and_prepare_mcp_tools'],
});
const tool = { type: 'function', function: {
  name: 'manage_native_tools',
  description: 'Call already advertised tools directly. If an exact tool name is known, activate it directly with tool_names; no prior list call is needed. Use list only to discover unknown tools by query. Prefer exact tools over whole groups. Schemas appear on the next request in this run; activation grants no execution permissions.',
  parameters: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'activate'] },
    query: { type: 'string', maxLength: 200, description: 'Optional intent or capability search for list.' },
    groups: { type: 'array', items: { type: 'string', enum: Object.keys(groups) }, maxItems: Object.keys(groups).length },
    tool_names: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, maxItems: 48, description: 'Exact native names from list; use instead of groups for narrow activation.' },
  }, required: ['action'], additionalProperties: false },
} };
function profile(sessionId) {
  return runs.get(sessionId)?.profile ?? require('./compactNativeTools').configuredProfile();
}
function begin(sessionId, runId) {
  if (sessionId) {
    const selected = require('./compactNativeTools').configuredProfile();
    const saved = require('./chatToolSelections').load(sessionId, 'native');
    const previous = runs.get(sessionId);
    runs.set(sessionId, { runId, profile: selected, groups: new Set(saved?.groups ?? previous?.groups ?? []), tools: new Set(saved?.tools ?? previous?.tools ?? []), count: 0 });
    if (selected === 'compact') console.info('[native-tools] Workspace profile: compact; run', runId);
  }
}
function end(sessionId, runId) {
  if (runs.get(sessionId)?.runId === runId) runs.get(sessionId).runId = null;
}
function snapshot(sessionId) {
  const state = runs.get(sessionId);
  return { dynamicToolActivationCount: state?.count ?? 0, activatedToolGroups: [...(state?.groups ?? [])], activatedToolNames: [...(state?.tools ?? [])] };
}
function filter(tools, sessionId, modelId) {
  // Sessionless tooling/legacy integrations retain their existing contract.
  if (!sessionId || (!modelId && !runs.has(sessionId))) return tools;
  const { ALWAYS_ON_GROUPS } = require('./compactNativeTools');
  const active = new Set([
    ...ALWAYS_ON_GROUPS.flatMap(group => groups[group] || []),
    ...snapshot(sessionId).activatedToolGroups.flatMap(group => groups[group]),
    ...snapshot(sessionId).activatedToolNames,
  ]);
  return tools.filter(item => ['manage_native_tools', 'find_and_prepare_mcp_tools', 'ask_user', 'read_project_file'].includes(item.function.name) || active.has(item.function.name));
}
function manage({ action, groups: requested = [], tool_names: requestedTools = [], query }, sessionId, availableTools, runId, statusOf = () => 'unavailable', reasonOf = () => null) {
  if ((query !== undefined && (typeof query !== 'string' || query.length > 200)) || !['list', 'activate'].includes(action) || !Array.isArray(requested) || requested.length > Object.keys(groups).length || requested.some(group => !Object.hasOwn(groups, group)))
    throw new Error('Invalid native tool activation request.');
  if (!Array.isArray(requestedTools) || requestedTools.length > 48 || requestedTools.some(name => typeof name !== 'string' || !name.trim()) ||
      (requested.length && requestedTools.length) || (action === 'activate' && !requested.length && !requestedTools.length))
    throw new Error('Activate either exact tool_names or nonempty groups.');
  const available = new Set(availableTools.map(item => item.function.name));
  const descriptions = {
    recovery: 'Inspect and restore workspace file checkpoints without Git',
    files: 'List, search and read source files', editing: 'Exact replacement, atomic batch edits, patch, move and delete files',
    lsp: 'Code intelligence: definitions, references, symbols, hover and diagnostics', commands: 'Run tests and manage background commands',
    git_read: 'Inspect Git history, branches and blame (read-only alternatives to shell git commands)', git_write: 'Stage, unstage, commit, branch, switch, sync and stash (use instead of shell git add/commit/push/etc); original approvals apply',
    scheduled_tasks: 'Create, inspect and manage local scheduled tasks, archive and restore',
    tasks: 'Retrieve and update session-owned task plans', subagents: 'Delegate isolated research, workspace implementation/debugging/tests, or review; workers follow main agent permissions',
    web: 'Search and read web pages (always advertised)', memory: 'Personal memory and conversation evidence; settings apply',
    media: 'Image and video generation; browser page screenshots use bundled Playwright MCP', skills: 'Use project skills or propose a skill', mcp: 'Discover and prepare external integrations',
  };
  const { ALWAYS_ON_GROUPS } = require('./compactNativeTools');
  const isActive = group => ALWAYS_ON_GROUPS.includes(group) || snapshot(sessionId).activatedToolGroups.includes(group);
  const catalog = Object.entries(groups).map(([group, names]) => ({ group, description: descriptions[group],
    tools: names.filter(name => available.has(name)),
    status: names.some(name => available.has(name)) ? 'available' : names.some(name => statusOf(name) === 'unauthorized') ? 'unauthorized' : 'unavailable',
    inactiveTools: names.filter(name => !available.has(name)).map(name => ({ name, status: statusOf(name), ...(reasonOf(name) ? { reason: reasonOf(name) } : {}) })),
    active: isActive(group),
  }));
  if (action === 'activate') {
    const state = runs.get(sessionId);
    if (!state?.runId || (runId && state.runId !== runId)) throw new Error('Native activation requires the current owning run.');
    for (const group of requested) {
      if (!catalog.some(entry => entry.group === group && entry.tools.length)) throw new Error(`No authorized tools in group: ${group}`);
    }
    const known = new Set(Object.values(groups).flat());
    for (const name of requestedTools) {
      if (!known.has(name) || !available.has(name)) throw new Error(`No authorized native tool: ${name}${reasonOf(name) ? `. ${reasonOf(name)}` : ""}`);
    }
    for (const group of requested) if (!state.groups.has(group)) { state.groups.add(group); state.count++; }
    for (const name of requestedTools) if (!state.tools.has(name)) { state.tools.add(name); state.count++; }
  }
  if (action === 'activate') {
    const state = runs.get(sessionId);
    require('./chatToolSelections').save(sessionId, 'native', {groups:[...state.groups],tools:[...state.tools]});
  }
  for (const entry of catalog) entry.active = isActive(entry.group);
  const selectedGroups = new Set([...requested, ...Object.entries(groups).filter(([, names]) => requestedTools.some(name => names.includes(name))).map(([group]) => group)]);
  return { success: true, ...snapshot(sessionId), groups: action === 'list' ? catalog.filter(entry => !query || query.toLowerCase().split(/\s+/).some(word => JSON.stringify(entry).toLowerCase().includes(word))) : catalog.filter(entry => selectedGroups.has(entry.group)).map(entry => ({ ...entry, selectedTools: entry.tools.filter(name => requestedTools.includes(name) || requested.includes(entry.group)) })), instructions: [selectedGroups.has('subagents') ? require('./promptBuilder').subAgentProtocolForSession(sessionId) : '', selectedGroups.has('mcp') ? require('./agentWorkflowGuidance').browser + ' Search MCP capabilities by purpose. Inspect one server if its tools are unknown, then activate only required tool_names using manage_mcp_servers. For browser automation search for browser navigation. Use browser_snapshot to read accessibility state when navigation returns a snapshot file. If a server is disabled, use an authorized enable action before inspect. Prefer bundled playwright-native for browser automation without extension setup. If a tool reports missing runtime or browser extension connection, do not repeat it until setup changes; use another permitted capability or report the exact setup step. In Workspace Write, configured MCP server management and tool calls are authorized without per-call confirmation; protected or consequential MCP actions still require approval. Discovery and preparation do not authorize execution. Report setup errors honestly. When asked to create an MCP server, build under mcp-plugins/, install dependencies, read and merge the central configuration without overwriting unrelated entries, use absolute script paths and explicit cwd, then enable it through manage_mcp_servers. Config: ' + require('./mcpManager').configPath : ''].filter(Boolean).join('\n'), message: 'Only listed tools are available under current permissions. Activation never grants execution approval. Continue in this run.' };
}
function compact(value) {
  if (Array.isArray(value)) return value.map(compact);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'description' && typeof item === 'string' ? item.replace(/\s+/g, ' ') : compact(item)]));
}
module.exports = { forgetSession: sessionId => runs.delete(sessionId), compact, tool, groups, profile, begin, end, snapshot, filter, manage };
