'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const root = (directory = require('./configStore').getConfig().appDataDirectory) => path.join(directory, 'screenshots');
function save(data, purpose, directory, now = new Date()) {
  // Local calendar date, matching the user's desktop date.
  const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  const folder = path.join(root(directory), date, purpose === 'user' ? 'saved' : 'working');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, `${randomUUID()}.png`);
  fs.writeFileSync(file, Buffer.from(data, 'base64'), { flag: 'wx', mode: 0o600 });
  return { screenshot_path: file, screenshot_url: pathToFileURL(file).href.replace(/^file:\/\//, 'media://files') };
}
function cleanup(directory) {
  const base = root(directory);
  if (!fs.existsSync(base)) return;
  for (const date of fs.readdirSync(base, { withFileTypes: true })) {
    if (!date.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(date.name)) continue;
    const folder = path.join(base, date.name, 'working');
    if (!fs.existsSync(folder) || !fs.lstatSync(folder).isDirectory() || fs.lstatSync(folder).isSymbolicLink()) continue;
    for (const file of fs.readdirSync(folder, { withFileTypes: true })) {
      if (file.isFile() && /^[a-f0-9-]{36}\.png$/.test(file.name)) fs.unlinkSync(path.join(folder, file.name));
    }
    if (!fs.readdirSync(folder).length) fs.rmdirSync(folder);
  }
}
function migrate(connection, directory) {
  const columns = ['execution_steps', 'tool_calls', 'variants'];
  const select = connection.prepare(`SELECT id, created_at, ${columns.join(', ')} FROM messages WHERE id > ? AND (${columns.map(key => `${key} LIKE '%data:image/png;base64,%'`).join(' OR ')}) ORDER BY id LIMIT 1`);
  const update = connection.prepare(`UPDATE messages SET ${columns.map(key => `${key} = ?`).join(', ')} WHERE id = ?`);
  connection.transaction(() => {
    let after = 0, row;
    while ((row = select.get(after))) {
      after = row.id;
      const copies = new Map();
      function visit(value) {
        if (typeof value === 'string' && /^[\s]*[\[{]/.test(value)) {
          let parsed; try { parsed = JSON.parse(value); } catch { return value; }
          return JSON.stringify(visit(parsed));
        }
        if (Array.isArray(value)) return value.map(visit);
        if (!value || typeof value !== 'object') return value;
        const next = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
        if (value.toolName === 'browser' && value.args?.operation === 'screenshot' && Array.isArray(value.toolImages)) {
          next.toolImages = value.toolImages.map(source => {
            const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(source);
            if (!match) return source;
            if (!copies.has(source)) {
              const date = new Date(String(row.created_at).replace(' ', 'T') + 'Z');
              copies.set(source, save(match[1], value.result?.screenshot_retention === 'app_session' ? 'analysis' : 'user', directory, Number.isFinite(date.getTime()) ? date : new Date()));
            }
            const saved = copies.get(source);
            next.result = { ...next.result, ...saved, screenshot_retention: value.result?.screenshot_retention || 'persistent' };
            return saved.screenshot_url;
          });
        }
        return next;
      }
      const values = columns.map(key => visit(row[key]));
      if (columns.some((key, i) => values[i] !== row[key])) update.run(...values, row.id);
    }
  })();
}
function relocateReferences(connection, oldDirectory, newDirectory) {
  const oldRoot = root(oldDirectory), newRoot = root(newDirectory);
  const oldUrl = pathToFileURL(oldRoot).href.replace(/^file:\/\//, 'media://files');
  const newUrl = pathToFileURL(newRoot).href.replace(/^file:\/\//, 'media://files');
  const columns = ['content', 'execution_steps', 'tool_calls', 'variants'];
  const select = connection.prepare(`SELECT id, ${columns.join(', ')} FROM messages WHERE id > ? AND (${columns.map(key => `${key} LIKE '%screenshots%'`).join(' OR ')}) ORDER BY id LIMIT 1`);
  const update = connection.prepare(`UPDATE messages SET ${columns.map(key => `${key} = ?`).join(', ')} WHERE id = ?`);
  function move(value) {
    if (typeof value === 'string') {
      if (/^[\s]*[\[{]/.test(value)) {
        let parsed; try { parsed = JSON.parse(value); } catch { parsed = null; }
        if (parsed) return JSON.stringify(move(parsed));
      }
      return value.split(oldUrl + '/').join(newUrl + '/').split(oldRoot + path.sep).join(newRoot + path.sep);
    }
    if (Array.isArray(value)) return value.map(move);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, move(item)]));
  }
  let after = 0, row;
  while ((row = select.get(after))) {
    after = row.id;
    const values = columns.map(key => move(row[key]));
    if (columns.some((key, i) => values[i] !== row[key])) update.run(...values, row.id);
  }
}
module.exports = { root, save, cleanup, migrate, relocateReferences };
