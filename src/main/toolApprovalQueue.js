'use strict';

// Callbacks are process-local capabilities. Persisted requests are evidence
// only: after a restart they must never authorize an old operation.
const pending = new Map();
const unattended = new WeakMap();
const runs = new WeakMap();
function database(sessionId) {
  const db = require('./db');
  return sessionId && db.isInitialized?.() && db.db.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId) ? db.db : null;
}
function persist(payload, status) {
  const db = database(payload.sessionId);
  if (!db) return;
  const safe = require('../lib/secretRedaction.cjs').redactSecrets(JSON.stringify(payload));
  db.prepare(`INSERT INTO tool_approval_requests(id,session_id,payload,status) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,status=excluded.status,updated_at=CURRENT_TIMESTAMP`)
    .run(payload.approvalId, payload.sessionId, safe, status);
}
function isUnattended(sender, sessionId) {
  return sender.unattendedApprovals === true || unattended.get(sender)?.has(sessionId) === true;
}
function beginRun(sender, sessionId) {
  unattended.get(sender)?.delete(sessionId);
  let sessions = runs.get(sender);
  if (!sessions) runs.set(sender, sessions = new Map());
  sessions.set(sessionId, []);
}
function deferredForRun(sender, sessionId) { return runs.get(sender)?.get(sessionId) ?? []; }
function add(sender, payload, finish, shown) {
  persist(payload, 'pending');
  pending.set(payload.approvalId, { sender, payload, finish, shown });
}
function settle(id, outcome, review) {
  const entry = pending.get(id);
  if (!entry) return;
  pending.delete(id);
  if (review) entry.payload.review = review;
  persist(entry.payload, outcome);
  if (['deferred', 'expired', 'denied_by_reviewer', 'reviewer_failed'].includes(outcome)) {
    let sessions = runs.get(entry.sender);
    if (!sessions) runs.set(entry.sender, sessions = new Map());
    if (!sessions.has(entry.payload.sessionId)) sessions.set(entry.payload.sessionId, []);
    sessions.get(entry.payload.sessionId).push({ ...entry.payload, outcome });
  }
}
function markShown(sender, id) {
  const entry = pending.get(id);
  if (entry?.sender === sender) entry.shown();
}
function update(id) { const entry = pending.get(id); if (entry) persist(entry.payload, 'pending'); }
function deferRun(sender, sessionId) {
  let sessions = unattended.get(sender);
  if (!sessions) unattended.set(sender, sessions = new Set());
  sessions.add(sessionId);
  for (const entry of [...pending.values()]) if (entry.sender === sender && entry.payload.sessionId === sessionId)
    entry.finish('defer');
}
function list(sender, sessionId) {
  const live = [...pending.values()].filter(e => e.sender === sender && e.payload.sessionId === sessionId).map(e => e.payload);
  const db = database(sessionId);
  const deferred = db ? db.prepare(`SELECT payload,status FROM tool_approval_requests WHERE session_id=? AND status IN ('pending','deferred','expired','denied_by_reviewer','reviewer_failed') ORDER BY rowid`).all(sessionId)
    .filter(row => !pending.has(JSON.parse(row.payload).approvalId))
    .map(row => ({ ...JSON.parse(row.payload), outcome: row.status === 'pending' ? 'deferred' : row.status, recovered: row.status === 'pending' })) : [];
  const reviews = db ? db.prepare(`SELECT payload,status FROM tool_approval_requests WHERE session_id=? AND status IN ('approved_by_reviewer','denied_by_reviewer','reviewer_failed','dismissed','approved_by_user','denied_by_user') ORDER BY rowid DESC LIMIT 20`).all(sessionId)
    .map(row => ({ ...JSON.parse(row.payload), outcome: row.status })).filter(row => row.review) : [];
  return { pending: live, deferred, reviews, unattended: isUnattended(sender, sessionId) };
}
function dismiss(sessionId, id) {
  if (pending.has(id)) throw new Error('This request is still awaiting a decision.');
  database(sessionId)?.prepare(`UPDATE tool_approval_requests SET status='dismissed',updated_at=CURRENT_TIMESTAMP WHERE id=? AND session_id=? AND status IN ('pending','deferred','expired','denied_by_reviewer','reviewer_failed')`).run(id, sessionId);
}
module.exports = { add, settle, markShown, deferRun, list, isUnattended, beginRun, deferredForRun, dismiss, update };
