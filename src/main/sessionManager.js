'use strict';

const { normalizeExecutionSteps, readExecutionSteps } = require('./executionSteps');
const { validateAttachments } = require('./fileUploads');
const { db } = require('./db.js');
const { variantFromRow, parseVariants } = require('./messageVariants');
const { validateSamplingParams, parseSamplingParams, getGlobalSamplingParams } = require('./samplingManager');
const { getRecentPermanentMemories } = require('./memoryManager.js');

function requireIdentifier(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new TypeError(`${name} must be a non-empty string without null characters.`);
  }
}

function estimateTokens(text) {
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string.');
  }
  return Math.ceil(text.length / 4);
}

function getOrCreateSession(sessionId, modelId, projectId = null) {
  requireIdentifier(sessionId, 'sessionId');
  requireIdentifier(modelId, 'modelId');
  require('./sessionDeletion').assertAvailable(sessionId);
  if (projectId !== null) requireIdentifier(projectId, 'projectId');

  return db.transaction(() => {
    const select = db.prepare('SELECT * FROM sessions WHERE id = ?');
    const existing = select.get(sessionId);
    if (existing) return existing;

    db.prepare('INSERT INTO sessions(id, model_id, project_id) VALUES (?, ?, ?)')
      .run(sessionId, modelId, projectId);
    // A session row can be created after the initDatabase backfill has already run --
    // for example when importing a pre-parent_id database whose messages were written
    // with foreign keys disabled, leaving message rows whose session_id has no parent
    // session. Without a leaf pointer activePath() walks nothing and the entire
    // transcript is silently invisible to loadSession, getActiveMessages, and export.
    // Seed the leaf from the messages that are actually present.
    db.prepare('UPDATE sessions SET active_leaf_id = (SELECT MAX(id) FROM messages WHERE session_id = ?) WHERE id = ?')
      .run(sessionId, sessionId);
    return select.get(sessionId);
  }).immediate();
}

// The chat's next model is separate from each reply's immutable origin.
function setSessionModel(sessionId, modelId) {
  requireIdentifier(sessionId, 'sessionId');
  requireIdentifier(modelId, 'modelId');
  require('./sessionDeletion').assertAvailable(sessionId);
  const result = db.prepare('UPDATE sessions SET model_id = ? WHERE id = ?').run(modelId, sessionId);
  if (!result.changes) throw new Error('Session not found.');
  return { sessionId, modelId };
}

