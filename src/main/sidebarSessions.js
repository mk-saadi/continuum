'use strict';
const { db } = require('./db');
const PAGE_SIZE = 50;
function where(query = '') {
  if (typeof query !== 'string' || query.length > 1000) throw new Error('Invalid history search.');
  return { sql: query ? " AND (instr(lower(COALESCE(title, 'Untitled chat')), lower(?)) > 0 OR instr(lower(folder_name), lower(?)) > 0)" : '', values: query ? [query, query] : [] };
}
function rowsWithTokens(rows) {
  const statement = db.prepare('SELECT COALESCE(SUM(estimated_tokens),0) AS total_tokens FROM messages WHERE session_id=?');
  return rows.map(row => ({ ...row, total_tokens: statement.get(row.id).total_tokens }));
}
function getSidebarSessions({ query = '', sessionId = null } = {}) {
  const filter = where(query);
  const groups = new Map(db.prepare('SELECT name FROM chat_folders ORDER BY name COLLATE NOCASE').all().map(row => [row.name, { folder_name: row.name, sessions: [], countsByProject: {} }]));
  const group = name => { if (!groups.has(name)) groups.set(name, { folder_name: name, sessions: [], countsByProject: {} }); return groups.get(name); };
  for (const row of db.prepare('SELECT folder_name, project_id, COUNT(*) AS count FROM sessions WHERE 1=1' + filter.sql + ' GROUP BY folder_name, project_id').all(...filter.values)) {
    group(row.folder_name).countsByProject[row.project_id ?? ''] = row.count;
  }
  const rows = db.prepare(`SELECT * FROM (SELECT s.*, ROW_NUMBER() OVER (PARTITION BY folder_name, project_id ORDER BY last_active_at DESC, id DESC) AS sidebar_rank FROM sessions s WHERE 1=1 ${filter.sql}) WHERE sidebar_rank <= ?`).all(...filter.values, PAGE_SIZE);
  for (const row of rowsWithTokens(rows)) group(row.folder_name).sessions.push(row);
  const pinnedRows = db.prepare('SELECT * FROM sessions WHERE is_pinned = 1' + filter.sql).all(...filter.values);
  for (const row of rowsWithTokens(pinnedRows.filter(row => !rows.some(loaded => loaded.id === row.id)))) {
    group(row.folder_name).sessions.push({ ...row, sidebarPinned: true });
    rows.push(row);
  }
  if (sessionId && !rows.some(row => row.id === sessionId)) {
    const row = db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId);
    if (row) group(row.folder_name).sessions.push({ ...row, sidebarPinned: true });
  }
  group('Uncategorized');
  return [...groups.values()];
}
function getFolderPage({ folderName, projectId = null, cursor = null, query = '' } = {}) {
  if (typeof folderName !== 'string' || !folderName || (projectId !== null && typeof projectId !== 'string')) throw new Error('Invalid folder scope.');
  if (cursor && (typeof cursor.id !== 'string' || typeof cursor.lastActiveAt !== 'string')) throw new Error('Invalid history cursor.');
  const filter = where(query);
  const values = [folderName, projectId, ...filter.values];
  let sql = 'SELECT * FROM sessions WHERE folder_name=? AND project_id IS ?' + filter.sql;
  if (cursor) { sql += ' AND (last_active_at < ? OR (last_active_at = ? AND id < ?))'; values.push(cursor.lastActiveAt, cursor.lastActiveAt, cursor.id); }
  const rows = db.prepare(sql + ' ORDER BY last_active_at DESC, id DESC LIMIT ?').all(...values, PAGE_SIZE + 1);
  const hasMore = rows.length > PAGE_SIZE;
  const sessions = rowsWithTokens(rows.slice(0, PAGE_SIZE));
  const last = sessions.at(-1);
  return { sessions, hasMore, cursor: hasMore && last ? { id: last.id, lastActiveAt: last.last_active_at } : null };
}
module.exports = { getSidebarSessions, getFolderPage };

// Workspace history is queried independently of the sidebar's bounded groups.
function getProjectPage({ projectId, query = '', page = 1 } = {}) {
  if (typeof projectId !== 'string' || !projectId || projectId.includes('\0')) throw new Error('Invalid project scope.');
  if (typeof query !== 'string' || query.length > 1000) throw new Error('Invalid workspace search.');
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw new Error('Invalid workspace page.');
  query = query.trim();
  const filter = "project_id = ?" + (query ? " AND instr(lower(COALESCE(title, 'Untitled chat')), lower(?)) > 0" : '');
  const values = query ? [projectId, query] : [projectId];
  return db.transaction(() => {
    const total = db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE ' + filter).get(...values).count;
    const pageSize = 20;
    const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
    const sessions = db.prepare('SELECT id, title, last_active_at FROM sessions WHERE ' + filter + ' ORDER BY last_active_at DESC, id DESC LIMIT ? OFFSET ?').all(...values, pageSize, (currentPage - 1) * pageSize);
    return { sessions, total, page: currentPage, pageSize };
  })();
}
module.exports.getProjectPage = getProjectPage;
