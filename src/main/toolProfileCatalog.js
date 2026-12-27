'use strict';
const profiles = require('./toolProfiles');
const tokens = tools => tools.length ? Math.ceil(JSON.stringify(tools).length / 4) : 0;
function catalog(chatType = 'casual', projectId = null, sessionId = null) {
  const activation = require('./nativeToolActivation');
  const all = [...require('./consolidatedTools').surface(require('./tools/agentTools').agentTools), require('./engineManager').askUserTool];
  const save = require('./tools/saveMemory').saveMemoryTool;
  all.push({ type: 'function', function: { name: save.name, description: save.description, parameters: save.input_schema } });
  const unique = [...new Map(all.map(t => [t.function.name, activation.compact(t)])).values()];
  const eligible = unique.filter(t => chatType === 'workspace' || profiles.casualNames.includes(t.function.name));
  const estimate = profile => tokens(profiles.select(eligible, profile, new Set(eligible.map(t => t.function.name)), sessionId ? activation.snapshot(sessionId) : undefined));
  return { tools: eligible.map(t => ({ name: t.function.name, description: t.function.description.split(/[.\n]/)[0], tokens: tokens([t]) })),
    groups: Object.entries(activation.groups).map(([id, names]) => ({ id, tools: eligible.filter(t => names.includes(t.function.name)).map(t => ({ name: t.function.name, tokens: tokens([t]) })), estimatedTokens: tokens(eligible.filter(t => names.includes(t.function.name))) })),
    profiles: profiles.list(chatType, projectId).map(p => ({ ...p, estimatedTokens: estimate(p) })),
    estimate, method: 'characters/4', excludesSystemPrompt: true, externalTools: 'MCP costs depend on enabled connections and are additional.' };
}
function view(sessionId, chatType = 'casual', projectId = null) {
  const exists = !!(sessionId && require('./db').db.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId));
  const selected = profiles.resolve(sessionId, exists ? {} : { chatType, projectId });
  const result = catalog(selected.chatType, selected.projectId, sessionId);
  delete result.estimate;
  return { ...result, exists, settings: profiles.read(), selected, active: profiles.current(sessionId, { chatType: selected.chatType, projectId: selected.projectId }) };
}
function preview(value) {
  if (!value || !['casual','workspace'].includes(value.chatType) || !Array.isArray(value.groups) || value.groups.length > 30 || value.groups.some(g => !Object.hasOwn(require('./nativeToolActivation').groups,g))) throw new Error('Invalid tool-group selection.');
  const result = catalog(value.chatType, value.projectId);
  const profile = { id: 'preview', chatType: value.chatType, groups: value.groups, discovery: value.discovery === true, mcp: value.discovery === true || value.groups.includes('mcp') };
  return { estimatedTokens: result.estimate(profile), tools: profiles.select(result.tools.map(t => ({ function: { name: t.name } })), profile, new Set(result.tools.map(t => t.name))).map(t => t.function.name), method: result.method };
}
module.exports = { catalog, view, preview };