function saveMessage(sessionId, role, content, attachments = [], stats = null, toolCalls = null, thinking = null, messageId = null, identity = null, executionSteps = null) {
  requireIdentifier(sessionId, 'sessionId');
  if (!['user', 'assistant', 'system'].includes(role)) {
    throw new TypeError('role must be user, assistant, or system.');
  }
  if (messageId !== null && (!Number.isSafeInteger(messageId) || messageId <= 0 || role !== 'assistant')) throw new TypeError('Only an existing assistant message may be updated.');
  const steps = normalizeExecutionSteps(executionSteps);
  if (steps !== null && role !== 'assistant') throw new TypeError('Only assistant messages may have execution steps.');
  const messageStats = normalizeStats(stats);
  const messageTools = normalizeToolCalls(toolCalls);
  const messageThinking = normalizeThinking(thinking);
  if (identity !== null) {
    if (role !== 'assistant' || typeof identity !== 'object' || Array.isArray(identity)) throw new TypeError('Only assistant messages may have model identity metadata.');
    for (const key of ['modelName', 'modelId', 'agentName', 'displayName', 'agentAvatarUrl']) {
      if (identity[key] != null) requireIdentifier(identity[key], key);
    }
  }
  if ((messageTools || messageThinking.text !== null || messageThinking.duration !== null) && role !== 'assistant') throw new TypeError('Only assistant messages may have tool or thinking metadata.');
  if (messageStats && role !== 'assistant') throw new TypeError('Only assistant messages may have generation stats.');
  const estimatedTokens = estimateTokens(content);
  const files = validateAttachments(attachments, { sessionId });
  if (files.length && role !== 'user') throw new TypeError('Only user messages may have attachments.');

  return db.transaction(() => {
    let savedId = messageId;
    if (messageId !== null) {
      const existing = db.prepare("SELECT * FROM messages WHERE id = ? AND session_id = ? AND role = 'assistant'").get(messageId, sessionId);
      if (!existing) throw new Error('Assistant message not found in this session.');
      requireMutableSession(sessionId);
      // The backend owns generated replies, including partial/interrupted ones.
      // A renderer's streamed copy may be missing final events; acknowledging
      // completion must never replace canonical content, steps, or metrics.
      if (existing.run_id) {
        return { ...withAttachments([existing])[0], estimatedTokens: existing.estimated_tokens };
      }
      // Missing/null late metrics cannot erase previously reported values.
      // A new non-null metric (including zero) replaces that metric on this row.
      const previousStats = parseStats(existing.stats);
      const mergedStats = messageStats ? normalizeStats({
        ...previousStats,
        ...Object.fromEntries(Object.entries(messageStats).filter(([, value]) => value !== null)),
      }) : previousStats;
      // Origin is immutable after insertion, even when a late save supplies
      // metadata from a different model/persona. A null agent means no persona.
      db.prepare(`
        UPDATE messages SET content = ?, estimated_tokens = ?, stats = ?,
          tool_calls = ?, thinking_text = ?, thinking_duration = ?
        WHERE id = ? AND session_id = ? AND role = 'assistant'
      `).run(content, estimatedTokens, mergedStats ? JSON.stringify(mergedStats) : null,
        toolCalls == null ? existing.tool_calls : messageTools ? JSON.stringify(messageTools) : null,
        thinking == null ? existing.thinking_text : messageThinking.text,
        thinking == null ? existing.thinking_duration : messageThinking.duration,
        messageId, sessionId);
    } else {
      const result = db.prepare(`
        INSERT INTO messages(session_id, parent_id, role, content, estimated_tokens, archived, stats, tool_calls, thinking_text, thinking_duration, model_name, model_id, agent_name, display_name, agent_avatar_url)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(sessionId, db.prepare('SELECT active_leaf_id FROM sessions WHERE id = ?').get(sessionId)?.active_leaf_id ?? null,
        role, content, estimatedTokens,
        messageStats ? JSON.stringify(messageStats) : null,
        messageTools ? JSON.stringify(messageTools) : null,
        messageThinking.text, messageThinking.duration,
        identity?.modelName ?? identity?.modelId ?? null, identity?.modelId ?? null, identity?.agentName ?? null, identity?.displayName ?? null, identity?.agentAvatarUrl ?? null);
      savedId = result.lastInsertRowid;
      db.prepare('UPDATE sessions SET active_leaf_id = ? WHERE id = ?').run(savedId, sessionId);
    }

    if (steps !== null) db.prepare('UPDATE messages SET execution_steps = ?, tool_calls = NULL, thinking_text = NULL, thinking_duration = NULL WHERE id = ?').run(JSON.stringify(steps), savedId);
    const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(savedId);
    const variants = parseVariants(updated);
    const activeIndex = updated.active_variant_index ?? 0;
    variants[activeIndex] = variantFromRow({ ...updated, created_at: variants[activeIndex]?.created_at ?? updated.created_at });
    db.prepare('UPDATE messages SET variants = ? WHERE id = ?').run(JSON.stringify(variants), savedId);

    const insertAttachment = db.prepare(`
      INSERT INTO message_attachments(message_id, file_path, mime_type, asset_id, version_id, omitted) VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const attachment of files) {
      insertAttachment.run(savedId, attachment.file_path, attachment.mime_type, attachment.asset_id ?? null, attachment.version_id ?? null, attachment.omitted || 0);
    }

    db.prepare(`
      UPDATE sessions SET last_active_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(sessionId);

    if (role === 'user') db.prepare("UPDATE sessions SET title = ? WHERE id = ? AND title IS NULL").run(content.slice(0, 80) || 'File attachment', sessionId);
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(savedId);
    const savedMessage = withAttachments([row])[0];
    // Preserve the existing token-count alias for callers while returning the full row.
    return { ...savedMessage, estimatedTokens };
  }).immediate();
}

function getActiveMessages(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  return withAttachments(activePath(sessionId));
}

function activePath(sessionId) {
  const leaf = db.prepare('SELECT active_leaf_id FROM sessions WHERE id = ?').get(sessionId)?.active_leaf_id;
  const path = [];
  const seen = new Set();
  let id = leaf;
  while (id != null) {
    if (seen.has(id)) throw new Error('Message branch contains a cycle.');
    seen.add(id);
    const row = db.prepare('SELECT * FROM messages WHERE id = ? AND session_id = ?').get(id, sessionId);
    if (!row) throw new Error('Message branch is incomplete.');
    path.unshift(row);
    id = row.parent_id;
  }
  return path;
}

function getSessionSummary(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  const row = db.prepare(`
    SELECT summary_text FROM session_summaries
    WHERE session_id = ?
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
  `).get(sessionId);
  return row ? row.summary_text : null;
}

function getLastTurnTelemetry(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  const row = db.prepare(`
    SELECT id, stats, model_id FROM messages
    WHERE session_id = ? AND role = 'assistant' AND stats IS NOT NULL
    ORDER BY id DESC LIMIT 1`).get(sessionId);
  if (!row) return null;
  const stats = parseStats(row.stats);
  if (!stats) return null;
  const { lastPromptTokens = null, peakPromptTokens = null, peakRequestIndex = null,
    promptRequests = null, promptCoverage = null, completionTokens = null,
    totalTokens = null, scope = null, cachedTokens = null, cacheCreationTokens = null,
    lastCachedTokens = null, lastCacheCreationTokens = null,
    uncachedInputTokens = null, cacheReadCoverage = null, cacheWriteCoverage = null,
    usageCoverage = null, inputSource = null, cacheReadSource = null, cacheWriteSource = null,
    reasoningTokens = null, visibleCompletionTokens = null, reasoningCoverage = null } = stats;
  if (lastPromptTokens === null && peakPromptTokens === null) return null;
  return { messageId: row.id, modelId: row.model_id, sessionId, lastPromptTokens, peakPromptTokens, peakRequestIndex,
    promptRequests, promptCoverage, completionTokens, totalTokens, scope,
    cachedTokens, cacheCreationTokens, lastCachedTokens, lastCacheCreationTokens,
    uncachedInputTokens, cacheReadCoverage, cacheWriteCoverage, usageCoverage,
    inputSource, cacheReadSource, cacheWriteSource,
    reasoningTokens, visibleCompletionTokens, reasoningCoverage };
}

function getContextUsage(sessionId, currentModelId) {
  requireIdentifier(sessionId, 'sessionId');
  requireIdentifier(currentModelId, 'currentModelId');

  // Read all context components from the same database snapshot.
  return db.transaction(() => {
    const profiles = require('./profileSettings');
    const memoryEnabled = profiles.getProfileSettings().memoryEnabled &&
      profiles.getSessionSettings(sessionId, currentModelId).effective.memoryEnabled;
    const projectId = db.prepare('SELECT project_id FROM sessions WHERE id = ?').get(sessionId)?.project_id;
    const coreTokens = (memoryEnabled ? getRecentPermanentMemories(currentModelId, { projectId, limit: 5 }) : [])
      .reduce((total, memory) => total + estimateTokens(memory.content), 0);
    const context = require('./mainChatCompaction').context(sessionId);
    const summary = context.summary;
    const messageTokens = context.messages.reduce((sum, row) => sum + estimateTokens(typeof row.content === 'string' ? row.content : JSON.stringify(row.content)), 0);
    const messageCount = context.messages.length;
    const workLogTokens = 0;
    // Durable plan contribution, estimated exactly like the prompt builder
    // injects it (same bounded section text). Casual sessions and plan-free
    // tasks stay 0, leaving the estimate byte-identical to before.
    let planTokens = 0;
    try {
      const section = require('./workspacePlan').buildPlanSection(sessionId, {});
      if (section) planTokens = estimateTokens(section.content);
    } catch {
      planTokens = 0;
    }

    return {
      totalTokens: coreTokens + (summary === null ? 0 : estimateTokens(summary)) + messageTokens + workLogTokens + planTokens,
      coreTokens,
      workLogTokens,
      planTokens,
      messageCount,
      hasSummary: summary !== null,
      // Latest persisted per-turn server telemetry for this session only.
      // This is actual backend-reported prompt data, not part of the estimate.
      telemetry: getLastTurnTelemetry(sessionId),
    };
  })();
}

module.exports = {
  estimateTokens,
  getOrCreateSession,
  setSessionModel,
  saveMessage,
  getActiveMessages,
  activePath,
  withAttachments,
  getSessionSummary,
  getContextUsage,
  getLastTurnTelemetry,
};

function loadSession(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
  if (!session) throw new Error('Session not found.');
  const siblings = siblingIdGroups(sessionId);
  const path = activePath(sessionId).map(row => ({ ...row,
    siblings: siblings.get(`${row.role} ${row.parent_id}`) ?? [] }));
  return { ...session, overrides: require('./profileSettings').sessionOverrides(session), messages: withAttachments(path) };
}

// One query for every message's sibling ids instead of one per message.
// Groups by the same (role, parent_id) the per-message query filtered on;
// parent_id nulls stringify identically on both sides, and ids stay in
// ascending order (ORDER BY id) exactly like the original per-message query.
function siblingIdGroups(sessionId) {
  const groups = new Map();
  const rows = db.prepare('SELECT id, role, parent_id FROM messages WHERE session_id = ? ORDER BY id').all(sessionId);
  for (const row of rows) {
    const key = `${row.role} ${row.parent_id}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(row.id);
  }
  return groups;
}

function getFullChatHistory(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  // Export a single snapshot, including archived turns and every stored variant.
  // Do not use the UI/context normalizers: those can discard unknown metadata.
  return db.transaction(() => {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!session) throw new Error('Session not found.');
    const rows = db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY id ASC').all(sessionId);
    const attachments = db.prepare(`SELECT a.* FROM message_attachments a
      JOIN messages m ON m.id = a.message_id WHERE m.session_id = ? ORDER BY a.id`).all(sessionId);
    const byMessage = new Map();
    for (const attachment of attachments) {
      if (!byMessage.has(attachment.message_id)) byMessage.set(attachment.message_id, []);
      byMessage.get(attachment.message_id).push(attachment);
    }
    const messages = rows.map(row => {
      const message = { ...row, attachments: byMessage.get(row.id) || [] };
      for (const key of ['variants', 'stats', 'tool_calls', 'execution_steps']) {
        if (typeof message[key] === 'string') {
          try { message[key] = JSON.parse(message[key]); } catch { /* Preserve malformed legacy data verbatim. */ }
        }
      }
      return message;
    });
    return { session, messages };
  })();
}
module.exports.getFullChatHistory = getFullChatHistory;

function getAllSessions() {
  const groups = new Map(db.prepare('SELECT name FROM chat_folders ORDER BY name COLLATE NOCASE').all()
    .map(({ name }) => [name, []]));
  for (const session of db.prepare(`SELECT s.*, COALESCE(t.total_tokens, 0) AS total_tokens
    FROM sessions s LEFT JOIN (
      SELECT session_id, SUM(estimated_tokens) AS total_tokens FROM messages GROUP BY session_id
    ) t ON t.session_id = s.id ORDER BY s.last_active_at DESC, s.id DESC`).all()) {
    if (!groups.has(session.folder_name)) groups.set(session.folder_name, []);
    groups.get(session.folder_name).push(session);
  }
  const unassigned = groups.get('Uncategorized') || [];
  groups.delete('Uncategorized');
  return [...groups].map(([folder_name, sessions]) => ({ folder_name, sessions }))
    .concat({ folder_name: 'Uncategorized', sessions: unassigned });
}

function createFolder(name) {
  requireIdentifier(name, 'Folder name');
  name = name.trim();
  if (name === 'Uncategorized') throw new Error('This name is reserved for unassigned chats.');
  const result = db.prepare('INSERT OR IGNORE INTO chat_folders(name) VALUES (?)').run(name);
  if (!result.changes) throw new Error('A folder with this name already exists.');
  return { folder_name: name };
}

function renameFolder(folderName, newName) {
  requireIdentifier(folderName, 'Folder name');
  requireIdentifier(newName, 'Folder name');
  folderName = folderName.trim(); newName = newName.trim();
  if ([folderName, newName].includes('Uncategorized')) throw new Error('This name is reserved for unassigned chats.');
  return db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM chat_folders WHERE name=?').get(folderName)) throw new Error('Folder not found.');
    if (folderName === newName) return { folder_name: newName };
    if (db.prepare('SELECT 1 FROM chat_folders WHERE name=?').get(newName)) throw new Error('A folder with this name already exists.');
    db.prepare('UPDATE chat_folders SET name=? WHERE name=?').run(newName, folderName);
    db.prepare('UPDATE sessions SET folder_name=? WHERE folder_name=?').run(newName, folderName);
    return { folder_name: newName };
  })();
}
module.exports.renameFolder = renameFolder;

