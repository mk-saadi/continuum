'use strict';
const path = require('node:path');
function normalizeEnginePaths(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid engine paths.');
  const result = {};
  for (const kind of ['llama.cpp', 'basalt']) {
    const file = value[kind] ?? '';
    if (typeof file !== 'string' || file.includes('\0') || (file && !path.isAbsolute(file))) throw new Error('Engine paths must be absolute, or empty for automatic discovery.');
    result[kind] = file.trim();
  }
  return result;
}
function getEnginePaths() { return require('./configStore').getConfig().enginePaths; }
function resolveLlamaCommand() {
  const configured = getEnginePaths()['llama.cpp'];
  return configured ? require('./basaltEngine').resolveInstalledEngine('llama.cpp', configured) : require('./engineManager').resolveEngineCommand();
}
module.exports = { normalizeEnginePaths, getEnginePaths, resolveLlamaCommand };
