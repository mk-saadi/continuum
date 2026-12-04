'use strict';
const options = require('../lib/personalityOptions.json');
const defaults = Object.fromEntries(Object.keys(options).map(key => [key, 'default']));
function validateCharacteristics(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid characteristics.');
  for (const [key, choice] of Object.entries(value)) {
    if (!Object.hasOwn(options, key) || typeof choice !== 'string' || !Object.hasOwn(options[key].options, choice)) throw new Error(`Invalid characteristic: ${key}`);
  }
  return { ...value };
}
function personalityInstructions(value) {
  return Object.entries(options).map(([key, definition]) => definition.instructions[value?.[key]]).filter(Boolean).join('\n');
}
module.exports = { defaults, validateCharacteristics, personalityInstructions };