function updateSession(sessionId, field, value) {
  requireIdentifier(sessionId, 'sessionId');
  requireIdentifier(value, field);
  if (!['title', 'folder_name'].includes(field)) throw new Error('Invalid session field.');
  return db.transaction(() => {
    const result = db.prepare(`UPDATE sessions SET ${field} = ? WHERE id = ?`).run(value.trim(), sessionId);
    if (!result.changes) throw new Error('Session not found.');
    if (field === 'title') db.prepare("UPDATE sessions SET title_generation_state = 'locked' WHERE id = ?").run(sessionId);
    if (field === 'folder_name' && value.trim() !== 'Uncategorized') {
      db.prepare('INSERT OR IGNORE INTO chat_folders(name) VALUES (?)').run(value.trim());
    }
    return loadSession(sessionId);
  }).immediate();
}

// The session's current title: null when the row has none yet, undefined when
// the session does not exist. Title generation snapshots this before it calls
// the model, so a manual rename that lands mid-generation is detectable.
function getSessionTitle(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  const row = db.prepare('SELECT title FROM sessions WHERE id = ?').get(sessionId);
  return row === undefined ? undefined : row.title ?? null;
}

// Claim once, using the persisted opening message rather than renderer timing.
function claimTitleGeneration(sessionId, prompt) {
  return db.transaction(() => {
    const row = db.prepare('SELECT title, title_generation_state FROM sessions WHERE id = ?').get(sessionId);
    if (!row) throw new Error('Session not found.');
    const messages = db.prepare('SELECT role, content FROM messages WHERE session_id = ? ORDER BY id LIMIT 2').all(sessionId);
    if (row.title_generation_state !== 'pending' || messages.length !== 1 || messages[0].role !== 'user' || messages[0].content.trim() !== prompt.trim()) return null;
    db.prepare("UPDATE sessions SET title_generation_state = 'generating' WHERE id = ?").run(sessionId);
    return { expectedTitle: row.title ?? null };
  }).immediate();
}

