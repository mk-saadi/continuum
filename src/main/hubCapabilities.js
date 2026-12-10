'use strict';
const unknown = () => ({ status: 'unknown', source: null, detail: 'No reliable capability metadata found.' });
function inferHubCapabilities({ info = {}, config = {}, tokenizer = {}, source = 'Hugging Face' } = {}) {
  const result = { vision: unknown(), tools: unknown(), thinking: unknown() };
  const set = (key, supported, evidence) => { result[key] = { status: supported ? 'supported' : 'unsupported', source, detail: evidence }; };
  const tags = new Set([...(info.tags || []), info.pipeline_tag].filter(v => typeof v === 'string').map(v => v.toLowerCase()));
  const card = info.cardData || {};
  const explicit = { vision: ['supports_vision', 'vision_enabled'], tools: ['supports_tool_calling', 'supports_tools'], thinking: ['supports_thinking', 'supports_reasoning'] };
  for (const [key, fields] of Object.entries(explicit)) {
    for (const object of [card, config]) {
      const field = fields.find(name => typeof object[name] === 'boolean');
      if (field) { set(key, object[field], `${field}: ${object[field]}`); break; }
    }
  }
  const tagEvidence = {
    vision: ['image-text-to-text', 'image-to-text', 'visual-question-answering', 'vision-language', 'vision'],
    tools: ['tool-calling', 'function-calling', 'tool-use', 'tools', 'function_calling'],
    thinking: ['reasoning', 'thinking', 'chain-of-thought'],
  };
  for (const [key, values] of Object.entries(tagEvidence)) {
    const tag = values.find(value => tags.has(value));
    if (tag && result[key].status === 'unknown') set(key, true, `Model tag: ${tag}`);
  }
  if (result.vision.status === 'unknown' && (config.vision_config && typeof config.vision_config === 'object' || config.vision_tower || config.visual)) set('vision', true, 'Model configuration includes a vision encoder.');
  const templates = tokenizer.chat_template;
  const template = typeof templates === 'string' ? templates : Array.isArray(templates) ? templates.map(t => t.template || '').join('\n') : '';
  if (result.tools.status === 'unknown' && /\btools\b/.test(template) && /tool_call|function|tojson/.test(template)) set('tools', true, 'Chat template accepts tool definitions.');
  if (result.thinking.status === 'unknown' && (/\benable_thinking\b|\breasoning_effort\b/.test(template) || /<think>[\s\S]*<\/think>/.test(template))) set('thinking', true, 'Chat template includes thinking controls or reasoning delimiters.');
  return result;
}
function mergeHubCapabilities(primary, inherited) {
  return Object.fromEntries(Object.keys(primary).map(key => [key, primary[key].status === 'unknown' ? inherited[key] : primary[key]]));
}
module.exports = { inferHubCapabilities, mergeHubCapabilities };
