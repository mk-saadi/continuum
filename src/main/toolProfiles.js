'use strict';
const { randomUUID } = require('node:crypto');
const builtin = {
  casual: [
    { id: 'none', label: 'None', groups: [], discovery: false, minimal: true, mcp: false },
    { id: 'dynamic', label: 'Dynamic', groups: [], discovery: true, minimal: true, mcp: true },
    { id: 'full', label: 'Full', groups: [], all: true, discovery: false, mcp: true },
  ],
  workspace: [
    { id: 'compact', label: 'Compact', essential: true, groups: [], discovery: false, mcp: false },
    { id: 'dynamic', label: 'Dynamic', essential: true, groups: [], discovery: true, mcp: true },
    { id: 'full', label: 'Full', groups: [], all: true, discovery: false, mcp: true },
  ],
};
const essential = ['save_memory','read_project_file','search_project_content','list_directory','edit_project_files','write_project_file',
  'execute_command','get_command_status','stop_background_command','git_read','git_index','git_checkout','git_commit','git_sync','git_stash',
  'spawn_sub_agent','browser','read_web_page','read_file_checkpoints','restore_file_checkpoint','use_skill','execute_code','ask_user','update_plan'];
const casualNames = ['save_memory',...require('./tools/calendarTools').names, 'browser','read_history','read_web_page','mcp_tools','get_recent_chat_history','read_project_file','web_search',
  'get_single_web_page_content','extract_web_page_data','manage_native_tools','find_and_prepare_mcp_tools','execute_command',
  'get_command_status','stop_background_command','generate_image','generate_video','ask_user'];