function finishTitleGeneration(sessionId) {
  db.prepare("UPDATE sessions SET title_generation_state = 'failed' WHERE id = ? AND title_generation_state = 'generating'").run(sessionId);
}

// Write an AI-generated title only when the title is still exactly what the
// caller snapshotted before generating (`title IS ?` covers both the null and
// string cases in one statement). Returns false when a manual rename won the
// race — the caller must then keep whatever the user chose.
function applyGeneratedTitle(sessionId, expectedTitle, title) {
  requireIdentifier(sessionId, 'sessionId');
  requireIdentifier(title, 'title');
  if (expectedTitle !== null && typeof expectedTitle !== 'string') {
    throw new TypeError('expectedTitle must be a string or null.');
  }
  const result = db.prepare("UPDATE sessions SET title = ?, title_generation_state = 'complete' WHERE id = ? AND title IS ? AND title_generation_state IN ('pending', 'generating')")
    .run(title.trim(), sessionId, expectedTitle);
  return result.changes > 0;
}

function requireMutableSession(sessionId) {
  const session = loadSession(sessionId);
  if (session.is_compressing) throw new Error('History is being summarized. Please retry shortly.');
}

function deleteSession(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  if (require('./engineManager').activeStreams.has(sessionId)) throw new Error('Stop the active run before deleting this conversation.');
  const crewCopies = require('./crewWorkspace').ownedCopies(sessionId);
  require('./promptContinuity').forget(sessionId);
  require('./subagents/vision').forget(sessionId);
  const result = db.transaction(() => {
    requireMutableSession(sessionId);
    const cleanup = require('./deletionCleanup');
    const versions = cleanup.attachmentVersions(sessionId);
    require('./recoveryStore').deleteChatCheckpoints(sessionId);
    cleanup.purgeMemories(sessionId);
    db.prepare('DELETE FROM attachment_drafts WHERE session_id=?').run(sessionId);
    db.prepare('DELETE FROM scheduled_task_runs WHERE session_id=?').run(sessionId);
    db.prepare('UPDATE scheduled_tasks SET shared_session_id=NULL WHERE shared_session_id=?').run(sessionId);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    cleanup.purgeUnusedAttachments(versions);
    return { deleted: true };
  }).immediate();
  require('./signedImages').forget(sessionId);
  try { require('./commandOutputStore').store().deleteSession(sessionId); }
  catch (error) { console.warn('Could not clean retained command output', error.code); }
  require('./crewWorkspace').removeCopies(crewCopies);
  require('./db').compactAfterDeletion();
  return result;
}

function editMessage(messageId, newContent) {
  const { sessionId } = require('./db').branchUserMessage({ messageId, newContent });
  db.prepare('DELETE FROM session_summaries WHERE session_id = ?').run(sessionId);
  return loadSession(sessionId).messages;
}

function selectMessageBranch(sessionId, messageId) {
  requireIdentifier(sessionId, 'sessionId');
  if (!Number.isSafeInteger(messageId) || messageId <= 0) throw new TypeError('Invalid messageId.');
  return db.transaction(() => {
    requireMutableSession(sessionId);
    let row = db.prepare('SELECT * FROM messages WHERE id = ? AND session_id = ?').get(messageId, sessionId);
    if (!row) throw new Error('Message branch not found.');
    while (true) {
      const child = db.prepare('SELECT * FROM messages WHERE session_id = ? AND parent_id = ? ORDER BY id ASC LIMIT 1')
        .get(sessionId, row.id);
      if (!child) break;
      row = child;
    }
    db.prepare('UPDATE sessions SET active_leaf_id = ? WHERE id = ?').run(row.id, sessionId);
    return loadSession(sessionId).messages;
  }).immediate();
}

