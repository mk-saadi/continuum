'use strict';

// Disclosure is saved per chat. Changes require the current run. Authorization remains in toolPermissions and the
// existing dispatcher. No tool operations are performed by activation.
const runs = new Map();
const groups = Object.freeze({
  files: ['list_directory', 'search_project_content', 'read_project_file'],
  recovery: ['read_file_checkpoints', 'restore_file_checkpoint'],
  editing: ['edit_project_files', 'write_project_file', 'move_project_file', 'delete_project_file'],
  lsp: ['code_intelligence'],
  commands: ['execute_command', 'get_command_status', 'stop_background_command'],
  code: ['execute_code'],
  questions: ['ask_user'],
  git_read: ['git_read'],
  git_write: ['git_index', 'git_commit', 'git_checkout', 'git_sync', 'git_stash'],
  calendar: ['calendar', 'google_calendar'],
  google: ['gmail', 'google_drive'],
  scheduled_tasks: ['read_scheduled_tasks', 'create_scheduled_task', 'manage_scheduled_tasks'],
  tasks: ['update_plan', 'get_project_plans'],
  subagents: ['spawn_sub_agent'],
  crew: ['manage_crew'],
  web: ['web_search', 'read_web_page'],
  browser: ['browser'],
  memory: ['read_history', 'save_memory'],
  media: ['generate_image', 'generate_video'],
  skills: ['use_skill', 'manage_skill', 'propose_skill'],
  mcp: ['manage_mcp_servers', 'approve_mcp_mutation', 'mcp_tools'],
});
const tool = { type: 'function', function: {
  name: 'manage_native_tools',
  description: 'Discover optional tools with list/query; activate exact tool_names or groups. request_profile proposes a user-approved tool-list change for a concrete blocker. Selections persist across turns and runs. Keep them active unless the user requests reset or deactivation. Schemas update next request; permissions never change.',
  parameters: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'activate', 'deactivate', 'reset', 'request_profile'] },
    profile: { type: 'string', maxLength: 100, description: 'request_profile: suggested profile ID.' },
    reason: { type: 'string', maxLength: 500, description: 'request_profile: concrete capability blocking the user task. User confirmation required.' },
    query: { type: 'string', maxLength: 200, description: 'Optional intent or capability search for list.' },
    groups: { type: 'array', items: { type: 'string', enum: Object.keys(groups) }, maxItems: Object.keys(groups).length },
    tool_names: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, maxItems: 48, description: 'Exact native names from list; use instead of groups for narrow activation.' },
  }, required: ['action'], additionalProperties: false },
} };
function profile(sessionId) {
  return require('./db').isInitialized?.() ? require('./toolProfiles').current(sessionId).id : require('./compactNativeTools').configuredProfile();
}
function begin(sessionId, runId) {
  if (sessionId) {
    require('./toolProfiles').begin(sessionId, runId);
    const selected = require('./toolProfiles').current(sessionId).id;
    const saved = require('./chatToolSelections').load(sessionId, 'native');
    const previous = runs.get(sessionId);
    runs.set(sessionId, { runId, profile: selected, groups: new Set(saved?.groups ?? previous?.groups ?? []), tools: new Set(require('./consolidatedTools').migratedNames(saved?.tools ?? previous?.tools ?? [])), count: 0 });
    if (selected === 'compact') console.info('[native-tools] Workspace profile: compact; run', runId);
  }
}
function end(sessionId, runId) {
  if (runs.get(sessionId)?.runId === runId) runs.get(sessionId).runId = null;
  require('./toolProfiles').end(sessionId, runId);
}
function snapshot(sessionId) {
  const state = runs.get(sessionId);
  return { crewEnabled: Boolean(sessionId && require('./crew').enabled(sessionId)), dynamicToolActivationCount: state?.count ?? 0, activatedToolGroups: [...(state?.groups ?? [])], activatedToolNames: [...(state?.tools ?? [])] };
}
function filter(tools, sessionId, modelId) {
  if (!sessionId || (!modelId && !runs.has(sessionId))) return tools;
  return require('./toolProfiles').select(tools, require('./toolProfiles').current(sessionId),
    new Set(tools.map(t => t.function.name)), snapshot(sessionId));
}
function assertActive(name, sessionId) {
  if (!runs.get(sessionId)?.runId) return;
  const canonical = require('./consolidatedTools').migratedNames([name])[0];
  if (!Object.values(groups).some(names => names.includes(canonical)) && canonical !== 'manage_native_tools' && canonical !== 'ask_user') return;
  const policy = require('./toolProfiles'), stub = { function: { name: canonical } };
  if (!policy.select([stub], policy.current(sessionId), new Set([canonical]), snapshot(sessionId)).length)
    throw Object.assign(new Error('TOOL_PROFILE_RESTRICTED: This tool is outside the current tool list or needs activation. Activate it in Dynamic, or ask the user to change the tool profile.'),
      { code: 'NATIVE_TOOL_INACTIVE', executionStarted: false });
}
function manage({ action, groups: requested = [], tool_names: requestedTools = [], query }, sessionId, availableTools, runId, statusOf = () => 'unavailable', reasonOf = () => null) {
  if ((query !== undefined && (typeof query !== 'string' || query.length > 200)) || !['list', 'activate', 'deactivate', 'reset'].includes(action) || !Array.isArray(requested) || requested.length > Object.keys(groups).length || requested.some(group => !Object.hasOwn(groups, group)))
    throw new Error('Invalid native tool activation request.');
  if (!Array.isArray(requestedTools) || requestedTools.length > 48 || requestedTools.some(name => typeof name !== 'string' || !name.trim()) ||
      (requested.length && requestedTools.length) || (['activate', 'deactivate'].includes(action) && !requested.length && !requestedTools.length) || (action === 'reset' && (requested.length || requestedTools.length)))
    throw new Error('Activate either exact tool_names or nonempty groups.');
  requestedTools = require('./consolidatedTools').migratedNames(requestedTools);
  const available = new Set(availableTools.map(item => item.function.name));
  const descriptions = {
    crew: 'Opt-in Crew membership and shared assignments; start a Workspace request with @crew',
    recovery: 'Inspect and restore workspace file checkpoints without Git',
    code: 'Execute Code Mode with the profile’s available read tools', questions: 'Ask for user input or propose a user-approved tool-profile change',
    files: 'List, search and read source files', editing: 'Exact replacement, atomic batch edits, move and delete files',
    lsp: 'code_intelligence operation: definition, references, document_symbols, workspace_symbols, hover or diagnostics', commands: 'Run tests and manage background commands',
    git_read: 'git_read operations: status, diff, log, show, branches, blame', git_write: 'git_index stage/unstage; git_checkout create/switch; git_commit, git_sync and git_stash. Supply operation for merged tools; original approvals apply',
    calendar: 'Local calendar events, tasks and connected Google Calendar',
    google: 'Connected Gmail, Drive and Docs',
    scheduled_tasks: 'Create, inspect and manage local scheduled tasks, archive and restore',
    tasks: 'Retrieve and update session-owned task plans', subagents: 'Delegate isolated research, workspace implementation/debugging/tests, or review; workers follow main agent permissions',
    browser: 'Operate this chat’s built-in browser: tabs, navigation, interaction, screenshots and viewport testing',
    web: 'Search and read web pages', memory: 'read_history operation: search, recent or source; save_memory writes permanent facts. Memory settings apply',
    media: 'Image and video generation; built-in page screenshots use browser operation:screenshot', skills: 'Use project skills or propose a skill', mcp: 'Discover and prepare external integrations',
  };
  const policies = require('./toolProfiles');
  const activeNames = new Set(policies.select(availableTools, policies.current(sessionId), available, snapshot(sessionId)).map(t => t.function.name));
  const isActive = group => { const eligible = groups[group].filter(name => available.has(name)); return eligible.length > 0 && eligible.every(name => activeNames.has(name)); };
  const catalog = Object.entries(groups).map(([group, names]) => ({ group, description: descriptions[group],
    tools: names.filter(name => available.has(name)),
    status: names.some(name => available.has(name)) ? 'available' : names.some(name => statusOf(name) === 'unauthorized') ? 'unauthorized' : 'unavailable',
    inactiveTools: names.filter(name => !available.has(name)).map(name => ({ name, status: statusOf(name), ...(reasonOf(name) ? { reason: reasonOf(name) } : {}) })),
    active: isActive(group),
  }));
  if (['activate', 'deactivate', 'reset'].includes(action)) {
    const state = runs.get(sessionId);
    if (!state?.runId || (runId && state.runId !== runId)) throw new Error('Native activation requires the current owning run.');
    for (const group of action === 'activate' ? requested : []) {
      if (!catalog.some(entry => entry.group === group && entry.tools.length)) throw new Error(`No authorized tools in group: ${group}`);
    }
    const known = new Set(Object.values(groups).flat());
    for (const name of action === 'activate' ? requestedTools : []) {
      if (!known.has(name) || !available.has(name)) throw new Error(`No authorized native tool: ${name}${reasonOf(name) ? `. ${reasonOf(name)}` : ""}`);
    }
    if (action === 'reset') { state.groups.clear(); state.tools.clear(); }
    if (action === 'deactivate') {
      for (const group of requested) { state.groups.delete(group); for (const name of groups[group]) state.tools.delete(name); }
      for (const name of requestedTools) {
        state.tools.delete(name);
        // Expand an active group into its other exact tools so a single tool
        // can actually be hidden even when its whole group was selected.
        for (const group of [...state.groups]) if (groups[group].includes(name)) {
          state.groups.delete(group);
          for (const other of groups[group]) if (!requestedTools.includes(other)) state.tools.add(other);
        }
      }
    }
    if (action === 'activate') {
      for (const group of requested) if (!state.groups.has(group)) { state.groups.add(group); state.count++; }
      for (const name of requestedTools) if (!state.tools.has(name)) { state.tools.add(name); state.count++; }
    }
  }
  if (['activate', 'deactivate', 'reset'].includes(action)) {
    const state = runs.get(sessionId);
    require('./chatToolSelections').save(sessionId, 'native', {groups:[...state.groups],tools:[...state.tools]});
  }
  for (const entry of catalog) entry.active = isActive(entry.group);
  const selectedGroups = new Set([...requested, ...Object.entries(groups).filter(([, names]) => requestedTools.some(name => names.includes(name))).map(([group]) => group)]);
  return { success: true, profiles: policies.list(policies.current(sessionId).chatType, policies.current(sessionId).projectId).map(({ id, label }) => ({ id, label })), ...snapshot(sessionId), groups: action === 'list' ? catalog.filter(entry => !query || query.toLowerCase().split(/\s+/).some(word => JSON.stringify(entry).toLowerCase().includes(word))) : catalog.filter(entry => selectedGroups.has(entry.group)).map(entry => ({ ...entry, selectedTools: entry.tools.filter(name => requestedTools.includes(name) || requested.includes(entry.group)) })), instructions: [selectedGroups.has('subagents') ? require('./promptBuilder').subAgentProtocolForSession(sessionId) : '', selectedGroups.has('mcp') ? require('./agentWorkflowGuidance').browser + ' Use mcp_tools operation:find with query describing the capability. Use operation:inspect with one server_names ID if tools are unknown, then operation:activate for only required tool_names. For browser automation search for browser navigation. Use browser_snapshot to read accessibility state when navigation returns a snapshot file. If a server is disabled, use an authorized enable action before inspect. Prefer bundled playwright-native for browser automation without extension setup. If a tool reports missing runtime or browser extension connection, do not repeat it until setup changes; use another permitted capability or report the exact setup step. In Workspace Write, configured MCP server management and tool calls are authorized without per-call confirmation; protected or consequential MCP actions still require approval. Discovery and preparation do not authorize execution. Report setup errors honestly. When asked to create an MCP server, build under mcp-plugins/, install dependencies, read and merge the central configuration without overwriting unrelated entries, use absolute script paths and explicit cwd, then enable it through manage_mcp_servers. Config: ' + require('./mcpManager').configPath : ''].filter(Boolean).join('\n'), message: 'Only listed tools are available under current permissions. Activation never grants execution approval. Continue in this run.' };
}
function compact(value) {
  if (value?.function?.name) value = require('./slimToolSchemas').slim(value);
  if (Array.isArray(value)) return value.map(compact);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'description' && typeof item === 'string' ? item.replace(/\s+/g, ' ') : compact(item)]));
}
module.exports = { forgetSession: sessionId => { runs.delete(sessionId); require('./toolProfiles').forget(sessionId); }, compact, tool, groups, profile, begin, end, snapshot, filter, manage, assertActive };
