'use strict';

// Step 7: connect the subagent runtime to the application's existing model
// selection system, so the main agent and its children can be configured with
// different models — without introducing a second routing system.
//
// One app setting decides what a child runs on:
//
//   null                        follow the parent chat's own selection (default)
//   { type: 'local' }           the local model server (the model it has loaded)
//   { type: 'cloud', provider, model }
//                               a saved cloud provider + model — exactly the
//                               { type, provider, model } shape the chat
//                               already validates through validateChatProvider()
//
// The selection is read once per spawn and resolved into the same engine
// descriptor every execution already carries ({ provider, port, modelId,
// contextLength } for local, { provider, modelId, chatTarget } for cloud). That
// descriptor flows through ./index.js into the Step 3 inference scheduler,
// which stays the only authority on when a generation may run: lanes are still
// just provider + model, with capacity declared by the provider.
//
// Resolution happens exactly once per child, at the runtime boundary
// (./index.js run*/start*), and the resolved descriptor is what continuation
// stores (./continuationManager.js). Foreground, background, sendMessage,
// interrupt and resume therefore all keep the model the child started with:
// changing the setting affects the next spawn, never a live child. Explicit
// continuation refreshes a local server identity/port for that same model; it
// never routes a saved child to whichever different model is now active.
//
// Model choice never touches permissions. Whatever engine resolves here, the
// child still runs ./agentLoop.js's read-only allowlist under permissionMode
// 'read_only' — a cloud model buys no extra capability.

const SELECTION_KEY = 'subagentModel';

// The local selection needs the running engine (its port and loaded model).
// The application wires its accessor in from the IPC composition root
// (../ipcHandlers.js registerIpcHandlers); without one (tests, headless use)
// a local selection simply reports that the local model server is not running.
let engineConfigProvider = () => null;
let engineRegistryConfigured = false;

function setEngineConfigProvider(provider) {
  engineRegistryConfigured = typeof provider === 'function';
  engineConfigProvider = typeof provider === 'function' ? provider : () => null;
}

function currentLocalEngineConfig(engine) {
  const config = engineConfigProvider(engine?.modelId);
  if (!config || (config.modelPath && config.modelPath !== engine?.modelId) || (config.port && engine?.port && config.port !== engine.port)) return null;
  return config;
}
// Continuation pins the model, not a dead server process. Refresh transport
// identity only at an explicit continuation boundary, never during inference.
function refreshSavedEngine(engine) {
  if (!engine || providerIdOf(engine) !== 'local') return engine;
  const config = engineConfigProvider(engine.modelId);
  if (!config && !engineRegistryConfigured) return engine; // Headless transport seam.
  if (!config || config.modelPath !== engine.modelId || !Number.isInteger(config.port) || config.port<1 || config.port>65535)
    throw Object.assign(new Error('The saved worker model is not loaded. Load that same model before resuming; the worker will not switch models.'), {code:'LOCAL_ENGINE_UNAVAILABLE'});
  return {...engine, ...buildChatEngine({cloud:false,config,modelId:engine.modelId}),
    contextLength:effectiveContextLength(config) ?? engine.contextLength,
    runtimeIdentity:config.runtimeIdentity ?? null};
}
function effectiveContextLength(config) {
  const values = [config.capabilities?.contextLength, config.activeModelConfig?.contextLength].filter(n => Number.isSafeInteger(n) && n > 0);
  return values.length ? Math.min(...values) : undefined;
}
function localConcurrency(config) {
  const parallel = config.activeModelConfig?.parallel;
  // Use the loaded engine's slot count; absent/invalid values retain the
  // local provider's conservative single-generation default.
  return Number.isSafeInteger(parallel) && parallel >= 1 ? { maxConcurrency: parallel } : {};
}
function providerIdOf(engine) {
  if (typeof engine?.provider === 'string' && engine.provider.trim()) return engine.provider.trim();
  return engine?.chatTarget ? 'cloud' : 'local';
}

/**
 * The engine descriptor a chat hands to its tools — what a delegated child
 * inherits when no sub-agent model is configured. A local chat carries its
 * loaded-model config; a cloud chat carries its validated provider target, so
 * spawn_sub_agent stays usable there too.
 *
 * @param {{cloud?: boolean, target?: object|null, config?: object|null, modelId?: string}} chat
 * @returns {object|null}
 */
function buildChatEngine({ cloud, target, config, modelId }) {
  if (cloud) return { provider: 'cloud', modelId: target?.model ?? null, chatTarget: target ?? null };
  if (!config) return null;
  return { provider: 'local', port: config.port, modelId, contextLength: effectiveContextLength(config),
    ...localConcurrency(config),
    ...(config.runtimeIdentity ? { runtimeIdentity: config.runtimeIdentity } : {}),
    ...(config.modelMetadata ? { localModel: config.modelMetadata } : {}) };
}

/**
 * Validate a stored/offered selection. Reuses the chat's own cloud validation:
 * the provider must be a saved text provider and the model must be the one
 * stored on it — no provider or model name is ever hard-coded here.
 */
function normalizeSubagentModel(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Sub-agent model must be null (follow the chat model), { type: "local" }, or '
      + '{ type: "cloud", provider, model }.');
  }
  if (value.type === 'local') {
    if (value.modelId !== undefined && (typeof value.modelId !== 'string' || !value.modelId.trim() || value.modelId.length > 4096)) throw new Error('Choose a valid local model.');
    return { type: 'local', ...(value.modelId ? {modelId:value.modelId} : {}) };
  }
  if (value.type === 'cloud') {
    return require('../cloudProviders').validateChatProvider(value);
  }
  throw new Error('Invalid sub-agent model selection. Choose the local model server or a saved cloud provider.');
}