Object.assign(module.exports, { loadSession, getAllSessions, createFolder, updateSession, getSessionTitle, claimTitleGeneration, finishTitleGeneration, applyGeneratedTitle, deleteSession, editMessage, selectMessageBranch });

// One batched read for every message's attachments instead of one query per
// message (chunked for database variable limits). Rows come back in global id
// order, so each message's list preserves the per-message ORDER BY id the
// looped query produced. Messages without attachments map to [] identically.
function attachmentsByMessage(messageIds) {
  const byMessage = new Map(messageIds.map((id) => [id, []]));
  for (let start = 0; start < messageIds.length; start += 500) {
    const chunk = messageIds.slice(start, start + 500);
    if (!chunk.length) continue;
    const rows = db.prepare(
      `SELECT a.*,v.storage_kind,v.name,v.size,v.sha256 AS fingerprint,v.snapshot_path FROM message_attachments a
        LEFT JOIN attachment_versions v ON v.id=a.version_id WHERE a.message_id IN (${chunk.map(() => '?').join(',')}) ORDER BY a.id`,
    ).all(...chunk);
    for (const row of rows) byMessage.get(row.message_id)?.push({...row,has_copy:!!row.snapshot_path || row.storage_kind==='managed'});
  }
  return byMessage;
}

function withAttachments(messages) {
  const attachments = attachmentsByMessage(messages.map((message) => message.id));
  return messages.map(({ tool_calls, thinking_text, thinking_duration, execution_steps, ...message }) => {
    // One variants parse per message: the active variant's content is exactly
    // what a second parseVariants(message) call produced (same stored array,
    // or row.content when no variants exist), so the duplicate parse is gone.
    // executionSteps still reads the live column (not the possibly-stale
    // snapshot inside stored variants) to preserve mid-stream freshness.
    const row = { ...message, tool_calls, thinking_text, thinking_duration, execution_steps };
    const variants = parseVariants(row);
    return {
      ...message,
      variants,
      executionSteps: readExecutionSteps(row),
      content: variants[message.active_variant_index ?? 0]?.content ?? message.content,
      displayName: message.display_name,
      modelName: message.model_name,
      modelId: message.model_id,
      agentName: message.agent_name,
      agentAvatarUrl: message.agent_avatar_url,
      stats: parseStats(message.stats),
      ...(execution_steps == null ? { toolCalls: parseToolCalls(tool_calls),
      thinkingText: typeof thinking_text === 'string' ? thinking_text : null,
      thinkingDuration: typeof thinking_duration === 'number' && Number.isFinite(thinking_duration) && thinking_duration >= 0 ? thinking_duration : null } : {}),
      attachments: (attachments.get(message.id) ?? []).map(file=>({...file,session_id:message.session_id})),
    };
  });
}

// Keep nullable metrics when the server did not report token usage.
function normalizeStats(stats) {
  if (stats == null) return null;
  if (typeof stats !== 'object' || Array.isArray(stats)) throw new TypeError('Invalid generation stats.');
  if (Object.keys(stats).length === 0) return null;
  const result = {};
  for (const key of ['startTime', 'endTime', 'time', 'promptTokens', 'completionTokens', 'totalTokens',
    'tokensPerSecond']) {
    const value = stats[key] ?? null;
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
      (key.endsWith('Tokens') && !Number.isSafeInteger(value)))) throw new TypeError(`Invalid generation stat: ${key}.`);
    result[key] = value;
  }
  if (Number.isSafeInteger(stats.finishedAtMs) && stats.finishedAtMs > 0) result.finishedAtMs = stats.finishedAtMs;
  // Reasoning and visible output are optional extensions. Keep an explicitly
  // reported null (the provider did not separate them), but do not invent the
  // keys for older callers that never tracked reasoning at all.
  for (const key of ['reasoningTokens', 'visibleCompletionTokens']) {
    const value = stats[key] ?? null;
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
      throw new TypeError(`Invalid generation stat: ${key}.`);
    }
    if (value !== null || key in stats) result[key] = value;
  }
  // Per-turn server telemetry: actual backend-reported prompt sizes.
  // lastPromptTokens is the most recent request; peakPromptTokens is the
  // maximum single request (never the sum). promptCoverage tracks whether
  // every request in the turn reported prompt tokens.
  for (const key of ['lastPromptTokens', 'peakPromptTokens', 'promptRequests', 'peakRequestIndex',
    'cachedTokens', 'cacheCreationTokens', 'lastCachedTokens', 'lastCacheCreationTokens',
    'uncachedInputTokens']) {
    const value = stats[key] ?? null;
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new TypeError(`Invalid generation stat: ${key}.`);
    if (value !== null) result[key] = value;
    else if (key in stats && stats[key] === null) result[key] = null;
  }
  for (const key of ['cacheReadCoverage', 'cacheWriteCoverage', 'usageCoverage']) {
    const value = stats[key] ?? null;
    if (value !== null && !['measured', 'estimated', 'partially_measured', 'unavailable'].includes(value)) {
      throw new TypeError(`Invalid generation stat: ${key}.`);
    }
    if (value !== null) result[key] = value;
  }
  for (const key of ['inputSource', 'cacheReadSource', 'cacheWriteSource']) {
    const value = stats[key] ?? null;
    if (value !== null && !['provider', 'server-timings', 'derived', 'unavailable'].includes(value)) {
      throw new TypeError(`Invalid generation stat: ${key}.`);
    }
    if (value !== null) result[key] = value;
  }
  if (stats.promptCoverage != null) {
    if (!['complete', 'partial', 'none'].includes(stats.promptCoverage)) throw new TypeError('Invalid generation stat: promptCoverage.');
    result.promptCoverage = stats.promptCoverage;
  }
  if (stats.reasoningCoverage != null) {
    if (!['measured', 'partial', 'unreported', 'unavailable'].includes(stats.reasoningCoverage)) {
      throw new TypeError('Invalid generation stat: reasoningCoverage.');
    }
    result.reasoningCoverage = stats.reasoningCoverage;
  }
  if (stats.generationTime != null) {
    if (typeof stats.generationTime !== 'number' || !Number.isFinite(stats.generationTime) || stats.generationTime < 0) throw new TypeError('Invalid generation time.');
    result.generationTime = stats.generationTime;
  }
  if (stats.timeToFirstToken != null) {
    if (typeof stats.timeToFirstToken !== 'number' || !Number.isFinite(stats.timeToFirstToken) || stats.timeToFirstToken < 0) throw new TypeError('Invalid time to first token.');
    result.timeToFirstToken = stats.timeToFirstToken;
  } else if ('timeToFirstToken' in stats) {
    result.timeToFirstToken = null;
  }
  if (stats.engineTimeToFirstToken != null) {
    if (typeof stats.engineTimeToFirstToken !== 'number' || !Number.isFinite(stats.engineTimeToFirstToken) || stats.engineTimeToFirstToken < 0) throw new TypeError('Invalid engine time to first token.');
    result.engineTimeToFirstToken = stats.engineTimeToFirstToken;
  } else if ('engineTimeToFirstToken' in stats) {
    result.engineTimeToFirstToken = null;
  }
  if (Array.isArray(stats.raw)) result.raw = JSON.parse(JSON.stringify(stats.raw));
  if (stats.scope != null) {
    if (!['all', 'final'].includes(stats.scope)) throw new TypeError('Invalid generation stats scope.');
    result.scope = stats.scope;
  }
  if (stats.cost && typeof stats.cost === 'object' && !Array.isArray(stats.cost)) {
    const cost = {};
    for (const key of ['total', 'savings', 'providerReported']) {
      const value = stats.cost[key];
      if (value == null || (typeof value === 'number' && Number.isFinite(value))) cost[key] = value ?? null;
    }
    for (const key of ['currency', 'completeness', 'source']) {
      if (typeof stats.cost[key] === 'string') cost[key] = stats.cost[key];
    }
    if (typeof stats.cost.estimated === 'boolean') cost.estimated = stats.cost.estimated;
    result.cost = cost;
  }
  return result;
}

