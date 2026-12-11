'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
// Read the physical unpacked files in installed builds. Electron's virtual
// ASAR stat identity differs from the descriptor opened by the stable reader.
const appRoot = path.resolve(__dirname, '../..');
const root = appRoot.endsWith('.asar') ? `${appRoot}.unpacked` : appRoot;
const files = Object.freeze(['APP_GUIDE.md', ...[
  'getting-started', 'local-models', 'cloud-providers', 'chat-and-context',
  'memory', 'workspaces-and-files', 'tools-and-permissions', 'agents-and-skills',
  'scheduled-tasks', 'mcp-and-web-search', 'appearance-and-settings', 'usage-and-costs',
].map(name => `app-guide/${name}.md`)]);

function instruction() {
  return `CONTINUUM APP HELP: For questions about this app, setup, settings, memory, sub-agent options or scheduled tasks, call the already available read_project_file directly (no manage_native_tools discovery or activation) with relative_path=${JSON.stringify(path.join(root, 'APP_GUIDE.md'))}, then read only the relevant linked guide(s) using absolute paths relative to that index. Read before explaining; reuse relevant guide content already read in this conversation. Do not guess UI labels or delegate these small help reads. If the guide cannot be read, report that limitation. The guide describes behavior, not the user's live configuration.`;
}

// This exception grants only packaged documentation reads, never directory
// listings, searches, writes, arbitrary Markdown, or access to neighboring files.
async function readRoot(value, guideRoot = root) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) return null;
  const relative = path.relative(guideRoot, path.resolve(value)).split(path.sep).join('/');
  if (!files.includes(relative)) return null;
  if (value.split(/[\\/]/).includes('..')) throw new Error('App guide paths must not contain traversal.');
  const canonicalRoot = await fs.realpath(guideRoot);
  const canonicalFile = await fs.realpath(value);
  if (canonicalFile !== path.join(canonicalRoot, relative)) throw new Error('App guide symlinks are not allowed.');
  if (!(await fs.stat(canonicalFile)).isFile()) throw new Error('App guide must be a regular file.');
  return canonicalRoot;
}

module.exports = { root, files, instruction, readRoot };
