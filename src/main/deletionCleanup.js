'use strict';

const { db } = require('./db');

// Generated records can contain verbatim copies of any earlier turn. Invalidate
// the session's derived history rather than retain unverifiable fragments.
function clearDerivedHistory(sessionId) {
  for (const table of ['workspace_checkpoints', 'context_rewinds', 'session_summaries',
    'workspace_turn_digests', 'workspace_compaction_activity', 'conversation_compactions',
    'compaction_generations', 'background_commands', 'run_steering_messages', 'scheduled_task_runs', 'workspace_plan_history', 'workspace_plan_steps', 'workspace_plans']) {
    db.prepare(`DELETE FROM ${table} WHERE session_id = ?`).run(sessionId);
  }
  db.prepare('DELETE FROM subagent_runs WHERE parent_session_id=?').run(sessionId);
}

function attachmentVersions(sessionId) {
  return db.prepare(`SELECT DISTINCT version_id FROM message_attachments WHERE message_id IN
    (SELECT id FROM messages WHERE session_id=?) UNION SELECT version_id FROM attachment_drafts WHERE session_id=?`)
    .all(sessionId, sessionId).map(row => row.version_id).filter(Boolean);
}

function purgeUnusedAttachments(versionIds) {
  const live = require('./attachmentCleanup').retained();
  for (const id of new Set(versionIds)) {
    if (live.ids.has(id)) continue;
    const version = db.prepare('SELECT asset_id FROM attachment_versions WHERE id=?').get(id);
    if (!version) continue;
    db.prepare('DELETE FROM document_chunks WHERE file_path=?').run('attachment-version:' + id);
    db.prepare('DELETE FROM attachment_versions WHERE id=?').run(id);
    if (!db.prepare('SELECT 1 FROM attachment_versions WHERE asset_id=?').get(version.asset_id)) {
      db.prepare('DELETE FROM attachment_path_aliases WHERE asset_id=?').run(version.asset_id);
      db.prepare('DELETE FROM attachment_assets WHERE id=?').run(version.asset_id);
    }
  }
}

function purgeMemories(sessionId, messageIds = null) {
  const origins = db.prepare('SELECT memory_id,message_id FROM memory_origins WHERE session_id=?').all(sessionId)
    .filter(row => !messageIds || messageIds.includes(row.message_id));
  for (const row of origins) {
    db.prepare('DELETE FROM memory_origins WHERE memory_id=? AND session_id=? AND message_id IS ?')
      .run(row.memory_id, sessionId, row.message_id);
    if (db.prepare('SELECT 1 FROM memory_origins WHERE memory_id=?').get(row.memory_id)) continue;
    db.prepare('UPDATE permanent_memories SET superseded_by=NULL WHERE superseded_by=?').run(row.memory_id);
    db.prepare('DELETE FROM permanent_memories WHERE id=?').run(row.memory_id);
  }
}

module.exports = { clearDerivedHistory, attachmentVersions, purgeUnusedAttachments, purgeMemories };