/**
 * The configured selection, or null when children should follow the parent
 * chat's model. The read is deliberately defensive about the settings store:
 * no database (headless/tests) simply means "no selection", which is the
 * pre-Step-7 behavior. A stored-but-invalid value, by contrast, fails loudly
 * at spawn instead of silently routing a child to the wrong model.
 */
function getSubagentModel() {
  let raw;
  try {
    const row = require('../db').db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?').get(SELECTION_KEY);
    raw = row?.value_json ?? null;
  } catch {
    return null; // settings store unavailable: no selection, child follows the parent's model
  }
  if (raw == null) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('The saved sub-agent model selection is not readable. Choose the model again in Settings.');
  }
  return normalizeSubagentModel(parsed);
}

/** Persist the selection (null clears it back to "follow the chat model"). */
function saveSubagentModel(value) {
  const selection = normalizeSubagentModel(value);
  require('../db').db.prepare(
    'INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
  ).run(SELECTION_KEY, JSON.stringify(selection));
  return selection;
}

/**
 * Turn "this chat's engine + the sub-agent model setting" into the engine
 * descriptor the child executes with. Pure routing decision, no transport:
 *
 *   inherit      -> the parent descriptor, unchanged (local+local and
 *                   cloud+cloud "same model" need no extra machinery)
 *   local        -> the parent descriptor when it already is the local server,
 *                   otherwise the running engine's own port/loaded model
 *   cloud        -> a cloud descriptor validated against the saved providers
 *
 * Returns null/undefined untouched when there is nothing to inherit, so the
 * executions keep raising their own "start the local model server" error.
 */
const ROLES = ['research','workspace_worker','reviewer'];
function getRoleModels() {
  let row;
  try { row = require('../db').db.prepare('SELECT value_json FROM app_settings WHERE key=?').get('delegationRoleModels'); } catch { return {subagent:{},crew:{},crewInherit:true}; }
  const value = (row ? JSON.parse(row.value_json) : null) ?? {};
  return {subagent:value.subagent??{},crew:value.crew??{},crewInherit:value.crewInherit!==false};
}
function saveRoleModel({scope,role,selection,inherit} = {}) {
  const value=getRoleModels();
  if(scope==='crew' && role===undefined && typeof inherit==='boolean') value.crewInherit=inherit;
  else {
    if(!['subagent','crew'].includes(scope)||!ROLES.includes(role)) throw new Error('Choose a valid delegation role.');
    if(inherit===true) delete value[scope][role];
    else value[scope][role]=normalizeSubagentModel(selection);
  }
  require('../db').db.prepare('INSERT INTO app_settings(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json').run('delegationRoleModels',JSON.stringify(value));
  return value;
}
function roleSelection(profile='research',scope='subagent') {
  const settings=getRoleModels();
  const group=scope==='crew'&&!settings.crewInherit?settings.crew:settings.subagent;
  return Object.hasOwn(group,profile)?normalizeSubagentModel(group[profile]):getSubagentModel();
}
function resolveChildEngine(parentEngine = null, options = {}) {
  const {profile='research',modelScope='subagent'}=options;
  const selection = Object.hasOwn(options,'modelSelection') ? normalizeSubagentModel(options.modelSelection) : roleSelection(profile,modelScope);
  return resolveEngineSelection(parentEngine, selection);
}
function resolveEngineSelection(parentEngine, selection) {
  if (!selection) return parentEngine ?? null;
  if (selection.type === 'local') {
    if (!selection.modelId && parentEngine && providerIdOf(parentEngine) === 'local') return parentEngine;
    // Prefer the parent's own local engine; otherwise fall back to the active
    // one. The provider is model-aware so a parent running model A does not
    // resolve model B's server.
    const config = engineConfigProvider(selection.modelId ?? parentEngine?.modelId ?? null);
    if (!config || !Number.isInteger(config.port) || !config.modelPath || (selection.modelId && config.modelPath !== selection.modelId)) {
      throw new Error(selection.modelId ? 'The selected local worker model is not loaded. Load it or change the role model in Agents & Skills.' : 'Start the local model server before delegating a task.');
    }
    return {
      provider: 'local',
      port: config.port,
      modelId: config.modelPath,
      contextLength: effectiveContextLength(config),
      ...localConcurrency(config),
    ...(config.runtimeIdentity ? { runtimeIdentity: config.runtimeIdentity } : {}),
      ...(config.modelMetadata ? { localModel: config.modelMetadata } : {}),
    };
  }
  const target = require('../cloudProviders').validateChatProvider(selection);
  return { provider: 'cloud', modelId: target.model, chatTarget: target };
}

function getApprovalReviewerModel() {
  const row = require('../db').db.prepare('SELECT value_json FROM app_settings WHERE key=?').get('approvalReviewerModel');
  return normalizeSubagentModel(row ? JSON.parse(row.value_json) : null);
}
function saveApprovalReviewerModel(value) {
  const selection = normalizeSubagentModel(value);
  require('../db').db.prepare('INSERT INTO app_settings(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json')
    .run('approvalReviewerModel', JSON.stringify(selection));
  return selection;
}

module.exports = { getRoleModels, saveRoleModel, roleSelection, getSubagentModel, saveSubagentModel, normalizeSubagentModel,
  resolveChildEngine, resolveEngineSelection, getApprovalReviewerModel, saveApprovalReviewerModel,
  setEngineConfigProvider, providerIdOf, buildChatEngine, currentLocalEngineConfig, effectiveContextLength, refreshSavedEngine };