const running = new Map();
const db = () => require('./db').db;
function read() {
  const row = db().prepare("SELECT value_json FROM app_settings WHERE key='tool_profiles'").get();
  const saved = row ? JSON.parse(row.value_json) : {};
  return { defaults: { casual: 'dynamic', workspace: process.env.CONTINUUM_NATIVE_TOOL_PROFILE === 'full' ? 'full' : 'compact', ...saved.defaults },
    custom: saved.custom ?? [], workspaces: saved.workspaces ?? {}, revision: saved.revision ?? 0 };
}
function write(settings) {
  settings.revision++;
  db().prepare("INSERT INTO app_settings(key,value_json) VALUES('tool_profiles',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json").run(JSON.stringify(settings));
}
function session(sessionId) { return sessionId ? db().prepare('SELECT project_id,memory_settings FROM sessions WHERE id=?').get(sessionId) : null; }
function list(chatType, projectId = null, settings = read()) {
  if (!builtin[chatType]) throw new Error('Invalid chat type.');
  return [...builtin[chatType], ...settings.custom.filter(p => p.chatType === chatType && (p.projectId == null || p.projectId === projectId))]
    .map(p => ({ ...p, chatType, minimal: chatType === 'casual' && !p.all, mcp: p.all || p.discovery || p.groups.includes('mcp') }));
}
function resolve(sessionId, { chatType, projectId, id } = {}) {
  const row = session(sessionId), settings = read();
  projectId ??= row?.project_id ?? null;
  chatType ??= projectId ? 'workspace' : 'casual';
  let saved; try { saved = JSON.parse(row?.memory_settings || '{}').toolProfile; } catch {}
  const desired = id ?? saved ?? settings.workspaces[projectId]?.[chatType] ?? settings.defaults[chatType];
  const choices = list(chatType, projectId, settings);
  return structuredClone({ ...(choices.find(p => p.id === desired) ?? choices.find(p => p.id === (chatType === 'casual' ? 'dynamic' : 'compact'))),
    projectId, revision: settings.revision });
}
function current(sessionId, options) { return running.get(sessionId)?.profile ?? resolve(sessionId, options); }
function begin(sessionId, runId) { if (sessionId) running.set(sessionId, { runId, profile: resolve(sessionId) }); }
function end(sessionId, runId) { if (running.get(sessionId)?.runId === runId) running.delete(sessionId); }
function forget(sessionId) { running.delete(sessionId); }
function boundary(sessionId) {
  const state = running.get(sessionId); if (!state) return resolve(sessionId);
  state.profile = resolve(sessionId); return state.profile;
}
function saveSelection(sessionId, id) {
  const row = session(sessionId); if (!row) throw new Error('Conversation not found.');
  const selected = resolve(sessionId, { id });
  if (selected.id !== id) throw new Error('Profile is unavailable for this conversation.');
  const settings = JSON.parse(row.memory_settings || '{}'); settings.toolProfile = id;
  db().prepare('UPDATE sessions SET memory_settings=? WHERE id=?').run(JSON.stringify(settings), sessionId);
  return { selected, active: current(sessionId), pending: !!running.get(sessionId) && JSON.stringify(current(sessionId)) !== JSON.stringify(selected) };
}
function saveCustom(value) {
  const settings = read(), groups = require('./nativeToolActivation').groups;
  if (!value || !builtin[value.chatType] || typeof value.label !== 'string' || !value.label.trim() || value.label.length > 64 || value.label.includes('\0') ||
      !Array.isArray(value.groups) || value.groups.length > Object.keys(groups).length || value.groups.some(g => !Object.hasOwn(groups, g)) || typeof value.discovery !== 'boolean' ||
      (value.projectId != null && (!(typeof value.projectId === 'string' && value.projectId.length > 0 && value.projectId.length <= 128 || Number.isSafeInteger(value.projectId)) || value.chatType !== 'workspace' || !require('./projectManager').getProject(value.projectId))))
    throw new Error('Invalid custom tool profile.');
  if (settings.custom.length >= 100 && !settings.custom.some(p => p.id === value.id)) throw new Error('Maximum 100 custom profiles.');
  if (value.id != null && !settings.custom.some(p => p.id === value.id)) throw new Error('Custom profile not found.');
  const profile = { id: value.id ?? `custom-${randomUUID()}`, label: value.label.trim(), chatType: value.chatType,
    projectId: value.projectId ?? null, groups: [...new Set(value.groups)], discovery: value.discovery };
  settings.custom = [...settings.custom.filter(p => p.id !== profile.id), profile]; write(settings); return profile;
}
function remove(id) {
  const settings = read(); if (!settings.custom.some(p => p.id === id)) throw new Error('Custom profile not found.');
  settings.custom = settings.custom.filter(p => p.id !== id);
  for (const type of Object.keys(builtin)) if (settings.defaults[type] === id) settings.defaults[type] = type === 'casual' ? 'dynamic' : 'compact';
  for (const defaults of Object.values(settings.workspaces)) for (const type of Object.keys(defaults)) if (defaults[type] === id) delete defaults[type];
  write(settings); // Existing chat references resolve to the built-in fallback.
}
function saveDefault(chatType, id, projectId = null) {
  const settings = read();
  if (!list(chatType, projectId, settings).some(p => p.id === id)) throw new Error('Profile is unavailable in this scope.');
  if (projectId != null) {
    if (chatType !== 'workspace' || !require('./projectManager').getProject(projectId)) throw new Error('Workspace not found.');
    settings.workspaces[projectId] = { ...settings.workspaces[projectId], [chatType]: id };
  } else settings.defaults[chatType] = id;
  write(settings);
}
function select(tools, profile, nativeNames, activation = { activatedToolGroups: [], activatedToolNames: [] }) {
  if (profile.id === 'none') return [];
  const groups = require('./nativeToolActivation').groups;
  const names = new Set([...(profile.essential ? essential : []), ...profile.groups.flatMap(g => groups[g] || [])]);
  if (profile.chatType === 'casual' && profile.id === 'dynamic') names.add('save_memory');
  // Explicit @crew enables coordination for this run in built-in Workspace
  // profiles. Both schema assembly and execution check this same selection.
  if (profile.essential && activation.crewEnabled) names.add('manage_crew');
  if (profile.discovery) {
    names.add('manage_native_tools');
    for (const name of [...activation.activatedToolNames, ...activation.activatedToolGroups.flatMap(g => groups[g] || [])]) names.add(name);
  }
  return tools.filter(t => {
    const name = t.function.name;
    if (nativeNames.has(name)) {
      if (profile.chatType === 'casual' && !casualNames.includes(name)) return false;
      return profile.all ? name !== 'manage_native_tools' : names.has(name);
    }
    return profile.mcp && (profile.all || profile.groups.includes('mcp') || activation.activatedToolGroups.includes('mcp') || activation.activatedToolNames.includes('mcp_tools'));
  });
}
async function suggest({ sessionId, id, reason, confirm, seen = new Set(), unattended = false, signal }) {
  if (unattended) return { success: false, switched: false, message: 'A user must approve profile changes in an interactive conversation.' };
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500 || reason.includes('\0')) throw new Error('Explain the concrete missing capability in at most 500 characters.');
  const selected = resolve(sessionId, { id });
  if (selected.id !== id) throw new Error('Suggested profile is unavailable for this conversation.');
  if (selected.id === current(sessionId).id) return { success: true, switched: false, message: 'This profile is already selected.' };
  if (seen.has(id)) return { success: false, switched: false, message: 'Already asked for this profile. Respect the user decision.' };
  seen.add(id);
  if (await confirm(selected, reason.trim()) !== true) return { success: true, switched: false, message: 'Kept the current profile.' };
  signal?.throwIfAborted();
  const shape = p => JSON.stringify([p.id, p.label, p.chatType, p.projectId, p.groups, p.discovery, p.all]);
  if (shape(resolve(sessionId, { id })) !== shape(selected)) return { success: false, switched: false, message: 'The suggested profile changed during review. Select it manually after review.' };
  saveSelection(sessionId, id);
  return { success: true, switched: true, pending: true, profile: id, message: 'User-approved change takes effect at the next model request and stays selected.' };
}
module.exports = { builtin, essential, casualNames, read, list, resolve, current, begin, end, forget, boundary, saveSelection, saveCustom, remove, saveDefault, select, suggest };
