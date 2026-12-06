'use strict';
const KEYS = ['memoryEnabled', 'compactionEnabled', 'allowMidRunQuestions', 'systemPrompt', 'characteristics', 'temperature', 'topP', 'topK', 'repeatPenalty', 'minP', 'presencePenalty', 'frequencyPenalty', 'maxTokens', 'thinkingBudget', 'reasoningEffort', 'richBlocks'];
const SAMPLING_KEYS = { temperature: 'temperature', topP: 'top_p', topK: 'top_k', repeatPenalty: 'repeat_penalty', minP: 'min_p', presencePenalty: 'presence_penalty', frequencyPenalty: 'frequency_penalty', maxTokens: 'max_tokens', thinkingBudget: 'thinking_budget', reasoningEffort: 'reasoning_effort' };
function getEffectiveSettings(session, modelPath, globalSettings) {
  const model = Object.hasOwn(globalSettings.perModelConfigs || {}, modelPath) ? globalSettings.perModelConfigs[modelPath] : {};
  const overrides = session?.overrides || {};
  const result = Object.fromEntries(KEYS.map(key => [key, overrides[key] ?? model?.[key] ?? globalSettings[key] ?? (['memoryEnabled', 'compactionEnabled'].includes(key) ? true : key === 'allowMidRunQuestions' ? false : key === 'thinkingBudget' ? -1 : undefined)]));
  result.characteristics = { ...require('./personality').defaults, ...globalSettings.characteristics, ...model?.characteristics, ...overrides.characteristics };
  return result;
}
const toSamplingParams = settings => Object.fromEntries(Object.entries(SAMPLING_KEYS).filter(([key]) => settings[key] !== undefined).map(([key, wire]) => [wire, settings[key]]));
const fromSamplingParams = params => Object.fromEntries(Object.entries(SAMPLING_KEYS).filter(([, wire]) => params[wire] !== undefined).map(([key, wire]) => [key, params[wire]]));
module.exports = { KEYS, getEffectiveSettings, toSamplingParams, fromSamplingParams };