function parseStats(value) {
  if (!value) return null;
  try { return normalizeStats(typeof value === 'string' ? JSON.parse(value) : value); }
  catch { return null; } // A malformed historical value must not prevent loading the chat.
}

// Preserve complete tool cards (including results/errors) while validating rendered fields.
function normalizeToolCalls(value) {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new TypeError('Tool calls must be an array.');
  if (!value.length) return null;
  for (const call of value) {
    if (!call || typeof call !== 'object' || Array.isArray(call)) throw new TypeError('Invalid tool call.');
    for (const key of ['id', 'serverName', 'toolName', 'status', 'error']) {
      if (call[key] != null && typeof call[key] !== 'string') throw new TypeError(`Invalid tool call ${key}.`);
    }
  }
  try { return JSON.parse(JSON.stringify(value)); }
  catch { throw new TypeError('Tool calls must contain JSON-serializable data.'); }
}

function parseToolCalls(value) {
  if (!value) return null;
  try { return normalizeToolCalls(typeof value === 'string' ? JSON.parse(value) : value); }
  catch { return null; }
}

function normalizeThinking(thinking) {
  if (thinking == null) return { text: null, duration: null };
  if (typeof thinking !== 'object' || Array.isArray(thinking)) throw new TypeError('Invalid thinking metadata.');
  const text = thinking.text ?? null;
  const duration = thinking.duration ?? null;
  if (text !== null && typeof text !== 'string') throw new TypeError('Thinking text must be a string.');
  if (duration !== null && (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0)) throw new TypeError('Invalid thinking duration.');
  return { text, duration };
}

