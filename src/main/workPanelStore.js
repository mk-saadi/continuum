'use strict';

// Records disappear with their owning chat, rather than surviving as orphan files.
function createWorkPanelStore(db) {
  db.prepare(`CREATE TABLE IF NOT EXISTS work_panel_state (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    layout TEXT, browser TEXT
  )`).run();
  const exists = id => typeof id === 'string' && !!db.prepare('SELECT id FROM sessions WHERE id = ?').get(id);
  const read = (id, field) => {
    const row = db.prepare(`SELECT ${field} AS value FROM work_panel_state WHERE session_id = ?`).get(id);
    try { return JSON.parse(row?.value || 'null'); } catch { return null; }
  };
  const write = (id, field, value) => {
    if (!exists(id)) return;
    db.prepare(`INSERT INTO work_panel_state(session_id, ${field}) VALUES (?, ?)
      ON CONFLICT(session_id) DO UPDATE SET ${field} = excluded.${field}`).run(id, JSON.stringify(value));
  };
  return {
    hasSession: exists,
    layout({sessionId, state}) {
      if (!exists(sessionId)) return null;
      if (state !== undefined) {
        if (!state || typeof state !== 'object' || JSON.stringify(state).length > 100000) throw new Error('Invalid work panel state.');
        write(sessionId, 'layout', state);
      }
      return read(sessionId, 'layout');
    },
    readBrowser() {
      const rows = db.prepare('SELECT session_id FROM work_panel_state WHERE browser IS NOT NULL').all();
      if (!rows.length && !db.prepare("SELECT key FROM app_settings WHERE key = 'work_panel_migrated'").get()) return null;
      const data = {tabs:[], selected:[], visits:[]};
      for (const row of rows) {
        const saved = read(row.session_id, 'browser');
        data.tabs.push(...(saved?.tabs || [])); data.selected.push(...(saved?.selected || [])); data.visits.push(...(saved?.visits || []));
      }
      return data;
    },
    writeBrowser(data) {
      db.transaction(() => {
        db.prepare("INSERT OR REPLACE INTO app_settings(key,value_json) VALUES ('work_panel_migrated','true')").run();
        const ids = new Set([...data.tabs.map(tab => tab.sessionId), ...data.visits.map(site => site.sessionId), ...db.prepare('SELECT session_id FROM work_panel_state WHERE browser IS NOT NULL').all().map(row => row.session_id)]);
        for (const id of ids) write(id, 'browser', { tabs:data.tabs.filter(tab => tab.sessionId === id), selected:data.selected.filter(pair => pair[0] === id), visits:data.visits.filter(site => site.sessionId === id) });
      })();
    }
  };
}
module.exports = {createWorkPanelStore};
