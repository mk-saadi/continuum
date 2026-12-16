'use strict';

// Only newly classified browser captures expire. Legacy/unclassified images and
// captures explicitly intended for the user are never inferred to be disposable.
const TEMPORARY = 'app_session';
function expire(value) {
  if (typeof value === 'string') {
    if (!value.includes('screenshot_retention') || !/^[\s]*[\[{]/.test(value)) return value;
    try { return JSON.stringify(expire(JSON.parse(value))); } catch { return value; }
  }
  if (Array.isArray(value)) return value.map(expire);
  if (!value || typeof value !== 'object') return value;
  const result = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expire(item)]));
  if (value.toolName === 'browser' && value.args?.operation === 'screenshot' && result.result?.screenshot_retention === TEMPORARY) {
    delete result.toolImages;
    delete result.result.image;
    result.result.screenshot_expired = true;
    result.result.message = 'Working screenshot removed when the app closed. Capture a fresh screenshot to inspect the page.';
  }
  return result;
}
function cleanup(connection) {
  const columns = ['execution_steps', 'tool_calls', 'variants'];
  const select = connection.prepare(`SELECT id, ${columns.join(', ')} FROM messages WHERE id > ? AND (${columns.map(key => `${key} LIKE '%screenshot_retention%'`).join(' OR ')}) ORDER BY id LIMIT 1`);
  let changed = 0;
  const update = connection.prepare(`UPDATE messages SET ${columns.map(key => `${key} = ?`).join(', ')} WHERE id = ?`);
  connection.transaction(() => {
    let after = 0, row;
    while ((row = select.get(after))) {
      after = row.id;
      const values = columns.map(key => expire(row[key]));
      if (columns.some((key, i) => row[key] !== values[i])) { update.run(...values, row.id); changed++; }
    }
  })();
  return changed;
}
module.exports = { expire, cleanup };
