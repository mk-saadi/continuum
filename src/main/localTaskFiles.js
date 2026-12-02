'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const EXCLUDED = new Set(['.git', 'node_modules', 'dist', 'build', '.codex', '.agents']);

// Bounded metadata scan. Symlinks are never followed. No file content is read
// and no model runs unless the stable snapshot differs from its checkpoint.
function snapshot(rootPath, relativePath) {
  if (path.isAbsolute(relativePath)) throw new Error('Choose a relative watch path.');
  const root = fs.realpathSync(rootPath);
  const target = path.resolve(root, relativePath);
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error('Watch path must stay inside the workspace.');
  const relative = path.relative(root, target);
  let cursor = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    try { if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error('Watch path cannot traverse a symbolic link.'); }
    catch (error) { if (error.code === 'ENOENT') break; throw error; }
  }
  const entries = [], queue = [target];
  while (queue.length) {
    if (entries.length + queue.length > 5000) throw new Error('Watch folder exceeds 5000 entries. Choose a smaller folder.');
    const file = queue.pop();
    let stat;
    try { stat = fs.lstatSync(file, { bigint: true }); }
    catch (error) { if (error.code === 'ENOENT') { entries.push(`${path.relative(root, file)}:missing`); continue; } throw error; }
    if (stat.isSymbolicLink()) continue;
    const name = path.relative(root, file);
    if (stat.isDirectory()) {
      // Directory mtime is omitted: excluded children must not trigger work.
      entries.push(`${name}:directory`);
      for (const child of fs.readdirSync(file).sort()) if (!EXCLUDED.has(child) && !child.startsWith('.')) queue.push(path.join(file, child));
    } else if (stat.isFile()) entries.push(`${name}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`);
  }
  return createHash('sha256').update(entries.sort().join('\n')).digest('hex');
}
module.exports = { snapshot };
