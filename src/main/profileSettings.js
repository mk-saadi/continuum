'use strict';
const { db } = require('./db');
const { getGlobalSamplingParams, saveGlobalSamplingParams, validateSamplingParams, parseSamplingParams } = require('./samplingManager');
const { KEYS, getEffectiveSettings, toSamplingParams, fromSamplingParams } = require('./settingsResolver');
function getProfileSettings() {
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'model_profiles'").get();
  const saved = row ? JSON.parse(row.value_json) : {};
  return { memoryEnabled: saved.memoryEnabled ?? true, compactionEnabled: saved.compactionEnabled ?? true,
    allowMidRunQuestions: saved.allowMidRunQuestions ?? false, systemPrompt: saved.systemPrompt ?? '',
    richBlocks: saved.richBlocks, characteristics: saved.characteristics || {},
    ...fromSamplingParams(getGlobalSamplingParams()), perModelConfigs: saved.perModelConfigs || {} };
}
const RICH_LEVELS = new Set(['off', 'basic', 'full']);
function defaultRichLevel(modelId) {
  return typeof modelId === 'string' && modelId.startsWith('cloud:') ? 'full' : 'off';
}
function resolveRichLevel(sessionId, modelId) {
  try {
    const effective = getSessionSettings(sessionId, modelId).effective;
    if (RICH_LEVELS.has(effective.richBlocks)) return effective.richBlocks;
  } catch { /* Fall through to type default. */ }
  return defaultRichLevel(modelId);
}
function validateProfile(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid profile settings.');
  for (const key of Object.keys(patch)) if (!KEYS.includes(key)) throw new Error(`Unknown profile setting: ${key}`);
  if (patch.systemPrompt !== undefined && (typeof patch.systemPrompt !== 'string' || patch.systemPrompt.length > 32000 || patch.systemPrompt.includes('\0'))) throw new Error('Invalid system prompt.');
  if (patch.characteristics !== undefined) require('./personality').validateCharacteristics(patch.characteristics);
  if (patch.richBlocks !== undefined && !RICH_LEVELS.has(patch.richBlocks)) throw new Error('Invalid richBlocks level.');
  for (const key of ['memoryEnabled', 'compactionEnabled', 'allowMidRunQuestions']) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean') throw new Error(`Invalid ${key}.`);
  }
  validateSamplingParams(toSamplingParams(patch));
  return patch;
}
function saveProfileSettings(modelPath, patch) {
  if (modelPath != null && (typeof modelPath !== 'string' || !modelPath.trim() || modelPath.includes('\0'))) throw new Error('Invalid model path.');
  if (patch !== null) validateProfile(patch);
  if (modelPath == null && patch === null) throw new Error('Global defaults cannot be removed.');
  return db.transaction(() => {
    const settings = getProfileSettings();
    if (modelPath != null) {
      if (patch === null) delete settings.perModelConfigs[modelPath];
      else settings.perModelConfigs = { ...settings.perModelConfigs, [modelPath]: { ...settings.perModelConfigs[modelPath], ...patch } };
    } else {
      for (const key of ['memoryEnabled', 'compactionEnabled', 'allowMidRunQuestions']) if (patch[key] !== undefined) settings[key] = patch[key];
      if (patch.characteristics !== undefined) settings.characteristics = patch.characteristics;
      if (patch.systemPrompt !== undefined) settings.systemPrompt = patch.systemPrompt;
      if (patch.richBlocks !== undefined) settings.richBlocks = patch.richBlocks;
      saveGlobalSamplingParams(toSamplingParams(patch));
    }
    db.prepare("INSERT INTO app_settings(key, value_json) VALUES ('model_profiles', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json")
      .run(JSON.stringify({ memoryEnabled: settings.memoryEnabled, compactionEnabled: settings.compactionEnabled,
        allowMidRunQuestions: settings.allowMidRunQuestions, systemPrompt: settings.systemPrompt, characteristics: settings.characteristics, richBlocks: settings.richBlocks, perModelConfigs: settings.perModelConfigs }));
    return getProfileSettings();
  }).immediate();
}
function sessionOverrides(session) {
  const overrides = fromSamplingParams(parseSamplingParams(session?.sampling_params));
  try {
    const memory = JSON.parse(session?.memory_settings || '{}');
    for (const key of ['memoryEnabled', 'compactionEnabled', 'allowMidRunQuestions', 'codeModeEnabled']) if (typeof memory[key] === 'boolean') overrides[key] = memory[key];
  } catch { /* Legacy malformed settings. */ }
  let agent;
  try { agent = JSON.parse(session?.agent_profile || 'null'); } catch { /* Legacy malformed profile. */ }
  if (typeof agent?.system_prompt === 'string') {
    overrides.systemPrompt = agent.system_prompt;
    // A chat/persona prompt replaces default personality settings as well.
    overrides.characteristics = { ...require('./personality').defaults, ...agent.characteristics };
  }
  return overrides;
}
function getSessionSettings(sessionId, modelPath) {
  const session = sessionId ? db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) : null;
  const settings = getProfileSettings();
  const overrides = sessionOverrides(session);
  const effective = getEffectiveSettings({ overrides }, modelPath || session?.model_id, settings);
  // Workspace chats always allow mid-run questions. With the box unchecked
  // the ask_user tool is hidden from the schema while the model is still
  // told about it, so agent runs that need input fail instead of asking.
  // Forcing it on keeps the schema, prompt, and runtime consistent.
  if (session?.project_id) effective.allowMidRunQuestions = true;
  effective.codeModeEnabled = Boolean(session?.project_id) && overrides.codeModeEnabled === true;
  return { effective, characteristicsOverrides: settings.perModelConfigs[modelPath || session?.model_id]?.characteristics || {}, params: toSamplingParams(effective), overrides, exists: !!session, source: Object.keys(overrides).length ? 'chat' : 'model' };
}
module.exports = { getProfileSettings, saveProfileSettings, sessionOverrides, getSessionSettings, resolveRichLevel, defaultRichLevel };

function saveSessionMemorySettings(sessionId, modelId, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid memory settings.');
  for (const [key, value] of Object.entries(patch)) {
    if (!['memoryEnabled', 'compactionEnabled', 'allowMidRunQuestions', 'codeModeEnabled'].includes(key) || (value !== null && typeof value !== 'boolean')) throw new Error('Invalid session setting.');
  }
  return db.transaction(() => {
    const session = require('./sessionManager').getOrCreateSession(sessionId, modelId);
    if (patch.codeModeEnabled === true && !session.project_id) throw new Error('Code Mode requires a workspace chat.');
    const settings = JSON.parse(session.memory_settings || '{}');
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete settings[key]; else settings[key] = value;
    }
    db.prepare('UPDATE sessions SET memory_settings = ? WHERE id = ?').run(JSON.stringify(settings), sessionId);
    return getSessionSettings(sessionId, modelId);
  }).immediate();
}
module.exports.saveSessionMemorySettings = saveSessionMemorySettings;
