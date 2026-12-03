'use strict';
// Disclosure state only. Approval and current tool availability are independent.
function load(sessionId, kind) {
  const database = require('./db');
  if (!sessionId || !database.isInitialized()) return null;
  const row = database.db.prepare('SELECT selections_json FROM chat_tool_selections WHERE session_id = ? AND kind = ?').get(sessionId, kind);
  try { return row ? JSON.parse(row.selections_json) : null; } catch { return null; }
}
function save(sessionId, kind, value) {
  const database = require('./db');
  if (!sessionId || !database.isInitialized() || !database.db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId)) return;
  database.db.prepare(`INSERT INTO chat_tool_selections (session_id, kind, selections_json) VALUES (?, ?, ?)
    ON CONFLICT(session_id, kind) DO UPDATE SET selections_json = excluded.selections_json`).run(sessionId, kind, JSON.stringify(value));
}
module.exports = { load, save };