function deleteMessage(sessionId, messageId) {
  requireIdentifier(sessionId, 'sessionId');
  if (!Number.isSafeInteger(messageId) || messageId <= 0) throw new TypeError('Invalid messageId.');
  if (require('./engineManager').activeStreams.has(sessionId)) throw new Error('Stop the active run before deleting messages.');
  require('./promptContinuity').forget(sessionId);
  const result = db.transaction(() => {
    requireMutableSession(sessionId);
    const target = db.prepare('SELECT parent_id FROM messages WHERE id = ? AND session_id = ?').get(messageId, sessionId);
    if (!target) throw new Error('Message not found in this session.');
    const descendants = db.prepare(`WITH RECURSIVE tree(id) AS (
      SELECT id FROM messages WHERE id = ? AND session_id = ?
      UNION ALL SELECT child.id FROM messages child JOIN tree ON child.parent_id = tree.id
      WHERE child.session_id = ?
    ) SELECT id FROM tree`).all(messageId, sessionId, sessionId).map(row => row.id);
    if (activePath(sessionId).some(row => row.id === messageId))
      db.prepare('UPDATE sessions SET active_leaf_id = ? WHERE id = ?').run(target.parent_id, sessionId);
    const cleanup = require('./deletionCleanup');
    const versions = cleanup.attachmentVersions(sessionId);
    cleanup.clearDerivedHistory(sessionId);
    cleanup.purgeMemories(sessionId, descendants);
    require('./recoveryStore').deleteChatCheckpoints(sessionId);
    const removeBriefs = db.prepare('DELETE FROM workspace_task_briefs WHERE session_id=? AND message_id=?');
    for (const id of descendants) {
      db.prepare('UPDATE workspace_task_briefs SET supersedes_id=NULL WHERE supersedes_id IN (SELECT id FROM workspace_task_briefs WHERE session_id=? AND message_id=?)').run(sessionId, id);
      removeBriefs.run(sessionId, id);
    }
    const remove = db.prepare('DELETE FROM messages WHERE id = ?');
    for (const id of descendants.reverse()) remove.run(id);
    cleanup.purgeUnusedAttachments(versions);
    db.prepare('UPDATE sessions SET last_active_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);
    return loadSession(sessionId).messages;
  }).immediate();
  require('./promptMeasurement').invalidateMeasuredContext(sessionId);
  require('./db').compactAfterDeletion();
  // A retained output may refer to any deleted branch of the conversation.
  try { require('./commandOutputStore').store().deleteSession(sessionId); }
  catch (error) { console.warn('Could not clean retained command output', error.code); }
  return result;
}

function branchChat(sourceSessionId, targetMessageId) {
  requireIdentifier(sourceSessionId, 'sourceSessionId');
  if (!Number.isSafeInteger(targetMessageId) || targetMessageId <= 0) throw new TypeError('Invalid targetMessageId.');
  return db.transaction(() => {
    const source = loadSession(sourceSessionId);
    if (!db.prepare('SELECT id FROM messages WHERE session_id = ? AND id = ?').get(sourceSessionId, targetMessageId)) {
      throw new Error('Message not found in this session.');
    }
    const sessionId = require('node:crypto').randomUUID();
    db.prepare('INSERT INTO sessions(id, model_id, title, folder_name, sampling_params, agent_profile, project_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(sessionId, source.model_id, `${source.title || 'Untitled chat'} (branch)`, source.folder_name, source.sampling_params, source.agent_profile, source.project_id);
    db.prepare('UPDATE sessions SET memory_settings = ? WHERE id = ?').run(source.memory_settings, sessionId);
    // All original turns are retained, including archived turns. Do not copy a
    // summary that could include messages beyond the branch point.
    const messages = [];
    let sourceRow = db.prepare('SELECT * FROM messages WHERE session_id = ? AND id = ?').get(sourceSessionId, targetMessageId);
    while (sourceRow) {
      messages.unshift(sourceRow);
      sourceRow = sourceRow.parent_id == null ? null
        : db.prepare('SELECT * FROM messages WHERE session_id = ? AND id = ?').get(sourceSessionId, sourceRow.parent_id);
    }
    const insert = db.prepare(`INSERT INTO messages
      (session_id, parent_id, role, content, variant_index, estimated_tokens, stats, tool_calls, thinking_text, thinking_duration, model_name, model_id, agent_name, archived, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`);
    const copyAttachments = db.prepare(`INSERT INTO message_attachments(message_id, file_path, mime_type, estimated_tokens, asset_id, version_id, omitted)
      SELECT ?, file_path, mime_type, estimated_tokens, asset_id, version_id, omitted FROM message_attachments WHERE message_id = ? ORDER BY id`);
    let parentId = null;
    const messageIdMap = new Map();
    for (const message of messages) {
      const result = insert.run(sessionId, parentId, message.role, message.content, message.variant_index, message.estimated_tokens,
        message.stats, message.tool_calls, message.thinking_text, message.thinking_duration,
        message.model_name, message.model_id, message.agent_name, message.created_at);
      parentId = Number(result.lastInsertRowid);
      messageIdMap.set(message.id, parentId);
      db.prepare('UPDATE messages SET variants = ?, active_variant_index = ? WHERE id = ?').run(JSON.stringify(parseVariants(message)), message.active_variant_index ?? 0, result.lastInsertRowid);
      db.prepare('UPDATE messages SET execution_steps = ?, display_name = ?, agent_avatar_url = ? WHERE id = ?').run(message.execution_steps, message.display_name, message.agent_avatar_url ?? null, result.lastInsertRowid);
      copyAttachments.run(result.lastInsertRowid, message.id);
      // Branches can outlive their source. Carry only references in copied turns.
      for (const match of JSON.stringify(message).matchAll(/media:\/\/signed\/([a-f0-9-]{36})\.webp/g)) {
        db.prepare(`INSERT OR IGNORE INTO signed_image_links(id,session_id,ciphertext)
          SELECT id,?,ciphertext FROM signed_image_links WHERE session_id=? AND id=?`)
          .run(sessionId,sourceSessionId,match[1]);
      }
    }
    db.prepare('UPDATE sessions SET active_leaf_id = ? WHERE id = ?').run(parentId, sessionId);
    // Inherit only briefs anchored to the branch's ancestor messages. Later
    // instructions from beyond the branch point are never copied.
    require('./taskBriefs').copyBriefsForBranch(
      sessionId, sourceSessionId, new Set(messages.map(message => message.id)), messageIdMap);
    return { sessionId };
  }).immediate();
}

Object.assign(module.exports, { deleteMessage, branchChat });


function getSessionSamplingParams(sessionId, modelId) {
  requireIdentifier(sessionId, 'sessionId');
  const row = db.prepare('SELECT sampling_params FROM sessions WHERE id = ?').get(sessionId);
  const overrides = parseSamplingParams(row?.sampling_params);
  const global = getGlobalSamplingParams();
  const resolved = require('./profileSettings').getSessionSettings(sessionId, modelId);
  return { ...resolved, global, overrides }; 
}
function saveSessionSamplingParams(sessionId, modelId, patch) {
  requireIdentifier(sessionId, 'sessionId');
  const valid = patch === null ? null : validateSamplingParams(patch);
  return db.transaction(() => {
    // New drafts have no session row until the first message or tuning edit.
    if (!db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId)) getOrCreateSession(sessionId, modelId);
    const overrides = valid === null ? null : { ...getSessionSamplingParams(sessionId).overrides, ...valid };
    // A null reasoning effort means "clear this override and inherit the
    // model/global setting", so it must not remain as a stored null.
    if (overrides) for (const key of Object.keys(overrides)) if (overrides[key] === null) delete overrides[key];
    db.prepare('UPDATE sessions SET sampling_params = ? WHERE id = ?').run(overrides === null || !Object.keys(overrides).length ? null : JSON.stringify(overrides), sessionId);
    return getSessionSamplingParams(sessionId, modelId);
  }).immediate();
}
Object.assign(module.exports, { getSessionSamplingParams, saveSessionSamplingParams });

function getRegenerationTarget(sessionId) {
  requireIdentifier(sessionId, 'sessionId');
  requireMutableSession(sessionId);
  const last = activePath(sessionId).at(-1);
  if (!last || last.role !== 'assistant') throw new Error('The last message must be an assistant reply.');
  return last;
}

function setActiveVariant(sessionId, messageId, index) {
  requireIdentifier(sessionId, 'sessionId');
  if (!Number.isSafeInteger(messageId) || !Number.isSafeInteger(index)) throw new TypeError('Invalid variant selection.');
  return db.transaction(() => {
    requireMutableSession(sessionId);
    const row = db.prepare("SELECT * FROM messages WHERE session_id = ? AND id = ? AND role = 'assistant'").get(sessionId, messageId);
    if (!row) throw new Error('Assistant message not found.');
    const variants = parseVariants(row);
    if (index < 0 || index >= variants.length) throw new RangeError('Variant index out of range.');
    const variant = variants[index];
    const steps = Object.hasOwn(variant, 'thinking') || Object.hasOwn(variant, 'tool_calls') ? null : normalizeExecutionSteps(variant.executionSteps);
    db.prepare(`UPDATE messages SET content = ?, estimated_tokens = ?, active_variant_index = ?,
      stats = ?, thinking_text = ?, thinking_duration = ?, tool_calls = ?, model_name = ?, model_id = ?, agent_name = ? WHERE id = ?`)
      .run(variant.content, estimateTokens(variant.content), index,
        variant.stats ? JSON.stringify({ ...variant.stats, tokensPerSecond: variant.stats.tokens_per_sec,
          totalTokens: variant.stats.total_tokens, time: variant.stats.duration }) : null,
        variant.thinking ?? null, variant.thinking_duration ?? null, JSON.stringify(variant.tool_calls ?? []),
        variant.model_name ?? null, variant.model_id ?? null, variant.agent_name ?? null, messageId);
    db.prepare('UPDATE messages SET execution_steps = ?, display_name = ?, status = ?, agent_avatar_url = ?, stop_reason = ? WHERE id = ?').run(steps === null ? null : JSON.stringify(steps), variant.displayName ?? null, variant.status ?? 'completed', variant.agent_avatar_url ?? null, variant.stopReason ?? null, messageId);
    // A summary may contain the previously selected reply. Rebuild context from original turns.
    db.prepare('DELETE FROM session_summaries WHERE session_id = ?').run(sessionId);
    db.prepare('UPDATE sessions SET last_active_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);
    return withAttachments([db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId)])[0];
  }).immediate();
}

function appendReplyVariant(sessionId, target, variant) {
  if (!variant || typeof variant !== 'object') throw new TypeError('A reply metadata object is required.');
  estimateTokens(variant.content);
  if (variant.displayName != null) requireIdentifier(variant.displayName, 'displayName');
  return db.transaction(() => {
    const last = getRegenerationTarget(sessionId);
    if (last.id !== target.id || last.variants !== target.variants || last.content !== target.content) {
      throw new Error('The conversation changed during regeneration. Please try again.');
    }
    const variants = [...parseVariants(last), { ...variant, created_at: variant.created_at ?? new Date().toISOString() }];
    db.prepare('UPDATE messages SET variants = ? WHERE id = ?')
      .run(JSON.stringify(variants), last.id);
    return setActiveVariant(sessionId, last.id, variants.length - 1);
  }).immediate();
}

Object.assign(module.exports, { getRegenerationTarget, setActiveVariant, appendReplyVariant });

// Display-only pages follow the selected branch; inference keeps its full-history loader.
function loadMessagePage(sessionId, beforeId = null) {
  requireIdentifier(sessionId, 'sessionId');
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId);
  if (!session) return null;
  if (beforeId !== null && (!Number.isSafeInteger(beforeId) || beforeId < 1)) throw new Error('Invalid message cursor.');
  return db.transaction(() => {
    let id = beforeId ?? session.active_leaf_id;
    const rows = [], seen = new Set();
    let conversations = 0;
    while (id != null && conversations < 15 && rows.length < 100) {
      if (seen.has(id)) throw new Error('Message branch contains a cycle.');
      seen.add(id);
      const row = db.prepare('SELECT * FROM messages WHERE id=? AND session_id=?').get(id, sessionId);
      if (!row) throw new Error('Message branch is incomplete.');
      rows.unshift(row);
      if (row.role === 'user' || row.role === 'assistant') conversations++;
      id = row.parent_id;
    }
    const siblings = db.prepare('SELECT id FROM messages WHERE session_id=? AND role=? AND parent_id IS ? ORDER BY id');
    return { ...session, overrides: require('./profileSettings').sessionOverrides(session),
      messages: withAttachments(rows.map(row => ({ ...row, siblings: siblings.all(sessionId, row.role, row.parent_id).map(s => s.id) }))),
      nextBeforeId: id, hasOlder: id != null };
  })();
}
module.exports.loadMessagePage = loadMessagePage;

function setSessionPinned(sessionId, pinned) {
  requireIdentifier(sessionId, 'sessionId');
  if (typeof pinned !== 'boolean') throw new Error('Invalid pin state.');
  const result = db.prepare('UPDATE sessions SET is_pinned = ? WHERE id = ?').run(pinned ? 1 : 0, sessionId);
  if (!result.changes) throw new Error('Session not found.');
}
module.exports.setSessionPinned = setSessionPinned;
